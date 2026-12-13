# PROJECT.md — Architecture & Codebase Autopsy

This document is a complete technical onboarding guide to **Swaradhana AI / Sargam Visualizer**. It maps every directory, pipeline stage, model, API endpoint, frontend module, data schema, and test suite as implemented for local development.

---

## 1. Core Design Philosophy

1. **Honest Underlying Data (`song.json`), Expressive Visual Shaping (`pitchShape.ts`):**
   - The backend pipeline (`backend/`) **never snaps or alters sung pitch frequencies to a scale or raag**. `song.json` records true RMVPE F0 measurements (`curve.hz`) and raw segmented note medians (`notes[].hz`).
   - All notation readability enhancements—flattening meaningless pitch drift onto intended swara grid lines, detecting rapid murki turnaround punch dots, shaping compact periodic vibratos, smoothing transitions into rounded S-curves, and giving held notes subtle organic movement—are performed deterministically at render time in the frontend (`web/src/pitchShape.ts`). This means musical pitch accuracy stays intact and visual heuristics can be iterated without re-running audio ML stages.
2. **Idempotent Per-Song Disk Caching:**
   - Every stage checks for its cached artifact inside `songs/<id>/` (`original.wav`, `vocals.wav`, `instrumental.wav`, `bass.wav`, `pitch_raw.npy`, `pitch_clean.npy`, `notes_raw.json`, `words_raw.json`) unless `force=True` (`--force`).
   - Iterating on post-ML stages (`clean`, `segment`, `attach`, `suggest_sa`) takes `< 1 second` on CPU because separation (`htdemucs`), RMVPE, and forced alignment are cached.
3. **Single Processing Core Shared Across CLI & API:**
   - `backend/cli.py` and `backend/api.py` both call `backend/pipeline.py:run_pipeline()`.

---

## 2. Repository Structure

```text
.
├── backend/
│   ├── __init__.py
│   ├── __main__.py        # Allows `python -m backend`
│   ├── config.py          # PipelineConfig defaults, model IDs, env overrides
│   ├── device.py          # CPU/CUDA resolution and ONNX execution providers
│   ├── normalize.py       # Stage 1: ffmpeg decode to 44.1 kHz stereo PCM WAV
│   ├── separate.py        # Stage 2: audio-separator stem split + instrumental sum
│   ├── pitch.py           # Stage 3: RMVPE ONNX vocal F0 extraction (10 ms hop)
│   ├── clean.py           # Stage 4: short-run pruning, median smoothing, octave-flip repair
│   ├── segment.py         # Stage 5: hysteresis note segmentation into discrete swaras
│   ├── align.py           # Stage 6: CTC forced alignment of pasted lyrics -> word timestamps
│   ├── attach.py          # Stage 7: midpoint matching attaching notes[] -> words[]
│   ├── suggest_sa.py      # Stage 8: full-spectrum key / tonic (Sa) finder
│   ├── notes.py           # Swara + Western note naming matching canvas formula
│   ├── pipeline.py        # Orchestrates stages 1..8 and writes song.json + timings.json
│   ├── cli.py             # CLI entrypoint (`python -m backend.cli`)
│   └── api.py             # FastAPI app, worker thread queue, byte-range audio streaming
├── tests/
│   ├── test_m1_pipeline.py  # Unit & synthetic tone RMVPE end-to-end tests
│   └── test_m2_api.py       # API upload/poll/patch/HTTP-206 range streaming tests
├── web/
│   ├── index.html           # Entry HTML loading Noto Sans Devanagari
│   ├── package.json         # React 19, TypeScript, Vite 6, Vitest
│   ├── vite.config.ts       # Dev server (:5173) with `/api` proxy -> 127.0.0.1:8000
│   ├── tsconfig.json
│   └── src/
│       ├── main.tsx         # React root mount
│       ├── types.ts         # TypeScript interfaces matching song.json & API payloads
│       ├── music.ts         # Swara math, line pagination, active/adjacent note lookup
│       ├── pitchShape.ts    # Visual curve shaping, murki punch dots, vibrato/wave analysis
│       ├── canvasRenderer.ts# 2D Canvas frame renderer, axes, labels, progression strip
│       ├── tone.ts          # Web Audio API reference tone synthesizer (retained helper)
│       ├── App.tsx          # Main player state, RAF sync loop, drawer, bottom control bar
│       ├── styles.css       # Dark landscape UI layout CSS
│       ├── music.test.ts    # Vitest tests for Swara naming, pagination & note navigation
│       └── pitchShape.test.ts # Vitest tests for punch dots, vibrato, murki & curve rounding
├── .gitignore
├── pyproject.toml           # Pytest pythonpath & testpaths config
├── requirements-cpu.txt     # Pinned CPU runtime dependencies
├── README.md
└── PROJECT.md
```

