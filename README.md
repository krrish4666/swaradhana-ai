# Swaradhana AI — Sargam Visualizer

An interactive local-first Hindustani sargam and Western notation visualizer for vocal performances. Given an audio file and pasted lyrics, it separates vocals from accompaniment, extracts a high-resolution vocal pitch curve, forced-aligns words, detects the tonic (`Sa`), and renders an interactive timeline visualization in the browser.

---

## Key Features

- **Vocal & Stem Separation:** Separates `vocals.wav`, `instrumental.wav` (`drums + bass + other`), and `bass.wav` using `htdemucs.yaml` via `audio-separator` (configurable for BS-RoFormer).
- **Vocal F0 Extraction & Cleanup:** Uses `RMVPE ONNX` (`10 ms` hop) followed by short-blip removal, median smoothing, and automatic octave-flip correction.
- **Forced Lyric Alignment:** Word-level alignment using `MahmoudAshraf/mms-300m-1130-forced-aligner` (`ctc-forced-aligner` + `uroman`, defaulting to Hindi `hin` with romanized support).
- **Full-Spectrum Key / Tonic (`Sa`) Finder:** Combines `65–2000 Hz` sustained instrumental chroma, `40–300 Hz` bass chroma, vocal pitch duration & cadence, 10 Hindustani thaat profile correlations, and `Sa–Pa` fifth asymmetry to automatically set `sa_hz`.
- **Interactive Timeline Canvas & Responsive Web Player:**
  - **Scrollable & Zoomable Pitch Timeline:** Sticky Devanagari left Y-axis (`सा रे ग म...`) and Western right Y-axis with touched/active note highlights; mouse-wheel zoom (`Ctrl/Cmd + +/-`), cursor-anchored zooming, drag/Shift-wheel panning, auto-follow playhead (`F`), reset view (`R`), fullscreen toggle, `Show full line`, and `Pitch curve` toggles.
  - **Shaped Notation Curve:** Bold punch dots at intended note landings and rapid murki turns, rounded S-curve transitions, compact vibrato ripples, gentle organic waves on sustained notes, and non-overlapping swara labels.
  - **Word-Aligned Progression Strip:** Displays interactive lyric-word columns below the graph with per-note swara chips showing **Devanagari**, **Latin sargam**, and **Western note names** together (`सा / Sa / D#4`). Click a word or chip to seek, or Shift+Click / click canvas notes & dots to loop phrases.
  - **Player Controls & Discovery:** Top navbar search (`Search songs...`), Processed Songs popover menu, Upload modal with live progress, stem switcher (`Orig`, `Vocals`, `Inst`), speed selector (`0.5x–1.5x`), `Sa` key selector (`(Auto)` detection), live pitch readout, and responsive small-screen controls menu.
  - **Keyboard Shortcuts:** `Space` (Play/Pause), `←` / `→` (Previous/Next phrase note), `F` (Auto-follow toggle), `R` (Reset zoom), `Ctrl/Cmd + + / -` (Zoom), `Esc` (Clear loop / close menus).

---

## Architecture

```mermaid
flowchart LR
    Audio["Audio (MP3/WAV) + Lyrics"] --> Pipe["Python 8-Stage Pipeline (backend/)"]
    Pipe --> Cache["songs/<id>/song.json + WAV Stems"]
    Cache --> API["FastAPI Server (backend/api.py)"]
    API --> Player["React + HTML5 Canvas Player (web/)"]
```

1. **CLI Pipeline (`backend/pipeline.py`, `backend/cli.py`):** Runs all 8 processing stages sequentially and caches intermediate artifacts per song in `songs/<id>/`.
2. **API & Static Server (`backend/api.py`):** Queues background processing jobs, exposes REST endpoints (`/api/songs`), persists `sa_hz` overrides (`PATCH`), streams stems with HTTP `206` byte-range seeking, and serves the compiled React bundle from `web/dist`.
3. **Web Player (`web/src/`):** Fetches `song.json`, performs non-destructive visual curve shaping in `pitchShape.ts`, draws the zoomed/scrolled pitch timeline on HTML5 Canvas (`canvasRenderer.ts`), and renders synchronized word-swara progression chips and responsive player controls (`App.tsx`).

