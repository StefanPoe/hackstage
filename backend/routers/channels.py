from __future__ import annotations

import inspect
import json
import os
import re
import sqlite3
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, Body, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel

from database import get_connection, init_db
from schemas import (
    AlertNotification,
    BrandCctvAssignment,
    BrandMiniDash,
    BrandProgress,
    ChannelPlatform,
    DetectionEvent,
    EventChannel,
    EventChannelCreate,
    EventChannelDateUpdate,
    LivestreamTimestamp,
    MediaSource,
    SocialCapture,
)
from services import status_engine, stream_worker, tenancy
from ws_manager import broadcaster

router = APIRouter(tags=["channels"])

DEFAULT_CONTENT_TYPES: dict[ChannelPlatform, list[str]] = {
    "instagram": ["post", "story", "reel"],
    "youtube": ["livestream", "video"],
    "tiktok": ["tiktok"],
    "hashtag": ["hashtag"],
    "location": ["location"],
}


class ChannelScanRequest(BaseModel):
    sample_text: Optional[str] = None


class ScraperConfigUpdate(BaseModel):
    apify_token: Optional[str] = None
    apify_proxy_url: Optional[str] = None
    clear_token: bool = False
    clear_proxy: bool = False


_BACKEND_DOTENV_PATH = Path(__file__).resolve().parent.parent / ".env"
DEFAULT_APIFY_PROXY_URL = "https://sponsurf-apify-proxy.stefanpoenaru111.workers.dev"


def _read_backend_dotenv() -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        if not _BACKEND_DOTENV_PATH.is_file():
            return values
        for raw_line in _BACKEND_DOTENV_PATH.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                values[key] = val
    except OSError:
        return values
    return values


def _load_apify_settings(conn: sqlite3.Connection) -> dict[str, Optional[str]]:
    saved_token: Optional[str] = None
    saved_proxy: Optional[str] = None
    try:
        rows = conn.execute(
            "SELECT key, value FROM app_settings WHERE key IN ('apify_token', 'apify_proxy_url')"
        ).fetchall()
        for row in rows:
            val = str(row["value"] or "").strip() or None
            if row["key"] == "apify_token":
                saved_token = val
            elif row["key"] == "apify_proxy_url":
                saved_proxy = val
    except sqlite3.Error:
        pass

    # Host credentials belong to the default tenant. Others use their own settings.
    if tenancy.tenant.get() != "default":
        return {"apify_token": saved_token, "apify_proxy_url": saved_proxy,
                "saved_token": saved_token, "saved_proxy": saved_proxy,
                "env_token": None, "env_proxy": None}
    dotenv_vals = _read_backend_dotenv()
    env_token = (os.environ.get("APIFY_API_TOKEN") or dotenv_vals.get("APIFY_API_TOKEN") or "").strip() or None
    env_proxy = (
        os.environ.get("SPONSURF_APIFY_PROXY_URL") or dotenv_vals.get("SPONSURF_APIFY_PROXY_URL") or ""
    ).strip() or None

    resolved_token = saved_token or env_token
    if saved_proxy == "__disabled__":
        resolved_proxy: Optional[str] = "__disabled__"
    else:
        env_proxy_disabled = (
            "SPONSURF_APIFY_PROXY_URL" in os.environ
            and not os.environ["SPONSURF_APIFY_PROXY_URL"].strip()
        )
        resolved_proxy = saved_proxy or env_proxy
        if not resolved_proxy and not resolved_token and not env_proxy_disabled:
            resolved_proxy = DEFAULT_APIFY_PROXY_URL

    return {
        "apify_token": resolved_token,
        "apify_proxy_url": resolved_proxy,
        "saved_token": saved_token,
        "saved_proxy": saved_proxy,
        "env_token": env_token,
        "env_proxy": env_proxy,
    }


def _mask_token(token: Optional[str]) -> Optional[str]:
    if not token:
        return None
    clean = token.strip()
    if not clean:
        return None
    if len(clean) <= 10:
        if len(clean) <= 4:
            return "****"
        return f"{clean[:2]}...{clean[-2:]}"
    return f"{clean[:6]}...{clean[-4:]}"


