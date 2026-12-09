"""
Cross-user isolation tests for the FastAPI backend and the SQLite loggers.

Everything runs against temporary databases. Skipped when the backend
requirements (backend/requirements.txt) are not installed.
"""

import os
import sqlite3
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("supabase")

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"

TEST_ENV = {
    "SUPABASE_URL": "https://placeholder.supabase.co",
    "SUPABASE_KEY": "placeholder-anon-key",
    "SUPABASE_SERVICE_KEY": "placeholder-service-key",
    "JWT_SECRET_KEY": "unit-test-secret",
    "DATABASE_URL": "sqlite://",  # never a real database
    "ENVIRONMENT": "development",
}
os.environ.update(TEST_ENV)
sys.path.insert(0, str(BACKEND))
sys.path.insert(1, str(ROOT / "src"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

import main  # noqa: E402
from api import auth  # noqa: E402
from models import database  # noqa: E402
from services.food_service import FoodService, get_food_service  # noqa: E402
from services.workout_service import WorkoutService, get_workout_service  # noqa: E402
from food_logger import Food, FoodLogger  # noqa: E402
from meal_templates import MealTemplateManager  # noqa: E402
from workout_logger import WorkoutLog, WorkoutLogger, WorkoutSet  # noqa: E402

DAY = "2025-01-05"


@pytest.fixture
def env(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path}/api.db", connect_args={"check_same_thread": False})
    database.Base.metadata.create_all(engine)
    Session = sessionmaker(autoflush=False, bind=engine)

    def get_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    food = FoodService(str(tmp_path / "food.db"))
    work = WorkoutService(str(tmp_path / "workouts.db"))
    monkeypatch.setattr(auth, "DEV_MODE", False)
    monkeypatch.setattr(auth.settings, "jwt_secret_key", "unit-test-secret")
    main.app.dependency_overrides.update({
        database.get_db: get_db,
        get_food_service: lambda: food,
        get_workout_service: lambda: work,
    })
    yield {"client": TestClient(main.app), "food": food, "work": work, "tmp": tmp_path}
    main.app.dependency_overrides.clear()


def hdr(user):
    token = auth.create_access_token({"sub": user, "email": f"{user}@example.com"})
    return {"Authorization": f"Bearer {token}"}


def log_food(client, user, name="Secret Stew", day=DAY, calories=500):
    response = client.post("/api/nutrition/foods", headers=hdr(user), json={
        "date": day, "food_name": name, "calories": calories,
        "protein_g": 10, "carbs_g": 10, "fat_g": 10, "meal_type": "lunch"})
    assert response.status_code == 201, response.text
    return response.json()


def log_workout(client, user, name="Private Push", day=DAY):
    response = client.post("/api/workouts/sessions", headers=hdr(user), json={
        "date": day, "workout_name": name, "sets": [
            {"set_number": 1, "exercise_name": "Bench", "weight_lbs": 185,
             "reps_completed": 8, "rir": 2}]})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def log_weight(client, user, weight, day=DAY, **extra):
    response = client.post("/api/weight/entries", headers=hdr(user),
                           json={"date": day, "weight_lbs": weight, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def weights(client, user):
    return client.get("/api/weight/entries", headers=hdr(user)).json()


# ---------------- food

def test_food_is_private(env):
    c = env["client"]
    log_food(c, "alice")

    assert len(c.get(f"/api/nutrition/foods?log_date={DAY}", headers=hdr("alice")).json()) == 1
    assert c.get(f"/api/nutrition/foods?log_date={DAY}", headers=hdr("bob")).json() == []
    totals = c.get(f"/api/nutrition/daily-totals?log_date={DAY}", headers=hdr("bob")).json()
    assert totals["total_calories"] == 0 and totals["entries"] == []
    assert c.get("/api/nutrition/search?q=Secret", headers=hdr("bob")).json() == []
    assert len(c.get("/api/nutrition/search?q=Secret", headers=hdr("alice")).json()) == 1
    # starter foods stay shared
    assert c.get("/api/nutrition/search?q=Chicken", headers=hdr("bob")).json()
    assert env["food"].get_weekly_average("bob", DAY)["days_logged"] == 0


def test_copy_yesterday_only_copies_own_meals(env):
    c = env["client"]
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    log_food(c, "alice", day=yesterday)

    response = c.post("/api/nutrition/meals/copy-yesterday", headers=hdr("bob"))
    assert "Copied 0" in response.json()["detail"]
    response = c.post("/api/nutrition/meals/copy-yesterday", headers=hdr("alice"))
    assert "Copied 1" in response.json()["detail"]
    assert c.get(f"/api/nutrition/daily-totals", headers=hdr("bob")).json()["entry_count"] == 0


def test_cannot_use_or_delete_another_users_food(env):
    c = env["client"]
    entry_id = log_food(c, "alice")["id"]
    logger = env["food"].logger
    food_id = logger.search_foods("Secret", user_id="alice")[0].food_id

    assert env["food"].get_food("bob", food_id) is None
    with pytest.raises(ValueError):
        env["food"].log_food_entry("bob", food_id, 1.0, DAY)
    logger.delete_entry(entry_id, user_id="bob")
    assert logger.get_daily_nutrition(DAY, "alice").entry_count == 1


def test_branded_food_collision_does_not_return_other_users_food(env):
    food = env["food"]
    args = dict(name="Bar", serving_size="1", calories=1, protein_g=1,
                carbs_g=1, fat_g=1, brand="Acme")
    food.add_food("alice", **args)
    with pytest.raises(ValueError):
        food.add_food("bob", **args)


# ---------------- workouts

def test_workouts_are_private(env):
    c = env["client"]
    workout_id = log_workout(c, "alice")

    assert c.get(f"/api/workouts/sessions/{workout_id}", headers=hdr("bob")).status_code == 404
    assert c.get("/api/workouts/sessions", headers=hdr("bob")).json() == []
    assert c.get(f"/api/workouts/sessions?start_date=2000-01-01", headers=hdr("bob")).json() == []
    assert len(c.get("/api/workouts/sessions", headers=hdr("alice")).json()) == 1
    assert env["work"].logger.get_exercise_history("Bench", user_id="bob") == []


def test_delete_workout(env):
    c = env["client"]
    workout_id = log_workout(c, "alice")
    keep = log_workout(c, "alice", name="Keep")
    url = f"/api/workouts/sessions/{workout_id}"

    assert c.delete(url, headers=hdr("bob")).status_code == 404
    assert c.get(url, headers=hdr("alice")).status_code == 200

    assert c.delete(url, headers=hdr("alice")).status_code == 204
    assert c.get(url, headers=hdr("alice")).status_code == 404
    assert c.delete(url, headers=hdr("alice")).status_code == 404
    with sqlite3.connect(env["tmp"] / "workouts.db") as conn:
        assert conn.execute("SELECT DISTINCT workout_id FROM sets").fetchall() == [(keep,)]


# ---------------- weight

def test_weight_same_date_for_two_users(env):
    c = env["client"]
    log_weight(c, "alice", 180)
    log_weight(c, "bob", 150)
    log_weight(c, "bob", 151)

    assert [e["weight_lbs"] for e in weights(c, "alice")] == [180]
    assert [e["weight_lbs"] for e in weights(c, "bob")] == [151]
    trend = c.get("/api/weight/trend", headers=hdr("bob")).json()
    assert [e["user_id"] for e in trend["entries"]] == ["bob"]


def expected_trend(values):
    trend = [values[0]]
    for value in values[1:]:
        trend.append(0.3 * value + 0.7 * trend[-1])
    return trend


def assert_trend(client, user, values):
    entries = weights(client, user)
    assert [e["weight_lbs"] for e in entries] == values
    assert [e["trend_weight_lbs"] for e in entries] == pytest.approx(expected_trend(values), abs=0.06)


def test_weight_upsert_and_backdated_trend(env):
    c = env["client"]
    first = log_weight(c, "alice", 200, "2025-01-02", notes="am")
    log_weight(c, "alice", 190, "2025-01-03")
    log_weight(c, "bob", 120, "2025-01-02")

    updated = log_weight(c, "alice", 210, "2025-01-02")
    assert updated["id"] == first["id"] and updated["notes"] == "am"
    assert_trend(c, "alice", [210, 190])

    backdated = log_weight(c, "alice", 220, "2025-01-01")
    assert backdated["trend_weight_lbs"] == pytest.approx(220)
    assert_trend(c, "alice", [220, 210, 190])
    assert_trend(c, "bob", [120])


# ---------------- profile and sync

def test_profile_is_private(env):
    c = env["client"]
    body = {"email": "alice@example.com", "name": "Alice"}
    assert c.post("/api/profile", headers=hdr("alice"), json=body).status_code == 201

    assert c.get("/api/profile", headers=hdr("bob")).status_code == 404
    assert c.put("/api/profile", headers=hdr("bob"), json={"name": "x"}).status_code == 404
    assert c.delete("/api/profile", headers=hdr("bob")).status_code == 404
    assert c.get("/api/profile", headers=hdr("alice")).json()["name"] == "Alice"


def test_sync_push_cannot_touch_other_users_data(env):
    c = env["client"]
    alice = log_weight(c, "alice", 180)
    stamp = "2030-01-01T00:00:00"

    response = c.post("/api/sync/changes", headers=hdr("bob"), json={"weight_entries": [
        {"id": alice["id"], "date": DAY, "weight_lbs": 1, "user_id": "alice", "created_at": stamp},
        {"id": 999, "date": "2025-01-06", "weight_lbs": 150, "created_at": stamp},
    ]})
    assert response.status_code == 200, response.text

    assert [e["weight_lbs"] for e in weights(c, "alice")] == [180]
    bobs = weights(c, "bob")
    assert [e["weight_lbs"] for e in bobs] == [1, 150]
    assert 999 not in [e["id"] for e in bobs]
    assert all(e["trend_weight_lbs"] is not None for e in bobs)


# ---------------- auth

def auth_state(**overrides):
    """Import api.auth in a clean process and report (DEV_MODE)."""
    result = subprocess.run(
        [sys.executable, "-c", "from api import auth; print(auth.DEV_MODE)"],
        cwd=BACKEND, env={**os.environ, **TEST_ENV, **overrides},
        capture_output=True, text=True, check=True)
    return result.stdout.strip().splitlines()[-1]


@pytest.mark.parametrize("overrides,expected", [
    ({}, "True"),
    ({"ENVIRONMENT": "production"}, "False"),
    ({"ENVIRONMENT": "production", "SUPABASE_URL": "", "SUPABASE_KEY": ""}, "False"),
    # configured but client init fails: must not fall back to the bypass
    ({"SUPABASE_URL": "https://real.supabase.co", "SUPABASE_KEY": "bad"}, "False"),
])
def test_dev_mode_only_in_unconfigured_development(overrides, expected):
    assert auth_state(**overrides) == expected


@pytest.mark.parametrize("secret", ["", "your-secret-key-here"])
def test_unusable_jwt_secret_is_rejected(env, monkeypatch, secret):
    headers = hdr("alice")
    monkeypatch.setattr(auth.settings, "jwt_secret_key", secret)
    assert env["client"].get("/api/auth/me", headers=headers).status_code == 503


def test_invalid_token_rejected(env):
    response = env["client"].get("/api/workouts/sessions", headers={"Authorization": "Bearer junk"})
    assert response.status_code == 401


def test_logout_does_not_sign_out_shared_client(env, monkeypatch):
    class Client:
        class auth:
            @staticmethod
            def sign_out():
                raise AssertionError("shared client signed out")

    monkeypatch.setattr(auth, "supabase", Client())
    assert env["client"].post("/api/auth/logout", headers=hdr("alice")).status_code == 200


def test_dev_user_shares_local_data_with_streamlit(env, monkeypatch):
    c = env["client"]
    logger = env["food"].logger
    chicken = logger.search_foods("Chicken")[0]
    logger.log_food(chicken.food_id, 1.0, DAY, meal_type="meal")  # as Streamlit does
    log_food(c, "alice")
    monkeypatch.setattr(auth, "DEV_MODE", True)
    headers = {"Authorization": "Bearer anything"}

    entries = c.get(f"/api/nutrition/foods?log_date={DAY}", headers=headers).json()
    assert [e["food_name"] for e in entries] == ["Chicken Breast"]
    assert logger.get_daily_nutrition(DAY).entry_count == 1  # alice not mixed in


def test_templates_ignore_other_users_entries(env):
    for _ in range(3):
        log_food(env["client"], "alice")
    path = str(env["tmp"] / "food.db")
    assert MealTemplateManager(path, FoodLogger(path)).get_frequent_foods() == []


# ---------------- migrations

def test_food_migration_keeps_rows_and_privacy(tmp_path):
    path = str(tmp_path / "food.db")
    with sqlite3.connect(path) as conn:
        conn.executescript("""
            CREATE TABLE foods (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, brand TEXT,
                serving_size TEXT NOT NULL, calories REAL NOT NULL, protein_g REAL NOT NULL,
                carbs_g REAL NOT NULL, fat_g REAL NOT NULL, source TEXT DEFAULT 'user', barcode TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(name, brand, serving_size));
            CREATE TABLE food_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
                food_id INTEGER NOT NULL, servings REAL NOT NULL, calories REAL NOT NULL,
                protein_g REAL NOT NULL, carbs_g REAL NOT NULL, fat_g REAL NOT NULL, meal_type TEXT,
                notes TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
            INSERT INTO foods (name, serving_size, calories, protein_g, carbs_g, fat_g)
                VALUES ('Chicken Breast', '100g', 165, 31, 0, 3.6), ('Grandma Pie', '1', 400, 4, 50, 20);
            INSERT INTO food_entries (date, food_id, servings, calories, protein_g, carbs_g, fat_g)
                VALUES ('2025-01-05', 2, 1, 400, 4, 50, 20);
        """)

    FoodLogger(path)
    logger = FoodLogger(path)  # idempotent

    assert logger.get_daily_nutrition(DAY).total_calories == 400
    assert logger.search_foods("Pie")[0].name == "Grandma Pie"
    assert logger.search_foods("Pie", user_id="bob") == []
    assert logger.search_foods("Chicken", user_id="bob")
    assert logger.get_daily_nutrition(DAY, "bob").entry_count == 0
    assert logger.add_food(Food(None, "Mine", None, "1", 1, 1, 1, 1)) == 3


def test_workout_migration_keeps_rows(tmp_path):
    path = str(tmp_path / "workouts.db")
    with sqlite3.connect(path) as conn:
        conn.executescript("""
            CREATE TABLE workouts (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
                workout_name TEXT NOT NULL, duration_minutes INTEGER, overall_pump INTEGER,
                overall_soreness INTEGER, overall_difficulty INTEGER, notes TEXT,
                completed BOOLEAN DEFAULT 1, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
            INSERT INTO workouts (date, workout_name) VALUES ('2025-01-05', 'Old');
        """)

    WorkoutLogger(path)
    logger = WorkoutLogger(path)

    assert logger.get_workout(1).workout_name == "Old"
    assert logger.get_workout(1, "bob") is None
    assert logger.delete_workout(1, "bob") is False
    new_id = logger.log_workout(WorkoutLog(None, DAY, "New", [WorkoutSet("Squat", 1, 1, 1)], 1, 1, 1, 1))
    assert new_id == 2
    assert sorted(w.workout_name for w in logger.get_recent_workouts()) == ["New", "Old"]
    assert logger.delete_workout(1) is True


def test_weight_constraint_migration(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path}/old.db")
    with engine.begin() as conn:
        # Schema as produced by the previous model
        conn.execute(text("""
            CREATE TABLE weight_entries (id INTEGER NOT NULL, user_id VARCHAR NOT NULL,
                date VARCHAR NOT NULL, weight_lbs FLOAT NOT NULL, trend_weight_lbs FLOAT,
                notes TEXT, created_at DATETIME, PRIMARY KEY (id), UNIQUE (date),
                FOREIGN KEY(user_id) REFERENCES user_profiles (id))"""))
        conn.execute(text("CREATE INDEX ix_weight_entries_id ON weight_entries (id)"))
        conn.execute(text("INSERT INTO weight_entries VALUES "
                          "(7, 'alice', '2025-01-05', 180, 180, 'n', '2025-01-05 00:00:00')"))
        before = conn.execute(text("SELECT * FROM weight_entries")).fetchall()

    assert database.migrate_weight_unique_per_user(engine) is True
    assert database.migrate_weight_unique_per_user(engine) is False

    insert = ("INSERT INTO weight_entries (user_id, date, weight_lbs) "
              "VALUES (:u, '2025-01-05', 1)")
    with engine.begin() as conn:
        assert conn.execute(text("SELECT * FROM weight_entries")).fetchall() == before
        conn.execute(text(insert), {"u": "bob"})
    with pytest.raises(Exception, match="UNIQUE"):
        with engine.begin() as conn:
            conn.execute(text(insert), {"u": "alice"})


def test_weight_limit_keeps_newest_entries(env):
    client = env["client"]
    days = [f"2026-01-{n:02d}" for n in range(1, 11)]
    for day in days:
        log_weight(client, "a", 180, day=day)
    response = client.get("/api/weight/entries?limit=3", headers=hdr("a"))
    assert [e["date"] for e in response.json()] == days[-3:]
    trend = client.get("/api/weight/trend?days=7", headers=hdr("a"))
    assert [e["date"] for e in trend.json()["entries"]] == days[-7:]
