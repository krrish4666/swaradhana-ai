"""Stage 2: Separate vocals and instrumental stems using audio-separator."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from .config import DEFAULT_SEPARATION_MODEL


@dataclass
class SeparationResult:
    vocals_wav: Path
    instrumental_wav: Path
    bass_wav: Path | None
    model_name: str


def _combine_stems(stem_paths: list[Path], out_path: Path) -> None:
    """Sum multiple WAV stems into a single clipping-safe 16-bit PCM WAV."""
    total: np.ndarray | None = None
    sample_rate = 44100
    for path in stem_paths:
        audio, sr = sf.read(str(path), dtype="float32", always_2d=True)
        sample_rate = sr
        if total is None:
            total = audio
        else:
            min_len = min(len(total), len(audio))
            if len(audio) > len(total):
                pad = np.zeros((len(audio) - len(total), total.shape[1]), dtype=np.float32)
                total = np.vstack([total, pad])
                total += audio
            else:
                total[:min_len] += audio[:min_len]

    if total is None:
        raise ValueError("No stems provided to combine into instrumental.")

    peak = float(np.max(np.abs(total)))
    if peak > 0.999:
        total = total * (0.99 / peak)

    sf.write(str(out_path), total, sample_rate, subtype="PCM_16")


def _resolve_stem_path(song_dir: Path, produced: list[str], target_name: str) -> Path | None:
    direct = song_dir / f"{target_name}.wav"
    if direct.exists():
        return direct
    for item in produced:
        p = Path(item)
        if not p.is_absolute():
            p = song_dir / p
        if p.exists() and target_name in p.stem.lower():
            return p
    return None


def separate_stems(
    original_wav: Path,
    song_dir: Path,
    model_name: str = DEFAULT_SEPARATION_MODEL,
    device: str = "cpu",
    model_cache_dir: Path | None = None,
    sample_rate: int = 44100,
    force: bool = False,
) -> SeparationResult:
    """Separate original.wav into vocals.wav, instrumental.wav, and optional bass.wav."""
    vocals_wav = song_dir / "vocals.wav"
    instrumental_wav = song_dir / "instrumental.wav"
    bass_wav = song_dir / "bass.wav"
    is_demucs = "demucs" in model_name.lower()

    if not force and vocals_wav.exists() and instrumental_wav.exists():
        if not is_demucs or bass_wav.exists():
            return SeparationResult(
                vocals_wav=vocals_wav,
                instrumental_wav=instrumental_wav,
                bass_wav=bass_wav if bass_wav.exists() else None,
                model_name=model_name,
            )

    import torch
    from audio_separator.separator import Separator

    sep_model_dir = (
        model_cache_dir / "audio-separator"
        if model_cache_dir is not None
        else Path.home() / ".cache" / "sargam-visualizer" / "audio-separator"
    )
    sep_model_dir.mkdir(parents=True, exist_ok=True)

    separator = Separator(
        log_level=logging.WARNING,
        model_file_dir=str(sep_model_dir),
        output_dir=str(song_dir),
        output_format="WAV",
        sample_rate=sample_rate,
    )

    if device == "cpu":
        separator.torch_device = torch.device("cpu")
        separator.onnx_execution_provider = ["CPUExecutionProvider"]

    separator.load_model(model_filename=model_name)

    if is_demucs:
        custom_names = {
            "Vocals": "vocals",
            "Drums": "drums",
            "Bass": "bass",
            "Other": "other",
        }
    else:
        custom_names = {
            "Vocals": "vocals",
            "Instrumental": "instrumental",
        }

    produced = separator.separate(str(original_wav), custom_output_names=custom_names)

    found_vocals = _resolve_stem_path(song_dir, produced, "vocals")
    if found_vocals is None:
        raise RuntimeError(f"Separation model {model_name} did not produce a vocals stem.")
    if found_vocals != vocals_wav:
        found_vocals.replace(vocals_wav)

    if is_demucs:
        found_bass = _resolve_stem_path(song_dir, produced, "bass")
        found_drums = _resolve_stem_path(song_dir, produced, "drums")
        found_other = _resolve_stem_path(song_dir, produced, "other")
        if found_bass and found_bass != bass_wav:
            found_bass.replace(bass_wav)

        inst_parts = [p for p in (bass_wav if bass_wav.exists() else None, found_drums, found_other) if p]
        if not inst_parts:
            raise RuntimeError(f"Demucs model {model_name} produced no instrumental stems.")
        _combine_stems(inst_parts, instrumental_wav)

        # Remove intermediate drums/other stems after instrumental.wav is written.
        for extra in (found_drums, found_other):
            if extra is not None and extra.exists() and extra not in (vocals_wav, instrumental_wav, bass_wav):
                extra.unlink(missing_ok=True)
    else:
        found_inst = _resolve_stem_path(song_dir, produced, "instrumental")
        if found_inst is None:
            raise RuntimeError(f"Separation model {model_name} did not produce an instrumental stem.")
        if found_inst != instrumental_wav:
            found_inst.replace(instrumental_wav)

    return SeparationResult(
        vocals_wav=vocals_wav,
        instrumental_wav=instrumental_wav,
        bass_wav=bass_wav if bass_wav.exists() else None,
        model_name=model_name,
    )
