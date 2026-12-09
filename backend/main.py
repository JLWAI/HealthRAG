"""
HealthRAG Backend API - FastAPI Entry Point

Full API with all endpoints:
- Health check
- Authentication (Supabase or DEV_MODE bypass)
- User profile management
- Workout tracking
- Weight tracking
- Nutrition tracking (food search via USDA FDC + Open Food Facts)
- Data sync

Note: When Supabase is not configured, API runs in DEV_MODE with a test user.
"""

import asyncio
import logging

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import os
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Track loaded endpoints
loaded_endpoints = []
failed_endpoints = []


def auth_mode() -> str:
    """
    Report the auth mode actually enforced by api.auth.

    "dev": DEV_MODE bypass (no Supabase AND ENVIRONMENT=development)
    "production": Supabase configured, tokens required
    "auth-unconfigured": no Supabase and not development; protected routes reject
    "auth-unavailable": the auth module failed to import
    """
    try:
        from api import auth as auth_module
    except Exception:
        return "auth-unavailable"
    if auth_module.DEV_MODE:
        return "dev"
    return "production" if auth_module.SUPABASE_CONFIGURED else "auth-unconfigured"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Lifecycle manager for FastAPI app.
    Handles startup and shutdown events.
    """
    # Startup
    mode = auth_mode()
    mode = "DEV_MODE (auth bypassed)" if mode == "dev" else mode.upper()

    print(f"🚀 HealthRAG API starting up ({mode})...")
    print(f"📍 Environment: {os.getenv('ENVIRONMENT', 'development')}")
    db_url = os.getenv('DATABASE_URL', '')
    try:
        # Never log the password
        from sqlalchemy.engine import make_url
        db_url = make_url(db_url).render_as_string(hide_password=True) if db_url else 'Not configured'
    except Exception:
        db_url = 'Configured (unparseable)'
    print(f"🔗 Database: {db_url}")
    print(f"✅ Loaded: {', '.join(loaded_endpoints) if loaded_endpoints else 'None'}")
    if failed_endpoints:
        print(f"❌ Failed: {', '.join(failed_endpoints)}")

    yield

    # Shutdown
    print("⏹️  HealthRAG API shutting down...")


# Initialize FastAPI app
app = FastAPI(
    title="HealthRAG API",
    description="Backend API for HealthRAG - Health & Fitness Tracking",
    version="0.2.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan
)

# CORS Configuration
origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://100.113.0.73:3000").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Health Check Endpoint
DB_CHECK_TIMEOUT_SECONDS = 3.0
logger = logging.getLogger("healthrag.health")


def _check_database() -> None:
    """Blocking SELECT 1 against the SQLAlchemy engine (run in a thread)."""
    from sqlalchemy import text
    from models.database import engine

    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))


async def database_ok() -> bool:
    """True if the DB answers SELECT 1 within the timeout; never raises."""
    try:
        await asyncio.wait_for(
            asyncio.to_thread(_check_database), timeout=DB_CHECK_TIMEOUT_SECONDS
        )
        return True
    except Exception as e:  # includes asyncio.TimeoutError; log server-side only
        logger.error("Health check: database check failed: %s: %s", type(e).__name__, e)
        return False


@app.get("/health", tags=["Health"])
async def health_check():
    """
    Health check endpoint for monitoring and load balancers.

    Returns 200 when healthy; 503 (same body, status "unhealthy",
    database "error") when the database is unreachable.
    """
    db_ok = await database_ok()
    body = {
        "status": "healthy" if db_ok else "unhealthy",
        "service": "HealthRAG API",
        "version": "0.2.0",
        "mode": auth_mode(),
        "environment": os.getenv("ENVIRONMENT", "development"),
        "loaded_endpoints": loaded_endpoints,
        "failed_endpoints": failed_endpoints,
        "database": "ok" if db_ok else "error",
    }
    return JSONResponse(content=body, status_code=200 if db_ok else 503)


@app.get("/", tags=["Root"])
async def root():
    """
    Root endpoint - redirects to API documentation.

    Returns:
        dict: Welcome message with links
    """
    dev_mode = auth_mode() == "dev"
    return {
        "message": "Welcome to HealthRAG API",
        "mode": "dev (auth bypassed - use any Bearer token)" if dev_mode else "production",
        "docs": "/docs",
        "health": "/health"
    }


# Import and include all routers
# Auth endpoints
try:
    from api import auth
    app.include_router(auth.router, prefix="/api/auth", tags=["Authentication"])
    loaded_endpoints.append("auth")
except Exception as e:
    failed_endpoints.append(f"auth: {e}")

# Profile endpoints
try:
    from api import profile
    app.include_router(profile.router, prefix="/api/profile", tags=["Profile"])
    loaded_endpoints.append("profile")
except Exception as e:
    failed_endpoints.append(f"profile: {e}")

# Workout endpoints
try:
    from api import workouts
    app.include_router(workouts.router, prefix="/api/workouts", tags=["Workouts"])
    loaded_endpoints.append("workouts")
except Exception as e:
    failed_endpoints.append(f"workouts: {e}")

# Weight endpoints
try:
    from api import weight
    app.include_router(weight.router, prefix="/api/weight", tags=["Weight"])
    loaded_endpoints.append("weight")
except Exception as e:
    failed_endpoints.append(f"weight: {e}")

# Nutrition endpoints
try:
    from api import nutrition
    app.include_router(nutrition.router, prefix="/api/nutrition", tags=["Nutrition"])
    loaded_endpoints.append("nutrition")
except Exception as e:
    failed_endpoints.append(f"nutrition: {e}")

# Sync endpoints
try:
    from api import sync
    app.include_router(sync.router, prefix="/api/sync", tags=["Sync"])
    loaded_endpoints.append("sync")
except Exception as e:
    failed_endpoints.append(f"sync: {e}")


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("API_HOST", "0.0.0.0")
    port = int(os.getenv("API_PORT", 8000))

    uvicorn.run(
        "main:app",
        host=host,
        port=port,
        reload=True  # Auto-reload on code changes (development only)
    )
