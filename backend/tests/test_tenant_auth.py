import asyncio
import os
import tempfile
import threading
import time
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import jwt
import pytest
from PIL import Image
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import database
import main
from main import app
from routers import auth, cv, learning
from services import quota, status_engine, tenancy

SOURCES = "/api/cv/sources"
LIVE = {"source_type": "cctv", "name": "Gate", "state": "live"}


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    for key in list(os.environ):
        if key.startswith("SPONSURF_") or key == "DATABASE_URL":
            monkeypatch.delenv(key)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")


def login(client, name):
    r = client.post("/api/auth/login", json={"email": name+"@example.org", "password": "test-password"})
    assert r.status_code == 200
    data = r.json()
    assert set(data["user"]) == {"id", "email", "role", "tenant_id", "brand_id"}
    return {"Authorization": "Bearer " + data["access_token"]}


@pytest.fixture
def pilot(isolated, monkeypatch, request, tmp_path):
    if getattr(request, "param", "sqlite") == "postgres":
        pgserver = pytest.importorskip("pgserver")
        directory = tempfile.TemporaryDirectory()
        request.addfinalizer(directory.cleanup)
        server = pgserver.get_server(Path(directory.name) / "postgres")
        request.addfinalizer(server.cleanup)
        monkeypatch.setenv("DATABASE_URL", server.get_uri())
    monkeypatch.setattr(database, "EVIDENCE_DIR", tmp_path / "evidence")
    monkeypatch.setattr(main, "EVIDENCE_DIR", database.EVIDENCE_DIR)
    monkeypatch.setenv("SPONSURF_DEMO_STREAMS", "true")
    monkeypatch.setenv("SPONSURF_ENV", "pilot")
    monkeypatch.setenv("SPONSURF_JWT_SECRET", os.urandom(32).hex())
    for name in ("ADMIN", "SPONSOR"):
        monkeypatch.setenv(f"SPONSURF_{name}_EMAIL", name.lower()+"@example.org")
        monkeypatch.setenv(f"SPONSURF_{name}_PASSWORD", "test-password")
    monkeypatch.setenv("SPONSURF_SPONSOR_BRAND_ID", "acme")
    database.init_db()
    with closing(database.get_connection()) as conn:
        conn.execute("INSERT INTO tenants (id,name,max_cameras) VALUES ('other','Other',1)")
        conn.execute("INSERT INTO users (id,email,password_hash,role,tenant_id) "
                     "VALUES ('other','other@example.org',?,'organizer','other')",
                     (auth._hasher.hash("test-password"),))
        conn.commit()
    with TestClient(app) as client:
        yield client


def test_local_default(isolated):
    with TestClient(app) as client:
        assert client.get("/api/auth/me").json()["role"] == "organizer"
        assert client.get(SOURCES+"/quota").json() == {"used": 0, "max_cameras": None, "can_add": True}


def test_session_and_expiry(pilot):
    assert pilot.get(SOURCES).status_code == 401
    assert pilot.get("/api/auth/me").status_code == 401
    assert pilot.get("/media/uploads/unknown").status_code == 401
    assert pilot.post("/api/auth/login", json={"email": "admin@example.org", "password": "wrong"}).status_code == 401
    admin = login(pilot, "ADMIN")
    user = pilot.get("/api/auth/me", headers=admin).json()
    assert user["role"] == "organizer" and user["tenant_id"] == "default"
    assert pilot.get(SOURCES+"/quota", headers=admin).json()["max_cameras"] == 5
    expired = jwt.encode({"sub": user["id"], "exp": 1}, auth.signing_key(), algorithm="HS256")
    for token in ("bad", expired):
        assert pilot.get(SOURCES, headers={"Authorization": "Bearer "+token}).status_code == 401
    with closing(database.get_connection()) as conn:
        conn.execute("DELETE FROM users WHERE id=?", (user["id"],))
        conn.commit()
    assert pilot.get(SOURCES, headers=admin).status_code == 401