---

## Tech Stack

| Layer | Technologies & Models |
| :--- | :--- |
| **Backend / API** | Python 3.11+, FastAPI, Uvicorn, Pydantic |
| **Audio Separation** | `audio-separator` (`htdemucs.yaml` default, `BS-RoFormer` supported) |
| **Pitch Extraction** | `onnxruntime`, `Scicom-intl/rmvpe-onnx` (`rmvpe.onnx`), `soxr`, `soundfile`, `numpy` |
| **Lyric Alignment** | `torch`, `transformers`, `ctc-forced-aligner` (`MahmoudAshraf/mms-300m-1130-forced-aligner`), `uroman` |
| **Media Decoding** | `ffmpeg` & `ffprobe` (system binaries) |
| **Frontend** | React 19, TypeScript, Vite 6, HTML5 Canvas, Noto Sans Devanagari |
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

*(Note: CPU-only dependencies are pinned in `requirements-cpu.txt`. If running on a CUDA-capable setup, set `DEVICE=cuda` or pass `--device cuda` after installing CUDA-enabled `torch` / `onnxruntime`.)*

### 2. Frontend Build

```powershell
cd web
npm install
npm run build
cd ..
```

---

## Running Locally

### Option A: Web Player + Upload API (Recommended)

Start the FastAPI server (serves the built React app from `web/dist` alongside `/api/*`):

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.api:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** in your browser. Use the **Upload** button in the top bar to upload audio + pasted lyrics, or open processed tracks from the **Processed Songs** menu / search bar.

For active frontend development with hot reload, run Vite in a second terminal (proxies `/api` to port `8000`):

```powershell
npm --prefix web run dev
```

Then open **http://localhost:5173** (or pass `-- --host 127.0.0.1` to bind IPv4 `127.0.0.1:5173`).

### Option B: CLI Pipeline Only (No Web Server)

Process a track directly from the command line into `songs/<id>/`:

```powershell
.\.venv\Scripts\python.exe -m backend.cli `
  --audio "path\to\song.mp3" `
  --lyrics "path\to\lyrics.txt" `
  --title "My Song" `
  --song-id my_song
```

Useful CLI options:
- `--separation-model model_bs_roformer_ep_317_sdr_12.9755.ckpt` (use BS-RoFormer instead of default `htdemucs.yaml`)
- `--device auto|cpu|cuda` (or set `DEVICE` environment variable)
- `--language hin` (ISO 639-3 alignment language)
- `--no-romanize` (skip `uroman` step if lyrics are already in target tokenizer script)
- `--force` (ignore cached stems/pitch/alignment outputs and recompute all stages)

---

## Model Cache & Environment Variables

Models download automatically on first run and cache locally:
- `SARGAM_MODEL_DIR`: Override model cache folder (default: `~/.cache/sargam-visualizer/`)
  - Separation models: `<cache>/audio-separator/`
  - RMVPE ONNX (`rmvpe.onnx`): `<cache>/rmvpe.onnx` (or HuggingFace cache)
  - Alignment CTC model: `<cache>/alignment/MahmoudAshraf--mms-300m-1130-forced-aligner/` (loaded with `local_files_only=True` if present, otherwise via `from_pretrained`)
- `SARGAM_SONGS_DIR`: Directory where processed song folders are stored (default: `./songs`)
- `DEVICE`: Compute device (`auto`, `cpu`, `cuda`)
- `SEPARATION_MODEL`: Default separation checkpoint filename (`htdemucs.yaml`)

---

## Running Tests

```powershell
# Backend pipeline & API tests
.\.venv\Scripts\python.exe -m pytest tests/ -v

# Frontend TypeScript check, build, and Vitest unit tests
npm --prefix web test
npm --prefix web run build
```
