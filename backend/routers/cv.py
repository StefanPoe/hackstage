import asyncio
import inspect
import io
import json
import logging
import math
import os
import random
import re
import uuid
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import database
from services import status_engine, stream_worker, tenancy
from schemas import (
    DEFAULT_PERIMETER,
    DetectionEvent,
    DetectionKind,
    MediaSource,
    MediaSourceCreate,
    MediaSourceUpdate,
    SourcePerimeterUpdate,
    SourceState,
    SourceType,
)
from services.quota import admit, lock_slots, quota
from ws_manager import broadcaster

logger = logging.getLogger("sponsurf.cv")

try:
    import cv2  # type: ignore
except ImportError:  # pragma: no cover
    cv2 = None

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover
    np = None

try:
    from PIL import Image, ImageDraw  # type: ignore
except ImportError:  # pragma: no cover
    Image = None
    ImageDraw = None

try:
    from rapidfuzz import fuzz  # type: ignore
except ImportError:  # pragma: no cover
    fuzz = None

try:
    from cv_engine.privacy import (  # type: ignore
        blur_faces_and_heads as _blur_faces_and_heads,
        blur_faces_pil as _blur_faces_pil,
        is_gdpr_face_blur_enabled as _is_gdpr_face_blur_enabled,
    )
except Exception:  # pragma: no cover
    _blur_faces_and_heads = None  # type: ignore[assignment]
    _blur_faces_pil = None  # type: ignore[assignment]
    _is_gdpr_face_blur_enabled = None  # type: ignore[assignment]


def is_gdpr_face_blur_enabled() -> bool:
    if _is_gdpr_face_blur_enabled is not None:
        return bool(_is_gdpr_face_blur_enabled())
    raw = os.environ.get("SPONSURF_GDPR_FACE_BLUR", "true").strip().lower()
    return raw not in ("0", "false", "no", "off")


def apply_gdpr_face_blur(
    img: Any,
    boxes: Optional[list[dict[str, Any]]] = None,
) -> Any:
    if _blur_faces_and_heads is not None:
        return _blur_faces_and_heads(img, boxes=boxes)
    raise RuntimeError("Evidence redaction unavailable")


router = APIRouter(prefix="/api/cv", tags=["computer-vision"])

SUPPORTED_SOURCES: list[SourceType] = [
    "cctv",
    "youtube_live",
    "social_post",
    "tiktok",
    "tagged_post",
]

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v"}

EXPOSURE_WEIGHTS: dict[str, float] = {
    "logo_screentime": 1.5,
    "audio_shoutout": 12.0,
    "stand_people": 2.0,
    "social_mention": 8.0,
}

# ---------------------------------------------------------------------------
# Simulator & Detector Caches
# ---------------------------------------------------------------------------

@dataclass
class _Simulator:
    task: Optional[asyncio.Task] = None
    running: bool = False
    ticks: int = 0
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


_simulators: dict[str, _Simulator] = {}


def _simulator():
    return _simulators.setdefault(tenancy.tenant.get(), _Simulator())


async def shutdown_simulators():
    tasks = [sim.task for sim in _simulators.values() if sim.task and not sim.task.done()]
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    _simulators.clear()


# Cache ORB descriptors for brand logos: {path_str: (mtime, kp_count, descriptors, (w, h))}
_logo_orb_cache: dict[str, tuple[float, Any, Any, tuple[int, int]]] = {}
_face_cascade: Any = None
_face_cascade_loaded: bool = False


# ---------------------------------------------------------------------------
# Request / Response Models
# ---------------------------------------------------------------------------


class SourceStateUpdate(BaseModel):
    state: SourceState
    fps: Optional[float] = None


class IngestUrlRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    source_type: SourceType
    name: Optional[str] = Field(default=None, max_length=160)
    caption: Optional[str] = Field(default=None, max_length=4000)


# ---------------------------------------------------------------------------
# Lazy Optional Module Loaders (Phase 2 Integration Hooks)
# ---------------------------------------------------------------------------


def _load_detector_module() -> Optional[Any]:
    try:
        import cv_engine.detector as detector_mod  # type: ignore

        return detector_mod
    except Exception:
        return None


def _load_media_ingest_module() -> Optional[Any]:
    try:
        import cv_engine.media_ingest as media_ingest_mod  # type: ignore

        return media_ingest_mod
    except Exception:
        return None


def _load_record_detection_fn() -> Optional[Any]:
    try:
        from services.status_engine import record_detection_event  # type: ignore

        return record_detection_event
    except Exception:
        return None


def _engine_mode_label() -> str:
    parts: list[str] = []
    if _load_detector_module() is not None:
        parts.append("cv_engine.detector")
    elif cv2 is not None:
        parts.append("opencv-orb+haar")
    else:
        parts.append("keyword-only")

    if _load_media_ingest_module() is not None:
        parts.append("cv_engine.media_ingest")
    if _load_record_detection_fn() is not None:
        parts.append("status_engine")
    return " + ".join(parts)


# ---------------------------------------------------------------------------
# General Helpers
# ---------------------------------------------------------------------------


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        cleaned = value.strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(cleaned)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc)


def _parse_optional_datetime(value: Any) -> Optional[datetime]:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    return _parse_datetime(value)


def _safe_json_loads(raw: Any, default: Any) -> Any:
    if isinstance(raw, (dict, list)):
        return raw
    if not raw or not isinstance(raw, str):
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _sanitize_filename(filename: Optional[str], fallback: str = "upload.bin") -> str:
    base = Path(filename or fallback).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or fallback


def _parse_perimeter(raw: Any) -> list[list[float]]:
    data = raw
    if isinstance(raw, str):
        data = _safe_json_loads(raw, DEFAULT_PERIMETER)
    if isinstance(data, list) and len(data) >= 3:
        pts: list[list[float]] = []
        for pt in data:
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


def _parse_min_dwell(raw: Any) -> int:
    try:
        v = int(raw)
        if v in (5, 15, 30):
            return v
    except (TypeError, ValueError):
        pass
    return 5


def _box_inside_perimeter(bbox: Any, perimeter: Any) -> bool:
    """Return True if the center or any corner of normalized bbox [nx, ny, nw, nh] falls inside perimeter."""
    if (
        not isinstance(bbox, (list, tuple))
        or len(bbox) != 4
        or not isinstance(perimeter, (list, tuple))
        or len(perimeter) < 3
    ):
        return False
    try:
        nx = float(bbox[0])
        ny = float(bbox[1])
        nw = float(bbox[2])
        nh = float(bbox[3])
    except (TypeError, ValueError):
        return False
    if not all(math.isfinite(v) for v in (nx, ny, nw, nh)):
        return False

    poly: list[list[float]] = []
    for pt in perimeter:
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            try:
                px = float(pt[0])
                py = float(pt[1])
                if math.isfinite(px) and math.isfinite(py):
                    poly.append([px, py])
            except (TypeError, ValueError):
                continue
    if len(poly) < 3:
        return False

    try:
        from cv_engine.dwell_tracker import point_in_polygon  # type: ignore
    except Exception:
        return False

    test_points = (
        (nx + nw * 0.5, ny + nh * 0.5),
        (nx, ny),
        (nx + nw, ny),
        (nx, ny + nh),
        (nx + nw, ny + nh),
    )
    return any(point_in_polygon(px, py, poly) for px, py in test_points)


def _normalize_detector_box(raw_box: dict[str, Any], fw: float, fh: float) -> dict[str, Any]:
    b = dict(raw_box)
    if not (isinstance(b.get("bbox"), (list, tuple)) and len(b["bbox"]) == 4):
        if all(k in b for k in ("x", "y", "w", "h")) and fw > 1.0 and fh > 1.0:
            nx = max(0.0, min(1.0, float(b["x"]) / fw))
            ny = max(0.0, min(1.0, float(b["y"]) / fh))
            nw = max(0.0, min(1.0 - nx, float(b["w"]) / fw))
            nh = max(0.0, min(1.0 - ny, float(b["h"]) / fh))
            b["bbox"] = [round(nx, 4), round(ny, 4), round(nw, 4), round(nh, 4)]
    if fw > 1.0 and fh > 1.0:
        b.setdefault("frame_width", int(fw))
        b.setdefault("frame_height", int(fh))
    return b


def _filter_boxes_by_perimeter(
    raw_boxes: list[dict[str, Any]],
    perimeter: Any,
    *,
    apply_filter: bool,
) -> tuple[list[dict[str, Any]], set[str]]:
    if not apply_filter:
        return list(raw_boxes), set()

    kept: list[dict[str, Any]] = []
    brands_inside: set[str] = set()
    brands_outside: set[str] = set()

    for b in raw_boxes:
        if b.get("kind") in ("person", "stand_people"):
            kept.append(b)
            continue
        b_id = b.get("brand_id")
        if _box_inside_perimeter(b.get("bbox"), perimeter):
            if b_id:
                brands_inside.add(str(b_id))
            continue
        if b_id:
            brands_outside.add(str(b_id))
        kept.append(b)

    return kept, brands_inside - brands_outside


_SOURCE_SELECT_SQL = """
SELECT
    ms.*,
    (
        SELECT bs.brand_id
        FROM brand_sources bs
        JOIN brands b ON b.id = bs.brand_id
        WHERE bs.source_id = ms.id
        ORDER BY bs.created_at ASC
        LIMIT 1
    ) AS brand_id,
    (
        SELECT b.name
        FROM brand_sources bs
        JOIN brands b ON b.id = bs.brand_id
        WHERE bs.source_id = ms.id
        ORDER BY bs.created_at ASC
        LIMIT 1
    ) AS brand_name
FROM media_sources ms
"""


def _row_to_source(row: Any) -> MediaSource:
    keys = row.keys() if hasattr(row, "keys") else ()
    return MediaSource(
        id=row["id"],
        name=row["name"],
        source_type=row["source_type"],
        url=row["url"],
        role=row["role"],
        webrtc_url=row["webrtc_url"],
        mjpeg_url=row["mjpeg_url"],
        state=row["state"],
        fps=row["fps"],
        last_checked_at=_parse_optional_datetime(row["last_checked_at"]),
        perimeter=_parse_perimeter(row["perimeter_json"]) if "perimeter_json" in keys else [list(pt) for pt in DEFAULT_PERIMETER],
        min_dwell_sec=_parse_min_dwell(row["min_dwell_sec"]) if "min_dwell_sec" in keys else 5,
        description=row["description"] if "description" in keys else None,
        brand_id=row["brand_id"] if "brand_id" in keys else None,
        brand_name=row["brand_name"] if "brand_name" in keys else None,
    )


def _fetch_source(conn: Any, source_id: str) -> Optional[MediaSource]:
    row = conn.execute(
        f"{_SOURCE_SELECT_SQL} WHERE ms.id = ?", (source_id,)
    ).fetchone()
    return _row_to_source(row) if row is not None else None


def _row_to_detection(row: Any) -> DetectionEvent:
    metadata = _safe_json_loads(row["metadata_json"], {})
    if not isinstance(metadata, dict):
        metadata = {}
    keys = row.keys()
    if "source_name" in keys and row["source_name"] and "source_name" not in metadata:
        metadata["source_name"] = row["source_name"]
    if "source_type" in keys and row["source_type"] and "source_type" not in metadata:
        metadata["source_type"] = row["source_type"]
    brand_name = row["brand_name"] if "brand_name" in keys else None
    return DetectionEvent(
        id=row["id"],
        source_id=row["source_id"],
        brand_id=row["brand_id"],
        brand_name=brand_name,
        kind=row["kind"],
        value=float(row["value"]),
        confidence=max(0.0, min(1.0, float(row["confidence"]))),
        evidence_url=row["evidence_url"],
        metadata=metadata,
        created_at=_parse_datetime(row["created_at"]),
    )


def _load_brands(conn: Any) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, name, tier, logo_url, keywords_json FROM brands ORDER BY created_at ASC, name ASC"
    ).fetchall()
    brands: list[dict[str, Any]] = []
    for r in rows:
        kws = _safe_json_loads(r["keywords_json"], [])
        if not isinstance(kws, list):
            kws = []
        brands.append(
            {
                "id": r["id"],
                "name": r["name"],
                "tier": r["tier"],
                "logo_url": r["logo_url"],
                "keywords": [str(k).strip() for k in kws if str(k).strip()],
            }
        )
    return brands


