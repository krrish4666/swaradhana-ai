"""Command-line entrypoint for running the M1 pipeline without the API."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .config import DEFAULT_SEPARATION_MODEL, PipelineConfig
from .pipeline import run_pipeline


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m backend.cli",
        description="Process an audio file into song.json and stems.",
    )
    parser.add_argument("--audio", required=True, help="Path to input MP3 or WAV file.")
    parser.add_argument("--title", default=None, help="Song title (defaults to audio filename).")
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Output song folder (defaults to ./songs/<id>).",
    )
    parser.add_argument("--song-id", default=None, help="Optional song ID.")
    parser.add_argument(
        "--separation-model",
        default=None,
        help=f"audio-separator model filename (default: {DEFAULT_SEPARATION_MODEL}).",
    )
    parser.add_argument(
        "--device",
        default=None,
        help="Compute device: auto, cpu, or cuda (overrides DEVICE env var).",
    )
    parser.add_argument("--force", action="store_true", help="Re-run all stages instead of reusing cached outputs.")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    cfg = PipelineConfig(
        device=args.device,
        force=args.force,
    )
    if args.separation_model is not None:
        cfg.separation_model = args.separation_model

    def on_progress(stage: str, pct: int) -> None:
        print(f"[{pct:3d}%] {stage}", flush=True)

    result = run_pipeline(
        audio_path=args.audio,
        title=args.title,
        output_dir=args.output_dir,
        song_id=args.song_id,
        config=cfg,
        progress_callback=on_progress,
    )

    print("\nCompleted!")
    print(f"Device:           {result.device}")
    print(f"Separation model: {result.separation_model}")
    print(f"Output song.json: {result.song_json_path}")
    print(
        f"Summary:          {len(result.song['notes'])} notes, "
        f"{len(result.song['sa_candidates'])} Sa candidates"
    )
    print("\nStage timings (seconds):")
    for stage, secs in result.timings_s.items():
        print(f"  {stage:<12s} {secs:7.3f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
