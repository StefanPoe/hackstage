"""Comprehensive tests for SPONSURF Phase 4 Self-Improvement active learning API."""

from __future__ import annotations

import asyncio
import sys
import types
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database  # noqa: E402
from routers import learning  # noqa: E402
from services import status_engine  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_learning_env(tmp_path, monkeypatch):
    """Isolate SQLite DB, media dirs, dedupe cache, and WS broadcasts per test."""
    db_dir = tmp_path / "data"
    evidence_dir = db_dir / "evidence"
    logos_dir = db_dir / "logos"
    uploads_dir = db_dir / "uploads"
    for d in (db_dir, evidence_dir, logos_dir, uploads_dir):
        d.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(database, "DB_DIR", db_dir)
    monkeypatch.setattr(database, "DB_PATH", db_dir / "test_hackstage.db")
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence_dir)
    monkeypatch.setattr(database, "LOGOS_DIR", logos_dir)
    monkeypatch.setattr(database, "UPLOADS_DIR", uploads_dir)

    learning._RECENT_REVIEW_CACHE.clear()
    database.init_db()

    broadcasts: list[tuple[str, dict[str, Any]]] = []

    async def fake_broadcast(event_type: str, payload: dict[str, Any]) -> None:
        broadcasts.append((event_type, payload))

    monkeypatch.setattr(learning.broadcaster, "broadcast", fake_broadcast)

    return {
        "db_path": db_dir / "test_hackstage.db",
        "evidence_dir": evidence_dir,
        "logos_dir": logos_dir,
        "broadcasts": broadcasts,
    }


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(learning.router)
    return TestClient(app)


def _create_brand(name: str, with_obligation: bool = True) -> dict[str, Any]:
    obligations = (
        [{"metric_kind": "logo_screentime", "label": "Logo Screentime", "target_value": 60.0, "unit": "sec"}]
        if with_obligation
        else []
    )
    return status_engine.create_brand(name=name, tier="gold", keywords=[name], obligations=obligations)


def test_summary_empty_db(client):
    res = client.get("/api/learning/summary")
    assert res.status_code == 200
    data = res.json()
    assert data["pending_count"] == 0
    assert data["accepted_count"] == 0
    assert data["denied_count"] == 0
    assert data["accuracy_pct"] is None
    assert data["templates_learned"] == 0
    assert data["positive_keywords_learned"] == 0
    assert data["negative_rules_learned"] == 0
    assert data["per_brand"] == []


def test_simulate_review_errors_and_success(client, isolated_learning_env):
    # No brands exist -> 400
    res_empty = client.post("/api/learning/reviews/simulate")
    assert res_empty.status_code == 400

    # Unknown brand_id -> 404
    res_missing = client.post("/api/learning/reviews/simulate", json={"brand_id": "brd_nonexistent"})
    assert res_missing.status_code == 404

    b1 = _create_brand("Red Bull")
    b2 = _create_brand("Spotify")

    # Simulate default (picks first brand)
    res = client.post("/api/learning/reviews/simulate")
    assert res.status_code == 200
    rev = res.json()
    assert rev["brand_id"] == b1["id"]
    assert rev["brand_name"] == "Red Bull"
    assert rev["confidence"] == pytest.approx(0.61)
    assert rev["method"] == "orb"
    assert rev["matched_text"] == "Red Bull"
    assert rev["status"] == "pending"
    assert rev["crop_url"].startswith("/media/evidence/crop_sim_")
    assert rev["crop_url"].endswith(".jpg")

    crop_file = isolated_learning_env["evidence_dir"] / Path(rev["crop_url"]).name
    assert crop_file.is_file()
    assert crop_file.read_bytes()[:2] == b"\xff\xd8"  # Valid JPEG header

    # Verify WS broadcast learning.review_needed
    assert any(evt == "learning.review_needed" and p["id"] == rev["id"] for evt, p in isolated_learning_env["broadcasts"])

    # Simulate explicit second brand with an existing logo file
    logo_path = isolated_learning_env["logos_dir"] / "spotify_logo.jpg"
    learning._render_simulated_crop("Spotify Logo", None, logo_path)
    status_engine.set_brand_logo(b2["id"], "spotify_logo.jpg")

    res2 = client.post("/api/learning/reviews/simulate", json={"brand_id": b2["id"]})
    assert res2.status_code == 200
    rev2 = res2.json()
    assert rev2["brand_id"] == b2["id"]
    crop_file2 = isolated_learning_env["evidence_dir"] / Path(rev2["crop_url"]).name
    assert crop_file2.is_file()
    assert crop_file2.read_bytes()[:2] == b"\xff\xd8"


