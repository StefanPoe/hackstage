"""Sponsor Status engine: brand CRUD, live rollups, feedback log and AI-style alert rules.

Everything here is backed by the shared SQLite database (see ``database.py``).
The engine starts completely empty - no brand is ever seeded.

Other modules (e.g. Computer Vision) should report detections through
:func:`record_detection_event`, which keeps obligations, exposure/health, the
feedback log and alerts in sync and pushes ``status.*`` events to ``/ws/events``.
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from database import get_connection, init_db
from ws_manager import broadcaster

DETECTION_KINDS = ("logo_screentime", "audio_shoutout", "stand_people", "social_mention")

# metric_kind -> (default label, default unit, exposure weight, saturation benchmark)
KIND_META: dict[str, tuple[str, str, float, float]] = {
    "logo_screentime": ("Logo Screentime", "sec", 0.40, 600.0),
    "audio_shoutout": ("Audio Shoutouts", "shoutouts", 0.20, 10.0),
    "stand_people": ("Stand Visitors", "people", 0.20, 50.0),
    "social_mention": ("Social Mentions", "mentions", 0.20, 20.0),
}

# Minutes over which contract obligations are expected to be delivered (event length).
EVENT_WINDOW_MIN = float(os.environ.get("SPONSURF_EVENT_WINDOW_MIN", "240") or 240)
WARNING_GAP = 0.15
CRITICAL_GAP = 0.35
NO_SIGNAL_AFTER_MIN = 10.0
AUTO_ALERT_COOLDOWN_SEC = 300.0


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

def _expected_progress(created_at: Optional[str]) -> float:
    age_min = (datetime.now(timezone.utc) - _parse_ts(created_at)).total_seconds() / 60.0
    return max(0.0, min(1.0, age_min / EVENT_WINDOW_MIN))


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


def _compute_health(completion_pct: float, has_obligations: bool, created_at: Optional[str]) -> str:
    if not has_obligations:
        return "on_track"
    if completion_pct >= 100.0:
        return "completed"
    gap = _expected_progress(created_at) - completion_pct / 100.0
    if gap > CRITICAL_GAP:
        return "behind"
    if gap > WARNING_GAP:
        return "at_risk"
    return "on_track"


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

    # Exposure: weighted progress per kind. Uses the contract target when one
    # exists, otherwise a saturating benchmark so un-contracted exposure still counts.
    exposure = 0.0
    for kind, (_label, _unit, weight, bench) in KIND_META.items():
        targets = [o for o in obligations if o["metric_kind"] == kind]
        if targets:
            ratio = sum(_ratio(o["current_value"], o["target_value"]) for o in targets) / len(targets)
        else:
            ratio = _ratio(sums[kind], bench)
        exposure += weight * ratio
    exposure_score = round(max(0.0, min(100.0, exposure * 100.0)), 1)

    if obligations:
        completion = sum(_ratio(o["current_value"], o["target_value"]) for o in obligations) / len(obligations) * 100.0
    else:
        completion = 0.0
    completion = round(max(0.0, min(100.0, completion)), 1)

    return {
        "id": brand_id,
        "name": row["name"],
        "tier": row["tier"],
        "logo_url": row["logo_url"],
        "keywords": _json_loads(row["keywords_json"], []),
        "exposure_score": exposure_score,
        "logo_screentime_sec": round(sums["logo_screentime"], 1),
        "audio_shoutouts": int(round(sums["audio_shoutout"])),
        "stand_people_count": int(round(sums["stand_people"])),
        "social_mentions": int(round(sums["social_mention"])),
        "contract_completion_pct": completion,
        "health": _compute_health(completion, bool(obligations), row["created_at"]),
        "obligations": obligations,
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

def list_brands() -> list[dict[str, Any]]:
    init_db()
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM brands ORDER BY rowid").fetchall()
        return [_build_brand(conn, r) for r in rows]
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


def create_brand(
    name: str,
    tier: str = "partner",
    keywords: Optional[list[str]] = None,
    obligations: Optional[list[Any]] = None,
) -> dict[str, Any]:
    init_db()
    name = name.strip()
    if not name:
        raise StatusError("Brand name is required")
    conn = get_connection()
    try:
        if _name_taken(conn, name):
            raise ConflictError(f"A brand named '{name}' already exists")
        brand_id = _new_id("brd")
        conn.execute(
            "INSERT INTO brands (id, name, tier, keywords_json, exposure_score, health, created_at) "
            "VALUES (?, ?, ?, ?, 0, 'on_track', ?)",
            (brand_id, name, (tier or "partner").strip() or "partner",
             json.dumps(_clean_keywords(keywords or [name])), _now_iso()),
        )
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
        expected = _expected_progress(row["created_at"])
        age_min = _age_minutes(row["created_at"])
        remaining_min = max(EVENT_WINDOW_MIN - age_min, 0.0)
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
        return created
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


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

    init_db()
    conn = get_connection()
    try:
        brow = conn.execute("SELECT * FROM brands WHERE id = ?", (brand_id,)).fetchone()
        if brow is None:
            raise NotFoundError("Brand not found")
        if conn.execute("SELECT 1 FROM media_sources WHERE id = ?", (source_id,)).fetchone() is None:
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