def _build_scraper_config(conn: sqlite3.Connection) -> dict[str, Any]:
    settings = _load_apify_settings(conn)
    token = settings["apify_token"]
    raw_proxy = settings["apify_proxy_url"]
    proxy_url = None if raw_proxy == "__disabled__" else raw_proxy
    saved_token = settings["saved_token"]
    env_token = settings["env_token"]

    if proxy_url and not saved_token:
        apify_source = "proxy"
    elif saved_token:
        apify_source = "saved"
    elif env_token:
        apify_source = "env"
    elif proxy_url:
        apify_source = "proxy"
    else:
        apify_source = "none"

    return {
        "apify_configured": bool(token or proxy_url),
        "apify_source": apify_source,
        "proxy_url": proxy_url,
        "token_preview": _mask_token(token),
    }


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _iso(value: Optional[str]) -> str:
    if not value:
        return _now_iso()
    try:
        dt = datetime.fromisoformat(value.replace(" ", "T"))
    except ValueError:
        return _now_iso()
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _json_loads(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


def _format_timestamp_label(sec: int) -> str:
    sec = max(0, int(sec))
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _youtube_deep_link(url: str, sec: int) -> str:
    clean = (url or "").strip()
    if not clean:
        return ""
    lower = clean.lower()
    if "youtube.com" in lower or "youtu.be" in lower:
        base = re.sub(r"([?&])t=\d+s?(&?)", lambda m: m.group(1) if m.group(2) else "", clean).rstrip("?&")
        sep = "&" if "?" in base else "?"
        return f"{base}{sep}t={max(0, int(sec))}s"
    return clean


def _validate_date_window(
    date_from: Optional[str],
    date_to: Optional[str],
) -> tuple[Optional[str], Optional[str]]:
    clean_from = (date_from or "").strip() or None
    clean_to = (date_to or "").strip() or None
    parsed_from: Optional[date] = None
    parsed_to: Optional[date] = None
    if clean_from is not None:
        try:
            parsed_from = date.fromisoformat(clean_from[:10])
            clean_from = parsed_from.isoformat()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="date_from must be YYYY-MM-DD") from exc
    if clean_to is not None:
        try:
            parsed_to = date.fromisoformat(clean_to[:10])
            clean_to = parsed_to.isoformat()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="date_to must be YYYY-MM-DD") from exc
    if parsed_from is not None and parsed_to is not None and parsed_from > parsed_to:
        raise HTTPException(status_code=400, detail="date_from must be on or before date_to")
    return clean_from, clean_to


def _row_to_channel(row: sqlite3.Row) -> EventChannel:
    keys = row.keys()
    return EventChannel(
        id=row["id"],
        platform=row["platform"],
        identifier=row["identifier"],
        display_name=row["display_name"],
        content_types=_json_loads(row["content_types_json"], []),
        date_from=row["date_from"] if "date_from" in keys else None,
        date_to=row["date_to"] if "date_to" in keys else None,
        status=row["status"],
        last_scanned_at=_iso(row["last_scanned_at"]) if row["last_scanned_at"] else None,
        items_found=int(row["items_found"] or 0),
        created_at=_iso(row["created_at"]),
    )


def _row_to_livestream_ts(row: sqlite3.Row) -> LivestreamTimestamp:
    sec = int(row["timestamp_sec"] or 0)
    url = row["livestream_url"] or ""
    return LivestreamTimestamp(
        id=row["id"],
        brand_id=row["brand_id"],
        brand_name=row["brand_name"],
        channel_id=row["channel_id"],
        source_id=row["source_id"],
        livestream_title=row["livestream_title"],
        livestream_url=url,
        deep_link_url=_youtube_deep_link(url, sec),
        timestamp_sec=sec,
        timestamp_label=row["timestamp_label"] or _format_timestamp_label(sec),
        method=row["method"] or "ocr",
        confidence=float(row["confidence"] or 0.0),
        created_at=_iso(row["created_at"]),
    )


def _row_to_social_capture(row: sqlite3.Row) -> SocialCapture:
    return SocialCapture(
        id=row["id"],
        brand_id=row["brand_id"],
        brand_name=row["brand_name"],
        channel_id=row["channel_id"],
        platform=row["platform"],
        content_type=row["content_type"] or "post",
        author_handle=row["author_handle"],
        post_url=row["post_url"],
        caption=row["caption"] or "",
        hashtag_or_location=row["hashtag_or_location"],
        screenshot_url=row["screenshot_url"],
        confidence=float(row["confidence"] or 0.0),
        captured_at=_iso(row["captured_at"]),
    )


def _load_brands(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT id, name, tier, logo_url, keywords_json FROM brands ORDER BY rowid").fetchall()
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "tier": r["tier"],
            "logo_url": r["logo_url"],
            "keywords": _json_loads(r["keywords_json"], []),
        }
        for r in rows
    ]


