export interface ChordEvent {
  time: number;
  duration: number;
  chord: string;
}

export type DifficultyLevel = "easy" | "moderate" | "advanced";

export const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export const FLAT_MAP: Record<string, string> = {
  Db: "C#",
  Eb: "D#",
  Fb: "E",
  Gb: "F#",
  Ab: "G#",
  Bb: "A#",
  Cb: "B",
};

export const BEGINNER_CHORDS = new Set([
  "C",
  "D",
  "E",
  "F",
  "G",
  "A",
  "Am",
  "Dm",
  "Em",
  "A7",
  "B7",
  "D7",
  "E7",
  "G7",
]);

export const BEGINNER_7THS = new Set(["A7", "B7", "D7", "E7", "G7"]);

export function transposeChord(chord: string, semitones: number): string {
  if (!chord || semitones === 0) return chord;
  if (chord.includes("/")) {
    const parts = chord.split("/");
    return `${transposeChord(parts[0], semitones)}/${transposeChord(parts[1], semitones)}`;
  }
  const match = chord.match(/^([A-G][#b]?)(.*)/);
  if (!match) return chord;
  let root = match[1];
  const quality = match[2];
  if (FLAT_MAP[root]) root = FLAT_MAP[root];
  const rootIndex = NOTES.indexOf(root as (typeof NOTES)[number]);
  if (rootIndex < 0) return chord;
  const newIndex = (((rootIndex + semitones) % 12) + 12) % 12;
  return `${NOTES[newIndex]}${quality}`;
}

export function simplifyChord(chord: string): string {
  if (!chord) return chord;
  let base = chord.includes("/") ? chord.split("/")[0] : chord;
  const match = base.match(/^([A-G][#b]?)(.*)/);
  if (!match) return base;
  let root = match[1];
  const quality = match[2];
  if (FLAT_MAP[root]) root = FLAT_MAP[root];

  if (quality === "5") return root;
  if (/^m?1[13]/.test(quality)) return root + (quality.startsWith("m") ? "m" : "");
  if (/m?.*9/.test(quality)) {
    const isMinor = quality.startsWith("m") && !quality.startsWith("maj");
    return root + (isMinor ? "m" : "");
  }
  if (quality === "7sus4") return root;
  if (quality === "m7b5" || quality === "dim") return `${root}m`;
  if (quality === "aug" || quality === "6") return root;
  if (quality === "m6") return `${root}m`;
  if (quality === "sus4" || quality === "sus2" || quality === "add2") return root;
  if (quality === "M7" || quality === "maj7") return root;
  if (quality === "m7") return `${root}m`;
  if (quality.startsWith("7")) {
    return BEGINNER_7THS.has(`${root}7`) ? `${root}7` : root;
  }
  return `${root}${quality}`;
}

export function findOptimalCapo(
  chordEvents: readonly ChordEvent[],
  currentTranspose = 0,
): { capo: number } {
  if (!chordEvents.length) return { capo: 0 };
  const uniqueSimplified: string[] = [];
  const seen = new Set<string>();
  for (const evt of chordEvents) {
    const simplified = simplifyChord(evt.chord);
    if (!seen.has(simplified)) {
      seen.add(simplified);
      uniqueSimplified.push(simplified);
    }
  }

  let bestCapo = 0;
  let bestScore = -1;
  for (let capo = 0; capo <= 7; capo++) {
    let score = 0;
    for (const s of uniqueSimplified) {
      const transposed = transposeChord(s, -capo + currentTranspose);
      if (BEGINNER_CHORDS.has(transposed)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCapo = capo;
    }
  }
  return { capo: bestCapo };
}

export function computeDifficulty(
  chordEvents: readonly ChordEvent[],
  capo: number,
  currentTranspose = 0,
): DifficultyLevel {
  if (!chordEvents.length) return "easy";
  const unique = new Set<string>();
  for (const evt of chordEvents) {
    unique.add(transposeChord(simplifyChord(evt.chord), -capo + currentTranspose));
  }
  let beginnerCount = 0;
  for (const c of unique) {
    if (BEGINNER_CHORDS.has(c)) beginnerCount++;
  }
  const ratio = beginnerCount / unique.size;
  if (ratio >= 1) return "easy";
  if (ratio >= 0.7) return "moderate";
  return "advanced";
}

export function getDisplayChord(
  rawChord: string,
  beginnerMode: boolean,
  capoPosition: number,
  currentTranspose: number,
): string {
  if (beginnerMode) {
    return transposeChord(simplifyChord(rawChord), -capoPosition + currentTranspose);
  }
  return transposeChord(rawChord, currentTranspose);
}

export function findActiveChordIndex(chords: readonly ChordEvent[], time: number): number {
  let lo = 0;
  let hi = chords.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (chords[mid].time <= time) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}
