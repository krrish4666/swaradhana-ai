"""Stage 4: Clean raw F0 pitch curve (short runs, median filter, octave jumps)."""

from __future__ import annotations

from pathlib import Path

import numpy as np


def _voiced_runs(f0: np.ndarray) -> list[tuple[int, int]]:
    """Return inclusive-exclusive (start, end) frame spans where f0 > 0."""
    voiced = f0 > 0
    runs: list[tuple[int, int]] = []
    i = 0
    n = len(f0)
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i + 1
        while j < n and voiced[j]:
            j += 1
        runs.append((i, j))
        i = j
    return runs


def _drop_short_voiced_runs(f0: np.ndarray, min_frames: int) -> np.ndarray:
    out = f0.copy()
    for start, end in _voiced_runs(out):
        if (end - start) < min_frames:
            out[start:end] = 0.0
    return out


def _median_filter_voiced(f0: np.ndarray, window_frames: int) -> np.ndarray:
    if window_frames <= 1:
        return f0.copy()
    if window_frames % 2 == 0:
        window_frames += 1
    half = window_frames // 2

    out = f0.copy()
    for start, end in _voiced_runs(f0):
        seg = f0[start:end]
        length = end - start
        filtered = np.empty_like(seg)
        for idx in range(length):
            lo = max(0, idx - half)
            hi = min(length, idx + half + 1)
            filtered[idx] = float(np.median(seg[lo:hi]))
        out[start:end] = filtered
    return out


def _fix_octave_jumps(f0: np.ndarray, max_jump_frames: int) -> np.ndarray:
    """Fix short voiced islands inside a voiced run that jump ~1 octave from both neighbors."""
    out = f0.copy()
    for start, end in _voiced_runs(out):
        seg = out[start:end]
        length = end - start
        if length < 5:
            continue

        midi = 69.0 + 12.0 * np.log2(seg / 440.0)
        diffs = np.diff(midi)

        # Look for an upward or downward jump of 9.5..14.5 semitones followed within
        # `max_jump_frames` by a return jump of similar magnitude to the prior level.
        i = 1
        while i < length - 2:
            jump_in = diffs[i - 1]
            if not (9.5 <= abs(jump_in) <= 14.5):
                i += 1
                continue

            pre_lo = max(0, i - 3)
            pre_med = float(np.median(midi[pre_lo:i]))

            found_return = None
            search_end = min(length - 1, i + max_jump_frames + 1)
            for j in range(i + 1, search_end):
                jump_out = diffs[j - 1]
                if jump_in * jump_out < 0 and 9.5 <= abs(jump_out) <= 14.5:
                    post_hi = min(length, j + 3)
                    post_med = float(np.median(midi[j:post_hi]))
                    if abs(post_med - pre_med) <= 3.0:
                        found_return = (j, post_med)
                        break

            if found_return is not None:
                j, post_med = found_return
                neighbor_med = 0.5 * (pre_med + post_med)
                island_med = float(np.median(midi[i:j]))
                octave_shift = round((neighbor_med - island_med) / 12.0)
                if abs(octave_shift) == 1 and 9.5 <= abs(island_med - neighbor_med) <= 14.5:
                    factor = 2.0 ** octave_shift
                    seg[i:j] *= factor
                    midi[i:j] += 12.0 * octave_shift
                    diffs = np.diff(midi)
                    i = j
                    continue
            i += 1

        out[start:end] = seg
    return out


def clean_pitch_curve(
    f0: np.ndarray,
    hop_s: float = 0.01,
    min_voiced_ms: float = 80.0,
    median_filter_ms: float = 50.0,
    octave_jump_max_ms: float = 150.0,
    song_dir: Path | None = None,
) -> np.ndarray:
    """Clean F0 curve: drop short voiced runs, median filter voiced runs, fix octave flips."""
    frame_ms = hop_s * 1000.0
    min_frames = max(1, round(min_voiced_ms / frame_ms))
    med_frames = max(1, round(median_filter_ms / frame_ms))
    jump_frames = max(1, round(octave_jump_max_ms / frame_ms))

    cleaned = np.asarray(f0, dtype=np.float64)
    cleaned = _drop_short_voiced_runs(cleaned, min_frames=min_frames)
    cleaned = _median_filter_voiced(cleaned, window_frames=med_frames)
    cleaned = _fix_octave_jumps(cleaned, max_jump_frames=jump_frames)

    if song_dir is not None:
        np.save(str(song_dir / "pitch_clean.npy"), cleaned)
    return cleaned
