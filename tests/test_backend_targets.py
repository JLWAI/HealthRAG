"""
API tests for profile-based TDEE/macro targets and manual overrides.

Runs against a temporary SQLite database. Needs backend/requirements.txt
installed; skipped otherwise.
"""

import os
import sys
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("supabase")

BACKEND = Path(__file__).resolve().parent.parent / "backend"

# Settings are read at import time; force dummy values (never a real database)
os.environ.update(
    DATABASE_URL="sqlite://",
    SUPABASE_URL="https://placeholder.supabase.co",
    SUPABASE_KEY="placeholder-anon-key",
    SUPABASE_SERVICE_KEY="placeholder",
    JWT_SECRET_KEY="test-secret",
)
sys.path.insert(0, str(BACKEND))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from api import profile as profile_api  # noqa: E402
from api.auth import get_current_user  # noqa: E402
from models.database import Base, get_db  # noqa: E402
from models.schemas import TokenData  # noqa: E402

PROFILE = {
    "age": 30,
    "sex": "male",
    "height_inches": 70,
    "current_weight_lbs": 200,
    "goal_type": "cut",
    "activity_level": "moderately_active",
}
MANUAL = {"calories": 2200, "protein_g": 190, "carbs_g": 210, "fat_g": 65}


@pytest.fixture
def client(tmp_path):
    engine = create_engine(
        f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False}
    )
    # Mimic an existing deployment: the new settings table does not exist yet
    tables = [t for t in Base.metadata.sorted_tables if t.name != "macro_settings"]
    Base.metadata.create_all(engine, tables=tables)
    Session = sessionmaker(bind=engine, autoflush=False)

    def override_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app = FastAPI()
    app.include_router(profile_api.router, prefix="/api/profile")
    user = {"id": "user-a"}
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: TokenData(
        user_id=user["id"], email=f"{user['id']}@healthrag.local"
    )

    test_client = TestClient(app)
    test_client.user = user
    yield test_client
    engine.dispose()


def test_create_profile_calculates_targets(client):
    created = client.post("/api/profile", json=PROFILE)
    assert created.status_code == 201, created.text

    targets = client.get("/api/profile/targets").json()
    # Mifflin-St Jeor: BMR 1873.8, x1.55 = 2904, cut -500 = 2404
    assert targets["bmr"] == pytest.approx(1873.8, abs=0.5)
    assert targets["tdee"] == 2904
    assert targets["effective"] == {
        "calories": 2404, "protein_g": 200, "carbs_g": 244, "fat_g": 70,
    }
    assert targets["is_custom"] is False
    assert created.json()["target_calories"] == 2404
    assert created.json()["target_protein_g"] == 200


def test_manual_targets_persist_through_profile_changes_and_reset(client):
    client.post("/api/profile", json=PROFILE)

    assert client.put("/api/profile/targets", json=MANUAL).json()["is_custom"] is True
    client.put("/api/profile", json={"current_weight_lbs": 190})

    targets = client.get("/api/profile/targets").json()
    assert targets["effective"] == MANUAL
    assert targets["calculated"]["protein_g"] == 190
    assert targets["activity_level"] == "moderately_active"
    assert client.get("/api/profile").json()["target_calories"] == 2200

    reset = client.delete("/api/profile/targets").json()
    assert reset["is_custom"] is False
    assert reset["effective"] == reset["calculated"]
    assert client.get("/api/profile").json()["target_calories"] == reset["calculated"]["calories"]


def test_targets_are_per_user(client):
    client.post("/api/profile", json=PROFILE)
    client.put("/api/profile/targets", json=MANUAL)

    client.user["id"] = "user-b"
    assert client.get("/api/profile/targets").status_code == 404
    client.post("/api/profile", json=PROFILE)
    assert client.get("/api/profile/targets").json()["is_custom"] is False
    client.put("/api/profile/targets", json={**MANUAL, "calories": 1800})

    client.user["id"] = "user-a"
    assert client.get("/api/profile/targets").json()["effective"] == MANUAL


def test_incomplete_profile_has_no_targets(client):
    client.post("/api/profile", json={"age": 30})
    targets = client.get("/api/profile/targets").json()
    assert targets["effective"] is None
    assert targets["tdee"] is None


def test_deleting_profile_clears_manual_targets(client):
    client.post("/api/profile", json=PROFILE)
    client.put("/api/profile/targets", json=MANUAL)
    assert client.delete("/api/profile").status_code == 204

    client.post("/api/profile", json=PROFILE)
    assert client.get("/api/profile/targets").json()["is_custom"] is False


@pytest.mark.parametrize("bad", [
    {**MANUAL, "calories": 100},
    {**MANUAL, "protein_g": -1},
    {"calories": 2000},
])
def test_invalid_manual_targets_rejected(client, bad):
    client.post("/api/profile", json=PROFILE)
    assert client.put("/api/profile/targets", json=bad).status_code == 422


def test_invalid_activity_level_rejected(client):
    response = client.post("/api/profile", json={**PROFILE, "activity_level": "couch"})
    assert response.status_code == 422
