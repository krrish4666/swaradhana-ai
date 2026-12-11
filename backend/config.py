"""Pipeline configuration defaults and model identifiers."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_SEPARATION_MODEL = "htdemucs.yaml"
ROFORMER_SEPARATION_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"
DEFAULT_RMVPE_REPO = "Scicom-intl/rmvpe-onnx"
DEFAULT_RMVPE_FILE = "rmvpe.onnx"
DEFAULT_ALIGNMENT_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"


def default_model_cache_dir() -> Path:
    env_dir = os.environ.get("SARGAM_MODEL_DIR")
    if env_dir:
        return Path(env_dir)
    return Path.home() / ".cache" / "sargam-visualizer"


@dataclass
class PipelineConfig:
    """Configurable thresholds and model choices for the audio-to-song.json pipeline."""

    separation_model: str = field(
        default_factory=lambda: os.environ.get("SEPARATION_MODEL", DEFAULT_SEPARATION_MODEL)
    )
    device: str | None = None
    language: str = "hin"
    romanize: bool = True
    max_duration_s: float = 600.0
    sample_rate: int = 44100
    pitch_sample_rate: int = 16000
    hop_s: float = 0.01
    rmvpe_threshold: float = 0.35
    min_voiced_ms: float = 80.0
    median_filter_ms: float = 50.0
    octave_jump_max_ms: float = 150.0
    note_shift_semitones: float = 0.8
    note_shift_ms: float = 70.0
    min_note_ms: float = 100.0
    alignment_model: str = DEFAULT_ALIGNMENT_MODEL
    rmvpe_repo: str = DEFAULT_RMVPE_REPO
    rmvpe_file: str = DEFAULT_RMVPE_FILE
    model_cache_dir: Path = field(default_factory=default_model_cache_dir)
    force: bool = False