def _ensure_source(
    conn: Any,
    source_id: Optional[str],
    name: str,
    source_type: SourceType,
    url: Optional[str] = None,
    state: SourceState = "live",
    fps: Optional[float] = 1.0,
    description: str = "",
    role: str = "stand",
    webrtc_url: Optional[str] = None,
    mjpeg_url: Optional[str] = None,
) -> MediaSource:
    lock_slots(conn)
    now_iso = _utc_now_iso()
    if source_id:
        existing = conn.execute(
            "SELECT * FROM media_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if existing is not None:
            if state == "live" and existing["state"] != "live":
                admit(conn, source_id=source_id)
            conn.execute(
                "UPDATE media_sources SET state = ?, last_checked_at = ? WHERE id = ?",
                (state, now_iso, source_id),
            )
            conn.commit()
            src = _fetch_source(conn, source_id)
            assert src is not None
            return src

    if state == "live":
        admit(conn, source_type=source_type)
    new_id = source_id or f"src_{uuid.uuid4().hex[:12]}"
    conn.execute(
        """
        INSERT INTO media_sources (id, name, source_type, url, state, fps, last_checked_at,
                                   description, role, webrtc_url, mjpeg_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (new_id, name, source_type, url, state, fps, now_iso, description, role, webrtc_url, mjpeg_url),
    )
    conn.commit()
    src = _fetch_source(conn, new_id)
    assert src is not None
    return src


def _find_or_create_url_source(
    conn: Any,
    url: str,
    source_type: SourceType,
    name: Optional[str],
) -> MediaSource:
    lock_slots(conn)
    now_iso = _utc_now_iso()
    existing = conn.execute(
        "SELECT * FROM media_sources WHERE url = ? AND source_type = ? LIMIT 1",
        (url, source_type),
    ).fetchone()
    if existing is not None:
        admit(conn, source_id=existing["id"])
        resolved_name = name.strip() if name and name.strip() else existing["name"]
        conn.execute(
            "UPDATE media_sources SET name = ?, state = 'live', last_checked_at = ? WHERE id = ?",
            (resolved_name, now_iso, existing["id"]),
        )
        conn.commit()
        src = _fetch_source(conn, existing["id"])
        assert src is not None
        return src

    default_name = _derive_source_name_from_url(url, source_type)
    resolved_name = name.strip() if name and name.strip() else default_name
    return _ensure_source(
        conn=conn,
        source_id=None,
        name=resolved_name,
        source_type=source_type,
        url=url,
        state="live",
        fps=1.0,
    )


def _derive_source_name_from_url(url: str, source_type: SourceType) -> str:
    if source_type == "cctv":
        # Camera URLs may contain credentials, private hostnames and signed paths.
        return "CCTV camera"
    clean = re.sub(r"^https?://(www\.)?", "", url.strip(), flags=re.IGNORECASE)
    short = clean.split("?")[0].rstrip("/")
    if len(short) > 48:
        short = short[:45] + "..."
    prefix_map = {
        "cctv": "CCTV",
        "youtube_live": "YouTube Live",
        "social_post": "Social Post",
        "tiktok": "TikTok",
        "tagged_post": "Tagged Post",
    }
    return f"{prefix_map.get(source_type, 'Feed')}: {short}"


# ---------------------------------------------------------------------------
# Keyword Matching Engine
# ---------------------------------------------------------------------------


def _match_brands_in_text(text: str, brands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not text or not text.strip() or not brands:
        return []

    lowered = text.lower()
    normalized = re.sub(r"[^a-z0-9#@]+", " ", lowered).strip()
    tokens = [tok.lstrip("#@") for tok in normalized.split() if tok.lstrip("#@")]

    matches: list[dict[str, Any]] = []
    for brand in brands:
        terms: list[str] = []
        seen: set[str] = set()
        for raw_term in [brand["name"]] + list(brand.get("keywords", [])):
            t = str(raw_term).strip().lower()
            if len(t) >= 2 and t not in seen:
                seen.add(t)
                terms.append(t)

        matched_terms: list[str] = []
        total_hits = 0
        best_conf = 0.0

        for term in terms:
            compact_term = term.lstrip("#@")
            if not compact_term:
                continue
            pattern = r"(?<![a-z0-9])" + re.escape(compact_term) + r"(?![a-z0-9])"
            exact_hits = re.findall(pattern, lowered)
            if exact_hits:
                matched_terms.append(term)
                total_hits += len(exact_hits)
                best_conf = max(best_conf, 0.94 if term == brand["name"].lower() else 0.90)
                continue

            if len(compact_term) >= 4 and compact_term in lowered:
                matched_terms.append(term)
                total_hits += 1
                best_conf = max(best_conf, 0.85)
                continue

            if fuzz is not None and len(compact_term) >= 4:
                score = float(fuzz.partial_ratio(compact_term, normalized))
                if score >= 86.0:
                    matched_terms.append(term)
                    total_hits += 1
                    best_conf = max(best_conf, round(min(0.92, score / 100.0), 3))
                    continue
                for tok in tokens:
                    if len(tok) >= 4:
                        tok_score = float(fuzz.ratio(compact_term, tok))
                        if tok_score >= 86.0:
                            matched_terms.append(term)
                            total_hits += 1
                            best_conf = max(best_conf, round(min(0.91, tok_score / 100.0), 3))
                            break

        if matched_terms:
            matches.append(
                {
                    "brand": brand,
                    "matched_terms": matched_terms[:8],
                    "count": max(1, total_hits),
                    "confidence": round(min(0.99, best_conf), 3),
                }
            )

    matches.sort(key=lambda m: (m["confidence"], m["count"]), reverse=True)
    return matches


# ---------------------------------------------------------------------------
# Evidence Snapshot Rendering & Pruning
# ---------------------------------------------------------------------------


def _prune_old_evidence(max_files: int = 120) -> None:
    try:
        database.media_dir(database.EVIDENCE_DIR).mkdir(parents=True, exist_ok=True)

        # Protect any evidence or crop filenames still referenced by pending active-learning reviews
        protected_names: set[str] = set()
        with closing(database.get_connection()) as conn:
            rows = conn.execute(
                """SELECT DISTINCT evidence_url, crop_url FROM pending_reviews
                   WHERE status = 'pending' AND (evidence_url IS NOT NULL OR crop_url IS NOT NULL)"""
            )
            for row in rows:
                for col in ("evidence_url", "crop_url"):
                    if row[col]:
                        protected_names.add(Path(row[col]).name)

        # Never prune social capture screenshots (capture_*), review crops (crop_*),
        # review full-frame snapshots (review_ev_*), or files referenced by pending reviews
        files = sorted(
            [
                p
                for p in database.media_dir(database.EVIDENCE_DIR).iterdir()
                if p.is_file()
                and not p.name.startswith("capture_")
                and not p.name.startswith("crop_")
                and not p.name.startswith("review_ev_")
                and p.name not in protected_names
            ],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for stale in files[max_files:]:
            try:
                stale.unlink(missing_ok=True)
            except Exception:
                pass
    except Exception:
        pass


def _save_frame_jpeg(
    frame_bytes: bytes,
    boxes: list[dict[str, Any]],
    banner_label: str,
    filename_prefix: str,
    prune: bool = True,
) -> Optional[str]:
    if not frame_bytes:
        return None
    database.media_dir(database.EVIDENCE_DIR).mkdir(parents=True, exist_ok=True)
    filename = f"{filename_prefix}_{uuid.uuid4().hex[:12]}.jpg"
    out_path = database.media_dir(database.EVIDENCE_DIR) / filename

    if cv2 is not None and np is not None:
        try:
            arr = np.frombuffer(frame_bytes, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is not None:
                if is_gdpr_face_blur_enabled():
                    img = apply_gdpr_face_blur(img, boxes=boxes)
                h, w = img.shape[:2]
                # Draw subtle industrial top telemetry bar
                bar_h = min(32, max(22, int(h * 0.06)))
                overlay = img.copy()
                cv2.rectangle(overlay, (0, 0), (w, bar_h), (20, 22, 23), -1)
                cv2.addWeighted(overlay, 0.78, img, 0.22, 0, img)
                ts_label = datetime.now(timezone.utc).strftime("%H:%M:%S UTC")
                cv2.putText(
                    img,
                    f"{banner_label}  |  {ts_label}",
                    (10, bar_h - 8),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.46,
                    (214, 176, 180),
                    1,
                    cv2.LINE_AA,
                )

                for box in boxes:
                    bbox = box.get("bbox")
                    if not bbox or len(bbox) != 4:
                        continue
                    bx, by, bw, bh = bbox
                    x1 = max(0, int(bx * w))
                    y1 = max(0, int(by * h))
                    x2 = min(w - 1, int((bx + bw) * w))
                    y2 = min(h - 1, int((by + bh) * h))
                    # Slate-indigo BGR (151, 110, 114) for logo, dusty-plum BGR (125, 85, 127) for people
                    color = (
                        (214, 176, 180)
                        if box.get("kind") == "logo_screentime"
                        else (199, 160, 201)
                    )
                    cv2.rectangle(img, (x1, y1), (x2, y2), color, 2)
                    lbl = f"{box.get('label', 'DETECT')} {int(float(box.get('confidence', 0.0)) * 100)}%"
                    cv2.rectangle(img, (x1, max(bar_h, y1 - 18)), (min(w - 1, x1 + len(lbl) * 7 + 10), y1), color, -1)
                    cv2.putText(
                        img,
                        lbl,
                        (x1 + 4, max(bar_h + 12, y1 - 5)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.42,
                        (20, 22, 23),
                        1,
                        cv2.LINE_AA,
                    )

                if not cv2.imwrite(str(out_path), img, [int(cv2.IMWRITE_JPEG_QUALITY), 84]):
                    return None
                if prune:
                    _prune_old_evidence()
                return f"/media/evidence/{filename}"
        except Exception as exc:
            logger.debug("OpenCV evidence render fallback: %s", exc)

    if Image is not None:
        try:
            pil_img = Image.open(io.BytesIO(frame_bytes)).convert("RGB")
            if is_gdpr_face_blur_enabled():
                if _blur_faces_pil is None:
                    return None
                pil_img = _blur_faces_pil(pil_img, boxes=boxes)
            pil_img.save(str(out_path), format="JPEG", quality=84)
            if prune:
                _prune_old_evidence()
            return f"/media/evidence/{filename}"
        except Exception:
            pass

    if is_gdpr_face_blur_enabled():
        return None
    try:
        out_path.write_bytes(frame_bytes)
        if prune:
            _prune_old_evidence()
        return f"/media/evidence/{filename}"
    except Exception:
        return None


def _save_annotated_frame_evidence(
    frame_bytes: bytes,
    boxes: list[dict[str, Any]],
    banner_label: str = "SPONSURF CV CAPTURE",
) -> Optional[str]:
    return _save_frame_jpeg(
        frame_bytes=frame_bytes,
        boxes=boxes,
        banner_label=banner_label,
        filename_prefix="ev",
        prune=True,
    )


def _save_review_full_snapshot(
    frame_bytes: bytes,
    boxes: Optional[list[dict[str, Any]]] = None,
    banner_label: str = "UNCERTAIN REVIEW",
) -> Optional[str]:
    """Save a permanent full-frame annotated JPEG snapshot for an uncertain review item."""
    return _save_frame_jpeg(
        frame_bytes=frame_bytes,
        boxes=boxes or [],
        banner_label=banner_label,
        filename_prefix="review_ev",
        prune=False,
    )


def _generate_card_evidence(
    source_type: str,
    source_name: str,
    brand_name: str,
    kind: str,
    value: float,
    confidence: float,
    excerpt: str,
) -> Optional[str]:
    """Generate a dark-chrome SPONSURF evidence snapshot JPEG for URL ingests & simulator events."""
    database.media_dir(database.EVIDENCE_DIR).mkdir(parents=True, exist_ok=True)
    filename = f"ev_{uuid.uuid4().hex[:12]}.jpg"
    out_path = database.media_dir(database.EVIDENCE_DIR) / filename

    ts_label = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    metric_label = _format_metric_short(kind, value)
    clean_excerpt = (excerpt or "").replace("\n", " ").strip()
    if len(clean_excerpt) > 84:
        clean_excerpt = clean_excerpt[:81] + "..."

    if Image is not None and ImageDraw is not None:
        try:
            w, h = 640, 360
            img = Image.new("RGB", (w, h), (23, 22, 20))  # #171614
            draw = ImageDraw.Draw(img)

            # Subtle grid
            for gx in range(0, w, 40):
                draw.line([(gx, 38), (gx, h - 34)], fill=(34, 33, 30), width=1)
            for gy in range(38, h - 34, 40):
                draw.line([(0, gy), (w, gy)], fill=(34, 33, 30), width=1)

            # Header bar #242320
            draw.rectangle([(0, 0), (w, 38)], fill=(36, 35, 32))
            draw.line([(0, 38), (w, 38)], fill=(114, 110, 151), width=2)  # #726E97
            draw.text((14, 12), f"SPONSURF CV  //  {source_type.upper()}", fill=(224, 222, 242))
            draw.text((w - 196, 12), ts_label, fill=(161, 161, 170))

            # Center detection viewport card #1E1D1B
            draw.rectangle([(24, 58), (w - 24, h - 54)], fill=(30, 29, 27), outline=(47, 45, 42), width=1)

            # Detection bounding reticle
            rx1, ry1, rx2, ry2 = 52, 84, w - 52, 232
            accent = (114, 110, 151) if kind in ("logo_screentime", "audio_shoutout") else (127, 85, 125)
            draw.rectangle([(rx1, ry1), (rx2, ry2)], outline=accent, width=2)
            # Corner brackets
            blen = 18
            for cx, cy, dx, dy in [
                (rx1, ry1, 1, 1),
                (rx2, ry1, -1, 1),
                (rx1, ry2, 1, -1),
                (rx2, ry2, -1, -1),
            ]:
                draw.line([(cx, cy), (cx + dx * blen, cy)], fill=(180, 176, 214), width=3)
                draw.line([(cx, cy), (cx, cy + dy * blen)], fill=(180, 176, 214), width=3)

            # Tag pill on top of reticle
            draw.rectangle([(rx1, ry1 - 20), (rx1 + 250, ry1)], fill=accent)
            draw.text(
                (rx1 + 8, ry1 - 16),
                f"{brand_name.upper()[:22]}  ·  {int(confidence * 100)}%",
                fill=(244, 244, 245),
            )

            # Inside reticle telemetry
            draw.text((rx1 + 18, ry1 + 22), f"BRAND:    {brand_name}", fill=(244, 244, 245))
            draw.text((rx1 + 18, ry1 + 46), f"SIGNAL:   {kind}  ({metric_label})", fill=(180, 176, 214))
            draw.text((rx1 + 18, ry1 + 70), f"SOURCE:   {source_name[:46]}", fill=(201, 160, 199))
            if clean_excerpt:
                draw.text((rx1 + 18, ry1 + 102), f"DETAIL:   {clean_excerpt[:54]}", fill=(212, 212, 216))

            # Footer strip
            draw.rectangle([(0, h - 34), (w, h)], fill=(21, 20, 18))
            draw.line([(0, h - 34), (w, h - 34)], fill=(47, 45, 42), width=1)
            draw.text((14, h - 23), f"EVIDENCE ID: {filename}", fill=(161, 161, 170))
            draw.text((w - 160, h - 23), f"CONFIDENCE: {confidence:.2f}", fill=(180, 176, 214))

            img.save(str(out_path), format="JPEG", quality=86)
            _prune_old_evidence()
            return f"/media/evidence/{filename}"
        except Exception as exc:
            logger.debug("PIL evidence card generation failed: %s", exc)

    if cv2 is not None and np is not None:
        try:
            canvas = np.full((360, 640, 3), (20, 22, 23), dtype=np.uint8)
            cv2.rectangle(canvas, (0, 0), (640, 38), (32, 35, 36), -1)
            cv2.rectangle(canvas, (44, 72), (596, 286), (151, 110, 114), 2)
            cv2.putText(
                canvas,
                f"SPONSURF CV // {source_type.upper()}",
                (14, 25),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (242, 222, 224),
                1,
                cv2.LINE_AA,
            )
            cv2.putText(
                canvas,
                f"BRAND: {brand_name} ({int(confidence * 100)}%)",
                (64, 130),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.65,
                (245, 244, 244),
                1,
                cv2.LINE_AA,
            )
            cv2.putText(
                canvas,
                f"{kind} -> {metric_label}",
                (64, 170),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (214, 176, 180),
                1,
                cv2.LINE_AA,
            )
            cv2.putText(
                canvas,
                f"SOURCE: {source_name[:44]}",
                (64, 210),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.48,
                (199, 160, 201),
                1,
                cv2.LINE_AA,
            )
            if clean_excerpt:
                cv2.putText(
                    canvas,
                    clean_excerpt[:62],
                    (64, 250),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.44,
                    (200, 200, 205),
                    1,
                    cv2.LINE_AA,
                )
            cv2.imwrite(str(out_path), canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
            _prune_old_evidence()
            return f"/media/evidence/{filename}"
        except Exception:
            pass

    return None


def _format_metric_short(kind: str, value: float) -> str:
    if kind == "logo_screentime":
        return f"{value:.1f}s"
    if kind == "stand_people":
        return f"{int(round(value))} ppl"
    if kind == "audio_shoutout":
        return f"{int(round(value))} shoutout"
    return f"{int(round(value))} mention"


# ---------------------------------------------------------------------------
# Standalone Visual Frame Analyzer (OpenCV ORB Logo Match + Haar People)
# ---------------------------------------------------------------------------


def _get_face_cascade() -> Optional[Any]:
    global _face_cascade, _face_cascade_loaded
    if _face_cascade_loaded:
        return _face_cascade
    _face_cascade_loaded = True
    if cv2 is None:
        return None
    try:
        cascade_path = str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml")
        clf = cv2.CascadeClassifier(cascade_path)
        if not clf.empty():
            _face_cascade = clf
    except Exception:
        _face_cascade = None
    return _face_cascade


def _load_logo_orb_features(logo_url: Optional[str]) -> Optional[tuple[Any, Any, tuple[int, int]]]:
    if not logo_url or cv2 is None:
        return None
    logo_name = Path(logo_url).name
    logo_path = database.media_dir(database.LOGOS_DIR) / logo_name
    if not logo_path.is_file():
        return None
    key = str(logo_path)
    try:
        mtime = logo_path.stat().st_mtime
    except OSError:
        return None

    cached = _logo_orb_cache.get(key)
    if cached is not None and cached[0] == mtime:
        return cached[1], cached[2], cached[3]

    img = cv2.imread(str(logo_path), cv2.IMREAD_GRAYSCALE)
    if img is None:
        return None
    h, w = img.shape[:2]
    if max(h, w) > 320:
        scale = 320.0 / float(max(h, w))
        img = cv2.resize(img, (max(16, int(w * scale)), max(16, int(h * scale))))
        h, w = img.shape[:2]
    orb = cv2.ORB_create(nfeatures=400)
    kp, des = orb.detectAndCompute(img, None)
    if des is None or len(kp) < 8:
        return None
    if len(_logo_orb_cache) >= 128:
        _logo_orb_cache.pop(next(iter(_logo_orb_cache)), None)
    _logo_orb_cache[key] = (mtime, kp, des, (w, h))
    return kp, des, (w, h)


def _analyze_cv_image(
    img_bgr: Any,
    brands: list[dict[str, Any]],
) -> dict[str, Any]:
    """Run lightweight OpenCV logo ORB matching + face/person detection."""
    boxes: list[dict[str, Any]] = []
    logo_hits: list[dict[str, Any]] = []
    people_count = 0

    if cv2 is None or np is None or img_bgr is None:
        return {"boxes": boxes, "logo_hits": logo_hits, "people_count": people_count}

    orig_h, orig_w = img_bgr.shape[:2]
    if orig_h <= 0 or orig_w <= 0:
        return {"boxes": boxes, "logo_hits": logo_hits, "people_count": people_count}

    # Resize working grayscale copy for consistent <40ms latency
    max_dim = 640
    scale = min(1.0, float(max_dim) / float(max(orig_h, orig_w)))
    work = (
        cv2.resize(img_bgr, (max(32, int(orig_w * scale)), max(32, int(orig_h * scale))))
        if scale < 1.0
        else img_bgr
    )
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    wh, ww = gray.shape[:2]

    # 1) Brand logo ORB matching for brands that uploaded a logo
    brands_with_logos = [b for b in brands if b.get("logo_url")]
    if brands_with_logos:
        try:
            orb = cv2.ORB_create(nfeatures=650)
            frame_kp, frame_des = orb.detectAndCompute(gray, None)
            if frame_des is not None and len(frame_kp) >= 10:
                matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
                for brand in brands_with_logos:
                    feats = _load_logo_orb_features(brand.get("logo_url"))
                    if feats is None:
                        continue
                    logo_kp, logo_des, _ = feats
                    raw_matches = matcher.knnMatch(logo_des, frame_des, k=2)
                    good = [
                        pair[0]
                        for pair in raw_matches
                        if len(pair) == 2 and pair[0].distance < 0.75 * pair[1].distance
                    ]
                    if len(good) >= 12:
                        pts = np.float32([frame_kp[m.trainIdx].pt for m in good])
                        xs = pts[:, 0]
                        ys = pts[:, 1]
                        x1 = max(0.0, float(np.percentile(xs, 10)) - 12.0)
                        y1 = max(0.0, float(np.percentile(ys, 10)) - 12.0)
                        x2 = min(float(ww), float(np.percentile(xs, 90)) + 12.0)
                        y2 = min(float(wh), float(np.percentile(ys, 90)) + 12.0)
                        bw = max(0.08, (x2 - x1) / float(ww))
                        bh = max(0.08, (y2 - y1) / float(wh))
                        bx = max(0.0, min(1.0 - bw, x1 / float(ww)))
                        by = max(0.0, min(1.0 - bh, y1 / float(wh)))
                        conf = round(min(0.98, 0.56 + (len(good) / 45.0) * 0.42), 3)
                        bbox = [round(bx, 4), round(by, 4), round(bw, 4), round(bh, 4)]
                        logo_hits.append(
                            {
                                "brand": brand,
                                "confidence": conf,
                                "bbox": bbox,
                                "good_matches": len(good),
                            }
                        )
                        boxes.append(
                            {
                                "label": brand["name"],
                                "kind": "logo_screentime",
                                "brand_id": brand["id"],
                                "brand_name": brand["name"],
                                "confidence": conf,
                                "bbox": bbox,
                            }
                        )
        except Exception as exc:
            logger.debug("ORB logo matching error: %s", exc)

    # 2) Real-time face/stand visitor detection
    cascade = _get_face_cascade()
    if cascade is not None:
        try:
            eq_gray = cv2.equalizeHist(gray)
            faces = cascade.detectMultiScale(
                eq_gray,
                scaleFactor=1.15,
                minNeighbors=5,
                minSize=(28, 28),
            )
            for fx, fy, fw, fh in faces:
                people_count += 1
                # Expand slightly downward to approximate head + shoulders
                ex = max(0.0, (float(fx) - fw * 0.15) / float(ww))
                ey = max(0.0, (float(fy) - fh * 0.10) / float(wh))
                ew = min(1.0 - ex, (fw * 1.3) / float(ww))
                eh = min(1.0 - ey, (fh * 1.65) / float(wh))
                boxes.append(
                    {
                        "label": f"PERSON #{people_count}",
                        "kind": "stand_people",
                        "brand_id": None,
                        "brand_name": None,
                        "confidence": 0.86,
                        "bbox": [round(ex, 4), round(ey, 4), round(ew, 4), round(eh, 4)],
                    }
                )
        except Exception as exc:
            logger.debug("Haar face detection error: %s", exc)

    return {"boxes": boxes, "logo_hits": logo_hits, "people_count": people_count}


async def _run_external_detector(
    frame_bytes: bytes,
    brands: list[dict[str, Any]],
    source_id: str,
    stand_brand_id: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    """Invoke cv_engine.detector automatically once merged by another worker."""
    mod = _load_detector_module()
    if mod is None:
        return None

    candidate_names = ("analyze_frame_bytes", "analyze_frame", "detect_frame", "detect_brands")
    fn = None
    for attr in candidate_names:
        cand = getattr(mod, attr, None)
        if callable(cand):
            fn = cand
            break
    if fn is None:
        return None

    try:
        sig = inspect.signature(fn)
        params = list(sig.parameters.values())
        kwargs: dict[str, Any] = {}
        first_arg: Any = frame_bytes

        if params:
            p0_name = params[0].name.lower()
            if p0_name in ("frame", "image", "img", "bgr_frame") and cv2 is not None and np is not None:
                arr = np.frombuffer(frame_bytes, dtype=np.uint8)
                decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if decoded is not None:
                    first_arg = decoded

        param_names = {p.name for p in params}
        has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params)
        if "brands" in param_names or has_var_kw:
            kwargs["brands"] = brands
        if "source_id" in param_names or has_var_kw:
            kwargs["source_id"] = source_id
        if "logos_dir" in param_names or has_var_kw:
            kwargs["logos_dir"] = database.media_dir(database.LOGOS_DIR)
        if "evidence_dir" in param_names or has_var_kw:
            kwargs["evidence_dir"] = database.media_dir(database.EVIDENCE_DIR)
        if "band_uncertain" in param_names:
            kwargs["band_uncertain"] = True
        if "evidence_only_on_hits" in param_names:
            kwargs["evidence_only_on_hits"] = True
        if "temporal_smoothing" in param_names:
            kwargs["temporal_smoothing"] = (
                os.environ.get("SPONSURF_TEMPORAL_SMOOTHING", "true").strip().lower()
                not in ("0", "false", "no", "off")
            )
        if stand_brand_id and "stand_brand_id" in param_names:
            kwargs["stand_brand_id"] = stand_brand_id

        if params:
            res = fn(first_arg, **kwargs)
        else:
            res = fn(**kwargs)
        if inspect.isawaitable(res):
            res = await res
        if isinstance(res, dict):
            return res
        if isinstance(res, list):
            return {"detections": res}
    except Exception as exc:
        logger.debug("External cv_engine.detector fallback (%s): %s", fn, exc)
    return None


# ---------------------------------------------------------------------------
# Persistence + Status Engine Bridge + WebSocket Broadcast
# ---------------------------------------------------------------------------


def _persist_detection_standalone(conn: Any, event: DetectionEvent) -> None:
    conn.execute(
        """
        INSERT INTO detection_events
            (id, source_id, brand_id, kind, value, confidence, evidence_url, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
        """,
        (
            event.id,
            event.source_id,
            event.brand_id,
            event.kind,
            float(event.value),
            float(event.confidence),
            event.evidence_url,
            json.dumps(event.metadata or {}),
            event.created_at.isoformat(),
        ),
    )
    conn.execute(
        """
        UPDATE contract_obligations
        SET current_value = current_value + ?
        WHERE brand_id = ? AND metric_kind = ?
        """,
        (float(event.value), event.brand_id, event.kind),
    )
    weight = EXPOSURE_WEIGHTS.get(event.kind, 1.0)
    conn.execute(
        """
        UPDATE brands
        SET exposure_score = ROUND(CAST(exposure_score + ? AS NUMERIC), 2)
        WHERE id = ?
        """,
        (float(event.value) * weight, event.brand_id),
    )
    conn.commit()


async def _record_and_broadcast_detection(
    source_id: str,
    brand_id: str,
    brand_name: Optional[str],
    kind: DetectionKind,
    value: float,
    confidence: float,
    evidence_url: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> DetectionEvent:
    event_id = f"det_{uuid.uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc)
    clean_conf = round(max(0.0, min(1.0, float(confidence))), 3)
    clean_val = round(float(value), 2)
    meta = dict(metadata or {})

    event = DetectionEvent(
        id=event_id,
        source_id=source_id,
        brand_id=brand_id,
        brand_name=brand_name,
        kind=kind,
        value=clean_val,
        confidence=clean_conf,
        evidence_url=evidence_url,
        metadata=meta,
        created_at=created_at,
    )

    # Try delegating to services.status_engine.record_detection_event if merged
    record_fn = _load_record_detection_fn()
    external_succeeded = False
    if record_fn is not None:
        try:
            sig = inspect.signature(record_fn)
            params = list(sig.parameters.values())
            param_names = [p.name for p in params]
            has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params)

            call_result: Any = None
            if len(params) == 1 and param_names[0] in ("event", "detection", "payload", "detection_event"):
                call_result = record_fn(event)
            elif params and param_names[0] == "conn":
                ext_conn = database.get_connection()
                try:
                    if len(params) == 2:
                        call_result = record_fn(ext_conn, event)
                    else:
                        ext_kwargs = {
                            "source_id": source_id,
                            "brand_id": brand_id,
                            "kind": kind,
                            "value": clean_val,
                            "confidence": clean_conf,
                            "evidence_url": evidence_url,
                            "metadata": meta,
                        }
                        filtered = (
                            ext_kwargs
                            if has_var_kw
                            else {k: v for k, v in ext_kwargs.items() if k in param_names}
                        )
                        call_result = record_fn(ext_conn, **filtered)
                finally:
                    ext_conn.close()
            else:
                ext_kwargs = {
                    "id": event_id,
                    "source_id": source_id,
                    "brand_id": brand_id,
                    "brand_name": brand_name,
                    "kind": kind,
                    "value": clean_val,
                    "confidence": clean_conf,
                    "evidence_url": evidence_url,
                    "metadata": meta,
                }
                filtered = (
                    ext_kwargs
                    if has_var_kw
                    else {k: v for k, v in ext_kwargs.items() if k in param_names}
                )
                call_result = record_fn(**filtered)

            if inspect.isawaitable(call_result):
                call_result = await call_result

            if isinstance(call_result, dict) and isinstance(call_result.get("event"), dict):
                call_result = call_result["event"]

            if isinstance(call_result, DetectionEvent):
                event = call_result
                external_succeeded = True
            elif isinstance(call_result, dict) and call_result.get("id"):
                event = DetectionEvent(
                    id=str(call_result["id"]),
                    source_id=str(call_result.get("source_id", source_id)),
                    brand_id=str(call_result.get("brand_id", brand_id)),
                    brand_name=call_result.get("brand_name") or brand_name,
                    kind=call_result.get("kind", kind),
                    value=float(call_result.get("value", clean_val)),
                    confidence=float(call_result.get("confidence", clean_conf)),
                    evidence_url=call_result.get("evidence_url", evidence_url),
                    metadata=call_result.get("metadata") or meta,
                    created_at=_parse_datetime(call_result.get("created_at")),
                )
                external_succeeded = True
            else:
                external_succeeded = True
        except Exception as exc:
            logger.debug("status_engine.record_detection_event fallback: %s", exc)
            external_succeeded = False

    # Verify persistence in SQLite (or perform standalone persistence if needed)
    conn = database.get_connection()
    try:
        exists = None
        if external_succeeded:
            exists = conn.execute(
                "SELECT id FROM detection_events WHERE id = ?", (event.id,)
            ).fetchone()
        if exists is None:
            _persist_detection_standalone(conn, event)
    finally:
        conn.close()

    await broadcaster.broadcast("cv.detection", event.model_dump(mode="json"))
    return event


# ---------------------------------------------------------------------------
# Live Event Simulator Background Loop (4s tick, strictly SQLite brands only)
# ---------------------------------------------------------------------------

SIMULATOR_CHANNELS: list[dict[str, Any]] = [
    {
        "id": "sim_cctv_main",
        "name": "Main Stage CCTV Cam #1",
        "source_type": "cctv",
        "url": "rtsp://venue.local/stage-cam-1",
        "fps": 2.0,
    },
    {
        "id": "sim_yt_live",
        "name": "SPONSURF Official YouTube Live",
        "source_type": "youtube_live",
        "url": "https://www.youtube.com/watch?v=sponsurf_live_2026",
        "fps": 1.0,
    },
    {
        "id": "sim_social_feed",
        "name": "Event Social Media Monitor",
        "source_type": "social_post",
        "url": "https://instagram.com/sponsurf.live",
        "fps": 0.5,
    },
    {
        "id": "sim_tiktok_tags",
        "name": "TikTok Hashtag & Tag Tracker",
        "source_type": "tiktok",
        "url": "https://www.tiktok.com/tag/sponsurf2026",
        "fps": 0.5,
    },
]


def _ensure_simulator_sources(state: SourceState = "live") -> list[MediaSource]:
    conn = database.get_connection()
    sources: list[MediaSource] = []
    try:
        for ch in SIMULATOR_CHANNELS:
            src = _ensure_source(
                conn=conn,
                source_id=ch["id"],
                name=ch["name"],
                source_type=ch["source_type"],
                url=ch["url"],
                state=state,
                fps=ch["fps"],
            )
            sources.append(src)
    finally:
        conn.close()
    return sources


async def _simulator_loop() -> None:
    sim = _simulator()
    tick_idx = 0
    try:
        # Short initial delay so UI immediately sees activity on Start
        await asyncio.sleep(0.7)
        while sim.running:
            conn = database.get_connection()
            try:
                brands = _load_brands(conn)
            finally:
                conn.close()

            if brands:
                brand = brands[tick_idx % len(brands)]
                ch = SIMULATOR_CHANNELS[tick_idx % len(SIMULATOR_CHANNELS)]
                source_type: SourceType = ch["source_type"]
                source_id: str = ch["id"]
                source_name: str = ch["name"]

                # Ensure simulator source row exists and refresh last_checked_at
                conn = database.get_connection()
                try:
                    _ensure_source(
                        conn=conn,
                        source_id=source_id,
                        name=source_name,
                        source_type=source_type,
                        url=ch["url"],
                        state="live",
                        fps=ch["fps"],
                    )
                finally:
                    conn.close()

                b_name = brand["name"]
                kw_list = brand.get("keywords") or []
                sample_kw = kw_list[0] if kw_list else f"#{re.sub(r'[^a-zA-Z0-9]+', '', b_name)}"

                kind: DetectionKind
                value: float
                confidence: float
                excerpt: str

                if source_type == "cctv":
                    if (tick_idx // len(SIMULATOR_CHANNELS)) % 2 == 0:
                        kind = "logo_screentime"
                        value = round(random.uniform(3.0, 8.5), 1)
                        confidence = round(random.uniform(0.82, 0.97), 2)
                        excerpt = f"LED backdrop & banner lock on {b_name} ({value:.1f}s continuous)"
                    else:
                        kind = "stand_people"
                        value = float(random.randint(6, 26))
                        confidence = round(random.uniform(0.81, 0.95), 2)
                        excerpt = f"Active crowd cluster of {int(value)} attendees at {b_name} booth"
                elif source_type == "youtube_live":
                    if (tick_idx // len(SIMULATOR_CHANNELS)) % 3 == 2:
                        kind = "logo_screentime"
                        value = round(random.uniform(4.0, 11.0), 1)
                        confidence = round(random.uniform(0.84, 0.96), 2)
                        excerpt = f"Livestream lower-third overlay displaying {b_name}"
                    else:
                        kind = "audio_shoutout"
                        value = 1.0
                        confidence = round(random.uniform(0.86, 0.98), 2)
                        excerpt = f'Host transcript: "Huge thanks to our partner {b_name} ({sample_kw})!"'
                elif source_type == "social_post":
                    kind = "social_mention"
                    value = 1.0
                    confidence = round(random.uniform(0.88, 0.99), 2)
                    excerpt = f"Event recap carousel tagging {b_name} · {sample_kw} #SPONSURF"
                else:
                    kind = "social_mention"
                    value = 1.0
                    confidence = round(random.uniform(0.84, 0.97), 2)
                    excerpt = f"TikTok clip featuring {b_name} activation booth · {sample_kw}"

                evidence_url = _generate_card_evidence(
                    source_type=source_type,
                    source_name=source_name,
                    brand_name=b_name,
                    kind=kind,
                    value=value,
                    confidence=confidence,
                    excerpt=excerpt,
                )

                await _record_and_broadcast_detection(
                    source_id=source_id,
                    brand_id=brand["id"],
                    brand_name=b_name,
                    kind=kind,
                    value=value,
                    confidence=confidence,
                    evidence_url=evidence_url,
                    metadata={
                        "simulated": True,
                        "source_name": source_name,
                        "source_type": source_type,
                        "excerpt": excerpt,
                        "tick": sim.ticks + 1,
                    },
                )
                sim.ticks += 1
                tick_idx += 1

            await asyncio.sleep(4.0)
    except asyncio.CancelledError:
        pass
    except Exception as exc:
        logger.exception("Simulator loop crashed: %s", exc)
    finally:
        sim.running = False


# ---------------------------------------------------------------------------
# REST API Endpoints
# ---------------------------------------------------------------------------


@router.get("/status")
async def cv_module_status() -> dict[str, Any]:
    sim = _simulator()
    conn = database.get_connection()
    try:
        sources_count = int(
            conn.execute("SELECT COUNT(*) AS c FROM media_sources").fetchone()["c"]
        )
        active_count = int(
            conn.execute(
                "SELECT COUNT(*) AS c FROM media_sources WHERE state = 'live'"
            ).fetchone()["c"]
        )
        detection_count = int(
            conn.execute("SELECT COUNT(*) AS c FROM detection_events").fetchone()["c"]
        )
        brands_count = int(
            conn.execute("SELECT COUNT(*) AS c FROM brands").fetchone()["c"]
        )
    finally:
        conn.close()

    return {
        "module": "computer-vision",
        "ready": True,
        "sources_count": sources_count,
        "active_count": active_count,
        "detection_count": detection_count,
        "brands_count": brands_count,
        "simulator_running": bool(
            sim.running and sim.task is not None and not sim.task.done()
        ),
        "simulator_ticks": sim.ticks,
        "engine_mode": _engine_mode_label(),
        "supported_sources": SUPPORTED_SOURCES,
    }


@router.get("/sources", response_model=list[MediaSource])
async def list_sources(
    source_type: Optional[SourceType] = Query(default=None),
    type_filter: Optional[SourceType] = Query(default=None, alias="type"),
) -> list[MediaSource]:
    chosen_type = source_type or type_filter
    conn = database.get_connection()
    try:
        if chosen_type:
            rows = conn.execute(
                f"""
                {_SOURCE_SELECT_SQL}
                WHERE ms.source_type = ?
                ORDER BY
                    CASE ms.state WHEN 'live' THEN 0 WHEN 'idle' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,
                    ms.last_checked_at DESC,
                    ms.name ASC
                """,
                (chosen_type,),
            ).fetchall()
        else:
            rows = conn.execute(
                f"""
                {_SOURCE_SELECT_SQL}
                ORDER BY
                    CASE ms.state WHEN 'live' THEN 0 WHEN 'idle' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END,
                    ms.last_checked_at DESC,
                    ms.name ASC
                """
            ).fetchall()
        return [_row_to_source(r) for r in rows]
    finally:
        conn.close()


@router.get("/sources/quota")
async def camera_quota():
    conn = database.get_connection()
    try:
        return quota(conn)
    finally:
        conn.close()


@router.get("/sources/{source_id}", response_model=MediaSource)
async def get_source(source_id: str) -> MediaSource:
    conn = database.get_connection()
    try:
        source = _fetch_source(conn, source_id)
        if source is None:
            raise HTTPException(status_code=404, detail="Media source not found")
        return source
    finally:
        conn.close()


class StreamTestRequest(BaseModel):
    url: str


@router.post("/sources/test-stream", response_model=stream_worker.StreamProbe)
async def test_stream(payload: StreamTestRequest):
    return await stream_worker.probe(payload.url)


@router.get("/sources/{source_id}/stream")
async def stream_source(source_id: str):
    source = await get_source(source_id)
    worker = stream_worker.get_worker(source.id)
    if worker is None:
        raise HTTPException(status_code=409, detail="Source is not a live remote stream")
    return StreamingResponse(
        worker.multipart(), media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.get("/sources/{source_id}/frame.jpg")
async def stream_source_frame(source_id: str):
    source = await get_source(source_id)
    worker = stream_worker.get_worker(source.id)
    if worker is None:
        raise HTTPException(status_code=409, detail="Source is not a live remote stream")
    jpeg = worker.latest
    if jpeg is None:
        return Response(status_code=204, headers={"Cache-Control": "no-store"})
    return Response(
        content=jpeg,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/sources/{source_id}/telemetry")
async def source_telemetry(source_id: str) -> dict[str, Any]:
    source = await get_source(source_id)
    telemetry = stream_worker.get_telemetry(source.id)
    if telemetry is None:
        return {
            "source_id": source.id,
            "role": source.role,
            "active": False,
            "connected": False,
            "frames_analyzed": 0,
            "last_frame_at": None,
            "people_count": 0,
            "inside_perimeter": 0,
            "counted_visitors": 0,
            "avg_dwell_sec": 0.0,
            "ocr_texts": [],
            "detections_count": 0,
            "recent_brands": [],
        }
    return {"active": True, **telemetry}


@router.post("/sources", response_model=MediaSource, status_code=201)
async def create_source(payload: MediaSourceCreate) -> MediaSource:
    conn = database.get_connection()
    try:
        clean_desc = (payload.description or "").strip()
        initial_state: SourceState = payload.state or "idle"
        if initial_state != "live":
            admit(conn, source_type=payload.source_type)
        source = _ensure_source(
            conn=conn,
            source_id=None,
            name=payload.name.strip() or f"{payload.source_type} source",
            source_type=payload.source_type,
            url=payload.url.strip() if payload.url else None,
            state=initial_state,
            fps=payload.fps,
            description=clean_desc,
            role=payload.role,
            webrtc_url=payload.webrtc_url,
            mjpeg_url=payload.mjpeg_url,
        )
        clean_brand_id = payload.brand_id.strip() if payload.brand_id else ""
        if clean_brand_id:
            brand_row = conn.execute(
                "SELECT id FROM brands WHERE id = ?", (clean_brand_id,)
            ).fetchone()
            if brand_row is not None:
                conn.execute(
                    "INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    (clean_brand_id, source.id),
                )
                conn.commit()
                refreshed = _fetch_source(conn, source.id)
                if refreshed is not None:
                    source = refreshed
    finally:
        conn.close()

    stream_worker.sync(source)
    await broadcaster.broadcast("cv.source_created", source.model_dump(mode="json"))
    return source


async def _update_source_impl(source_id: str, payload: MediaSourceUpdate) -> MediaSource:
    conn = database.get_connection()
    try:
        lock_slots(conn)
        existing = conn.execute(
            "SELECT * FROM media_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Media source not found")
        prev_state = existing["state"]

        fields_set = payload.model_fields_set
        updates: list[str] = []
        params: list[Any] = []
        now_iso = _utc_now_iso()

        if "name" in fields_set and payload.name is not None:
            clean_name = payload.name.strip()
            if clean_name:
                updates.append("name = ?")
                params.append(clean_name)

        if "description" in fields_set:
            clean_desc = (payload.description or "").strip()
            updates.append("description = ?")
            params.append(clean_desc)

        for field in ("role", "webrtc_url", "mjpeg_url"):
            if field in fields_set:
                updates.append(f"{field} = ?")
                params.append(getattr(payload, field))

        if "url" in fields_set:
            clean_url = payload.url.strip() if payload.url else None
            updates.append("url = ?")
            params.append(clean_url)

        if (payload.state or existing["state"]) == "live" and fields_set & {"url", "state"}:
            admit(conn, source_id=source_id, target_url=clean_url if "url" in fields_set else existing["url"])

        if "state" in fields_set and payload.state is not None:
            updates.append("state = ?")
            params.append(payload.state)
            updates.append("last_checked_at = ?")
            params.append(now_iso)

        if updates:
            params.append(source_id)
            conn.execute(
                f"UPDATE media_sources SET {', '.join(updates)} WHERE id = ?",
                tuple(params),
            )

        if "brand_id" in fields_set:
            clean_brand_id = payload.brand_id.strip() if payload.brand_id else None
            conn.execute("DELETE FROM brand_sources WHERE source_id = ?", (source_id,))
            if clean_brand_id:
                brand_row = conn.execute(
                    "SELECT id FROM brands WHERE id = ?", (clean_brand_id,)
                ).fetchone()
                if brand_row is None:
                    raise HTTPException(status_code=404, detail="Brand not found")
                conn.execute(
                    "INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    (clean_brand_id, source_id),
                )
            try:
                conn.execute(
                    "UPDATE venue_cameras SET brand_id = ?, updated_at = ? WHERE source_id = ?",
                    (clean_brand_id, now_iso, source_id),
                )
            except Exception:
                pass

        if "name" in fields_set and payload.name is not None and payload.name.strip():
            try:
                conn.execute(
                    "UPDATE venue_cameras SET name = ?, updated_at = ? WHERE source_id = ?",
                    (payload.name.strip(), now_iso, source_id),
                )
            except Exception:
                pass

        conn.commit()
        source = _fetch_source(conn, source_id)
        assert source is not None
    finally:
        conn.close()

    stream_worker.sync(source)
    if prev_state == "live" and source.state == "error":
        await asyncio.to_thread(
            status_engine.notify_camera_offline,
            source.id,
            source.name,
            reason="state_changed",
            state=source.state,
            brand_id=source.brand_id,
        )
    await broadcaster.broadcast("cv.source_updated", source.model_dump(mode="json"))
    return source


@router.put("/sources/{source_id}", response_model=MediaSource)
async def put_source(source_id: str, payload: MediaSourceUpdate) -> MediaSource:
    return await _update_source_impl(source_id, payload)


@router.patch("/sources/{source_id}", response_model=MediaSource)
async def patch_source(source_id: str, payload: MediaSourceUpdate) -> MediaSource:
    return await _update_source_impl(source_id, payload)


@router.delete("/sources/{source_id}")
async def delete_source(source_id: str) -> dict[str, Any]:
    conn = database.get_connection()
    try:
        lock_slots(conn)
        existing = conn.execute(
            "SELECT id FROM media_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Media source not found")
        conn.execute("DELETE FROM brand_sources WHERE source_id = ?", (source_id,))
        conn.execute("DELETE FROM media_sources WHERE id = ?", (source_id,))
        conn.commit()
    finally:
        conn.close()

    stream_worker.stop(source_id)
    await broadcaster.broadcast("cv.source_deleted", {"source_id": source_id})
    return {"deleted": True, "id": source_id}


@router.patch("/sources/{source_id}/state", response_model=MediaSource)
async def update_source_state(
    source_id: str,
    payload: SourceStateUpdate,
) -> MediaSource:
    conn = database.get_connection()
    try:
        lock_slots(conn)
        existing = conn.execute(
            "SELECT * FROM media_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Media source not found")
        prev_state = existing["state"]

        now_iso = _utc_now_iso()
        if payload.state == "live":
            admit(conn, source_id=source_id)
        if payload.fps is not None:
            conn.execute(
                "UPDATE media_sources SET state = ?, fps = ?, last_checked_at = ? WHERE id = ?",
                (payload.state, payload.fps, now_iso, source_id),
            )
        else:
            conn.execute(
                "UPDATE media_sources SET state = ?, last_checked_at = ? WHERE id = ?",
                (payload.state, now_iso, source_id),
            )
        conn.commit()
        source = _fetch_source(conn, source_id)
        assert source is not None
    finally:
        conn.close()

    if payload.state != "live":
        try:
            from cv_engine import dwell_tracker  # type: ignore

            dwell_tracker.tracker.reset_source(source_id)
        except Exception:
            pass

    stream_worker.sync(source)
    if prev_state == "live" and source.state == "error":
        await asyncio.to_thread(
            status_engine.notify_camera_offline,
            source.id,
            source.name,
            reason="state_changed",
            state=source.state,
            brand_id=source.brand_id,
        )
    await broadcaster.broadcast("cv.source_updated", source.model_dump(mode="json"))
    return source


@router.put("/sources/{source_id}/perimeter", response_model=MediaSource)
async def update_source_perimeter(
    source_id: str,
    payload: SourcePerimeterUpdate,
) -> MediaSource:
    database.init_db()
    conn = database.get_connection()
    try:
        existing = conn.execute(
            "SELECT * FROM media_sources WHERE id = ?", (source_id,)
        ).fetchone()
        if existing is None:
            # Allow saving perimeter for default webcam source before first frame
            if source_id == "src_webcam_live":
                _ensure_source(
                    conn=conn,
                    source_id=source_id,
                    name="Main Stage Webcam",
                    source_type="cctv",
                    url="webcam://local-browser",
                    state="live",
                    fps=1.0,
                )
                existing = conn.execute(
                    "SELECT * FROM media_sources WHERE id = ?", (source_id,)
                ).fetchone()
            else:
                raise HTTPException(status_code=404, detail="Media source not found")

        current = _row_to_source(existing)
        new_perimeter = _parse_perimeter(payload.perimeter) if payload.perimeter is not None else current.perimeter
        new_min_dwell = _parse_min_dwell(payload.min_dwell_sec) if payload.min_dwell_sec is not None else current.min_dwell_sec

        conn.execute(
            "UPDATE media_sources SET perimeter_json = ?, min_dwell_sec = ? WHERE id = ?",
            (json.dumps(new_perimeter), new_min_dwell, source_id),
        )
        conn.commit()
        source = _fetch_source(conn, source_id)
        assert source is not None
    finally:
        conn.close()

    stream_worker.sync(source)
    await broadcaster.broadcast("cv.source_updated", source.model_dump(mode="json"))
    return source


@router.post("/sources/{source_id}/reset-tracks")
async def reset_source_tracks(source_id: str) -> dict[str, Any]:
    try:
        from cv_engine import dwell_tracker  # type: ignore

        dwell_tracker.tracker.reset_source(source_id)
    except Exception:
        pass
    return {"source_id": source_id, "reset": True}


@router.post("/analyze-frame")
async def analyze_frame(
    file: UploadFile = File(...),
    source_id: Optional[str] = Form(default=None),
    source_id_query: Optional[str] = Query(default=None, alias="source_id"),
    source_name: Optional[str] = Form(default=None),
    brand_id: Optional[str] = Form(default=None),
    caption: Optional[str] = Form(default=None),
    frame_interval_sec: float = Form(default=1.5),
    perimeter_enabled: bool = Form(default=True),
    detect_logos: bool = Form(default=True),
    channel_id: Optional[str] = Form(default=None),
    video_timestamp_sec: Optional[int] = Form(default=None),
    livestream_url: Optional[str] = Form(default=None),
) -> dict[str, Any]:
    frame_bytes = await file.read()
    if not frame_bytes:
        raise HTTPException(status_code=400, detail="Empty frame payload")

    resolved_source_id = source_id or source_id_query or "src_webcam_live"
    conn = database.get_connection()
    try:
        existing = _fetch_source(conn, resolved_source_id)
        if existing is not None and existing.state != "live":
            return {
                "source_id": existing.id,
                "source": existing.model_dump(mode="json"),
                "boxes": [],
                "people_count": 0,
                "tracked_people": [],
                "in_perimeter_count": 0,
                "counted_attendees": 0,
                "detections": [],
                "evidence_url": None,
                "perimeter_enabled": bool(perimeter_enabled),
                "cv_paused_inactive": True,
                "message": "Camera is turned off in Active Sources. Turn it ON to enable CV and people counting.",
            }
        source = _ensure_source(
            conn=conn,
            source_id=resolved_source_id,
            name=(source_name or "").strip() or "Live Webcam CCTV Feed",
            source_type="youtube_live" if channel_id else "cctv",
            url=livestream_url or "webcam://local-browser",
            state="live",
            fps=round(1.0 / max(0.1, frame_interval_sec), 2),
        )
        brands = _load_brands(conn)
    finally:
        conn.close()

    boxes: list[dict[str, Any]] = []
    people_count = 0
    created_events: list[DetectionEvent] = []
    evidence_url: Optional[str] = None

    if not brands:
        return {
            "source_id": source.id,
            "source": source.model_dump(mode="json"),
            "boxes": [],
            "people_count": 0,
            "detections": [],
            "evidence_url": None,
            "perimeter_enabled": bool(perimeter_enabled),
            "message": "No partner brands registered yet. Add brands in /status to enable CV detections.",
        }

    brand_by_id = {b["id"]: b for b in brands}
    perimeter_active = (
        bool(perimeter_enabled)
        and isinstance(source.perimeter, list)
        and len(source.perimeter) >= 3
    )

    # 1) Prefer cv_engine.detector once merged (or fast YOLO-only tracking path when detect_logos=False)
    ext_result = None
    if not detect_logos:
        if cv2 is not None and np is not None:
            try:
                from cv_engine import people as people_mod  # type: ignore

                arr = np.frombuffer(frame_bytes, dtype=np.uint8)
                img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                if img_bgr is not None:
                    fh = max(1.0, float(img_bgr.shape[0]))
                    fw = max(1.0, float(img_bgr.shape[1]))
                    for pbox in people_mod.detect_people(img_bgr):
                        px = float(pbox.get("x", 0.0))
                        py = float(pbox.get("y", 0.0))
                        pw = float(pbox.get("w", 0.0))
                        ph = float(pbox.get("h", 0.0))
                        if pw <= 0 or ph <= 0:
                            continue
                        boxes.append(
                            {
                                "label": "person",
                                "kind": "person",
                                "confidence": float(pbox.get("confidence", 0.7)),
                                "bbox": [px / fw, py / fh, pw / fw, ph / fh],
                                "hist": pbox.get("hist"),
                            }
                        )
                    people_count = len(boxes)
            except Exception as exc:
                logger.debug("Fast-path detect_people failed: %s", exc)
    else:
        ext_result = await _run_external_detector(frame_bytes, brands, source.id, stand_brand_id=brand_id)
    if ext_result is not None:
        frame_size = (ext_result.get("engine_info") or {}).get("frame_size") or {}
        fw = max(1.0, float(frame_size.get("width") or 0))
        fh = max(1.0, float(frame_size.get("height") or 0))
        ext_boxes = ext_result.get("boxes")
        normalized_ext_boxes: list[dict[str, Any]] = []
        if isinstance(ext_boxes, list):
            for raw_box in ext_boxes:
                if not isinstance(raw_box, dict):
                    continue
                normalized_ext_boxes.append(_normalize_detector_box(raw_box, fw, fh))

        boxes, suppressed_brand_ids = _filter_boxes_by_perimeter(
            normalized_ext_boxes,
            source.perimeter,
            apply_filter=perimeter_active,
        )
        people_count = int(ext_result.get("people_count", 0) or 0)
        ext_detections = ext_result.get("detections") or []
        if not normalized_ext_boxes and isinstance(ext_detections, list):
            det_boxes: list[dict[str, Any]] = []
            for item in ext_detections:
                if isinstance(item, dict) and isinstance(item.get("bbox"), list) and len(item["bbox"]) == 4:
                    b_id = item.get("brand_id")
                    b_name = brand_by_id[b_id]["name"] if b_id in brand_by_id else item.get("brand_name")
                    det_boxes.append(
                        {
                            "label": b_name or item.get("label") or "MATCH",
                            "kind": item.get("kind", "logo_screentime"),
                            "brand_id": b_id,
                            "brand_name": b_name,
                            "confidence": float(item.get("confidence", 0.8)),
                            "bbox": item["bbox"],
                        }
                    )
            boxes, suppressed_brand_ids = _filter_boxes_by_perimeter(
                det_boxes,
                source.perimeter,
                apply_filter=perimeter_active,
            )

        filtered_ext_detections: list[dict[str, Any]] = []
        if isinstance(ext_detections, list):
            for item in ext_detections:
                if not isinstance(item, dict):
                    continue
                if item.get("kind") == "stand_people":
                    # Stand visitors are counted via perimeter dwell-time tracking below
                    continue
                b_id = item.get("brand_id")
                if not b_id or b_id not in brand_by_id:
                    continue
                if perimeter_active and item.get("kind", "logo_screentime") == "logo_screentime":
                    if b_id in suppressed_brand_ids or _box_inside_perimeter(item.get("bbox"), source.perimeter):
                        continue
                filtered_ext_detections.append(item)

        if filtered_ext_detections:
            evidence_url = ext_result.get("evidence_url") or _save_annotated_frame_evidence(
                frame_bytes, boxes, banner_label=source.name.upper()[:28]
            )
            for item in filtered_ext_detections:
                b_id = item.get("brand_id")
                assert b_id is not None
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=b_id,
                    brand_name=brand_by_id[b_id]["name"],
                    kind=item.get("kind", "logo_screentime"),
                    value=float(item.get("value", frame_interval_sec)),
                    confidence=float(item.get("confidence", 0.8)),
                    evidence_url=item.get("evidence_url") or evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source.source_type,
                        "engine": "cv_engine.detector",
                        **(item.get("metadata") or {}),
                    },
                )
                created_events.append(ev)

        # Queue uncertain recognitions into human-in-the-loop Self-Improvement review queue
        ext_uncertain = ext_result.get("uncertain") or []
        if isinstance(ext_uncertain, list) and ext_uncertain:
            try:
                from routers.learning import queue_uncertain_review  # type: ignore

                valid_uncertain: list[dict[str, Any]] = []
                review_boxes: list[dict[str, Any]] = []
                for uitem in ext_uncertain:
                    if not isinstance(uitem, dict):
                        continue
                    ub_id = uitem.get("brand_id")
                    if not ub_id or ub_id not in brand_by_id:
                        continue
                    if (
                        perimeter_active
                        and uitem.get("kind", "logo_screentime") not in ("person", "stand_people")
                        and _box_inside_perimeter(uitem.get("bbox"), source.perimeter)
                    ):
                        continue
                    valid_uncertain.append(uitem)
                    ubbox = uitem.get("bbox")
                    if isinstance(ubbox, (list, tuple)) and len(ubbox) == 4:
                        review_boxes.append(
                            {
                                "label": f"? {brand_by_id[ub_id]['name']}",
                                "kind": uitem.get("kind", "logo_screentime"),
                                "confidence": float(uitem.get("confidence", 0.55)),
                                "bbox": list(ubbox),
                            }
                        )

                if valid_uncertain:
                    review_evidence_url = _save_review_full_snapshot(
                        frame_bytes,
                        boxes=review_boxes or boxes,
                        banner_label=f"UNCERTAIN REVIEW // {source.name.upper()[:20]}",
                    )
                    for uitem in valid_uncertain:
                        ub_id = uitem["brand_id"]
                        await queue_uncertain_review(
                            source_id=source.id,
                            source_name=source.name,
                            brand_id=ub_id,
                            brand_name=brand_by_id[ub_id]["name"],
                            kind=uitem.get("kind", "logo_screentime"),
                            value=float(uitem.get("value", frame_interval_sec)),
                            confidence=float(uitem.get("confidence", 0.55)),
                            method=str(uitem.get("method", "orb")),
                            matched_text=uitem.get("matched_text"),
                            bbox=uitem.get("bbox"),
                            crop_url=uitem.get("crop_url"),
                            evidence_url=review_evidence_url or uitem.get("evidence_url") or ext_result.get("evidence_url"),
                        )
            except Exception as exc:
                logger.debug("Skipping uncertain review enqueue: %s", exc)

    # 2) Standalone OpenCV ORB + Haar analysis when external detector did not run
    if detect_logos and ext_result is None:
        img_bgr = None
        if cv2 is not None and np is not None:
            arr = np.frombuffer(frame_bytes, dtype=np.uint8)
            img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)

        analysis = _analyze_cv_image(img_bgr, brands)
        raw_boxes = analysis["boxes"]
        people_count = int(analysis["people_count"])
        raw_logo_hits = analysis["logo_hits"]
        if perimeter_active:
            logo_hits = [
                hit
                for hit in raw_logo_hits
                if not _box_inside_perimeter(hit.get("bbox"), source.perimeter)
            ]
            boxes, _ = _filter_boxes_by_perimeter(
                raw_boxes,
                source.perimeter,
                apply_filter=True,
            )
        else:
            logo_hits = raw_logo_hits
            boxes = raw_boxes

        # Optional caption match
        caption_hits = _match_brands_in_text(caption or "", brands)

        should_save_evidence = bool(logo_hits or caption_hits or (people_count > 0 and brand_id in brand_by_id))
        if should_save_evidence:
            evidence_url = _save_annotated_frame_evidence(
                frame_bytes, boxes, banner_label=source.name.upper()[:28]
            )

        matched_brand_ids: set[str] = set()
        for hit in logo_hits:
            b = hit["brand"]
            matched_brand_ids.add(b["id"])
            ev = await _record_and_broadcast_detection(
                source_id=source.id,
                brand_id=b["id"],
                brand_name=b["name"],
                kind="logo_screentime",
                value=max(0.5, float(frame_interval_sec)),
                confidence=float(hit["confidence"]),
                evidence_url=evidence_url,
                metadata={
                    "source_name": source.name,
                    "source_type": "cctv",
                    "bbox": hit["bbox"],
                    "orb_matches": hit["good_matches"],
                    "engine": "standalone-orb",
                },
            )
            created_events.append(ev)

        for chit in caption_hits:
            b = chit["brand"]
            if b["id"] in matched_brand_ids:
                continue
            matched_brand_ids.add(b["id"])
            ev = await _record_and_broadcast_detection(
                source_id=source.id,
                brand_id=b["id"],
                brand_name=b["name"],
                kind="logo_screentime",
                value=max(0.5, float(frame_interval_sec)),
                confidence=float(chit["confidence"]),
                evidence_url=evidence_url,
                metadata={
                    "source_name": source.name,
                    "source_type": "cctv",
                    "matched_terms": chit["matched_terms"],
                    "excerpt": (caption or "")[:180],
                },
            )
            created_events.append(ev)

        # Record stand_people if people are visible at an assigned stand brand or alongside a logo hit
        stand_brand = None
        if brand_id and brand_id in brand_by_id:
            stand_brand = brand_by_id[brand_id]
        elif logo_hits:
            stand_brand = logo_hits[0]["brand"]

        if people_count > 0 and stand_brand is not None:
            for box in boxes:
                if box.get("kind") == "stand_people":
                    box["brand_id"] = stand_brand["id"]
                    box["brand_name"] = stand_brand["name"]
                    box["label"] = f"{stand_brand['name']} STAND"
            if evidence_url is None:
                evidence_url = _save_annotated_frame_evidence(
                    frame_bytes, boxes, banner_label=source.name.upper()[:28]
                )
            ev = await _record_and_broadcast_detection(
                source_id=source.id,
                brand_id=stand_brand["id"],
                brand_name=stand_brand["name"],
                kind="stand_people",
                value=float(people_count),
                confidence=0.86,
                evidence_url=evidence_url,
                metadata={
                    "source_name": source.name,
                    "source_type": "cctv",
                    "people_detected": people_count,
                    "excerpt": f"Detected {people_count} attendee(s) in frame at {stand_brand['name']} stand",
                },
            )
            created_events.append(ev)

    # 3) Perimeter + Minimum Dwell-Time Attendee Tracking (5s / 15s / 30s)
    tracked_people: list[dict[str, Any]] = []
    in_perimeter_count = 0
    counted_attendees_total = 0
    person_boxes_norm = [
        {
            "bbox": b["bbox"],
            "confidence": float(b.get("confidence", 0.7)),
            "hist": b.get("hist"),
        }
        for b in boxes
        if b.get("kind") in ("person", "stand_people")
        and isinstance(b.get("bbox"), (list, tuple))
        and len(b["bbox"]) == 4
    ]
    try:
        from cv_engine import dwell_tracker  # type: ignore

        dwell_res = dwell_tracker.tracker.update(
            source_id=source.id,
            person_boxes=person_boxes_norm,
            perimeter=source.perimeter,
            min_dwell_sec=source.min_dwell_sec,
            dt_sec=max(0.25, float(frame_interval_sec)),
            perimeter_enabled=bool(perimeter_enabled),
        )
        tracked_people = dwell_res.get("tracked_people", [])
        in_perimeter_count = int(dwell_res.get("in_perimeter_count", 0))
        counted_attendees_total = int(dwell_res.get("counted_attendees_total", 0))
        newly_counted = int(dwell_res.get("newly_counted", 0))

        if perimeter_enabled and newly_counted > 0:
            # Resolve target stand brand: explicit brand_id -> brand_sources assignment -> logo hit -> single brand
            target_brand = brand_by_id.get(brand_id) if brand_id else None
            if target_brand is None:
                c_b = database.get_connection()
                try:
                    bs_row = c_b.execute(
                        "SELECT brand_id FROM brand_sources WHERE source_id = ? ORDER BY created_at ASC LIMIT 1",
                        (source.id,),
                    ).fetchone()
                    if bs_row and bs_row["brand_id"] in brand_by_id:
                        target_brand = brand_by_id[bs_row["brand_id"]]
                finally:
                    c_b.close()
            if target_brand is None:
                logo_ev = next((e for e in created_events if e.kind == "logo_screentime" and e.brand_id in brand_by_id), None)
                if logo_ev is not None:
                    target_brand = brand_by_id[logo_ev.brand_id]
            if target_brand is None and len(brands) == 1:
                target_brand = brands[0]

            if target_brand is not None:
                if evidence_url is None:
                    evidence_url = _save_annotated_frame_evidence(
                        frame_bytes, boxes, banner_label=source.name.upper()[:28]
                    )
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=target_brand["id"],
                    brand_name=target_brand["name"],
                    kind="stand_people",
                    value=float(newly_counted),
                    confidence=0.90,
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source.source_type,
                        "min_dwell_sec": source.min_dwell_sec,
                        "in_perimeter_count": in_perimeter_count,
                        "engine": "dwell_tracker",
                    },
                )
                created_events.append(ev)
    except Exception as exc:
        logger.debug("Dwell tracker skipped: %s", exc)

    if channel_id:
        logo_hits = [e for e in created_events if e.kind == "logo_screentime" and e.brand_id]
        if logo_hits:
            sec = max(0, int(video_timestamp_sec or 0))
            ts_label = f"{sec // 60:02d}:{sec % 60:02d}"
            base_url = livestream_url or source.url or ""
            ts_url = f"{base_url}#t={sec}" if base_url else ""
            ts_saved = 0
            c_ts = database.get_connection()
            try:
                now_iso = _utc_now_iso()
                for ev in logo_hits:
                    dup = c_ts.execute(
                        """
                        SELECT 1 FROM livestream_timestamps
                        WHERE brand_id = ? AND channel_id = ? AND ABS(timestamp_sec - ?) <= 3
                        LIMIT 1
                        """,
                        (ev.brand_id, channel_id, sec),
                    ).fetchone()
                    if dup is not None:
                        continue
                    c_ts.execute(
                        """
                        INSERT INTO livestream_timestamps
                          (id, brand_id, channel_id, source_id, livestream_title, livestream_url,
                           timestamp_sec, timestamp_label, method, confidence, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'visual_logo', ?, ?)
                        """,
                        (
                            f"ts_{uuid.uuid4().hex[:12]}",
                            ev.brand_id,
                            channel_id,
                            source.id,
                            source.name,
                            ts_url,
                            sec,
                            ts_label,
                            float(ev.confidence),
                            now_iso,
                        ),
                    )
                    ts_saved += 1
                if ts_saved:
                    c_ts.commit()
            finally:
                c_ts.close()
            if ts_saved:
                await broadcaster.broadcast(
                    "channels.scan_completed",
                    {"channel_id": channel_id, "livestream_timestamps_added": ts_saved},
                )

    return {
        "source_id": source.id,
        "source": source.model_dump(mode="json"),
        "boxes": boxes,
        "people_count": people_count,
        "tracked_people": tracked_people,
        "in_perimeter_count": in_perimeter_count,
        "counted_attendees_total": counted_attendees_total,
        "perimeter": source.perimeter,
        "perimeter_enabled": bool(perimeter_enabled),
        "min_dwell_sec": source.min_dwell_sec,
        "detections": [e.model_dump(mode="json") for e in created_events],
        "evidence_url": evidence_url,
        "message": (
            f"Recorded {len(created_events)} detection(s) ({in_perimeter_count} in perimeter, {counted_attendees_total} attendee(s) >= {source.min_dwell_sec}s)."
            if created_events
            else (
                f"Frame scanned ({people_count} person(s), {in_perimeter_count} in perimeter, min {source.min_dwell_sec}s)."
                if people_count
                else "Frame scanned — no sponsor match in current view."
            )
        ),
    }


@router.post("/upload-media")
async def upload_media(
    file: UploadFile = File(...),
    source_type: SourceType = Form(default="cctv"),
    name: Optional[str] = Form(default=None),
    caption: Optional[str] = Form(default=None),
) -> dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    safe_orig = _sanitize_filename(file.filename, fallback="media.bin")
    ext = Path(safe_orig).suffix.lower()
    if ext not in IMAGE_EXTENSIONS and ext not in VIDEO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format '{ext}'. Allowed: MP4, MOV, WEBM, AVI, MKV, JPG, PNG, WEBP.",
        )

    database.media_dir(database.UPLOADS_DIR).mkdir(parents=True, exist_ok=True)
    saved_filename = f"{uuid.uuid4().hex[:10]}_{safe_orig}"
    saved_path = database.media_dir(database.UPLOADS_DIR) / saved_filename
    saved_path.write_bytes(raw_bytes)
    upload_url = f"/media/uploads/{saved_filename}"

    source_label = (name or "").strip() or Path(safe_orig).stem
    conn = database.get_connection()
    try:
        source = _ensure_source(
            conn=conn,
            source_id=None,
            name=source_label,
            source_type=source_type,
            url=upload_url,
            state="live",
            fps=1.0,
        )
        brands = _load_brands(conn)
    finally:
        conn.close()

    await broadcaster.broadcast("cv.source_created", source.model_dump(mode="json"))

    if not brands:
        return {
            "source": source.model_dump(mode="json"),
            "upload_url": upload_url,
            "evidence_url": None,
            "frames_sampled": 0,
            "detections": [],
            "message": "Media uploaded, but 0 brands exist in SQLite. Add brands in /status first.",
        }

    created_events: list[DetectionEvent] = []
    evidence_url: Optional[str] = None
    frames_sampled = 0
    brand_by_id = {b["id"]: b for b in brands}
    cctv_perimeter_active = (
        source_type == "cctv"
        and isinstance(source.perimeter, list)
        and len(source.perimeter) >= 3
    )

    # 1) Prefer cv_engine.detector.analyze_video_file / analyze_frame (Apple Vision OCR + Human detection + Multi-template ORB)
    detector_mod = _load_detector_module()
    ext_handled = False
    if detector_mod is not None and ext in VIDEO_EXTENSIONS and hasattr(detector_mod, "analyze_video_file"):
        try:
            vid_res = detector_mod.analyze_video_file(
                str(saved_path),
                brands,
                source.id,
                sample_every_sec=1.5,
                max_frames=25,
                save_evidence=True,
                run_ocr=True,
            )
            if isinstance(vid_res, dict) and isinstance(vid_res.get("detections"), list):
                eng_info = vid_res.get("engine_info") or {}
                frames_sampled = int(eng_info.get("frames_sampled", 1) or 1)
                evidence_url = vid_res.get("evidence_url")
                vid_boxes_raw = vid_res.get("boxes")
                suppressed_brand_ids: set[str] = set()
                if isinstance(vid_boxes_raw, list):
                    frame_size = eng_info.get("frame_size") or {}
                    vfw = max(1.0, float(frame_size.get("width") or 0))
                    vfh = max(1.0, float(frame_size.get("height") or 0))
                    norm_vid_boxes = [
                        _normalize_detector_box(rb, vfw, vfh)
                        for rb in vid_boxes_raw
                        if isinstance(rb, dict)
                    ]
                    _, suppressed_brand_ids = _filter_boxes_by_perimeter(
                        norm_vid_boxes,
                        source.perimeter,
                        apply_filter=cctv_perimeter_active,
                    )
                for item in vid_res["detections"]:
                    if not isinstance(item, dict):
                        continue
                    b_id = item.get("brand_id")
                    if b_id not in brand_by_id:
                        continue
                    if cctv_perimeter_active and item.get("kind", "logo_screentime") == "logo_screentime":
                        if b_id in suppressed_brand_ids or _box_inside_perimeter(item.get("bbox"), source.perimeter):
                            continue
                    ev = await _record_and_broadcast_detection(
                        source_id=source.id,
                        brand_id=b_id,
                        brand_name=brand_by_id[b_id]["name"],
                        kind=item.get("kind", "logo_screentime"),
                        value=float(item.get("value", 1.5)),
                        confidence=float(item.get("confidence", 0.85)),
                        evidence_url=item.get("evidence_url") or evidence_url,
                        metadata={
                            "source_name": source.name,
                            "source_type": source_type,
                            "upload_url": upload_url,
                            "engine": "cv_engine.detector.analyze_video_file",
                            **(item.get("metadata") or {}),
                        },
                    )
                    created_events.append(ev)
                ext_handled = True
        except Exception as exc:
            logger.debug("cv_engine.detector.analyze_video_file fallback: %s", exc)

    # Try lazy cv_engine.media_ingest hook if merged
    media_ingest = _load_media_ingest_module() if not ext_handled else None
    if media_ingest is not None:
        for attr in ("ingest_media_file", "ingest_upload", "process_media", "ingest_video"):
            fn = getattr(media_ingest, attr, None)
            if not callable(fn):
                continue
            try:
                sig = inspect.signature(fn)
                pnames = set(sig.parameters.keys())
                has_vk = any(
                    p.kind == inspect.Parameter.VAR_KEYWORD
                    for p in sig.parameters.values()
                )
                kw: dict[str, Any] = {}
                if "source_type" in pnames or has_vk:
                    kw["source_type"] = source_type
                if "brands" in pnames or has_vk:
                    kw["brands"] = brands
                if "caption" in pnames or has_vk:
                    kw["caption"] = caption
                if "evidence_dir" in pnames or has_vk:
                    kw["evidence_dir"] = database.media_dir(database.EVIDENCE_DIR)
                res = fn(str(saved_path), **kw)
                if inspect.isawaitable(res):
                    res = await res
                if isinstance(res, dict) and isinstance(res.get("detections"), list):
                    frames_sampled = int(res.get("frames_sampled", 1) or 1)
                    evidence_url = res.get("evidence_url")
                    res_boxes_raw = res.get("boxes")
                    suppressed_brand_ids = set()
                    if isinstance(res_boxes_raw, list):
                        norm_res_boxes = [
                            _normalize_detector_box(rb, 1.0, 1.0)
                            for rb in res_boxes_raw
                            if isinstance(rb, dict)
                        ]
                        _, suppressed_brand_ids = _filter_boxes_by_perimeter(
                            norm_res_boxes,
                            source.perimeter,
                            apply_filter=cctv_perimeter_active,
                        )
                    for item in res["detections"]:
                        if not isinstance(item, dict):
                            continue
                        b_id = item.get("brand_id")
                        if b_id not in brand_by_id:
                            continue
                        if cctv_perimeter_active and item.get("kind", "logo_screentime") == "logo_screentime":
                            if b_id in suppressed_brand_ids or _box_inside_perimeter(item.get("bbox"), source.perimeter):
                                continue
                        ev = await _record_and_broadcast_detection(
                            source_id=source.id,
                            brand_id=b_id,
                            brand_name=brand_by_id[b_id]["name"],
                            kind=item.get("kind", "logo_screentime"),
                            value=float(item.get("value", 1.0)),
                            confidence=float(item.get("confidence", 0.85)),
                            evidence_url=item.get("evidence_url") or evidence_url,
                            metadata={
                                "source_name": source.name,
                                "source_type": source_type,
                                "upload_url": upload_url,
                                **(item.get("metadata") or {}),
                            },
                        )
                        created_events.append(ev)
                    ext_handled = True
                    break
            except Exception as exc:
                logger.debug("External cv_engine.media_ingest fallback: %s", exc)

    if not ext_handled:
        search_text = " ".join(
            part for part in [caption or "", name or "", safe_orig.replace("_", " ")] if part
        )
        kw_matches = _match_brands_in_text(search_text, brands)

        if ext in IMAGE_EXTENSIONS:
            frames_sampled = 1
            boxes: list[dict[str, Any]] = []
            logo_hits: list[dict[str, Any]] = []
            people_count = 0

            if cv2 is not None and np is not None:
                arr = np.frombuffer(raw_bytes, dtype=np.uint8)
                img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                analysis = _analyze_cv_image(img_bgr, brands)
                raw_boxes = analysis["boxes"]
                raw_logo_hits = analysis["logo_hits"]
                people_count = int(analysis["people_count"])
                if cctv_perimeter_active:
                    logo_hits = [
                        hit
                        for hit in raw_logo_hits
                        if not _box_inside_perimeter(hit.get("bbox"), source.perimeter)
                    ]
                    boxes, _ = _filter_boxes_by_perimeter(
                        raw_boxes,
                        source.perimeter,
                        apply_filter=True,
                    )
                else:
                    logo_hits = raw_logo_hits
                    boxes = raw_boxes

            evidence_url = _save_annotated_frame_evidence(
                raw_bytes, boxes, banner_label=f"{source_type.upper()} UPLOAD"
            )

            recorded_brands: set[str] = set()
            for hit in logo_hits:
                b = hit["brand"]
                recorded_brands.add(b["id"])
                kind: DetectionKind = (
                    "social_mention"
                    if source_type in ("social_post", "tiktok", "tagged_post")
                    else "logo_screentime"
                )
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=b["id"],
                    brand_name=b["name"],
                    kind=kind,
                    value=1.0 if kind == "social_mention" else 5.0,
                    confidence=float(hit["confidence"]),
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "bbox": hit["bbox"],
                        "excerpt": (caption or source.name)[:180],
                    },
                )
                created_events.append(ev)

            for m in kw_matches:
                b = m["brand"]
                if b["id"] in recorded_brands:
                    continue
                recorded_brands.add(b["id"])
                kind = (
                    "social_mention"
                    if source_type in ("social_post", "tiktok", "tagged_post")
                    else "logo_screentime"
                )
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=b["id"],
                    brand_name=b["name"],
                    kind=kind,
                    value=float(m["count"]) if kind == "social_mention" else 5.0,
                    confidence=float(m["confidence"]),
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "matched_terms": m["matched_terms"],
                        "excerpt": (caption or source.name)[:180],
                    },
                )
                created_events.append(ev)

            if people_count > 0 and recorded_brands:
                primary_brand = brand_by_id[next(iter(recorded_brands))]
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=primary_brand["id"],
                    brand_name=primary_brand["name"],
                    kind="stand_people",
                    value=float(people_count),
                    confidence=0.85,
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "people_detected": people_count,
                        "excerpt": f"{people_count} attendee(s) visible in uploaded frame",
                    },
                )
                created_events.append(ev)

        else:
            # Video upload (MP4 / MOV / WEBM / AVI)
            brand_seconds: dict[str, float] = {}
            brand_best_conf: dict[str, float] = {}
            peak_people = 0
            best_frame_bytes: Optional[bytes] = None
            best_frame_boxes: list[dict[str, Any]] = []
            duration_est_sec = 6.0

            if cv2 is not None and np is not None:
                cap = cv2.VideoCapture(str(saved_path))
                try:
                    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
                    if fps <= 0 or fps > 240:
                        fps = 25.0
                    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
                    if total_frames > 0:
                        duration_est_sec = max(1.0, total_frames / fps)
                    step = max(1, int(round(fps)))  # ~1 frame/sec
                    max_samples = 15
                    frame_idx = 0
                    while frames_sampled < max_samples:
                        ok, frame = cap.read()
                        if not ok or frame is None:
                            break
                        if frame_idx % step == 0:
                            frames_sampled += 1
                            analysis = _analyze_cv_image(frame, brands)
                            if cctv_perimeter_active:
                                analysis_logo_hits = [
                                    hit
                                    for hit in analysis["logo_hits"]
                                    if not _box_inside_perimeter(hit.get("bbox"), source.perimeter)
                                ]
                                analysis_boxes, _ = _filter_boxes_by_perimeter(
                                    analysis["boxes"],
                                    source.perimeter,
                                    apply_filter=True,
                                )
                            else:
                                analysis_logo_hits = analysis["logo_hits"]
                                analysis_boxes = analysis["boxes"]

                            if analysis["people_count"] > peak_people:
                                peak_people = int(analysis["people_count"])
                            if best_frame_bytes is None or analysis_logo_hits or (
                                analysis_boxes and not best_frame_boxes
                            ):
                                ok_enc, buf = cv2.imencode(".jpg", frame)
                                if ok_enc:
                                    best_frame_bytes = buf.tobytes()
                                    best_frame_boxes = analysis_boxes
                            for hit in analysis_logo_hits:
                                bid = hit["brand"]["id"]
                                brand_seconds[bid] = brand_seconds.get(bid, 0.0) + 1.0
                                brand_best_conf[bid] = max(
                                    brand_best_conf.get(bid, 0.0), float(hit["confidence"])
                                )
                        frame_idx += 1
                finally:
                    cap.release()

            if best_frame_bytes is not None:
                evidence_url = _save_annotated_frame_evidence(
                    best_frame_bytes,
                    best_frame_boxes,
                    banner_label=f"{source_type.upper()} VIDEO FRAME",
                )

            for bid, secs in brand_seconds.items():
                b = brand_by_id[bid]
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=bid,
                    brand_name=b["name"],
                    kind="logo_screentime",
                    value=round(secs, 1),
                    confidence=brand_best_conf.get(bid, 0.82),
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "frames_sampled": frames_sampled,
                        "excerpt": (caption or f"Video scan ({frames_sampled} sampled frames)")[:180],
                    },
                )
                created_events.append(ev)

            for m in kw_matches:
                b = m["brand"]
                if b["id"] in brand_seconds:
                    continue
                if evidence_url is None:
                    evidence_url = _generate_card_evidence(
                        source_type=source_type,
                        source_name=source.name,
                        brand_name=b["name"],
                        kind="social_mention"
                        if source_type in ("social_post", "tiktok", "tagged_post")
                        else "logo_screentime",
                        value=1.0
                        if source_type in ("social_post", "tiktok", "tagged_post")
                        else round(min(duration_est_sec, 12.0), 1),
                        confidence=float(m["confidence"]),
                        excerpt=caption or safe_orig,
                    )
                kind = (
                    "social_mention"
                    if source_type in ("social_post", "tiktok", "tagged_post")
                    else "logo_screentime"
                )
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=b["id"],
                    brand_name=b["name"],
                    kind=kind,
                    value=float(m["count"])
                    if kind == "social_mention"
                    else round(min(duration_est_sec, 12.0), 1),
                    confidence=float(m["confidence"]),
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "frames_sampled": frames_sampled,
                        "matched_terms": m["matched_terms"],
                        "excerpt": (caption or safe_orig)[:180],
                    },
                )
                created_events.append(ev)

            if peak_people > 0 and (brand_seconds or kw_matches):
                target_bid = (
                    next(iter(brand_seconds.keys()))
                    if brand_seconds
                    else kw_matches[0]["brand"]["id"]
                )
                b = brand_by_id[target_bid]
                ev = await _record_and_broadcast_detection(
                    source_id=source.id,
                    brand_id=b["id"],
                    brand_name=b["name"],
                    kind="stand_people",
                    value=float(peak_people),
                    confidence=0.84,
                    evidence_url=evidence_url,
                    metadata={
                        "source_name": source.name,
                        "source_type": source_type,
                        "upload_url": upload_url,
                        "frames_sampled": frames_sampled,
                        "excerpt": f"Peak {peak_people} attendee(s) detected in video clip",
                    },
                )
                created_events.append(ev)

    return {
        "source": source.model_dump(mode="json"),
        "upload_url": upload_url,
        "evidence_url": evidence_url,
        "frames_sampled": frames_sampled,
        "detections": [e.model_dump(mode="json") for e in created_events],
        "message": (
            f"Uploaded & recorded {len(created_events)} detection(s) across {frames_sampled} frame(s)."
            if created_events
            else f"Uploaded {safe_orig} ({frames_sampled} frame(s) scanned). Add brand keywords/caption or upload brand logos in /status to match."
        ),
    }


@router.post("/ingest-url")
async def ingest_url(payload: IngestUrlRequest) -> dict[str, Any]:
    clean_url = payload.url.strip()
    if not clean_url:
        raise HTTPException(status_code=400, detail="URL is required")

    conn = database.get_connection()
    try:
        source = _find_or_create_url_source(
            conn=conn,
            url=clean_url,
            source_type=payload.source_type,
            name=payload.name,
        )
        brands = _load_brands(conn)
    finally:
        conn.close()

    stream_worker.sync(source)
    await broadcaster.broadcast("cv.source_updated", source.model_dump(mode="json"))

    if not brands:
        return {
            "source": source.model_dump(mode="json"),
            "detections": [],
            "matched_brands": [],
            "message": "Source saved, but 0 sponsor brands exist in the database. Add brands in /status first.",
        }

    created_events: list[DetectionEvent] = []
    brand_by_id = {b["id"]: b for b in brands}
    fetched_text = ""

    # Try lazy cv_engine.media_ingest hook if merged
    media_ingest = _load_media_ingest_module()
    if media_ingest is not None:
        for attr in ("ingest_url", "fetch_url_metadata", "analyze_url"):
            fn = getattr(media_ingest, attr, None)
            if not callable(fn):
                continue
            try:
                sig = inspect.signature(fn)
                pnames = set(sig.parameters.keys())
                has_vk = any(
                    p.kind == inspect.Parameter.VAR_KEYWORD
                    for p in sig.parameters.values()
                )
                kw: dict[str, Any] = {}
                if "source_type" in pnames or has_vk:
                    kw["source_type"] = payload.source_type
                if "caption" in pnames or has_vk:
                    kw["caption"] = payload.caption
                if "brands" in pnames or has_vk:
                    kw["brands"] = brands
                res = fn(clean_url, **kw)
                if inspect.isawaitable(res):
                    res = await res
                if isinstance(res, dict):
                    if isinstance(res.get("text"), str):
                        fetched_text = res["text"]
                    elif isinstance(res.get("transcript"), str):
                        fetched_text = res["transcript"]
                    if isinstance(res.get("detections"), list):
                        for item in res["detections"]:
                            b_id = item.get("brand_id")
                            if b_id in brand_by_id:
                                ev = await _record_and_broadcast_detection(
                                    source_id=source.id,
                                    brand_id=b_id,
                                    brand_name=brand_by_id[b_id]["name"],
                                    kind=item.get("kind", "social_mention"),
                                    value=float(item.get("value", 1.0)),
                                    confidence=float(item.get("confidence", 0.88)),
                                    evidence_url=item.get("evidence_url"),
                                    metadata={
                                        "source_name": source.name,
                                        "source_type": payload.source_type,
                                        "url": clean_url,
                                        **(item.get("metadata") or {}),
                                    },
                                )
                                created_events.append(ev)
                break
            except Exception as exc:
                logger.debug("External media_ingest URL fallback: %s", exc)

    # Standalone keyword/transcript/caption matching
    if not created_events:
        combined_text = " ".join(
            part
            for part in [
                payload.caption or "",
                payload.name or "",
                clean_url,
                fetched_text,
            ]
            if part
        )
        matches = _match_brands_in_text(combined_text, brands)
        if payload.source_type == "cctv":
            excerpt = (payload.caption or source.name).strip()
        else:
            excerpt = (payload.caption or fetched_text or payload.name or clean_url).strip()

        for m in matches:
            b = m["brand"]
            if payload.source_type == "youtube_live":
                kind: DetectionKind = "audio_shoutout"
                value = float(m["count"])
            elif payload.source_type == "cctv":
                kind = "logo_screentime"
                value = 5.0
            else:
                kind = "social_mention"
                value = float(m["count"])

            evidence_url = _generate_card_evidence(
                source_type=payload.source_type,
                source_name=source.name,
                brand_name=b["name"],
                kind=kind,
                value=value,
                confidence=float(m["confidence"]),
                excerpt=excerpt,
            )

            ev = await _record_and_broadcast_detection(
                source_id=source.id,
                brand_id=b["id"],
                brand_name=b["name"],
                kind=kind,
                value=value,
                confidence=float(m["confidence"]),
                evidence_url=evidence_url,
                metadata={
                    "source_name": source.name,
                    "source_type": payload.source_type,
                    "url": clean_url,
                    "matched_terms": m["matched_terms"],
                    "excerpt": excerpt[:220],
                },
            )
            created_events.append(ev)

    matched_names = sorted({e.brand_name or e.brand_id for e in created_events})
    return {
        "source": source.model_dump(mode="json"),
        "detections": [e.model_dump(mode="json") for e in created_events],
        "matched_brands": matched_names,
        "message": (
            f"Ingested {payload.source_type} and recorded {len(created_events)} detection(s) for {', '.join(matched_names)}."
            if created_events
            else "Source registered as LIVE. Include sponsor brand names or keywords in caption/transcript notes to trigger immediate matches."
        ),
    }


@router.post("/simulate/start")
async def start_simulator() -> dict[str, Any]:
    sim = _simulator()

    async with sim.lock:
        conn = database.get_connection()
        try:
            brands = _load_brands(conn)
        finally:
            conn.close()

        if not brands:
            return {
                "simulator_running": False,
                "started": False,
                "brands_count": 0,
                "tick_interval_sec": 4.0,
                "message": "No sponsor brands found in SQLite. Add at least one brand in Sponsor Status (/status) first.",
            }

        if sim.running and sim.task is not None and not sim.task.done():
            return {
                "simulator_running": True,
                "started": False,
                "brands_count": len(brands),
                "tick_interval_sec": 4.0,
                "message": "Live Event Simulator is already running.",
            }

        sources = _ensure_simulator_sources(state="live")
        sim.running = True
        sim.task = asyncio.create_task(_simulator_loop())

    for src in sources:
        await broadcaster.broadcast("cv.source_updated", src.model_dump(mode="json"))
    await broadcaster.broadcast(
        "cv.simulator",
        {"running": True, "brands_count": len(brands), "tick_interval_sec": 4.0},
    )

    return {
        "simulator_running": True,
        "started": True,
        "brands_count": len(brands),
        "tick_interval_sec": 4.0,
        "sources_activated": len(sources),
        "message": f"Live Event Simulator started (4s interval) across {len(brands)} registered brand(s).",
    }


@router.post("/simulate/stop")
async def stop_simulator() -> dict[str, Any]:
    sim = _simulator()

    async with sim.lock:
        was_running = sim.running
        sim.running = False
        if sim.task is not None and not sim.task.done():
            sim.task.cancel()
            try:
                await sim.task
            except asyncio.CancelledError:
                pass
        sim.task = None

        conn = database.get_connection()
        updated_sources: list[MediaSource] = []
        try:
            now_iso = _utc_now_iso()
            for ch in SIMULATOR_CHANNELS:
                row = conn.execute(
                    "SELECT id FROM media_sources WHERE id = ?", (ch["id"],)
                ).fetchone()
                if row is not None:
                    conn.execute(
                        "UPDATE media_sources SET state = 'paused', last_checked_at = ? WHERE id = ?",
                        (now_iso, ch["id"]),
                    )
            conn.commit()
            for ch in SIMULATOR_CHANNELS:
                src = _fetch_source(conn, ch["id"])
                if src is not None:
                    updated_sources.append(src)
        finally:
            conn.close()

    for src in updated_sources:
        await broadcaster.broadcast("cv.source_updated", src.model_dump(mode="json"))
    await broadcaster.broadcast(
        "cv.simulator",
        {"running": False, "ticks_completed": sim.ticks},
    )

    return {
        "simulator_running": False,
        "stopped": was_running,
        "ticks_completed": sim.ticks,
        "message": "Live Event Simulator stopped." if was_running else "Simulator was already stopped.",
    }


@router.get("/detections", response_model=list[DetectionEvent])
async def list_detections(
    source_id: Optional[str] = Query(default=None),
    brand_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
) -> list[DetectionEvent]:
    clauses: list[str] = []
    params: list[Any] = []
    if source_id:
        clauses.append("d.source_id = ?")
        params.append(source_id)
    if brand_id:
        clauses.append("d.brand_id = ?")
        params.append(brand_id)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    params.append(limit)

    conn = database.get_connection()
    try:
        rows = conn.execute(
            f"""
            SELECT
                d.*,
                b.name AS brand_name,
                s.name AS source_name,
                s.source_type AS source_type
            FROM detection_events d
            LEFT JOIN brands b ON d.brand_id = b.id
            LEFT JOIN media_sources s ON d.source_id = s.id
            {where_sql}
            ORDER BY d.created_at DESC, d.rowid DESC
            LIMIT ?
            """,
            tuple(params),
        ).fetchall()
        return [_row_to_detection(r) for r in rows]
    finally:
        conn.close()
