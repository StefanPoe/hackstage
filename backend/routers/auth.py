"""Central identity store and fail-closed authorization for API, media and events."""
import asyncio
import os
import secrets
import time
import uuid
from contextlib import closing

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.requests import HTTPConnection

import database
from services import tenancy

router = APIRouter(prefix="/api/auth", tags=["auth"])
_hasher = PasswordHasher()
_MEDIA_COOKIE = "__Host-sponsurf-media"
_local_key = secrets.token_bytes(32)
_USER = "SELECT id,email,role,tenant_id,brand_id FROM users WHERE id = ?"


def signing_key():
    key = os.getenv("SPONSURF_JWT_SECRET")
    if not key and not tenancy.requires_auth():
        return _local_key
    if not key or len(key.strip().encode()) < 32:
        raise RuntimeError("Set SPONSURF_JWT_SECRET to at least 32 random bytes")
    return key


def seed():
    if tenancy.enabled():
        signing_key()
    with closing(database.get_connection(central=True)) as conn:
        conn.execute("UPDATE tenants SET max_cameras = ? WHERE id = 'default'", (tenancy.default_limit(),))
        for prefix, role in (("ADMIN", "organizer"), ("SPONSOR", "sponsor")):
            email = os.getenv(f"SPONSURF_{prefix}_EMAIL", "").strip().lower()
            password = os.getenv(f"SPONSURF_{prefix}_PASSWORD")
            if not email or not password:
                continue
            if conn.execute("SELECT id FROM users WHERE LOWER(email)=?", (email,)).fetchone():
                continue
            brand = None
            if role == "sponsor":
                brand = os.getenv("SPONSURF_SPONSOR_BRAND_ID", "").strip()
                if not brand:
                    raise RuntimeError("Set SPONSURF_SPONSOR_BRAND_ID for the seed sponsor")
                conn.execute("INSERT INTO brands (id,name) VALUES (?,?) ON CONFLICT(id) DO NOTHING",
                             (brand, brand))
            conn.execute(
                "INSERT INTO users (id,email,password_hash,role,tenant_id,brand_id) "
                "VALUES (?,?,?,?,'default',?) ON CONFLICT DO NOTHING",
                (uuid.uuid4().hex, email, _hasher.hash(password), role, brand),
            )
        conn.commit()


