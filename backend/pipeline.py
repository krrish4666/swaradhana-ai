"""End-to-end M1 audio processing pipeline."""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .align import align_lyrics
from .attach import attach_notes_to_words
from .clean import clean_pitch_curve
from .config import PipelineConfig
from .device import resolve_device
from .normalize import normalize_audio
from .pitch import extract_pitch_curve
from .segment import segment_notes
from .separate import separate_stems
from .suggest_sa import suggest_sa_candidates


@dataclass
class PipelineResult:
    song_id: str
    song_dir: Path
    song_json_path: Path
    song: dict
    timings_s: dict[str, float] = field(default_factory=dict)
    device: str = "cpu"
    separation_model: str = "htdemucs.yaml"


def run_pipeline(
    audio_path: str | Path,
    lyrics: str,
    title: str | None = None,
    output_dir: str | Path | None = None,
    song_id: str | None = None,
    config: PipelineConfig | None = None,
    progress_callback=None,
) -> PipelineResult:
    """Run all 8 processing stages and write song.json into the song folder."""
    cfg = config or PipelineConfig()
    in_path = Path(audio_path).expanduser().resolve()
    resolved_id = song_id or uuid.uuid4().hex[:8]
    song_dir = (
        Path(output_dir).expanduser().resolve()
        if output_dir is not None
        else (Path.cwd() / "songs" / resolved_id).resolve()
    )
    song_dir.mkdir(parents=True, exist_ok=True)
    device = resolve_device(cfg.device)
    timings: dict[str, float] = {}

    def _notify(stage: str, pct: int) -> None:
        if progress_callback is not None:
            progress_callback(stage, pct)

    # 1. Normalize
    _notify("normalize", 5)
    t0 = time.perf_counter()
    original_wav, duration = normalize_audio(
        in_path,
        song_dir,
        sample_rate=cfg.sample_rate,
        max_duration_s=cfg.max_duration_s,
        force=cfg.force,
    )
    timings["normalize"] = round(time.perf_counter() - t0, 3)

    # 2. Separate
    _notify("separate", 15)
    t0 = time.perf_counter()
    sep = separate_stems(
        original_wav,
        song_dir,
        model_name=cfg.separation_model,
        device=device,
        model_cache_dir=cfg.model_cache_dir,
        sample_rate=cfg.sample_rate,
        force=cfg.force,
    )
    timings["separate"] = round(time.perf_counter() - t0, 3)

    # 3. Pitch
    _notify("pitch", 45)
    t0 = time.perf_counter()
    raw_f0 = extract_pitch_curve(
        sep.vocals_wav,
        song_dir,
        device=device,
        threshold=cfg.rmvpe_threshold,
        rmvpe_repo=cfg.rmvpe_repo,
        rmvpe_file=cfg.rmvpe_file,
        model_cache_dir=cfg.model_cache_dir,
        force=cfg.force,
    )
    timings["pitch"] = round(time.perf_counter() - t0, 3)

    # 4. Clean
    _notify("clean", 60)
    t0 = time.perf_counter()
    clean_f0 = clean_pitch_curve(
        raw_f0,
        hop_s=cfg.hop_s,
        min_voiced_ms=cfg.min_voiced_ms,
        median_filter_ms=cfg.median_filter_ms,
        octave_jump_max_ms=cfg.octave_jump_max_ms,
        song_dir=song_dir,
    )
    timings["clean"] = round(time.perf_counter() - t0, 3)

    # 5. Segment notes
    _notify("segment", 68)
    t0 = time.perf_counter()
    raw_notes = segment_notes(
        clean_f0,
        hop_s=cfg.hop_s,
        shift_semitones=cfg.note_shift_semitones,
        shift_ms=cfg.note_shift_ms,
        min_note_ms=cfg.min_note_ms,
        song_dir=song_dir,
    )
    timings["segment"] = round(time.perf_counter() - t0, 3)

    # 6. Align words
    _notify("align", 75)
    t0 = time.perf_counter()
    words = align_lyrics(
        sep.vocals_wav,
        lyrics,
        song_dir=song_dir,
        device=device,
        language=cfg.language,
        romanize=cfg.romanize,
        alignment_model=cfg.alignment_model,
        model_cache_dir=cfg.model_cache_dir,
        force=cfg.force,
    )
    timings["align"] = round(time.perf_counter() - t0, 3)

    # 7. Attach notes to words
    _notify("attach", 90)
    t0 = time.perf_counter()
    notes = attach_notes_to_words(raw_notes, words)
    timings["attach"] = round(time.perf_counter() - t0, 3)

    # 8. Key / Tonic Finder (auto-set detected Sa)
    _notify("suggest_sa", 95)
    t0 = time.perf_counter()
    sa_candidates = suggest_sa_candidates(
        clean_f0,
        notes,
        words=words,
        bass_wav=sep.bass_wav,
        instrumental_wav=sep.instrumental_wav,
        hop_s=cfg.hop_s,
    )
    timings["suggest_sa"] = round(time.perf_counter() - t0, 3)
    timings["total"] = round(sum(timings.values()), 3)

    detected_sa_hz = sa_candidates[0]["hz"] if sa_candidates else None

    curve_hz = [round(float(v), 2) if v > 0 else 0 for v in np.asarray(clean_f0)]
    song = {
        "version": 1,
        "id": resolved_id,
        "title": title or in_path.stem,
        "duration": round(duration, 3),
        "sa_hz": detected_sa_hz,
        "sa_candidates": sa_candidates,
        "curve": {"hop_s": cfg.hop_s, "hz": curve_hz},
        "words": words,
        "notes": notes,
    }

    song_json_path = song_dir / "song.json"
    song_json_path.write_text(json.dumps(song, ensure_ascii=False, indent=2), encoding="utf-8")
    (song_dir / "timings.json").write_text(
        json.dumps(
            {
                "device": device,
                "separation_model": cfg.separation_model,
                "timings_s": timings,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    _notify("done", 100)

    return PipelineResult(
        song_id=resolved_id,
        song_dir=song_dir,
        song_json_path=song_json_path,
        song=song,
        timings_s=timings,
        device=device,
        separation_model=cfg.separation_model,
    )
