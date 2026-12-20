"""M2 API tests."""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

from backend.api import create_app


def _write_test_wav(path: Path, duration_s: float = 1.0, sr: int = 16000) -> None:
    t = np.arange(int(duration_s * sr)) / sr
    audio = (0.2 * np.sin(2.0 * np.pi * 261.63 * t)).astype(np.float32)
    sf.write(str(path), audio, sr, subtype="PCM_16")


def test_upload_status_get_patch_and_range_audio(tmp_path):
    songs_dir = tmp_path / "songs"

    def fake_runner(audio_path, title, output_dir, song_id, config, progress_callback=None):
        if progress_callback:
            progress_callback("normalize", 10)
            progress_callback("separate", 50)
        _write_test_wav(output_dir / "original.wav", duration_s=1.0)
        _write_test_wav(output_dir / "vocals.wav", duration_s=1.0)
        _write_test_wav(output_dir / "instrumental.wav", duration_s=1.0)
        song = {
            "version": 1,
            "id": song_id,
            "title": title,
            "duration": 1.0,
            "sa_hz": None,
            "sa_candidates": [{"hz": 261.63, "score": 0.8}],
            "curve": {"hop_s": 0.01, "hz": [261.63] * 100},
            "words": [],
            "notes": [
                {"id": "n1", "word_id": None, "start": 0.1, "end": 0.8, "hz": 261.63}
            ],
        }
        (output_dir / "song.json").write_text(json.dumps(song), encoding="utf-8")

    app = create_app(songs_dir=songs_dir, pipeline_runner=fake_runner)
    src_wav = tmp_path / "clip.wav"
    _write_test_wav(src_wav, duration_s=1.0)

    with TestClient(app) as client:
        with open(src_wav, "rb") as fh:
            resp = client.post(
                "/api/songs",
                files={"audio": ("clip.wav", fh, "audio/wav")},
                data={"title": "Test Clip"},
            )
        assert resp.status_code == 202
        song_id = resp.json()["id"]

        # Poll until background worker completes
        deadline = time.time() + 5.0
        status_payload = {}
        while time.time() < deadline:
            st = client.get(f"/api/songs/{song_id}/status")
            assert st.status_code == 200
            status_payload = st.json()
            if status_payload["status"] == "done":
                break
            time.sleep(0.05)
        assert status_payload["status"] == "done"
        assert status_payload["progress"] == 100

        # GET song.json
        song_res = client.get(f"/api/songs/{song_id}")
        assert song_res.status_code == 200
        assert song_res.json()["title"] == "Test Clip"

        # PATCH sa_hz persists to disk
        patch_res = client.patch(f"/api/songs/{song_id}", json={"sa_hz": 261.63})
        assert patch_res.status_code == 200
        assert patch_res.json()["sa_hz"] == 261.63
        persisted = json.loads((songs_dir / song_id / "song.json").read_text(encoding="utf-8"))
        assert persisted["sa_hz"] == 261.63

        # Audio streaming with HTTP Range seek support
        full_bytes = (songs_dir / song_id / "vocals.wav").read_bytes()
        r_full = client.get(f"/api/songs/{song_id}/audio?track=vocals")
        assert r_full.status_code == 200
        assert r_full.headers.get("accept-ranges") == "bytes"
        assert r_full.content == full_bytes

        r_part = client.get(
            f"/api/songs/{song_id}/audio?track=vocals",
            headers={"Range": "bytes=44-1043"},
        )
        assert r_part.status_code == 206
        assert r_part.headers.get("content-range") == f"bytes 44-1043/{len(full_bytes)}"
        assert r_part.content == full_bytes[44:1044]

        r_tail = client.get(
            f"/api/songs/{song_id}/audio?track=original",
            headers={"Range": "bytes=1000-"},
        )
        assert r_tail.status_code == 206
        assert r_tail.content == (songs_dir / song_id / "original.wav").read_bytes()[1000:]

        r_bad = client.get(f"/api/songs/{song_id}/audio?track=invalid")
        assert r_bad.status_code == 400

        # Permanent DELETE removes song folder, stems, and song.json
        assert client.delete("/api/songs/bad!id").status_code == 400
        assert client.delete("/api/songs/missing1").status_code == 404
        del_res = client.delete(f"/api/songs/{song_id}")
        assert del_res.status_code == 200
        assert del_res.json() == {"deleted": song_id}
        assert not (songs_dir / song_id).exists()
        assert client.get(f"/api/songs/{song_id}").status_code == 404
        assert client.get("/api/songs").json() == {"songs": []}