---

## 3. Pipeline Stages & Models (`backend/`)

### Configuration & Device Handling
- **`backend/config.py`:** Defines `PipelineConfig` dataclass and constants:
  - `DEFAULT_SEPARATION_MODEL = "htdemucs.yaml"` (with `ROFORMER_SEPARATION_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"` ready for `--separation-model` / `SEPARATION_MODEL`).
  - `DEFAULT_RMVPE_REPO = "Scicom-intl/rmvpe-onnx"`, `DEFAULT_RMVPE_FILE = "rmvpe.onnx"`.
  - `DEFAULT_ALIGNMENT_MODEL = "MahmoudAshraf/mms-300m-1130-forced-aligner"`.
  - Duration guard: `max_duration_s = 600.0` (`normalize_audio`).
- **`backend/device.py`:**
  - `resolve_device(override)` checks explicit arg -> `DEVICE` env var -> PyTorch `torch.cuda.is_available()`, returning `"cpu"` or `"cuda"`.
  - `onnx_providers(device)` selects `["CUDAExecutionProvider", "CPUExecutionProvider"]` on CUDA or `["CPUExecutionProvider"]` on CPU.

### Stage 1 — `backend/normalize.py`
- `probe_duration_seconds()` runs `ffprobe` first to reject tracks longer than `max_duration_s` before decoding.
- `normalize_audio()` uses `ffmpeg` to decode any MP3/WAV/FLAC/M4A/OGG into stereo `16-bit PCM` WAV at `44100 Hz` (`songs/<id>/original.wav`).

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
  - Stores raw median `hz` per note (`start`, `end`, `hz`).

### Stage 6 — `backend/align.py`
- `parse_lyrics_words()` preserves line breaks (`line: 0, 1, ...`), normalizes tokens with `ctc_forced_aligner.text_utils.text_normalize`, and romanizes non-ASCII lyrics (e.g. Devanagari) via `uroman` (`get_uroman_tokens`).
- `_load_alignment_model_safe()` disables `HF_HUB_DISABLE_XET` to prevent download stalls and loads `AutoModelForCTC` + `AutoTokenizer` offline (`local_files_only=True`) from `<cache>/alignment/<model>` when present, otherwise via `from_pretrained`.
- `align_lyrics()` resamples `vocals.wav` to `16 kHz`, runs CTC emission + forced Viterbi alignment (`window_length=30`, `context_length=2`), validates aligned word count against `records`, and saves `words_raw.json`.

### Stage 7 — `backend/attach.py`
- `attach_notes_to_words()` uses binary search over sorted `word.start` timestamps to assign each note's `word_id` to the lyric word spanning its midpoint (`0.5 * (start + end)`), assigning IDs `n1`, `n2`, ... sequentially.

### Stage 8 — `backend/suggest_sa.py`
- Full-spectrum Key / Tonic Finder designed so verses/antaras heavy on `Pa` (`+7 st`) do not misrank `Pa` above true tonic `Sa`:
  - **`estimate_tuning_cents()`:** Circular mean deviation from `A4 = 440 Hz` across voiced frames.
  - **Chromagram analysis (`_compute_chromagram`):**
    - `_instrumental_chromagram`: `65–2000 Hz` FFT at `11025 Hz` (`n_fft=4096, hop=2048`), blending `60%` per-frame normalized median (capturing persistent tonic drones/tanpura/chords while rejecting percussive spikes) + `40%` mean.
    - `_bass_chromagram`: `40–300 Hz` FFT at `4000 Hz` (`n_fft=2048, hop=1024`).
  - **Vocal phrasing:** Combines sung pitch-class duration (`60%`) and long/cadential phrase-ending notes (`40%`).
  - **Hindustani Thaat Correlation (`_thaat_correlation_scores`):** Correlates combined pitch distribution against all 10 Hindustani thaat templates (Bilawal, Kalyan, Khamaj, Kafi, Asavari, Bhairavi, Bhairav, Purvi, Marwa, Todi).
  - **Fifth Asymmetry (`Sa–Pa`):** Rewards pitch class `X` supported by its fifth `X+7` while penalizing `X` if its subdominant `X+5` exceeds it.
  - **`pipeline.py` integration:** Automatically writes `song["sa_hz"] = sa_candidates[0]["hz"]` alongside ranked `sa_candidates` placed around the 35th percentile of the singer's vocal MIDI range.