def test_sponsor_brand_boundary(pilot):
    sponsor = login(pilot, "sponsor")
    admin = login(pilot, "admin")
    assert pilot.get("/api/auth/me", headers=sponsor).json()["brand_id"] == "acme"
    pilot.post(SOURCES, headers=admin, json=LIVE)
    own = pilot.post(SOURCES, headers=admin, json=dict(LIVE, brand_id="acme", url="private")).json()
    status_engine.record_detection_event(own["id"], "acme", "logo_screentime", 1, .9,
                                         metadata={"url": "private", "excerpt": "private"})
    dash = pilot.get("/api/brands/acme/mini-dash", headers=sponsor).json()
    assert "private" not in str(dash["cctv_detections"])
    assert [s["id"] for s in dash["all_cctv_sources"]] == [own["id"]]
    assert dash["cctv_sources"][0]["url"] is None
    for path in (SOURCES, "/api/brands/other/mini-dash", "/api/status/brands/other/report.pdf",
                 "/api/dashboard/summary", "/media/evidence/unknown"):
        assert pilot.get(path, headers=sponsor).status_code == 403
    assert pilot.post(SOURCES, headers=sponsor, json=LIVE).status_code == 403
    assert pilot.delete("/api/status/brands/acme", headers=sponsor).status_code == 403
    with pytest.raises(WebSocketDisconnect):
        with pilot.websocket_connect("/ws/events", headers=sponsor):
            pytest.fail("Sponsor joined global event stream")


def test_tenant_slots_and_reactivation(pilot):
    admin = login(pilot, "admin")
    pilot.headers.update(login(pilot, "other"))
    paused = pilot.post(SOURCES, json=dict(LIVE, state="paused")).json()["id"]
    live = pilot.post(SOURCES, json=LIVE).json()["id"]
    assert pilot.get(SOURCES+"/quota").json() == {"used": 1, "max_cameras": 1, "can_add": False}
    assert pilot.get(SOURCES+"/"+live, headers=admin).status_code == 404
    assert pilot.get(SOURCES+"/quota", headers=admin).json()["used"] == 0
    assert pilot.post(SOURCES, json=LIVE).status_code == 403
    assert pilot.post(SOURCES, json=dict(LIVE, state="idle")).status_code == 403
    assert pilot.post(SOURCES, json=dict(LIVE, source_type="social_post")).status_code == 201
    assert pilot.patch(f"{SOURCES}/{live}/state", json={"state": "live"}).status_code == 200
    for suffix in ("", "/state"):
        r = pilot.patch(f"{SOURCES}/{paused}{suffix}", json={"state": "live"})
        assert r.status_code == 403 and "slot limit" in r.json()["detail"]
    pilot.patch(f"{SOURCES}/{live}/state", json={"state": "paused"})
    assert pilot.patch(f"{SOURCES}/{paused}/state", json={"state": "live"}).status_code == 200
    pilot.delete(f"{SOURCES}/{paused}")
    assert pilot.get(SOURCES+"/quota").json()["can_add"]


def test_serialized_last_slot(isolated, monkeypatch):
    monkeypatch.setenv("SPONSURF_MAX_CAMERAS", "1")
    database.init_db()

    def create(sid):
        with closing(database.get_connection()) as conn:
            try:
                quota.admit(conn, source_type="cctv")
            except HTTPException as exc:
                return exc.status_code
            conn.execute("INSERT INTO media_sources (id,name,source_type,state) VALUES (?,?,'cctv','live')", (sid, sid))
            conn.commit()
            return 201

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(create, ["a", "b"])) == [201, 403]


def test_explicit_limit_without_auth_and_demo_conversion(isolated, monkeypatch):
    monkeypatch.setenv("SPONSURF_MAX_CAMERAS", "1")
    monkeypatch.setenv("SPONSURF_AUTH_ENABLED", "false")
    with TestClient(app) as client:
        with closing(database.get_connection()) as conn:
            sid, name, filename, *_ = database.DEFAULT_DEMO_CCTVS[0]
            conn.execute("INSERT INTO media_sources (id,name,url,source_type,state) VALUES (?,?,?,'cctv','live')",
                         (sid, name, f"/media/demo_cctv/{filename}"))
            conn.commit()
        assert client.get(SOURCES+"/quota").json()["used"] == 0
        assert client.post(SOURCES, json=LIVE).status_code == 201
        assert client.patch(SOURCES+"/"+sid, json={"url": "webcam://local"}).status_code == 403


