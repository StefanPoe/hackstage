"""Tests for the SPONSURF CV engine (detector + media ingest).

Run from the repo root or backend/:  ``python -m pytest backend/tests -q``
All network access is stubbed, so the suite is deterministic and offline.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database  # noqa: E402
from cv_engine import detector, media_ingest  # noqa: E402

np = pytest.importorskip("numpy") if detector.NUMPY_AVAILABLE else None
cv2 = detector.cv2

needs_cv = pytest.mark.skipif(not detector.CV2_AVAILABLE, reason="opencv-python not installed")
needs_hog = pytest.mark.skipif(not detector.HOG_AVAILABLE, reason="OpenCV HOGDescriptor unavailable (OpenCV 5.x)")

VALID_KINDS = set(detector.DETECTION_KINDS)
_REAL_RUN_OCR = detector._run_ocr


# --------------------------------------------------------------------------- #
# Fixtures & synthetic media
# --------------------------------------------------------------------------- #


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    """Redirect logos/evidence/db into tmp, disable network + OCR by default."""
    data = tmp_path / "data"
    logos, evidence, uploads = data / "logos", data / "evidence", data / "uploads"
    for d in (logos, evidence, uploads):
        d.mkdir(parents=True)
    monkeypatch.setattr(database, "DB_DIR", data)
    monkeypatch.setattr(database, "DB_PATH", data / "test.db")
    monkeypatch.setattr(database, "LOGOS_DIR", logos)
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence)
    monkeypatch.setattr(database, "UPLOADS_DIR", uploads)
    monkeypatch.setenv("SPONSURF_OFFLINE", "1")
    monkeypatch.setattr(detector, "_run_ocr", lambda frame: [])
    detector.clear_logo_cache()
    yield {"logos": logos, "evidence": evidence}
    detector.clear_logo_cache()


def make_logo(seed: int = 7, size: tuple[int, int] = (240, 170), text: str = "ACME"):
    """Feature-rich synthetic logo (random shapes + text) as a BGR array."""
    rng = np.random.default_rng(seed)
    w, h = size
    img = np.full((h, w, 3), 255, np.uint8)
    for _ in range(28):
        color = tuple(int(c) for c in rng.integers(0, 230, 3))
        x0, y0 = int(rng.integers(0, w - 20)), int(rng.integers(0, h - 20))
        x1, y1 = x0 + int(rng.integers(10, 60)), y0 + int(rng.integers(10, 50))
        if rng.random() < 0.5:
            cv2.rectangle(img, (x0, y0), (min(x1, w - 1), min(y1, h - 1)), color, -1)
        else:
            cv2.circle(img, (x0 + 10, y0 + 10), int(rng.integers(5, 22)), color, -1)
    cv2.putText(img, text, (18, h // 2 + 18), cv2.FONT_HERSHEY_SIMPLEX, 1.9, (0, 0, 0), 5, cv2.LINE_AA)
    cv2.rectangle(img, (2, 2), (w - 3, h - 3), (0, 0, 0), 3)
    return img


def make_frame(logo=None, size=(960, 640), at=(360, 240), scale=1.0, bg_seed=99):
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    frame = np.stack([(xx * 120 // w + 60), (yy * 90 // h + 70), np.full_like(xx, 110)], axis=-1).astype(np.uint8)
    if logo is not None:
        if scale != 1.0:
            logo = cv2.resize(logo, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        lh, lw = logo.shape[:2]
        x, y = at
        frame[y:y + lh, x:x + lw] = logo
    return frame


def png_bytes(img) -> bytes:
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


@pytest.fixture
def acme_brand(isolated_env):
    logo = make_logo()
    cv2.imwrite(str(isolated_env["logos"] / "acme.png"), logo)
    return {"id": "brand-acme", "name": "Acme", "logo_url": "/media/logos/acme.png",
            "keywords": ["acme energy", "#acme"]}, logo


@pytest.fixture
def other_brand(isolated_env):
    logo = make_logo(seed=1234, text="ZETA")
    cv2.imwrite(str(isolated_env["logos"] / "zeta.png"), logo)
    return {"id": "brand-zeta", "name": "Zeta Motors", "logo_url": "/media/logos/zeta.png",
            "keywords_json": json.dumps(["zeta", "zetamotors"])}, logo


def iou(a: dict, b: dict) -> float:
    ix = max(0, min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"]))
    iy = max(0, min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"]))
    inter = ix * iy
    return inter / float(a["w"] * a["h"] + b["w"] * b["h"] - inter)


def assert_valid_detection(det: dict) -> None:
    assert det["kind"] in VALID_KINDS
    assert isinstance(det["brand_id"], str) and det["brand_id"]
    assert isinstance(det["value"], float) and det["value"] >= 0
    assert 0.0 <= det["confidence"] <= 1.0
    assert isinstance(det["metadata"], dict)


# --------------------------------------------------------------------------- #
# Import guards / brands
# --------------------------------------------------------------------------- #


def test_engine_capabilities_reported():
    caps = detector.engine_capabilities()
    for key in ("numpy", "opencv", "pillow", "rapidfuzz", "ocr", "orb_logo_matching", "hog_people"):
        assert key in caps


def test_import_without_optional_dependencies():
    """Importing + calling the engine must never crash when cv2/PIL/rapidfuzz/OCR are missing."""
    import subprocess

    script = f"""