def _fallback_scan_channel(
    channel: dict[str, Any],
    brands: list[dict[str, Any]],
    sample_text: Optional[str] = None,
) -> dict[str, Any]:
    """Self-contained fallback scanner used when cv_engine.channel_scraper is unavailable."""
    text = (sample_text or "").strip()
    if not text or not brands:
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "items_scanned": 0,
            "skipped_outside_window": 0,
            "scraper_message": "Fallback scanner skipped: no text or brands.",
        }

    lower = text.lower()
    platform = channel["platform"]
    identifier = channel["identifier"]
    content_types = channel.get("content_types") or DEFAULT_CONTENT_TYPES.get(platform, ["post"])
    livestream_hits: list[dict[str, Any]] = []
    social_hits: list[dict[str, Any]] = []

    for idx, brand in enumerate(brands):
        terms = [brand["name"], *(brand.get("keywords") or [])]
        matched = next((t for t in terms if t and t.lower() in lower), None)
        if not matched:
            continue

        if platform == "youtube":
            sec = 45 + idx * 35
            url = identifier if identifier.startswith("http") else f"https://www.youtube.com/{identifier.lstrip('/')}"
            livestream_hits.append(
                {
                    "brand_id": brand["id"],
                    "livestream_title": channel.get("display_name") or identifier,
                    "livestream_url": url,
                    "timestamp_sec": sec,
                    "timestamp_label": _format_timestamp_label(sec),
                    "method": "ocr",
                    "confidence": 0.86,
                }
            )
        else:
            author = identifier if identifier.startswith("@") else f"@{identifier.lstrip('#@').replace(' ', '_').lower()}"
            tag_or_loc = identifier if platform in ("hashtag", "location") else None
            social_hits.append(
                {
                    "brand_id": brand["id"],
                    "platform": platform,
                    "content_type": content_types[0] if content_types else "post",
                    "author_handle": author,
                    "post_url": identifier if identifier.startswith("http") else None,
                    "caption": text[:280],
                    "hashtag_or_location": tag_or_loc,
                    "screenshot_url": None,
                    "confidence": 0.84,
                }
            )

    return {
        "livestream_timestamps": livestream_hits,
        "social_captures": social_hits,
        "items_scanned": 1,
        "skipped_outside_window": 0,
        "scraper_message": "Scanned via fallback matcher.",
    }


def _normalize_scraper_result(result: Any) -> dict[str, Any]:
    if not isinstance(result, dict):
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "items_scanned": 0,
            "skipped_outside_window": 0,
            "scraper_message": "",
        }
    return {
        "livestream_timestamps": list(result.get("livestream_timestamps") or []),
        "social_captures": list(result.get("social_captures") or []),
        "items_scanned": int(result.get("items_scanned") or 0),
        "skipped_outside_window": int(result.get("skipped_outside_window") or 0),
        "scraper_message": str(result.get("message") or result.get("scraper_message") or ""),
    }


def _scan_local_demo_livestream(
    channel_dict: dict[str, Any],
    brands: list[dict[str, Any]],
) -> dict[str, Any]:
    """Sample frames from a bundled demo livestream MP4 and return brand timestamps."""
    from pathlib import Path
    from database import DEMO_CCTV_DIR

    identifier = str(channel_dict.get("identifier") or "")
    channel_id = str(channel_dict.get("id") or "ch_main_stage_yt_live")
    title = str(channel_dict.get("display_name") or "Main Stage — Official YouTube Livestream")
    video_path = DEMO_CCTV_DIR / Path(identifier).name
    if not video_path.is_file():
        return _normalize_scraper_result({"message": f"Demo livestream not found: {video_path.name}"})

    try:
        import cv2
        from cv_engine import detector  # type: ignore[import-not-found]
    except Exception as exc:
        return _normalize_scraper_result({"message": f"CV detector unavailable: {exc}"})

    cap = cv2.VideoCapture(str(video_path))

    hits: list[dict[str, Any]] = []
    frames_checked = 0
    last_hit_sec: dict[str, int] = {}
    try:
        if not cap.isOpened():
            return _normalize_scraper_result({"message": f"Could not open video: {video_path.name}"})
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
        if fps <= 0:
            fps = 25.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        step = max(1, int(round(fps * 1.0)))
        frame_indices = range(0, max(1, total_frames), step)[:35]

        for idx in frame_indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            frames_checked += 1
            sec = int(round(idx / fps))
            res = detector.analyze_frame(frame, brands, source_id=channel_id, save_evidence=False)
            for det in res.get("detections") or []:
                bid = str(det.get("brand_id") or "")
                if not bid:
                    continue
                if bid in last_hit_sec and abs(sec - last_hit_sec[bid]) < 3:
                    continue
                last_hit_sec[bid] = sec
                hits.append(
                    {
                        "brand_id": bid,
                        "livestream_title": title,
                        "livestream_url": f"{identifier}#t={sec}",
                        "timestamp_sec": sec,
                        "timestamp_label": f"{sec // 60:02d}:{sec % 60:02d}",
                        "method": "visual_logo",
                        "confidence": float(det.get("confidence") or 0.85),
                    }
                )
    finally:
        cap.release()

    return _normalize_scraper_result(
        {
            "social_captures": [],
            "livestream_timestamps": hits,
            "items_scanned": frames_checked,
            "scraper_message": f"Scanned {frames_checked} frames from {video_path.name}; found {len(hits)} brand timestamps.",
        }
    )


