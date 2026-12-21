<div align="center">

# Swaradhana AI

**Local-first AI musical analysis studio combining Indian Classical Sargam pitch visualization and Western 170-class chord recognition — available as a standalone offline Windows desktop app and web studio.**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.167-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PyTorch](https://img.shields.io/badge/PyTorch-2.15-EE4C2C?logo=pytorch&logoColor=white)](https://pytorch.org/)
[![ONNX Runtime](https://img.shields.io/badge/ONNX_Runtime-1.32-005CED?logo=onnx&logoColor=white)](https://onnxruntime.ai/)
[![Windows .exe](https://img.shields.io/badge/Windows-Setup.exe-0078D6?logo=windows&logoColor=white)](https://github.com/krrish4666/swaradhana-ai/releases/latest)
[![Tests: 32 Passing](https://img.shields.io/badge/Tests-32%20Passing-2EA44F)](#automated-tests)

[Download (.exe)](#windows-desktop-app-swaradhanaai-setupexe) ·
[Screenshots](#visual-showcase) ·
[Architecture](#architecture) ·
[Local Setup](#local-setup) ·
[Tests](#automated-tests)

<br />

<img src="docs/assets/01-home.png" alt="Swaradhana AI HomePage" width="900" />

</div>

---

## Why It Stands Out

- **100% Offline Windows Desktop App:** Packaged with PyInstaller (`--onedir`), Edge WebView2 (`pywebview`), pre-bundled `rmvpe.onnx` / `htdemucs` / `BTC` weights, and `ffmpeg`/`ffprobe` inside **`SwaradhanaAI-Setup.exe`**.
- **Honest Data vs. Expressive Shaping:** Backend records true `10 ms` RMVPE $F_0$ frequencies in `song.json`; deterministic *murki*/vibrato pitch shaping and 1-to-1 shaped-note sync run in the frontend (`pitchShape.ts`).
- **Dual Independent Audio ML Pipelines:** Asynchronous 6-stage vocal Sargam pipeline + fast `~1–3 s` CPU `BTC-ISMIR19` chord recognition with Viterbi HMM smoothing.
- **Production-Grade Local Architecture:** Atomic JSON persistence, non-locking HTTP `206`/`416` byte-range audio streaming, dynamic port fallback, and 32 automated tests (`15` pytest + `17` vitest).

---

## Visual Showcase

### Note Visualiser

| Note Visualiser in Action | A–B Drag-Region Loop |
| :---: | :---: |
| <img src="docs/assets/02-note-visualiser.png" alt="Note Visualiser in Action" /> | <img src="docs/assets/03-note-visualiser-ab-loop.png" alt="Note Visualiser A-B Drag-Region Loop" /> |

### Chord Finder

<div align="center">
  <img src="docs/assets/04-chord-finder.png" alt="Chord Finder Synced Timeline, Now/Next/After Panel, and Transpose/Capo Controls" width="900" />
</div>

### Live Upload & Processing

| Note Visualiser Upload (6-Stage Progress Ring) | Chord Finder Upload |
| :---: | :---: |
| <img src="docs/assets/05-upload-note-visualiser.png" alt="Note Visualiser Upload Card with 6-Stage Progress Ring" /> | <img src="docs/assets/06-upload-chord-finder.png" alt="Chord Finder Upload Card" /> |

> *Screenshots are shown in **Light Mode** for readability; **Dark Mode** is built in across every page and persists automatically via `localStorage`.*

---

## Windows Desktop App (`SwaradhanaAI-Setup.exe`)

Download the standalone Windows x64 installer from **[GitHub Releases](https://github.com/krrish4666/swaradhana-ai/releases/latest)** (`SwaradhanaAI-Setup.exe`).

- **Zero runtime setup:** No Python, FFmpeg, Node.js, or internet connection required after installation — `htdemucs`, `rmvpe.onnx`, `btc_model_large_voca.pt`, `ffmpeg.exe`, and `ffprobe.exe` are pre-bundled.
- **Local-only storage:** Analyzed songs, chord jobs, WebView2 storage, and `app.log` stay inside `%LOCALAPPDATA%\SwaradhanaAI\`. Uninstalling removes `{app}` cleanly while leaving your analyzed library intact.
- **Windows SmartScreen:** Because the installer is not Authenticode-signed, click **More info → Run anyway** if SmartScreen prompts.

---

## Key Features

From the **Swaradhana AI HomePage** (`/`), you can launch two completely independent services:

### 1. Note Visualiser (`/note-visualiser.html`)
- **Vocal & Stem Separation:** Separates `vocals.wav`, `instrumental.wav` (`drums + bass + other`), and `bass.wav` using `htdemucs.yaml` via `audio-separator` (configurable for BS-RoFormer).
- **Vocal F0 Extraction & Cleanup:** Uses `RMVPE ONNX` (`10 ms` hop) followed by short-blip removal, median smoothing, and automatic octave-flip correction.
- **Full-Spectrum Key / Tonic (`Sa`) Finder:** Combines `65–2000 Hz` sustained instrumental chroma, `40–300 Hz` bass chroma, vocal pitch duration & cadence, 10 Hindustani thaat profile correlations, and `Sa–Pa` fifth asymmetry to automatically set `sa_hz`.
- **Interactive Timeline Canvas & Responsive Web Player:**
  - **Scrollable & Zoomable Pitch Timeline:** Sticky Devanagari left Y-axis (`सा रे ग म...`) and Western right Y-axis with touched/active note highlights; mouse-wheel zoom (`Ctrl/Cmd + +/-`), cursor-anchored zooming, drag/Shift-wheel panning, static playback with one-shot jump graph to playhead (`F`), reset view (`R`), fullscreen toggle, `Show full line`, `Pitch curve`, and `A–B Loop` toggles.
  - **Shaped Notation Curve & 1-to-1 Fast *Murki* Alignment:** Bold punch dots at intended note landings and rapid *murki* turns, rounded S-curve transitions, compact vibrato ripples, gentle organic waves on sustained notes, and non-overlapping swara labels. Canvas dots, Y-axis glows, bottom strip chips, and single-dot click loops stay aligned 1-to-1 even on rapid passages.
  - **Custom Region Loop (`A–B Loop`) & Swara Progression Strip:** Hold `Shift + Drag` (or toggle `A–B Loop`) anywhere on the canvas to select and loop any time range with draggable left/right edge handles and an inline clear pill. The compact Swara strip shows **Devanagari**, **Latin sargam**, and **Western note names** together (`सा / Sa / D#4`), stays stationary during playback so rapid notes remain easy to read, and snaps instantly to the active note with `C`. Click a chip to seek, or `Shift+Click` / click canvas dots to loop single notes.
  - **Player Controls, Upload & Library Management:** Persistent navbar search (`Search songs...`), Light/Dark theme toggle (`data-theme`), **Processed Songs** popover menu with dustbin permanent-delete (`DELETE /api/songs/{id}` + confirmation dialog removing all stems and analysis files), **Upload** card with circular progress ring, live `%` bar, and 6-step stage timeline (`Normalize Audio → Separate Stems → Extract Pitch → Clean Curve → Segment Notes → Detect Sa Key`), stem switcher (`Orig`, `Vocals`, `Inst`), speed selector (`0.25x–1.5x`), `Sa` key selector (`(Auto)` detection), live pitch readout, and responsive small-screen controls menu.
  - **Keyboard Shortcuts:** `Space` (Play/Pause), `←` / `→` (Previous/Next phrase note), `F` (Jump graph to playhead), `C` (Jump Swara strip to active note), `R` (Reset zoom), `Ctrl/Cmd + + / -` (Zoom), `Esc` (Clear single-note / A–B loop or close menus).

### 2. Chord Finder (`/chord-finder.html`)
- **Fast AI Chord Detection (`BTC`):** Extracts `22.05 kHz` mono log-CQT features and runs overlapping `108`-frame windows through the 170-class **Bi-directional Transformer for Chord Recognition (`BTC-ISMIR19`)**, smoothed with softmax-driven Viterbi HMM decoding (`librosa.sequence.viterbi_discriminative`). Runs in ~1–3 seconds on CPU with no stem separation required.
- **Synced Chord Timeline & Now Playing Panel:** HTML5 `<audio>` synced via `requestAnimationFrame` + $O(\log n)$ binary search, displaying **Now / Next / After** cards with a live progress trace bar and clickable duration-scaled chord blocks.
- **Guitar & Keyboard Diagrams (`216` Chords + `90` Flat Aliases):** Generates open voicings, CAGED movable E/A barre shapes, slash-chord voicings, and single-octave piano SVGs. Click any chord badge or card to inspect fingerings.
- **Transpose, Beginner Mode & Library Management:** Semitone transpose (`-11..+11`), automatic chord simplification (`maj7`/`sus4`/`m7b5` → open shapes), optimal capo solver (`Capo 0–7`), song difficulty badge (`easy` / `moderate` / `advanced`), navbar search filtering, Light/Dark theme toggle, and dustbin permanent-delete (`DELETE /api/chords/{id}` + confirmation dialog).

---

## Architecture

```mermaid
flowchart TB
    Desktop["Desktop Shell (launcher.py + pywebview Edge WebView2)"] -->|binds 127.0.0.1:8000 / free port| API["FastAPI + Uvicorn (backend/api.py)"]
    API --> Home["HomePage (/)"]
    Home --> NVPage["Note Visualiser (/note-visualiser.html)"]
    Home --> CFPage["Chord Finder (/chord-finder.html)"]

    NVPage --> NVAPI["/api/songs/* (backend/api.py)"]
    NVAPI --> NVPipe["6-Stage Pipeline (backend/pipeline.py)"]
    NVPipe --> NVCache["songs/<id>/song.json + WAV Stems"]

    CFPage --> CFAPI["/api/chords/* (backend/chords_api.py)"]
    CFAPI --> CFService["BTC Inference + Viterbi HMM (backend/chords_service.py)"]
    CFService --> CFCache["chords_jobs/<id>/chords.json + original.wav"]
```

1. **Desktop Wrapper (`launcher.py`):** In packaged or desktop runs, `launcher.py` allocates `127.0.0.1:8000` (falling back to an OS-assigned free port if occupied), starts `uvicorn.Server` in a daemon thread around `create_app(...)`, opens the native Edge WebView2 window via `pywebview`, and terminates the backend cleanly on window close.
2. **Note Visualiser Pipeline (`backend/pipeline.py`, `backend/cli.py`):** Runs the 6 vocal/pitch stages (`normalize → separate → pitch → clean → segment → suggest_sa`) on a background worker thread and caches artifacts in `songs/<id>/`.
3. **Chord Finder Service (`backend/chords_api.py`, `backend/chords_service.py`, `backend/btc_model.py`):** Runs independently under `/api/chords/*` with its own concurrency semaphore and `chords_jobs/<id>/` storage, reusing `ffmpeg` normalization (`CREATE_NO_WINDOW` on Windows) and HTTP `206` byte-range audio streaming (`backend/http_utils.py`).
4. **Multi-Page Frontend (`web/`):** Vite 6 builds three isolated HTML entry points (`index.html` → HomePage, `note-visualiser.html` → Note Visualiser, `chord-finder.html` → Chord Finder) served statically by FastAPI from `web/dist` (with `Cache-Control: no-store` on HTML documents).

---

## Tech Stack

| Layer | Technologies & Models |
| :--- | :--- |
| **Backend / API** | Python 3.11+, FastAPI, Uvicorn, Pydantic |
| **Audio Separation** | `audio-separator` (`htdemucs.yaml` default, `BS-RoFormer` supported) |
| **Vocal Pitch Extraction** | `onnxruntime`, `Scicom-intl/rmvpe-onnx` (`rmvpe.onnx`), `soxr`, `soundfile`, `numpy` |
| **Chord Recognition** | `torch`, `librosa` (log-CQT + Viterbi HMM), `pyyaml`, `BTC-ISMIR19` (`btc_model_large_voca.pt`, 170 classes) |
| **Media Decoding** | `ffmpeg` & `ffprobe` (system or bundled binaries) |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite 6 (MPA), HTML5 Canvas, Inline SVGs |
| **Desktop Shell & Packaging** | `pywebview` (Edge WebView2), `PyInstaller` (`--onedir`), `Inno Setup 6` (`SwaradhanaAI-Setup.exe`) |
| **Testing** | `pytest`, `httpx` (API integration), `vitest` (frontend unit tests) |

---

## Local Setup

### Prerequisites

- **Python 3.11+**
- **Node.js 18+** & `npm`
- **`ffmpeg` and `ffprobe`** installed and available on system `PATH`

### 1. Python Environment

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-cpu.txt
```

*(Note: CPU-only dependencies are pinned in `requirements-cpu.txt`. For the desktop `pywebview` launcher, also install `pip install -r requirements-desktop.txt`. If running on a CUDA-capable setup, set `DEVICE=cuda` or pass `--device cuda` after installing CUDA-enabled `torch` / `onnxruntime`.)*

### 2. Frontend Build

```powershell
cd web
npm install
npm run build
cd ..
```

---

## Running Locally

### Option A: Web Suite (HomePage + Note Visualiser + Chord Finder)

Start the FastAPI server (serves the built multi-page React app from `web/dist` alongside `/api/*`):

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.api:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** for the **Swaradhana AI** HomePage, or visit **/note-visualiser.html** and **/chord-finder.html** directly.

For active frontend development with hot reload, run Vite in a second terminal (proxies `/api` to port `8000`):

```powershell
npm --prefix web run dev
```

Then open **http://localhost:5173** (or pass `-- --host 127.0.0.1` to bind IPv4 `127.0.0.1:5173`).

### Option B: Standalone Desktop Window (`launcher.py`)

Launch the Edge WebView2 desktop shell directly against the built `web/dist` bundle (requires `requirements-desktop.txt`):

```powershell
.\.venv\Scripts\python.exe launcher.py
```

### Option C: Note Visualiser CLI Pipeline Only

Process a vocal track directly from the command line into `songs/<id>/`:

```powershell
.\.venv\Scripts\python.exe -m backend.cli `
  --audio "path\to\song.mp3" `
  --title "My Song" `
  --song-id my_song
```

Useful CLI options:
- `--separation-model model_bs_roformer_ep_317_sdr_12.9755.ckpt` (use BS-RoFormer instead of default `htdemucs.yaml`)
- `--device auto|cpu|cuda` (or set `DEVICE` environment variable)
- `--force` (ignore cached stems/pitch outputs and recompute all stages)

---

## Model Cache & Environment Variables

In dev/web mode, models download automatically on first run and cache locally (whereas frozen desktop builds point `SARGAM_MODEL_DIR` to the pre-bundled `_internal/models/` directory and store user data under `%LOCALAPPDATA%\SwaradhanaAI\`):
- `SARGAM_MODEL_DIR`: Override model cache folder (default: `~/.cache/sargam-visualizer/`)
  - Separation models: `<cache>/audio-separator/`
  - RMVPE ONNX (`rmvpe.onnx`): `<cache>/rmvpe.onnx` (or HuggingFace cache)
  - BTC Chord model: `<cache>/chords/btc_model_large_voca.pt` & `run_config.yaml`
- `SARGAM_SONGS_DIR`: Directory for Note Visualiser song folders (default: `./songs`; `%LOCALAPPDATA%\SwaradhanaAI\songs` when packaged)
- `SARGAM_CHORDS_DIR`: Directory for Chord Finder job folders (default: `./chords_jobs`; `%LOCALAPPDATA%\SwaradhanaAI\chords_jobs` when packaged)
- `DEVICE`: Compute device (`auto`, `cpu`, `cuda`)
- `SEPARATION_MODEL`: Default separation checkpoint filename (`htdemucs.yaml`)

---

## Automated Tests

```powershell
# Backend pipeline, chord service & API tests (15 tests)
.\.venv\Scripts\python.exe -m pytest tests/ -v

# Frontend TypeScript check, Vitest unit tests (17 tests), and MPA build
npm --prefix web test
npm --prefix web run build
```

---

## Building the Windows Installer

To reproduce the offline `--onedir` bundle and `SwaradhanaAI-Setup.exe` from a populated model cache (`~/.cache/sargam-visualizer`) with `ffmpeg.exe`/`ffprobe.exe` on `PATH`, `pyinstaller` in `.venv`, and **Inno Setup 6** installed:

```powershell
# 1. Build web frontend
npm --prefix web run build

# 2. Build PyInstaller --onedir bundle (dist/SwaradhanaAI/)
.\.venv\Scripts\pyinstaller.exe swaradhana.spec --noconfirm --clean

# 3. Compile Windows installer (dist/installer/SwaradhanaAI-Setup.exe)
ISCC.exe installer\swaradhana.iss
```