import sys
BLOCKED = ("cv2", "PIL", "rapidfuzz", "rapidocr_onnxruntime")
class Blocker:
    def find_spec(self, name, path=None, target=None):
        if name.split(".")[0] in BLOCKED:
            raise ImportError("blocked " + name)
sys.meta_path.insert(0, Blocker())
sys.path.insert(0, {str(BACKEND_DIR)!r})
from cv_engine import detector, media_ingest
assert not (detector.CV2_AVAILABLE or detector.PIL_AVAILABLE or detector.RAPIDFUZZ_AVAILABLE)
r = detector.analyze_frame(b"\\x89PNG garbage", [{{"id": "a", "name": "Acme"}}], "s")
assert r["detections"] == [] and "error" in r["engine_info"]
assert "error" in detector.analyze_video_file("missing.mp4", [], "s")["engine_info"]
assert detector.match_brands_in_text("I love ACME", [{{"id": "a", "name": "Acme"}}])[0]["brand_id"] == "a"
dets = media_ingest.analyze_social_url("https://x.com/acme/status/1", "social_post", [{{"id": "a", "name": "Acme"}}],
                                       "s", caption_text="#acme", fetch_remote=False)["detections"]
assert dets and dets[0]["kind"] == "social_mention"
assert media_ingest.generate_simulated_detections([{{"id": "a", "name": "Acme"}}], "s", "cctv", seed=1)
print("OK")
"""
    proc = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, timeout=120)
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout.strip().endswith("OK")


def test_normalize_brands_handles_keywords_json_and_dedupes():
    brands = detector.normalize_brands([
        {"id": 1, "name": "Acme", "keywords_json": '["acme", "Acme Energy", "acme"]'},
        {"id": 1, "name": "dup"},
        {"name": "missing id"},
        None,
    ])
    assert len(brands) == 1
    assert brands[0]["id"] == "1"
    assert brands[0]["keywords"] == ["acme", "Acme Energy"]


def test_load_brands_from_db(isolated_env):
    database.init_db()
    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT INTO brands (id, name, logo_url, keywords_json) VALUES (?, ?, ?, ?)",
            ("b1", "Acme", "/media/logos/acme.png", json.dumps(["acme", "acme energy"])),
        )
        conn.execute("INSERT INTO brands (id, name) VALUES (?, ?)", ("b2", "Bolt"))
        conn.commit()
    finally:
        conn.close()
    brands = detector.load_brands_from_db()
    assert [b["id"] for b in brands] == ["b1", "b2"]
    assert brands[0]["keywords"] == ["acme", "acme energy"]
    assert brands[0]["logo_url"] == "/media/logos/acme.png"
    assert brands[1]["keywords"] == []


def test_load_brands_from_db_without_tables_returns_empty(isolated_env):
    assert detector.load_brands_from_db() == []


# --------------------------------------------------------------------------- #
# Text matching
# --------------------------------------------------------------------------- #


def test_match_brands_in_text_variants():
    brands = [{"id": "rb", "name": "Red Bull", "keywords": ["redbull"]}, {"id": "hp", "name": "HP"}]
    hits = {m["brand_id"]: m for m in detector.match_brands_in_text("Huge RED-BULL energy! red bull again", brands)}
    assert "rb" in hits and hits["rb"]["score"] == 1.0 and hits["rb"]["count"] == 2
    assert "hp" not in hits  # short terms require word boundaries
    assert detector.match_brands_in_text("shop at hp store", brands)[0]["brand_id"] == "hp"
    assert detector.match_brands_in_text("", brands) == []
    assert detector.match_brands_in_text("nothing relevant", brands) == []


# --------------------------------------------------------------------------- #
# Frame analysis
# --------------------------------------------------------------------------- #


@needs_cv
def test_analyze_frame_bytes_returns_contract_and_evidence(isolated_env):
    frame = make_frame()
    result = detector.analyze_frame(png_bytes(frame), [], "cam-1")
    assert set(result) >= {"detections", "boxes", "people_count", "evidence_url", "engine_info"}
    assert result["detections"] == []
    assert isinstance(result["people_count"], int)
    assert result["engine_info"]["frame_size"] == {"width": 960, "height": 640}
    url = result["evidence_url"]
    assert url and url.startswith("/media/evidence/") and url.endswith(".jpg")
    saved = isolated_env["evidence"] / url.rsplit("/", 1)[-1]
    assert saved.is_file() and saved.stat().st_size > 0


@needs_cv
def test_analyze_frame_accepts_numpy_gray_and_bgra():
    gray = np.full((240, 320), 128, np.uint8)
    bgra = np.zeros((240, 320, 4), np.uint8)
    for arr in (gray, bgra):
        result = detector.analyze_frame(arr, [], "cam-np", save_evidence=False)
        assert result["engine_info"]["frame_size"] == {"width": 320, "height": 240}
        assert result["evidence_url"] is None


def test_analyze_frame_invalid_input_does_not_crash():
    for bad in (b"", b"not an image", None, 12345):
        result = detector.analyze_frame(bad, [{"id": "b", "name": "B"}], "cam-x")
        assert result["detections"] == [] and result["people_count"] == 0
        assert result["evidence_url"] is None
        assert "error" in result["engine_info"]


@needs_cv
@pytest.mark.parametrize("scale,at", [(1.0, (360, 240)), (0.75, (80, 120)), (1.4, (500, 250))])
def test_logo_matching_detects_brand_and_box(acme_brand, scale, at):
    brand, logo = acme_brand
    frame = make_frame(logo, at=at, scale=scale)
    result = detector.analyze_frame(frame, [brand], "cam-2", detect_people=False)
    logos = [d for d in result["detections"] if d["kind"] == "logo_screentime"]
    assert len(logos) == 1
    det = logos[0]
    assert_valid_detection(det)
    assert det["brand_id"] == "brand-acme" and det["brand_name"] == "Acme"
    assert det["value"] == 1.0 and det["confidence"] > 0.3
    assert det["metadata"]["orb"]["inliers"] >= detector.MIN_INLIERS
    assert det["evidence_url"] == result["evidence_url"]
    lh, lw = round(logo.shape[0] * scale), round(logo.shape[1] * scale)
    box = next(b for b in result["boxes"] if b["kind"] == "logo")
    assert iou(box, {"x": at[0], "y": at[1], "w": lw, "h": lh}) > 0.6


@needs_cv
def test_logo_matching_distinguishes_brands(acme_brand, other_brand):
    (acme, acme_logo), (zeta, _) = acme_brand, other_brand
    result = detector.analyze_frame(make_frame(acme_logo), [acme, zeta], "cam-3", save_evidence=False,
                                    detect_people=False)
    assert {d["brand_id"] for d in result["detections"]} == {"brand-acme"}
    assert result["engine_info"]["logos_checked"] == 2


@needs_cv
def test_no_logo_detection_on_unrelated_frame(acme_brand):
    brand, _ = acme_brand
    clutter = make_frame(make_logo(seed=555, text="NOPE"))
    result = detector.analyze_frame(clutter, [brand], "cam-4", save_evidence=False, detect_people=False)
    assert [d for d in result["detections"] if d["kind"] == "logo_screentime"] == []


@needs_cv
def test_missing_logo_is_reported_not_fatal(isolated_env):
    brand = {"id": "ghost", "name": "Ghost", "logo_url": "/media/logos/does-not-exist.png"}
    result = detector.analyze_frame(make_frame(), [brand], "cam-5", save_evidence=False)
    assert result["engine_info"]["logos_missing"] == ["ghost"]


@needs_cv
def test_logo_descriptor_cache(acme_brand, monkeypatch):
    brand, logo = acme_brand
    calls = []
    real = detector._build_logo_entry
    monkeypatch.setattr(detector, "_build_logo_entry", lambda p: calls.append(p) or real(p))
    frame = make_frame(logo)
    for _ in range(3):
        detector.analyze_frame(frame, [brand], "cam-6", save_evidence=False, detect_people=False)
    assert len(calls) == 1
    assert len(detector._LOGO_CACHE) == 1


@needs_cv
def test_logo_resolved_by_brand_id_fallback(isolated_env):
    logo = make_logo(seed=21, text="KIWI")
    cv2.imwrite(str(isolated_env["logos"] / "brand-kiwi.png"), logo)
    brand = {"id": "brand-kiwi", "name": "Kiwi"}
    result = detector.analyze_frame(make_frame(logo), [brand], "cam-7", save_evidence=False, detect_people=False)
    assert [d["brand_id"] for d in result["detections"]] == ["brand-kiwi"]


@needs_cv
def test_ocr_keyword_matching(monkeypatch):
    monkeypatch.setattr(detector, "_run_ocr", lambda frame: [
        {"text": "Powered by ACME ENERGY", "score": 0.9, "box": {"x": 10, "y": 20, "w": 200, "h": 40}},
        {"text": "random banner", "score": 0.95, "box": {"x": 0, "y": 0, "w": 10, "h": 10}},
    ])
    brands = [{"id": "acme", "name": "Acme"}, {"id": "zeta", "name": "Zeta"}]
    result = detector.analyze_frame(make_frame(), brands, "cam-ocr", save_evidence=False, detect_people=False)
    assert [d["brand_id"] for d in result["detections"]] == ["acme"]
    det = result["detections"][0]
    assert det["metadata"]["methods"] == ["ocr"] and det["confidence"] == pytest.approx(0.9)
    assert any(b["kind"] == "text" and b["brand_id"] == "acme" for b in result["boxes"])
    assert result["engine_info"]["ocr_texts"] == ["Powered by ACME ENERGY", "random banner"]


@needs_cv
def test_stand_people_attribution(monkeypatch):
    people = [{"x": 10, "y": 10, "w": 60, "h": 120, "confidence": 0.8},
              {"x": 200, "y": 40, "w": 60, "h": 120, "confidence": 0.6}]
    monkeypatch.setattr(detector, "_detect_people", lambda frame: [dict(p) for p in people])
    a, b = {"id": "a", "name": "Alpha"}, {"id": "b", "name": "Beta"}
    frame = make_frame()

    single = detector.analyze_frame(frame, [a], "cam-s", save_evidence=False)
    assert single["people_count"] == 2
    stand = [d for d in single["detections"] if d["kind"] == "stand_people"]
    assert len(stand) == 1 and stand[0]["brand_id"] == "a" and stand[0]["value"] == 2.0
    assert stand[0]["confidence"] == pytest.approx(0.7)
    assert sum(1 for bx in single["boxes"] if bx["kind"] == "person") == 2

    ambiguous = detector.analyze_frame(frame, [a, b], "cam-s", save_evidence=False)
    assert ambiguous["people_count"] == 2 and ambiguous["detections"] == []

    pinned = detector.analyze_frame(frame, [a, b], "cam-s", save_evidence=False, stand_brand_id="b")
    assert [(d["brand_id"], d["kind"]) for d in pinned["detections"]] == [("b", "stand_people")]


@needs_hog
def test_hog_people_detector_runs_on_empty_scene():
    result = detector.analyze_frame(make_frame(), [], "cam-hog", save_evidence=False)
    assert result["people_count"] == 0
    assert result["engine_info"]["people_detector"] == "hog"


@needs_cv
def test_detection_matches_schema(acme_brand):
    pydantic = pytest.importorskip("pydantic")  # noqa: F841
    from schemas import DetectionEvent

    brand, logo = acme_brand
    result = detector.analyze_frame(make_frame(logo), [brand], "cam-schema", detect_people=False)
    for det in result["detections"]:
        event = DetectionEvent(**det)
        assert isinstance(event.created_at, datetime)


# --------------------------------------------------------------------------- #
# Video analysis
# --------------------------------------------------------------------------- #


@needs_cv
def test_analyze_video_file_aggregates_screentime(acme_brand, tmp_path):
    brand, logo = acme_brand
    path = tmp_path / "clip.avi"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 10.0, (640, 480))
    if not writer.isOpened():
        pytest.skip("MJPG VideoWriter unavailable")
    for i in range(30):  # 3 s @ 10 fps; logo visible during the first 2 s
        writer.write(make_frame(logo if i < 20 else None, size=(640, 480), at=(200, 150)))
    writer.release()

    result = detector.analyze_video_file(path, [brand], "vid-1", sample_every_sec=0.5, max_frames=20)
    info = result["engine_info"]
    assert info["frames_sampled"] == 6 and info["sample_interval_sec"] == pytest.approx(0.5)
    logos = [d for d in result["detections"] if d["kind"] == "logo_screentime"]
    assert len(logos) == 1
    assert logos[0]["value"] == pytest.approx(2.0)
    assert logos[0]["metadata"]["frames_detected"] == 4
    assert logos[0]["metadata"]["last_seen_sec"] == pytest.approx(1.5)
    assert result["evidence_url"] and logos[0]["evidence_url"] == result["evidence_url"]
    assert len(result["timeline"]) == 6

    capped = detector.analyze_video_file(path, [brand], "vid-1", sample_every_sec=0.5, max_frames=2,
                                         save_evidence=False)
    assert capped["engine_info"]["frames_sampled"] == 2 and capped["evidence_url"] is None


def test_analyze_video_file_missing_file(tmp_path):
    result = detector.analyze_video_file(tmp_path / "nope.mp4", [], "vid-x")
    assert result["detections"] == [] and "error" in result["engine_info"]


# --------------------------------------------------------------------------- #
# YouTube ingest
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("url,expected", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "dQw4w9WgXcQ"),
    ("https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"),
    ("https://m.youtube.com/live/dQw4w9WgXcQ?feature=share", "dQw4w9WgXcQ"),
    ("https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://evil-youtube.com/watch?v=dQw4w9WgXcQ", None),
    ("https://www.youtube.com/@acme", None),
    ("", None),
])
def test_extract_youtube_id(url, expected):
    assert media_ingest.extract_youtube_id(url) == expected


def test_youtube_offline_fallback_uses_caption_text():
    brands = [{"id": "acme", "name": "Acme"}, {"id": "zeta", "name": "Zeta"}]
    result = media_ingest.analyze_youtube_url(
        "https://youtu.be/dQw4w9WgXcQ", brands, "yt-1",
        caption_text="Thanks to Acme for the drinks! Seriously, acme rocks.",
    )
    assert result["video_id"] == "dQw4w9WgXcQ" and result["online"] is False
    assert [(d["brand_id"], d["kind"], d["value"]) for d in result["detections"]] == [("acme", "audio_shoutout", 2.0)]


@needs_cv
def test_youtube_with_metadata_and_thumbnail(acme_brand, monkeypatch):
    brand, logo = acme_brand
    zeta = {"id": "zeta", "name": "Zeta"}
    thumb = cv2.imencode(".jpg", make_frame(logo, size=(480, 360), at=(120, 90)), [cv2.IMWRITE_JPEG_QUALITY, 95])[1]
    requested = []

    def fake_get(url, *args, **kwargs):
        requested.append(url)
        if "oembed" in url:
            return json.dumps({"title": "LIVE: main stage presented by Acme #AcmeEnergy",
                               "author_name": "Hackstage TV",
                               "author_url": "https://www.youtube.com/@hackstage"}).encode()
        if "i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" in url:
            return thumb.tobytes()
        return None

    monkeypatch.setattr(media_ingest, "_http_get", fake_get)
    result = media_ingest.analyze_youtube_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ", [brand, zeta], "yt-2",
                                              caption_text="shout out to zeta")
    assert result["online"] is True
    assert result["metadata"]["title"].startswith("LIVE")
    by_kind = {(d["brand_id"], d["kind"]): d for d in result["detections"]}
    assert set(by_kind) == {("brand-acme", "social_mention"), ("brand-acme", "logo_screentime"),
                            ("zeta", "audio_shoutout")}
    mention = by_kind[("brand-acme", "social_mention")]
    assert mention["value"] == 2.0 and set(mention["metadata"]["fields"]) == {"title", "title_hashtag"}
    assert by_kind[("brand-acme", "logo_screentime")]["metadata"]["origin"] == "youtube_thumbnail"
    assert result["evidence_url"] and all(d["evidence_url"] == result["evidence_url"] for d in result["detections"])
    assert any("oembed" in u for u in requested)
    for det in result["detections"]:
        assert_valid_detection(det)


def test_youtube_invalid_url_is_safe():
    result = media_ingest.analyze_youtube_url("https://example.com/video", [{"id": "a", "name": "A"}], "yt-x")
    assert result["video_id"] is None and result["detections"] == [] and "error" in result


def test_http_get_respects_offline_and_scheme(monkeypatch):
    assert media_ingest._http_get("https://www.youtube.com") is None  # SPONSURF_OFFLINE=1
    monkeypatch.delenv("SPONSURF_OFFLINE")
    assert media_ingest._http_get("file:///etc/passwd") is None


# --------------------------------------------------------------------------- #
# Social ingest
# --------------------------------------------------------------------------- #


def test_hashtag_mention_and_handle_extraction():
    text = "Great day with #RedBull and @acme.official! mail me@x.com #RedBull #a"
    assert media_ingest.extract_hashtags(text) == ["RedBull"]
    assert media_ingest.extract_mentions(text) == ["acme.official"]
    assert media_ingest.url_handles("https://www.tiktok.com/@acme/video/7311111111111") == ["acme"]
    assert media_ingest.url_handles("https://www.instagram.com/p/Cx1AbC9dEfG/") == []
    assert media_ingest.detect_platform("https://x.com/acme/status/1") == "x"
    assert media_ingest.detect_platform("https://www.instagram.com/p/abc") == "instagram"


def test_social_url_and_caption_mentions():
    brands = [
        {"id": "rb", "name": "Red Bull"},
        {"id": "acme", "name": "Acme", "keywords": ["acme energy"]},
        {"id": "zeta", "name": "Zeta Motors"},
    ]
    result = media_ingest.analyze_social_url(
        "https://www.tiktok.com/@acme/video/7311111111111", "tiktok", brands, "post-1",
        caption_text="Backstage vibes #RedBullRacing with @acme_official - love Acme Energy!",
    )
    assert result["platform"] == "tiktok" and result["source_type"] == "tiktok"
    by_brand = {d["brand_id"]: d for d in result["detections"]}
    assert set(by_brand) == {"rb", "acme"}
    assert all(d["kind"] == "social_mention" for d in result["detections"])
    assert by_brand["rb"]["metadata"]["fields"] == ["hashtag"]
    assert set(by_brand["acme"]["metadata"]["fields"]) == {"url", "mention", "caption"}
    assert by_brand["acme"]["value"] == 3.0
    for det in result["detections"]:
        assert_valid_detection(det)


@needs_cv
def test_social_opengraph_text_and_image(acme_brand, monkeypatch):
    brand, logo = acme_brand
    image = png_bytes(make_frame(logo, size=(800, 600), at=(250, 200)))
    html = """<html><head><title>fallback</title>
        <meta property="og:title" content="Festival recap" />
        <meta property="og:description" content="Huge thanks to ACME #acme" />
        <meta property="og:image" content="/img/post.png" /></head><body></body></html>"""

    def fake_get(url, *args, **kwargs):
        if url == "https://www.instagram.com/p/Cx1AbC9dEfG/":
            return html.encode()
        if url == "https://www.instagram.com/img/post.png":
            return image
        return None

    monkeypatch.setattr(media_ingest, "_http_get", fake_get)
    result = media_ingest.analyze_social_url("https://www.instagram.com/p/Cx1AbC9dEfG/", "social_post",
                                             [brand], "post-2")
    assert result["online"] is True and result["og"]["image"] == "https://www.instagram.com/img/post.png"
    by_kind = {d["kind"]: d for d in result["detections"]}
    assert set(by_kind) == {"social_mention", "logo_screentime"}
    assert set(by_kind["social_mention"]["metadata"]["fields"]) == {"og_description", "og_description_hashtag"}
    assert by_kind["logo_screentime"]["metadata"]["origin"] == "og_image"
    assert result["evidence_url"].startswith("/media/evidence/")


def test_parse_opengraph_fallbacks():
    og = media_ingest.parse_opengraph(
        '<title> Page </title><meta name="twitter:description" content="tw desc">'
        '<meta name="twitter:image" content="https://cdn.x/i.jpg">', "https://x.com/a"
    )
    assert og == {"title": "Page", "description": "tw desc", "image": "https://cdn.x/i.jpg", "site_name": None}


def test_social_no_brands_or_no_match():
    assert media_ingest.analyze_social_url("https://x.com/foo/status/1", "social_post", [], "p")["detections"] == []
    result = media_ingest.analyze_social_url("https://x.com/foo/status/1", "tagged_post",
                                             [{"id": "a", "name": "Acme"}], "p", caption_text="#sunset @friend")
    assert result["detections"] == []


def test_social_delegates_youtube_urls():
    result = media_ingest.analyze_social_url("https://youtu.be/dQw4w9WgXcQ", "youtube_live",
                                             [{"id": "a", "name": "Acme"}], "p", caption_text="acme!")
    assert result["source_type"] == "youtube_live" and result["video_id"] == "dQw4w9WgXcQ"


# --------------------------------------------------------------------------- #
# Simulator
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("source_type", ["cctv", "youtube_live", "social_post", "tiktok", "tagged_post", "other"])
def test_simulator_empty_brands_returns_nothing(source_type):
    assert media_ingest.generate_simulated_detections([], "src", source_type) == []
    assert media_ingest.generate_simulated_detections(None, "src", source_type) == []


@pytest.mark.parametrize("source_type,allowed", [
    ("cctv", {"logo_screentime", "stand_people"}),
    ("youtube_live", {"logo_screentime", "audio_shoutout"}),
    ("social_post", {"social_mention", "logo_screentime"}),
    ("tiktok", {"social_mention", "logo_screentime", "audio_shoutout"}),
    ("tagged_post", {"social_mention"}),
])
def test_simulator_only_uses_passed_brands(source_type, allowed):
    brands = [{"id": "a", "name": "Alpha"}, {"id": "b", "name": "Beta", "keywords_json": '["beta"]'}]
    for seed in range(20):
        dets = media_ingest.generate_simulated_detections(brands, "src-9", source_type, seed=seed)
        assert dets, "populated brands must yield detections"
        for det in dets:
            assert_valid_detection(det)
            assert det["brand_id"] in {"a", "b"}
            assert det["kind"] in allowed
            assert det["source_id"] == "src-9"
            assert det["metadata"]["simulated"] is True
            if det["kind"] in ("stand_people", "audio_shoutout", "social_mention"):
                assert det["value"] == int(det["value"]) and det["value"] >= 1


def test_simulator_is_reproducible_with_seed():
    brands = [{"id": "a", "name": "Alpha"}]
    run1 = media_ingest.generate_simulated_detections(brands, "s", "cctv", seed=42)
    run2 = media_ingest.generate_simulated_detections(brands, "s", "cctv", seed=42)
    strip = lambda ds: [(d["brand_id"], d["kind"], d["value"], d["confidence"]) for d in ds]  # noqa: E731
    assert strip(run1) == strip(run2)


@pytest.mark.skipif(not (detector.APPLE_VISION_AVAILABLE and detector.CV2_AVAILABLE), reason="Apple Vision OCR only on macOS")
def test_apple_vision_ocr_reads_brand_text(monkeypatch):
    import cv2
    import numpy as np

    monkeypatch.delenv("SPONSURF_DISABLE_OCR", raising=False)
    monkeypatch.setattr(detector, "_run_ocr", _REAL_RUN_OCR)
    caps = detector.engine_capabilities()
    assert caps["apple_vision_ocr"] is True
    assert caps["ocr_backend"] == "apple_vision"

    frame = np.full((240, 640, 3), 255, dtype=np.uint8)
    cv2.putText(frame, "REDBULL STAGE", (40, 145), cv2.FONT_HERSHEY_SIMPLEX, 2.0, (10, 10, 10), 5, cv2.LINE_AA)

    brands = [{"id": "rb1", "name": "RedBull", "keywords_json": '["redbull"]'}]
    res = detector.analyze_frame(frame, brands, source_id="src-ocr", save_evidence=False)
    matched = [d for d in res["detections"] if d["brand_id"] == "rb1"]
    assert matched, f"Expected Apple Vision OCR to detect RedBull, got: {res}"
    assert res["boxes"], "Expected at least one OCR bounding box"


def test_analyze_frame_skips_when_camera_offline(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    import database
    from main import app

    db_file = tmp_path / "test_offline_cv.db"
    monkeypatch.setattr(database, "DB_PATH", db_file)
    database.init_db()

    with TestClient(app) as client:
        create_res = client.post(
            "/api/cv/sources",
            json={"name": "Gate Cam", "source_type": "cctv", "url": "webcam://gate"},
        )
        assert create_res.status_code == 201
        source_id = create_res.json()["id"]

        toggle_res = client.patch(
            f"/api/cv/sources/{source_id}/state",
            json={"state": "idle"},
        )
        assert toggle_res.status_code == 200
        assert toggle_res.json()["state"] == "idle"

        res = client.post(
            "/api/cv/analyze-frame",
            data={"source_id": source_id, "source_name": "Gate Cam"},
            files={"file": ("frame.jpg", b"\xff\xd8\xff\xe0dummy-jpeg", "image/jpeg")},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["cv_paused_inactive"] is True
        assert body["source"]["state"] == "idle"
        assert body["people_count"] == 0
        assert body["tracked_people"] == []
        assert body["counted_attendees"] == 0
        assert body["detections"] == []

        dets = client.get(f"/api/cv/detections?source_id={source_id}").json()
        assert dets == []

