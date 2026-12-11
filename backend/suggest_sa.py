"""Stage 8: Full-spectrum Key / Tonic (Sa) finder using accompaniment harmony, vocal contour, and thaat correlation."""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr

# Normalized pitch-class scale templates covering the 10 Hindustani thaats
# (intervals relative to Sa). Tonic (Sa=0) and fifth (Pa=7) carry strongest weights
# so tonic candidates win over their fifth/fourth relatives.
_THAAT_INTERVALS: tuple[tuple[int, ...], ...] = (
    (0, 2, 4, 5, 7, 9, 11),  # Bilawal / Major
    (0, 2, 4, 6, 7, 9, 11),  # Kalyan / Lydian
    (0, 2, 4, 5, 7, 9, 10),  # Khamaj / Mixolydian
    (0, 2, 3, 5, 7, 9, 10),  # Kafi / Dorian
    (0, 2, 3, 5, 7, 8, 10),  # Asavari / Natural Minor
    (0, 1, 3, 5, 7, 8, 10),  # Bhairavi / Phrygian
    (0, 1, 4, 5, 7, 8, 11),  # Bhairav
    (0, 1, 4, 6, 7, 8, 11),  # Purvi
    (0, 1, 4, 6, 9, 11),     # Marwa (Pa omitted)
    (0, 1, 3, 6, 7, 8, 11),  # Todi
)


def _build_thaat_profiles() -> list[np.ndarray]:
    profiles: list[np.ndarray] = []
    for intervals in _THAAT_INTERVALS:
        vec = np.full(12, 0.2, dtype=np.float64)
        for iv in intervals:
            vec[iv] = 2.6
        vec[0] = 6.5
        if 7 in intervals:
            vec[7] = 5.0
        if 5 in intervals:
            vec[5] = 3.8
        elif 6 in intervals:
            vec[6] = 3.4
        if 4 in intervals:
            vec[4] = 3.8
        elif 3 in intervals:
            vec[3] = 3.8
        std = float(vec.std())
        profiles.append((vec - float(vec.mean())) / (std if std > 1e-12 else 1.0))
    return profiles


_THAAT_PROFILES = _build_thaat_profiles()


def estimate_tuning_cents(f0: np.ndarray) -> float:
    """Estimate global tuning offset in cents relative to A4=440 Hz using circular mean."""
    voiced = f0[f0 > 0]
    if len(voiced) == 0:
        return 0.0
    midi = 69.0 + 12.0 * np.log2(voiced / 440.0)
    dev = midi - np.round(midi)  # [-0.5, 0.5) semitones
    angles = 2.0 * np.pi * dev
    sin_mean = float(np.mean(np.sin(angles)))
    cos_mean = float(np.mean(np.cos(angles)))
    mean_angle = math.atan2(sin_mean, cos_mean)
    return (mean_angle / (2.0 * np.pi)) * 100.0


def _compute_chromagram(
    audio_path: Path,
    tuning_cents: float,
    freq_min: float,
    freq_max: float,
    target_sr: int,
    n_fft: int,
    hop: int,
    sustained_weight: float = 0.0,
) -> np.ndarray:
    """Compute a normalized 12-pitch-class chromagram, optionally blending per-frame median energy."""
    chroma = np.zeros(12, dtype=np.float64)
    if not audio_path.exists():
        return chroma

    audio, sr = sf.read(str(audio_path), dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    if len(mono) == 0:
        return chroma

    if sr != target_sr:
        mono = soxr.resample(mono, sr, target_sr)

    if len(mono) < n_fft:
        mono = np.pad(mono, (0, n_fft - len(mono)))

    window = np.hanning(n_fft).astype(np.float64)
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / target_sr)
    mask = (freqs >= freq_min) & (freqs <= freq_max)
    valid_freqs = freqs[mask]
    if len(valid_freqs) == 0:
        return chroma

    bin_midi = 69.0 + 12.0 * np.log2(valid_freqs / 440.0) - (tuning_cents / 100.0)
    bin_pc = np.round(bin_midi).astype(int) % 12

    frames: list[np.ndarray] = []
    for start in range(0, len(mono) - n_fft + 1, hop):
        frame = mono[start : start + n_fft] * window
        power = np.abs(np.fft.rfft(frame)[mask]) ** 2
        frame_chroma = np.zeros(12, dtype=np.float64)
        np.add.at(frame_chroma, bin_pc, power)
        tot = float(frame_chroma.sum())
        if tot > 1e-10:
            frames.append(frame_chroma / tot)

    if not frames:
        return chroma

    stacked = np.vstack(frames)
    mean_c = stacked.mean(axis=0)
    mean_c /= max(float(mean_c.sum()), 1e-12)

    if sustained_weight > 0.0:
        med_c = np.median(stacked, axis=0)
        med_sum = float(med_c.sum())
        if med_sum > 1e-12:
            med_c /= med_sum
            chroma = sustained_weight * med_c + (1.0 - sustained_weight) * mean_c
        else:
            chroma = mean_c
    else:
        chroma = mean_c

    total = float(chroma.sum())
    return chroma / total if total > 1e-8 else np.zeros(12, dtype=np.float64)


