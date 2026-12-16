import os
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import jwt
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import database
from main import app
from routers import auth
from services import quota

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
def pilot(isolated, monkeypatch):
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
    dash = pilot.get("/api/brands/acme/mini-dash", headers=sponsor).json()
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
