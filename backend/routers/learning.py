from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, Body, HTTPException, Query
from pydantic import BaseModel

import database
from cv_engine.privacy import is_gdpr_face_blur_enabled
from services.tenancy import tenant
from schemas import (
    BrandLearningRule,
    BrandLearningStats,
    LearningSummary,
    PendingReview,
    ReviewAcceptRequest,
)
from services import status_engine
from ws_manager import broadcaster

router = APIRouter(prefix="/api/learning", tags=["learning"])

DEDUPE_WINDOW_SEC = 10.0
_RECENT_REVIEW_CACHE: dict[tuple[str, str, str, str], float] = {}


class SimulateReviewRequest(BaseModel):
    brand_id: Optional[str] = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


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


def _clear_logo_cache_safe() -> None:
    try:
        from cv_engine import detector  # type: ignore[import-not-found]

        detector.clear_logo_cache()
    except Exception:
        pass


def _resolve_evidence_file(url: Optional[str]) -> Optional[Path]:
    if not url:
        return None
    name = Path(url).name
    if not name or name in (".", ".."):
        return None
    candidate = database.media_dir(database.EVIDENCE_DIR) / name
    if candidate.is_file():
        return candidate
    return None


def _resolve_logo_file(url: Optional[str]) -> Optional[Path]:
    if not url:
        return None
    name = Path(url).name
    if not name or name in (".", ".."):
        return None
    candidate = database.media_dir(database.LOGOS_DIR) / name
    if candidate.is_file():
        return candidate
    return None


def _media_url_exists(url: Optional[str]) -> bool:
    if not url:
        return False
    if url.startswith("/media/evidence/"):
        return _resolve_evidence_file(url) is not None
    if url.startswith("/media/logos/"):
        return _resolve_logo_file(url) is not None
    return True


def _resolve_existing_media_url(
    url: Optional[str],
    fallback_url: Optional[str] = None,
) -> Optional[str]:
    """Return url if its underlying media file exists (or is non-local), else fallback_url if it exists, else None."""
    if _media_url_exists(url):
        return url
    if fallback_url and _media_url_exists(fallback_url):
        return fallback_url
    return None


def compute_dhash(image_path: Path) -> str:
    """Compute a 64-bit difference hash (dHash) as a 16-character lowercase hex string.

    Uses Pillow if available, falls back to OpenCV (cv2), and finally a deterministic
    64-bit digest fallback if neither imaging library can decode the file.
    """
    # 1) Pillow
    try:
        from PIL import Image

        with Image.open(image_path) as img:
            gray = img.convert("L").resize((9, 8))
            pixels = list(gray.getdata())
        bits = 0
        for row in range(8):
            offset = row * 9
            for col in range(8):
                bits = (bits << 1) | (1 if pixels[offset + col] > pixels[offset + col + 1] else 0)
        return f"{bits:016x}"
    except Exception:
        pass

    # 2) OpenCV fallback
    try:
        import cv2  # type: ignore[import-not-found]

        img = cv2.imread(str(image_path), cv2.IMREAD_GRAYSCALE)
        if img is not None:
            resized = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA)
            bits = 0
            for row in range(8):
                for col in range(8):
                    bits = (bits << 1) | (1 if int(resized[row, col]) > int(resized[row, col + 1]) else 0)
            return f"{bits:016x}"
    except Exception:
        pass

    # 3) Deterministic 64-bit fallback if no image decoder is available
    digest = hashlib.sha256(image_path.read_bytes()).hexdigest()
    return digest[:16]


_MINIMAL_JPEG_BYTES = bytes(
    [
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
        0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x43,
        0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
        0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0A, 0x07,
        0x07, 0x06, 0x08, 0x0C, 0x0A, 0x0C, 0x0C, 0x0B, 0x0A, 0x0B, 0x0B, 0x0D,
        0x0E, 0x12, 0x10, 0x0D, 0x0E, 0x11, 0x0E, 0x0B, 0x0B, 0x10, 0x16, 0x10,
        0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0C, 0x0F, 0x17, 0x18, 0x16, 0x14,
        0x18, 0x12, 0x14, 0x15, 0x14, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x01,
        0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xC4, 0x00, 0x14, 0x00, 0x01,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x09, 0xFF, 0xC4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00,
        0xD2, 0xCF, 0x20, 0xFF, 0xD9,
    ]
)


