"""Public 24/7 live camera preset & SPONSURF_DEMO_STREAMS seeding."""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

from schemas import DEFAULT_PERIMETER
from services import tenancy

log = logging.getLogger("sponsurf.demo_streams")

# Curated 24/7 public live cameras verified with yt-dlp + OpenCV/FFmpeg.
# Covers busy urban squares, beaches/boardwalks, and high-signage venues across
# Europe, North America, and Asia so multiple cameras are active in daylight or
# bright neon illumination around the clock.
PUBLIC_DEMO_STREAMS: tuple[dict[str, Any], ...] = (
    {
        "id": "demo_dublin_temple_bar",
        "name": "Dublin — Temple Bar Square",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=3nyPER2kzqk",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.08, 0.45], [0.76, 0.45], [0.76, 0.96], [0.08, 0.96]],
        "description": "24/7 EarthCam Live — Temple Bar pedestrian square (Stand crowd & dwell)",
        "brand_aliases": ("coca cola", "coca-cola"),
    },
    {
        "id": "demo_abbey_road_london",
        "name": "London — Abbey Road Crossing",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=zMCea32gpmg",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.18, 0.22], [0.85, 0.22], [0.85, 0.85], [0.18, 0.85]],
        "description": "24/7 EarthCam Live — Abbey Road crossing & sidewalks (Stand crowd & dwell)",
        "brand_aliases": ("banca transilvania",),
    },
    {
        "id": "demo_shibuya_crossing",
        "name": "Tokyo — Shibuya Scramble Crossing",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=dfVK7ld38Ys",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.10, 0.35], [0.95, 0.35], [0.95, 0.92], [0.10, 0.92]],
        "description": "24/7 FNN Live — Shibuya Scramble pedestrian crossing (Stand crowd & dwell)",
        "brand_aliases": ("ursus",),
    },
    {
        "id": "demo_venice_beach_la",
        "name": "Los Angeles — Venice Beach Boardwalk",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=0IgjqQzibqE",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.05, 0.35], [0.98, 0.25], [0.98, 0.96], [0.05, 0.96]],
        "description": "24/7 Venice Beach boardwalk & beachfront plaza (Stand crowd & dwell)",
        "brand_aliases": ("orange",),
    },
    {
        "id": "demo_hollywood_beach_fl",
        "name": "Florida — Hollywood Beach Broadwalk",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=cmkAbDUEoyA",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.04, 0.62], [0.96, 0.62], [0.96, 0.98], [0.04, 0.98]],
        "description": "24/7 Hollywood Beach Broadwalk beachfront promenade (Stand crowd & dwell)",
        "brand_aliases": ("lidl",),
    },
    {
        "id": "demo_new_orleans_bourbon",
        "name": "New Orleans — Bourbon Street Venue",
        "source_type": "cctv",
        "role": "stand",
        "url": "https://www.youtube.com/watch?v=xqdukYhcGEU",
        "state": "live",
        "fps": 8.0,
        "min_dwell_sec": 5,
        "perimeter": [[0.06, 0.35], [0.86, 0.35], [0.86, 0.95], [0.06, 0.95]],
        "description": "24/7 EarthCam Live — Bourbon Street entertainment strip (Stand crowd & dwell)",
        "brand_aliases": ("emag",),
    },
    {
        "id": "demo_times_square_crossroads",
        "name": "NYC — Times Square Crossroads",
        "source_type": "cctv",
        "role": "stage",
        "url": "https://www.youtube.com/watch?v=KHy_n-EMWY8",
        "state": "live",
        "fps": 2.0,
        "min_dwell_sec": 5,
        "perimeter": [list(pt) for pt in DEFAULT_PERIMETER],
        "description": "24/7 EarthCam Live — Times Square neon billboards (Stage logo & OCR)",
        "brand_aliases": (),
    },
    {
        "id": "demo_times_square_north",
        "name": "NYC — Times Square Duffy Square 4K",
        "source_type": "cctv",
        "role": "stage",
        "url": "https://www.youtube.com/watch?v=ZxCeWQ3Lcig",
        "state": "live",
        "fps": 2.0,
        "min_dwell_sec": 5,
        "perimeter": [list(pt) for pt in DEFAULT_PERIMETER],
        "description": "24/7 EarthCam Live — Times Square North 4K LED displays (Stage logo & OCR)",
        "brand_aliases": (),
    },
)

_TRUTHY = {"1", "true", "yes", "on", "default", "preset"}
_FALSY = {"0", "false", "no", "off", ""}


def _normalize_perimeter(raw: Any) -> list[list[float]]:
    if isinstance(raw, list) and len(raw) >= 3:
        pts: list[list[float]] = []
        for pt in raw:
            if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                try:
                    x = max(0.0, min(1.0, float(pt[0])))
                    y = max(0.0, min(1.0, float(pt[1])))
                    pts.append([round(x, 4), round(y, 4)])
                except (TypeError, ValueError):
                    continue
        if len(pts) >= 3:
            return pts
    return [list(pt) for pt in DEFAULT_PERIMETER]