def _bass_chromagram(bass_path: Path, tuning_cents: float) -> np.ndarray:
    """Compute normalized 12-pitch-class energy from the low-frequency bass range (40-300 Hz)."""
    return _compute_chromagram(
        bass_path,
        tuning_cents=tuning_cents,
        freq_min=40.0,
        freq_max=300.0,
        target_sr=4000,
        n_fft=2048,
        hop=1024,
        sustained_weight=0.0,
    )


def _instrumental_chromagram(inst_path: Path, tuning_cents: float) -> np.ndarray:
    """Compute full-spectrum chromagram (65-2000 Hz) weighted toward sustained tonic accompaniment."""
    return _compute_chromagram(
        inst_path,
        tuning_cents=tuning_cents,
        freq_min=65.0,
        freq_max=2000.0,
        target_sr=11025,
        n_fft=4096,
        hop=2048,
        sustained_weight=0.6,
    )


def _thaat_correlation_scores(dist: np.ndarray) -> np.ndarray:
    """Score each candidate Sa (0..11) by its best correlation across the 10 thaat profiles."""
    std = float(dist.std())
    if std <= 1e-12:
        return np.zeros(12, dtype=np.float64)
    z = (dist - float(dist.mean())) / std
    scores = np.zeros(12, dtype=np.float64)
    for pc in range(12):
        best_corr = max(float(np.dot(z, np.roll(profile, pc)) / 12.0) for profile in _THAAT_PROFILES)
        scores[pc] = max(0.0, best_corr)
    tot = float(scores.sum())
    return scores / tot if tot > 1e-12 else scores


