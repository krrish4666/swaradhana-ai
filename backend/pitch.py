"""Stage 3: Extract frame-level vocal F0 pitch curve using RMVPE ONNX."""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import onnxruntime as ort
import requests
import soundfile as sf
import soxr
from huggingface_hub import hf_hub_download

from .config import DEFAULT_RMVPE_FILE, DEFAULT_RMVPE_REPO, default_model_cache_dir
from .device import onnx_providers

RMVPE_SR = 16000
RMVPE_HOP = 160  # 10 ms at 16 kHz
RMVPE_CENTS = 1997.3794084376191 + 20.0 * np.arange(360)


def _local_average_cents(salience: np.ndarray, width: int = 4) -> np.ndarray:
    """Salience-weighted mean of cents bins within `width` of the peak."""
    num_bins = salience.shape[1]
    idx = np.clip(
        salience.argmax(1)[:, None] + np.arange(-width, width + 1)[None, :],
        0,
        num_bins - 1,
    )
    weights = np.maximum(np.take_along_axis(salience, idx, 1), 0.0)
    return (weights * RMVPE_CENTS[idx]).sum(1) / np.maximum(weights.sum(1), 1e-12)


class RMVPEPitchExtractor:
    """ONNX Runtime wrapper for Scicom-intl/rmvpe-onnx."""

    def __init__(
        self,
        model_path: str | Path,
        device: str = "cpu",
        threshold: float = 0.35,
        threads: int | None = None,
    ) -> None:
        opts = ort.SessionOptions()
        if device == "cpu":
            opts.intra_op_num_threads = threads or min(4, os.cpu_count() or 1)
        self.session = ort.InferenceSession(
            str(model_path),
            opts,
            providers=onnx_providers(device),
        )
        self.threshold = threshold

    def _infer_salience(self, audio_16k: np.ndarray) -> np.ndarray:
        audio_16k = np.ascontiguousarray(audio_16k, dtype=np.float32)
        return self.session.run(None, {"audio": audio_16k[None, :]})[0][0]

    def extract(self, audio_16k: np.ndarray) -> np.ndarray:
        """Return 10 ms F0 curve (Hz, 0.0 for unvoiced) from 16 kHz mono float32 audio."""
        if len(audio_16k) == 0:
            return np.zeros(0, dtype=np.float64)

        # Single pass up to 60s; chunked with overlap beyond 60s to bound memory.
        max_single_samples = 60 * RMVPE_SR
        if len(audio_16k) <= max_single_samples:
            sal = self._infer_salience(audio_16k).astype(np.float64)
        else:
            chunk_frames = 3000  # 30s core per chunk
            pad_frames = 200  # 2s context each side
            chunk_samples = chunk_frames * RMVPE_HOP
            pad_samples = pad_frames * RMVPE_HOP
            total_frames = len(audio_16k) // RMVPE_HOP + 1
            sal_parts: list[np.ndarray] = []

            for start_frame in range(0, total_frames, chunk_frames):
                core_start = start_frame * RMVPE_HOP
                core_end = min(len(audio_16k), (start_frame + chunk_frames) * RMVPE_HOP)
                win_start = max(0, core_start - pad_samples)
                win_end = min(len(audio_16k), core_end + pad_samples)
                sal_chunk = self._infer_salience(audio_16k[win_start:win_end]).astype(np.float64)

                left_trim = (core_start - win_start) // RMVPE_HOP
                expected_core = min(chunk_frames, total_frames - start_frame)
                sal_parts.append(sal_chunk[left_trim : left_trim + expected_core])

            sal = np.concatenate(sal_parts, axis=0)

        cents = _local_average_cents(sal)
        f0 = 10.0 * (2.0 ** (cents / 1200.0))
        conf = sal.max(1)
        return np.where(conf > self.threshold, f0, 0.0)


def download_rmvpe_model(
    repo_id: str = DEFAULT_RMVPE_REPO,
    filename: str = DEFAULT_RMVPE_FILE,
    cache_dir: Path | None = None,
) -> Path:
    """Resolve or download rmvpe.onnx reliably without stalling on hf-xet or stale tokens."""
    target_dir = cache_dir or default_model_cache_dir()
    target_dir.mkdir(parents=True, exist_ok=True)
    local_file = target_dir / filename
    if local_file.exists() and local_file.stat().st_size > 1_000_000:
        return local_file

    try:
        cached = hf_hub_download(repo_id=repo_id, filename=filename, local_files_only=True)
        return Path(cached)
    except Exception:
        pass

    url = f"https://huggingface.co/{repo_id}/resolve/main/{filename}"
    tmp_file = target_dir / f"{filename}.part"
    with requests.get(url, stream=True, timeout=60) as resp:
        resp.raise_for_status()
        with open(tmp_file, "wb") as fh:
            for chunk in resp.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    fh.write(chunk)
    tmp_file.replace(local_file)
    return local_file


def extract_pitch_curve(
    vocals_wav: Path,
    song_dir: Path,
    device: str = "cpu",
    threshold: float = 0.35,
    rmvpe_repo: str = DEFAULT_RMVPE_REPO,
    rmvpe_file: str = DEFAULT_RMVPE_FILE,
    model_cache_dir: Path | None = None,
    force: bool = False,
) -> np.ndarray:
    """Load vocals.wav, resample to 16 kHz mono, run RMVPE, and cache pitch_raw.npy."""
    cache_path = song_dir / "pitch_raw.npy"
    if cache_path.exists() and not force:
        return np.load(str(cache_path))

    audio, sr = sf.read(str(vocals_wav), dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    if sr != RMVPE_SR:
        mono = soxr.resample(mono, sr, RMVPE_SR)

    model_path = download_rmvpe_model(rmvpe_repo, rmvpe_file, cache_dir=model_cache_dir)
    extractor = RMVPEPitchExtractor(model_path, device=device, threshold=threshold)
    f0 = extractor.extract(mono)
    np.save(str(cache_path), f0)
    return f0
