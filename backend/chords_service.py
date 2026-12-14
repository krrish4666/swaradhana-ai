"""Standalone BTC chord recognition and HMM post-processing service."""

from __future__ import annotations

import json
import threading
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import librosa
import numpy as np
import torch

from .btc_model import BTC_model, idx2voca_chord, load_btc_config, safe_torch_load
from .config import default_model_cache_dir
from .http_utils import atomic_write_json
from .normalize import normalize_audio

SAMPLE_RATE = 22050
HOP_LENGTH = 2048
MIN_CHORD_DURATION_S = 0.3
MAX_LAST_CHORD_DURATION_S = 30.0
MAX_CHORD_AUDIO_DURATION_S = 480.0

BTC_WEIGHTS_URL = (
    "https://raw.githubusercontent.com/ecoliving-tips/BTC-ISMIR19/main/test/btc_model_large_voca.pt"
)
BTC_CONFIG_URL = (
    "https://raw.githubusercontent.com/ecoliving-tips/BTC-ISMIR19/main/run_config.yaml"
)

QUALITY_MAP: dict[str, str] = {
    "maj": "",
    "min": "m",
    "dim": "dim",
    "aug": "aug",
    "min6": "m6",
    "maj6": "6",
    "min7": "m7",
    "minmaj7": "mM7",
    "maj7": "maj7",
    "7": "7",
    "dim7": "dim7",
    "hdim7": "m7b5",
    "sus2": "sus2",
    "sus4": "sus4",
}

ENHARMONIC: dict[str, str] = {
    "C#": "Db",
    "D#": "Eb",
    "F#": "Gb",
    "G#": "Ab",
    "A#": "Bb",
}

PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11]
_MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10]


@dataclass
class _BTCRuntime:
    model: BTC_model
    config: dict[str, Any]
    mean: Any
    std: Any
    n_timestep: int
    vocab_map: dict[int, str]


_RUNTIME_LOCK = threading.Lock()
_RUNTIMES: dict[Path, _BTCRuntime] = {}


