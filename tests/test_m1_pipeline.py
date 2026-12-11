"""M1 unit and synthetic tone sequence tests for the Sargam Visualizer backend."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from backend.attach import attach_notes_to_words
from backend.clean import clean_pitch_curve
from backend.device import resolve_device
from backend.normalize import normalize_audio
from backend.notes import note_names
from backend.pitch import RMVPEPitchExtractor, download_rmvpe_model
from backend.segment import segment_notes
from backend.suggest_sa import estimate_tuning_cents, suggest_sa_candidates


def test_fixed_note_naming():
    assert note_names(392.0, 261.63)[0] == "Pa"
    assert note_names(392.0, 392.0)[0] == "Sa"
    assert note_names(392.0, 277.18)[0] == "Ma'"


def test_device_resolution_and_override(monkeypatch):
    monkeypatch.setenv("DEVICE", "cpu")
    assert resolve_device() == "cpu"
    assert resolve_device("cpu") == "cpu"
    monkeypatch.setenv("DEVICE", "invalid_device")
    with pytest.raises(ValueError):
        resolve_device()


def test_normalize_rejects_over_max_duration(tmp_path):
    sr = 16000
    audio = np.zeros(int(sr * 2.5), dtype=np.float32)
    in_wav = tmp_path / "long.wav"
    sf.write(str(in_wav), audio, sr)

    with pytest.raises(ValueError, match="exceeds maximum"):
        normalize_audio(in_wav, tmp_path / "out", max_duration_s=1.0)


def test_clean_pitch_drops_short_runs_and_fixes_octave_flip():
    hop_s = 0.01
    f0 = np.zeros(120, dtype=np.float64)
    # Short 50 ms voiced blip -> should be dropped
    f0[5:10] = 261.63
    # Long 800 ms run at 261.63 Hz with a single spike and a 50 ms octave jump
    f0[20:100] = 261.63
    f0[35] = 400.0  # 1-frame spike -> median filter removes
    f0[60:65] = 523.26  # 50 ms +1 octave flip -> octave fixer restores

    cleaned = clean_pitch_curve(f0, hop_s=hop_s)
    assert np.all(cleaned[5:10] == 0.0)
    assert np.allclose(cleaned[20:100], 261.63, atol=1.0)


def test_segment_notes_boundaries_and_drops():
    hop_s = 0.01
    f0 = np.zeros(200, dtype=np.float64)
    # Note 1: 0.20s - 0.70s at C4 (261.63 Hz)
    f0[20:70] = 261.63
    # Short 20 ms glide transition at 0.70s - 0.72s (stays in curve, no label)
    f0[70:72] = np.array([290.0, 310.0])
    # Note 2: 0.72s - 1.30s at E4 (329.63 Hz)
    f0[72:130] = 329.63
    # Short note 50 ms (< 80 ms) -> dropped
    f0[150:155] = 392.00

    notes = segment_notes(f0, hop_s=hop_s)
    assert len(notes) == 2

    assert abs(notes[0]["start"] - 0.20) <= 0.05
    assert abs(notes[0]["end"] - 0.70) <= 0.05
    assert abs(notes[0]["hz"] - 261.63) <= 2.0

    assert abs(notes[1]["start"] - 0.72) <= 0.05
    assert abs(notes[1]["end"] - 1.30) <= 0.05
    assert abs(notes[1]["hz"] - 329.63) <= 2.0


def test_attach_notes_to_words():
    words = [
        {"id": "w1", "line": 0, "text": "Sa", "roman": "Sa", "start": 1.0, "end": 1.5, "singer": None},
        {"id": "w2", "line": 0, "text": "Re", "roman": "Re", "start": 2.0, "end": 2.6, "singer": None},
    ]
    notes = [
        {"id": "n1", "word_id": None, "start": 0.2, "end": 0.6, "hz": 261.63},
        {"id": "n2", "word_id": None, "start": 1.05, "end": 1.40, "hz": 261.63},
        {"id": "n3", "word_id": None, "start": 1.60, "end": 1.90, "hz": 293.66},
        {"id": "n4", "word_id": None, "start": 2.10, "end": 2.50, "hz": 293.66},
    ]
    attached = attach_notes_to_words(notes, words)
    assert [n["word_id"] for n in attached] == [None, "w1", "w1", "w2"]


def test_suggest_sa_with_tuning_offset_and_bass_stem(tmp_path):
    # True Sa = C4 shifted +15 cents
    cents = 15.0
    factor = 2.0 ** (cents / 1200.0)
    sa_hz = 261.6256 * factor
    re_hz = 293.6648 * factor
    pa_hz = 391.9954 * factor

    hop_s = 0.01
    f0 = np.zeros(400, dtype=np.float64)
    f0[20:80] = sa_hz
    f0[90:140] = re_hz
    f0[150:220] = pa_hz
    f0[230:350] = sa_hz  # long phrase-ending Sa

    notes = segment_notes(f0, hop_s=hop_s)

    # Synthesize bass drone at C3 (+15 cents)
    sr = 44100
    t = np.arange(int(4.0 * sr)) / sr
    bass = 0.3 * np.sin(2.0 * math.pi * (sa_hz / 2.0) * t)
    bass_wav = tmp_path / "bass.wav"
    sf.write(str(bass_wav), bass.astype(np.float32), sr)

    est_cents = estimate_tuning_cents(f0)
    assert abs(est_cents - cents) < 1.0

    candidates = suggest_sa_candidates(f0, notes, bass_wav=bass_wav, hop_s=hop_s)
    assert len(candidates) == 3
    assert abs(candidates[0]["hz"] - sa_hz) < 3.0


def test_key_finder_picks_tonic_over_heavy_fifth_bass_and_antara_vocals(tmp_path):
    """D# accompaniment harmony should anchor Sa=D# even when bass hits A# (Pa) and vocals sit on A#/F."""
    sa_hz = 311.127  # D#4
    pa_hz = 466.164  # A#4 (+7 st)
    re_high_hz = 349.228  # F4 (+2 st)

    hop_s = 0.01
    f0 = np.zeros(500, dtype=np.float64)
    # Antara-like vocals sitting mostly on Pa (A#) and Re (F), very little Sa (D#)
    f0[20:170] = pa_hz
    f0[180:330] = re_high_hz
    f0[340:410] = pa_hz
    f0[420:470] = sa_hz
    notes = segment_notes(f0, hop_s=hop_s)

    sr = 22050
    t = np.arange(int(5.0 * sr)) / sr
    # Low bass hits A#3 (Pa, 233.08 Hz) harder than D#3 (Sa, 155.56 Hz)
    bass = 0.55 * np.sin(2.0 * math.pi * (pa_hz / 2.0) * t) + 0.25 * np.sin(
        2.0 * math.pi * (sa_hz / 2.0) * t
    )
    bass_wav = tmp_path / "bass.wav"
    sf.write(str(bass_wav), bass.astype(np.float32), sr)

    # Full-spectrum accompaniment sustains D# tonic chord (D#4 + G4 + A#4, rooted on D#)
    inst = (
        0.60 * np.sin(2.0 * math.pi * sa_hz * t)
        + 0.22 * np.sin(2.0 * math.pi * (sa_hz * 2.0) * t)
        + 0.18 * np.sin(2.0 * math.pi * 391.995 * t)  # G4 (Ga)
        + 0.25 * np.sin(2.0 * math.pi * pa_hz * t)
    )
    inst_wav = tmp_path / "instrumental.wav"
    sf.write(str(inst_wav), inst.astype(np.float32), sr)

    candidates = suggest_sa_candidates(
        f0,
        notes,
        bass_wav=bass_wav,
        instrumental_wav=inst_wav,
        hop_s=hop_s,
    )
    assert len(candidates) >= 1
    assert abs(candidates[0]["hz"] - sa_hz) < 4.0