def _render_simulated_crop(brand_name: str, logo_url: Optional[str], dest_path: Path) -> None:
    """Write a real JPEG crop into dest_path using brand logo if available or a generated card."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    logo_file = None if is_gdpr_face_blur_enabled() else _resolve_logo_file(logo_url)

    # Try Pillow first
    try:
        from PIL import Image, ImageDraw

        if logo_file is not None:
            with Image.open(logo_file) as src:
                rgb = src.convert("RGB")
                rgb.save(dest_path, format="JPEG", quality=90)
                return

        img = Image.new("RGB", (320, 180), color=(18, 24, 38))
        draw = ImageDraw.Draw(img)
        draw.rectangle([(8, 8), (311, 171)], outline=(56, 189, 248), width=3)
        draw.rectangle([(20, 20), (300, 52)], fill=(30, 41, 59))
        draw.text((28, 30), "UNCERTAIN DETECTION CROP", fill=(148, 163, 184))
        draw.text((28, 86), brand_name[:28], fill=(248, 250, 252))
        draw.text((28, 130), "method: orb  |  conf: 0.61", fill=(56, 189, 248))
        img.save(dest_path, format="JPEG", quality=90)
        return
    except Exception:
        pass

    # Try OpenCV fallback
    try:
        import cv2  # type: ignore[import-not-found]
        import numpy as np  # type: ignore[import-not-found]

        if logo_file is not None:
            src_img = cv2.imread(str(logo_file))
            if src_img is not None:
                cv2.imwrite(str(dest_path), src_img, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
                return

        canvas = np.full((180, 320, 3), (38, 24, 18), dtype=np.uint8)
        cv2.rectangle(canvas, (8, 8), (311, 171), (248, 189, 56), 2)
        cv2.putText(
            canvas,
            brand_name[:24],
            (24, 98),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.8,
            (252, 250, 248),
            2,
            cv2.LINE_AA,
        )
        cv2.imwrite(str(dest_path), canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        return
    except Exception:
        pass

    # If logo file exists and is already JPEG, copy directly
    if logo_file is not None and logo_file.suffix.lower() in (".jpg", ".jpeg"):
        shutil.copy2(logo_file, dest_path)
        return

    dest_path.write_bytes(_MINIMAL_JPEG_BYTES)


def _render_simulated_full_snapshot(
    brand_name: str,
    logo_url: Optional[str],
    source_name: str,
    bbox: list[float],
    dest_path: Path,
) -> None:
    """Write a distinct 640x360 simulated stage/camera full-frame JPEG with a bounding box."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    logo_file = None if is_gdpr_face_blur_enabled() else _resolve_logo_file(logo_url)
    w, h = 640, 360
    bx, by, bw, bh = bbox
    x1 = max(8, int(bx * w))
    y1 = max(36, int(by * h))
    x2 = min(w - 8, int((bx + bw) * w))
    y2 = min(h - 32, int((by + bh) * h))

    # Try Pillow first
    try:
        from PIL import Image, ImageDraw

        img = Image.new("RGB", (w, h), color=(15, 19, 28))
        draw = ImageDraw.Draw(img)

        # Subtle stage perspective grid
        for gx in range(0, w, 40):
            draw.line([(gx, 34), (gx, h - 28)], fill=(26, 32, 46), width=1)
        for gy in range(34, h - 28, 40):
            draw.line([(0, gy), (w, gy)], fill=(26, 32, 46), width=1)

        # Stage horizon & booth backdrop silhouette
        draw.rectangle([(48, 56), (w - 48, h - 48)], fill=(22, 28, 40), outline=(45, 55, 72), width=1)
        draw.rectangle([(0, 0), (w, 32)], fill=(12, 15, 22))
        draw.text((12, 10), f"STAGE CAM FULL FRAME  //  {source_name[:28]}", fill=(148, 163, 184))
        draw.text((w - 132, 10), "UNCERTAIN REVIEW", fill=(251, 191, 36))

        # Highlighted brand bounding box area
        draw.rectangle([(x1, y1), (x2, y2)], fill=(30, 41, 59), outline=(251, 191, 36), width=3)
        if logo_file is not None:
            try:
                with Image.open(logo_file) as src:
                    rgb = src.convert("RGB")
                    pad = 8
                    max_lw = max(16, (x2 - x1) - pad * 2)
                    max_lh = max(16, (y2 - y1) - pad * 2)
                    rgb.thumbnail((max_lw, max_lh))
                    px = x1 + ((x2 - x1) - rgb.width) // 2
                    py = y1 + ((y2 - y1) - rgb.height) // 2
                    img.paste(rgb, (px, py))
            except Exception:
                draw.text((x1 + 12, (y1 + y2) // 2 - 6), brand_name[:24], fill=(248, 250, 252))
        else:
            draw.text((x1 + 12, (y1 + y2) // 2 - 6), brand_name[:24], fill=(248, 250, 252))

        draw.rectangle([(x1, max(32, y1 - 18)), (min(w - 8, x1 + 210), y1)], fill=(251, 191, 36))
        draw.text((x1 + 6, max(34, y1 - 15)), f"? {brand_name[:18]}  61%", fill=(15, 23, 42))

        draw.rectangle([(0, h - 26), (w, h)], fill=(12, 15, 22))
        draw.text((12, h - 18), "SIMULATED FULL-FRAME SNAPSHOT (640x360)", fill=(100, 116, 139))
        img.save(dest_path, format="JPEG", quality=88)
        return
    except Exception:
        pass

    # Try OpenCV fallback
    try:
        import cv2  # type: ignore[import-not-found]
        import numpy as np  # type: ignore[import-not-found]

        canvas = np.full((h, w, 3), (28, 19, 15), dtype=np.uint8)
        cv2.rectangle(canvas, (0, 0), (w, 32), (22, 15, 12), -1)
        cv2.rectangle(canvas, (48, 56), (w - 48, h - 48), (40, 28, 22), -1)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), (36, 191, 251), 2)
        cv2.putText(
            canvas,
            f"STAGE CAM // {source_name[:26]}",
            (12, 22),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (184, 163, 148),
            1,
            cv2.LINE_AA,
        )
        cv2.putText(
            canvas,
            f"? {brand_name[:22]} (61%)",
            (x1 + 8, max(50, y1 - 6)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (36, 191, 251),
            1,
            cv2.LINE_AA,
        )
        cv2.imwrite(str(dest_path), canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        return
    except Exception:
        pass

    dest_path.write_bytes(_MINIMAL_JPEG_BYTES)


def _row_to_review(row: sqlite3.Row) -> PendingReview:
    raw_bbox = _json_loads(row["bbox_json"], [])
    bbox = [float(x) for x in raw_bbox] if isinstance(raw_bbox, list) else []
    crop_url = _resolve_existing_media_url(row["crop_url"])
    evidence_url = _resolve_existing_media_url(row["evidence_url"])
    return PendingReview(
        id=row["id"],
        source_id=row["source_id"],
        source_name=row["source_name"] or "",
        brand_id=row["brand_id"],
        brand_name=row["brand_name"],
        kind=row["kind"] or "logo_screentime",
        value=float(row["value"] if row["value"] is not None else 1.5),
        confidence=max(0.0, min(1.0, float(row["confidence"] if row["confidence"] is not None else 0.55))),
        method=row["method"] or "orb",
        matched_text=row["matched_text"],
        bbox=bbox,
        crop_url=crop_url,
        evidence_url=evidence_url,
        status=row["status"] or "pending",
        resolved_brand_id=row["resolved_brand_id"],
        created_at=_iso(row["created_at"]),
        resolved_at=_iso(row["resolved_at"]) if row["resolved_at"] else None,
    )


def _row_to_rule(row: sqlite3.Row) -> BrandLearningRule:
    brand_name = row["brand_name"] if "brand_name" in row.keys() else None
    return BrandLearningRule(
        id=row["id"],
        brand_id=row["brand_id"],
        brand_name=brand_name,
        rule_type=row["rule_type"],
        value=row["value"],
        source_review_id=row["source_review_id"],
        created_at=_iso(row["created_at"]),
    )


def _insert_rule_if_unique(
    conn: sqlite3.Connection,
    brand_id: str,
    brand_name: Optional[str],
    rule_type: str,
    value: str,
    source_review_id: Optional[str],
    case_insensitive: bool = False,
) -> Optional[BrandLearningRule]:
    if case_insensitive:
        existing = conn.execute(
            "SELECT id FROM brand_learning_rules WHERE brand_id = ? AND rule_type = ? AND lower(value) = lower(?)",
            (brand_id, rule_type, value),
        ).fetchone()
    else:
        existing = conn.execute(
            "SELECT id FROM brand_learning_rules WHERE brand_id = ? AND rule_type = ? AND value = ?",
            (brand_id, rule_type, value),
        ).fetchone()
    if existing is not None:
        return None

    rule_id = _new_id("lr")
    created_at = _now_iso()
    conn.execute(
        """
        INSERT INTO brand_learning_rules (id, brand_id, rule_type, value, source_review_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (rule_id, brand_id, rule_type, value, source_review_id, created_at),
    )
    return BrandLearningRule(
        id=rule_id,
        brand_id=brand_id,
        brand_name=brand_name,
        rule_type=rule_type,  # type: ignore[arg-type]
        value=value,
        source_review_id=source_review_id,
        created_at=created_at,
    )


# ---------------------------------------------------------------------------
# Exported async helper for CV / detection pipeline
# ---------------------------------------------------------------------------


async def queue_uncertain_review(
    source_id: str,
    source_name: str,
    brand_id: str,
    brand_name: str,
    kind: str,
    value: float,
    confidence: float,
    method: str,
    matched_text: Optional[str] = None,
    bbox: Optional[list[float]] = None,
    crop_url: Optional[str] = None,
    evidence_url: Optional[str] = None,
) -> Optional[PendingReview]:
    """Queue an uncertain detection for human review with 10s dedupe per (source_id, brand_id, method)."""
    dedupe_key = (tenant.get(), str(source_id), str(brand_id), str(method))
    now_mono = time.monotonic()
    last_seen = _RECENT_REVIEW_CACHE.get(dedupe_key)
    if last_seen is not None and (now_mono - last_seen) < DEDUPE_WINDOW_SEC:
        return None

    database.init_db()
    review_id = _new_id("rev")
    created_at = _now_iso()
    clean_bbox = [float(x) for x in (bbox or [])]
    clamped_conf = max(0.0, min(1.0, float(confidence)))

    conn = database.get_connection()
    try:
        conn.execute(
            """
            INSERT INTO pending_reviews (
                id, source_id, source_name, brand_id, brand_name,
                kind, value, confidence, method, matched_text,
                bbox_json, crop_url, evidence_url, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
            """,
            (
                review_id,
                source_id,
                source_name or "",
                brand_id,
                brand_name,
                kind,
                float(value),
                clamped_conf,
                method,
                matched_text,
                json.dumps(clean_bbox),
                crop_url,
                evidence_url,
                created_at,
            ),
        )
        row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        conn.commit()
        review = _row_to_review(row)
    finally:
        conn.close()

    if len(_RECENT_REVIEW_CACHE) >= 2048:
        _RECENT_REVIEW_CACHE.pop(next(iter(_RECENT_REVIEW_CACHE)), None)
    _RECENT_REVIEW_CACHE[dedupe_key] = now_mono

    await broadcaster.broadcast(
        "learning.review_needed",
        review.model_dump(mode="json"),
    )
    return review


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.get("/summary", response_model=LearningSummary)
async def learning_summary() -> LearningSummary:
    database.init_db()
    conn = database.get_connection()
    try:
        brand_rows = conn.execute("SELECT id, name FROM brands ORDER BY rowid").fetchall()
        per_brand_map: dict[str, BrandLearningStats] = {
            r["id"]: BrandLearningStats(brand_id=r["id"], brand_name=r["name"])
            for r in brand_rows
        }

        pending_count = 0
        accepted_count = 0
        denied_count = 0

        review_rows = conn.execute(
            "SELECT brand_id, resolved_brand_id, status FROM pending_reviews"
        ).fetchall()
        for r in review_rows:
            st = r["status"]
            if st == "pending":
                pending_count += 1
                if r["brand_id"] in per_brand_map:
                    per_brand_map[r["brand_id"]].pending += 1
            elif st == "accepted":
                accepted_count += 1
                target_bid = r["resolved_brand_id"] or r["brand_id"]
                if target_bid in per_brand_map:
                    per_brand_map[target_bid].accepted += 1
            elif st == "denied":
                denied_count += 1
                if r["brand_id"] in per_brand_map:
                    per_brand_map[r["brand_id"]].denied += 1

        templates_learned = 0
        positive_keywords_learned = 0
        negative_rules_learned = 0

        rule_rows = conn.execute(
            "SELECT brand_id, rule_type FROM brand_learning_rules"
        ).fetchall()
        for r in rule_rows:
            rtype = r["rule_type"]
            bid = r["brand_id"]
            if rtype == "positive_template":
                templates_learned += 1
                if bid in per_brand_map:
                    per_brand_map[bid].templates_count += 1
            elif rtype == "positive_keyword":
                positive_keywords_learned += 1
                if bid in per_brand_map:
                    per_brand_map[bid].positive_keywords_count += 1
            elif rtype in ("negative_keyword", "negative_hash"):
                negative_rules_learned += 1
                if bid in per_brand_map:
                    per_brand_map[bid].negative_rules_count += 1
    finally:
        conn.close()

    resolved_total = accepted_count + denied_count
    accuracy_pct = round((accepted_count / resolved_total) * 100.0, 1) if resolved_total > 0 else None

    return LearningSummary(
        pending_count=pending_count,
        accepted_count=accepted_count,
        denied_count=denied_count,
        accuracy_pct=accuracy_pct,
        templates_learned=templates_learned,
        positive_keywords_learned=positive_keywords_learned,
        negative_rules_learned=negative_rules_learned,
        per_brand=list(per_brand_map.values()),
    )


@router.get("/queue", response_model=list[PendingReview])
@router.get("/reviews", response_model=list[PendingReview])
async def list_reviews(
    status: str = Query(default="pending"),
    brand_id: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
) -> list[PendingReview]:
    database.init_db()
    conn = database.get_connection()
    try:
        clauses: list[str] = []
        params: list[Any] = []

        if status and status != "all":
            clauses.append("status = ?")
            params.append(status)
        if brand_id:
            clauses.append("(brand_id = ? OR resolved_brand_id = ?)")
            params.extend([brand_id, brand_id])

        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)
        rows = conn.execute(
            f"SELECT * FROM pending_reviews{where} ORDER BY created_at DESC, rowid DESC LIMIT ?",
            params,
        ).fetchall()
        return [_row_to_review(r) for r in rows]
    finally:
        conn.close()


@router.post("/reviews/simulate", response_model=PendingReview)
async def simulate_review(
    payload: Optional[SimulateReviewRequest] = Body(default=None),
) -> PendingReview:
    database.init_db()
    requested_brand_id = payload.brand_id if payload else None

    conn = database.get_connection()
    try:
        if requested_brand_id:
            brand_row = conn.execute(
                "SELECT id, name, logo_url FROM brands WHERE id = ?",
                (requested_brand_id,),
            ).fetchone()
            if brand_row is None:
                raise HTTPException(status_code=404, detail="Brand not found")
        else:
            brand_row = conn.execute(
                "SELECT id, name, logo_url FROM brands ORDER BY rowid LIMIT 1"
            ).fetchone()
            if brand_row is None:
                raise HTTPException(status_code=400, detail="No brands exist to simulate a review")

        src_row = conn.execute(
            "SELECT id, name FROM media_sources WHERE source_type = 'cctv' ORDER BY rowid LIMIT 1"
        ).fetchone()
        source_id = src_row["id"] if src_row else "sim_cctv_1"
        source_name = src_row["name"] if src_row else "Simulated Stage Cam"
    finally:
        conn.close()

    sim_bbox = [0.2, 0.2, 0.4, 0.4]
    crop_filename = f"crop_sim_{uuid.uuid4().hex[:10]}.jpg"
    crop_path = database.media_dir(database.EVIDENCE_DIR) / crop_filename
    _render_simulated_crop(brand_row["name"], brand_row["logo_url"], crop_path)
    crop_url = f"/media/evidence/{crop_filename}"

    evidence_filename = f"review_ev_{uuid.uuid4().hex[:12]}.jpg"
    evidence_path = database.media_dir(database.EVIDENCE_DIR) / evidence_filename
    _render_simulated_full_snapshot(
        brand_row["name"],
        brand_row["logo_url"],
        source_name,
        sim_bbox,
        evidence_path,
    )
    evidence_url = f"/media/evidence/{evidence_filename}"

    review_id = _new_id("rev")
    created_at = _now_iso()

    conn = database.get_connection()
    try:
        conn.execute(
            """
            INSERT INTO pending_reviews (
                id, source_id, source_name, brand_id, brand_name,
                kind, value, confidence, method, matched_text,
                bbox_json, crop_url, evidence_url, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, 'logo_screentime', 1.5, 0.61, 'orb', ?, ?, ?, ?, 'pending', ?)
            """,
            (
                review_id,
                source_id,
                source_name,
                brand_row["id"],
                brand_row["name"],
                brand_row["name"],
                json.dumps(sim_bbox),
                crop_url,
                evidence_url,
                created_at,
            ),
        )
        row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        conn.commit()
        review = _row_to_review(row)
    finally:
        conn.close()

    await broadcaster.broadcast(
        "learning.review_needed",
        review.model_dump(mode="json"),
    )
    return review


@router.post("/reviews/{review_id}/approve")
@router.post("/reviews/{review_id}/accept")
async def accept_review(
    review_id: str,
    body: Optional[ReviewAcceptRequest] = Body(default=None),
) -> dict[str, Any]:
    req = body or ReviewAcceptRequest()
    database.init_db()

    conn = database.get_connection()
    try:
        row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Review not found")
        if row["status"] != "pending":
            raise HTTPException(status_code=400, detail=f"Review is already {row['status']}")

        review = _row_to_review(row)
        target_brand_id = req.brand_id or review.brand_id
        brand_row = conn.execute(
            "SELECT id, name FROM brands WHERE id = ?",
            (target_brand_id,),
        ).fetchone()
        if brand_row is None:
            raise HTTPException(status_code=404, detail="Target brand not found")
        target_brand_name = brand_row["name"]

        resolved_at = _now_iso()
        conn.execute(
            """
            UPDATE pending_reviews
            SET status = 'accepted', resolved_brand_id = ?, resolved_at = ?
            WHERE id = ?
            """,
            (target_brand_id, resolved_at, review_id),
        )

        rules_created: list[BrandLearningRule] = []

        # Copy evidence crop into LOGOS_DIR as a learned positive_template if file exists
        crop_file = _resolve_evidence_file(review.crop_url)
        if crop_file is not None:
            database.media_dir(database.LOGOS_DIR).mkdir(parents=True, exist_ok=True)
            learned_filename = f"learned_{target_brand_id}_{uuid.uuid4().hex[:8]}.jpg"
            shutil.copy2(crop_file, database.media_dir(database.LOGOS_DIR) / learned_filename)
            rule = _insert_rule_if_unique(
                conn=conn,
                brand_id=target_brand_id,
                brand_name=target_brand_name,
                rule_type="positive_template",
                value=f"/media/logos/{learned_filename}",
                source_review_id=review_id,
            )
            if rule is not None:
                rules_created.append(rule)

        # Insert normalized lowercase positive_keyword rule if matched_text is non-empty
        cleaned_text = (review.matched_text or "").strip().lower()
        if cleaned_text:
            kw_rule = _insert_rule_if_unique(
                conn=conn,
                brand_id=target_brand_id,
                brand_name=target_brand_name,
                rule_type="positive_keyword",
                value=cleaned_text,
                source_review_id=review_id,
                case_insensitive=True,
            )
            if kw_rule is not None:
                rules_created.append(kw_rule)

        updated_row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        conn.commit()
        updated_review = _row_to_review(updated_row)
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    # Commit real detection event via status_engine (opens its own connection)
    detection_result = status_engine.record_detection_event(
        source_id=review.source_id,
        brand_id=target_brand_id,
        kind=review.kind,
        value=review.value,
        confidence=max(0.85, float(review.confidence)),
        evidence_url=review.evidence_url,
        metadata={"learned_from_review": review_id, "method": review.method},
    )

    _clear_logo_cache_safe()

    review_payload = updated_review.model_dump(mode="json")
    rules_payload = [r.model_dump(mode="json") for r in rules_created]
    message = (
        f"Accepted review for {target_brand_name} and created {len(rules_created)} learning rule(s)."
    )

    await broadcaster.broadcast(
        "learning.review_resolved",
        {
            "review_id": review_id,
            "status": "accepted",
            "brand_id": target_brand_id,
            "brand_name": target_brand_name,
            "review": review_payload,
            "rules_created": rules_payload,
        },
    )

    return {
        "review": review_payload,
        "rules_created": rules_payload,
        "detection": detection_result,
        "message": message,
    }


@router.post("/reviews/{review_id}/deny")
async def deny_review(review_id: str) -> dict[str, Any]:
    database.init_db()
    conn = database.get_connection()
    try:
        row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Review not found")
        if row["status"] != "pending":
            raise HTTPException(status_code=400, detail=f"Review is already {row['status']}")

        review = _row_to_review(row)
        resolved_at = _now_iso()
        conn.execute(
            """
            UPDATE pending_reviews
            SET status = 'denied', resolved_at = ?
            WHERE id = ?
            """,
            (resolved_at, review_id),
        )

        rules_created: list[BrandLearningRule] = []

        cleaned_text = (review.matched_text or "").strip().lower()
        if cleaned_text:
            kw_rule = _insert_rule_if_unique(
                conn=conn,
                brand_id=review.brand_id,
                brand_name=review.brand_name,
                rule_type="negative_keyword",
                value=cleaned_text,
                source_review_id=review_id,
                case_insensitive=True,
            )
            if kw_rule is not None:
                rules_created.append(kw_rule)

        crop_file = _resolve_evidence_file(review.crop_url)
        if crop_file is not None:
            dhash_hex = compute_dhash(crop_file)
            hash_rule = _insert_rule_if_unique(
                conn=conn,
                brand_id=review.brand_id,
                brand_name=review.brand_name,
                rule_type="negative_hash",
                value=dhash_hex,
                source_review_id=review_id,
            )
            if hash_rule is not None:
                rules_created.append(hash_rule)

        updated_row = conn.execute("SELECT * FROM pending_reviews WHERE id = ?", (review_id,)).fetchone()
        conn.commit()
        updated_review = _row_to_review(updated_row)
    except HTTPException:
        conn.rollback()
        raise
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    review_payload = updated_review.model_dump(mode="json")
    rules_payload = [r.model_dump(mode="json") for r in rules_created]
    message = (
        f"Denied review for {review.brand_name} and created {len(rules_created)} negative rule(s)."
    )

    await broadcaster.broadcast(
        "learning.review_resolved",
        {
            "review_id": review_id,
            "status": "denied",
            "brand_id": review.brand_id,
            "brand_name": review.brand_name,
            "review": review_payload,
            "rules_created": rules_payload,
        },
    )

    return {
        "review": review_payload,
        "rules_created": rules_payload,
        "message": message,
    }


@router.get("/rules", response_model=list[BrandLearningRule])
async def list_rules(
    brand_id: Optional[str] = Query(default=None),
    rule_type: Optional[str] = Query(default=None),
) -> list[BrandLearningRule]:
    database.init_db()
    conn = database.get_connection()
    try:
        clauses: list[str] = []
        params: list[Any] = []
        if brand_id:
            clauses.append("r.brand_id = ?")
            params.append(brand_id)
        if rule_type:
            clauses.append("r.rule_type = ?")
            params.append(rule_type)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = conn.execute(
            f"""
            SELECT r.*, b.name AS brand_name
            FROM brand_learning_rules r
            LEFT JOIN brands b ON b.id = r.brand_id
            {where}
            ORDER BY r.created_at DESC, r.rowid DESC
            """,
            params,
        ).fetchall()
        return [_row_to_rule(r) for r in rows]
    finally:
        conn.close()


@router.delete("/rules/{rule_id}")
async def delete_rule(rule_id: str) -> dict[str, str]:
    database.init_db()
    conn = database.get_connection()
    try:
        row = conn.execute(
            "SELECT id, rule_type FROM brand_learning_rules WHERE id = ?",
            (rule_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Learning rule not found")
        rule_type = row["rule_type"]
        conn.execute("DELETE FROM brand_learning_rules WHERE id = ?", (rule_id,))
        conn.commit()
    finally:
        conn.close()

    if rule_type == "positive_template":
        _clear_logo_cache_safe()

    return {"deleted": rule_id}
