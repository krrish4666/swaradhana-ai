# Sargam Visualizer build spec

@Krishna · Dec 11, 2026

## Problem and solution

Build a web app that turns a song into a playback video of what the singer sang: pitch curve, sargam, Western notes and lyrics, in sync with the audio.

**Problem.** Seeing which swaras a singer sings, and on which word, currently means working it out by ear or hand-editing a video. Learners, musicians and creators of sargam videos need this done from the audio.

**Solution.** The user uploads a song and pastes its lyrics. The backend processes it once and saves the result. The player then plays the original song and draws the saved notes as time advances. No analysis runs during playback.

## Scope and user flow

1. Upload an MP3 or WAV and paste the lyrics (one sung line per text line).
2. Wait while processing shows its current stage.
3. Confirm Sa: the app offers 3 candidates, each playable as a drone over the song. The user can also pause and mark a note as Sa.
4. Play, pause and seek. The graph follows the audio.
5. Fix mistakes (v2): retime a word, change or delete a note.
6. Export a vertical video (v3).

**Out of scope:** raag detection, automatic singer separation in duets, automatic lyric transcription, user accounts, mobile apps.

## Tech stack and architecture

A Python backend does all the analysis, and a browser player only draws saved results.

| Part | Choice | Notes |
| --- | --- | --- |
| API | Python 3.11, FastAPI | One background worker, one job at a time |
| Audio handling | ffmpeg | Decode and resample |
| Vocal separation | [audio-separator](https://pypi.org/project/audio-separator/) | Model `model_bs_roformer_ep_317_sdr_12.9755.ckpt` |
| Pitch | [RMVPE, ONNX build](https://huggingface.co/Scicom-intl/rmvpe-onnx) | One value every 10 ms |
| Lyric alignment | [ctc-forced-aligner](https://github.com/MahmoudAshraf97/ctc-forced-aligner) | Language `hin`, romanize on |
| Frontend | React, TypeScript, Vite, HTML Canvas | No chart library |
| Storage | One folder per song: audio files and `song.json` | No database in v1 |
| Compute | GPU if available, CPU fallback | Device set by an environment variable |

&#91;embedded content: system flow from upload to playback\]

## Processing pipeline

Each stage writes its output to the song folder, so a failed stage can rerun alone. The numeric thresholds are starting values to tune on real songs.

1. **Normalize:** decode the upload to 44.1 kHz WAV. Reject files over 10 minutes.
2. **Separate:** produce a vocal stem and an instrumental stem.
3. **Pitch:** run RMVPE on the vocal stem at 16 kHz mono. Unvoiced frames are 0.
4. **Clean:** drop voiced runs under 80 ms. Apply a 50 ms median filter. Fix short segments that jump about one octave from both neighbours.
5. **Segment notes:** start a new note at silence, or when pitch moves over 0.7 semitone for 60 ms. A note's pitch is its median. Drop notes under 80 ms. Transitions stay in the curve but get no label.
6. **Align words:** align the pasted lyrics to the vocal stem. Keep the original word text, add an editable romanized form, and keep line numbers.
7. **Attach:** a note belongs to the word whose span, up to the next word's start, contains the note's midpoint. One word can hold many notes.
8. **Suggest Sa:** score the 12 pitch classes by sung duration, long and phrase-ending notes, and instrumental bass. Return the top 3, adjusted for the recording's tuning offset in cents.

## Data contract and API

`song.json` is the single source of truth. Processing writes it, the editor changes it, and the player reads it. It stores frequencies, never swara names.

```json
{
  "version": 1,
  "id": "abc123",
  "title": "My song",
  "duration": 212.4,
  "sa_hz": null,
  "sa_candidates": [{"hz": 261.63, "score": 0.71}],
  "curve": {"hop_s": 0.01, "hz": [0, 0, 392.0, 393.1]},
  "words": [{"id": "w1", "line": 0, "text": "रामा", "roman": "Rama",
             "start": 12.38, "end": 13.20, "singer": null}],
  "notes": [{"id": "n1", "word_id": "w1", "start": 12.40,
             "end": 12.85, "hz": 392.0}]
}
```

| Endpoint | Purpose |
| --- | --- |
| `POST /api/songs` | Upload audio, lyrics and title; returns `id` |
| `GET /api/songs/{id}/status` | Stage, progress and error message |
| `GET /api/songs/{id}` | Return `song.json` |
| `PATCH /api/songs/{id}` | Save Sa, singer tags and edits |
| `GET /api/songs/{id}/audio?track=` | `original`, `vocals` or `instrumental`, with seek support |

## Player and graph requirements

The graph is a dark, vertical (9:16) view with one row per semitone.

- **Left axis:** sargam in Devanagari, relative to Sa. Underline marks komal, a prime marks tivra Ma, and dots mark upper and lower octaves.
- **Right axis:** Western names with octave, such as `C#4`.
- **Range:** lowest to highest sung note plus one row each side. Ignore outlier notes. Fix it before playback starts.
- **Time axis:** one lyric line per screen, drawn left to right. The header shows that line.
- **Curve:** draw only points up to `audio.currentTime`, inside `requestAnimationFrame`. Break the line at unvoiced frames.
- **Words:** a box at each word's start, near its first note, highlighted while sung.
- **Controls:** play, pause, seek, speed, and original or vocals-only audio.
- **Footer:** swara count, peak notes per second, span in semitones and Sa.

Swara and note names are computed at draw time:

```js
const SARGAM = ["Sa","re","Re","ga","Ga","Ma","Ma'","Pa","dha","Dha","ni","Ni"];
const WEST = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const saMidi = Math.round(69 + 12 * Math.log2(saHz / 440));
const st = Math.round(12 * Math.log2(hz / saHz));
const midi = saMidi + st;
const swara = SARGAM[((st % 12) + 12) % 12];
const note = WEST[midi % 12] + (Math.floor(midi / 12) - 1);
```

## Milestones and acceptance tests

Build in this order. v1 is M1 to M3. Each milestone must pass before the next starts.

| Milestone | Deliverable | Passes when |
| --- | --- | --- |
| M1 Pipeline | Command line: audio and lyrics in, `song.json` out | Synthetic tone sequence gives correct notes, boundaries within 50 ms |
| M2 API and player | Upload, progress, playback graph | Curve stays within 50 ms of audio, including after seek |
| M3 Sa selection | 3 candidates, drone preview, mark-as-Sa | Changing Sa relabels at once, with no reprocessing |
| M4 Editor | Retime words, change or delete notes, tag singer | Edits survive a reload |
| M5 Export | 1080×1920 video with audio (browser capture, ffmpeg to MP4) | Video plays in sync from start to end |

**Fixed test for note naming:** 392 Hz is Pa with Sa = C4, Sa with Sa = G4, and Ma' with Sa = C#4.

**Real-song check after M1:** take a 30 to 60 second solo clip and hand-mark its word start times. Target at least 80% of words within 250 ms.

## Risks and rules for the agent

| Risk | Handling |
| --- | --- |
| Sung Hindi aligns poorly | Measure on the first clip; the editor is the fallback |
| Reverb, harmony or duet gives wrong pitch | Use solo clips first; allow note edits |
| Default alignment model is [CC-BY-NC 4.0](https://github.com/MahmoudAshraf97/ctc-forced-aligner) | Non-commercial use only; replace before any paid product |
| Slow processing on CPU | Use a GPU; show the current stage |

**Rules**

- Never snap or alter sung pitch to fit a scale or raag.
- Check each library's installed API before coding against it, and pin versions.
- Keep uploaded songs and generated stems out of the git repository.
- Report after each milestone with how it was tested.
- Ask before adding a paid service, a database or user accounts.
- Ask the owner for the test clip and its lyrics. Do not download songs.

**Reference:** [UltraSinger](https://github.com/MrDix/UltraSinger/pull/55) combines lyric alignment with pitch assignment.
