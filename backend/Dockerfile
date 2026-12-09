# Multi-stage Dockerfile for HealthRAG Backend API
#
# BUILD CONTEXT IS THE REPO ROOT (not backend/):
#   docker build -f backend/Dockerfile .
# The API services import modules from ../src (food_logger, workout_logger,
# adaptive_tdee, food_api_fdc, food_api_off), so the image mirrors the repo
# layout: /app/backend (code + WORKDIR) and /app/src.
# backend/Dockerfile.dockerignore limits the context to backend/ and src/
# (BuildKit); the root .dockerignore is the fallback for legacy builders.

FROM python:3.11-slim AS builder

WORKDIR /build

RUN apt-get update && apt-get install -y \
    gcc \
    g++ \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .

RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Production stage
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y \
    libpq5 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /usr/local/bin /usr/local/bin

RUN useradd -m -u 1000 healthrag

# Same relative layout as the repo: services resolve <backend>/../src
COPY --chown=healthrag:healthrag src/ /app/src/
COPY --chown=healthrag:healthrag backend/ /app/backend/

# SQLite food/workout logs live in <cwd>/data (FoodService/WorkoutService
# defaults). Mount a volume here; a fresh named volume inherits this ownership.
RUN mkdir -p /app/backend/data && chown healthrag:healthrag /app/backend/data

WORKDIR /app/backend
USER healthrag

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import httpx; httpx.get('http://localhost:8000/health', timeout=2).raise_for_status()"

# Worker count comes from WEB_CONCURRENCY (uvicorn's default source; 1 if unset).
# Food/workout logs are SQLite files, so keep this at 1 unless you move them.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
