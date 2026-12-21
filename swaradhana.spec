# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for Swaradhana AI (--onedir offline Windows desktop bundle)."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from PyInstaller.utils.hooks import (
    collect_all,
    collect_data_files,
    collect_submodules,
    copy_metadata,
)

SPEC_DIR = Path(SPECPATH).resolve()

# ---------------------------------------------------------------------------
# 1. Locate required offline assets (web/dist, ffmpeg/ffprobe, ML models)
# ---------------------------------------------------------------------------
web_dist_dir = SPEC_DIR / "web" / "dist"
if not (web_dist_dir / "index.html").is_file():
    raise FileNotFoundError(
        f"Built frontend not found at {web_dist_dir}. Run `npm run build` inside web/ first."
    )

model_cache_dir = Path(
    os.environ.get("SARGAM_MODEL_DIR") or (Path.home() / ".cache" / "sargam-visualizer")
).resolve()

required_models: list[tuple[Path, str]] = [
    (model_cache_dir / "rmvpe.onnx", "models"),
    (model_cache_dir / "audio-separator" / "htdemucs.yaml", "models/audio-separator"),
    (model_cache_dir / "audio-separator" / "955717e8-8726e21a.th", "models/audio-separator"),
    (model_cache_dir / "audio-separator" / "download_checks.json", "models/audio-separator"),
    (model_cache_dir / "chords" / "btc_model_large_voca.pt", "models/chords"),
    (model_cache_dir / "chords" / "run_config.yaml", "models/chords"),
]
for src_path, _ in required_models:
    if not src_path.is_file():
        raise FileNotFoundError(f"Required offline model file missing: {src_path}")

def _resolve_tool(name: str) -> Path:
    found = shutil.which(name)
    if not found:
        raise FileNotFoundError(f"Required binary {name!r} not found in PATH.")
    resolved = Path(found).resolve()
    if not resolved.is_file() or resolved.stat().st_size < 1_000_000:
        raise RuntimeError(f"Resolved {name!r} ({resolved}) does not look like a standalone binary.")
    return resolved

ffmpeg_exe = _resolve_tool("ffmpeg")
ffprobe_exe = _resolve_tool("ffprobe")

icon_path = SPEC_DIR / "icon.ico"
if not icon_path.is_file():
    raise FileNotFoundError(f"Application icon not found at {icon_path}")

# ---------------------------------------------------------------------------
# 2. Assemble datas, binaries, and hidden imports
# ---------------------------------------------------------------------------
datas: list[tuple[str, str]] = [
    (str(web_dist_dir), "web/dist"),
    (str(icon_path), "."),
]
for src_path, dest_subdir in required_models:
    datas.append((str(src_path), dest_subdir))

binaries: list[tuple[str, str]] = [
    (str(ffmpeg_exe), "bin"),
    (str(ffprobe_exe), "bin"),
]

hiddenimports: list[str] = [
    "backend",
    "multipart",
    "python_multipart",
    "python_multipart.multipart",
    "httpx",
    "anyio._backends._asyncio",
    "soundfile",
    "_soundfile_data",
    "julius",
    "einops",
    "rotary_embedding_torch",
    "ml_collections",
    "onnx",
    "onnx2torch",
    "audioread",
    "pydub",
]
hiddenimports += collect_submodules("backend")
hiddenimports += collect_submodules("fastapi")
hiddenimports += collect_submodules("starlette")

for pkg in (
    "audio_separator",
    "onnxruntime",
    "librosa",
    "soxr",
    "uvicorn",
    "webview",
    "pythonnet",
    "clr_loader",
):
    pkg_datas, pkg_binaries, pkg_hidden = collect_all(pkg)
    datas += pkg_datas
    binaries += pkg_binaries
    hiddenimports += pkg_hidden

datas += collect_data_files("_soundfile_data")

for meta_pkg in (
    "audio-separator",
    "librosa",
    "soxr",
    "onnxruntime",
    "fastapi",
    "uvicorn",
):
    datas += copy_metadata(meta_pkg)

# ---------------------------------------------------------------------------
# 3. Build (--onedir, windowed)
# ---------------------------------------------------------------------------
excludes = [
    "pytest",
    "_pytest",
    "playwright",
    "ctc_forced_aligner",
    "transformers",
    "torchvision",
    "tests",
    "tkinter",
    "_tkinter",
    "PyQt5",
    "PyQt6",
    "PySide6",
    "matplotlib",
    "IPython",
]

a = Analysis(
    ["launcher.py"],
    pathex=[str(SPEC_DIR)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="SwaradhanaAI",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    icon=str(icon_path),
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="SwaradhanaAI",
)
