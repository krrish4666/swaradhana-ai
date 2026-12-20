# Swaradhana AI

A local-first musical analysis suite combining **Indian Classical Sargam visualization** and **Western AI chord recognition** under a single unified studio with Light and Dark themes.

From the **Swaradhana AI HomePage** (`/`), you can launch two completely independent services:
1. **Note Visualiser** (`/note-visualiser.html`) — Separates vocals from accompaniment, extracts a `10 ms` RMVPE vocal pitch curve, automatically detects the tonic (`Sa`), and renders an interactive Devanagari/Latin Sargam & Western pitch timeline.
2. **Chord Finder** (`/chord-finder.html`) — Detects 170-class chord progressions from full-mix audio in seconds using a Bi-directional Transformer (`BTC`) + Viterbi HMM, paired with a synced chord timeline, Beginner Capo solver, transpose, and Guitar & Keyboard SVG diagrams.

---

## Key Features

### 1. Note Visualiser (`/note-visualiser.html`)
- **Vocal & Stem Separation:** Separates `vocals.wav`, `instrumental.wav` (`drums + bass + other`), and `bass.wav` using `htdemucs.yaml` via `audio-separator` (configurable for BS-RoFormer).
- **Vocal F0 Extraction & Cleanup:** Uses `RMVPE ONNX` (`10 ms` hop) followed by short-blip removal, median smoothing, and automatic octave-flip correction.
- **Full-Spectrum Key / Tonic (`Sa`) Finder:** Combines `65–2000 Hz` sustained instrumental chroma, `40–300 Hz` bass chroma, vocal pitch duration & cadence, 10 Hindustani thaat profile correlations, and `Sa–Pa` fifth asymmetry to automatically set `sa_hz`.
- **Interactive Timeline Canvas & Responsive Web Player:**
  - **Scrollable & Zoomable Pitch Timeline:** Sticky Devanagari left Y-axis (`सा रे ग म...`) and Western right Y-axis with touched/active note highlights; mouse-wheel zoom (`Ctrl/Cmd + +/-`), cursor-anchored zooming, drag/Shift-wheel panning, static playback with one-shot jump graph to playhead (`F`), reset view (`R`), fullscreen toggle, `Show full line`, `Pitch curve`, and `A–B Loop` toggles.
  - **Shaped Notation Curve & 1-to-1 Fast *Murki* Alignment:** Bold punch dots at intended note landings and rapid *murki* turns, rounded S-curve transitions, compact vibrato ripples, gentle organic waves on sustained notes, and non-overlapping swara labels. Canvas dots, Y-axis glows, bottom strip chips, and single-dot click loops stay aligned 1-to-1 even on rapid passages.
  - **Custom Region Loop (`A–B Loop`) & Swara Progression Strip:** Hold `Shift + Drag` (or toggle `A–B Loop`) anywhere on the canvas to select and loop any time range with draggable left/right edge handles and an inline clear pill. The compact Swara strip shows **Devanagari**, **Latin sargam**, and **Western note names** together (`सा / Sa / D#4`), stays stationary during playback so rapid notes remain easy to read, and snaps instantly to the active note with `C`. Click a chip to seek, or `Shift+Click` / click canvas dots to loop single notes.
  - **Player Controls, Upload & Library Management:** Persistent navbar search (`Search songs...`), Day/Night theme toggle (`data-theme`), **Processed Songs** popover menu with dustbin permanent-delete (`DELETE /api/songs/{id}` + confirmation dialog removing all stems and analysis files), **Upload** card with circular progress ring, live `%` bar, and 6-step stage timeline (`Normalize Audio → Separate Stems → Extract Pitch → Clean Curve → Segment Notes → Detect Sa Key`), stem switcher (`Orig`, `Vocals`, `Inst`), speed selector (`0.25x–1.5x`), `Sa` key selector (`(Auto)` detection), live pitch readout, and responsive small-screen controls menu.
  - **Keyboard Shortcuts:** `Space` (Play/Pause), `←` / `→` (Previous/Next phrase note), `F` (Jump graph to playhead), `C` (Jump Swara strip to active note), `R` (Reset zoom), `Ctrl/Cmd + + / -` (Zoom), `Esc` (Clear single-note / A–B loop or close menus).

