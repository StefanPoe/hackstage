"""Tenant identity and pilot configuration shared by API and background work."""
import hashlib
import os
from contextvars import ContextVar

tenant = ContextVar("tenant", default="default")
principal = ContextVar("principal", default=None)


def namespace():
    return "tenant_" + hashlib.sha256(tenant.get().encode()).hexdigest()[:48]


def environment():
    return os.getenv("SPONSURF_ENV", "local").lower()


def enabled():
    flag = os.getenv("SPONSURF_AUTH_ENABLED")
    if flag is None:
        return environment() in {"pilot", "prod", "production"}
    return flag.lower() not in {"false", "0", "off", "no"}


def default_limit():
    value = os.getenv("SPONSURF_MAX_CAMERAS")
    if not value:
        return 5 if environment() == "pilot" else None
    if int(value) < 0:
        raise ValueError("SPONSURF_MAX_CAMERAS must be non-negative")
    return int(value)
