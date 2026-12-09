"""/health reports database connectivity; nutrition serving_size round-trips."""

import os
import sys
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("supabase")

ROOT = Path(__file__).resolve().parent.parent
os.environ.update({
    "SUPABASE_URL": "https://placeholder.supabase.co",
    "SUPABASE_KEY": "placeholder-anon-key",
    "SUPABASE_SERVICE_KEY": "placeholder-service-key",
    "JWT_SECRET_KEY": "unit-test-secret",
    "DATABASE_URL": "sqlite://",
    "ENVIRONMENT": "development",
})
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(1, str(ROOT / "src"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402

import main  # noqa: E402
from api import auth  # noqa: E402
from models import database  # noqa: E402
from services.food_service import FoodService, get_food_service  # noqa: E402


def test_health_ok(monkeypatch):
    monkeypatch.setattr(database, "engine", create_engine("sqlite://"))
    r = TestClient(main.app).get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "healthy" and body["database"] == "ok"
    assert {"service", "version", "mode", "environment", "loaded_endpoints", "failed_endpoints"} <= body.keys()


def test_health_db_down_returns_503_without_leaking(monkeypatch):
    class BrokenEngine:
        def connect(self):
            raise RuntimeError("password authentication failed for postgresql://u:s3cret@db/x")

    monkeypatch.setattr(database, "engine", BrokenEngine())
    r = TestClient(main.app).get("/health")
    assert r.status_code == 503
    body = r.json()
    assert body["status"] == "unhealthy" and body["database"] == "error"
    assert "s3cret" not in r.text and "password" not in r.text
    assert "failed_endpoints" in body


def test_daily_totals_returns_serving_size(tmp_path, monkeypatch):
    food = FoodService(str(tmp_path / "food.db"))
    monkeypatch.setattr(auth, "DEV_MODE", False)
    monkeypatch.setattr(auth.settings, "jwt_secret_key", "unit-test-secret")
    main.app.dependency_overrides[get_food_service] = lambda: food
    try:
        client = TestClient(main.app)
        headers = {"Authorization": "Bearer " + auth.create_access_token(
            {"sub": "u1", "email": "u1@example.com"})}
        r = client.post("/api/nutrition/foods", headers=headers, json={
            "date": "2025-01-05", "food_name": "Chicken", "serving_size": "6 oz",
            "serving_quantity": 2, "calories": 200, "protein_g": 40, "carbs_g": 0,
            "fat_g": 4, "meal_type": "lunch"})
        assert r.status_code == 201, r.text
        for url in ("/api/nutrition/daily-totals?log_date=2025-01-05",):
            data = client.get(url, headers=headers).json()
            assert data["entries"][0]["serving_size"] == "6 oz"
            assert data["entries"][0]["serving_quantity"] == 2
        listed = client.get("/api/nutrition/foods?log_date=2025-01-05", headers=headers).json()
        assert listed[0]["serving_size"] == "6 oz"
    finally:
        main.app.dependency_overrides.clear()
