"""Swara and Western note naming utilities matching the player draw-time formula."""

from __future__ import annotations

import math

SARGAM = ["Sa", "re", "Re", "ga", "Ga", "Ma", "Ma'", "Pa", "dha", "Dha", "ni", "Ni"]
WEST = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def note_names(hz: float, sa_hz: float) -> tuple[str, str]:
    """Return (swara, western_note) for a frequency relative to Sa."""
    if hz <= 0 or sa_hz <= 0:
        raise ValueError("Frequencies must be positive.")
    sa_midi = round(69 + 12 * math.log2(sa_hz / 440.0))
    st = round(12 * math.log2(hz / sa_hz))
    midi = sa_midi + st
    swara = SARGAM[((st % 12) + 12) % 12]
    western = f"{WEST[midi % 12]}{(midi // 12) - 1}"
    return swara, western