def test_list_reviews_ordering_and_filters(client):
    b1 = _create_brand("Brand Alpha")
    b2 = _create_brand("Brand Beta")

    r1 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    r2 = client.post("/api/learning/reviews/simulate", json={"brand_id": b2["id"]}).json()
    r3 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()

    all_pending = client.get("/api/learning/reviews").json()
    assert [r["id"] for r in all_pending] == [r3["id"], r2["id"], r1["id"]]

    b1_only = client.get(f"/api/learning/reviews?brand_id={b1['id']}").json()
    assert [r["id"] for r in b1_only] == [r3["id"], r1["id"]]

    limited = client.get("/api/learning/reviews?limit=2").json()
    assert len(limited) == 2
    assert [r["id"] for r in limited] == [r3["id"], r2["id"]]


def test_accept_review_creates_detection_rules_and_clears_cache(client, isolated_learning_env, monkeypatch):
    b1 = _create_brand("Red Bull")
    b2 = _create_brand("Monster")

    # Track clear_logo_cache calls safely via fake cv_engine.detector
    cache_clears: list[bool] = []
    fake_detector = types.SimpleNamespace(clear_logo_cache=lambda: cache_clears.append(True))
    fake_cv_engine = types.ModuleType("cv_engine")
    fake_cv_engine.detector = fake_detector  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "cv_engine", fake_cv_engine)
    monkeypatch.setitem(sys.modules, "cv_engine.detector", fake_detector)

    # 404 for unknown review
    assert client.post("/api/learning/reviews/rev_missing/accept").status_code == 404

    sim = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()

    # 404 if target brand_id in body doesn't exist
    assert client.post(f"/api/learning/reviews/{sim['id']}/accept", json={"brand_id": "brd_nope"}).status_code == 404

    # Accept with default (empty) body
    res = client.post(f"/api/learning/reviews/{sim['id']}/accept")
    assert res.status_code == 200
    body = res.json()

    assert body["review"]["status"] == "accepted"
    assert body["review"]["resolved_brand_id"] == b1["id"]
    assert body["review"]["resolved_at"] is not None
    assert "Accepted review" in body["message"]

    # Detection committed with confidence >= 0.85 and metadata
    det_event = body["detection"]["event"]
    assert det_event["brand_id"] == b1["id"]
    assert det_event["kind"] == "logo_screentime"
    assert det_event["value"] == pytest.approx(1.5)
    assert det_event["confidence"] == pytest.approx(0.85)
    assert det_event["metadata"]["learned_from_review"] == sim["id"]
    assert det_event["metadata"]["method"] == "orb"

    # Brand progress updated
    updated_brand = status_engine.get_brand(b1["id"])
    assert updated_brand is not None
    assert updated_brand["logo_screentime_sec"] == pytest.approx(1.5)

    # Rules created: positive_template + positive_keyword
    rules = body["rules_created"]
    rule_types = {r["rule_type"] for r in rules}
    assert rule_types == {"positive_template", "positive_keyword"}

    tpl_rule = next(r for r in rules if r["rule_type"] == "positive_template")
    assert tpl_rule["value"].startswith(f"/media/logos/learned_{b1['id']}_")
    assert tpl_rule["value"].endswith(".jpg")
    copied_logo = isolated_learning_env["logos_dir"] / Path(tpl_rule["value"]).name
    assert copied_logo.is_file()

    kw_rule = next(r for r in rules if r["rule_type"] == "positive_keyword")
    assert kw_rule["value"] == "red bull"

    # Logo cache cleared & WS broadcast sent
    assert len(cache_clears) >= 1
    assert any(
        evt == "learning.review_resolved" and p["review_id"] == sim["id"] and p["status"] == "accepted"
        for evt, p in isolated_learning_env["broadcasts"]
    )

    # Re-accepting an already resolved review -> 400
    assert client.post(f"/api/learning/reviews/{sim['id']}/accept").status_code == 400

    # Second accept for same brand with same matched_text should NOT duplicate positive_keyword
    sim2 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    res2 = client.post(f"/api/learning/reviews/{sim2['id']}/accept")
    assert res2.status_code == 200
    rules2 = res2.json()["rules_created"]
    assert [r["rule_type"] for r in rules2] == ["positive_template"]

    # Accept with brand reassignment (b1 -> b2)
    sim3 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    res3 = client.post(f"/api/learning/reviews/{sim3['id']}/accept", json={"brand_id": b2["id"]})
    assert res3.status_code == 200
    data3 = res3.json()
    assert data3["review"]["resolved_brand_id"] == b2["id"]
    assert data3["detection"]["event"]["brand_id"] == b2["id"]
    assert all(r["brand_id"] == b2["id"] for r in data3["rules_created"])


