import sqlite3
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database
from cv_engine import learning


def _gradient_img(shift: int = 0) -> np.ndarray:
    x = np.linspace(0, 255, 120, dtype=np.float32)
    y = np.linspace(0, 255, 80, dtype=np.float32)
    xv, yv = np.meshgrid(x, y)
    r = np.clip((xv + shift) % 256, 0, 255).astype(np.uint8)
    g = np.clip((yv * 0.8 + xv * 0.2) % 256, 0, 255).astype(np.uint8)
    b = np.clip((255 - xv * 0.5) % 256, 0, 255).astype(np.uint8)
    return np.stack([b, g, r], axis=-1)


def test_dhash_stability_and_distance():
    img_a = _gradient_img(0)
    img_similar = np.clip(img_a.astype(np.int16) + 8, 0, 255).astype(np.uint8)
    img_diff = 255 - img_a

    h_a = learning.compute_dhash(img_a)
    h_sim = learning.compute_dhash(img_similar)
    h_diff = learning.compute_dhash(img_diff)

    assert h_a is not None and len(h_a) == 16
    assert learning.dhash_hamming(h_a, h_sim) <= 4
    assert learning.dhash_hamming(h_a, h_diff) >= 20
    assert learning.dhash_hamming("not-hex", h_a) == 64


def test_visual_and_text_suppression():
    img = _gradient_img(0)
    h = learning.compute_dhash(img)
    assert h is not None
    assert learning.is_visually_suppressed(img, [h]) is True
    assert learning.is_visually_suppressed(255 - img, [h]) is False

    assert learning.is_text_suppressed("Fake Cola Banner", ["fake cola"]) is True
    assert learning.is_text_suppressed("Coca-Cola", ["fake cola"]) is False


def test_crop_region_and_save_detection_crop(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "EVIDENCE_DIR", tmp_path)
    frame = _gradient_img(0)

    crop_px = learning.crop_region(frame, {"x": 20, "y": 10, "w": 40, "h": 30})
    assert crop_px is not None and crop_px.shape[0] >= 30 and crop_px.shape[1] >= 40

    crop_norm = learning.crop_region(frame, {"bbox": [0.2, 0.2, 0.4, 0.4]})
    assert crop_norm is not None

    url = learning.save_detection_crop(frame, {"x": 10, "y": 10, "w": 50, "h": 40})
    assert url is not None and url.startswith("/media/evidence/crop_")
    saved = tmp_path / url.split("/")[-1]
    assert saved.is_file()
    assert learning.compute_dhash(saved) is not None


def test_load_brand_learning_rules_and_classify_confidence(tmp_path):
    db_file = tmp_path / "test_learning.db"
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        CREATE TABLE brand_learning_rules (
            id TEXT PRIMARY KEY,
            brand_id TEXT NOT NULL,
            rule_type TEXT NOT NULL,
            value TEXT NOT NULL,
            source_review_id TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    conn.executemany(
        "INSERT INTO brand_learning_rules (id, brand_id, rule_type, value) VALUES (?, ?, ?, ?)",
        [
            ("r1", "b1", "positive_template", "/media/logos/learned_b1.jpg"),
            ("r2", "b1", "positive_keyword", "ocacola"),
            ("r3", "b1", "negative_keyword", "exit sign"),
            ("r4", "b1", "negative_hash", "0123456789abcdef"),
        ],
    )
    conn.commit()
    conn.close()

    rules = learning.load_brand_learning_rules(db_file)
    assert rules["b1"]["positive_templates"] == ["/media/logos/learned_b1.jpg"]
    assert rules["b1"]["positive_keywords"] == ["ocacola"]
    assert rules["b1"]["negative_keywords"] == ["exit sign"]
    assert rules["b1"]["negative_hashes"] == ["0123456789abcdef"]

    assert learning.classify_confidence(0.85) == "accept"
    assert learning.classify_confidence(0.74, is_learned_template=True) == "accept"
    assert learning.classify_confidence(0.60) == "uncertain"
    assert learning.classify_confidence(0.20) == "ignore"