def _synth_vocal_tone(freq: float, dur_s: float, sr: int = 16000) -> np.ndarray:
    """Synthesize a harmonic vocal-like tone with short fade-in/out."""
    n = int(round(dur_s * sr))
    t = np.arange(n) / sr
    sig = (
        0.55 * np.sin(2.0 * math.pi * freq * t)
        + 0.25 * np.sin(2.0 * math.pi * 2.0 * freq * t)
        + 0.12 * np.sin(2.0 * math.pi * 3.0 * freq * t)
        + 0.06 * np.sin(2.0 * math.pi * 4.0 * freq * t)
    )
    fade = min(int(0.01 * sr), n // 4)
    if fade > 0:
        sig[:fade] *= np.linspace(0.0, 1.0, fade)
        sig[-fade:] *= np.linspace(1.0, 0.0, fade)
    return sig.astype(np.float32)


def test_synthetic_tone_sequence_rmvpe_end_to_end():
    """Verify M1 pass criterion: synthetic tone sequence yields right notes within 50 ms."""
    sr = 16000
    silence_02 = np.zeros(int(0.20 * sr), dtype=np.float32)
    silence_03 = np.zeros(int(0.30 * sr), dtype=np.float32)

    # Sequence: C4 (0.30-0.90), D4 (0.90-1.50), silence (1.50-1.70), G4 (1.70-2.40)
    segments_expected = [
        (0.30, 0.90, 261.63),
        (0.90, 1.50, 293.66),
        (1.70, 2.40, 392.00),
    ]
    audio = np.concatenate(
        [
            silence_03,
            _synth_vocal_tone(261.63, 0.60, sr),
            _synth_vocal_tone(293.66, 0.60, sr),
            silence_02,
            _synth_vocal_tone(392.00, 0.70, sr),
            silence_03,
        ]
    )

    model_path = download_rmvpe_model()
    extractor = RMVPEPitchExtractor(model_path, device="cpu", threshold=0.35)
    raw_f0 = extractor.extract(audio)
    clean_f0 = clean_pitch_curve(raw_f0, hop_s=0.01)
    notes = segment_notes(clean_f0, hop_s=0.01)

    assert len(notes) == len(segments_expected), f"Got notes: {notes}"
    for got, (exp_start, exp_end, exp_hz) in zip(notes, segments_expected):
        assert abs(got["start"] - exp_start) <= 0.05, f"start mismatch: {got} vs {exp_start}"
        assert abs(got["end"] - exp_end) <= 0.05, f"end mismatch: {got} vs {exp_end}"
        cents_err = abs(1200.0 * math.log2(got["hz"] / exp_hz))
        assert cents_err <= 25.0, f"pitch mismatch: {got['hz']} vs {exp_hz}"
