"""Venue 3D Map CCTV camera positioning & stand-label persistence API."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from database import get_connection, init_db

router = APIRouter(prefix="/api/venue", tags=["venue"])

CameraStatus = Literal["live", "offline", "paused", "idle"]


class Vec3(BaseModel):
    x: float
    y: float = 0.0
    z: float


class VenueCamera(BaseModel):
    id: str
    source_id: Optional[str] = None
    brand_id: Optional[str] = None
    name: str
    status: CameraStatus = "offline"
    position: Vec3
    lookAt: Optional[Vec3] = None
    monitoredStands: list[str] = Field(default_factory=list)


class VenueCameraUpsert(BaseModel):
    name: Optional[str] = None
    source_id: Optional[str] = None
    brand_id: Optional[str] = None
    status: Optional[CameraStatus] = None
    position: Optional[Vec3] = None
    lookAt: Optional[Vec3] = None
    monitoredStands: Optional[list[str]] = None


DEFAULT_VENUE_CAMERAS = [
    {
        "id": "vcam_main_stage",
        "source_id": "src_webcam_live",
        "name": "Main Stage Webcam",
        "status": "live",
        "pos_x": -3.2,
        "pos_y": 0.0,
        "pos_z": -4.4,
        "look_x": 0.0,
        "look_y": 2.4,
        "look_z": -11.0,
        "monitored_stands": ["Main Stage", "Stand 1"],
    },
    {
        "id": "vcam_sec_stage",
        "source_id": None,
        "name": "Secondary Stage Cam",
        "status": "live",
        "pos_x": 9.8,
        "pos_y": 0.0,
        "pos_z": 8.2,
        "look_x": 14.5,
        "look_y": 1.5,
        "look_z": 3.0,
        "monitored_stands": ["Secondary Stage"],
    },
    {
        "id": "vcam_west_promenade",
        "source_id": None,
        "name": "West Stands Cam",
        "status": "offline",
        "pos_x": -17.5,
        "pos_y": 0.0,
        "pos_z": -2.0,
        "look_x": -14.5,
        "look_y": 1.0,
        "look_z": -7.5,
        "monitored_stands": ["Stand 1", "Stand 5"],
    },
    {
        "id": "vcam_center_plaza",
        "source_id": None,
        "name": "Central Plaza Cam",
        "status": "live",
        "pos_x": 0.5,
        "pos_y": 0.0,
        "pos_z": 4.5,
        "look_x": -5.0,
        "look_y": 1.0,
        "look_z": -1.0,
        "monitored_stands": ["Stand 2", "Stand 3"],
    },
    {
        "id": "vcam_south_row",
        "source_id": None,
        "name": "South Row Cam",
        "status": "offline",
        "pos_x": 1.0,
        "pos_y": 0.0,
        "pos_z": 13.0,
        "look_x": 6.0,
        "look_y": 1.0,
        "look_z": 9.0,
        "monitored_stands": ["Stand 6", "Stand 7"],
    },
]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _seed_defaults_if_empty(conn) -> None:
    count = int(conn.execute("SELECT COUNT(*) FROM venue_cameras").fetchone()[0])
    if count > 0:
        return
    now = _now_iso()
    # Attach real live CCTV source id if available
    webcam_row = conn.execute(
        "SELECT id, name, state FROM media_sources WHERE source_type = 'cctv' ORDER BY rowid ASC LIMIT 1"
    ).fetchone()
    for idx, item in enumerate(DEFAULT_VENUE_CAMERAS):
        sid = item["source_id"]
        name = item["name"]
        status = item["status"]
        if idx == 0 and webcam_row is not None:
            sid = webcam_row["id"]
            name = webcam_row["name"]
            status = "live" if webcam_row["state"] == "live" else "offline"
        conn.execute(
            """
            INSERT INTO venue_cameras
                (id, source_id, name, status, pos_x, pos_y, pos_z, look_x, look_y, look_z, monitored_stands_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["id"],
                sid,
                name,
                status,
                item["pos_x"],
                item["pos_y"],
                item["pos_z"],
                item["look_x"],
                item["look_y"],
                item["look_z"],
                json.dumps(item["monitored_stands"]),
                now,
            ),
        )
    conn.commit()


def _row_to_camera(
    row,
    source_states: dict[str, str],
    source_brands: dict[str, str],
) -> VenueCamera:
    sid = row["source_id"]
    keys = row.keys()
    bid = row["brand_id"] if "brand_id" in keys else None
    if not bid and sid and sid in source_brands:
        bid = source_brands[sid]
    raw_status = row["status"] or "offline"
    if sid and sid in source_states:
        src_state = source_states[sid]
        raw_status = "live" if src_state == "live" else ("paused" if src_state == "paused" else "offline")
    if raw_status not in ("live", "offline", "paused", "idle"):
        raw_status = "offline"

    try:
        stands = json.loads(row["monitored_stands_json"] or "[]")
        if not isinstance(stands, list):
            stands = []
    except ValueError:
        stands = []

    look_at = None
    if row["look_x"] is not None and row["look_z"] is not None:
        look_at = Vec3(
            x=float(row["look_x"]),
            y=float(row["look_y"] if row["look_y"] is not None else 1.2),
            z=float(row["look_z"]),
        )

    return VenueCamera(
        id=row["id"],
        source_id=sid,
        brand_id=bid,
        name=row["name"],
        status=raw_status,  # type: ignore[arg-type]
        position=Vec3(x=float(row["pos_x"]), y=float(row["pos_y"]), z=float(row["pos_z"])),
        lookAt=look_at,
        monitoredStands=[str(s) for s in stands if str(s).strip()],
    )


