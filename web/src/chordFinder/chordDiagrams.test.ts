import { describe, expect, it } from "vitest";
import {
  CHORD_DIAGRAMS,
  renderGuitarSVG,
  renderKeyboardSVG,
  resolveChordDiagram,
} from "./chordDiagrams";
import { NOTES } from "./chordUtils";

const OPEN_TUNING = [40, 45, 50, 55, 59, 64];

function fretToNote(stringIdx: number, fret: number): string {
  return NOTES[(OPEN_TUNING[stringIdx] + fret) % 12];
}

const EXPECTED_CHORDS: Array<[string, string[]]> = [
  ["C", ["C", "E", "G"]],
  ["D", ["D", "F#", "A"]],
  ["E", ["E", "G#", "B"]],
  ["F", ["F", "A", "C"]],
  ["G", ["G", "B", "D"]],
  ["A", ["A", "C#", "E"]],
  ["Bb", ["A#", "D", "F"]],
  ["Ab", ["G#", "C", "D#"]],
  ["Am", ["A", "C", "E"]],
  ["Em", ["E", "G", "B"]],
  ["Fm", ["F", "G#", "C"]],
  ["Cm", ["C", "D#", "G"]],
  ["Gm", ["G", "A#", "D"]],
  ["G7", ["G", "B", "D", "F"]],
  ["C7", ["C", "E", "G", "A#"]],
  ["A7", ["A", "C#", "E", "G"]],
  ["Am7", ["A", "C", "E", "G"]],
  ["Cm7", ["C", "D#", "G", "A#"]],
  ["Fm7", ["F", "G#", "C", "D#"]],
  ["Gm7", ["G", "A#", "D", "F"]],
  ["CM7", ["C", "E", "G", "B"]],
  ["AbM7", ["G#", "C", "D#", "G"]],
  ["Gsus4", ["G", "C", "D"]],
  ["Dsus4", ["D", "G", "A"]],
  ["Asus2", ["A", "B", "E"]],
  ["Cdim", ["C", "D#", "F#"]],
  ["Bdim", ["B", "D", "F"]],
  ["Caug", ["C", "E", "G#"]],
  ["Aaug", ["A", "C#", "F"]],
];

describe("chordDiagrams", () => {
  it("contains all 29 verified chord voicings with accurate guitar notes", () => {
    for (const [name, expectedNotes] of EXPECTED_CHORDS) {
      const entry = CHORD_DIAGRAMS[name];
      expect(entry?.guitar, `${name} should have guitar voicing`).toBeTruthy();
      const actualNotes = new Set<string>();
      entry.guitar!.frets.forEach((f, idx) => {
        if (f >= 0) actualNotes.add(fretToNote(idx, f));
      });
      for (const note of expectedNotes) {
        expect(actualNotes.has(note), `${name} missing note ${note}`).toBe(true);
      }
    }
  });

  it("normalizes maj7 aliases and slash chords and renders SVGs", () => {
    const maj7 = resolveChordDiagram("Cmaj7");
    expect(maj7?.keys).toEqual(["C", "E", "G", "B"]);
    expect(maj7?.guitar).toBeTruthy();

    const slash = resolveChordDiagram("D/F#");
    expect(slash?.guitar?.frets[0]).toBe(2);
    expect(slash?.keys).toContain("F#");

    const guitarSvg = renderGuitarSVG(maj7!.guitar!);
    expect(guitarSvg).toContain("<svg");
    const keysSvg = renderKeyboardSVG(maj7!.keys);
    expect(keysSvg).toContain("<svg");
  });
});
