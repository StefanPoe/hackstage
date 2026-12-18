"""Sponsor Status engine: brand CRUD, live rollups, feedback log and AI-style alert rules.

Everything here is backed by the shared database (see ``database.py``).
The engine starts completely empty - no brand is ever seeded.

Other modules (e.g. Computer Vision) should report detections through
:func:`record_detection_event`, which keeps obligations, exposure/health, the
feedback log and alerts in sync and pushes ``status.*`` events to ``/ws/events``.
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import os
import re
import sqlite3
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import database
from database import get_connection, init_db
from services.tenancy import tenant
from ws_manager import broadcaster

logger = logging.getLogger("sponsurf.status_engine")

try:
    from cv_engine.dwell_tracker import tracker as dwell_tracker
except ImportError:  # pragma: no cover
    dwell_tracker = None  # type: ignore[assignment]

DETECTION_KINDS = ("logo_screentime", "audio_shoutout", "stand_people", "social_mention")

# metric_kind -> (default label, default unit, exposure weight, saturation benchmark)
KIND_META: dict[str, tuple[str, str, float, float]] = {
    "logo_screentime": ("Logo Screentime", "sec", 0.40, 600.0),
    "audio_shoutout": ("Audio Shoutouts", "shoutouts", 0.20, 10.0),
    "stand_people": ("Stand Visitors", "people", 0.20, 50.0),
    "social_mention": ("Social Mentions", "mentions", 0.20, 20.0),
}

# Minutes over which contract obligations are expected to be delivered (event length).
EVENT_WINDOW_MIN = float(os.environ.get("SPONSURF_EVENT_WINDOW_MIN", "1440") or 1440)
WARNING_GAP = 0.15
CRITICAL_GAP = 0.35
NO_SIGNAL_AFTER_MIN = 10.0
AUTO_ALERT_COOLDOWN_SEC = 300.0
_UNSET: Any = object()


class StatusError(Exception):
    """Base error for the status engine."""


class NotFoundError(StatusError):
    pass


class ConflictError(StatusError):
    pass


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _parse_ts(value: Optional[str]) -> datetime:
    if not value:
        return datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(value.replace(" ", "T"))
    except ValueError:
        return datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _iso(value: Optional[str]) -> str:
    """Normalise SQLite timestamps (naive CURRENT_TIMESTAMP is UTC) to tz-aware ISO."""
    return _parse_ts(value).isoformat()


def _json_loads(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _clean_keywords(keywords: Optional[list[str]]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for kw in keywords or []:
        k = str(kw).strip()
        if k and k.lower() not in seen:
            seen.add(k.lower())
            out.append(k)
    return out


def _fmt_num(value: float) -> str:
    return str(int(round(value))) if abs(value - round(value)) < 0.05 else f"{value:.1f}"


def _parse_event_date(raw: Optional[str], field_name: str) -> Optional[date]:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        raise StatusError(f"Invalid {field_name}: expected YYYY-MM-DD")
    try:
        return date.fromisoformat(s)
    except ValueError as exc:
        raise StatusError(f"Invalid {field_name}: {exc}") from exc


def _validate_event_period(
    start_str: Optional[str], end_str: Optional[str]
) -> tuple[Optional[str], Optional[str]]:
    start_d = _parse_event_date(start_str, "event_start_date")
    end_d = _parse_event_date(end_str, "event_end_date")
    if start_d is not None and end_d is not None and start_d > end_d:
        raise StatusError("event_start_date cannot be after event_end_date")
    return (
        start_d.isoformat() if start_d is not None else None,
        end_d.isoformat() if end_d is not None else None,
    )


def _safe_event_date(raw: Optional[str]) -> Optional[date]:
    try:
        return _parse_event_date(raw, "event_date")
    except StatusError:
        return None


def _format_event_period(start_date: Optional[str], end_date: Optional[str]) -> str:
    if start_date and end_date:
        return f"{start_date} to {end_date}"
    if start_date:
        return f"{start_date} (24h default)"
    if end_date:
        return f"Until {end_date}"
    return "24h default"


# --------------------------------------------------------------------------- #
# realtime broadcast bridge (usable from sync code / worker threads)
# --------------------------------------------------------------------------- #

_loop: Optional[asyncio.AbstractEventLoop] = None


def bind_loop() -> None:
    """Remember the server event loop so sync callers can publish websocket events."""
    global _loop
    try:
        _loop = asyncio.get_running_loop()
    except RuntimeError:
        pass


def publish(event_type: str, payload: dict[str, Any]) -> None:
    """Fire-and-forget websocket broadcast from sync or async context."""
    coro = broadcaster.broadcast(event_type, payload)
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is not None:
        running.create_task(coro)
        return
    if _loop is not None and _loop.is_running():
        asyncio.run_coroutine_threadsafe(coro, _loop)
        return
    coro.close()


# --------------------------------------------------------------------------- #
# rollup
# --------------------------------------------------------------------------- #

def _event_window_bounds(
    created_at: Optional[str],
    event_start_date: Optional[str] = None,
    event_end_date: Optional[str] = None,
) -> tuple[datetime, datetime, float]:
    """Return (start_dt, end_dt, min_total_sec) in UTC for a brand's event period."""
    start_d = _safe_event_date(event_start_date)
    end_d = _safe_event_date(event_end_date)
    if start_d is not None and end_d is not None:
        start_dt = datetime(start_d.year, start_d.month, start_d.day, tzinfo=timezone.utc)
        end_next = end_d + timedelta(days=1)
        end_dt = datetime(end_next.year, end_next.month, end_next.day, tzinfo=timezone.utc)
        return start_dt, end_dt, 86400.0
    if start_d is not None:
        start_dt = datetime(start_d.year, start_d.month, start_d.day, tzinfo=timezone.utc)
        end_dt = start_dt + timedelta(minutes=EVENT_WINDOW_MIN)
        return start_dt, end_dt, 1.0
    start_dt = _parse_ts(created_at)
    end_dt = start_dt + timedelta(minutes=EVENT_WINDOW_MIN)
    return start_dt, end_dt, 1.0


def _expected_progress(
    created_at: Optional[str],
    event_start_date: Optional[str] = None,
    event_end_date: Optional[str] = None,
) -> float:
    now = datetime.now(timezone.utc)
    start_dt, end_dt, min_total_sec = _event_window_bounds(created_at, event_start_date, event_end_date)
    total_sec = max(min_total_sec, (end_dt - start_dt).total_seconds())
    return max(0.0, min(1.0, (now - start_dt).total_seconds() / total_sec))


def _remaining_minutes(
    created_at: Optional[str],
    event_start_date: Optional[str] = None,
    event_end_date: Optional[str] = None,
) -> float:
    now = datetime.now(timezone.utc)
    _, end_dt, _ = _event_window_bounds(created_at, event_start_date, event_end_date)
    return max(0.0, (end_dt - now).total_seconds() / 60.0)


def _age_minutes(created_at: Optional[str]) -> float:
    return max(0.0, (datetime.now(timezone.utc) - _parse_ts(created_at)).total_seconds() / 60.0)


def _ratio(current: float, target: float) -> float:
    if target <= 0:
        return 1.0
    return max(0.0, min(1.0, current / target))


def _obligation_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "brand_id": row["brand_id"],
        "metric_kind": row["metric_kind"],
        "label": row["label"],
        "target_value": float(row["target_value"]),
        "current_value": float(row["current_value"]),
        "unit": row["unit"],
    }


def _compute_health(
    completion_pct: float,
    has_obligations: bool,
    created_at: Optional[str],
    event_start_date: Optional[str] = None,
    event_end_date: Optional[str] = None,
) -> str:
    if not has_obligations:
        return "on_track"
    if completion_pct >= 100.0:
        return "completed"
    gap = _expected_progress(created_at, event_start_date, event_end_date) - completion_pct / 100.0
    if gap > CRITICAL_GAP:
        return "behind"
    if gap > WARNING_GAP:
        return "at_risk"
    return "on_track"


