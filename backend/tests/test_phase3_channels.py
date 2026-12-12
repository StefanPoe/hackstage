"""Tests for SPONSURF Phase 3 channel, hashtag/location, and livestream scraper."""

from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database  # noqa: E402
from cv_engine import channel_scraper  # noqa: E402

SAMPLE_BRANDS = [
    {"id": "b1", "name": "Red Bull", "keywords": ["RedBull", "Gives You Wings"]},
    {"id": "b2", "name": "Spotify", "keywords": ["Spotify Live"]},
]


@pytest.fixture(autouse=True)
def isolated_evidence_env(tmp_path, monkeypatch):
    """Isolate EVIDENCE_DIR into tmp_path and force offline mode by default."""
    evidence = tmp_path / "evidence"
    evidence.mkdir(parents=True)
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence)
    monkeypatch.setenv("SPONSURF_OFFLINE", "1")
    return evidence


def test_format_timestamp():
    assert channel_scraper.format_timestamp(0) == "00:00:00"
    assert channel_scraper.format_timestamp(65) == "00:01:05"
    assert channel_scraper.format_timestamp(3661) == "01:01:01"
    assert channel_scraper.format_timestamp(-10) == "00:00:00"


def test_build_youtube_deeplink():
    link1 = channel_scraper.build_youtube_deeplink("https://www.youtube.com/watch?v=dQw4w9WgXcQ", 95)
    assert "v=dQw4w9WgXcQ" in link1
    assert "t=95s" in link1

    link2 = channel_scraper.build_youtube_deeplink("https://youtu.be/abc123XYZ?t=10s", 240)
    assert "t=240s" in link2
    assert "t=10s" not in link2

    link3 = channel_scraper.build_youtube_deeplink("", 30)
    assert link3 == "https://www.youtube.com/watch?t=30s"


def test_render_capture_screenshot_creates_file(isolated_evidence_env):
    url = channel_scraper.render_capture_screenshot(
        platform="instagram",
        content_type="reel",
        author_handle="sponsurf_fest",
        caption="Opening night powered by Red Bull!",
        brand_name="Red Bull",
        hashtag_or_location="#SponsurfFest",
    )
    assert url.startswith("/media/evidence/")
    filename = url.split("/")[-1]
    saved = isolated_evidence_env / filename
    assert saved.exists()
    assert saved.stat().st_size > 100
    assert saved.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"


def test_render_capture_screenshot_with_source_image_and_fallback(isolated_evidence_env, monkeypatch):
    src_bytes = channel_scraper._minimal_png_bytes(width=40, height=30, rgb=(220, 38, 38))
    url_img = channel_scraper.render_capture_screenshot(
        platform="tiktok",
        content_type="tiktok",
        author_handle="@dj_nova",
        caption="Backstage with Spotify",
        brand_name="Spotify",
        source_image_bytes=src_bytes,
    )
    assert (isolated_evidence_env / url_img.split("/")[-1]).exists()

    monkeypatch.setattr(channel_scraper, "PIL_AVAILABLE", False)
    url_fallback = channel_scraper.render_capture_screenshot(
        platform="hashtag",
        content_type="tagged_post",
        author_handle="fan1",
        caption="Festival vibes",
        brand_name="Red Bull",
    )
    saved_fb = isolated_evidence_env / url_fallback.split("/")[-1]
    assert saved_fb.exists()
    assert saved_fb.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"


def test_scan_channel_youtube_timestamp_only(isolated_evidence_env):
    channel = {
        "id": "yt-main",
        "platform": "youtube",
        "name": "Main Stage Livestream",
        "url": "https://www.youtube.com/watch?v=fest2026live",
    }
    res = channel_scraper.scan_channel(
        channel,
        SAMPLE_BRANDS,
        sample_text="02:15 Red Bull stage takeover\n05:30 Spotify DJ set",
        offline=True,
    )
    assert res["social_captures"] == []
    assert len(res["livestream_timestamps"]) == 2
    assert res["items_scanned"] >= 1
    assert list(isolated_evidence_env.iterdir()) == []  # NO video or media stored

    by_brand = {item["brand_id"]: item for item in res["livestream_timestamps"]}
    assert by_brand["b1"]["timestamp_sec"] == 135
    assert by_brand["b1"]["timestamp_label"] == "00:02:15"
    assert "t=135s" in by_brand["b1"]["livestream_url"]
    assert by_brand["b2"]["timestamp_sec"] == 330
    assert by_brand["b2"]["timestamp_label"] == "00:05:30"
    for item in res["livestream_timestamps"]:
        assert {"brand_id", "brand_name", "livestream_title", "livestream_url", "timestamp_sec", "timestamp_label", "method", "confidence"} <= set(item.keys())


def test_scan_channel_instagram_and_tiktok(isolated_evidence_env):
    ig_res = channel_scraper.scan_channel(
        {"id": "ig-1", "platform": "instagram", "handle": "@festival_official"},
        SAMPLE_BRANDS,
        sample_text="Shoutout to Red Bull for fueling the crowd!",
        offline=True,
    )
    assert ig_res["livestream_timestamps"] == []
    assert len(ig_res["social_captures"]) == 1
    cap = ig_res["social_captures"][0]
    assert cap["brand_id"] == "b1"
    assert cap["platform"] == "instagram"
    assert cap["screenshot_url"].startswith("/media/evidence/")
    assert (isolated_evidence_env / cap["screenshot_url"].split("/")[-1]).exists()
    assert ig_res["detections"][0]["kind"] == "social_mention"

    tt_res = channel_scraper.scan_channel(
        {"id": "tt-1", "platform": "tiktok", "handle": "festival_tok"},
        SAMPLE_BRANDS,
        offline=True,
    )
    assert tt_res["livestream_timestamps"] == []
    assert len(tt_res["social_captures"]) >= 1
    assert all(c["platform"] == "tiktok" for c in tt_res["social_captures"])
    assert all((isolated_evidence_env / c["screenshot_url"].split("/")[-1]).exists() for c in tt_res["social_captures"])


def test_scan_channel_hashtag_and_location(isolated_evidence_env):
    tag_res = channel_scraper.scan_channel(
        {"id": "tag-1", "platform": "hashtag", "hashtag": "SponsurfFest"},
        SAMPLE_BRANDS,
        sample_text="Best night at #SponsurfFest with Spotify!",
        offline=True,
    )
    assert len(tag_res["social_captures"]) == 1
    tag_cap = tag_res["social_captures"][0]
    assert tag_cap["hashtag_or_location"] == "#SponsurfFest"
    assert (isolated_evidence_env / tag_cap["screenshot_url"].split("/")[-1]).exists()

    loc_res = channel_scraper.scan_channel(
        {"id": "loc-1", "platform": "location", "location": "Main Stage Arena"},
        SAMPLE_BRANDS,
        offline=True,
    )
    assert len(loc_res["social_captures"]) >= 1
    assert all(c["hashtag_or_location"] == "Main Stage Arena" for c in loc_res["social_captures"])


def test_scan_channel_empty_brands_safety():
    for platform in ("youtube", "instagram", "tiktok", "hashtag", "location"):
        res = channel_scraper.scan_channel({"id": f"ch-{platform}", "platform": platform}, [], sample_text="Red Bull", offline=True)
        assert res["livestream_timestamps"] == []
        assert res["social_captures"] == []
        assert res["detections"] == []
        assert res["items_scanned"] == 0
        assert "No registered brands" in res["message"]