def test_browser_session_is_read_only_and_origin_bound(pilot, monkeypatch):
    origin = "https://pilot.sponsurf.ro"
    monkeypatch.setenv("SPONSURF_BROWSER_ORIGIN", origin)
    admin = login(pilot, "admin")
    cookie = "__Host-sponsurf-media=" + admin["Authorization"].split()[1]
    headers = {"cookie": cookie}
    assert pilot.get(SOURCES, headers=headers).status_code == 401
    assert pilot.get(SOURCES+"/unknown/stream", headers=headers).status_code == 404
    assert pilot.get("/media/logos/none", headers={**headers, "sec-fetch-site": "cross-site"}).status_code == 401
    with pytest.raises(WebSocketDisconnect):
        with pilot.websocket_connect("/ws/events", headers={**headers, "origin": "https://demo.sponsurf.ro"}):
            pytest.fail("Cross-origin cookie accepted")
    with pilot.websocket_connect("/ws/events", headers={**headers, "origin": origin}) as ws:
        assert ws.receive_json()["type"] == "system.connected"
    assert "Max-Age=0" in pilot.post("/api/auth/logout", headers=admin).headers["set-cookie"]


@pytest.mark.parametrize("pilot", ["sqlite", "postgres"], indirect=True)
def test_tenant_media_reports_and_concurrent_admission(pilot, monkeypatch):
    admin, other, sponsor = [login(pilot, name) for name in ("admin", "other", "sponsor")]
    assert pilot.get(SOURCES, headers=admin).json() == []
    sid = pilot.post(SOURCES, json=dict(LIVE, brand_id="acme"), headers=admin).json()["id"]
    path = f"{SOURCES}/{sid}"
    for suffix in ("", "/frame.jpg", "/stream", "/telemetry"):
        assert pilot.get(path + suffix, headers=other).status_code == 404
        assert pilot.get(path + suffix, headers=sponsor).status_code == 403
    for headers, code in ((other, 404), (sponsor, 403)):
        for suffix in ("", "/state"):
            assert pilot.patch(path + suffix, json={"state": "paused"}, headers=headers).status_code == code
        assert pilot.delete(path, headers=headers).status_code == code
    assert pilot.get(path, headers=admin).json()["state"] == "live"
    proof = "/media/evidence/brand.jpg"
    Image.new("RGB", (240, 120), "navy").save(database.EVIDENCE_DIR / "brand.jpg")
    status_engine.record_detection_event(sid, "acme", "logo_screentime", 2, .9, evidence_url=proof)
    response = pilot.get(proof, headers=sponsor)
    assert response.status_code == 200 and "no-store" in response.headers["cache-control"]
    assert pilot.get(proof, headers=other).status_code == 404
    assert pilot.get("/media/evidence/unassigned.jpg", headers=sponsor).status_code == 403
    for ext in ("csv", "pdf"):
        url = "/api/status/brands/acme/report." + ext
        report = pilot.get(url, headers=sponsor)
        assert report.status_code == 200
        assert report.content.startswith(b"%PDF") if ext == "pdf" else proof in report.text
        assert pilot.get(url, headers=other).status_code == 404
        assert pilot.get(url.replace("acme", "unassigned"), headers=sponsor).status_code == 403

    # Use separate event loops so synchronous DB work in async handlers actually overlaps.
    paused = [pilot.post(SOURCES, json=dict(LIVE, state="paused"), headers=admin).json()["id"]
              for _ in range(6)]
    gate = threading.Barrier(9, timeout=10)

    def activate(i):
        client = TestClient(app, headers=admin)
        gate.wait()
        if i >= len(paused):
            return client.post(SOURCES, json=LIVE).status_code
        suffix = "/state" if i % 2 else ""
        return client.patch(f"{SOURCES}/{paused[i]}{suffix}", json={"state": "live"}).status_code

    with ThreadPoolExecutor(9) as pool:
        results = list(pool.map(activate, range(9)))
    assert results.count(403) == 5 and set(results) <= {200, 201, 403}
    assert pilot.get(SOURCES+"/quota", headers=admin).json() == {"used": 5, "max_cameras": 5, "can_add": False}
    assert pilot.get(SOURCES+"/quota", headers=other).json()["used"] == 0

    # A bundled source converted to a real camera must pay for its slot.
    demo, name, filename, *_ = database.DEFAULT_DEMO_CCTVS[0]
    with closing(database.get_connection()) as conn:
        conn.execute("INSERT INTO media_sources (id,name,url,source_type,state) VALUES (?,?,?,'cctv','paused')",
                     (demo, name, f"/media/demo_cctv/{filename}"))
        conn.commit()
    assert pilot.patch(f"{SOURCES}/{demo}/state", headers=admin, json={"state": "live"}).status_code == 200
    assert pilot.patch(f"{SOURCES}/{demo}", headers=admin, json={"url": "webcam://local"}).status_code == 403

    # Identical logical keys must be independent, including review dedupe and media retention.
    monkeypatch.setattr(learning, "_RECENT_REVIEW_CACHE", {})
    for tenant_id in ("default", "other"):
        token = tenancy.tenant.set(tenant_id)
        try:
            with closing(database.get_connection()) as conn:
                conn.execute("INSERT INTO brands (id,name) VALUES ('acme','Brand') ON CONFLICT DO NOTHING")
                conn.commit()
            folder = database.media_dir(database.EVIDENCE_DIR)
            folder.mkdir(exist_ok=True)
            evidence = "/media/evidence/proof.jpg"
            if tenant_id == "other":
                assert status_engine._resolve_evidence_file(evidence) is None
            (folder / "proof.jpg").write_text(tenant_id)
            (folder / "stale.jpg").touch()
            assert status_engine._resolve_evidence_file(evidence).read_text() == tenant_id
            review = asyncio.run(learning.queue_uncertain_review(
                "same", "Gate", "acme", "Brand", "logo_screentime", 1.0, 0.6, "orb", evidence_url=evidence))
            assert review is not None
            cv._prune_old_evidence(0)
            assert not (folder / "stale.jpg").exists()
            assert (folder / "proof.jpg").exists()
        finally:
            tenancy.tenant.reset(token)