def _compute_kpi_breakdown(
    conn: sqlite3.Connection,
    brand_id: str,
    logo_sec: float,
    audio_cnt: int,
    stand_cnt: int,
    social_cnt: int,
    completion_pct: float,
    has_obligations: bool,
) -> dict[str, Any]:
    # 1. Logo screentime by camera
    cam_rows = conn.execute(
        """
        SELECT d.source_id,
               COALESCE(m.name, d.source_id) AS source_name,
               COALESCE(SUM(d.value), 0.0) AS screentime_sec
        FROM detection_events d
        LEFT JOIN media_sources m ON m.id = d.source_id
        WHERE d.brand_id = ? AND d.kind = 'logo_screentime'
        GROUP BY d.source_id, m.name
        ORDER BY screentime_sec DESC, d.source_id ASC
        """,
        (brand_id,),
    ).fetchall()
    cameras = [
        {
            "source_id": r["source_id"],
            "source_name": r["source_name"] or r["source_id"],
            "screentime_sec": round(float(r["screentime_sec"]), 1),
            "share_pct": (
                round(float(r["screentime_sec"]) / logo_sec * 100.0, 1)
                if logo_sec > 0
                else 0.0
            ),
        }
        for r in cam_rows
    ]
    logo_screentime = {
        "total_sec": round(float(logo_sec), 1),
        "cameras": cameras,
    }

    # 2. Stand visitors statistical pool (live dwell tracker + persisted stand_people)
    source_ids: set[str] = set()
    for r in conn.execute(
        "SELECT source_id FROM brand_sources WHERE brand_id = ?", (brand_id,)
    ).fetchall():
        if r["source_id"]:
            source_ids.add(r["source_id"])
    for r in conn.execute(
        "SELECT source_id FROM venue_cameras WHERE brand_id = ? AND source_id IS NOT NULL AND source_id != ''",
        (brand_id,),
    ).fetchall():
        source_ids.add(r["source_id"])
    for r in conn.execute(
        "SELECT DISTINCT source_id FROM detection_events WHERE brand_id = ? AND kind = 'stand_people'",
        (brand_id,),
    ).fetchall():
        if r["source_id"]:
            source_ids.add(r["source_id"])

    live_counted = 0
    live_uncounted = 0
    live_entered = 0
    weighted_dwell_sum = 0.0
    weighted_dwell_weight = 0
    if dwell_tracker is not None:
        for sid in source_ids:
            stats = dwell_tracker.get_source_stats(sid)
            c = int(stats.get("counted_visitors", 0))
            u = int(stats.get("uncounted_passersby", 0))
            e = int(stats.get("total_entered", 0))
            avg_d = float(stats.get("avg_dwell_sec", 0.0))
            live_counted += c
            live_uncounted += u
            live_entered += e
            if e > 0:
                weighted_dwell_sum += avg_d * e
                weighted_dwell_weight += e

    counted_visitors = max(int(round(stand_cnt)), live_counted)
    uncounted_passersby = live_uncounted
    total_entered = max(counted_visitors + uncounted_passersby, live_entered)
    conversion_pct = (
        round(counted_visitors / total_entered * 100.0, 1)
        if total_entered > 0
        else 0.0
    )
    avg_dwell_sec = (
        round(weighted_dwell_sum / weighted_dwell_weight, 1)
        if weighted_dwell_weight > 0
        else 0.0
    )
    stand_visitors = {
        "counted_visitors": counted_visitors,
        "uncounted_passersby": uncounted_passersby,
        "total_entered": total_entered,
        "conversion_pct": conversion_pct,
        "avg_dwell_sec": avg_dwell_sec,
    }

    # 3. Social mentions across social_captures, livestream_timestamps, and detection_events
    platform_counts = {"Instagram": 0, "TikTok": 0, "YouTube": 0}
    ls_row = conn.execute(
        "SELECT COUNT(*) AS cnt FROM livestream_timestamps WHERE brand_id = ?",
        (brand_id,),
    ).fetchone()
    platform_counts["YouTube"] += int(ls_row["cnt"]) if ls_row else 0

    for r in conn.execute(
        "SELECT platform, post_url FROM social_captures WHERE brand_id = ?",
        (brand_id,),
    ).fetchall():
        plat = (r["platform"] or "").lower()
        url = (r["post_url"] or "").lower()
        if "tiktok" in plat or "tiktok.com" in url:
            platform_counts["TikTok"] += 1
        elif "youtube" in plat or "youtube.com" in url or "youtu.be" in url:
            platform_counts["YouTube"] += 1
        else:
            platform_counts["Instagram"] += 1

    captures_total = sum(platform_counts.values())
    social_int = int(round(social_cnt))
    if social_int > captures_total:
        platform_counts["Instagram"] += social_int - captures_total

    platforms = [
        {"platform": "Instagram", "total_mentions": platform_counts["Instagram"]},
        {"platform": "TikTok", "total_mentions": platform_counts["TikTok"]},
        {"platform": "YouTube", "total_mentions": platform_counts["YouTube"]},
    ]
    total_social_mentions = sum(p["total_mentions"] for p in platforms)
    social_mentions = {
        "total_mentions": total_social_mentions,
        "platforms": platforms,
    }

    # 4. Audio shoutouts (recent quotes from detection_events + youtube_captions livestream_timestamps)
    recent_quotes_raw: list[tuple[str, dict[str, Any]]] = []
    seen_shoutouts: set[tuple[str, str]] = set()
    for r in conn.execute(
        """
        SELECT d.source_id,
               COALESCE(m.name, d.source_id) AS source_name,
               d.confidence,
               d.metadata_json,
               d.created_at
        FROM detection_events d
        LEFT JOIN media_sources m ON m.id = d.source_id
        WHERE d.brand_id = ? AND d.kind = 'audio_shoutout'
        ORDER BY d.created_at DESC, d.rowid DESC
        LIMIT 25
        """,
        (brand_id,),
    ).fetchall():
        try:
            meta = json.loads(r["metadata_json"] or "{}")
            if not isinstance(meta, dict):
                meta = {}
        except Exception:
            meta = {}
        quote_text = str(meta.get("quote") or "").strip()
        source_title = str(
            meta.get("livestream_title")
            or meta.get("source_title")
            or r["source_name"]
            or r["source_id"]
            or ""
        ).strip()
        timestamp_label = str(meta.get("timestamp_label") or "").strip()
        deep_link_url = str(meta.get("livestream_url") or meta.get("deep_link_url") or "").strip()
        dedup_key = (timestamp_label, source_title)
        if dedup_key in seen_shoutouts:
            continue
        seen_shoutouts.add(dedup_key)
        recent_quotes_raw.append(
            (
                str(r["created_at"] or ""),
                {
                    "quote": quote_text,
                    "source_title": source_title,
                    "timestamp_label": timestamp_label,
                    "deep_link_url": deep_link_url,
                    "confidence": round(float(r["confidence"] or 0.0), 3),
                },
            )
        )

    for r in conn.execute(
        """
        SELECT livestream_title,
               livestream_url,
               timestamp_label,
               confidence,
               created_at
        FROM livestream_timestamps
        WHERE brand_id = ? AND method = 'youtube_captions'
        ORDER BY created_at DESC, rowid DESC
        LIMIT 25
        """,
        (brand_id,),
    ).fetchall():
        source_title = str(r["livestream_title"] or "").strip()
        timestamp_label = str(r["timestamp_label"] or "").strip()
        dedup_key = (timestamp_label, source_title)
        if dedup_key in seen_shoutouts:
            continue
        seen_shoutouts.add(dedup_key)
        recent_quotes_raw.append(
            (
                str(r["created_at"] or ""),
                {
                    "quote": "",
                    "source_title": source_title,
                    "timestamp_label": timestamp_label,
                    "deep_link_url": str(r["livestream_url"] or "").strip(),
                    "confidence": round(float(r["confidence"] or 0.0), 3),
                },
            )
        )

    recent_quotes_raw.sort(key=lambda item: item[0], reverse=True)
    audio_shoutouts = {
        "total_shoutouts": int(round(audio_cnt)),
        "recent_quotes": [item[1] for item in recent_quotes_raw[:10]],
    }

    # 5. Transparent composite Exposure Score (0.0 .. 100.0)
    logo_points = round(min(30.0, logo_sec * 0.25) + min(5.0, len(cameras) * 2.5), 2)
    stand_points = round(
        min(25.0, counted_visitors * (1.8 + min(avg_dwell_sec, 30.0) * 0.06))
        + min(10.0, uncounted_passersby * 0.4),
        2,
    )
    active_platforms = sum(1 for p in platforms if p["total_mentions"] > 0)
    social_points = round(
        min(20.0, total_social_mentions * 2.5) + min(5.0, active_platforms * 1.7), 2
    )
    audio_points = round(min(5.0, audio_cnt * 2.5), 2)
    kpi_score = round(
        min(100.0, logo_points + stand_points + social_points + audio_points), 1
    )
    total_score = (
        round(min(100.0, 0.7 * kpi_score + 0.3 * completion_pct), 1)
        if has_obligations
        else kpi_score
    )
    formula_text = (
        "Score = Logo(35) + Stand Dwell & Pool(35) + Social Platforms(25) + Audio(5)"
        + (" blended 70/30 with Obligations" if has_obligations else "")
    )
    exposure_formula = {
        "logo_points": logo_points,
        "stand_points": stand_points,
        "social_points": social_points,
        "audio_points": audio_points,
        "kpi_score": kpi_score,
        "completion_pct": round(completion_pct, 1),
        "total_score": total_score,
        "formula_text": formula_text,
    }

    return {
        "logo_screentime": logo_screentime,
        "stand_visitors": stand_visitors,
        "social_mentions": social_mentions,
        "audio_shoutouts": audio_shoutouts,
        "exposure_formula": exposure_formula,
    }


def _build_brand(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    brand_id = row["id"]
    sums = {k: 0.0 for k in DETECTION_KINDS}
    for r in conn.execute(
        "SELECT kind, COALESCE(SUM(value), 0) AS total FROM detection_events WHERE brand_id = ? GROUP BY kind",
        (brand_id,),
    ).fetchall():
        if r["kind"] in sums:
            sums[r["kind"]] = float(r["total"])

    obligations = [
        _obligation_dict(o)
        for o in conn.execute(
            "SELECT * FROM contract_obligations WHERE brand_id = ? ORDER BY rowid", (brand_id,)
        ).fetchall()
    ]

    if obligations:
        completion = sum(_ratio(o["current_value"], o["target_value"]) for o in obligations) / len(obligations) * 100.0
    else:
        completion = 0.0
    completion = round(max(0.0, min(100.0, completion)), 1)

    audio_cnt = int(round(sums["audio_shoutout"]))
    stand_cnt = int(round(sums["stand_people"]))
    social_cnt = int(round(sums["social_mention"]))

    kpi_breakdown = _compute_kpi_breakdown(
        conn,
        brand_id,
        sums["logo_screentime"],
        audio_cnt,
        stand_cnt,
        social_cnt,
        completion,
        bool(obligations),
    )
    exposure_score = kpi_breakdown["exposure_formula"]["total_score"]

    row_keys = set(row.keys())
    event_start_date = row["event_start_date"] if "event_start_date" in row_keys else None
    event_end_date = row["event_end_date"] if "event_end_date" in row_keys else None

    return {
        "id": brand_id,
        "name": row["name"],
        "tier": row["tier"],
        "logo_url": row["logo_url"],
        "keywords": _json_loads(row["keywords_json"], []),
        "event_start_date": event_start_date,
        "event_end_date": event_end_date,
        "exposure_score": exposure_score,
        "logo_screentime_sec": round(sums["logo_screentime"], 1),
        "audio_shoutouts": audio_cnt,
        "stand_people_count": stand_cnt,
        "social_mentions": social_cnt,
        "contract_completion_pct": completion,
        "health": _compute_health(
            completion,
            bool(obligations),
            row["created_at"],
            event_start_date,
            event_end_date,
        ),
        "obligations": obligations,
        "kpi_breakdown": kpi_breakdown,
    }


def _refresh_brand(conn: sqlite3.Connection, brand_id: str) -> Optional[dict[str, Any]]:
    row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
    if row is None:
        return None
    data = _build_brand(conn, row)
    conn.execute(
        "UPDATE brands SET exposure_score = ?, health = ? WHERE id = ?",
        (data["exposure_score"], data["health"], brand_id),
    )
    return data


# --------------------------------------------------------------------------- #
# internal writers (take an open connection, do not commit)
# --------------------------------------------------------------------------- #

def _insert_feedback(
    conn: sqlite3.Connection,
    brand_id: Optional[str],
    source_module: str,
    category: str,
    message: str,
    metadata: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    fid = _new_id("fb")
    created = _now_iso()
    conn.execute(
        "INSERT INTO feedback_logs (id, brand_id, source_module, category, message, metadata_json, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (fid, brand_id, source_module, category, message, json.dumps(metadata or {}), created),
    )
    return _feedback_by_id(conn, fid)  # type: ignore[return-value]


def _feedback_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "brand_id": row["brand_id"],
        "brand_name": row["brand_name"],
        "source_module": row["source_module"],
        "category": row["category"],
        "message": row["message"],
        "metadata": _json_loads(row["metadata_json"], {}),
        "created_at": _iso(row["created_at"]),
    }


_FEEDBACK_SELECT = (
    "SELECT f.*, b.name AS brand_name FROM feedback_logs f LEFT JOIN brands b ON b.id = f.brand_id"
)


def _feedback_by_id(conn: sqlite3.Connection, feedback_id: str) -> Optional[dict[str, Any]]:
    row = conn.execute(f"{_FEEDBACK_SELECT} WHERE f.id = ?", (feedback_id,)).fetchone()
    return _feedback_dict(row) if row else None


_ALERT_SELECT = "SELECT a.*, b.name AS brand_name FROM alerts a LEFT JOIN brands b ON b.id = a.brand_id"


def _alert_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "brand_id": row["brand_id"],
        "brand_name": row["brand_name"],
        "source_module": row["source_module"],
        "severity": row["severity"],
        "title": row["title"],
        "message": row["message"],
        "suggestion": row["suggestion"],
        "acknowledged": bool(row["acknowledged"]),
        "created_at": _iso(row["created_at"]),
    }


