"""Serialize admission and the corresponding source write in one transaction."""
import sqlite3
from contextlib import closing

from fastapi import HTTPException

import database
from services.tenancy import tenant


_DEMO_URLS = {sid: f"/media/demo_cctv/{filename}"
              for sid, _, filename, _, _ in database.DEFAULT_DEMO_CCTVS}


def is_demo(source_id, url):
    return source_id in _DEMO_URLS and _DEMO_URLS[source_id] == url


def quota(conn):
    with closing(database.get_connection(central=True)) as central:
        limit = central.execute("SELECT max_cameras FROM tenants WHERE id = ?", (tenant.get(),)).fetchone()[0]
    live = conn.execute(
        """SELECT id, url FROM media_sources
           WHERE state = 'live' AND source_type IN ('cctv','youtube_live')"""
    ).fetchall()
    used = sum(not is_demo(row["id"], row["url"]) for row in live)
    return {"used": used, "max_cameras": limit, "can_add": limit is None or used < limit}


def lock_slots(conn):
    """Acquire before reading a source or writing a linked venue camera."""
    if isinstance(conn, sqlite3.Connection):
        if not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
    else:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(?))", (tenant.get(),))


_UNCHANGED = object()


def admit(conn, *, source_id=None, source_type=None, target_url=_UNCHANGED):
    if source_type and source_type not in ("cctv", "youtube_live"):
        return
    lock_slots(conn)
    if source_id:
        row = conn.execute("SELECT source_type,state,url FROM media_sources WHERE id = ?", (source_id,)).fetchone()
        if row:
            url = row["url"] if target_url is _UNCHANGED else target_url
            if row["source_type"] not in ("cctv", "youtube_live") or is_demo(source_id, url):
                return
            if row["state"] == "live" and not is_demo(source_id, row["url"]):
                return
    slots = quota(conn)
    if not slots["can_add"]:
        raise HTTPException(403, f"Camera slot limit reached ({slots['used']}/{slots['max_cameras']}). "
                                 "Pause or delete a live camera to free a slot.")
