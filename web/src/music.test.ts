import { describe, expect, it } from "vitest";
import {
  buildLineScreens,
  computePitchRange,
  computeSongStats,
  computeWordHighlightSpans,
  findActiveNote,
  findAdjacentNote,
  getNoteLabel,
  resolveDefaultSaHz,
} from "./music";
import type { Song } from "./types";

describe("music helpers", () => {
  it("passes fixed 392 Hz note-naming test", () => {
    expect(getNoteLabel(392, 261.63).swara).toBe("Pa");
    expect(getNoteLabel(392, 392).swara).toBe("Sa");
    expect(getNoteLabel(392, 277.18).swara).toBe("Ma'");
  });

  it("defaults Sa to top candidate when sa_hz is null", () => {
    const song: Song = {
      version: 1,
      id: "s1",
      title: "Test",
      duration: 5,
      sa_hz: null,
      sa_candidates: [
        { hz: 232.17, score: 0.5 },
        { hz: 309.91, score: 0.3 },
      ],
      curve: { hop_s: 0.01, hz: [] },
      words: [],
      notes: [],
    };
    expect(resolveDefaultSaHz(song)).toBe(232.17);
  });

  it("keeps word highlighted until next word starts when singing stays voiced across gap", () => {
    const hz = new Array(300).fill(0);
    // Word 1: 0.50 - 0.80, voiced continuously through gap up to Word 2 start (1.10)
    for (let i = 50; i <= 115; i++) hz[i] = 261.63;
    // Gap between Word 2 end (1.30) and Word 3 start (1.80) has silence
    for (let i = 115; i <= 130; i++) hz[i] = 293.66;
    for (let i = 180; i <= 210; i++) hz[i] = 329.63;

    const song: Song = {
      version: 1,
      id: "s2",
      title: "Voiced Gap",
      duration: 3.0,
      sa_hz: 261.63,
      sa_candidates: [],
      curve: { hop_s: 0.01, hz },
      words: [
        { id: "w1", line: 0, text: "Aa", roman: "Aa", start: 0.5, end: 0.8, singer: null },
        { id: "w2", line: 0, text: "Baa", roman: "Baa", start: 1.1, end: 1.3, singer: null },
        { id: "w3", line: 0, text: "Saa", roman: "Saa", start: 1.8, end: 2.1, singer: null },
      ],
      notes: [],
    };

    const spans = computeWordHighlightSpans(song);
    expect(spans[0].highlightEnd).toBe(1.1);
    expect(spans[1].highlightEnd).toBe(1.3);
    expect(spans[2].highlightEnd).toBe(2.1);
  });

  it("computes fixed pitch range with 1-semitone padding and builds line screens + stats", () => {
    const song: Song = {
      version: 1,
      id: "s3",
      title: "Stats",
      duration: 4.0,
      sa_hz: 261.63,
      sa_candidates: [],
      curve: { hop_s: 0.01, hz: [261.63] },
      words: [
        { id: "w1", line: 0, text: "One", roman: "One", start: 0.2, end: 0.9, singer: null },
        { id: "w2", line: 1, text: "Two", roman: "Two", start: 2.0, end: 2.8, singer: null },
      ],
      notes: [
        { id: "n1", word_id: "w1", start: 0.2, end: 0.5, hz: 261.63 }, // C4 = 60
        { id: "n2", word_id: "w1", start: 0.6, end: 0.9, hz: 329.63 }, // E4 = 64
        { id: "n3", word_id: "w2", start: 2.0, end: 2.8, hz: 392.0 }, // G4 = 67
      ],
    };
    const range = computePitchRange(song);
    expect(range).toEqual({ minMidi: 59, maxMidi: 68 });

    const screens = buildLineScreens(song);
    expect(screens.length).toBe(2);
    expect(screens[0].text).toBe("One");
    expect(screens[1].text).toBe("Two");

    const stats = computeSongStats(song, range.minMidi, range.maxMidi);
    expect(stats.swaraCount).toBe(3);
    expect(stats.peakNotesPerSec).toBe(2);
    expect(stats.spanSemitones).toBe(7);

    expect(findActiveNote(song.notes, 0.3)?.id).toBe("n1");
    expect(findAdjacentNote(song.notes, 0.3, 1, "n1")?.id).toBe("n2");
    expect(findAdjacentNote(song.notes, 0.7, -1, "n2")?.id).toBe("n1");
  });

  it("keeps full sung note extremes inside computePitchRange without 2% clipping", () => {
    const notes = Array.from({ length: 20 }, (_, i) => ({
      id: `n${i + 1}`,
      word_id: "w1",
      start: i * 0.2,
      end: i * 0.2 + 0.15,
      hz: i === 19 ? 392.0 : 261.63, // single top G4 (midi 67)
    }));
    const song: Song = {
      version: 1,
      id: "s5",
      title: "HighNote",
      duration: 4.0,
      sa_hz: 261.63,
      sa_candidates: [],
      curve: { hop_s: 0.01, hz: [261.63] },
      words: [],
      notes,
    };
    const range = computePitchRange(song);
    expect(range.maxMidi).toBeGreaterThanOrEqual(68);
    expect(range.minMidi).toBeLessThanOrEqual(59);
  });
});
