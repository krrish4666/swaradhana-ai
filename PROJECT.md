# PROJECT.md — Architecture & Codebase Autopsy

This document is a complete technical onboarding guide to **Swaradhana AI**. It maps every directory, service, pipeline stage, model, API endpoint, frontend module, desktop packaging layer, data schema, and test suite as implemented for local development and the offline Windows desktop release.

---

## 1. Core Design Philosophy

1. **Two Independent Musical Services Under One Roof:**
   - **Note Visualiser (`/note-visualiser.html`):** Focuses on vocal pitch extraction, stem separation, tonic (`Sa`) detection, and Hindustani/Western melodic visualization. No lyrics input or forced alignment.
   - **Chord Finder (`/chord-finder.html`):** Runs an independent full-mix chord recognition pipeline (`BTC-ISMIR19`), avoiding stem-separation overhead (~1–3 s on CPU), with its own FastAPI router (`/api/chords/*`), storage (`chords_jobs/`), and Guitar/Keyboard SVG diagram engine.
   - Both services are linked from a unified Light/Dark themed **HomePage** (`/`, `web/index.html`) and can run either in a browser or inside the standalone offline Windows desktop shell (`launcher.py` / `pywebview` Edge WebView2).
2. **Honest Underlying Data (`song.json`), Expressive Visual Shaping (`pitchShape.ts`):**
   - `backend/pipeline.py` **never snaps or alters sung pitch frequencies to a scale or raag**. `song.json` records true RMVPE F0 measurements (`curve.hz`) and raw segmented note medians (`notes[].hz`).
   - Visual readability enhancements—locking drift onto intended swara grid lines, murki punch dots, tapered vibrato ripples, rounded S-curves, and subtle organic motion on held notes—run deterministically in `web/src/pitchShape.ts` so visual heuristics can be iterated without re-running audio ML stages.
3. **Idempotent Per-Song Disk Caching:**
   - Note Visualiser stages check cached artifacts inside `songs/<id>/` (`original.wav`, `vocals.wav`, `instrumental.wav`, `bass.wav`, `pitch_raw.npy`, `pitch_clean.npy`, `notes_raw.json`) unless `force=True` (`--force`).
   - Chord Finder caches `original.wav` and `chords.json` inside `chords_jobs/<id>/` and keeps the BTC model resident in memory via a thread-safe singleton.
4. **Shared Processing Core Across CLI & API:**
   - `backend/cli.py` and `backend/api.py` both call `backend/pipeline.py:run_pipeline()`.

---

## 2. Repository Structure