async def _run_scraper(
    channel_dict: dict[str, Any],
    brands: list[dict[str, Any]],
    sample_text: Optional[str],
) -> tuple[dict[str, Any], bool]:
    platform = str(channel_dict.get("platform") or "").lower()
    identifier = str(channel_dict.get("identifier") or "")
    if platform == "youtube" and identifier.startswith("/media/demo_cctv/"):
        return _scan_local_demo_livestream(channel_dict, brands), False

    try:
        from cv_engine import channel_scraper  # type: ignore[import-not-found]

        scan_fn = getattr(channel_scraper, "scan_channel")
    except (ImportError, AttributeError):
        return _fallback_scan_channel(channel_dict, brands, sample_text=sample_text), True

    result = scan_fn(channel_dict, brands, sample_text=sample_text)
    if inspect.isawaitable(result):
        result = await result
    return _normalize_scraper_result(result), False


async def _run_analyze_single_post(
    channel_dict: dict[str, Any],
    brands: list[dict[str, Any]],
    post_url: str,
    caption: str,
    post_date: str,
    image_bytes: Optional[bytes],
) -> tuple[dict[str, Any], bool]:
    try:
        from cv_engine import channel_scraper  # type: ignore[import-not-found]

        analyze_fn = getattr(channel_scraper, "analyze_single_post")
    except (ImportError, AttributeError):
        fallback_channel = dict(channel_dict)
        if post_url.strip():
            fallback_channel["identifier"] = post_url.strip()
        return _fallback_scan_channel(fallback_channel, brands, sample_text=caption or post_url), True

    result = analyze_fn(
        channel_dict,
        brands,
        post_url=post_url,
        caption=caption,
        post_date=post_date,
        image_bytes=image_bytes,
    )
    if inspect.isawaitable(result):
        result = await result
    return _normalize_scraper_result(result), False


