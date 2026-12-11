"""Stage 6: Forced alignment of pasted lyrics to the vocal stem."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf
import soxr
import torch

from .config import DEFAULT_ALIGNMENT_MODEL, default_model_cache_dir


@dataclass
class WordRecord:
    line: int
    text: str
    roman: str


def _clean_roman(raw_word: str, romanized: str) -> str:
    if raw_word.isascii():
        cleaned = re.sub(r"[^\w'\-]+", "", raw_word)
        return cleaned or romanized
    cleaned = romanized.strip()
    return cleaned or raw_word


def parse_lyrics_words(
    lyrics: str,
    language: str = "hin",
    romanize: bool = True,
) -> list[WordRecord]:
    """Split lyrics into line-numbered words, keeping original text and romanized form."""
    from ctc_forced_aligner.text_utils import get_uroman_tokens, text_normalize

    records: list[WordRecord] = []
    non_empty_lines = [ln.strip() for ln in lyrics.splitlines() if ln.strip()]

    for line_idx, line_text in enumerate(non_empty_lines):
        for raw_word in line_text.split():
            norm = text_normalize(raw_word, language)
            if not norm:
                continue
            if romanize:
                uroman_tok = get_uroman_tokens([norm], language)[0]
                if not uroman_tok:
                    continue
                roman_str = uroman_tok.replace(" ", "")
            else:
                roman_str = norm
            records.append(
                WordRecord(
                    line=line_idx,
                    text=raw_word,
                    roman=_clean_roman(raw_word, roman_str),
                )
            )
    return records


def _load_alignment_model_safe(
    device: str,
    model_path: str,
    dtype: torch.dtype,
    cache_dir: Path | None = None,
):
    """Load CTC alignment model from an existing local folder if present, else via from_pretrained."""
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    from transformers import AutoModelForCTC, AutoTokenizer

    direct_path = Path(model_path)
    cached_dir = (cache_dir or default_model_cache_dir()) / "alignment" / model_path.replace("/", "--")
    local_dir = direct_path if direct_path.exists() else (cached_dir if (cached_dir / "config.json").exists() else None)

    if local_dir is not None:
        model = AutoModelForCTC.from_pretrained(str(local_dir), dtype=dtype, local_files_only=True)
        tokenizer = AutoTokenizer.from_pretrained(
            str(local_dir), word_delimiter_token=None, local_files_only=True
        )
    else:
        model = AutoModelForCTC.from_pretrained(model_path, dtype=dtype)
        tokenizer = AutoTokenizer.from_pretrained(model_path, word_delimiter_token=None)
    return model.to(device).eval(), tokenizer


def align_lyrics(
    vocals_wav: Path,
    lyrics: str,
    song_dir: Path | None = None,
    device: str = "cpu",
    language: str = "hin",
    romanize: bool = True,
    alignment_model: str = DEFAULT_ALIGNMENT_MODEL,
    model_cache_dir: Path | None = None,
    force: bool = False,
) -> list[dict]:
    """Align pasted lyrics to vocals.wav and return word timestamps."""
    cache_path = song_dir / "words_raw.json" if song_dir is not None else None
    if cache_path is not None and cache_path.exists() and not force:
        return json.loads(cache_path.read_text(encoding="utf-8"))

    records = parse_lyrics_words(lyrics, language=language, romanize=romanize)
    if not records:
        if cache_path is not None:
            cache_path.write_text("[]", encoding="utf-8")
        return []

    from ctc_forced_aligner.alignment_utils import (
        SAMPLING_FREQ,
        generate_emissions,
        get_alignments,
        get_spans,
    )
    from ctc_forced_aligner.text_utils import postprocess_results, preprocess_text

    dtype = torch.float16 if device == "cuda" else torch.float32
    model, tokenizer = _load_alignment_model_safe(
        device, alignment_model, dtype, cache_dir=model_cache_dir
    )

    audio, sr = sf.read(str(vocals_wav), dtype="float32", always_2d=True)
    mono = audio.mean(axis=1)
    if sr != SAMPLING_FREQ:
        mono = soxr.resample(mono, sr, SAMPLING_FREQ)
    waveform = torch.from_numpy(np.ascontiguousarray(mono)).to(dtype=model.dtype, device=model.device)

    batch_size = 4 if device == "cuda" else 1
    emissions, stride = generate_emissions(
        model,
        waveform,
        window_length=30,
        context_length=2,
        batch_size=batch_size,
    )

    joined_text = " ".join(rec.text for rec in records)
    tokens_starred, text_starred = preprocess_text(
        joined_text,
        romanize=romanize,
        language=language,
        split_size="word",
        star_frequency="segment",
    )

    segments, scores, blank_token = get_alignments(emissions, tokens_starred, tokenizer)
    spans = get_spans(tokens_starred, segments, blank_token)
    aligned = postprocess_results(text_starred, spans, stride, scores, merge_threshold=0.0)

    if len(aligned) != len(records):
        raise RuntimeError(
            f"Alignment count mismatch: expected {len(records)} words, got {len(aligned)}."
        )

    words: list[dict] = []
    for idx, (rec, item) in enumerate(zip(records, aligned), start=1):
        words.append(
            {
                "id": f"w{idx}",
                "line": rec.line,
                "text": rec.text,
                "roman": rec.roman,
                "start": round(float(item["start"]), 3),
                "end": round(float(item["end"]), 3),
                "singer": None,
            }
        )

    if cache_path is not None:
        cache_path.write_text(json.dumps(words, ensure_ascii=False, indent=2), encoding="utf-8")
    return words
