import { describe, expect, it } from "vitest";
import {
  computeDifficulty,
  findActiveChordIndex,
  findOptimalCapo,
  getDisplayChord,
  simplifyChord,
  transposeChord,
  type ChordEvent,
} from "./chordUtils";

describe("chordUtils", () => {
  it("transposes sharps, flats, and slash chords", () => {
    expect(transposeChord("C", 2)).toBe("D");
    expect(transposeChord("Bb", 2)).toBe("C");
    expect(transposeChord("Am/E", -2)).toBe("Gm/D");
    expect(transposeChord("C", 0)).toBe("C");
  });

  it("simplifies extended chords for beginner mode", () => {
    expect(simplifyChord("Cmaj7")).toBe("C");
    expect(simplifyChord("Fm7b5")).toBe("Fm");
    expect(simplifyChord("Gsus4")).toBe("G");
    expect(simplifyChord("A7sus4")).toBe("A");
    expect(simplifyChord("G7")).toBe("G7");
    expect(simplifyChord("F7")).toBe("F");
    expect(simplifyChord("Am/E")).toBe("Am");
  });

  it("finds optimal capo and difficulty", () => {
    // Bb / F / Gm / Eb -> Capo 3 gives G / D / Em / C (100% easy)
    const events: ChordEvent[] = [
      { time: 0, duration: 2, chord: "Bb" },
      { time: 2, duration: 2, chord: "F" },
      { time: 4, duration: 2, chord: "Gm" },
      { time: 6, duration: 2, chord: "Eb" },
    ];
    const { capo } = findOptimalCapo(events);
    expect(capo).toBe(3);
    expect(computeDifficulty(events, capo)).toBe("easy");
    expect(getDisplayChord("Bb", true, capo, 0)).toBe("G");
  });

  it("binary-searches active chord index by timestamp", () => {
    const events: ChordEvent[] = [
      { time: 0.5, duration: 1.5, chord: "C" },
      { time: 2.0, duration: 2.0, chord: "Am" },
      { time: 4.0, duration: 1.0, chord: "F" },
    ];
    expect(findActiveChordIndex(events, 0.2)).toBe(-1);
    expect(findActiveChordIndex(events, 0.5)).toBe(0);
    expect(findActiveChordIndex(events, 3.1)).toBe(1);
    expect(findActiveChordIndex(events, 10.0)).toBe(2);
  });
});
