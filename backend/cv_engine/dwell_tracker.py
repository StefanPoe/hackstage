"""Thread-safe multi-person Stand Perimeter + Dwell-Time Tracker."""

from __future__ import annotations

import math
import threading
import time
from typing import Any, Optional, Sequence

DEFAULT_PERIMETER: list[list[float]] = [
    [0.15, 0.35],
    [0.85, 0.35],
    [0.85, 0.92],
    [0.15, 0.92],
]

ALLOWED_MIN_DWELL: tuple[int, ...] = (5, 15, 30)

_MAX_CENTROID_DIST: float = 0.18
_MIN_IOU: float = 0.25
_STALE_TRACK_SEC: float = 4.0
_MIN_DT_SEC: float = 0.1
_MAX_DT_SEC: float = 5.0
_DWELL_EPS: float = 1e-9


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def normalize_perimeter(pts: Any) -> list[list[float]]:
    """Validate and clamp a normalized polygon perimeter to [0.0, 1.0].

    Requires at least 3 valid [x, y] points; falls back to a copy of
    DEFAULT_PERIMETER if invalid.
    """
    if not isinstance(pts, Sequence) or isinstance(pts, (str, bytes, bytearray)):
        return [list(pt) for pt in DEFAULT_PERIMETER]

    if len(pts) < 3:
        return [list(pt) for pt in DEFAULT_PERIMETER]

    normalized: list[list[float]] = []
    for pt in pts:
        if (
            not isinstance(pt, Sequence)
            or isinstance(pt, (str, bytes, bytearray))
            or len(pt) != 2
        ):
            return [list(p) for p in DEFAULT_PERIMETER]
        raw_x, raw_y = pt[0], pt[1]
        if not (_is_finite_number(raw_x) and _is_finite_number(raw_y)):
            return [list(p) for p in DEFAULT_PERIMETER]
        cx = max(0.0, min(1.0, float(raw_x)))
        cy = max(0.0, min(1.0, float(raw_y)))
        normalized.append([cx, cy])

    return normalized


def point_in_polygon(px: float, py: float, polygon: list[list[float]]) -> bool:
    """Standard ray-casting point-in-polygon test."""
    n = len(polygon)
    if n < 3:
        return False

    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i][0], polygon[i][1]
        xj, yj = polygon[j][0], polygon[j][1]
        if (yi > py) != (yj > py):
            x_intersect = (xj - xi) * (py - yi) / (yj - yi) + xi
            if px < x_intersect:
                inside = not inside
        j = i
    return inside


def _compute_iou(box_a: list[float], box_b: list[float]) -> float:
    ax1, ay1, aw, ah = box_a
    bx1, by1, bw, bh = box_b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh

    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)

    inter_w = max(0.0, inter_x2 - inter_x1)
    inter_h = max(0.0, inter_y2 - inter_y1)
    inter_area = inter_w * inter_h
    if inter_area <= 0.0:
        return 0.0

    area_a = max(0.0, aw) * max(0.0, ah)
    area_b = max(0.0, bw) * max(0.0, bh)
    union = area_a + area_b - inter_area
    if union <= 0.0:
        return 0.0
    return inter_area / union


def _centroid_distance(box_a: list[float], box_b: list[float]) -> float:
    ax, ay, aw, ah = box_a
    bx, by, bw, bh = box_b
    acx, acy = ax + aw * 0.5, ay + ah * 0.5
    bcx, bcy = bx + bw * 0.5, by + bh * 0.5
    return math.hypot(acx - bcx, acy - bcy)


def _parse_detection(box: Any) -> Optional[tuple[list[float], float]]:
    if not isinstance(box, dict):
        return None
    raw_bbox = box.get("bbox")
    if (
        not isinstance(raw_bbox, Sequence)
        or isinstance(raw_bbox, (str, bytes, bytearray))
        or len(raw_bbox) != 4
    ):
        return None
    if not all(_is_finite_number(v) for v in raw_bbox):
        return None
    nx, ny, nw, nh = (float(raw_bbox[0]), float(raw_bbox[1]), float(raw_bbox[2]), float(raw_bbox[3]))
    if nw <= 0.0 or nh <= 0.0:
        return None
    raw_conf = box.get("confidence", 0.0)
    conf = float(raw_conf) if _is_finite_number(raw_conf) else 0.0
    return [nx, ny, nw, nh], conf