def test_deny_review_creates_negative_keyword_and_dhash(client, isolated_learning_env):
    b1 = _create_brand("Coca-Cola")

    assert client.post("/api/learning/reviews/rev_missing/deny").status_code == 404

    sim = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    res = client.post(f"/api/learning/reviews/{sim['id']}/deny")
    assert res.status_code == 200
    data = res.json()

    assert data["review"]["status"] == "denied"
    assert data["review"]["resolved_at"] is not None
    assert "Denied review" in data["message"]

    rules = data["rules_created"]
    by_type = {r["rule_type"]: r for r in rules}
    assert set(by_type.keys()) == {"negative_keyword", "negative_hash"}
    assert by_type["negative_keyword"]["value"] == "coca-cola"

    dhash_val = by_type["negative_hash"]["value"]
    assert len(dhash_val) == 16
    int(dhash_val, 16)  # Must be valid 64-bit hex

    # No detection event committed on deny
    updated_brand = status_engine.get_brand(b1["id"])
    assert updated_brand is not None
    assert updated_brand["logo_screentime_sec"] == 0.0

    # WS broadcast sent
    assert any(
        evt == "learning.review_resolved" and p["review_id"] == sim["id"] and p["status"] == "denied"
        for evt, p in isolated_learning_env["broadcasts"]
    )

    # Re-denying -> 400
    assert client.post(f"/api/learning/reviews/{sim['id']}/deny").status_code == 400


def test_rules_list_filter_and_delete(client, monkeypatch):
    b1 = _create_brand("Nike")
    b2 = _create_brand("Adidas")

    cache_clears: list[bool] = []
    fake_detector = types.SimpleNamespace(clear_logo_cache=lambda: cache_clears.append(True))
    fake_cv_engine = types.ModuleType("cv_engine")
    fake_cv_engine.detector = fake_detector  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "cv_engine", fake_cv_engine)
    monkeypatch.setitem(sys.modules, "cv_engine.detector", fake_detector)

    s1 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    client.post(f"/api/learning/reviews/{s1['id']}/accept")

    s2 = client.post("/api/learning/reviews/simulate", json={"brand_id": b2["id"]}).json()
    client.post(f"/api/learning/reviews/{s2['id']}/deny")

    all_rules = client.get("/api/learning/rules").json()
    assert len(all_rules) == 4
    assert all(r["brand_name"] in ("Nike", "Adidas") for r in all_rules)

    nike_rules = client.get(f"/api/learning/rules?brand_id={b1['id']}").json()
    assert len(nike_rules) == 2
    assert all(r["brand_name"] == "Nike" for r in nike_rules)

    tpl_rules = client.get("/api/learning/rules?rule_type=positive_template").json()
    assert len(tpl_rules) == 1
    tpl_id = tpl_rules[0]["id"]

    cache_clears.clear()
    del_res = client.delete(f"/api/learning/rules/{tpl_id}")
    assert del_res.status_code == 200
    assert del_res.json() == {"deleted": tpl_id}
    assert len(cache_clears) == 1

    # Deleting again -> 404
    assert client.delete(f"/api/learning/rules/{tpl_id}").status_code == 404