def _normalize_entry(item: dict[str, Any], index: int) -> dict[str, Any] | None:
    url = str(item.get("url") or "").strip()
    if not url:
        return None
    role = str(item.get("role") or "stand").strip().lower()
    if role not in ("stand", "stage"):
        role = "stand"
    source_type = str(item.get("source_type") or "cctv").strip().lower()
    if source_type not in ("cctv", "youtube_live"):
        source_type = "cctv"
    state = str(item.get("state") or "live").strip().lower()
    if state not in ("live", "idle", "paused", "error"):
        state = "live"
    source_id = str(item.get("id") or f"demo_stream_{index + 1}").strip()
    name = str(item.get("name") or f"Demo Live Cam #{index + 1}").strip()
    fps = float(item.get("fps") or (8.0 if role == "stand" else 2.0))
    raw_dwell = int(item.get("min_dwell_sec") or 5)
    min_dwell_sec = raw_dwell if raw_dwell in (5, 15, 30) else 5
    description = str(item.get("description") or "").strip()
    aliases = tuple(
        str(a).strip().lower()
        for a in (item.get("brand_aliases") or ())
        if str(a).strip()
    )
    return {
        "id": source_id,
        "name": name,
        "source_type": source_type,
        "role": role,
        "url": url,
        "state": state,
        "fps": fps,
        "min_dwell_sec": min_dwell_sec,
        "perimeter": _normalize_perimeter(item.get("perimeter")),
        "description": description,
        "brand_aliases": aliases,
    }


def is_enabled(raw: str | None = None) -> bool:
    """Return True when SPONSURF_DEMO_STREAMS seeding is active."""
    val = os.getenv("SPONSURF_DEMO_STREAMS") if raw is None else raw
    if val is None:
        return tenancy.environment() == "demo"
    return val.strip().lower() not in _FALSY


def resolve_demo_streams(raw: str | None = None) -> list[dict[str, Any]]:
    """Resolve the list of public demo camera definitions from SPONSURF_DEMO_STREAMS.

    Supports:
      - ``true`` / ``1`` / ``default`` / ``preset`` (or ``SPONSURF_ENV=demo``):
        uses the curated 8-camera ``PUBLIC_DEMO_STREAMS`` showcase.
      - JSON array string: parses custom camera definitions inline.
      - Path to a ``.json`` file: loads custom camera definitions from disk.
      - Unset / ``false`` / ``0``: returns ``[]``.
    """
    val = os.getenv("SPONSURF_DEMO_STREAMS") if raw is None else raw
    if val is None:
        if tenancy.environment() == "demo":
            return [dict(item) for item in PUBLIC_DEMO_STREAMS]
        return []

    cleaned = val.strip()
    low = cleaned.lower()
    if low in _FALSY:
        return []
    if low in _TRUTHY:
        return [dict(item) for item in PUBLIC_DEMO_STREAMS]

    payload: Any = None
    if cleaned.startswith("["):
        try:
            payload = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            log.warning("Invalid JSON in SPONSURF_DEMO_STREAMS: %s", exc)
            return []
    else:
        path = Path(cleaned)
        if path.is_file():
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except Exception as exc:
                log.warning("Failed reading SPONSURF_DEMO_STREAMS file %s: %s", path, exc)
                return []
        else:
            log.warning("Unrecognized SPONSURF_DEMO_STREAMS value: %s", cleaned)
            return []

    if not isinstance(payload, list):
        log.warning("SPONSURF_DEMO_STREAMS JSON must be a list of camera objects")
        return []

    resolved: list[dict[str, Any]] = []
    for idx, entry in enumerate(payload):
        if isinstance(entry, dict):
            normalized = _normalize_entry(entry, idx)
            if normalized:
                resolved.append(normalized)
    return resolved


def seed_demo_streams(conn: Any, raw: str | None = None) -> int:
    """Idempotently seed SPONSURF_DEMO_STREAMS cameras and stand brand links."""
    streams = resolve_demo_streams(raw)
    if not streams:
        return 0

    brand_rows = conn.execute("SELECT id, name FROM brands ORDER BY created_at ASC, name ASC").fetchall()
    brands_by_name = {
        str(row["name"]).strip().lower(): str(row["id"])
        for row in brand_rows
    }
    ordered_brand_ids = [str(row["id"]) for row in brand_rows]

    seeded = 0
    stand_idx = 0
    for cam in streams:
        conn.execute(
            """
            INSERT INTO media_sources (
                id, name, source_type, url, state, fps,
                perimeter_json, min_dwell_sec, description, role
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING
            """,
            (
                cam["id"],
                cam["name"],
                cam["source_type"],
                cam["url"],
                cam["state"],
                cam["fps"],
                json.dumps(cam["perimeter"]),
                cam["min_dwell_sec"],
                cam["description"],
                cam["role"],
            ),
        )
        seeded += 1

        if cam["role"] == "stand" and ordered_brand_ids:
            matched_brand_id = next(
                (brands_by_name[a] for a in cam.get("brand_aliases", ()) if a in brands_by_name),
                None,
            )
            if matched_brand_id is None:
                matched_brand_id = ordered_brand_ids[stand_idx % len(ordered_brand_ids)]
            stand_idx += 1
            conn.execute(
                "INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (matched_brand_id, cam["id"]),
            )

    return seeded