```text
.
├── .github/
│   └── workflows/
│       └── deploy-pages.yml # GitHub Actions workflow deploying landingpage/ to GitHub Pages
├── backend/
│   ├── __init__.py
│   ├── __main__.py        # Allows `python -m backend`
│   ├── config.py          # PipelineConfig defaults, model IDs, env overrides
│   ├── device.py          # CPU/CUDA resolution and ONNX execution providers
│   ├── http_utils.py      # Shared atomic JSON writer & HTTP 206 byte-range audio streaming
│   ├── normalize.py       # Stage 1 (and Chord Finder decode): ffmpeg -> 44.1 kHz stereo WAV
│   ├── separate.py        # Stage 2: audio-separator stem split + instrumental sum
│   ├── pitch.py           # Stage 3: RMVPE ONNX vocal F0 extraction (10 ms hop)
│   ├── clean.py           # Stage 4: short-run pruning, median smoothing, octave-flip repair
│   ├── segment.py         # Stage 5: hysteresis note segmentation into discrete swaras
│   ├── suggest_sa.py      # Stage 6: full-spectrum key / tonic (Sa) finder
│   ├── notes.py           # Swara + Western note naming matching canvas formula
│   ├── pipeline.py        # Orchestrates Note Visualiser stages 1..6 and writes song.json
│   ├── cli.py             # Note Visualiser CLI entrypoint (`python -m backend.cli`)
│   ├── btc_model.py       # Self-contained 170-class BTC PyTorch model + safe_torch_load
│   ├── chords_service.py  # BTC CQT extraction, overlapping window blend & Viterbi HMM
│   ├── chords_api.py      # Standalone FastAPI APIRouter (`/api/chords/*`)
│   └── api.py             # Main FastAPI app (`/api/songs/*`, mounts chords_router + web/dist)
├── docs/
│   └── assets/              # 6 Light Mode showcase screenshots embedded in README.md
├── installer/
│   └── swaradhana.iss       # Inno Setup 6 script producing dist/installer/SwaradhanaAI-Setup.exe
├── landingpage/
│   ├── index.html           # Standalone GitHub Pages landing page (direct links to v1.0.0 release)
│   ├── sound.mp3            # Local Tanpura drone recording for landingpage audio preview
│   └── .nojekyll            # Disables Jekyll processing on GitHub Pages
├── tests/
│   ├── test_m1_pipeline.py  # Unit & synthetic tone RMVPE end-to-end tests (8 tests)
│   ├── test_m2_api.py       # Note Visualiser API upload/poll/patch/HTTP-206 tests (1 test)
│   └── test_chords.py       # BTC inference, Viterbi smoothing, and /api/chords/* tests (6 tests)
├── web/
│   ├── index.html           # Entry 1: Swaradhana AI HomePage (loads src/homeMain.tsx)
│   ├── note-visualiser.html # Entry 2: Note Visualiser (loads src/main.tsx)
│   ├── chord-finder.html    # Entry 3: Chord Finder (loads src/chordFinderMain.tsx)
│   ├── package.json         # React 19, TypeScript, Vite 6, Vitest
│   ├── vite.config.ts       # Multi-page build (main, noteVisualiser, chordFinder) + `/api` proxy
│   ├── tsconfig.json
│   └── src/
│       ├── home/            # HomePage.tsx, home.css (classical/western decorative landing page)
│       ├── homeMain.tsx     # HomePage root mount
│       ├── main.tsx         # Note Visualiser root mount
│       ├── types.ts         # TypeScript interfaces matching song.json & API payloads
│       ├── music.ts         # Swara math, line screens, active/adjacent note lookup
│       ├── pitchShape.ts    # Visual curve shaping, murki punch dots, extractShapedNotes, vibrato/waves
│       ├── canvasRenderer.ts# 2D Canvas frame renderer, axes, labels, A-B loop overlay, dots
│       ├── tone.ts          # Web Audio API reference tone synthesizer
│       ├── App.tsx          # Note Visualiser player state, RAF sync/looping, F/C jumps, controls
│       ├── styles.css       # Light & Dark warm theme CSS for Note Visualiser
│       ├── components/ui/   # Theme-aware button, progress bar, FileUploadCard, ConfirmDeleteModal
│       ├── lib/utils.ts     # Tailwind class merge helper (`cn`)
│       ├── music.test.ts    # Vitest tests for Swara naming, screen building & note stepping
│       ├── pitchShape.test.ts # Vitest tests for punch dots, extractShapedNotes, vibrato & murki
│       ├── chordFinderMain.tsx # Chord Finder root mount
│       └── chordFinder/
│           ├── ChordFinderPage.tsx   # Upload, history, <audio> RAF sync, Transpose & Beginner UI
│           ├── NowPlayingPanel.tsx   # Now / Next / After cards + 60 fps progress trace bar
│           ├── ChordTimeline.tsx     # Duration-scaled chord blocks with auto-center & click-seek
│           ├── ChordDiagramModal.tsx # Interactive Guitar/Keyboard modal on chord click
│           ├── chordFinder.css       # Scoped Chord Finder dark UI CSS
│           ├── chordUtils.ts         # Transpose, simplifyChord, optimal capo (0..7), binary search
│           ├── chordDiagrams.ts      # 216 chords (+90 aliases), CAGED barres, slash solver, SVGs
│           ├── chordUtils.test.ts    # Vitest tests for transpose, simplify, capo & binary search
│           └── chordDiagrams.test.ts # Vitest tests verifying 29 chord voicings, aliases & SVGs
├── .gitignore
├── icon.ico                 # Multi-resolution app & installer icon (16×16..256×256)
├── launcher.py              # Desktop shell entrypoint (pywebview Edge WebView2 + Uvicorn)
├── pyproject.toml           # Pytest pythonpath & testpaths config
├── requirements-cpu.txt     # Pinned CPU runtime dependencies
├── requirements-desktop.txt # Desktop shell dependency (`pywebview>=5.0`)
├── swaradhana.spec          # PyInstaller `--onedir` offline Windows bundle spec
├── README.md
└── PROJECT.md
```

---

## 3. Note Visualiser Pipeline & Models (`backend/`)

### Configuration & Device Handling
- **`backend/config.py`:** Defines `PipelineConfig` dataclass and constants:
  - `DEFAULT_SEPARATION_MODEL = "htdemucs.yaml"` (with `ROFORMER_SEPARATION_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"` ready for `--separation-model` / `SEPARATION_MODEL`).
  - `DEFAULT_RMVPE_REPO = "Scicom-intl/rmvpe-onnx"`, `DEFAULT_RMVPE_FILE = "rmvpe.onnx"`.
  - Duration guard: `max_duration_s = 600.0` (`normalize_audio`).
- **`backend/device.py`:**
  - `resolve_device(override)` checks explicit arg → `DEVICE` env var → PyTorch `torch.cuda.is_available()`, returning `"cpu"` or `"cuda"`.
  - `onnx_providers(device)` selects `["CUDAExecutionProvider", "CPUExecutionProvider"]` on CUDA or `["CPUExecutionProvider"]` on CPU.

### Stage 1 — `backend/normalize.py`
- `probe_duration_seconds()` runs `ffprobe` first to reject tracks longer than `max_duration_s` before decoding.
- `normalize_audio()` uses `ffmpeg` to decode any MP3/WAV/FLAC/M4A/OGG into stereo `16-bit PCM` WAV at `44100 Hz` (`songs/<id>/original.wav`).
- Both subprocess calls pass `_subprocess_kwargs()` (`creationflags=subprocess.CREATE_NO_WINDOW` on `win32`) so packaged `--noconsole` Windows runs never flash CMD windows.

### Stage 2 — `backend/separate.py`
- Uses `audio_separator.separator.Separator` caching checkpoints in `<model_cache_dir>/audio-separator/`.
- For Demucs (`"demucs" in model_name.lower()`): requests 4 stems (`Vocals`, `Drums`, `Bass`, `Other`). Saves `vocals.wav` and `bass.wav`, sums `bass + drums + other` with peak limiting (`0.99`) into `instrumental.wav`, and deletes temporary `drums.wav` / `other.wav`.
- For 2-stem models (e.g. BS-RoFormer): writes `vocals.wav` and `instrumental.wav` (`bass_wav=None`).

### Stage 3 — `backend/pitch.py`
- `RMVPEPitchExtractor` loads `Scicom-intl/rmvpe-onnx` (`rmvpe.onnx`) in ONNX Runtime (`intra_op_num_threads` capped at `min(4, cpu_count)` on CPU).
- `download_rmvpe_model()` checks `<model_cache_dir>/rmvpe.onnx`, then `hf_hub_download(..., local_files_only=True)`, and falls back to streaming HTTPS download via `requests`.
- Resamples `vocals.wav` to `16 kHz` mono (`soxr`), runs chunked inference (`30 s` windows with `2 s` overlap padding when longer than `60 s`), extracts `360` salience bins (`1997.3794 + 20 * bin` cents, weighted `±4` bin local average), thresholds salience `< 0.35` to `0.0` (unvoiced), and caches `pitch_raw.npy` at `10 ms` (`160` sample) hop.

### Stage 4 — `backend/clean.py`
- `clean_pitch_curve()` removes noisy voiced fragments `< 80 ms` (`_drop_short_voiced_runs`), applies per-voiced-run median smoothing with a `50 ms` odd window (`_median_filter_voiced`), and repairs isolated `150 ms` or shorter `~12 semitone` (`9.5..14.5 st`) octave flips (`_fix_octave_jumps`) before writing `pitch_clean.npy`.

### Stage 5 — `backend/segment.py`
- `segment_notes()` converts cleaned F0 runs into discrete sustained notes (`notes_raw.json`):
  - Uses a light moving-average envelope (`half_win=3`) for shift detection so vibrato stays merged.
  - Splits when pitch stays `> 0.8` semitones from the running median for `>= 70 ms`.
  - Trims transition edges (`> 0.85 st` from segment median) and drops fragments `< 100 ms`.
  - Re-merges adjacent fragments separated by `<= 40 ms` whose rounded MIDI notes agree and stay within `0.6 st`.
  - Assigns sequential note IDs (`n1`, `n2`, ...), `word_id: None`, and stores raw median `hz` per note (`start`, `end`, `hz`).

### Stage 6 — `backend/suggest_sa.py`
- Full-spectrum Key / Tonic Finder designed so verses/antaras heavy on `Pa` (`+7 st`) do not misrank `Pa` above true tonic `Sa`:
  - **`estimate_tuning_cents()`:** Circular mean deviation from `A4 = 440 Hz` across voiced frames.
  - **Chromagram analysis (`_compute_chromagram`):**
    - `_instrumental_chromagram`: `65–2000 Hz` FFT at `11025 Hz` (`n_fft=4096, hop=2048`), blending `60%` per-frame normalized median + `40%` mean.
    - `_bass_chromagram`: `40–300 Hz` FFT at `4000 Hz` (`n_fft=2048, hop=1024`).
  - **Vocal phrasing:** Combines sung pitch-class duration (`60%`) and long/cadential phrase-ending notes (`40%`).
  - **Hindustani Thaat Correlation (`_thaat_correlation_scores`):** Correlates combined pitch distribution against all 10 Hindustani thaat templates (Bilawal, Kalyan, Khamaj, Kafi, Asavari, Bhairavi, Bhairav, Purvi, Marwa, Todi).
  - **Fifth Asymmetry (`Sa–Pa`):** Rewards pitch class `X` supported by its fifth `X+7` while penalizing `X` if its subdominant `X+5` exceeds it.
  - **`pipeline.py` integration:** Automatically writes `song["sa_hz"] = sa_candidates[0]["hz"]` alongside ranked `sa_candidates` placed around the 35th percentile of the singer's vocal MIDI range.

---

## 4. Chord Finder Service (`backend/btc_model.py`, `backend/chords_service.py`, `backend/chords_api.py`)

- **Model & Compatibility (`backend/btc_model.py`):**
  - Self-contained PyTorch implementation of **BTC (`Bi-directional Transformer for Chord Recognition`)** with `170` large-vocabulary classes (`12` roots × `14` qualities + `X` + `N` via `idx2voca_chord()`), avoiding `mir_eval` and avoiding global `numpy` monkey-patches under `numpy==2.4.6`.
  - Uses `safe_torch_load()` (`torch.serialization.safe_globals`) to load `btc_model_large_voca.pt` safely under PyTorch `2.15+`.
- **Feature Extraction & Inference (`backend/chords_service.py`):**
  - Decodes uploaded audio to `44.1 kHz` WAV (`original.wav`) for browser playback (max `480 s`).
  - Computes `22.05 kHz` mono chunked log-CQT (`n_bins=144`, `bins_per_octave=24`, `hop_length=2048`, `~10 fps`), standardized with checkpoint `mean` / `std`.
  - Slides `108`-frame (`10.8 s`) windows with `50%` overlap (`stride=54`) and averages per-frame softmax probabilities (`blend_window_probabilities()`).
  - Simplifies BTC labels via `QUALITY_MAP` (dropping slash bass inversions), applies key-agnostic **Viterbi HMM smoothing** (`librosa.sequence.viterbi_discriminative`) using BTC's softmax observation probabilities, drops `"N"` and `< 0.3 s` events, merges adjacent identical chords, and writes `chords_jobs/<id>/chords.json`.

---

## 5. API & Backend Server (`backend/api.py`, `backend/chords_api.py`, `backend/http_utils.py`)

`create_app(songs_dir, pipeline_runner, web_dist_dir, chords_dir, chords_analyzer, dev_mode)` builds the FastAPI application:

- **HTTP Byte-Range & Deletion Resilience (`backend/http_utils.py`):** `_iter_file_range()` opens and closes the WAV handle per `256 KiB` chunk instead of holding open file descriptors while HTML5 `<audio>` is paused, and `safe_rmtree()` retries transient Windows `PermissionError` locks before returning HTTP `409`.
- **Dev Proxy vs. Static Serving:** When `SARGAM_DEV_MODE=1` (`dev_mode=True`), non-`/api/*` requests proxy to `VITE_DEV_SERVER` (`http://127.0.0.1:5173`) via `httpx.AsyncClient`. Otherwise, `create_app()` resolves `web_dist_dir` (defaulting to `web/dist`) and mounts `_NoCacheHTMLStaticFiles` (`StaticFiles` subclass setting `Cache-Control: no-store` on HTML / `/` responses so WebView2 never serves stale HTML across upgrades).

### Note Visualiser Endpoints (`backend/api.py`)
| Endpoint | Behavior |
| :--- | :--- |
| `GET /api/songs` | Lists song folders in `songs/`, returning `{ id, title, duration, status }`. |
| `POST /api/songs` | Accepts multipart `audio`, optional `title`, `separation_model`; queues background worker job and returns `202 { id }`. |
| `GET /api/songs/{id}/status` | Reads live memory `jobs_state` or disk `status.json` / `song.json`. |
| `GET /api/songs/{id}` | Returns parsed `song.json` (404 if not yet completed). |
| `PATCH /api/songs/{id}` | Updates `sa_hz`, `title`, or `notes` atomically on disk via `atomic_write_json()`. |
| `GET /api/songs/{id}/audio?track=...` | Serves `original.wav`, `vocals.wav`, or `instrumental.wav` with non-locking HTTP `206` / `416` byte-range seeking. |
| `DELETE /api/songs/{id}` | Rejects active jobs (`409`); otherwise deletes `songs/<id>/` (stems, pitch cache, `song.json`) via `safe_rmtree()`. |

### Chord Finder Endpoints (`backend/chords_api.py`)
| Endpoint | Behavior |
| :--- | :--- |
| `GET /api/chords` | Lists completed chord analyses in `chords_jobs/` (`id`, `title`, `duration`, `chord_count`, `processing_time_ms`). |
| `POST /api/chords/analyze` | Accepts multipart `audio` (`<= 30 MB`) and optional `title`; runs BTC inference under `asyncio.Semaphore(2)` and returns `chords.json`. |
| `GET /api/chords/{id}` | Returns saved `chords.json` (404 if not found). |
| `GET /api/chords/{id}/audio` | Streams `original.wav` with non-locking HTTP `206` byte-range seeking. |
| `DELETE /api/chords/{id}` | Permanently deletes `chords_jobs/<id>/` (`chords.json` and `original.wav`) via `safe_rmtree()`. |

### Static Web Routes (`StaticFiles(..., html=True)`)
- `/` → `HomePage` (`web/dist/index.html`)
- `/note-visualiser.html` → Note Visualiser (`web/dist/note-visualiser.html`)
- `/chord-finder.html` → Chord Finder (`web/dist/chord-finder.html`)

---

## 6. Frontend Architecture (`web/src/`)

### HomePage (`web/src/home/HomePage.tsx`)
- Features Light and Dark themes (`data-theme` persisted via `localStorage` key `swaradhana-theme`) with classical tanpura resonance rings, Western 5-line musical staff, pitch contour motif, Devanagari ↔ Western note chips, and dual launch cards querying `/api/songs` and `/api/chords` counts.

### Note Visualiser (`web/src/App.tsx`, `music.ts`, `pitchShape.ts`, `canvasRenderer.ts`)
- **Top Navigation Bar, Themes & Modals (`App.tsx`, `styles.css`, `file-upload-card.tsx`, `confirm-delete-modal.tsx`):** Brand link (`Swaradhana AI` → `/`), service tabs, persistent search input, Light/Dark (`data-theme`) toggle synced via `localStorage`, **Processed Songs** popover with permanent dustbin deletion (`DELETE /api/songs/{id}` + `ConfirmDeleteModal`), and **FileUploadCard** upload modal showing an animated circular progress ring, `%` bar, and 6-step backend stage timeline (`POST /api/songs`, polling `/status` every `500 ms`). Its dropzone uses a stretched native `<input type="file">` overlay (`opacity: 0; position: absolute; inset: 0;`) rather than a `hidden` input + `.click()` so clicking "Browse files" works natively in Edge WebView2 (`pywebview`) as well as standard browsers.
- **Zoomable Scrollable Timeline:** Virtual horizontal timeline (`25`–`320 px/s`, default `90 px/s`) paired with sticky DOM **Devanagari Left Y-Axis** and **Western Right Y-Axis** (`ROW_HEIGHT = 32 px`) with active/pitched row highlights.
- **Visual Pitch Shaping (`pitchShape.ts`) & 1-to-1 Note Sync (`App.tsx`, `canvasRenderer.ts`):** Theme-aware pitch canvas; light 3-frame filter, pitch hysteresis (`> 0.72 st` over `40 ms` or `> 1.15 st` over `20 ms`), murki punch dots (`dur <= 160 ms`), periodic vibrato detection (`3.2–9.5 Hz`, `rms >= 0.13 st`), quintic smootherstep S-curves, and non-overlapping floating swara labels. `extractShapedNotes()` maps each `ShapedAnchor`/`ShapedDot` 1-to-1 (unique `a1`, `a2`, ... IDs) into `displayNotes` so rapid murkis appear in the Swara strip, trigger Y-axis/grid glows, and loop individually via nearest-hitbox distance selection.
- **Custom A–B Region Loop (`canvasRenderer.ts`, `App.tsx`):** `Shift + Drag` or the `A–B Loop` toggle selects any `TimeRange` (`>= 0.15 s`) with `7 px` draggable edge handles, live timestamp badge, `.loop-region-pill` clear control, walnut/copper `.is-region-looped` strip chips, and seamless RAF wrap/seek enforcement.
- **Static Playback, Speeds & Shortcuts:** Defaults to static view (`autoFollow = false`) with `0.25x–1.5x` playback rates and decoupled one-shot catch-up shortcuts: `F` (jump graph canvas to playhead) and `C` (instant-snap bottom Swara strip to active chip), alongside `Space`, `←`/`→`, `R`, `Ctrl/Cmd + +/-`, and `Esc`. `window.__SARGAM_SYNC__` exposes frame telemetry.

### Chord Finder (`web/src/chordFinder/`)
- **`chordUtils.ts`:** `transposeChord()` (`-11..+11`), `simplifyChord()`, `findOptimalCapo()` (`0..7` maximizing open chords), `computeDifficulty()`, and $O(\log n)$ `findActiveChordIndex()`.
- **`chordDiagrams.ts`:** Algorithmic `216`-chord + `90`-alias dictionary (`12` roots × `18` qualities), `20` open voicings, CAGED movable E/A barre shapes, `18` hand-crafted + algorithmic slash-chord voicings, and inline SVG renderers (`renderGuitarSVG`, `renderKeyboardSVG`).
- **`ChordFinderPage.tsx`:** Centered empty-state upload card (`.cf-empty-upload-wrap`), native stretched `<input type="file">` overlay (`.cf-dropzone-input`) for reliable Edge WebView2 file picking alongside drag-and-drop, automatic title/file form reset on successful analysis (`POST /api/chords/analyze`), navbar search + Day/Night theme toggle, history sidebar (`GET /api/chords`) with dustbin permanent delete (`DELETE /api/chords/{id}` + `ConfirmDeleteModal`), `<audio>` `requestAnimationFrame` sync loop updating `activeIdx` React state only on chord transitions (plus a 60 fps `scaleX` progress trace DOM ref), `NowPlayingPanel`, `ChordTimeline`, and `ChordDiagramModal`.
- **TypeScript Config (`web/tsconfig.json`):** Uses `paths` (`"@/*": ["./src/*"]`) without the deprecated `baseUrl` setting.

---

## 7. Desktop Packaging, Installer & Landing Page

- **Desktop Launcher (`launcher.py`):**
  - Calls `multiprocessing.freeze_support()` on startup and configures runtime paths before importing `backend.api`.
  - When frozen (`sys.frozen`), redirects `None` `stdout`/`stderr` to `%LOCALAPPDATA%\SwaradhanaAI\app.log` (single-line logging without duplicating `StreamHandler`), prepends `_MEIPASS/bin` (`ffmpeg.exe`, `ffprobe.exe`) to `PATH`, sets writable `SARGAM_SONGS_DIR` / `SARGAM_CHORDS_DIR` under `%LOCALAPPDATA%\SwaradhanaAI\`, defaults `SARGAM_MODEL_DIR` to `_MEIPASS/models`, and points `web_dist_dir` to `_MEIPASS/web/dist`.
  - `find_free_port(8000)` probes `127.0.0.1:8000` (with `SO_EXCLUSIVEADDRUSE` on Windows) and falls back to an OS-assigned port if `8000` is occupied.
  - Starts `uvicorn.Server` (`log_config=None`) on a daemon thread, polls `/api/songs` until HTTP `200`, sets `SetCurrentProcessExplicitAppUserModelID("SwaradhanaAI.Desktop.1.0.0")`, applies multi-res `icon.ico` (`WM_SETICON` `ICON_SMALL` + `ICON_BIG`), opens the `pywebview` Edge WebView2 window (`private_mode=False` with persistent `storage_path`), and shuts down `uvicorn.Server` cleanly on close.
- **PyInstaller Bundle (`swaradhana.spec`):**
  - Windowed `--onedir` build (`console=False`, `exclude_binaries=True`, `icon=icon.ico` embedding all 7 resolutions `16×16..256×256`).
  - Bundles `web/dist`, `ffmpeg.exe` + `ffprobe.exe`, and offline models (`rmvpe.onnx`, `audio-separator/{htdemucs.yaml,955717e8-8726e21a.th,download_checks.json}`, `chords/{btc_model_large_voca.pt,run_config.yaml}`) while excluding unused `alignment/` weights, `pytest`, `playwright`, `transformers`, `torchvision`, and extra GUI toolkits.
- **Inno Setup Installer (`installer/swaradhana.iss`):**
  - Compiles `dist/SwaradhanaAI/*` into `dist/installer/SwaradhanaAI-Setup.exe` (`x64compatible`, `lzma2/fast`, `SetupIconFile=..\icon.ico`, matching `AppUserModelID` on shortcuts, and preserving `%LOCALAPPDATA%\SwaradhanaAI\` on uninstall).
- **Landing Page & GitHub Pages (`landingpage/`, `.github/workflows/deploy-pages.yml`):**
  - Static landing page (`landingpage/index.html`, `sound.mp3`, `.nojekyll`) with download CTAs pointing directly to the `v1.0.0` release asset, deployed automatically from `main` via GitHub Actions (`actions/upload-pages-artifact` + `actions/deploy-pages`).

---

## 8. Data Contracts

### Note Visualiser (`songs/<id>/song.json`)
```json
{
  "version": 1,
  "id": "chahat",
  "title": "chahat",
  "duration": 28.656,
  "sa_hz": 309.91,
  "sa_candidates": [
    { "hz": 309.91, "score": 0.3754 }
  ],
  "curve": {
    "hop_s": 0.01,
    "hz": [0, 0, 304.12, "..."]
  },
  "words": [],
  "notes": [
    { "id": "n1", "word_id": null, "start": 0.36, "end": 0.64, "hz": 304.1 }
  ]
}
```

### Chord Finder (`chords_jobs/<id>/chords.json`)
```json
{
  "version": 1,
  "id": "9fcf0f4c",
  "title": "Verse",
  "duration": 47.492,
  "chords": [
    { "time": 0.0, "duration": 0.37, "chord": "D#" },
    { "time": 0.37, "duration": 2.04, "chord": "G#m" }
  ],
  "processing_time_ms": 3259
}
```

---

## 9. Automated Tests

- `tests/test_m1_pipeline.py` (8 tests): verifies swara naming (`392 Hz` → `G4`), device overrides, max duration guard, pitch cleaning & octave repair, note segmentation boundaries, tuning-adjusted Sa suggestion, key finder accuracy against fifth-heavy bass/antara vocals, and synthetic 3-tone end-to-end RMVPE accuracy (`<= 50 ms`).
- `tests/test_m2_api.py` (1 test): verifies Note Visualiser FastAPI upload → background job polling → `song.json` fetch → `PATCH` persistence → HTTP `206`/`416` range streaming.
- `tests/test_chords.py` (6 tests): verifies non-overlapping/overlapping BTC inference window starts, probability blending, chord label simplification & merging, Viterbi HMM blip smoothing, 170-class `BTC_model` forward shape, and `/api/chords/*` upload/list/get/HTTP-206 range streaming.
- `web/src/music.test.ts` (5 tests): verifies `resolveDefaultSaHz`, swara naming (`Dha`/`ni`), line screen building, and `←`/`→` note stepping.
- `web/src/pitchShape.test.ts` (6 tests): verifies wobble containment, periodic vibrato classification, rapid alternating murki dot extraction, monotonic glide suppression, rounded transitions, and 1-to-1 `extractShapedNotes` / unique `ShapedDot.id` mapping.
- `web/src/chordFinder/chordUtils.test.ts` (4 tests): verifies chord transposition, Beginner Mode simplification, optimal capo solver + difficulty, and binary search lookup.
- `web/src/chordFinder/chordDiagrams.test.ts` (2 tests): verifies note accuracy across 29 guitar chord voicings plus `maj7` normalization, slash chords, and Guitar/Keyboard SVG rendering.