---

## 4. API & Backend Server (`backend/api.py`)

`create_app(songs_dir, pipeline_runner, web_dist_dir)` builds a FastAPI application backed by a single daemon worker thread consuming `job_queue`:

| Endpoint | Behavior |
| :--- | :--- |
| `GET /api/songs` | Lists song folders in `songs/`, returning `{ id, title, duration, status }`. |
| `POST /api/songs` | Accepts multipart `audio`, `lyrics`, optional `title`, `separation_model`, `language`; queues processing job and returns `202 { id }`. |
| `GET /api/songs/{id}/status` | Reads live memory `jobs_state` or disk `status.json` / `song.json`. |
| `GET /api/songs/{id}` | Returns parsed `song.json` (404 if not yet completed). |
| `PATCH /api/songs/{id}` | Updates `sa_hz`, `title`, `words`, or `notes` atomically on disk via temporary file rename. |
| `GET /api/songs/{id}/audio?track=...` | Serves `original.wav`, `vocals.wav`, or `instrumental.wav` with full HTTP `206 Partial Content` / `416` byte-range support for HTML5 `<audio>` seeking. |
| `GET /` (StaticFiles) | Serves `web/dist/` SPA when built. |

---

## 5. Frontend Architecture & Visualization Features (`web/src/`)

### Data Flow, Timeline Navigation & Sync (`App.tsx`)
- **Top Navigation Bar:** Includes song search (`Search songs...`), a **Processed Songs** popover menu (`songs-popover-menu` listing durations/status), and an **Upload Music** modal (`POST /api/songs`, polling `/status` every `1.5 s` with live percentage badge).
- **Zoomable Scrollable Timeline:** Virtual horizontal timeline (`pixelsPerSecond` scaled between `25` and `320`, defaulting to `90 px/s`) inside `.graph-canvas-wrapper`, paired with synchronized sticky DOM **Devanagari Left Y-Axis** and **Western Right Y-Axis** (`ROW_HEIGHT = 32 px`).
  - Supports `Ctrl/Cmd + Wheel` cursor-anchored zooming, drag or `Shift + Wheel` panning, `+`/`-`/`⟲` toolbar controls, and auto-follow playhead scrolling (`F`).
- **Word-Aligned Progression Strip:** Groups segmented notes beneath each lyric word (`WordNoteGroup`) as clickable three-part swara chips (`Devanagari`, `Latin sargam`, `Western note` via `formatNoteSargam`); click to seek or `Shift + Click` to loop.
- **Sync & Keyboard Shortcuts:** HTML5 `<audio>` paired with a `requestAnimationFrame` loop updates `canvasRenderer.ts` and writes telemetry to `window.__SARGAM_SYNC__`. Supports `Space` (Play/Pause), `←`/`→` (Prev/Next phrase note), `F` (Auto-follow), `R` (Reset zoom), `Ctrl/Cmd + +/-` (Zoom), and `Esc` (Clear loop / close popovers).
- **Responsive Bottom Player Bar:** Displays active track/line/key summary on the left, central transport (`Unloop`, `Prev`, `Play/Pause`, `Next`, `Loop Current Phrase`) + seek scrubber, and inline stem/speed/Sa key/live-pitch controls on the right (collapsing cleanly into a hamburger popover menu on narrow screens); `Sa` key edits persist to `/api/songs/{id}` via `PATCH`.