async def _persist_scan_results(
    channel: EventChannel,
    brands: list[dict[str, Any]],
    scraped: dict[str, Any],
    used_fallback: bool,
) -> dict[str, Any]:
    channel_id = channel.id
    valid_brand_ids = {b["id"] for b in brands}
    source_id = f"channel_{channel_id}"
    now = _now_iso()
    saved_ls_ids: list[str] = []
    saved_sc_ids: list[str] = []
    duplicates_skipped = 0
    detections_to_record: list[dict[str, Any]] = []

    items_scanned = int(scraped.get("items_scanned") or 0)
    skipped_outside_window = int(scraped.get("skipped_outside_window") or 0)
    scraper_message = str(scraped.get("scraper_message") or "")

    conn = get_connection()
    try:
        for item in scraped.get("livestream_timestamps") or []:
            bid = item.get("brand_id")
            if bid not in valid_brand_ids:
                continue
            sec = max(0, int(item.get("timestamp_sec") or 0))
            url = str(item.get("livestream_url") or channel.identifier)
            existing_ls = conn.execute(
                """
                SELECT 1 FROM livestream_timestamps
                WHERE channel_id = ? AND brand_id = ? AND livestream_url = ? AND timestamp_sec = ?
                LIMIT 1
                """,
                (channel_id, bid, url, sec),
            ).fetchone()
            if existing_ls is not None:
                duplicates_skipped += 1
                continue

            ls_id = item.get("id") or _new_id("lst")
            label = item.get("timestamp_label") or _format_timestamp_label(sec)
            method = str(item.get("method") or "ocr")
            conf = max(0.0, min(1.0, float(item.get("confidence") or 0.8)))
            title = str(item.get("livestream_title") or channel.display_name)
            conn.execute(
                """
                INSERT INTO livestream_timestamps
                    (id, brand_id, channel_id, source_id, livestream_title, livestream_url,
                     timestamp_sec, timestamp_label, method, confidence, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (ls_id, bid, channel_id, item.get("source_id") or source_id, title, url, sec, label, method, conf, now),
            )
            saved_ls_ids.append(ls_id)
            det_kind = "audio_shoutout" if method in ("audio", "transcript", "whisper", "youtube_captions") else "logo_screentime"
            det_val = 1.0 if det_kind == "audio_shoutout" else float(item.get("duration_sec") or 5.0)
            detections_to_record.append(
                {
                    "brand_id": bid,
                    "kind": det_kind,
                    "value": det_val,
                    "confidence": conf,
                    "evidence_url": item.get("screenshot_url"),
                    "metadata": {
                        "channel_id": channel_id,
                        "livestream_timestamp_id": ls_id,
                        "timestamp_sec": sec,
                        "timestamp_label": label,
                        "livestream_title": title,
                        "livestream_url": url,
                        "quote": str(item.get("quote") or ""),
                    },
                }
            )

        for item in scraped.get("social_captures") or []:
            bid = item.get("brand_id")
            if bid not in valid_brand_ids:
                continue
            post_url = item.get("post_url")
            caption = str(item.get("caption") or "")
            existing_sc = conn.execute(
                """
                SELECT 1 FROM social_captures
                WHERE channel_id = ? AND brand_id = ?
                  AND COALESCE(post_url, '') = ?
                  AND substr(caption, 1, 120) = ?
                LIMIT 1
                """,
                (channel_id, bid, post_url or "", caption[:120]),
            ).fetchone()
            if existing_sc is not None:
                duplicates_skipped += 1
                continue

            sc_id = item.get("id") or _new_id("soc")
            conf = max(0.0, min(1.0, float(item.get("confidence") or 0.8)))
            conn.execute(
                """
                INSERT INTO social_captures
                    (id, brand_id, channel_id, platform, content_type, author_handle, post_url,
                     caption, hashtag_or_location, screenshot_url, confidence, captured_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sc_id,
                    bid,
                    channel_id,
                    str(item.get("platform") or channel.platform),
                    str(item.get("content_type") or (channel.content_types[0] if channel.content_types else "post")),
                    str(item.get("author_handle") or channel.identifier),
                    post_url,
                    caption,
                    item.get("hashtag_or_location"),
                    item.get("screenshot_url"),
                    conf,
                    now,
                ),
            )
            saved_sc_ids.append(sc_id)
            detections_to_record.append(
                {
                    "brand_id": bid,
                    "kind": "social_mention",
                    "value": 1.0,
                    "confidence": conf,
                    "evidence_url": item.get("screenshot_url"),
                    "metadata": {"channel_id": channel_id, "social_capture_id": sc_id, "platform": channel.platform},
                }
            )

        added_total = len(saved_ls_ids) + len(saved_sc_ids)
        conn.execute(
            "UPDATE event_channels SET status = 'ready', last_scanned_at = ?, items_found = items_found + ? WHERE id = ?",
            (now, added_total, channel_id),
        )
        updated_row = conn.execute("SELECT * FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        conn.commit()
        updated_channel = _row_to_channel(updated_row)
    finally:
        conn.close()

    for det in detections_to_record:
        try:
            status_engine.record_detection_event(
                source_id=source_id,
                brand_id=det["brand_id"],
                kind=det["kind"],
                value=det["value"],
                confidence=det["confidence"],
                evidence_url=det["evidence_url"],
                metadata=det["metadata"],
            )
        except Exception:
            pass

    telemetry_bits = [f"{items_scanned} item(s) scanned"]
    if skipped_outside_window:
        telemetry_bits.append(f"{skipped_outside_window} outside date window")
    if duplicates_skipped:
        telemetry_bits.append(f"{duplicates_skipped} duplicate(s) skipped")
    summary_msg = (
        f"Scanned {updated_channel.identifier} ({updated_channel.platform}): "
        f"+{len(saved_sc_ids)} social capture(s), +{len(saved_ls_ids)} livestream timestamp(s) "
        f"({', '.join(telemetry_bits)})."
    )
    if scraper_message:
        summary_msg = f"{summary_msg} {scraper_message}"

    await broadcaster.broadcast(
        "channel.scan_complete",
        {
            "channel_id": channel_id,
            "platform": updated_channel.platform,
            "identifier": updated_channel.identifier,
            "items_added": len(saved_ls_ids) + len(saved_sc_ids),
            "livestream_timestamps_added": len(saved_ls_ids),
            "social_captures_added": len(saved_sc_ids),
            "items_scanned": items_scanned,
            "skipped_outside_window": skipped_outside_window,
            "duplicates_skipped": duplicates_skipped,
            "scraper_message": scraper_message,
            "items_found": updated_channel.items_found,
            "message": summary_msg,
        },
    )

    return {
        "channel": updated_channel.model_dump(mode="json"),
        "items_added": len(saved_ls_ids) + len(saved_sc_ids),
        "livestream_timestamps_added": len(saved_ls_ids),
        "social_captures_added": len(saved_sc_ids),
        "items_scanned": items_scanned,
        "skipped_outside_window": skipped_outside_window,
        "duplicates_skipped": duplicates_skipped,
        "scraper_message": scraper_message,
        "used_fallback": used_fallback,
        "message": summary_msg,
    }


async def _scan_single_channel(channel_id: str, sample_text: Optional[str] = None) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Channel not found")
        channel = _row_to_channel(row)
        brands = _load_brands(conn)
        apify_settings = _load_apify_settings(conn)
    finally:
        conn.close()

    channel_dict = channel.model_dump()
    if apify_settings["apify_token"]:
        channel_dict["_apify_token"] = apify_settings["apify_token"]
    if apify_settings["apify_proxy_url"]:
        channel_dict["_apify_proxy_url"] = apify_settings["apify_proxy_url"]
    scraped, used_fallback = await _run_scraper(channel_dict, brands, sample_text)
    return await _persist_scan_results(channel, brands, scraped, used_fallback)


@router.get("/api/channels/scraper-config")
async def get_scraper_config() -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        return _build_scraper_config(conn)
    finally:
        conn.close()


@router.put("/api/channels/scraper-config")
async def update_scraper_config(payload: ScraperConfigUpdate) -> dict[str, Any]:
    init_db()
    now = _now_iso()
    conn = get_connection()
    try:
        if payload.clear_token:
            conn.execute("DELETE FROM app_settings WHERE key = 'apify_token'")
        elif payload.apify_token is not None:
            clean_token = payload.apify_token.strip()
            if clean_token:
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value, updated_at)
                    VALUES ('apify_token', ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (clean_token, now),
                )

        if payload.clear_proxy:
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES ('apify_proxy_url', '__disabled__', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (now,),
            )
        elif payload.apify_proxy_url is not None:
            clean_proxy = payload.apify_proxy_url.strip()
            if clean_proxy:
                conn.execute(
                    """
                    INSERT INTO app_settings (key, value, updated_at)
                    VALUES ('apify_proxy_url', ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (clean_proxy, now),
                )

        conn.commit()
        return _build_scraper_config(conn)
    finally:
        conn.close()


@router.get("/api/channels", response_model=list[EventChannel])
async def list_channels() -> list[EventChannel]:
    init_db()
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM event_channels ORDER BY rowid DESC").fetchall()
        return [_row_to_channel(r) for r in rows]
    finally:
        conn.close()


@router.post("/api/channels", response_model=EventChannel, status_code=201)
async def create_channel(payload: EventChannelCreate) -> EventChannel:
    init_db()
    identifier = payload.identifier.strip()
    if not identifier:
        raise HTTPException(status_code=400, detail="Channel identifier is required")
    display_name = (payload.display_name or "").strip() or identifier
    content_types = [c.strip() for c in payload.content_types if c.strip()] or DEFAULT_CONTENT_TYPES[payload.platform]
    date_from, date_to = _validate_date_window(payload.date_from, payload.date_to)
    channel_id = _new_id("ch")
    created_at = _now_iso()

    has_brands = False
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO event_channels
                (id, platform, identifier, display_name, content_types_json, date_from, date_to, status, items_found, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', 0, ?)
            """,
            (channel_id, payload.platform, identifier, display_name, json.dumps(content_types), date_from, date_to, created_at),
        )
        conn.commit()
        has_brands = bool(_load_brands(conn))
    finally:
        conn.close()

    # Automatically run an initial scan if partner brands exist so data appears immediately
    if has_brands:
        try:
            await _scan_single_channel(channel_id)
        except Exception:
            pass

    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        return _row_to_channel(row)
    finally:
        conn.close()


