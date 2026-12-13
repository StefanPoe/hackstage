"""Thread-safe multi-person Stand Perimeter + Dwell-Time Tracker.

Implements occlusion-resilient 2-stage ByteTrack association with an 8-state
Kalman filter, optional torso HSV appearance matching, exit-grace dwell timing,
and perspective-aware floor apron proposal from detected sponsor banners.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
import threading
import time
from typing import Any, Optional, Sequence

try:
    import cv2  # type: ignore
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover - fallback when OpenCV is unavailable
    cv2 = None  # type: ignore
    np = None  # type: ignore

DEFAULT_PERIMETER: list[list[float]] = [
    [0.15, 0.35],
    [0.85, 0.35],
    [0.85, 0.92],
    [0.15, 0.92],
]

ALLOWED_MIN_DWELL: tuple[int, ...] = (5, 15, 30)

_HIGH_CONF_THR: float = 0.40
_LOW_CONF_THR: float = 0.20
_FALLBACK_SPAWN_MIN_CONF: float = 0.25
_MAX_LOST_SEC: float = 4.0
_EXIT_GRACE_SEC: float = 4.0
_MIN_IOU: float = 0.14
_MAX_CENTROID_DIST: float = 0.18
_MIN_DT_SEC: float = 0.1
_MAX_DT_SEC: float = 5.0
_DWELL_EPS: float = 1e-9


@dataclass
class _Detection:
    idx: int
    bbox: list[float]
    confidence: float
    hist: Optional[list[float]]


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


def _ray_cast_point_in_polygon(px: float, py: float, polygon: list[list[float]]) -> bool:
    """Ray-casting fallback for point-in-polygon when OpenCV is unavailable."""
    n = len(polygon)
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


def point_in_polygon(px: float, py: float, polygon: list[list[float]]) -> bool:
    """Test whether (px, py) lies inside or on the boundary of polygon."""
    if len(polygon) < 3:
        return False

    if cv2 is not None and np is not None:
        contour = np.asarray(polygon, dtype=np.float32).reshape((-1, 1, 2))
        return cv2.pointPolygonTest(contour, (float(px), float(py)), False) >= 0.0

    return _ray_cast_point_in_polygon(px, py, polygon)


def propose_apron_from_box(bbox_xywh: list[float]) -> list[list[float]]:
    """Propose a perspective-aware 4-point trapezoid floor apron from a banner box.

    Projects downward and outward from the bottom edge of ``bbox_xywh``
    ([nx, ny, nw, nh] in normalized coordinates) to approximate the standing
    zone in front of a sponsor stand or banner.
    """
    if (
        not isinstance(bbox_xywh, Sequence)
        or isinstance(bbox_xywh, (str, bytes, bytearray))
        or len(bbox_xywh) != 4
        or not all(_is_finite_number(v) for v in bbox_xywh)
    ):
        return [list(pt) for pt in DEFAULT_PERIMETER]

    bx, by, bw, bh = (
        float(bbox_xywh[0]),
        float(bbox_xywh[1]),
        float(bbox_xywh[2]),
        float(bbox_xywh[3]),
    )
    if bw <= 0.0 or bh <= 0.0:
        return [list(pt) for pt in DEFAULT_PERIMETER]

    bx = max(0.0, min(1.0, bx))
    by = max(0.0, min(1.0, by))
    bw = min(1.0 - bx, bw)
    bh = min(1.0 - by, bh)

    y_top = max(0.0, min(1.0, by + bh))
    y_bot = min(0.98, y_top + max(0.18, bh * 1.15))
    if y_bot - y_top < 0.08:
        y_top = max(0.0, y_bot - max(0.15, bh * 0.60))

    pad_top = bw * 0.15
    pad_bot = bw * 0.45

    tl_x = max(0.0, bx - pad_top)
    tr_x = min(1.0, bx + bw + pad_top)
    bl_x = max(0.0, bx - pad_bot)
    br_x = min(1.0, bx + bw + pad_bot)

    return [
        [round(tl_x, 4), round(y_top, 4)],
        [round(tr_x, 4), round(y_top, 4)],
        [round(br_x, 4), round(y_bot, 4)],
        [round(bl_x, 4), round(y_bot, 4)],
    ]


def _make_kalman(cx: float, cy: float, w: float, h: float) -> Any:
    """Create an 8-state, 4-measurement cv2.KalmanFilter for [cx, cy, w, h]."""
    if cv2 is None or np is None:
        return None

    kf = cv2.KalmanFilter(8, 4)
    kf.transitionMatrix = np.array(
        [
            [1, 0, 0, 0, 1, 0, 0, 0],
            [0, 1, 0, 0, 0, 1, 0, 0],
            [0, 0, 1, 0, 0, 0, 1, 0],
            [0, 0, 0, 1, 0, 0, 0, 1],
            [0, 0, 0, 0, 1, 0, 0, 0],
            [0, 0, 0, 0, 0, 1, 0, 0],
            [0, 0, 0, 0, 0, 0, 1, 0],
            [0, 0, 0, 0, 0, 0, 0, 1],
        ],
        dtype=np.float32,
    )
    kf.measurementMatrix = np.eye(4, 8, dtype=np.float32)
    kf.processNoiseCov = np.eye(8, dtype=np.float32) * 1e-3
    kf.processNoiseCov[4:, 4:] *= 5.0
    kf.measurementNoiseCov = np.eye(4, dtype=np.float32) * 1e-2
    kf.errorCovPost = np.eye(8, dtype=np.float32) * 0.1
    kf.statePost = np.array(
        [[float(cx)], [float(cy)], [float(w)], [float(h)], [0.0], [0.0], [0.0], [0.0]],
        dtype=np.float32,
    )
    return kf


def _predict_bbox(tr: dict[str, Any]) -> list[float]:
    """Predict next [nx, ny, nw, nh] from Kalman state, falling back to last bbox."""
    kf = tr.get("kf")
    if kf is None:
        return tr["bbox"]

    pred = kf.predict()
    cx = float(pred[0, 0])
    cy = float(pred[1, 0])
    pw = max(1e-4, float(pred[2, 0]))
    ph = max(1e-4, float(pred[3, 0]))
    return [cx - pw * 0.5, cy - ph * 0.5, pw, ph]


def _correct_kalman(kf: Any, bbox: list[float]) -> None:
    if kf is None or np is None:
        return
    nx, ny, nw, nh = bbox
    cx = nx + nw * 0.5
    cy = ny + nh * 0.5
    meas = np.array([[cx], [cy], [nw], [nh]], dtype=np.float32)
    kf.correct(meas)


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


def _normalize_hist(raw_hist: Any) -> Optional[list[float]]:
    if raw_hist is None or isinstance(raw_hist, (str, bytes, bytearray)):
        return None
    try:
        vals = [float(v) for v in raw_hist]
    except TypeError:
        return None
    if not vals or not all(math.isfinite(v) for v in vals):
        return None
    norm = math.sqrt(sum(v * v for v in vals))
    if norm <= 0.0:
        return None
    return [v / norm for v in vals]


def _cosine_similarity(hist_a: list[float], hist_b: list[float]) -> float:
    dot = sum(a * b for a, b in zip(hist_a, hist_b))
    return max(0.0, min(1.0, dot))


def _parse_detection(idx: int, box: Any) -> Optional[_Detection]:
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
    nx, ny, nw, nh = (
        float(raw_bbox[0]),
        float(raw_bbox[1]),
        float(raw_bbox[2]),
        float(raw_bbox[3]),
    )
    if nw <= 0.0 or nh <= 0.0:
        return None
    raw_conf = box.get("confidence", 0.0)
    conf = float(raw_conf) if _is_finite_number(raw_conf) else 0.0
    hist = _normalize_hist(box.get("hist"))
    return _Detection(idx=idx, bbox=[nx, ny, nw, nh], confidence=conf, hist=hist)


class DwellTracker:
    """Thread-safe per-source multi-person perimeter & dwell-time tracker."""

    def __init__(
        self,
        high_thr: float = _HIGH_CONF_THR,
        low_thr: float = _LOW_CONF_THR,
        max_lost_sec: float = _MAX_LOST_SEC,
        exit_grace_sec: float = _EXIT_GRACE_SEC,
        iou_thr: float = _MIN_IOU,
        dist_thr: float = _MAX_CENTROID_DIST,
    ) -> None:
        self._lock = threading.Lock()
        self._sources: dict[str, dict[str, Any]] = {}
        self._high_thr = float(high_thr)
        self._low_thr = float(low_thr)
        self._max_lost_sec = float(max_lost_sec)
        self._exit_grace_sec = float(exit_grace_sec)
        self._iou_thr = float(iou_thr)
        self._dist_thr = float(dist_thr)

    def _get_source_state(self, source_id: str) -> dict[str, Any]:
        state = self._sources.get(source_id)
        if state is None:
            state = {
                "tracks": {},
                "counted_attendees_total": 0,
                "next_track_id": 1,
                "entered_track_ids": set(),
                "counted_track_ids": set(),
                "track_max_dwell": {},
            }
            self._sources[source_id] = state
        return state

    def reset_source(self, source_id: str) -> None:
        """Clear all active tracks and counted attendee totals for source_id."""
        with self._lock:
            self._sources.pop(source_id, None)

    def get_source_stats(self, source_id: str) -> dict[str, Any]:
        """Return cumulative visitor pool and average dwell stats for source_id."""
        with self._lock:
            state = self._sources.get(source_id)
            if state is None:
                return {
                    "total_entered": 0,
                    "counted_visitors": 0,
                    "uncounted_passersby": 0,
                    "avg_dwell_sec": 0.0,
                }
            entered: set[int] = state["entered_track_ids"]
            counted: set[int] = state["counted_track_ids"]
            max_dwell: dict[int, float] = state["track_max_dwell"]
            total_entered = len(entered)
            counted_visitors = len(counted)
            uncounted_passersby = max(0, total_entered - counted_visitors)
            avg_dwell_sec = (
                round(sum(max_dwell.values()) / len(max_dwell), 1)
                if max_dwell
                else 0.0
            )
            return {
                "total_entered": total_entered,
                "counted_visitors": counted_visitors,
                "uncounted_passersby": uncounted_passersby,
                "avg_dwell_sec": avg_dwell_sec,
            }

    def _match_stage(
        self,
        track_ids: Sequence[int],
        tracks: dict[int, dict[str, Any]],
        pred_bboxes: dict[int, list[float]],
        dets: Sequence[_Detection],
    ) -> tuple[dict[int, int], set[int]]:
        """Greedy bipartite matching returning (det_idx -> track_id, matched_track_ids)."""
        candidates: list[tuple[float, int, int]] = []
        for tid in track_ids:
            tr = tracks[tid]
            tr_bbox = pred_bboxes[tid]
            tr_hist: Optional[list[float]] = tr.get("hist")
            for det in dets:
                iou = _compute_iou(tr_bbox, det.bbox)
                dist = _centroid_distance(tr_bbox, det.bbox)
                if iou < self._iou_thr and dist > self._dist_thr:
                    continue
                if (
                    tr_hist is not None
                    and det.hist is not None
                    and len(tr_hist) == len(det.hist)
                ):
                    app_sim = _cosine_similarity(tr_hist, det.hist)
                else:
                    app_sim = 0.5
                dist_score = max(0.0, 1.0 - dist / self._dist_thr) * 0.35
                score = iou + dist_score + app_sim * 0.25
                candidates.append((score, tid, det.idx))

        candidates.sort(key=lambda item: (-item[0], item[1], item[2]))
        matched_tracks: set[int] = set()
        matched_dets: dict[int, int] = {}
        for _score, tid, det_idx in candidates:
            if tid in matched_tracks or det_idx in matched_dets:
                continue
            matched_tracks.add(tid)
            matched_dets[det_idx] = tid
        return matched_dets, matched_tracks

    def update(
        self,
        source_id: str,
        person_boxes: list[dict[str, Any]],
        perimeter: list[list[float]] | None,
        min_dwell_sec: int = 5,
        dt_sec: float = 1.0,
        now_ts: Optional[float] = None,
        perimeter_enabled: bool = True,
    ) -> dict[str, Any]:
        """Update tracks for a single frame/tick and return dwell metrics."""
        polygon = normalize_perimeter(perimeter)
        now = time.monotonic() if now_ts is None else float(now_ts)
        dt = max(_MIN_DT_SEC, min(_MAX_DT_SEC, float(dt_sec)))
        effective_min_dwell = (
            int(min_dwell_sec) if int(min_dwell_sec) > 0 else ALLOWED_MIN_DWELL[0]
        )

        detections: list[_Detection] = []
        for raw_box in person_boxes:
            parsed = _parse_detection(len(detections), raw_box)
            if parsed is not None:
                detections.append(parsed)

        high_dets = [d for d in detections if d.confidence >= self._high_thr]
        low_dets = [
            d for d in detections if self._low_thr <= d.confidence < self._high_thr
        ]
        allow_low_spawn = (
            len(high_dets) == 0
            and len(detections) > 0
            and all(d.confidence >= _FALLBACK_SPAWN_MIN_CONF for d in detections)
        )

        with self._lock:
            state = self._get_source_state(source_id)
            tracks: dict[int, dict[str, Any]] = state["tracks"]

            # Prune stale tracks unseen beyond max_lost_sec
            stale_ids = [
                tid
                for tid, tr in tracks.items()
                if (now - tr["last_seen"]) > self._max_lost_sec
            ]
            for tid in stale_ids:
                del tracks[tid]

            # Predict Kalman state for all remaining active tracks
            pred_bboxes: dict[int, list[float]] = {
                tid: _predict_bbox(tr) for tid, tr in tracks.items()
            }

            # Stage 1: match high-confidence detections against all active tracks
            matched_dets, matched_tracks = self._match_stage(
                list(tracks.keys()), tracks, pred_bboxes, high_dets
            )

            # Stage 2: match low-confidence detections against unmatched tracks
            unmatched_tracks = [tid for tid in tracks if tid not in matched_tracks]
            if unmatched_tracks and low_dets:
                stage2_dets, stage2_tracks = self._match_stage(
                    unmatched_tracks, tracks, pred_bboxes, low_dets
                )
                matched_dets.update(stage2_dets)
                matched_tracks.update(stage2_tracks)

            tracked_people: list[dict[str, Any]] = []
            in_perimeter_count = 0
            newly_counted = 0

            for det in detections:
                tid = matched_dets.get(det.idx)
                if tid is None:
                    can_spawn = det.confidence >= self._high_thr or allow_low_spawn
                    if not can_spawn:
                        continue
                    tid = state["next_track_id"]
                    state["next_track_id"] += 1
                    nx, ny, nw, nh = det.bbox
                    tr = {
                        "track_id": tid,
                        "bbox": list(det.bbox),
                        "kf": _make_kalman(nx + nw * 0.5, ny + nh * 0.5, nw, nh),
                        "hist": det.hist,
                        "last_seen": now,
                        "last_in_zone_ts": None,
                        "dwell_sec": 0.0,
                        "counted": False,
                        "in_perimeter": False,
                    }
                    tracks[tid] = tr
                else:
                    tr = tracks[tid]
                    tr["bbox"] = list(det.bbox)
                    tr["last_seen"] = now
                    _correct_kalman(tr.get("kf"), det.bbox)
                    if det.hist is not None:
                        prev_hist = tr.get("hist")
                        if prev_hist is not None and len(prev_hist) == len(det.hist):
                            blended = [
                                0.75 * a + 0.25 * b for a, b in zip(prev_hist, det.hist)
                            ]
                            tr["hist"] = _normalize_hist(blended)
                        else:
                            tr["hist"] = det.hist

                nx, ny, nw, nh = det.bbox
                fx = nx + nw * 0.5
                fy = min(1.0, ny + nh)
                in_perim = point_in_polygon(fx, fy, polygon) if perimeter_enabled else False
                tr["in_perimeter"] = in_perim

                just_counted = False
                if perimeter_enabled:
                    if in_perim:
                        tr["dwell_sec"] += dt
                        tr["last_in_zone_ts"] = now
                        in_perimeter_count += 1
                        state["entered_track_ids"].add(tid)
                        prev_max = state["track_max_dwell"].get(tid, 0.0)
                        if tr["dwell_sec"] > prev_max:
                            state["track_max_dwell"][tid] = float(tr["dwell_sec"])
                    elif (
                        tr["last_in_zone_ts"] is not None
                        and (now - tr["last_in_zone_ts"]) > self._exit_grace_sec
                    ):
                        tr["dwell_sec"] = 0.0

                    if (
                        in_perim
                        and (tr["dwell_sec"] + _DWELL_EPS) >= effective_min_dwell
                        and not tr["counted"]
                    ):
                        tr["counted"] = True
                        just_counted = True
                        state["counted_attendees_total"] += 1
                        state["counted_track_ids"].add(tid)
                        newly_counted += 1

                    person_state = (
                        "qualified"
                        if tr["counted"]
                        else ("counting" if in_perim else "outside")
                    )
                    emitted_dwell = round(tr["dwell_sec"], 1)
                    emitted_counted = tr["counted"]
                else:
                    person_state = "outside"
                    emitted_dwell = 0.0
                    emitted_counted = False

                tracked_people.append(
                    {
                        "track_id": tid,
                        "bbox": list(det.bbox),
                        "feet_x": round(fx, 4),
                        "feet_y": round(fy, 4),
                        "confidence": det.confidence,
                        "in_perimeter": in_perim,
                        "state": person_state,
                        "dwell_sec": emitted_dwell,
                        "min_dwell_sec": effective_min_dwell,
                        "counted": emitted_counted,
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
