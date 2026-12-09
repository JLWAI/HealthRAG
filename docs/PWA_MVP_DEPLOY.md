# PWA MVP Deploy (Homelab)

Stack: `backend/docker-compose.yml` on the Docker host (192.168.0.210), run from
`/opt/healthrag/backend`.

| Service | Port (host) | Notes |
|---------|-------------|-------|
| `healthrag-web` | `WEB_HOST_PORT` (3000) | nginx: PWA + proxies `/api/`, `/health` to the API |
| `healthrag-api` | `API_HOST_PORT` (8000) | FastAPI, 1 worker (`WEB_CONCURRENCY`) |
| `healthrag-db`  | internal | Postgres 15: profiles, weight, macro settings |

Volumes: `healthrag-db-data` (Postgres), `healthrag-api-data` (SQLite
`food_log.db` + `workouts.db` at `/app/backend/data`). Compose prefixes them
with the project name, e.g. `backend_healthrag-api-data`.

The API image builds from the **repo root** (`backend/` + `src/`), so the
whole repo must be on the host.

## Choose an auth mode

- **Dev-mode bypass** (single shared user, no login; LAN/Tailscale only, never
  expose publicly): `ENVIRONMENT=development`, all `SUPABASE_*` empty.
  Requests still need an `Authorization: Bearer <anything>` header.
- **Supabase login**: `ENVIRONMENT=production`, set `SUPABASE_URL`,
  `SUPABASE_KEY`, `SUPABASE_SERVICE_KEY`.

`ENVIRONMENT` defaults to `production`. Production without Supabase boots but
rejects every protected request. `GET /health` → `mode` tells you which one is
live: `dev`, `production`, or `auth-unconfigured`.

## Launch checklist

1. **Env file**: on the host, `cd /opt/healthrag/backend && cp .env.homelab.example .env`,
   fill `DB_PASSWORD`, `JWT_SECRET_KEY` (`openssl rand -hex 32`), the auth mode,
   and add any Tailscale origin to `CORS_ORIGINS`.
2. **Deploy** from your dev machine:
   `DEPLOY_BRANCH=<branch> ./backend/deploy-to-homelab.sh`
   (defaults: `main`, `root@192.168.0.210`, `/opt/healthrag`). It runs steps 3–5.
3. **Backup** (automatic, to `/opt/healthrag/backups/`):
   `pg_dump` of Postgres + a tarball of the SQLite volume.
4. **Migrate** (automatic, idempotent: `create_all` + weight unique-per-user):
   `docker compose run --rm --no-deps healthrag-api python models/database.py`.
   Not run at API startup on purpose; run it on every deploy.
5. **Verify**: script fails unless `/health` has `"database":"ok"`,
   `"failed_endpoints":[]` and the
   web container serves `/` and proxies `/health`. Manually:
   `curl http://192.168.0.210:3000/health` and open `http://192.168.0.210:3000`
   on the phone, then log a food and check the daily totals.

   `/health` runs `SELECT 1` against the database (3 s timeout). If it fails the
   endpoint returns HTTP 503 with `"status":"unhealthy"` and `"database":"error"`
   (cause is logged in the API container, not returned), so the container
   healthcheck and the deploy script fail instead of reporting a healthy API
   with a broken DB (e.g. a wrong `DB_PASSWORD`).

Manual equivalent (on the host):

```bash
cd /opt/healthrag/backend
docker compose build
docker compose up -d healthrag-db
mkdir -p ../backups
docker compose exec -T healthrag-db pg_dump -U healthrag healthrag | gzip > ../backups/pg-$(date +%F).sql.gz
docker compose run --rm --no-deps healthrag-api python models/database.py
docker compose up -d
curl -s localhost:8000/health
```

Restore: `gunzip -c <file>.sql.gz | docker compose exec -T healthrag-db psql -U healthrag healthrag`;
SQLite: `docker compose run --rm --no-deps -T healthrag-api tar xzf - -C /app/backend < sqlite-<stamp>.tgz`.

## Caveats

- Keep 1 API worker while food/workout logs are SQLite.
- Install as a PWA needs HTTPS (or `localhost`); over plain `http://192.168.0.210`
  the app works in the browser but the service worker / install prompt will not.
  Tailscale `tailscale serve --https=443 http://localhost:3000` is one easy fix.
- `docker compose down -v` deletes both volumes (all data).