def _load_source_maps(conn) -> tuple[dict[str, str], dict[str, str]]:
    src_rows = conn.execute("SELECT id, state FROM media_sources").fetchall()
    source_states = {r["id"]: str(r["state"]) for r in src_rows}
    bs_rows = conn.execute("SELECT source_id, brand_id FROM brand_sources ORDER BY created_at ASC").fetchall()
    source_brands: dict[str, str] = {}
    for r in bs_rows:
        source_brands.setdefault(r["source_id"], r["brand_id"])
    return source_states, source_brands


@router.get("/cameras", response_model=list[VenueCamera])
async def list_venue_cameras() -> list[VenueCamera]:
    init_db()
    conn = get_connection()
    try:
        _seed_defaults_if_empty(conn)
        source_states, source_brands = _load_source_maps(conn)
        rows = conn.execute("SELECT * FROM venue_cameras ORDER BY rowid ASC").fetchall()
        return [_row_to_camera(r, source_states, source_brands) for r in rows]
    finally:
        conn.close()


@router.post("/cameras", response_model=VenueCamera, status_code=201)
async def create_venue_camera(payload: VenueCameraUpsert) -> VenueCamera:
    init_db()
    cam_id = f"vcam_{uuid.uuid4().hex[:10]}"
    pos = payload.position or Vec3(x=0.0, y=0.0, z=0.0)
    look = payload.lookAt or Vec3(x=0.0, y=1.2, z=-10.0)
    name = (payload.name or "").strip() or f"Cam {cam_id[-4:].upper()}"
    status = payload.status or "live"
    stands = [s.strip() for s in (payload.monitoredStands or ["Main Stage"]) if s.strip()]
    now = _now_iso()

    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO venue_cameras
                (id, source_id, brand_id, name, status, pos_x, pos_y, pos_z, look_x, look_y, look_z, monitored_stands_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cam_id,
                payload.source_id,
                payload.brand_id,
                name,
                status,
                pos.x,
                pos.y,
                pos.z,
                look.x,
                look.y,
                look.z,
                json.dumps(stands),
                now,
            ),
        )
        conn.commit()
        source_states, source_brands = _load_source_maps(conn)
        row = conn.execute("SELECT * FROM venue_cameras WHERE id = ?", (cam_id,)).fetchone()
        return _row_to_camera(row, source_states, source_brands)
    finally:
        conn.close()


@router.put("/cameras/{camera_id}", response_model=VenueCamera)
async def update_venue_camera(camera_id: str, payload: VenueCameraUpsert) -> VenueCamera:
    init_db()
    conn = get_connection()
    try:
        existing = conn.execute("SELECT * FROM venue_cameras WHERE id = ?", (camera_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Venue camera not found")

        keys = existing.keys()
        name = (payload.name or "").strip() if payload.name is not None else existing["name"]
        if not name:
            name = existing["name"]
        source_id = payload.source_id if "source_id" in payload.model_fields_set else existing["source_id"]
        brand_id = (
            payload.brand_id
            if "brand_id" in payload.model_fields_set
            else (existing["brand_id"] if "brand_id" in keys else None)
        )
        status = payload.status if payload.status is not None else existing["status"]
        pos_x = payload.position.x if payload.position is not None else existing["pos_x"]
        pos_y = payload.position.y if payload.position is not None else existing["pos_y"]
        pos_z = payload.position.z if payload.position is not None else existing["pos_z"]
        look_x = payload.lookAt.x if payload.lookAt is not None else existing["look_x"]
        look_y = payload.lookAt.y if payload.lookAt is not None else existing["look_y"]
        look_z = payload.lookAt.z if payload.lookAt is not None else existing["look_z"]
        stands_json = (
            json.dumps([s.strip() for s in payload.monitoredStands if s.strip()])
            if payload.monitoredStands is not None
            else existing["monitored_stands_json"]
        )

        conn.execute(
            """
            UPDATE venue_cameras
            SET source_id = ?, brand_id = ?, name = ?, status = ?, pos_x = ?, pos_y = ?, pos_z = ?,
                look_x = ?, look_y = ?, look_z = ?, monitored_stands_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (source_id, brand_id, name, status, pos_x, pos_y, pos_z, look_x, look_y, look_z, stands_json, _now_iso(), camera_id),
        )
        # Keep linked media_sources state in sync when organizer toggles status
        if source_id and payload.status is not None:
            mapped_state = "live" if payload.status == "live" else "paused"
            conn.execute("UPDATE media_sources SET state = ? WHERE id = ?", (mapped_state, source_id))

        conn.commit()
        source_states, source_brands = _load_source_maps(conn)
        row = conn.execute("SELECT * FROM venue_cameras WHERE id = ?", (camera_id,)).fetchone()
        return _row_to_camera(row, source_states, source_brands)
    finally:
        conn.close()


@router.delete("/cameras/{camera_id}")
async def delete_venue_camera(camera_id: str) -> dict[str, str]:
    init_db()
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM venue_cameras WHERE id = ?", (camera_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Venue camera not found")
        return {"deleted": camera_id}
    finally:
        conn.close()