class Login(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(min_length=1, max_length=1024)


@router.post("/login")
def login(payload: Login, response: Response):
    with closing(database.get_connection(central=True)) as conn:
        row = conn.execute("SELECT id,email,role,tenant_id,brand_id,password_hash FROM users WHERE LOWER(email) = ?",
                           (payload.email.strip().lower(),)).fetchone()
    user = dict(row) if row else {}
    try:
        if not user:
            _hasher.hash(payload.password)
            raise HTTPException(401, "Invalid email or password")
        _hasher.verify(user.pop("password_hash"), payload.password)
    except (InvalidHashError, VerificationError):
        raise HTTPException(401, "Invalid email or password") from None
    now = int(time.time())
    token = jwt.encode({"sub": user["id"], "iat": now, "exp": now + 28800},
                       signing_key(), algorithm="HS256")
    if os.getenv("SPONSURF_BROWSER_ORIGIN"):
        # Native <img>, <video> and browser WebSocket requests cannot set bearer headers.
        response.set_cookie(_MEDIA_COOKIE, token, max_age=28800, secure=True,
                            httponly=True, samesite="strict")
    return {"access_token": token, "user": user}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(_MEDIA_COOKIE, secure=True, httponly=True, samesite="strict")
    return {"ok": True}


@router.get("/me")
async def me():
    return tenancy.principal.get()


def authenticate(header):
    if not header and not tenancy.enabled():
        return dict(id="local", email="local@localhost", role="organizer", tenant_id="default", brand_id=None), None
    scheme, _, token = header.partition(" ")
    if scheme.lower() == "bearer":
        try:
            claims = jwt.decode(token, signing_key(), algorithms=["HS256"], options={"require": ["sub", "exp"]})
            with closing(database.get_connection(central=True)) as conn:
                row = conn.execute(_USER, (claims["sub"],)).fetchone()
            if row:
                return dict(row), int(claims["exp"])
        except (jwt.InvalidTokenError, ValueError, TypeError, OverflowError):
            pass
    raise HTTPException(401, "Missing, invalid or expired access token")


def sponsor_read(path, brand):
    if path == "/api/auth/me":
        return True
    if not brand:
        return False
    if path in {f"/api/brands/{brand}/mini-dash", f"/api/status/brands/{brand}/report.csv",
                f"/api/status/brands/{brand}/report.pdf"}:
        return True
    with closing(database.get_connection()) as conn:
        if path.startswith("/media/logos/"):
            return conn.execute("SELECT 1 FROM brands WHERE id=? AND logo_url=?", (brand, path)).fetchone()
        if path.startswith("/media/evidence/"):
            return conn.execute("SELECT 1 FROM detection_events WHERE brand_id=? AND evidence_url=?",
                                (brand, path)).fetchone()
    return False


class AccessControl:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "").rstrip("/")
        if (scope["type"] not in ("http", "websocket") or
                not path.startswith(("/api/", "/media/", "/ws/")) or
                path in ("/api/auth/login", "/api/health")):
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        credentials = headers.getlist("authorization")
        header = credentials[0] if credentials else ""
        if len(credentials) > 1 or (credentials and not header):
            header = "invalid"
        # Browsers cannot set Authorization on a WebSocket. Accept a bearer
        # credential in the handshake without putting it in the request URL.
        protocols = scope.get("subprotocols", [])
        if (scope["type"] == "websocket" and not credentials and len(protocols) == 2
                and protocols[0] == "sponsurf" and protocols[1].startswith("bearer.")):
            header = "Bearer " + protocols[1][7:]
        origin = os.getenv("SPONSURF_BROWSER_ORIGIN")
        media = path.startswith("/media/") or (
            path.startswith("/api/cv/sources/") and path.count("/") == 5
            and path.endswith(("/stream", "/frame.jpg"))
        )
        if origin and not header and (
            (scope.get("method") == "GET" and media and headers.get("origin", origin) == origin
             and headers.get("sec-fetch-site", "same-origin") == "same-origin")
            or (scope["type"] == "websocket" and headers.get("origin") == origin)
        ):
            token = HTTPConnection(scope).cookies.get(_MEDIA_COOKIE)
            if token:
                header = f"Bearer {token}"
        try:
            user, expiry = await run_in_threadpool(authenticate, header)
        except HTTPException as exc:
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 4401})
            return await JSONResponse({"detail": exc.detail}, 401,
                                      headers={"WWW-Authenticate": "Bearer"})(scope, receive, send)
        identity = tenancy.principal.set(user)
        context = tenancy.tenant.set(user["tenant_id"])
        try:
            if user["role"] == "sponsor":
                if scope["type"] == "websocket":
                    return await send({"type": "websocket.close", "code": 4403})
                if scope["method"] != "GET" or not await run_in_threadpool(sponsor_read, path, user["brand_id"]):
                    return await JSONResponse({"detail": "Read-only access to your assigned brand only"},
                                              403)(scope, receive, send)
            if expiry is not None and (scope["type"] == "websocket" or path.endswith("/stream")):
                await self._serve_stream(scope, receive, send, header, user, expiry)
            else:
                await self.app(scope, receive, send)
        finally:
            tenancy.tenant.reset(context)
            tenancy.principal.reset(identity)

    async def _serve_stream(self, scope, receive, send, header, user, expiry):
        """End long-lived subscriptions on expiry, deletion or a role/tenant change."""
        task = asyncio.create_task(self.app(scope, receive, send))
        try:
            while not task.done():
                remaining = expiry - time.time()
                if remaining <= 0:
                    break
                await asyncio.wait({task}, timeout=min(remaining, 30))
                if task.done():
                    return await task
                if time.time() >= expiry:
                    break
                try:
                    current, _ = await run_in_threadpool(authenticate, header)
                except HTTPException:
                    break
                if current != user:
                    break
            if task.done():
                return await task
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 4401})
            else:
                await send({"type": "http.response.body", "body": b"", "more_body": False})
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