def _alert_by_id(conn: sqlite3.Connection, alert_id: str) -> Optional[dict[str, Any]]:
    row = conn.execute(f"{_ALERT_SELECT} WHERE a.id = ?", (alert_id,)).fetchone()
    return _alert_dict(row) if row else None


def _sync_obligations(
    conn: sqlite3.Connection, brand_id: str, obligations: list[Any]
) -> None:
    """Make stored obligations match ``obligations`` while preserving progress."""
    existing: dict[str, list[sqlite3.Row]] = {}
    for r in conn.execute(
        "SELECT * FROM contract_obligations WHERE brand_id = ? ORDER BY rowid", (brand_id,)
    ).fetchall():
        existing.setdefault(r["metric_kind"], []).append(r)

    for ob in obligations:
        data = ob if isinstance(ob, dict) else ob.model_dump()
        kind = data["metric_kind"]
        if kind not in KIND_META:
            raise StatusError(f"Unknown metric kind: {kind}")
        label = (data.get("label") or KIND_META[kind][0]).strip() or KIND_META[kind][0]
        unit = (data.get("unit") or KIND_META[kind][1]).strip() or KIND_META[kind][1]
        target = float(data["target_value"])
        if target <= 0:
            raise StatusError("Obligation target must be greater than zero")
        bucket = existing.get(kind) or []
        if bucket:
            row = bucket.pop(0)
            conn.execute(
                "UPDATE contract_obligations SET label = ?, target_value = ?, unit = ? WHERE id = ?",
                (label, target, unit, row["id"]),
            )
        else:
            progress = conn.execute(
                "SELECT COALESCE(SUM(value), 0) FROM detection_events WHERE brand_id = ? AND kind = ?",
                (brand_id, kind),
            ).fetchone()[0]
            conn.execute(
                "INSERT INTO contract_obligations (id, brand_id, metric_kind, label, target_value, current_value, unit) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (_new_id("ob"), brand_id, kind, label, target, float(progress or 0.0), unit),
            )
    for leftovers in existing.values():
        for row in leftovers:
            conn.execute("DELETE FROM contract_obligations WHERE id = ?", (row["id"],))


def _name_taken(conn: sqlite3.Connection, name: str, exclude_id: Optional[str] = None) -> bool:
    rows = conn.execute("SELECT id FROM brands WHERE lower(name) = lower(?)", (name,)).fetchall()
    return any(r["id"] != exclude_id for r in rows)


# --------------------------------------------------------------------------- #
# brand CRUD
# --------------------------------------------------------------------------- #