def test_summary_aggregates_and_per_brand_breakdown(client):
    b1 = _create_brand("Red Bull")
    b2 = _create_brand("Spotify")

    # b1: 2 accepted, 1 pending
    r1 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    client.post(f"/api/learning/reviews/{r1['id']}/accept")
    r2 = client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]}).json()
    client.post(f"/api/learning/reviews/{r2['id']}/accept")
    client.post("/api/learning/reviews/simulate", json={"brand_id": b1["id"]})

    # b2: 1 denied
    r4 = client.post("/api/learning/reviews/simulate", json={"brand_id": b2["id"]}).json()
    client.post(f"/api/learning/reviews/{r4['id']}/deny")

    summary = client.get("/api/learning/summary").json()
    assert summary["pending_count"] == 1
    assert summary["accepted_count"] == 2
    assert summary["denied_count"] == 1
    assert summary["accuracy_pct"] == pytest.approx(66.7)
    assert summary["templates_learned"] == 2
    assert summary["positive_keywords_learned"] == 1  # deduplicated
    assert summary["negative_rules_learned"] == 2  # negative_keyword + negative_hash

    per_brand = {b["brand_id"]: b for b in summary["per_brand"]}
    assert set(per_brand.keys()) == {b1["id"], b2["id"]}
    assert per_brand[b1["id"]]["pending"] == 1
    assert per_brand[b1["id"]]["accepted"] == 2
    assert per_brand[b1["id"]]["denied"] == 0
    assert per_brand[b1["id"]]["templates_count"] == 2
    assert per_brand[b1["id"]]["positive_keywords_count"] == 1
    assert per_brand[b1["id"]]["negative_rules_count"] == 0

    assert per_brand[b2["id"]]["pending"] == 0
    assert per_brand[b2["id"]]["accepted"] == 0
    assert per_brand[b2["id"]]["denied"] == 1
    assert per_brand[b2["id"]]["negative_rules_count"] == 2


def test_queue_uncertain_review_dedupe_and_broadcast(isolated_learning_env, monkeypatch):
    b1 = _create_brand("Pepsi")
    now_holder = [1000.0]
    monkeypatch.setattr(learning.time, "monotonic", lambda: now_holder[0])

    async def _run():
        first = await learning.queue_uncertain_review(
            source_id="cam_1",
            source_name="Main Stage Cam",
            brand_id=b1["id"],
            brand_name=b1["name"],
            kind="logo_screentime",
            value=2.0,
            confidence=0.58,
            method="orb",
            matched_text="Pepsi",
            bbox=[0.1, 0.2, 0.3, 0.4],
            crop_url="/media/evidence/c1.jpg",
            evidence_url="/media/evidence/e1.jpg",
        )
        assert first is not None
        assert first.brand_id == b1["id"]
        assert first.bbox == [0.1, 0.2, 0.3, 0.4]

        # Within 10s for same (source_id, brand_id, method) -> deduped (None)
        now_holder[0] = 1005.0
        dup = await learning.queue_uncertain_review(
            source_id="cam_1",
            source_name="Main Stage Cam",
            brand_id=b1["id"],
            brand_name=b1["name"],
            kind="logo_screentime",
            value=2.0,
            confidence=0.59,
            method="orb",
        )
        assert dup is None

        # Different method within 10s -> NOT deduped
        diff_method = await learning.queue_uncertain_review(
            source_id="cam_1",
            source_name="Main Stage Cam",
            brand_id=b1["id"],
            brand_name=b1["name"],
            kind="logo_screentime",
            value=2.0,
            confidence=0.60,
            method="ocr",
        )
        assert diff_method is not None

        # After 10s elapsed -> allowed again
        now_holder[0] = 1011.0
        after_window = await learning.queue_uncertain_review(
            source_id="cam_1",
            source_name="Main Stage Cam",
            brand_id=b1["id"],
            brand_name=b1["name"],
            kind="logo_screentime",
            value=2.0,
            confidence=0.62,
            method="orb",
        )
        assert after_window is not None

    asyncio.run(_run())

    needed_events = [p for evt, p in isolated_learning_env["broadcasts"] if evt == "learning.review_needed"]
    assert len(needed_events) == 3