def build_inference_window_starts(n_frames: int, window_size: int, overlap: bool) -> list[int]:
    """Return window starts that cover every input frame at least once."""
    if n_frames < 1:
        raise ValueError("n_frames must be positive")
    if window_size < 1:
        raise ValueError("window_size must be positive")

    if not overlap:
        return list(range(0, n_frames, window_size))

    if n_frames <= window_size:
        return [0]

    stride = max(1, window_size // 2)
    last_start = n_frames - window_size
    starts = list(range(0, last_start + 1, stride))
    if starts[-1] != last_start:
        if len(starts) > 1 and last_start - starts[-1] < stride:
            starts[-1] = last_start
        else:
            starts.append(last_start)
    return starts


def blend_window_probabilities(
    n_frames: int,
    window_starts: Sequence[int],
    window_probabilities: Sequence[np.ndarray],
) -> np.ndarray:
    """Average overlapping per-frame probabilities into one continuous track."""
    if n_frames < 1:
        raise ValueError("n_frames must be positive")
    if len(window_starts) != len(window_probabilities):
        raise ValueError("window starts and probabilities must have equal lengths")
    if not window_probabilities:
        raise ValueError("at least one window is required")

    first = np.asarray(window_probabilities[0], dtype=np.float32)
    if first.ndim != 2 or first.shape[0] < 1 or first.shape[1] < 1:
        raise ValueError("window probabilities must have shape (frames, classes)")

    class_count = first.shape[1]
    probability_sum = np.zeros((n_frames, class_count), dtype=np.float32)
    frame_count = np.zeros(n_frames, dtype=np.float32)

    for start, probabilities in zip(window_starts, window_probabilities):
        if start < 0 or start >= n_frames:
            raise ValueError("window start must point inside the input frames")
        probabilities = np.asarray(probabilities, dtype=np.float32)
        if probabilities.ndim != 2 or probabilities.shape[1] != class_count:
            raise ValueError("all windows must have the same class count")

        usable_frames = min(probabilities.shape[0], n_frames - start)
        if usable_frames < 1:
            raise ValueError("each window must contain at least one usable frame")
        probability_sum[start : start + usable_frames] += probabilities[:usable_frames]
        frame_count[start : start + usable_frames] += 1

    if np.any(frame_count == 0):
        raise ValueError("windows do not cover every input frame")
    return probability_sum / frame_count[:, None]


def simplify_chord_label(label: str) -> str:
    """Convert BTC label (e.g., 'C:maj', 'G#:min7') to guitarist-friendly notation."""
    if label in ("N", "X", ""):
        return "N"

    parts = label.split(":")
    if len(parts) < 2:
        return label

    root = parts[0]
    quality = parts[1].split("/")[0]
    suffix = QUALITY_MAP.get(quality, quality)
    return f"{root}{suffix}"


def apply_enharmonic(chord: str, use_flats: bool) -> str:
    """Convert sharp chord names to flat equivalents when requested."""
    if not use_flats or not chord:
        return chord
    if len(chord) >= 2 and chord[1] == "#":
        root = chord[:2]
        return f"{ENHARMONIC.get(root, root)}{chord[2:]}"
    return chord


def merge_consecutive_chords(
    events: list[tuple[float, float, str]],
) -> list[tuple[float, float, str]]:
    """Merge temporally adjacent chord events with the same label."""
    if not events:
        return []

    merged = [events[0]]
    for start, dur, chord in events[1:]:
        prev_start, prev_dur, prev_chord = merged[-1]
        if chord == prev_chord and np.isclose(start, prev_start + prev_dur, atol=1e-6):
            merged[-1] = (prev_start, prev_dur + dur, prev_chord)
        else:
            merged.append((start, dur, chord))
    return merged


def _chord_root_to_pitch_class(chord: str) -> int:
    if not chord or chord == "N":
        return -1
    root = chord[:2] if len(chord) >= 2 and chord[1] in ("#", "b") else chord[0]
    flat_to_sharp = {
        "Db": "C#",
        "Eb": "D#",
        "Fb": "E",
        "Gb": "F#",
        "Ab": "G#",
        "Bb": "A#",
        "Cb": "B",
    }
    root = flat_to_sharp.get(root, root)
    try:
        return PITCH_CLASSES.index(root)
    except ValueError:
        return -1


def get_diatonic_chords(key: str) -> set[str]:
    """Return chords diatonic to a given key (for optional key-aware Viterbi mode)."""
    is_minor = key.endswith("m")
    root_name = key.rstrip("m")
    root_pc = _chord_root_to_pitch_class(root_name)
    if root_pc < 0:
        return set()

    chords: set[str] = set()
    degrees = _MINOR_SCALE if is_minor else _MAJOR_SCALE
    for d in degrees:
        name = PITCH_CLASSES[(root_pc + d) % 12]
        for suffix in ["", "m", "7", "m7", "maj7", "dim", "sus2", "sus4", "6", "m6", "m7b5", "dim7", "mM7", "aug"]:
            chords.add(f"{name}{suffix}")

    if is_minor:
        v_name = PITCH_CLASSES[(root_pc + 7) % 12]
        chords.update({v_name, f"{v_name}7"})
        vii_name = PITCH_CLASSES[(root_pc + 11) % 12]
        chords.update({f"{vii_name}dim", f"{vii_name}dim7"})
        chords.add(root_name)
    else:
        for d in [2, 4, 5, 7, 9]:
            sec_name = PITCH_CLASSES[(root_pc + d + 7) % 12]
            chords.update({f"{sec_name}7", sec_name})
        for d in [3, 8, 10]:
            b_name = PITCH_CLASSES[(root_pc + d) % 12]
            chords.update({b_name, f"{b_name}m", f"{b_name}7"})
    return chords


def viterbi_smooth_chords(
    raw_predictions: list[tuple[float, str]],
    key: str | None,
    song_length: float,
    frame_probs: np.ndarray | None = None,
    vocab_map: dict[int, str] | None = None,
) -> list[tuple[float, str]]:
    """Apply Viterbi HMM smoothing using BTC softmax probabilities when available."""
    del song_length
    if len(raw_predictions) < 3:
        return raw_predictions

    labels_in_data: list[str] = []
    for _, label in raw_predictions:
        if label not in labels_in_data:
            labels_in_data.append(label)

    if len(labels_in_data) < 2:
        return raw_predictions

    n_states = len(labels_in_data)
    label_to_idx = {label: i for i, label in enumerate(labels_in_data)}

    if key is not None:
        diatonic = get_diatonic_chords(key)
        diatonic_expanded = set(diatonic)
        for chord in list(diatonic):
            en = apply_enharmonic(chord, True)
            if en != chord:
                diatonic_expanded.add(en)
        diatonic_indices = {
            i for i, label in enumerate(labels_in_data) if label in diatonic_expanded or label == "N"
        }
        transition = np.full((n_states, n_states), 0.0005)
        for i in range(n_states):
            transition[i, i] = 0.90
            i_diatonic = i in diatonic_indices
            for j in range(n_states):
                if i == j:
                    continue
                j_diatonic = j in diatonic_indices
                if i_diatonic and j_diatonic:
                    transition[i, j] = 0.02
                elif i_diatonic or j_diatonic:
                    transition[i, j] = 0.002
    else:
        uniform_prob = 0.10 / max(1, n_states - 1)
        transition = np.full((n_states, n_states), uniform_prob)
        for i in range(n_states):
            transition[i, i] = 0.90

    row_sums = transition.sum(axis=1, keepdims=True)
    transition = np.where(row_sums > 0, transition / row_sums, transition)

    n_frames = len(raw_predictions)
    obs_prob = np.full((n_states, n_frames), 0.01)

    used_softmax = False
    if frame_probs is not None and vocab_map is not None:
        try:
            btc_to_state: dict[int, int] = {}
            for cls_idx, btc_label in vocab_map.items():
                state_idx = label_to_idx.get(simplify_chord_label(btc_label))
                if state_idx is not None and cls_idx not in btc_to_state:
                    btc_to_state[cls_idx] = state_idx
            if btc_to_state and frame_probs.shape[0] == n_frames:
                for t in range(n_frames):
                    for cls_idx, state_idx in btc_to_state.items():
                        if cls_idx < frame_probs.shape[1]:
                            obs_prob[state_idx, t] += frame_probs[t, cls_idx]
                obs_prob = np.maximum(obs_prob, 0.001)
                used_softmax = True
        except Exception:
            used_softmax = False

    if not used_softmax:
        for t, (_, label) in enumerate(raw_predictions):
            idx = label_to_idx.get(label)
            if idx is not None:
                obs_prob[idx, t] = 0.85
                remaining = 0.15 / max(1, n_states - 1)
                for j in range(n_states):
                    if j != idx:
                        obs_prob[j, t] = remaining + 0.01

    col_sums = obs_prob.sum(axis=0, keepdims=True)
    obs_prob = np.where(col_sums > 0, obs_prob / col_sums, obs_prob)

    try:
        smoothed_indices = librosa.sequence.viterbi_discriminative(obs_prob, transition)
    except Exception:
        return raw_predictions

    return [(raw_predictions[t][0], labels_in_data[int(smoothed_indices[t])]) for t in range(n_frames)]


def _download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with httpx.Client(follow_redirects=True, timeout=120.0) as client:
        with client.stream("GET", url) as resp:
            resp.raise_for_status()
            with tmp.open("wb") as fh:
                for chunk in resp.iter_bytes(65536):
                    fh.write(chunk)
    tmp.replace(dest)


def ensure_btc_artifacts(chords_cache_dir: Path) -> tuple[Path, Path]:
    """Ensure BTC large-vocabulary weights and config exist in local cache."""
    chords_cache_dir.mkdir(parents=True, exist_ok=True)
    weights_path = chords_cache_dir / "btc_model_large_voca.pt"
    config_path = chords_cache_dir / "run_config.yaml"
    if not config_path.exists():
        _download_file(BTC_CONFIG_URL, config_path)
    if not weights_path.exists():
        _download_file(BTC_WEIGHTS_URL, weights_path)
    return weights_path, config_path


def _get_btc_runtime(model_cache_dir: Path | None = None) -> _BTCRuntime:
    base_cache = (model_cache_dir or default_model_cache_dir()).resolve()
    chords_cache = base_cache / "chords"
    with _RUNTIME_LOCK:
        cached = _RUNTIMES.get(chords_cache)
        if cached is not None:
            return cached

        weights_path, config_path = ensure_btc_artifacts(chords_cache)
        config = load_btc_config(config_path, large_voca=True)
        n_timestep = int(config["model"].get("timestep", 108))

        model = BTC_model(config=config["model"]).to("cpu")
        checkpoint = safe_torch_load(weights_path, map_location="cpu")
        model.load_state_dict(checkpoint["model"])
        model.eval()

        runtime = _BTCRuntime(
            model=model,
            config=config,
            mean=checkpoint["mean"],
            std=checkpoint["std"],
            n_timestep=n_timestep,
            vocab_map=idx2voca_chord(),
        )
        _RUNTIMES[chords_cache] = runtime
        return runtime


def extract_btc_features(audio_path: Path, config: dict[str, Any]) -> tuple[np.ndarray, float, float]:
    """Load audio at 22.05 kHz mono and compute chunked log-CQT features."""
    y, sr = librosa.load(str(audio_path), sr=SAMPLE_RATE, mono=True)
    if len(y) == 0:
        raise ValueError("Audio file contains no samples.")

    n_bins = int(config["feature"].get("n_bins", 144))
    bins_per_octave = int(config["feature"].get("bins_per_octave", 24))
    hop = int(config["feature"].get("hop_length", HOP_LENGTH))
    segment_seconds = float(config["mp3"].get("inst_len", 10.0))
    segment_samples = max(1, int(segment_seconds * sr))

    cqt_parts = []
    for start in range(0, len(y), segment_samples):
        segment = y[start : start + segment_samples]
        cqt_parts.append(
            librosa.cqt(
                segment,
                sr=sr,
                n_bins=n_bins,
                bins_per_octave=bins_per_octave,
                hop_length=hop,
            )
        )

    cqt = np.concatenate(cqt_parts, axis=1)
    feature = np.log(np.abs(cqt) + 1e-6)
    song_length = len(y) / sr
    seconds_per_frame = segment_seconds / float(config["model"]["timestep"])
    fps = 1.0 / seconds_per_frame if seconds_per_frame > 0 else sr / hop
    return feature, fps, song_length


def run_btc_chord_detection(
    audio_path: Path,
    model_cache_dir: Path | None = None,
) -> list[dict[str, Any]]:
    """Run BTC chord inference + Viterbi smoothing on an audio file."""
    runtime = _get_btc_runtime(model_cache_dir)
    feature_matrix, fps, song_length = extract_btc_features(audio_path, runtime.config)

    feature = (feature_matrix.T - runtime.mean) / runtime.std
    n_frames = feature.shape[0]
    n_timestep = runtime.n_timestep
    window_starts = build_inference_window_starts(n_frames, n_timestep, overlap=True)
    window_probabilities: list[np.ndarray] = []

    with torch.inference_mode():
        for start in window_starts:
            segment = feature[start : min(start + n_timestep, n_frames), :]
            if segment.shape[0] < n_timestep:
                segment = np.pad(
                    segment, ((0, n_timestep - segment.shape[0]), (0, 0)), mode="constant"
                )
            segment_tensor = torch.tensor(segment, dtype=torch.float32).unsqueeze(0)
            encoder_output, _ = runtime.model.self_attn_layers(segment_tensor)
            logits = runtime.model.output_layer.output_projection(encoder_output)
            probs = torch.nn.functional.softmax(logits, dim=-1)
            window_probabilities.append(probs.squeeze(0).cpu().numpy())

    frame_probs = blend_window_probabilities(n_frames, window_starts, window_probabilities)
    chord_indices = frame_probs.argmax(axis=-1)
    raw_chords = [
        (i / fps, runtime.vocab_map.get(int(idx), "N")) for i, idx in enumerate(chord_indices)
    ]
    simplified = [(t, simplify_chord_label(label)) for t, label in raw_chords]
    smoothed = viterbi_smooth_chords(
        simplified,
        None,
        song_length,
        frame_probs=frame_probs,
        vocab_map=runtime.vocab_map,
    )

    events: list[tuple[float, float, str]] = []
    if smoothed:
        cur_time, cur_label = smoothed[0]
        for t_val, label in smoothed[1:]:
            if label != cur_label:
                events.append((cur_time, t_val - cur_time, cur_label))
                cur_time, cur_label = t_val, label
        events.append((cur_time, min(song_length - cur_time, MAX_LAST_CHORD_DURATION_S), cur_label))

    events = [
        (t_val, dur, label)
        for t_val, dur, label in events
        if label != "N" and dur >= MIN_CHORD_DURATION_S
    ]
    events = merge_consecutive_chords(events)
    if events:
        last_t, last_dur, last_c = events[-1]
        if last_dur > MAX_LAST_CHORD_DURATION_S:
            events[-1] = (last_t, MAX_LAST_CHORD_DURATION_S, last_c)

    return [
        {"time": round(t, 2), "duration": round(d, 2), "chord": chord}
        for t, d, chord in events
    ]


def analyze_chords_file(
    audio_path: str | Path,
    output_dir: str | Path,
    title: str | None = None,
    chord_id: str | None = None,
    model_cache_dir: Path | None = None,
    max_duration_s: float = MAX_CHORD_AUDIO_DURATION_S,
    force: bool = False,
) -> dict[str, Any]:
    """Decode audio to playable WAV, run BTC chord detection, and write chords.json."""
    in_path = Path(audio_path).expanduser().resolve()
    job_dir = Path(output_dir).expanduser().resolve()
    job_dir.mkdir(parents=True, exist_ok=True)
    resolved_id = chord_id or job_dir.name or uuid.uuid4().hex[:8]
    chords_json = job_dir / "chords.json"

    t0 = time.perf_counter()
    original_wav, duration = normalize_audio(
        in_path,
        job_dir,
        sample_rate=44100,
        max_duration_s=max_duration_s,
        force=force,
    )

    if chords_json.exists() and not force:
        return json.loads(chords_json.read_text(encoding="utf-8"))

    chords = run_btc_chord_detection(original_wav, model_cache_dir=model_cache_dir)
    processing_time_ms = int((time.perf_counter() - t0) * 1000)

    payload = {
        "version": 1,
        "id": resolved_id,
        "title": (title or "").strip() or in_path.stem,
        "duration": round(duration, 3),
        "chords": chords,
        "processing_time_ms": processing_time_ms,
    }
    atomic_write_json(chords_json, payload)
    return payload
