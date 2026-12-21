"""Stage 1: Decode and normalize input audio to 44.1 kHz WAV."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import soundfile as sf


def _subprocess_kwargs() -> dict[str, int]:
    """Hide flashing console windows when spawning ffmpeg/ffprobe on Windows."""
    if sys.platform == "win32":
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)}
    return {}


def probe_duration_seconds(input_path: Path) -> float | None:
    """Return duration in seconds using ffprobe, or None if unavailable."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(input_path),
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=True, **_subprocess_kwargs())
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None
    try:
        val = float(res.stdout.strip())
        return val if val > 0 else None
    except ValueError:
        return None


def normalize_audio(
    input_path: Path,
    song_dir: Path,
    sample_rate: int = 44100,
    max_duration_s: float = 600.0,
    force: bool = False,
) -> tuple[Path, float]:
    """Decode input MP3/WAV to 44.1 kHz stereo PCM WAV in song_dir/original.wav."""
    if not input_path.exists():
        raise FileNotFoundError(f"Input audio not found: {input_path}")

    song_dir.mkdir(parents=True, exist_ok=True)
    out_wav = song_dir / "original.wav"

    probed = probe_duration_seconds(input_path)
    if probed is not None and probed > max_duration_s:
        raise ValueError(
            f"Audio duration ({probed:.1f}s) exceeds maximum allowed ({max_duration_s:.0f}s)."
        )

    if out_wav.exists() and not force:
        info = sf.info(str(out_wav))
        if info.samplerate == sample_rate:
            if info.duration > max_duration_s:
                raise ValueError(
                    f"Audio duration ({info.duration:.1f}s) exceeds maximum allowed ({max_duration_s:.0f}s)."
                )
            return out_wav, float(info.duration)

    cmd = [
        "ffmpeg",
        "-y",
        "-nostdin",
        "-i",
        str(input_path),
        "-vn",
        "-acodec",
        "pcm_s16le",
        "-ar",
        str(sample_rate),
        "-ac",
        "2",
        str(out_wav),
    ]
    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True, **_subprocess_kwargs())
    except FileNotFoundError as exc:
        raise RuntimeError("ffmpeg not found in PATH.") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"ffmpeg failed to decode {input_path}: {exc.stderr}") from exc

    info = sf.info(str(out_wav))
    duration = float(info.duration)
    if duration > max_duration_s:
        out_wav.unlink(missing_ok=True)
        raise ValueError(
            f"Audio duration ({duration:.1f}s) exceeds maximum allowed ({max_duration_s:.0f}s)."
        )
    return out_wav, duration
