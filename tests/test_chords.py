"""Tests for standalone Chord Finder backend modules and /api/chords/* endpoints."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from fastapi.testclient import TestClient

from backend.api import create_app
from backend.btc_model import BTC_model, idx2voca_chord, load_btc_config
from backend.chords_service import (
    blend_window_probabilities,
    build_inference_window_starts,
    merge_consecutive_chords,
    simplify_chord_label,
    viterbi_smooth_chords,
)


def _write_test_wav(path: Path, duration_s: float = 1.0, sr: int = 16000) -> None:
    t = np.arange(int(duration_s * sr)) / sr
    audio = (0.2 * np.sin(2.0 * np.pi * 261.63 * t)).astype(np.float32)
    sf.write(str(path), audio, sr, subtype="PCM_16")


def test_non_overlapping_and_overlapping_windows():
    assert build_inference_window_starts(217, 108, overlap=False) == [0, 108, 216]
    starts = build_inference_window_starts(217, 108, overlap=True)
    assert starts == [0, 54, 109]
    assert starts[-1] + 108 == 217
    assert build_inference_window_starts(130, 108, overlap=True) == [0, 22]


def test_blending_averages_overlapping_probabilities():
    probabilities = blend_window_probabilities(
        5,
        [0, 2],
        [
            np.array([[1, 0], [1, 0], [1, 0]], dtype=np.float32),
            np.array([[0, 1], [0, 1], [0, 1]], dtype=np.float32),
        ],
    )
    np.testing.assert_allclose(
        probabilities,
        np.array(
            [
                [1.0, 0.0],
                [1.0, 0.0],
                [0.5, 0.5],
                [0.0, 1.0],
                [0.0, 1.0],
            ],
            dtype=np.float32,
        ),
    )


def test_simplify_and_merge_consecutive_chords():
    assert simplify_chord_label("C:maj") == "C"
    assert simplify_chord_label("G#:min7") == "G#m7"
    assert simplify_chord_label("C:hdim7") == "Cm7b5"
    assert simplify_chord_label("F:min/5") == "Fm"
    assert simplify_chord_label("X") == "N"

    assert merge_consecutive_chords([(0.0, 1.0, "A"), (1.0, 1.0, "A")]) == [(0.0, 2.0, "A")]
    assert merge_consecutive_chords([(0.0, 1.0, "A"), (2.0, 1.0, "A")]) == [
        (0.0, 1.0, "A"),
        (2.0, 1.0, "A"),
    ]


def test_viterbi_smooths_isolated_blip():
    raw = [(i * 0.1, "C") for i in range(10)]
    raw[4] = (0.4, "F#")
    smoothed = viterbi_smooth_chords(raw, None, 1.0)
    assert [label for _, label in smoothed] == ["C"] * 10


def test_btc_model_architecture_and_vocab():
    vocab = idx2voca_chord()
    assert len(vocab) == 170
    assert vocab[169] == "N"
    assert vocab[168] == "X"
    assert vocab[0] == "C:min"
    assert vocab[1] == "C"

    cfg = load_btc_config(None, large_voca=True)
    model = BTC_model(cfg["model"])
    model.eval()
    x = torch.randn(1, 108, 144)
    with torch.inference_mode():
        enc, _ = model.self_attn_layers(x)
        logits = model.output_layer.output_projection(enc)
    assert logits.shape == (1, 108, 170)


def test_chords_api_analyze_list_get_and_range_audio(tmp_path):
    songs_dir = tmp_path / "songs"
    chords_dir = tmp_path / "chords_jobs"

    def fake_analyzer(audio_path, output_dir, title=None, chord_id=None):
        _write_test_wav(output_dir / "original.wav", duration_s=1.0)
        payload = {
            "version": 1,
            "id": chord_id,
            "title": title or "Clip",
            "duration": 1.0,
            "chords": [
                {"time": 0.0, "duration": 0.5, "chord": "C"},
                {"time": 0.5, "duration": 0.5, "chord": "Am"},
            ],
            "processing_time_ms": 42,
        }
        (output_dir / "chords.json").write_text(json.dumps(payload), encoding="utf-8")
        return payload

    app = create_app(
        songs_dir=songs_dir,
        chords_dir=chords_dir,
        chords_analyzer=fake_analyzer,
    )
    src_wav = tmp_path / "clip.wav"
    _write_test_wav(src_wav, duration_s=1.0)

    with TestClient(app) as client:
        with open(src_wav, "rb") as fh:
            res = client.post(
                "/api/chords/analyze",
                files={"audio": ("clip.wav", fh, "audio/wav")},
                data={"title": "My Song"},
            )
        assert res.status_code == 200
        body = res.json()
        chord_id = body["id"]
        assert body["title"] == "My Song"
        assert len(body["chords"]) == 2

        list_res = client.get("/api/chords")
        assert list_res.status_code == 200
        analyses = list_res.json()["analyses"]
        assert len(analyses) == 1
        assert analyses[0]["id"] == chord_id
        assert analyses[0]["chord_count"] == 2

        get_res = client.get(f"/api/chords/{chord_id}")
        assert get_res.status_code == 200
        assert get_res.json()["chords"][1]["chord"] == "Am"

        # Audio streaming + HTTP 206 Range seek
        full_bytes = (chords_dir / chord_id / "original.wav").read_bytes()
        r_full = client.get(f"/api/chords/{chord_id}/audio")
        assert r_full.status_code == 200
        assert r_full.content == full_bytes

        r_part = client.get(
            f"/api/chords/{chord_id}/audio",
            headers={"Range": "bytes=44-543"},
        )
        assert r_part.status_code == 206
        assert r_part.headers.get("content-range") == f"bytes 44-543/{len(full_bytes)}"
        assert r_part.content == full_bytes[44:544]

        # Validation guards
        assert client.get("/api/chords/bad!id").status_code == 400
        assert client.get("/api/chords/missing1").status_code == 404
        assert client.delete("/api/chords/bad!id").status_code == 400
        assert client.delete("/api/chords/missing1").status_code == 404
        assert client.post(
            "/api/chords/analyze",
            files={"audio": ("bad.txt", b"hello", "text/plain")},
        ).status_code == 400

        # Existing /api/songs remains unaffected and empty
        assert client.get("/api/songs").json() == {"songs": []}

        # Permanent DELETE removes chord analysis directory and audio
        del_res = client.delete(f"/api/chords/{chord_id}")
        assert del_res.status_code == 200
        assert del_res.json() == {"deleted": chord_id}
        assert not (chords_dir / chord_id).exists()
        assert client.get(f"/api/chords/{chord_id}").status_code == 404
        assert client.get("/api/chords").json() == {"analyses": []}