def list_brands(*, include_terms: bool = False) -> list[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM brands ORDER BY rowid").fetchall()
        brands = [_build_brand(conn, r) for r in rows]
        if include_terms:
            for brand, row in zip(brands, rows):
                if row["nibiru_json"]:
                    brand["nibiru"] = json.loads(row["nibiru_json"])
        return brands
    finally:
        conn.close()


def get_brand(brand_id: str) -> Optional[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        return _build_brand(conn, row) if row else None
    finally:
        conn.close()


def _save_terms(conn, brand_id, terms):
    if terms is None:
        return
    encoded = terms.model_dump_json()
    if len(encoded.encode()) > 512_000:
        raise StatusError("Deal terms exceed the maximum size")
    conn.execute("UPDATE brands SET nibiru_json = ? WHERE id = ?", (encoded, brand_id))


def create_brand(
    name: str,
    tier: str = "partner",
    keywords: Optional[list[str]] = None,
    obligations: Optional[list[Any]] = None,
    event_start_date: Optional[str] = None,
    event_end_date: Optional[str] = None,
    terms=None,
) -> dict[str, Any]:
    init_db()
    name = name.strip()
    if not name:
        raise StatusError("Brand name is required")
    start_date, end_date = _validate_event_period(event_start_date, event_end_date)
    conn = get_connection()
    try:
        if _name_taken(conn, name):
            raise ConflictError(f"A brand named '{name}' already exists")
        brand_id = _new_id("brd")
        conn.execute(
            "INSERT INTO brands (id, name, tier, keywords_json, event_start_date, event_end_date, exposure_score, health, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 0, 'on_track', ?)",
            (brand_id, name, (tier or "partner").strip() or "partner",
             json.dumps(_clean_keywords(keywords or [name])), start_date, end_date, _now_iso()),
        )
        _save_terms(conn, brand_id, terms)
        _sync_obligations(conn, brand_id, obligations or [])
        brand = _refresh_brand(conn, brand_id)
        _insert_feedback(
            conn, brand_id, "status", "brand",
            f"Brand '{name}' added with {len(brand['obligations']) if brand else 0} contract obligation(s).",
        )
        conn.commit()
        return brand  # type: ignore[return-value]
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def update_brand(
    brand_id: str,
    name: Optional[str] = None,
    tier: Optional[str] = None,
    keywords: Optional[list[str]] = None,
    obligations: Optional[list[Any]] = None,
    event_start_date: Any = _UNSET,
    event_end_date: Any = _UNSET,
    terms=None,
) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if row is None:
            raise NotFoundError("Brand not found")
        if name is not None:
            name = name.strip()
            if not name:
                raise StatusError("Brand name cannot be empty")
            if _name_taken(conn, name, exclude_id=brand_id):
                raise ConflictError(f"A brand named '{name}' already exists")
            conn.execute("UPDATE brands SET name = ? WHERE id = ?", (name, brand_id))
        if tier is not None:
            conn.execute("UPDATE brands SET tier = ? WHERE id = ?", ((tier.strip() or "partner"), brand_id))
        if keywords is not None:
            conn.execute(
                "UPDATE brands SET keywords_json = ? WHERE id = ?",
                (json.dumps(_clean_keywords(keywords)), brand_id),
            )
        if event_start_date is not _UNSET or event_end_date is not _UNSET:
            row_keys = set(row.keys())
            cur_start = row["event_start_date"] if "event_start_date" in row_keys else None
            cur_end = row["event_end_date"] if "event_end_date" in row_keys else None
            next_start = cur_start if event_start_date is _UNSET else event_start_date
            next_end = cur_end if event_end_date is _UNSET else event_end_date
            validated_start, validated_end = _validate_event_period(next_start, next_end)
            conn.execute(
                "UPDATE brands SET event_start_date = ?, event_end_date = ? WHERE id = ?",
                (validated_start, validated_end, brand_id),
            )
        _save_terms(conn, brand_id, terms)
        if obligations is not None:
            _sync_obligations(conn, brand_id, obligations)
        brand = _refresh_brand(conn, brand_id)
        _insert_feedback(conn, brand_id, "status", "brand", f"Brand '{brand['name']}' contract details updated.")  # type: ignore[index]
        conn.commit()
        return brand  # type: ignore[return-value]
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def delete_brand(brand_id: str) -> tuple[bool, Optional[str]]:
    """Delete a brand. Returns (deleted, logo_url) so the caller can remove the file."""
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if row is None:
            return False, None
        conn.execute("DELETE FROM alerts WHERE brand_id = ?", (brand_id,))
        conn.execute("DELETE FROM brands WHERE id = ?", (brand_id,))
        _insert_feedback(conn, None, "status", "brand", f"Brand '{row['name']}' removed.")
        conn.commit()
        return True, row["logo_url"]
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def set_brand_logo(brand_id: str, filename: str) -> tuple[dict[str, Any], Optional[str]]:
    """Point a brand at an already-saved logo file. Returns (brand, previous_logo_url)."""
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if row is None:
            raise NotFoundError("Brand not found")
        conn.execute("UPDATE brands SET logo_url = ? WHERE id = ?", (f"/media/logos/{filename}", brand_id))
        brand = _refresh_brand(conn, brand_id)
        conn.commit()
        return brand, row["logo_url"]  # type: ignore[return-value]
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# feedback log
# --------------------------------------------------------------------------- #

def list_feedback(limit: int = 100, brand_id: Optional[str] = None) -> list[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        limit = max(1, min(int(limit), 500))
        if brand_id:
            rows = conn.execute(
                f"{_FEEDBACK_SELECT} WHERE f.brand_id = ? ORDER BY f.rowid DESC LIMIT ?", (brand_id, limit)
            ).fetchall()
        else:
            rows = conn.execute(f"{_FEEDBACK_SELECT} ORDER BY f.rowid DESC LIMIT ?", (limit,)).fetchall()
        return [_feedback_dict(r) for r in rows]
    finally:
        conn.close()


def add_feedback(
    message: str,
    brand_id: Optional[str] = None,
    source_module: str = "status",
    category: str = "note",
    metadata: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    init_db()
    message = message.strip()
    if not message:
        raise StatusError("Feedback message is required")
    conn = get_connection()
    try:
        if brand_id and conn.execute("SELECT 1 FROM brands WHERE id = ?", (brand_id,)).fetchone() is None:
            raise NotFoundError("Brand not found")
        entry = _insert_feedback(conn, brand_id or None, source_module, category or "note", message, metadata)
        conn.commit()
        return entry
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# alerts + AI-style suggestions
# --------------------------------------------------------------------------- #

def list_alerts(
    acknowledged: Optional[bool] = None, limit: int = 100, brand_id: Optional[str] = None
) -> list[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        clauses: list[str] = []
        params: list[Any] = []
        if acknowledged is not None:
            clauses.append("a.acknowledged = ?")
            params.append(1 if acknowledged else 0)
        if brand_id:
            clauses.append("a.brand_id = ?")
            params.append(brand_id)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(int(limit), 500)))
        rows = conn.execute(f"{_ALERT_SELECT}{where} ORDER BY a.rowid DESC LIMIT ?", params).fetchall()
        return [_alert_dict(r) for r in rows]
    finally:
        conn.close()


def ack_alert(alert_id: str) -> Optional[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        cur = conn.execute("UPDATE alerts SET acknowledged = 1 WHERE id = ?", (alert_id,))
        if cur.rowcount == 0:
            return None
        alert = _alert_by_id(conn, alert_id)
        conn.commit()
        return alert
    finally:
        conn.close()


def _suggestion(brand: dict[str, Any], ob: dict[str, Any], remaining: float, per_hour: Optional[float]) -> str:
    kind = ob["metric_kind"]
    name = brand["name"]
    unit = ob["unit"]
    need = f"{_fmt_num(remaining)} {unit}"
    pace = f" (~{_fmt_num(per_hour)} {unit}/hr for the rest of the event)" if per_hour else ""
    if kind == "logo_screentime":
        return (
            f"Deliver {need} more {name} logo screentime{pace}. Re-point a venue camera or switch the "
            f"livestream to the {name} banner/stage backdrop, add a sponsor-branded lower-third and schedule "
            f"a branded segment so the logo stays in frame."
        )
    if kind == "audio_shoutout":
        return (
            f"Secure {need} more verbal mentions of {name}{pace}. Brief the MC/host with a short "
            f"{name} read-out card, and slot a sponsor thank-you at every stage transition."
        )
    if kind == "stand_people":
        return (
            f"Drive {need} more visitors to the {name} stand{pace}. Announce a stand giveaway or demo on "
            f"stage, add wayfinding signage, and have volunteers redirect foot traffic from busy areas."
        )
    return (
        f"Generate {need} more social mentions of {name}{pace}. Post a tagged story/reel from the official "
        f"event account, push a branded hashtag prompt on the big screen, and ask speakers to tag {name}."
    )


def _alert_exists(
    conn: sqlite3.Connection, brand_id: str, title: str, *, open_only: bool, cooldown_sec: float = 0.0
) -> bool:
    if open_only:
        row = conn.execute(
            "SELECT 1 FROM alerts WHERE brand_id = ? AND title = ? AND acknowledged = 0 LIMIT 1",
            (brand_id, title),
        ).fetchone()
        if row:
            return True
    else:
        row = conn.execute(
            "SELECT 1 FROM alerts WHERE brand_id = ? AND title = ? LIMIT 1", (brand_id, title)
        ).fetchone()
        return row is not None
    if cooldown_sec > 0:
        last = conn.execute(
            "SELECT created_at FROM alerts WHERE brand_id = ? AND title = ? ORDER BY rowid DESC LIMIT 1",
            (brand_id, title),
        ).fetchone()
        if last and (datetime.now(timezone.utc) - _parse_ts(last["created_at"])).total_seconds() < cooldown_sec:
            return True
    return False


def _evaluate(
    conn: sqlite3.Connection, brand_id: Optional[str], cooldown_sec: float
) -> list[dict[str, Any]]:
    if brand_id:
        rows = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchall()
    else:
        rows = conn.execute("SELECT * FROM brands ORDER BY rowid").fetchall()

    created: list[dict[str, Any]] = []

    def _add(bid: str, severity: str, title: str, message: str, suggestion: Optional[str]) -> None:
        aid = _new_id("al")
        conn.execute(
            "INSERT INTO alerts (id, brand_id, source_module, severity, title, message, suggestion, acknowledged, created_at) "
            "VALUES (?, ?, 'status', ?, ?, ?, ?, 0, ?)",
            (aid, bid, severity, title, message, suggestion, _now_iso()),
        )
        alert = _alert_by_id(conn, aid)
        if alert:
            created.append(alert)

    for row in rows:
        brand = _build_brand(conn, row)
        event_start_date = brand.get("event_start_date")
        event_end_date = brand.get("event_end_date")
        expected = _expected_progress(row["created_at"], event_start_date, event_end_date)
        age_min = _age_minutes(row["created_at"])
        remaining_min = _remaining_minutes(row["created_at"], event_start_date, event_end_date)
        for ob in brand["obligations"]:
            ratio = _ratio(ob["current_value"], ob["target_value"])
            pct = int(round(ratio * 100))

            if ratio >= 1.0:
                title = f"{ob['label']} target met"
                if not _alert_exists(conn, brand["id"], title, open_only=False):
                    _add(
                        brand["id"], "info", title,
                        f"{brand['name']} reached {_fmt_num(ob['current_value'])}/{_fmt_num(ob['target_value'])} {ob['unit']} "
                        f"for '{ob['label']}'.",
                        "Obligation fulfilled - redirect effort to the remaining deliverables for this sponsor and "
                        "capture evidence screenshots for the post-event report.",
                    )
                continue

            gap = expected - ratio
            no_signal = ob["current_value"] <= 0 and age_min >= NO_SIGNAL_AFTER_MIN
            if gap <= WARNING_GAP and not no_signal:
                continue
            severity = "critical" if gap > CRITICAL_GAP else "warning"
            title = f"{ob['label']} lagging" if gap > WARNING_GAP else f"{ob['label']}: no signal yet"
            if _alert_exists(conn, brand["id"], title, open_only=True, cooldown_sec=cooldown_sec):
                continue
            remaining = max(ob["target_value"] - ob["current_value"], 0.0)
            per_hour = remaining / (remaining_min / 60.0) if remaining_min >= 1.0 else None
            if gap > WARNING_GAP:
                message = (
                    f"{brand['name']} is at {_fmt_num(ob['current_value'])}/{_fmt_num(ob['target_value'])} {ob['unit']} "
                    f"({pct}%) for '{ob['label']}' while ~{int(round(expected * 100))}% of the event window has elapsed."
                )
            else:
                message = (
                    f"No {ob['unit']} have been detected for '{ob['label']}' since {brand['name']} was added "
                    f"{int(age_min)} min ago."
                )
            suggestion = _suggestion(brand, ob, remaining, per_hour)
            if no_signal and ob["current_value"] <= 0:
                suggestion += f" Also verify that CV sources are live and that {brand['name']}'s keywords/logo are configured."
            _add(brand["id"], severity, title, message, suggestion)

    return created


def evaluate_brand_alerts(brand_id: Optional[str] = None, cooldown_sec: float = 0.0) -> list[dict[str, Any]]:
    """Generate actionable alerts per lagging obligation (never duplicating open alerts).

    Returns only newly created alerts. The caller is responsible for broadcasting.
    """
    init_db()
    conn = get_connection()
    try:
        created = _evaluate(conn, brand_id, cooldown_sec)
        for brand_id_ in {a["brand_id"] for a in created if a["brand_id"]}:
            _refresh_brand(conn, brand_id_)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    for alert in created:
        if alert.get("severity") == "critical":
            notify_critical_sla_alert(alert)
    return created


# --------------------------------------------------------------------------- #
# Optional Slack / Telegram Alert Webhook (SPONSURF_ALERT_WEBHOOK_URL)
# --------------------------------------------------------------------------- #

def send_alert_webhook(
    text: str,
    *,
    severity: str = "critical",
    event_type: str = "alert",
    metadata: Optional[dict[str, Any]] = None,
) -> bool:
    """POST a Slack/Telegram compatible JSON payload to ``SPONSURF_ALERT_WEBHOOK_URL``."""
    if tenant.get() != "default":
        return False
    url = os.environ.get("SPONSURF_ALERT_WEBHOOK_URL", "").strip()
    if not url or not url.startswith(("http://", "https://")):
        return False

    payload: dict[str, Any] = {
        "text": text,
        "severity": severity,
        "event_type": event_type,
        "timestamp": _now_iso(),
    }
    if metadata:
        payload["metadata"] = metadata
    chat_id = os.environ.get("SPONSURF_TELEGRAM_CHAT_ID", "").strip()
    if chat_id:
        payload["chat_id"] = chat_id

    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "SPONSURF-Alerts/1.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            status = getattr(resp, "status", 200)
            return 200 <= int(status) < 300
    except Exception as exc:
        logger.warning("Alert webhook delivery failed (%s): %s", event_type, type(exc).__name__)
        return False


def notify_camera_offline(
    source_id: str,
    source_name: str,
    *,
    reason: str = "offline",
    state: str = "error",
    brand_id: Optional[str] = None,
) -> bool:
    """Trigger webhook when a live camera goes offline or enters an error state."""
    publish("cv.camera_offline", {"source_id": source_id, "source_name": source_name,
                                  "brand_id": brand_id, "state": state, "reason": reason})
    label = (source_name or source_id).strip()
    text = f"[SPONSURF ALERT] Camera offline/error: {label} ({source_id}) -> state={state} ({reason})"
    return send_alert_webhook(
        text,
        severity="critical",
        event_type="camera_offline",
        metadata={
            "source_id": source_id,
            "source_name": label,
            "state": state,
            "reason": reason,
            "brand_id": brand_id,
        },
    )


def notify_critical_sla_alert(alert: dict[str, Any]) -> bool:
    """Trigger webhook when a critical SLA alert is raised."""
    brand_label = alert.get("brand_name") or alert.get("brand_id") or "Sponsor"
    title = alert.get("title") or "Critical SLA Alert"
    message = alert.get("message") or ""
    text = f"[SPONSURF CRITICAL SLA] {brand_label} - {title}: {message}".strip()
    return send_alert_webhook(
        text,
        severity="critical",
        event_type="sla_critical",
        metadata={
            "alert_id": alert.get("id"),
            "brand_id": alert.get("brand_id"),
            "brand_name": alert.get("brand_name"),
            "title": title,
        },
    )


# --------------------------------------------------------------------------- #
# detection ingestion (used by Computer Vision)
# --------------------------------------------------------------------------- #

def record_detection_event(
    source_id: str,
    brand_id: str,
    kind: str,
    value: float,
    confidence: float,
    evidence_url: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
    *,
    require_live_source: bool = False,
) -> dict[str, Any]:
    """Persist a detection, advance obligations, refresh health, log feedback, evaluate alerts.

    Returns ``{"event", "brand", "feedback", "alerts"}`` and broadcasts
    ``status.brand_updated`` / ``status.feedback`` / ``status.alert`` events.
    """
    if kind not in KIND_META:
        raise StatusError(f"Unknown detection kind: {kind}")
    value = float(value)
    if value < 0:
        raise StatusError("Detection value must be >= 0")
    confidence = max(0.0, min(1.0, float(confidence or 0.0)))

    if not require_live_source:
        init_db()
    conn = get_connection()
    try:
        brow = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if brow is None:
            raise NotFoundError("Brand not found")
        if require_live_source:
            live = conn.execute(
                "SELECT 1 FROM media_sources WHERE id = ? AND state = 'live'", (source_id,)
            ).fetchone()
            if live is None:
                raise NotFoundError("Stream no longer live")
        elif conn.execute("SELECT 1 FROM media_sources WHERE id = ?", (source_id,)).fetchone() is None:
            conn.execute(
                "INSERT INTO media_sources (id, name, source_type, state, last_checked_at) "
                "VALUES (?, ?, 'tagged_post', 'idle', ?)",
                (source_id, f"Source {source_id}", _now_iso()),
            )

        event_id = _new_id("det")
        created = _now_iso()
        conn.execute(
            "INSERT INTO detection_events (id, source_id, brand_id, kind, value, confidence, evidence_url, metadata_json, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (event_id, source_id, brand_id, kind, value, confidence, evidence_url,
             json.dumps(metadata or {}), created),
        )
        conn.execute(
            "UPDATE contract_obligations SET current_value = current_value + ? WHERE brand_id = ? AND metric_kind = ?",
            (value, brand_id, kind),
        )
        brand = _refresh_brand(conn, brand_id)
        label, unit = KIND_META[kind][0], KIND_META[kind][1]
        feedback = _insert_feedback(
            conn, brand_id, "cv", "detection",
            f"{brow['name']}: +{_fmt_num(value)} {unit} {label.lower()} detected "
            f"(confidence {int(round(confidence * 100))}%, source {source_id}).",
            {"event_id": event_id, "source_id": source_id, "kind": kind, "value": value,
             "confidence": confidence, "evidence_url": evidence_url},
        )
        alerts = _evaluate(conn, brand_id, AUTO_ALERT_COOLDOWN_SEC)
        if alerts:
            brand = _refresh_brand(conn, brand_id)
        conn.commit()
        event = {
            "id": event_id,
            "source_id": source_id,
            "brand_id": brand_id,
            "brand_name": brow["name"],
            "kind": kind,
            "value": value,
            "confidence": confidence,
            "evidence_url": evidence_url,
            "metadata": metadata or {},
            "created_at": created,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    publish("status.brand_updated", {"action": "detection", "brand_id": brand_id, "brand": brand})
    publish("status.feedback", {"entry": feedback})
    for alert in alerts:
        publish("status.alert", {"action": "created", "alert": alert})
        if alert.get("severity") == "critical":
            notify_critical_sla_alert(alert)
    return {"event": event, "brand": brand, "feedback": feedback, "alerts": alerts}


def module_summary() -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        return {
            "brands": conn.execute("SELECT COUNT(*) FROM brands").fetchone()[0],
            "open_alerts": conn.execute("SELECT COUNT(*) FROM alerts WHERE acknowledged = 0").fetchone()[0],
            "feedback_entries": conn.execute("SELECT COUNT(*) FROM feedback_logs").fetchone()[0],
            "detections": conn.execute("SELECT COUNT(*) FROM detection_events").fetchone()[0],
        }
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# Brand Executive Reports (CSV & PDF)
# --------------------------------------------------------------------------- #

def _report_slug(name: str, fallback: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return slug or fallback


def _resolve_evidence_file(evidence_url: Optional[str]) -> Optional[Path]:
    raw = str(evidence_url or "").strip()
    if not raw:
        return None
    name = Path(raw).name
    if not name or name in (".", ".."):
        return None
    if raw != f"/media/evidence/{name}":
        return None
    candidate = database.media_dir(database.EVIDENCE_DIR) / name
    try:
        if not candidate.is_symlink() and candidate.is_file():
            return candidate
    except OSError:
        return None
    return None


def _is_gdpr_blur_enabled() -> bool:
    try:
        from cv_engine import privacy as gdpr_privacy  # type: ignore

        return bool(gdpr_privacy.is_gdpr_face_blur_enabled())
    except Exception:
        raw = os.environ.get("SPONSURF_GDPR_FACE_BLUR", "true").strip().lower()
        return raw not in ("0", "false", "no", "off")


def _load_gdpr_blurred_snapshot(file_path: str, max_size: tuple[int, int]) -> Optional[Any]:
    """Load an evidence image as a PIL RGB Image and ensure GDPR face/head blur."""
    try:
        from PIL import Image  # type: ignore
    except ImportError:
        return None

    try:
        pil_img = Image.open(file_path).convert("RGB")
    except Exception:
        return None

    if _is_gdpr_blur_enabled():
        try:
            from cv_engine import privacy

            pil_img = privacy.blur_faces_pil(pil_img, force=True)
            if pil_img is None:
                return None
        except Exception:
            return None

    resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
    pil_img.thumbnail(max_size, resample)
    return pil_img


def _fetch_brand_report_data(brand_id: str) -> Optional[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if row is None:
            return None
        brand = _build_brand(conn, row)
        settings = os.environ if tenant.get() == "default" else {}
        client_name = settings.get("SPONSURF_CLIENT_NAME", "").strip() or brand["name"]
        event_name = settings.get("SPONSURF_EVENT_NAME", "").strip() or "SPONSURF Live Event"

        timestamps = [
            {
                "id": r["id"],
                "livestream_title": r["livestream_title"],
                "livestream_url": r["livestream_url"],
                "timestamp_sec": int(r["timestamp_sec"] or 0),
                "timestamp_label": r["timestamp_label"],
                "method": r["method"],
                "confidence": round(float(r["confidence"] or 0.0), 3),
                "created_at": _iso(r["created_at"]),
            }
            for r in conn.execute(
                "SELECT * FROM livestream_timestamps WHERE brand_id = ? ORDER BY rowid DESC",
                (brand_id,),
            ).fetchall()
        ]
        captures = [
            {
                "id": r["id"],
                "platform": r["platform"],
                "content_type": r["content_type"],
                "author_handle": r["author_handle"],
                "post_url": r["post_url"] or "",
                "caption": r["caption"] or "",
                "hashtag_or_location": r["hashtag_or_location"] or "",
                "confidence": round(float(r["confidence"] or 0.0), 3),
                "captured_at": _iso(r["captured_at"]),
            }
            for r in conn.execute(
                "SELECT * FROM social_captures WHERE brand_id = ? ORDER BY rowid DESC",
                (brand_id,),
            ).fetchall()
        ]

        # Per-camera uptime % across all sources linked to this brand
        source_ids: set[str] = set()
        for r in conn.execute(
            "SELECT source_id FROM brand_sources WHERE brand_id = ?", (brand_id,)
        ).fetchall():
            if r["source_id"]:
                source_ids.add(str(r["source_id"]))
        for r in conn.execute(
            "SELECT source_id FROM venue_cameras WHERE brand_id = ? AND source_id IS NOT NULL AND source_id != ''",
            (brand_id,),
        ).fetchall():
            source_ids.add(str(r["source_id"]))
        for r in conn.execute(
            "SELECT DISTINCT source_id FROM detection_events WHERE brand_id = ?",
            (brand_id,),
        ).fetchall():
            if r["source_id"]:
                source_ids.add(str(r["source_id"]))

        camera_uptime: list[dict[str, Any]] = []
        for sid in sorted(source_ids):
            ms = conn.execute(
                "SELECT id, name, source_type, role, state, last_checked_at FROM media_sources WHERE id = ?",
                (sid,),
            ).fetchone()
            det_agg = conn.execute(
                """
                SELECT COUNT(*) AS detections_count,
                       COALESCE(SUM(CASE WHEN kind = 'logo_screentime' THEN value ELSE 0.0 END), 0.0) AS screentime_sec
                FROM detection_events
                WHERE brand_id = ? AND source_id = ?
                """,
                (brand_id, sid),
            ).fetchone()
            state = str(ms["state"]) if ms and ms["state"] else "unknown"
            uptime_pct = 100.0 if state == "live" else 0.0
            camera_uptime.append(
                {
                    "source_id": sid,
                    "source_name": str(ms["name"]) if ms and ms["name"] else sid,
                    "role": str(ms["role"]) if ms and ms["role"] else "stand",
                    "state": state,
                    "uptime_pct": uptime_pct,
                    "screentime_sec": round(float(det_agg["screentime_sec"] or 0.0), 1) if det_agg else 0.0,
                    "detections_count": int(det_agg["detections_count"] or 0) if det_agg else 0,
                    "last_checked_at": _iso(ms["last_checked_at"]) if ms and ms["last_checked_at"] else "",
                }
            )
        camera_uptime.sort(key=lambda c: (-c["uptime_pct"], -c["screentime_sec"], c["source_id"]))

        # Hourly visitor & dwell summary
        stand_info = (brand.get("kpi_breakdown") or {}).get("stand_visitors") or {}
        fallback_dwell = float(stand_info.get("avg_dwell_sec", 0.0) or 0.0)
        hourly_buckets: dict[str, dict[str, Any]] = {}
        for r in conn.execute(
            """
            SELECT value, metadata_json, created_at
            FROM detection_events
            WHERE brand_id = ? AND kind = 'stand_people'
            ORDER BY created_at ASC, rowid ASC
            """,
            (brand_id,),
        ).fetchall():
            dt = _parse_ts(r["created_at"]).astimezone(timezone.utc)
            bucket_key = dt.strftime("%Y-%m-%d %H:00")
            bucket = hourly_buckets.setdefault(
                bucket_key,
                {"visitors": 0.0, "passersby": 0.0, "events_count": 0, "dwell_samples": []},
            )
            bucket["visitors"] += float(r["value"] or 0.0)
            bucket["events_count"] += 1
            meta = _json_loads(r["metadata_json"], {})
            if isinstance(meta, dict):
                pb = meta.get("uncounted_passersby", meta.get("passersby", 0))
                try:
                    bucket["passersby"] += float(pb or 0.0)
                except (TypeError, ValueError):
                    pass
                dw = meta.get("avg_dwell_sec", meta.get("dwell_sec"))
                try:
                    if dw is not None and float(dw) > 0:
                        bucket["dwell_samples"].append(float(dw))
                except (TypeError, ValueError):
                    pass

        hourly_visitors: list[dict[str, Any]] = []
        for hour_utc in sorted(hourly_buckets):
            b = hourly_buckets[hour_utc]
            samples = b["dwell_samples"]
            avg_dwell = sum(samples) / len(samples) if samples else fallback_dwell
            hourly_visitors.append(
                {
                    "hour_utc": hour_utc,
                    "visitors": int(round(b["visitors"])),
                    "avg_dwell_sec": round(avg_dwell, 1),
                    "passersby": int(round(b["passersby"])),
                    "events_count": int(b["events_count"]),
                }
            )

        # Top GDPR-blurred proof snapshots
        gdpr_enabled = _is_gdpr_blur_enabled()
        proof_snapshots: list[dict[str, Any]] = []
        for r in conn.execute(
            """
            SELECT d.id, d.source_id, COALESCE(m.name, d.source_id) AS source_name,
                   d.kind, d.value, d.confidence, d.evidence_url, d.created_at
            FROM detection_events d
            LEFT JOIN media_sources m ON m.id = d.source_id
            WHERE d.brand_id = ? AND d.evidence_url IS NOT NULL AND d.evidence_url != ''
            ORDER BY d.confidence DESC, d.value DESC, d.rowid DESC
            LIMIT 4
            """,
            (brand_id,),
        ).fetchall():
            ev_url = str(r["evidence_url"] or "").strip()
            local_file = _resolve_evidence_file(ev_url)
            proof_snapshots.append(
                {
                    "id": r["id"],
                    "source_id": r["source_id"],
                    "source_name": str(r["source_name"] or r["source_id"]),
                    "kind": r["kind"],
                    "value": round(float(r["value"] or 0.0), 1),
                    "confidence": round(float(r["confidence"] or 0.0), 3),
                    "evidence_url": ev_url,
                    "file_path": str(local_file) if local_file else None,
                    "gdpr_blurred": gdpr_enabled,
                    "created_at": _iso(r["created_at"]),
                }
            )

        return {
            "brand": brand,
            "client_name": client_name,
            "event_name": event_name,
            "camera_uptime": camera_uptime,
            "hourly_visitors": hourly_visitors,
            "proof_snapshots": proof_snapshots,
            "livestream_timestamps": timestamps,
            "social_captures": captures,
            "generated_at": _now_iso(),
        }
    finally:
        conn.close()


def build_brand_report_csv(brand_id: str) -> Optional[tuple[str, str]]:
    """Build a multi-section UTF-8 CSV executive report for ``brand_id``."""
    data = _fetch_brand_report_data(brand_id)
    if data is None:
        return None

    brand = data["brand"]
    kpi = brand.get("kpi_breakdown") or {}
    formula = kpi.get("exposure_formula") or {}
    logo_info = kpi.get("logo_screentime") or {}
    stand_info = kpi.get("stand_visitors") or {}
    social_info = kpi.get("social_mentions") or {}

    buf = io.StringIO()
    w = csv.writer(buf)

    # 1. Brand Summary & Client/Event Header
    w.writerow(["[Brand Summary]"])
    w.writerow(["Field", "Value"])
    w.writerow(["Client", data["client_name"]])
    w.writerow(["Event", data["event_name"]])
    w.writerow(["Brand ID", brand["id"]])
    w.writerow(["Brand Name", brand["name"]])
    w.writerow(["Tier", brand["tier"]])
    w.writerow(["Event Period", _format_event_period(brand.get("event_start_date"), brand.get("event_end_date"))])
    w.writerow(["Health", brand["health"]])
    w.writerow(["Exposure Score", brand["exposure_score"]])
    w.writerow(["Contract Completion %", brand["contract_completion_pct"]])
    w.writerow(["Logo Screentime (sec)", brand["logo_screentime_sec"]])
    w.writerow(["Audio Shoutouts", brand["audio_shoutouts"]])
    w.writerow(["Stand Visitors", brand["stand_people_count"]])
    w.writerow(["Social Mentions", brand["social_mentions"]])
    w.writerow(["Generated At (UTC)", data["generated_at"]])
    w.writerow([])

    # 2. Exposure Score Formula Breakdown
    w.writerow(["[Exposure Score Formula Breakdown]"])
    w.writerow(["Component", "Points / Value", "Max / Note"])
    w.writerow(["Formula", formula.get("formula_text", ""), "0.0 - 100.0"])
    w.writerow(["Logo Points", formula.get("logo_points", 0.0), "35.0"])
    w.writerow(["Stand Dwell & Pool Points", formula.get("stand_points", 0.0), "35.0"])
    w.writerow(["Social Platforms Points", formula.get("social_points", 0.0), "25.0"])
    w.writerow(["Audio Points", formula.get("audio_points", 0.0), "5.0"])
    w.writerow(["KPI Score", formula.get("kpi_score", 0.0), "100.0"])
    w.writerow(["Contract Completion %", formula.get("completion_pct", 0.0), "100.0"])
    w.writerow(["Total Exposure Score", formula.get("total_score", 0.0), "100.0"])
    w.writerow([])

    # 3. Camera Uptime %
    w.writerow(["[Camera Uptime %]"])
    w.writerow(["Source ID", "Camera / Source Name", "Role", "State", "Uptime (%)", "Screentime (sec)", "Detections", "Last Checked (UTC)"])
    for cam in data["camera_uptime"]:
        w.writerow([
            cam["source_id"],
            cam["source_name"],
            cam["role"],
            cam["state"],
            cam["uptime_pct"],
            cam["screentime_sec"],
            cam["detections_count"],
            cam["last_checked_at"],
        ])
    w.writerow([])

    # 4. Logo Screentime by Camera %
    w.writerow(["[Logo Screentime by Camera %]"])
    w.writerow(["Source ID", "Camera / Source Name", "Screentime (sec)", "Share (%)"])
    for cam in logo_info.get("cameras") or []:
        w.writerow([cam["source_id"], cam["source_name"], cam["screentime_sec"], cam["share_pct"]])
    w.writerow([])

    # 5. Stand Visitors Statistical Pool & Hourly Summary
    w.writerow(["[Stand Visitors Statistical Pool]"])
    w.writerow(["Metric", "Value"])
    w.writerow(["Counted Visitors", stand_info.get("counted_visitors", 0)])
    w.writerow(["Uncounted Passersby", stand_info.get("uncounted_passersby", 0)])
    w.writerow(["Total Entered", stand_info.get("total_entered", 0)])
    w.writerow(["Conversion (%)", stand_info.get("conversion_pct", 0.0)])
    w.writerow(["Avg Dwell (sec)", stand_info.get("avg_dwell_sec", 0.0)])
    w.writerow([])

    w.writerow(["[Hourly Visitor & Dwell Summary]"])
    w.writerow(["Hour (UTC)", "Counted Visitors", "Avg Dwell (sec)", "Passersby", "Detection Events"])
    for hv in data["hourly_visitors"]:
        w.writerow([
            hv["hour_utc"],
            hv["visitors"],
            hv["avg_dwell_sec"],
            hv["passersby"],
            hv["events_count"],
        ])
    w.writerow([])

    # 6. Social Mentions by Platform
    w.writerow(["[Social Mentions by Platform]"])
    w.writerow(["Platform", "Total Mentions"])
    for plat in social_info.get("platforms") or []:
        w.writerow([plat["platform"], plat["total_mentions"]])
    w.writerow(["Total", social_info.get("total_mentions", 0)])
    w.writerow([])

    # 7. Contract Obligations
    w.writerow(["[Contract Obligations]"])
    w.writerow(["Label", "Metric Kind", "Current Value", "Target Value", "Unit", "Progress (%)"])
    for ob in brand.get("obligations") or []:
        pct = round(_ratio(ob["current_value"], ob["target_value"]) * 100.0, 1)
        w.writerow([ob["label"], ob["metric_kind"], ob["current_value"], ob["target_value"], ob["unit"], pct])
    w.writerow([])

    # 8. Top GDPR-Blurred Proof Snapshots
    w.writerow(["[Top GDPR-Blurred Proof Snapshots]"])
    w.writerow(["Source ID", "Camera / Source Name", "Kind", "Value", "Confidence", "GDPR Blurred", "Evidence URL", "Captured At"])
    for snap in data["proof_snapshots"]:
        w.writerow([
            snap["source_id"],
            snap["source_name"],
            snap["kind"],
            snap["value"],
            snap["confidence"],
            "yes" if snap["gdpr_blurred"] else "no",
            snap["evidence_url"],
            snap["created_at"],
        ])
    w.writerow([])

    # 9. Livestream Timestamps
    w.writerow(["[Livestream Timestamps]"])
    w.writerow(["Title", "Timestamp", "Method", "Confidence", "URL", "Created At"])
    for ts in data["livestream_timestamps"]:
        w.writerow([
            ts["livestream_title"],
            ts["timestamp_label"],
            ts["method"],
            ts["confidence"],
            ts["livestream_url"],
            ts["created_at"],
        ])
    w.writerow([])

    # 10. Social Captures
    w.writerow(["[Social Captures]"])
    w.writerow(["Platform", "Content Type", "Author", "Hashtag / Location", "Confidence", "Caption", "Post URL", "Captured At"])
    for cap in data["social_captures"]:
        w.writerow([
            cap["platform"],
            cap["content_type"],
            cap["author_handle"],
            cap["hashtag_or_location"],
            cap["confidence"],
            cap["caption"],
            cap["post_url"],
            cap["captured_at"],
        ])

    filename = f"{_report_slug(brand['name'], brand['id'])}-report.csv"
    return filename, buf.getvalue()


def _minimal_pdf_bytes(lines: list[str]) -> bytes:
    """Pure-Python minimal PDF 1.4 fallback when Pillow is unavailable."""
    def _esc(text: str) -> str:
        ascii_text = text.encode("latin-1", "replace").decode("latin-1")
        return ascii_text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    stream_lines = ["BT", "/F1 10 Tf", "48 790 Td", "14 TL"]
    for idx, line in enumerate(lines[:52]):
        cmd = f"({_esc(line)}) Tj" if idx == 0 else f"T* ({_esc(line)}) Tj"
        stream_lines.append(cmd)
    stream_lines.append("ET")
    stream_bytes = "\n".join(stream_lines).encode("latin-1")

    objects: list[bytes] = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        (
            f"4 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("latin-1")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        (
            f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("latin-1")
    )
    return bytes(out)


def _load_pdf_font(ImageFont: Any, size: int, bold: bool = False) -> Any:
    candidates = (
        [
            "/System/Library/Fonts/Helvetica.ttc",
            "/Library/Fonts/Arial Bold.ttf" if bold else "/Library/Fonts/Arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _truncate(text: str, max_chars: int) -> str:
    s = " ".join(str(text or "").split())
    return s if len(s) <= max_chars else s[: max_chars - 3] + "..."


def build_brand_report_pdf(brand_id: str) -> Optional[tuple[str, bytes]]:
    """Render a clean, high-contrast SPONSURF Brand Executive Brief PDF (1240x1754 A4 portrait)."""
    data = _fetch_brand_report_data(brand_id)
    if data is None:
        return None

    brand = data["brand"]
    kpi = brand.get("kpi_breakdown") or {}
    formula = kpi.get("exposure_formula") or {}
    logo_info = kpi.get("logo_screentime") or {}
    stand_info = kpi.get("stand_visitors") or {}
    social_info = kpi.get("social_mentions") or {}
    event_period = _format_event_period(brand.get("event_start_date"), brand.get("event_end_date"))
    filename = f"{_report_slug(brand['name'], brand['id'])}-report.pdf"

    try:
        from PIL import Image, ImageDraw, ImageFont  # type: ignore
    except ImportError:
        lines = [
            f"SPONSURF // CLIENT & EVENT REPORT - {data['client_name']} ({data['event_name']})",
            f"Brand: {brand['name']} | Tier: {brand['tier']} | Health: {brand['health']} | Period: {event_period} | Generated: {data['generated_at']}",
            f"Exposure Score: {brand['exposure_score']}/100 | Completion: {brand['contract_completion_pct']}%",
            f"Formula: {formula.get('formula_text', '')}",
            (
                f"Points -> Logo: {formula.get('logo_points', 0)}/35, "
                f"Stand: {formula.get('stand_points', 0)}/35, "
                f"Social: {formula.get('social_points', 0)}/25, "
                f"Audio: {formula.get('audio_points', 0)}/5"
            ),
            f"Camera Uptime ({len(data['camera_uptime'])}):",
        ]
        for cam in data["camera_uptime"]:
            lines.append(f"  - {cam['source_name']} ({cam['role']}): {cam['uptime_pct']:.1f}% [{cam['state']}]")
        lines.append(f"Logo Screentime: {logo_info.get('total_sec', 0)}s across {len(logo_info.get('cameras') or [])} source(s)")
        lines.append(
            f"Stand Visitors: {stand_info.get('counted_visitors', 0)} counted, "
            f"{stand_info.get('uncounted_passersby', 0)} passersby, "
            f"{stand_info.get('conversion_pct', 0)}% conv, "
            f"{stand_info.get('avg_dwell_sec', 0)}s avg dwell"
        )
        for hv in data["hourly_visitors"][:6]:
            lines.append(f"  - {hv['hour_utc']}: {hv['visitors']} visitors, {hv['avg_dwell_sec']}s avg dwell")
        lines.append(
            "Social Mentions: " + ", ".join(
                f"{p['platform']}={p['total_mentions']}" for p in (social_info.get("platforms") or [])
            )
        )
        lines.append(f"Proof Snapshots ({len(data['proof_snapshots'])} GDPR-blurred):")
        for snap in data["proof_snapshots"]:
            lines.append(f"  - {snap['source_name']} ({snap['kind']}): {int(round(snap['confidence'] * 100))}% {snap['evidence_url']}")
        lines.append(f"Obligations ({len(brand.get('obligations') or [])}):")
        for ob in brand.get("obligations") or []:
            lines.append(f"  - {ob['label']}: {ob['current_value']}/{ob['target_value']} {ob['unit']}")
        return filename, _minimal_pdf_bytes(lines)

    W, H = 1240, 1754
    M = 56
    CW = W - 2 * M

    BG = (255, 255, 255)
    NAVY = (15, 23, 42)
    ACCENT = (30, 64, 175)
    EMERALD = (5, 150, 105)
    AMBER = (217, 119, 6)
    ROSE = (225, 29, 72)
    MUTED = (71, 85, 105)
    BORDER = (203, 213, 225)
    CARD_BG = (248, 250, 252)
    BAR_BG = (226, 232, 240)

    f_tag = _load_pdf_font(ImageFont, 18, bold=True)
    f_title = _load_pdf_font(ImageFont, 34, bold=True)
    f_sub = _load_pdf_font(ImageFont, 18, bold=False)
    f_h2 = _load_pdf_font(ImageFont, 22, bold=True)
    f_kpi = _load_pdf_font(ImageFont, 32, bold=True)
    f_body = _load_pdf_font(ImageFont, 17, bold=False)
    f_bold = _load_pdf_font(ImageFont, 17, bold=True)
    f_small = _load_pdf_font(ImageFont, 15, bold=False)

    pages: list[Any] = []

    def _new_page() -> tuple[Any, Any, int]:
        im = Image.new("RGB", (W, H), BG)
        dr = ImageDraw.Draw(im)
        pages.append(im)
        return im, dr, M

    def _ensure_space(dr_ref: list[Any], y: int, needed: int) -> int:
        if y + needed <= H - M:
            return y
        _im, new_dr, new_y = _new_page()
        dr_ref[0] = new_dr
        new_dr.text((M, new_y), f"SPONSURF // {brand['name']} (cont.)", font=f_small, fill=MUTED)
        return new_y + 34

    def _section_header(dr_ref: list[Any], y: int, title: str) -> int:
        y = _ensure_space(dr_ref, y, 56)
        dr = dr_ref[0]
        dr.text((M, y), title, font=f_h2, fill=NAVY)
        dr.line([(M, y + 30), (W - M, y + 30)], fill=ACCENT, width=2)
        return y + 42

    _im0, dr0, y = _new_page()
    dr_ref = [dr0]

    # Top executive banner (Client & Event Header)
    dr0.rounded_rectangle([M, y, W - M, y + 136], radius=12, fill=NAVY)
    dr0.text((M + 26, y + 16), "SPONSURF // CLIENT & EVENT EXECUTIVE REPORT", font=f_tag, fill=(147, 197, 253))
    dr0.text(
        (M + 26, y + 44),
        _truncate(f"{data['client_name']} — {data['event_name']}", 46),
        font=f_title,
        fill=(255, 255, 255),
    )
    meta_line = (
        f"Brand: {brand['name']} ({brand['tier'].upper()})   |   "
        f"Health: {brand['health'].replace('_', ' ').upper()}   |   "
        f"Event Period: {event_period}   |   "
        f"Generated: {data['generated_at'][:19].replace('T', ' ')} UTC"
    )
    dr0.text((M + 26, y + 98), _truncate(meta_line, 118), font=f_small, fill=(203, 213, 225))
    y += 156

    # 4 KPI Summary Cards
    card_gap = 16
    card_w = (CW - 3 * card_gap) // 4
    health_color = {
        "completed": EMERALD,
        "on_track": ACCENT,
        "at_risk": AMBER,
        "behind": ROSE,
    }.get(brand["health"], NAVY)
    cards = [
        ("EXPOSURE SCORE", f"{brand['exposure_score']:.1f}", "out of 100.0", ACCENT),
        ("CONTRACT COMPLETION", f"{brand['contract_completion_pct']:.1f}%", f"{len(brand.get('obligations') or [])} obligation(s)", health_color),
        ("LOGO SCREENTIME", f"{brand['logo_screentime_sec']:.1f}s", f"{len(logo_info.get('cameras') or [])} active camera(s)", NAVY),
        ("STAND / SOCIAL / AUDIO", f"{stand_info.get('counted_visitors', 0)} / {social_info.get('total_mentions', 0)} / {brand['audio_shoutouts']}", "visitors / mentions / audio", NAVY),
    ]
    for idx, (lbl, val, sub, col) in enumerate(cards):
        cx = M + idx * (card_w + card_gap)
        dr0.rounded_rectangle([cx, y, cx + card_w, y + 106], radius=10, fill=CARD_BG, outline=BORDER, width=1)
        dr0.text((cx + 16, y + 14), lbl, font=f_small, fill=MUTED)
        dr0.text((cx + 16, y + 40), val, font=f_kpi, fill=col)
        dr0.text((cx + 16, y + 80), sub, font=f_small, fill=MUTED)
    y += 128

    # Exposure Score Formula Breakdown
    y = _section_header(dr_ref, y, "Exposure Score Formula Breakdown")
    dr = dr_ref[0]
    dr.text((M, y), _truncate(formula.get("formula_text", ""), 105), font=f_body, fill=MUTED)
    y += 28
    formula_rows = [
        ("Logo Screentime & Cameras", float(formula.get("logo_points", 0.0)), 35.0),
        ("Stand Dwell & Visitor Pool", float(formula.get("stand_points", 0.0)), 35.0),
        ("Social Platforms & Mentions", float(formula.get("social_points", 0.0)), 25.0),
        ("Audio Shoutouts", float(formula.get("audio_points", 0.0)), 5.0),
    ]
    for label, pts, max_pts in formula_rows:
        y = _ensure_space(dr_ref, y, 30)
        dr = dr_ref[0]
        dr.text((M, y), label, font=f_body, fill=NAVY)
        bar_x, bar_w = M + 310, 560
        dr.rounded_rectangle([bar_x, y + 4, bar_x + bar_w, y + 18], radius=6, fill=BAR_BG)
        fill_w = int(bar_w * max(0.0, min(1.0, pts / max_pts))) if max_pts > 0 else 0
        if fill_w > 0:
            dr.rounded_rectangle([bar_x, y + 4, bar_x + fill_w, y + 18], radius=6, fill=ACCENT)
        dr.text((bar_x + bar_w + 20, y), f"{pts:.2f} / {max_pts:.1f} pts", font=f_bold, fill=NAVY)
        y += 28
    dr.text(
        (M, y + 4),
        f"KPI Score: {formula.get('kpi_score', 0.0):.1f}   |   Obligations: {formula.get('completion_pct', 0.0):.1f}%   |   Final Exposure Score: {formula.get('total_score', 0.0):.1f}",
        font=f_bold,
        fill=ACCENT,
    )
    y += 38

    # Camera Uptime & Health
    y = _section_header(dr_ref, y, "Per-Camera Uptime & Health")
    uptime_cams = data["camera_uptime"]
    if not uptime_cams:
        dr_ref[0].text((M, y), "No cameras linked to this brand yet.", font=f_body, fill=MUTED)
        y += 28
    else:
        for cam in uptime_cams[:10]:
            y = _ensure_space(dr_ref, y, 28)
            dr = dr_ref[0]
            state_col = EMERALD if cam["state"] == "live" else (ROSE if cam["state"] == "error" else AMBER)
            dr.text((M, y), _truncate(f"{cam['source_name']} ({cam['source_id']})", 48), font=f_body, fill=NAVY)
            dr.text((M + 540, y), f"Role: {cam['role']}", font=f_small, fill=MUTED)
            dr.text((M + 690, y), f"State: {cam['state'].upper()}", font=f_bold, fill=state_col)
            dr.text((M + 870, y), f"Uptime: {cam['uptime_pct']:.1f}%", font=f_bold, fill=state_col)
            y += 26
    y += 12

    # Logo Screentime by Camera %
    y = _section_header(dr_ref, y, "Logo Screentime by Camera")
    cams = logo_info.get("cameras") or []
    if not cams:
        dr_ref[0].text((M, y), "No camera logo screentime detections recorded yet.", font=f_body, fill=MUTED)
        y += 28
    else:
        for cam in cams[:8]:
            y = _ensure_space(dr_ref, y, 26)
            dr = dr_ref[0]
            dr.text((M, y), _truncate(f"{cam['source_name']} ({cam['source_id']})", 56), font=f_body, fill=NAVY)
            dr.text((M + 680, y), f"{cam['screentime_sec']:.1f} sec", font=f_bold, fill=NAVY)
            dr.text((M + 860, y), f"{cam['share_pct']:.1f}%", font=f_body, fill=ACCENT)
            y += 26
    y += 12

    # Hourly Visitor & Dwell Summary
    y = _section_header(dr_ref, y, "Hourly Visitor & Dwell Summary")
    hourly_rows = data["hourly_visitors"]
    if not hourly_rows:
        dr_ref[0].text((M, y), "No hourly stand visitor detections recorded yet.", font=f_body, fill=MUTED)
        y += 28
    else:
        y = _ensure_space(dr_ref, y, 30)
        dr = dr_ref[0]
        dr.text((M, y), "Hour (UTC)", font=f_bold, fill=MUTED)
        dr.text((M + 260, y), "Visitors", font=f_bold, fill=MUTED)
        dr.text((M + 440, y), "Avg Dwell", font=f_bold, fill=MUTED)
        dr.text((M + 630, y), "Passersby", font=f_bold, fill=MUTED)
        dr.text((M + 820, y), "Detections", font=f_bold, fill=MUTED)
        y += 24
        for hv in hourly_rows[:12]:
            y = _ensure_space(dr_ref, y, 26)
            dr = dr_ref[0]
            dr.text((M, y), hv["hour_utc"], font=f_body, fill=NAVY)
            dr.text((M + 260, y), str(hv["visitors"]), font=f_bold, fill=ACCENT)
            dr.text((M + 440, y), f"{hv['avg_dwell_sec']:.1f}s", font=f_body, fill=NAVY)
            dr.text((M + 630, y), str(hv["passersby"]), font=f_body, fill=MUTED)
            dr.text((M + 820, y), str(hv["events_count"]), font=f_body, fill=MUTED)
            y += 24
    y += 12

    # Stand Visitors Statistical Pool & Social Mentions by Platform
    y = _section_header(dr_ref, y, "Stand Visitors Pool & Social Mentions by Platform")
    y = _ensure_space(dr_ref, y, 100)
    dr = dr_ref[0]
    half_w = (CW - 20) // 2
    dr.rounded_rectangle([M, y, M + half_w, y + 92], radius=8, fill=CARD_BG, outline=BORDER, width=1)
    dr.text((M + 16, y + 12), "STAND VISITORS STATISTICAL POOL", font=f_small, fill=MUTED)
    dr.text(
        (M + 16, y + 36),
        f"Counted: {stand_info.get('counted_visitors', 0)}   |   Passersby: {stand_info.get('uncounted_passersby', 0)}   |   Entered: {stand_info.get('total_entered', 0)}",
        font=f_bold,
        fill=NAVY,
    )
    dr.text(
        (M + 16, y + 62),
        f"Conversion: {stand_info.get('conversion_pct', 0.0):.1f}%   |   Avg Dwell: {stand_info.get('avg_dwell_sec', 0.0):.1f}s",
        font=f_body,
        fill=ACCENT,
    )

    sx = M + half_w + 20
    dr.rounded_rectangle([sx, y, sx + half_w, y + 92], radius=8, fill=CARD_BG, outline=BORDER, width=1)
    dr.text((sx + 16, y + 12), "SOCIAL MENTIONS BY PLATFORM", font=f_small, fill=MUTED)
    plat_line = "   |   ".join(
        f"{p['platform']}: {p['total_mentions']}" for p in (social_info.get("platforms") or [])
    )
    dr.text((sx + 16, y + 36), plat_line or "None", font=f_bold, fill=NAVY)
    dr.text((sx + 16, y + 62), f"Total Cross-Platform Mentions: {social_info.get('total_mentions', 0)}", font=f_body, fill=ACCENT)
    y += 114

    # Contract Obligations
    y = _section_header(dr_ref, y, "Contract Obligations")
    obs = brand.get("obligations") or []
    if not obs:
        dr_ref[0].text((M, y), "No contract obligations configured for this brand.", font=f_body, fill=MUTED)
        y += 28
    else:
        for ob in obs:
            y = _ensure_space(dr_ref, y, 28)
            dr = dr_ref[0]
            pct = round(_ratio(ob["current_value"], ob["target_value"]) * 100.0, 1)
            dr.text((M, y), _truncate(ob["label"], 46), font=f_bold, fill=NAVY)
            dr.text((M + 520, y), f"{_fmt_num(ob['current_value'])} / {_fmt_num(ob['target_value'])} {ob['unit']}", font=f_body, fill=MUTED)
            dr.text((M + 860, y), f"{pct:.1f}%", font=f_bold, fill=EMERALD if pct >= 100.0 else ACCENT)
            y += 26
    y += 12

    # Top GDPR-Blurred Proof Snapshots
    snaps = data["proof_snapshots"]
    y = _section_header(dr_ref, y, f"Top GDPR-Blurred Proof Snapshots ({len(snaps)})")
    if not snaps:
        dr_ref[0].text((M, y), "No proof snapshots with evidence images recorded yet.", font=f_body, fill=MUTED)
        y += 28
    else:
        col_gap = 20
        card_w = (CW - col_gap) // 2
        card_h = 310
        img_box_w = card_w - 24
        img_box_h = 200
        for idx in range(0, len(snaps), 2):
            y = _ensure_space(dr_ref, y, card_h + 16)
            dr = dr_ref[0]
            page_im = pages[-1]
            for col_i in range(2):
                if idx + col_i >= len(snaps):
                    break
                snap = snaps[idx + col_i]
                sx = M + col_i * (card_w + col_gap)
                dr.rounded_rectangle([sx, y, sx + card_w, y + card_h], radius=8, fill=CARD_BG, outline=BORDER, width=1)
                loaded_img = (
                    _load_gdpr_blurred_snapshot(snap["file_path"], (img_box_w, img_box_h))
                    if snap.get("file_path")
                    else None
                )
                if loaded_img is not None:
                    paste_x = sx + 12 + (img_box_w - loaded_img.width) // 2
                    paste_y = y + 12 + (img_box_h - loaded_img.height) // 2
                    page_im.paste(loaded_img, (paste_x, paste_y))
                else:
                    dr.rounded_rectangle(
                        [sx + 12, y + 12, sx + 12 + img_box_w, y + 12 + img_box_h],
                        radius=6,
                        fill=BAR_BG,
                    )
                    dr.text((sx + 28, y + 100), _truncate(snap["evidence_url"], 44), font=f_small, fill=MUTED)

                badge = "GDPR FACE-BLURRED" if snap["gdpr_blurred"] else "GDPR BLUR OFF"
                if loaded_img is None:
                    badge = "IMAGE UNAVAILABLE"
                dr.text(
                    (sx + 14, y + img_box_h + 22),
                    _truncate(f"{snap['source_name']} ({snap['kind']})", 40),
                    font=f_bold,
                    fill=NAVY,
                )
                dr.text(
                    (sx + 14, y + img_box_h + 48),
                    f"Confidence: {int(round(snap['confidence'] * 100))}%   |   Value: {snap['value']}   |   {badge}",
                    font=f_small,
                    fill=EMERALD if snap["gdpr_blurred"] else AMBER,
                )
                dr.text(
                    (sx + 14, y + img_box_h + 72),
                    f"Captured: {snap['created_at'][:19].replace('T', ' ')} UTC",
                    font=f_small,
                    fill=MUTED,
                )
            y += card_h + 16
    y += 12

    # Livestream Timestamps
    y = _section_header(dr_ref, y, f"Livestream Timestamps ({len(data['livestream_timestamps'])})")
    if not data["livestream_timestamps"]:
        dr_ref[0].text((M, y), "No livestream timestamps recorded.", font=f_body, fill=MUTED)
        y += 28
    else:
        for ts in data["livestream_timestamps"][:10]:
            y = _ensure_space(dr_ref, y, 26)
            dr = dr_ref[0]
            dr.text((M, y), f"[{ts['timestamp_label']}]  {_truncate(ts['livestream_title'], 62)}", font=f_body, fill=NAVY)
            dr.text((M + 860, y), f"{ts['method']} ({int(round(ts['confidence'] * 100))}%)", font=f_small, fill=MUTED)
            y += 24
    y += 12

    # Social Captures
    y = _section_header(dr_ref, y, f"Social Captures ({len(data['social_captures'])})")
    if not data["social_captures"]:
        dr_ref[0].text((M, y), "No social captures recorded.", font=f_body, fill=MUTED)
        y += 28
    else:
        for cap in data["social_captures"][:10]:
            y = _ensure_space(dr_ref, y, 26)
            dr = dr_ref[0]
            tag = f" ({cap['hashtag_or_location']})" if cap["hashtag_or_location"] else ""
            dr.text(
                (M, y),
                _truncate(f"[{cap['platform']}] {cap['author_handle']}{tag}: {cap['caption']}", 84),
                font=f_body,
                fill=NAVY,
            )
            dr.text((M + 940, y), f"{int(round(cap['confidence'] * 100))}%", font=f_small, fill=MUTED)
            y += 24

    pdf_buf = io.BytesIO()
    pages[0].save(
        pdf_buf,
        format="PDF",
        resolution=150.0,
        save_all=len(pages) > 1,
        append_images=pages[1:],
    )
    return filename, pdf_buf.getvalue()