def test_production_auth_cannot_be_disabled(isolated, monkeypatch):
    monkeypatch.setenv("SPONSURF_ENV", " Production ")
    monkeypatch.setenv("SPONSURF_AUTH_ENABLED", "false")
    monkeypatch.setenv("SPONSURF_JWT_SECRET", " " * 32)
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        with TestClient(app):
            pytest.fail("Started with empty signing key")
    monkeypatch.setenv("SPONSURF_JWT_SECRET", os.urandom(32).hex())
    with TestClient(app) as client:
        assert client.get(SOURCES).status_code == 401


def test_media_cookie_and_explicit_authorization(pilot, monkeypatch):
    monkeypatch.setenv("SPONSURF_BROWSER_ORIGIN", "https://pilot.sponsurf.ro")
    admin = login(pilot, "admin")
    cookie = "__Host-sponsurf-media=" + admin["Authorization"].split()[1]
    path = SOURCES + "/missing/frame.jpg"
    assert pilot.get(path, headers={"cookie": cookie}).status_code == 404
    for extra in ({"origin": "https://demo.sponsurf.ro"}, {"Authorization": ""}, {"Authorization": "bad"}):
        assert pilot.get(path, headers={"cookie": cookie, **extra}).status_code == 401
    assert pilot.get(path, headers=list(admin.items()) * 2).status_code == 401
    assert pilot.get(SOURCES+"/missing/telemetry", headers={"cookie": cookie}).status_code == 401


def test_ws_tenant_count_events_and_expiry(pilot):
    admin, other = login(pilot, "admin"), login(pilot, "other")
    with pilot.websocket_connect("/ws/events", headers=admin) as ws:
        assert ws.receive_json()["payload"]["clients"] == 1
        with pilot.websocket_connect("/ws/events", headers=other) as second:
            assert second.receive_json()["payload"]["clients"] == 1
            pilot.post(SOURCES, json=LIVE, headers=admin)
            second.send_text("ping")
            assert second.receive_json() == {"type": "pong"}
            assert ws.receive_json()["type"] == "cv.source_created"
    uid = pilot.get("/api/auth/me", headers=admin).json()["id"]
    token = jwt.encode({"sub": uid, "exp": int(time.time()) + 2}, auth.signing_key(), algorithm="HS256")
    with pilot.websocket_connect("/ws/events", headers={"Authorization": "Bearer " + token}) as ws:
        assert ws.receive_json()["type"] == "system.connected"
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 4401