### Music Math & Screen Pagination (`music.ts`)
- Maps intervals around `Sa` using 12 Hindustani swaras (`SARGAM`, `DEVANAGARI_BASE`, `KOMAL_INDICES`) and equal-tempered Western names (`WEST`).
- `computePitchRange()`: computes min/max semitones with ±1 semitone margin while filtering out isolated octave outliers (`> 10 st` outside the 10%–90% core note range).
- `computeWordHighlightSpans()`: keeps a word highlighted smoothly across inter-word gaps whenever vocal F0 remains voiced between `word.end` and `nextWord.start`.
- `buildLineScreens()`: groups words by lyric line into non-overlapping timeline screens `[start, end]`.

### Visual Pitch Shaping (`pitchShape.ts`)
Translates raw `curve.hz` frames (compensated for `saHz` microtonal tuning offset) into crisp, readable musical notation:
1. **Anchor Extraction (`extractLineAnchors`):**
   - Uses a light 3-frame filter `[0.22, 0.56, 0.22]` to preserve rapid `20–50 ms` ornaments while ignoring 1-frame spikes.
   - Applies pitch hysteresis (`> 0.72 st` over `4 frames / 40 ms` or `> 1.15 st` over `2 frames / 20 ms`) so erratic micro-wobble locks onto a single `sur` row (`targetMidi`), while dropping short monotonic portamento staircase artifacts (`<= 75 ms`).
   - Tags rapid reversal turns (`dur <= 160 ms`) as `isMurki: true`.
2. **Vibrato vs. Organic Wave (`analyzeVibrato` & `sampleGentleResidualSt`):**
   - Detects true periodic singing vibrato (`>= 3.2 Hz`, `<= 9.5 Hz`, `rms >= 0.13 st`) and renders a clean tapered sinusoidal ripple (`<= 0.22 st` visual amplitude) centered on the row.
   - Sustained steady notes blend damped real vocal residual (`0.28x`) with soft organic motion capped at `±0.12 st` and faded smoothly to zero at joints, avoiding sterile ruler-flat lines.
3. **Rounded Transitions (`buildShapedCurve` & `pushSmoothSCurve`):**
   - Reserves entry/exit shoulder padding and joins connected anchors with quintic smootherstep curves (`u^3(u(6u-15)+10)`), turning abrupt `90°` steps and blocky murki turns into smooth rounded arcs and bell/U curves passing tangentially through every punch dot.
   - Across silent phrase gaps (`> 120 ms`), extends the previous note pitch flat before curving into the next note so the pitch line never breaks mid-line.

### Canvas Renderer (`canvasRenderer.ts`)
- Renders the zoomed plot area inside the scrollable canvas (`scrollLeft`, `scrollTop`, `pixelsPerSecond`) scaled cleanly by `devicePixelRatio` with `ROW_HEIGHT = 32 px`.
- Draws semitone grid lines (highlighting active row in coral and `Sa` in gold), shaped pitch curves, **bold punch dots** on horizontal swara lines (clickable to loop phrases), glowing playhead cursor, and non-overlapping floating swara labels (`rectIntersectsCurve` + dot exclusion boxes) positioned strictly above or below curves.

---

## 6. `song.json` Data Contract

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
  "words": [
    { "id": "w1", "line": 0, "text": "Chaahat", "roman": "Chaahat", "start": 0.28, "end": 1.15, "singer": null }
  ],
  "notes": [
    { "id": "n1", "word_id": "w1", "start": 0.36, "end": 0.64, "hz": 304.1 }
  ]
}
```

---

## 7. Automated Tests

- `tests/test_m1_pipeline.py` (9 tests): verifies swara naming (`392 Hz` -> `G4`), device overrides, max duration guard, pitch cleaning & octave repair, note segmentation boundaries, word attachment, tuning-adjusted Sa suggestion, key finder accuracy against fifth-heavy bass/antara vocals, and synthetic 3-tone end-to-end RMVPE accuracy (`<= 50 ms`).
- `tests/test_m2_api.py` (2 tests): verifies FastAPI upload -> background job polling -> `song.json` fetch -> `PATCH` persistence -> HTTP `206`/`416` range streaming, and offline local folder loading in `align.py`.
- `web/src/music.test.ts` (5 tests): verifies `resolveDefaultSaHz`, swara naming (`Dha`/`ni`), line screen building with continuous-voiced word holding, and `←`/`→` note stepping.
- `web/src/pitchShape.test.ts` (5 tests): verifies wobble containment, periodic vibrato classification, rapid alternating murki dot extraction, monotonic glide suppression, and rounded transitions without 90-degree vertical steps.
