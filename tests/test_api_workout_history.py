"""Tests for GET /api/workouts/exercises and /exercises/last, plus POST /sessions."""

import json

import pytest

from tests.test_api_user_scoping import env, hdr  # noqa: F401  (fixture reuse)

BASE = "/api/workouts"


def _post(client, user, day, sets, name="Upper A"):
    r = client.post(f"{BASE}/sessions", headers=hdr(user),
                    json={"date": day, "workout_name": name, "sets": sets})
    assert r.status_code == 201, r.text
    return r.json()


def _s(n, ex, w, reps, rir=2):
    return {"set_number": n, "exercise_name": ex, "weight_lbs": w, "reps_completed": reps, "rir": rir}


def test_search_empty_q_top_by_tier_and_limit(env):
    r = env["client"].get(f"{BASE}/exercises", headers=hdr("a"))
    assert r.status_code == 200
    items = r.json()
    assert len(items) == 20
    assert set(items[0]) == {"name", "tier", "muscle_group", "equipment"}
    assert items[0]["tier"] == "S+"
    order = {"S+": 0, "S": 1, "A": 2}
    tiers = [order[i["tier"]] for i in items]
    assert tiers == sorted(tiers)
    assert len(env["client"].get(f"{BASE}/exercises?limit=5", headers=hdr("a")).json()) == 5
    assert env["client"].get(f"{BASE}/exercises?limit=51", headers=hdr("a")).status_code == 422


def test_search_prefix_first_and_case_insensitive(env):
    items = env["client"].get(f"{BASE}/exercises?q=PRESS&limit=50", headers=hdr("a")).json()
    assert items
    names = [i["name"].lower() for i in items]
    assert all("press" in n for n in names)
    prefix = [n.startswith("press") for n in names]
    assert prefix == sorted(prefix, reverse=True)  # prefix matches grouped first


def test_search_requires_auth(env):
    assert env["client"].get(f"{BASE}/exercises").status_code in (401, 403)


def test_last_returns_most_recent_session_sets(env):
    c = env["client"]
    _post(c, "a", "2025-01-01", [_s(1, "Bench Press", 100, 10)])
    _post(c, "a", "2025-01-08", [_s(1, "Squat", 200, 5), _s(1, "Bench Press", 135, 8, 1),
                                 _s(2, "Bench Press", 135, 7, None)])
    _post(c, "a", "2025-01-03", [_s(1, "Bench Press", 110, 9)])
    r = c.get(f"{BASE}/exercises/last", params={"name": "bench press"}, headers=hdr("a"))
    assert r.status_code == 200
    body = r.json()
    print(json.dumps(body))
    assert body["date"] == "2025-01-08"
    assert body["exercise_name"] == "Bench Press"
    assert body["sets"] == [
        {"set_number": 1, "weight_lbs": 135.0, "reps_completed": 8, "rir": 1},
        {"set_number": 2, "weight_lbs": 135.0, "reps_completed": 7, "rir": 2},
    ]


def test_last_name_with_slash_and_404(env):
    c = env["client"]
    _post(c, "a", "2025-01-01", [_s(1, "Cable Fly / Crossover", 30, 12)])
    ok = c.get(f"{BASE}/exercises/last", params={"name": "Cable Fly / Crossover"}, headers=hdr("a"))
    assert ok.status_code == 200
    r = c.get(f"{BASE}/exercises/last", params={"name": "Nope"}, headers=hdr("a"))
    assert r.status_code == 404
    assert r.json()["detail"] == "No history for this exercise"


def test_last_user_isolation(env):
    c = env["client"]
    _post(c, "a", "2025-01-01", [_s(1, "Bench Press", 100, 10)])
    assert c.get(f"{BASE}/exercises/last", params={"name": "Bench Press"}, headers=hdr("b")).status_code == 404
    assert c.get(f"{BASE}/exercises/last", params={"name": "Bench Press"}, headers=hdr("a")).status_code == 200


def test_post_multi_exercise_session(env):
    c = env["client"]
    body = _post(c, "a", "2025-01-05", [
        _s(1, "Bench Press", 185, 8), _s(2, "Bench Press", 185, 7),
        _s(1, "Row", 120, 10), _s(2, "Row", 120, 9, None),
    ])
    assert [(s["exercise_name"], s["set_number"]) for s in body["sets"]] == [
        ("Bench Press", 1), ("Bench Press", 2), ("Row", 1), ("Row", 2)]
    assert body["sets"][3]["rir"] == 2
    got = c.get(f"{BASE}/sessions/{body['id']}", headers=hdr("a")).json()
    assert [s["set_number"] for s in got["sets"]] == [1, 2, 1, 2]