def suggest_sa_candidates(
    f0: np.ndarray,
    notes: list[dict],
    words: list[dict] | None = None,
    bass_wav: Path | None = None,
    instrumental_wav: Path | None = None,
    hop_s: float = 0.01,
    top_k: int = 3,
) -> list[dict]:
    """Identify the song's tonic (Sa) and ranked candidates adjusted for global tuning offset."""
    voiced = f0[f0 > 0]
    if len(voiced) == 0:
        return []

    tuning_cents = estimate_tuning_cents(f0)
    tuning_st = tuning_cents / 100.0

    # 1. Sung vocal pitch-class duration
    voiced_midi = 69.0 + 12.0 * np.log2(voiced / 440.0) - tuning_st
    voiced_pc = np.round(voiced_midi).astype(int) % 12
    dur_scores = np.bincount(voiced_pc, minlength=12).astype(np.float64) * hop_s
    if dur_scores.sum() > 0:
        dur_scores /= dur_scores.sum()

    # 2. Long and phrase-ending vocal notes
    word_line_map = {w["id"]: w.get("line") for w in (words or [])}
    phrase_scores = np.zeros(12, dtype=np.float64)
    for idx, note in enumerate(notes):
        hz = float(note["hz"])
        if hz <= 0:
            continue
        dur = max(0.01, float(note["end"]) - float(note["start"]))
        pc = round(69.0 + 12.0 * math.log2(hz / 440.0) - tuning_st) % 12

        is_last = idx == len(notes) - 1
        gap_after = (
            float(notes[idx + 1]["start"]) - float(note["end"]) >= 0.35 if not is_last else True
        )
        line_change = False
        if not is_last and word_line_map:
            cur_line = word_line_map.get(note.get("word_id"))
            next_line = word_line_map.get(notes[idx + 1].get("word_id"))
            if cur_line is not None and next_line is not None and cur_line != next_line:
                line_change = True

        phrase_weight = 3.0 if (is_last or gap_after or line_change) else 1.0
        long_weight = dur ** 1.5
        phrase_scores[pc] += long_weight * phrase_weight

    if phrase_scores.sum() > 0:
        phrase_scores /= phrase_scores.sum()
    else:
        phrase_scores = dur_scores.copy()

    vocal_profile = 0.60 * dur_scores + 0.40 * phrase_scores

    # 3. Full-spectrum instrumental harmony + low-end bass stem
    inst_scores = (
        _instrumental_chromagram(instrumental_wav, tuning_cents)
        if instrumental_wav is not None and instrumental_wav.exists()
        else np.zeros(12, dtype=np.float64)
    )
    bass_scores = (
        _bass_chromagram(bass_wav, tuning_cents)
        if bass_wav is not None and bass_wav.exists()
        else np.zeros(12, dtype=np.float64)
    )

    has_inst = inst_scores.sum() > 0
    has_bass = bass_scores.sum() > 0

    if has_inst and has_bass:
        harm_scores = 0.85 * inst_scores + 0.15 * bass_scores
    elif has_inst:
        harm_scores = inst_scores.copy()
    elif has_bass:
        harm_scores = bass_scores.copy()
    else:
        harm_scores = np.zeros(12, dtype=np.float64)

    # 4. Thaat / scale correlation + explicit Sa-Pa fifth asymmetry
    # A genuine tonic X tends to appear both itself AND with strong fifth support (X+7 = Pa),
    # whereas the fifth (X+7) sees X at its subdominant (+5) and should not steal tonic rank.
    if harm_scores.sum() > 0:
        scale_input = 0.70 * harm_scores + 0.30 * dur_scores
        thaat_scores = _thaat_correlation_scores(scale_input)
        pa_support = np.array(
            [
                min(harm_scores[pc], harm_scores[(pc + 7) % 12])
                - 0.50 * max(0.0, harm_scores[(pc + 5) % 12] - harm_scores[pc])
                for pc in range(12)
            ],
            dtype=np.float64,
        )
        asym_scores = np.maximum(0.0, pa_support + 0.10)
        if asym_scores.sum() > 0:
            asym_scores /= asym_scores.sum()

        combined = (
            0.55 * harm_scores
            + 0.15 * vocal_profile
            + 0.15 * thaat_scores
            + 0.15 * asym_scores
        )
    else:
        thaat_scores = _thaat_correlation_scores(vocal_profile)
        pa_support = np.array(
            [
                min(vocal_profile[pc], vocal_profile[(pc + 7) % 12])
                - 0.40 * max(0.0, vocal_profile[(pc + 5) % 12] - vocal_profile[pc])
                for pc in range(12)
            ],
            dtype=np.float64,
        )
        asym_scores = np.maximum(0.0, pa_support + 0.10)
        if asym_scores.sum() > 0:
            asym_scores /= asym_scores.sum()
        combined = 0.65 * vocal_profile + 0.20 * thaat_scores + 0.15 * asym_scores

    total = float(combined.sum())
    if total > 0:
        combined /= total

    # Choose octave around the lower-middle of the singer's range (35th percentile).
    target_midi = float(np.percentile(voiced_midi, 35))
    ranked_pcs = np.argsort(-combined)[:top_k]

    candidates: list[dict] = []
    for pc in ranked_pcs:
        pc_int = int(pc)
        octave_base = round((target_midi - pc_int) / 12.0) * 12 + pc_int
        tuned_midi = octave_base + tuning_st
        hz = 440.0 * (2.0 ** ((tuned_midi - 69.0) / 12.0))
        candidates.append(
            {
                "hz": round(float(hz), 2),
                "score": round(float(combined[pc_int]), 4),
            }
        )
    return candidates