@pytest.mark.parametrize("pilot", ["sqlite", "postgres"], indirect=True)
def test_nibiru_terms_and_swipes(pilot):
    admin, sponsor, other = (login(pilot, name) for name in ("admin", "sponsor", "other"))
    brands = "/api/status/brands"
    terms = {"category": "Travel", "since": 2026, "contact": {"name": "Private contact"},
             "deals": [{"id": "d1", "title": "Season", "season": 2026, "status": "active",
                        "tier": "gold", "fee": 1000, "inKind": 0, "events": "season",
                        "deliverables": [], "payments": [], "activity": [], "documents": []}]}
    created = pilot.post(brands, headers=admin, json={"name": "New partner", "nibiru": terms})
    assert created.status_code == 201
    assert "nibiru" not in created.json()
    assert any(b["nibiru"] == terms for b in pilot.get(brands, headers=admin).json())
    assert pilot.delete(brands + "/" + created.json()["id"], headers=admin).is_success
    assert pilot.patch(brands + "/acme", headers=admin, json={"nibiru": terms}).is_success
    assert pilot.patch(brands + "/acme", headers=admin, json={"name": "Acme Ltd"}).is_success
    assert any(b["id"] == "acme" and b["nibiru"] == terms for b in pilot.get(brands, headers=admin).json())
    assert "Private contact" not in pilot.get(brands, headers=other).text
    assert pilot.get(brands, headers=sponsor).status_code == 403
    assert "Private contact" not in pilot.get("/api/brands/acme/mini-dash", headers=sponsor).text

    learning = "/api/learning/"
    for action in ("approve", "deny"):
        review = pilot.post(learning + "reviews/simulate", headers=admin, json={"brand_id": "acme"}).json()
        queue = pilot.get(learning + "queue", headers=admin).json()
        assert review in queue
        assert pilot.get(learning + "queue", headers=sponsor).status_code == 403
        assert review not in pilot.get(learning + "queue", headers=other).json()
        url = learning + "reviews/" + review["id"] + "/" + action
        assert pilot.post(url, headers=sponsor).status_code == 403
        assert pilot.post(url, headers=admin).is_success
        assert not any(r["id"] == review["id"] for r in pilot.get(learning + "queue", headers=admin).json())
    rules = pilot.get(learning + "rules", headers=admin).json()
    assert any(rule["rule_type"].startswith("negative_") for rule in rules)


def test_live_browser_socket_scoped_telemetry(pilot, monkeypatch):
    from schemas import MediaSource
    from services import stream_worker

    def protocols(user):
        return ["sponsurf", "bearer." + login(pilot, user)["Authorization"].split()[1]]

    with pytest.raises(WebSocketDisconnect):
        with pilot.websocket_connect("/ws/live", subprotocols=protocols("sponsor")):
            pytest.fail("Sponsor joined live feed")
    own = stream_worker.Worker(MediaSource(id="gate", name="Gate", source_type="cctv"))
    other = stream_worker.Worker(MediaSource(id="gate", name="Private", source_type="cctv"))
    own.telemetry["inside_perimeter"] = 7
    with monkeypatch.context() as patch:
        patch.setattr(stream_worker, "workers", {"gate": own, ("other", "gate"): other})
        with pilot.websocket_connect("/ws/live", subprotocols=protocols("admin")) as ws:
            assert ws.accepted_subprotocol == "sponsurf"
            assert ws.receive_json()["type"] == "system.connected"
            sample = ws.receive_json()
            assert sample["type"] == "cv.telemetry"
            assert [(s["source_name"], s["inside_perimeter"]) for s in sample["payload"]["sources"]] == [("Gate", 7)]
