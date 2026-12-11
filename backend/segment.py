"""Stage 5: Segment cleaned pitch curve into discrete notes."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np


def _voiced_runs(f0: np.ndarray) -> list[tuple[int, int]]:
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


def _smooth_envelope(midi_run: np.ndarray, half_win: int = 3) -> np.ndarray:
    """Light moving-average envelope used only for shift detection so vibrato doesn't split notes."""
    if len(midi_run) <= 2 or half_win <= 0:
        return midi_run
    out = np.empty_like(midi_run)
    n = len(midi_run)
    for i in range(n):
        lo = max(0, i - half_win)
        hi = min(n, i + half_win + 1)
        out[i] = float(np.mean(midi_run[lo:hi]))
    return out


def segment_notes(
    f0: np.ndarray,
    hop_s: float = 0.01,
    shift_semitones: float = 0.8,
    shift_ms: float = 70.0,
    min_note_ms: float = 100.0,
    song_dir: Path | None = None,
) -> list[dict]:
    """Segment F0 into notes: split at silence or sustained shift, merge vibrato splits, drop short blips."""
    frame_ms = hop_s * 1000.0
    confirm_frames = max(1, round(shift_ms / frame_ms))
    min_note_frames = max(1, round(min_note_ms / frame_ms))

    raw_segments: list[tuple[int, int]] = []

    for run_start, run_end in _voiced_runs(f0):
        midi_run = 69.0 + 12.0 * np.log2(f0[run_start:run_end] / 440.0)
        env_run = _smooth_envelope(midi_run, half_win=3)
        note_start = 0
        cand_start: int | None = None
        cand_sign = 0

        i = 0
        run_len = run_end - run_start
        while i < run_len:
            ref_end = cand_start if cand_start is not None else i + 1
            ref_med = float(np.median(env_run[note_start:max(note_start + 1, ref_end)]))
            delta = float(env_run[i] - ref_med)

            if abs(delta) > shift_semitones:
                sign = 1 if delta > 0 else -1
                if cand_start is None or sign != cand_sign:
                    cand_start = i
                    cand_sign = sign
                if (i - cand_start + 1) >= confirm_frames:
                    if cand_start > note_start:
                        raw_segments.append((run_start + note_start, run_start + cand_start))
                    note_start = cand_start
                    cand_start = None
                    cand_sign = 0
                    continue
            else:
                cand_start = None
                cand_sign = 0
            i += 1

        if note_start < run_len:
            raw_segments.append((run_start + note_start, run_end))

    # Trim transition edges and filter short fragments
    kept_spans: list[tuple[int, int]] = []
    for seg_start, seg_end in raw_segments:
        if (seg_end - seg_start) < min_note_frames:
            continue

        seg_hz = f0[seg_start:seg_end]
        med_hz = float(np.median(seg_hz))
        med_midi = 69.0 + 12.0 * float(np.log2(med_hz / 440.0))
        seg_midi = 69.0 + 12.0 * np.log2(seg_hz / 440.0)
        stable = np.abs(seg_midi - med_midi) <= max(shift_semitones, 0.85)

        trim_s = 0
        while trim_s < len(stable) and not stable[trim_s]:
            trim_s += 1
        trim_e = len(stable)
        while trim_e > trim_s and not stable[trim_e - 1]:
            trim_e -= 1

        final_start = seg_start + trim_s
        final_end = seg_start + trim_e
        if (final_end - final_start) < min_note_frames:
            continue
        kept_spans.append((final_start, final_end))

    # Merge adjacent spans within the same phrase (< 40 ms gap) whose median pitches
    # round to the same semitone and stay within 0.6 semitones (vibrato re-merge).
    merged_spans: list[tuple[int, int]] = []
    max_merge_gap_frames = max(1, round(40.0 / frame_ms))
    for span in kept_spans:
        if not merged_spans:
            merged_spans.append(span)
            continue
        prev_s, prev_e = merged_spans[-1]
        cur_s, cur_e = span
        if (cur_s - prev_e) <= max_merge_gap_frames:
            prev_hz = float(np.median(f0[prev_s:prev_e]))
            cur_hz = float(np.median(f0[cur_s:cur_e]))
            st_diff = abs(12.0 * math.log2(cur_hz / prev_hz))
            prev_midi = round(69.0 + 12.0 * math.log2(prev_hz / 440.0))
            cur_midi = round(69.0 + 12.0 * math.log2(cur_hz / 440.0))
            if prev_midi == cur_midi and st_diff <= 0.6:
                merged_spans[-1] = (prev_s, cur_e)
                continue
        merged_spans.append(span)

    notes: list[dict] = []
    for final_start, final_end in merged_spans:
        final_hz = float(np.median(f0[final_start:final_end]))
        notes.append(
            {
                "id": f"n{len(notes) + 1}",
                "word_id": None,
                "start": round(final_start * hop_s, 3),
                "end": round(final_end * hop_s, 3),
                "hz": round(final_hz, 2),
            }
        )

    if song_dir is not None:
        (song_dir / "notes_raw.json").write_text(
            json.dumps(notes, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    return notes