@router.patch("/api/channels/{channel_id}/dates", response_model=EventChannel)
async def update_channel_dates(channel_id: str, payload: EventChannelDateUpdate) -> EventChannel:
    init_db()
    date_from, date_to = _validate_date_window(payload.date_from, payload.date_to)
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Channel not found")
        conn.execute(
            "UPDATE event_channels SET date_from = ?, date_to = ? WHERE id = ?",
            (date_from, date_to, channel_id),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        return _row_to_channel(row)
    finally:
        conn.close()


@router.post("/api/channels/scan-all")
async def scan_all_channels(payload: Optional[ChannelScanRequest] = Body(default=None)) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        ids = [r["id"] for r in conn.execute("SELECT id FROM event_channels ORDER BY rowid").fetchall()]
    finally:
        conn.close()

    sample_text = payload.sample_text if payload else None
    results: list[dict[str, Any]] = []
    for cid in ids:
        results.append(await _scan_single_channel(cid, sample_text=sample_text))

    return {
        "channels_scanned": len(results),
        "total_items_added": sum(r["items_added"] for r in results),
        "livestream_timestamps_added": sum(r["livestream_timestamps_added"] for r in results),
        "social_captures_added": sum(r["social_captures_added"] for r in results),
        "items_scanned": sum(r.get("items_scanned", 0) for r in results),
        "skipped_outside_window": sum(r.get("skipped_outside_window", 0) for r in results),
        "duplicates_skipped": sum(r.get("duplicates_skipped", 0) for r in results),
        "results": results,
    }


@router.get("/api/channels/livestream-timestamps", response_model=list[LivestreamTimestamp])
async def list_livestream_timestamps(
    brand_id: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[LivestreamTimestamp]:
    init_db()
    conn = get_connection()
    try:
        base = "SELECT t.*, b.name AS brand_name FROM livestream_timestamps t LEFT JOIN brands b ON b.id = t.brand_id"
        if brand_id:
            rows = conn.execute(f"{base} WHERE t.brand_id = ? ORDER BY t.rowid DESC LIMIT ?", (brand_id, limit)).fetchall()
        else:
            rows = conn.execute(f"{base} ORDER BY t.rowid DESC LIMIT ?", (limit,)).fetchall()
        return [_row_to_livestream_ts(r) for r in rows]
    finally:
        conn.close()


@router.get("/api/channels/social-captures", response_model=list[SocialCapture])
async def list_social_captures(
    brand_id: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[SocialCapture]:
    init_db()
    conn = get_connection()
    try:
        base = "SELECT s.*, b.name AS brand_name FROM social_captures s LEFT JOIN brands b ON b.id = s.brand_id"
        if brand_id:
            rows = conn.execute(f"{base} WHERE s.brand_id = ? ORDER BY s.rowid DESC LIMIT ?", (brand_id, limit)).fetchall()
        else:
            rows = conn.execute(f"{base} ORDER BY s.rowid DESC LIMIT ?", (limit,)).fetchall()
        return [_row_to_social_capture(r) for r in rows]
    finally:
        conn.close()


@router.delete("/api/channels/livestream-timestamps/{timestamp_id}")
async def delete_livestream_timestamp(timestamp_id: str) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM livestream_timestamps WHERE id = ?", (timestamp_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Livestream timestamp not found")
        return {"deleted": True, "id": timestamp_id}
    finally:
        conn.close()


@router.delete("/api/channels/social-captures/{capture_id}")
async def delete_social_capture(capture_id: str) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM social_captures WHERE id = ?", (capture_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Social capture not found")
        return {"deleted": True, "id": capture_id}
    finally:
        conn.close()


@router.post("/api/channels/{channel_id}/scan")
async def scan_channel_endpoint(
    channel_id: str,
    payload: Optional[ChannelScanRequest] = Body(default=None),
) -> dict[str, Any]:
    return await _scan_single_channel(channel_id, sample_text=payload.sample_text if payload else None)


@router.post("/api/channels/{channel_id}/analyze-post")
async def analyze_post_endpoint(
    channel_id: str,
    post_url: str = Form(default=""),
    caption: str = Form(default=""),
    post_date: str = Form(default=""),
    file: Optional[UploadFile] = File(default=None),
) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM event_channels WHERE id = ?", (channel_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Channel not found")
        channel = _row_to_channel(row)
        brands = _load_brands(conn)
        apify_settings = _load_apify_settings(conn)
    finally:
        conn.close()

    img_bytes: Optional[bytes] = None
    if file is not None:
        raw_bytes = await file.read()
        if raw_bytes:
            img_bytes = raw_bytes

    channel_dict = channel.model_dump()
    if apify_settings["apify_token"]:
        channel_dict["_apify_token"] = apify_settings["apify_token"]
    if apify_settings["apify_proxy_url"]:
        channel_dict["_apify_proxy_url"] = apify_settings["apify_proxy_url"]
    scraped, used_fallback = await _run_analyze_single_post(
        channel_dict,
        brands,
        post_url=post_url,
        caption=caption,
        post_date=post_date,
        image_bytes=img_bytes,
    )
    return await _persist_scan_results(channel, brands, scraped, used_fallback)


