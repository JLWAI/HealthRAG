#!/bin/bash
# HealthRAG PWA MVP - Homelab Deployment Script
# Deploys the API + Postgres + PWA (nginx) stack in backend/docker-compose.yml.
#
# Usage:  DEPLOY_BRANCH=integrate/pwa-mvp ./backend/deploy-to-homelab.sh
# Steps:  update code -> check .env -> build -> backup (pg_dump + SQLite) ->
#         migrate (models/database.py) -> start -> verify /health
# See docs/PWA_MVP_DEPLOY.md.

set -euo pipefail

HOMELAB_USER="${HOMELAB_USER:-root}"
HOMELAB_HOST="${HOMELAB_HOST:-192.168.0.210}"
REPO_PATH="${REPO_PATH:-/opt/healthrag}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
WEB_PORT="${WEB_PORT:-3000}"
API_PORT="${API_PORT:-8000}"
HOMELAB_PATH="$REPO_PATH/backend"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET="$HOMELAB_USER@$HOMELAB_HOST"

echo "═══════════════════════════════════════════════════════════"
echo "  HealthRAG PWA MVP - Homelab Deployment"
echo "  Target: $TARGET:$REPO_PATH (branch: $DEPLOY_BRANCH)"
echo "═══════════════════════════════════════════════════════════"
echo ""

echo "📡 Testing SSH connection..."
if ! ssh -q -o ConnectTimeout=5 "$TARGET" exit; then
    echo "❌ ERROR: Cannot connect to $HOMELAB_HOST (powered on? LAN/Tailscale up? SSH enabled?)"
    exit 1
fi
echo "✅ SSH connection successful"
echo ""

# The images build from the repo root (backend/ + src/ + frontend/), so the whole
# repo must be present on the host, not just backend/.
echo "📂 Updating code on homelab..."
if ssh "$TARGET" "test -d $REPO_PATH/.git"; then
    ssh "$TARGET" "cd $REPO_PATH && git fetch origin && git checkout '$DEPLOY_BRANCH' && git pull --ff-only origin '$DEPLOY_BRANCH'"
else
    echo "⚠️  No git checkout at $REPO_PATH - syncing local working tree with rsync"
    ssh "$TARGET" "mkdir -p $REPO_PATH"
    rsync -az \
        --exclude='.git' --exclude='.claude' --exclude='.codex' \
        --exclude='__pycache__' --exclude='*.pyc' \
        --exclude='node_modules' --exclude='frontend/dist' \
        --exclude='venv' --exclude='venv_mlx' \
        --exclude='.env' --exclude='.env.local' \
        --exclude='data/' --exclude='backend/data/' \
        "$REPO_ROOT/" "$TARGET:$REPO_PATH/"
fi
echo "✅ Code updated"
echo ""

echo "🔐 Checking environment configuration..."
if ! ssh "$TARGET" "test -f $HOMELAB_PATH/.env"; then
    echo "❌ $HOMELAB_PATH/.env not found on homelab. Create it first:"
    echo "  ssh $TARGET"
    echo "  cd $HOMELAB_PATH && cp .env.homelab.example .env && nano .env"
    exit 1
fi
echo "✅ .env file exists"
echo ""

echo "🐳 Checking Docker on homelab..."
if ! ssh "$TARGET" "docker --version" > /dev/null 2>&1; then
    echo "❌ ERROR: Docker not found on homelab server"
    exit 1
fi
echo "✅ Docker is installed"
echo ""

echo "🚀 Deploying..."
ssh "$TARGET" "HOMELAB_PATH='$HOMELAB_PATH' REPO_PATH='$REPO_PATH' WEB_PORT='$WEB_PORT' API_PORT='$API_PORT' bash -s" << 'ENDSSH'
set -euo pipefail
cd "$HOMELAB_PATH"

if docker compose version > /dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi

echo "🔨 Building images (api + web)..."
$DC build

echo "🗄️  Starting database..."
$DC up -d healthrag-db
for _ in $(seq 1 30); do
    if $DC exec -T healthrag-db pg_isready -U healthrag > /dev/null 2>&1; then break; fi
    sleep 2
done
$DC exec -T healthrag-db pg_isready -U healthrag

echo "💾 Backing up before migration..."
BACKUP_DIR="$REPO_PATH/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
$DC exec -T healthrag-db pg_dump -U healthrag healthrag | gzip > "$BACKUP_DIR/postgres-$STAMP.sql.gz"
# SQLite food/workout logs (named volume healthrag-api-data)
$DC run --rm --no-deps -T healthrag-api tar czf - -C /app/backend data > "$BACKUP_DIR/sqlite-$STAMP.tgz"
echo "✅ Backups: $BACKUP_DIR/postgres-$STAMP.sql.gz, $BACKUP_DIR/sqlite-$STAMP.tgz"

echo "🧱 Running database init/migrations (idempotent)..."
$DC run --rm --no-deps -T healthrag-api python models/database.py

echo "🚀 Starting services..."
$DC up -d

echo "⏳ Waiting for API to become healthy..."
HEALTH=""
for _ in $(seq 1 30); do
    # No -f: a 503 (database down) still returns the JSON body we want to show
    HEALTH="$(curl -sS "http://localhost:$API_PORT/health" 2>/dev/null || true)"
    if echo "$HEALTH" | grep -q '"database":"ok"'; then break; fi
    sleep 2
done

echo ""
echo "📊 Container status:"
$DC ps

echo ""
echo "🔍 /health: $HEALTH"
if [ -z "$HEALTH" ]; then
    echo "❌ API health check failed"
    $DC logs --tail=50 healthrag-api
    exit 1
fi
# The database must answer (503 + "database":"error" otherwise)
if ! echo "$HEALTH" | grep -q '"database":"ok"'; then
    echo "❌ API cannot reach the database (check DB_PASSWORD / healthrag-db)"
    $DC logs --tail=50 healthrag-api
    exit 1
fi
# Every router must load; failed_endpoints must be empty
if ! echo "$HEALTH" | grep -q '"failed_endpoints":\[\]'; then
    echo "❌ Some API routers failed to load (see failed_endpoints above)"
    $DC logs --tail=50 healthrag-api
    exit 1
fi
echo "✅ API healthy, all routers loaded"

if curl -fsS "http://localhost:$WEB_PORT/health" > /dev/null && curl -fsS "http://localhost:$WEB_PORT/" > /dev/null; then
    echo "✅ PWA served and proxying /health on port $WEB_PORT"
else
    echo "❌ Web container not serving on port $WEB_PORT"
    $DC logs --tail=50 healthrag-web
    exit 1
fi
ENDSSH

echo ""
echo "═══════════════════════════════════════════════════════════"
echo "  ✅ Deployment Complete!"
echo "═══════════════════════════════════════════════════════════"
echo ""
echo "🌐 Access Points:"
echo "  • PWA:            http://$HOMELAB_HOST:$WEB_PORT"
echo "  • API Docs:       http://$HOMELAB_HOST:$API_PORT/docs"
echo "  • Health Check:   http://$HOMELAB_HOST:$API_PORT/health"
echo ""
echo "🔧 Useful Commands:"
echo "  • View logs:      ssh $TARGET 'cd $HOMELAB_PATH && docker compose logs -f'"
echo "  • Restart API:    ssh $TARGET 'cd $HOMELAB_PATH && docker compose restart healthrag-api'"
echo "  • Backups:        ssh $TARGET 'ls -lh $REPO_PATH/backups'"
echo ""