### 2. Chord Finder (`/chord-finder.html`)
- **Fast AI Chord Detection (`BTC`):** Extracts `22.05 kHz` mono log-CQT features and runs overlapping `108`-frame windows through the 170-class **Bi-directional Transformer for Chord Recognition (`BTC-ISMIR19`)**, smoothed with softmax-driven Viterbi HMM decoding (`librosa.sequence.viterbi_discriminative`). Runs in ~1–3 seconds on CPU with no stem separation required.
- **Synced Chord Timeline & Now Playing Panel:** HTML5 `<audio>` synced via `requestAnimationFrame` + $O(\log n)$ binary search, displaying **Now / Next / After** cards with a live progress trace bar and clickable duration-scaled chord blocks.
- **Guitar & Keyboard Diagrams (`216` Chords + `90` Flat Aliases):** Generates open voicings, CAGED movable E/A barre shapes, slash-chord voicings, and single-octave piano SVGs. Click any chord badge or card to inspect fingerings.
- **Transpose, Beginner Mode & Library Management:** Semitone transpose (`-11..+11`), automatic chord simplification (`maj7`/`sus4`/`m7b5` → open shapes), optimal capo solver (`Capo 0–7`), song difficulty badge (`easy` / `moderate` / `advanced`), navbar search filtering, Day/Night theme toggle, and dustbin permanent-delete (`DELETE /api/chords/{id}` + confirmation dialog).

---

## Architecture

```mermaid
flowchart TB
    Home["HomePage (/)"] --> NVPage["Note Visualiser (/note-visualiser.html)"]
    Home --> CFPage["Chord Finder (/chord-finder.html)"]

    NVPage --> NVAPI["/api/songs/* (backend/api.py)"]
    NVAPI --> NVPipe["6-Stage Pipeline (backend/pipeline.py)"]
    NVPipe --> NVCache["songs/<id>/song.json + WAV Stems"]

    CFPage --> CFAPI["/api/chords/* (backend/chords_api.py)"]
    CFAPI --> CFService["BTC Inference + Viterbi HMM (backend/chords_service.py)"]
    CFService --> CFCache["chords_jobs/<id>/chords.json + original.wav"]
```

1. **Note Visualiser Pipeline (`backend/pipeline.py`, `backend/cli.py`):** Runs the 6 vocal/pitch stages (`normalize → separate → pitch → clean → segment → suggest_sa`) on a background worker thread and caches artifacts in `songs/<id>/`.
2. **Chord Finder Service (`backend/chords_api.py`, `backend/chords_service.py`, `backend/btc_model.py`):** Runs independently under `/api/chords/*` with its own concurrency semaphore and `chords_jobs/<id>/` storage, reusing `ffmpeg` normalization and HTTP `206` byte-range audio streaming (`backend/http_utils.py`).
3. **Multi-Page Frontend (`web/`):** Vite 6 builds three isolated HTML entry points (`index.html` → HomePage, `note-visualiser.html` → Note Visualiser, `chord-finder.html` → Chord Finder) served statically by FastAPI from `web/dist`.

---

## Tech Stack

| Layer | Technologies & Models |
| :--- | :--- |
| **Backend / API** | Python 3.11+, FastAPI, Uvicorn, Pydantic |
| **Audio Separation** | `audio-separator` (`htdemucs.yaml` default, `BS-RoFormer` supported) |
| **Vocal Pitch Extraction** | `onnxruntime`, `Scicom-intl/rmvpe-onnx` (`rmvpe.onnx`), `soxr`, `soundfile`, `numpy` |
| **Chord Recognition** | `torch`, `librosa` (log-CQT + Viterbi HMM), `pyyaml`, `BTC-ISMIR19` (`btc_model_large_voca.pt`, 170 classes) |
| **Media Decoding** | `ffmpeg` & `ffprobe` (system binaries) |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite 6 (MPA), HTML5 Canvas, Inline SVGs |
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

### Option B: Note Visualiser CLI Pipeline Only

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

Models download automatically on first run and cache locally:
- `SARGAM_MODEL_DIR`: Override model cache folder (default: `~/.cache/sargam-visualizer/`)
  - Separation models: `<cache>/audio-separator/`
  - RMVPE ONNX (`rmvpe.onnx`): `<cache>/rmvpe.onnx` (or HuggingFace cache)
  - BTC Chord model: `<cache>/chords/btc_model_large_voca.pt` & `run_config.yaml`
- `SARGAM_SONGS_DIR`: Directory for Note Visualiser song folders (default: `./songs`)
- `SARGAM_CHORDS_DIR`: Directory for Chord Finder job folders (default: `./chords_jobs`)
- `DEVICE`: Compute device (`auto`, `cpu`, `cuda`)
- `SEPARATION_MODEL`: Default separation checkpoint filename (`htdemucs.yaml`)

---

## Running Tests

```powershell
# Backend pipeline, chord service & API tests
.\.venv\Scripts\python.exe -m pytest tests/ -v

# Frontend TypeScript check, Vitest unit tests, and MPA build
npm --prefix web test
npm --prefix web run build
```
