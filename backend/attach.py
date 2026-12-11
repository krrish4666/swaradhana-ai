"""Stage 7: Attach segmented notes to aligned lyric words."""

from __future__ import annotations


def attach_notes_to_words(notes: list[dict], words: list[dict]) -> list[dict]:
    """Assign each note's word_id based on which [word_start, next_word_start) contains its midpoint."""
    attached: list[dict] = []
    if not words:
        for idx, note in enumerate(notes, start=1):
            item = dict(note)
            item["id"] = f"n{idx}"
            item["word_id"] = None
            attached.append(item)
        return attached

    # Ensure words are sorted by start time when determining intervals.
    ordered_words = sorted(words, key=lambda w: w["start"])
    starts = [float(w["start"]) for w in ordered_words]

    for idx, note in enumerate(notes, start=1):
        mid = 0.5 * (float(note["start"]) + float(note["end"]))
        word_id: str | None = None

        if mid >= starts[0]:
            # Find the last word whose start <= mid.
            lo, hi = 0, len(ordered_words) - 1
            match_idx = 0
            while lo <= hi:
                m = (lo + hi) // 2
                if starts[m] <= mid:
                    match_idx = m
                    lo = m + 1
                else:
                    hi = m - 1
            word_id = ordered_words[match_idx]["id"]

        item = dict(note)
        item["id"] = f"n{idx}"
        item["word_id"] = word_id
        attached.append(item)

    return attached