class DwellTracker:
    """Thread-safe per-source multi-person perimeter & dwell-time tracker."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sources: dict[str, dict[str, Any]] = {}

    def _get_source_state(self, source_id: str) -> dict[str, Any]:
        state = self._sources.get(source_id)
        if state is None:
            state = {
                "tracks": {},
                "counted_attendees_total": 0,
                "next_track_id": 1,
            }
            self._sources[source_id] = state
        return state

    def reset_source(self, source_id: str) -> None:
        """Clear all active tracks and counted attendee totals for source_id."""
        with self._lock:
            self._sources.pop(source_id, None)

    def update(
        self,
        source_id: str,
        person_boxes: list[dict[str, Any]],
        perimeter: list[list[float]] | None,
        min_dwell_sec: int = 5,
        dt_sec: float = 1.0,
        now_ts: Optional[float] = None,
    ) -> dict[str, Any]:
        """Update tracks for a single frame/tick and return dwell metrics."""
        polygon = normalize_perimeter(perimeter)
        now = time.monotonic() if now_ts is None else float(now_ts)
        dt = max(_MIN_DT_SEC, min(_MAX_DT_SEC, float(dt_sec)))
        effective_min_dwell = (
            int(min_dwell_sec) if int(min_dwell_sec) > 0 else ALLOWED_MIN_DWELL[0]
        )

        detections: list[tuple[list[float], float]] = []
        for raw_box in person_boxes:
            parsed = _parse_detection(raw_box)
            if parsed is not None:
                detections.append(parsed)

        with self._lock:
            state = self._get_source_state(source_id)
            tracks: dict[int, dict[str, Any]] = state["tracks"]

            # Prune stale tracks unseen for > 4.0s
            stale_ids = [
                tid
                for tid, tr in tracks.items()
                if (now - tr["last_seen"]) > _STALE_TRACK_SEC
            ]
            for tid in stale_ids:
                del tracks[tid]

            # Build candidate matches using combined IoU + centroid distance
            candidates: list[tuple[float, int, int]] = []
            for tid, tr in tracks.items():
                tr_bbox = tr["bbox"]
                for det_idx, (det_bbox, _conf) in enumerate(detections):
                    iou = _compute_iou(tr_bbox, det_bbox)
                    dist = _centroid_distance(tr_bbox, det_bbox)
                    if dist <= _MAX_CENTROID_DIST or iou >= _MIN_IOU:
                        score = iou + max(0.0, 1.0 - dist)
                        candidates.append((score, tid, det_idx))

            # Greedy assignment: highest combined score first
            candidates.sort(key=lambda item: (-item[0], item[1], item[2]))
            matched_tracks: set[int] = set()
            matched_dets: dict[int, int] = {}  # det_idx -> track_id
            for _score, tid, det_idx in candidates:
                if tid in matched_tracks or det_idx in matched_dets:
                    continue
                matched_tracks.add(tid)
                matched_dets[det_idx] = tid

            tracked_people: list[dict[str, Any]] = []
            in_perimeter_count = 0
            newly_counted = 0

            for det_idx, (det_bbox, det_conf) in enumerate(detections):
                tid = matched_dets.get(det_idx)
                if tid is None:
                    tid = state["next_track_id"]
                    state["next_track_id"] += 1
                    tr = {
                        "track_id": tid,
                        "bbox": det_bbox,
                        "last_seen": now,
                        "dwell_sec": 0.0,
                        "counted": False,
                        "in_perimeter": False,
                    }
                    tracks[tid] = tr
                else:
                    tr = tracks[tid]
                    tr["bbox"] = det_bbox
                    tr["last_seen"] = now

                nx, ny, nw, nh = det_bbox
                fx = nx + nw * 0.5
                fy = min(1.0, ny + nh)
                in_perim = point_in_polygon(fx, fy, polygon)
                tr["in_perimeter"] = in_perim

                if in_perim:
                    tr["dwell_sec"] += dt
                    in_perimeter_count += 1

                just_counted = False
                if (
                    in_perim
                    and (tr["dwell_sec"] + _DWELL_EPS) >= effective_min_dwell
                    and not tr["counted"]
                ):
                    tr["counted"] = True
                    just_counted = True
                    state["counted_attendees_total"] += 1
                    newly_counted += 1

                tracked_people.append(
                    {
                        "track_id": tid,
                        "bbox": list(det_bbox),
                        "confidence": det_conf,
                        "in_perimeter": in_perim,
                        "dwell_sec": round(tr["dwell_sec"], 1),
                        "min_dwell_sec": effective_min_dwell,
                        "counted": tr["counted"],
                        "just_counted": just_counted,
                    }
                )

            return {
                "tracked_people": tracked_people,
                "in_perimeter_count": in_perimeter_count,
                "newly_counted": newly_counted,
                "counted_attendees_total": state["counted_attendees_total"],
            }


tracker = DwellTracker()