@router.delete("/api/channels/{channel_id}")
async def delete_channel(channel_id: str) -> dict[str, Any]:
    init_db()
    conn = get_connection()
    try:
        cur = conn.execute("DELETE FROM event_channels WHERE id = ?", (channel_id,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Channel not found")
        return {"deleted": True, "id": channel_id}
    finally:
        conn.close()


@router.put("/api/brands/{brand_id}/cctvs")
async def assign_brand_cctvs(brand_id: str, payload: BrandCctvAssignment) -> dict[str, Any]:
    init_db()
    if status_engine.get_brand(brand_id) is None:
        raise HTTPException(status_code=404, detail="Brand not found")

    conn = get_connection()
    try:
        valid_ids = {
            r["id"]
            for r in conn.execute("SELECT id FROM media_sources WHERE source_type = 'cctv'").fetchall()
        }
        chosen = [sid for sid in dict.fromkeys(payload.source_ids) if sid in valid_ids]
        conn.execute("DELETE FROM brand_sources WHERE brand_id = ?", (brand_id,))
        for sid in chosen:
            conn.execute(
                "INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (brand_id, sid),
            )
        conn.commit()
        from routers.cv import _fetch_source

        for sid in valid_ids:
            if not stream_worker.get_worker(sid):
                continue
            if source := _fetch_source(conn, sid):
                stream_worker.sync(source)
    finally:
        conn.close()

    return {"brand_id": brand_id, "assigned_cctv_ids": chosen}


@router.get("/api/brands/{brand_id}/mini-dash", response_model=BrandMiniDash)
async def brand_mini_dash(brand_id: str) -> BrandMiniDash:
    init_db()
    brand_data = status_engine.get_brand(brand_id)
    if brand_data is None:
        raise HTTPException(status_code=404, detail="Brand not found")

    conn = get_connection()
    try:
        source_rows = conn.execute(
            "SELECT * FROM media_sources WHERE source_type = 'cctv' ORDER BY rowid DESC"
        ).fetchall()
        all_cctv_sources = [
            MediaSource(
                id=r["id"],
                name=r["name"],
                source_type=r["source_type"],
                url=r["url"],
                role=r["role"],
                webrtc_url=r["webrtc_url"],
                mjpeg_url=r["mjpeg_url"],
                state=r["state"],
                fps=r["fps"],
                last_checked_at=_iso(r["last_checked_at"]) if r["last_checked_at"] else None,
                perimeter=_json_loads(r["perimeter_json"], [[0.15, 0.35], [0.85, 0.35], [0.85, 0.92], [0.15, 0.92]])
                if "perimeter_json" in r.keys()
                else [[0.15, 0.35], [0.85, 0.35], [0.85, 0.92], [0.15, 0.92]],
                min_dwell_sec=int(r["min_dwell_sec"]) if "min_dwell_sec" in r.keys() and r["min_dwell_sec"] in (5, 15, 30) else 5,
            )
            for r in source_rows
        ]

        assigned_rows = conn.execute(
            "SELECT source_id FROM brand_sources WHERE brand_id = ? ORDER BY rowid",
            (brand_id,),
        ).fetchall()
        assigned_cctv_ids = [r["source_id"] for r in assigned_rows]
        assigned_set = set(assigned_cctv_ids)
        cctv_sources = [s for s in all_cctv_sources if s.id in assigned_set]

        sponsor = (tenancy.principal.get() or {}).get("role") == "sponsor"
        if sponsor:
            cctv_sources = [s.model_copy(update={"url": None, "webrtc_url": None, "mjpeg_url": None})
                            for s in cctv_sources]
            all_cctv_sources = cctv_sources
            assigned_cctv_ids = [s.id for s in cctv_sources]

        det_rows = conn.execute(
            """
            SELECT d.*, b.name AS brand_name
            FROM detection_events d
            LEFT JOIN media_sources s ON s.id = d.source_id
            LEFT JOIN brands b ON b.id = d.brand_id
            WHERE d.brand_id = ? AND COALESCE(s.source_type, 'cctv') = 'cctv'
            ORDER BY d.rowid DESC
            LIMIT 50
            """,
            (brand_id,),
        ).fetchall()
        cctv_detections = [
            DetectionEvent(
                id=r["id"],
                source_id=r["source_id"],
                brand_id=r["brand_id"],
                brand_name=r["brand_name"],
                kind=r["kind"],
                value=float(r["value"]),
                confidence=float(r["confidence"] or 0.0),
                evidence_url=r["evidence_url"],
                metadata=_json_loads(r["metadata_json"], {}),
                created_at=_iso(r["created_at"]),
            )
            for r in det_rows
        ]

        if sponsor:
            # Ingest metadata can contain private stream URLs, excerpts and upload locations.
            for event in cctv_detections:
                event.metadata = {key: value for key, value in event.metadata.items()
                                  if key in {"source_name", "source_type", "people_detected", "method"}}

        ls_rows = conn.execute(
            """
            SELECT t.*, b.name AS brand_name
            FROM livestream_timestamps t
            LEFT JOIN brands b ON b.id = t.brand_id
            WHERE t.brand_id = ?
            ORDER BY t.rowid DESC
            LIMIT 50
            """,
            (brand_id,),
        ).fetchall()
        livestream_timestamps = [_row_to_livestream_ts(r) for r in ls_rows]

        sc_rows = conn.execute(
            """
            SELECT s.*, b.name AS brand_name
            FROM social_captures s
            LEFT JOIN brands b ON b.id = s.brand_id
            WHERE s.brand_id = ?
            ORDER BY s.rowid DESC
            LIMIT 50
            """,
            (brand_id,),
        ).fetchall()
        social_captures = [_row_to_social_capture(r) for r in sc_rows]
    finally:
        conn.close()

    open_alerts = [
        AlertNotification(**a)
        for a in status_engine.list_alerts(acknowledged=False, limit=30, brand_id=brand_id)
    ]

    return BrandMiniDash(
        brand=BrandProgress(**brand_data),
        cctv_sources=cctv_sources,
        all_cctv_sources=all_cctv_sources,
        assigned_cctv_ids=assigned_cctv_ids,
        cctv_detections=cctv_detections,
        livestream_timestamps=livestream_timestamps,
        social_captures=social_captures,
        recent_alerts=open_alerts,
    )
