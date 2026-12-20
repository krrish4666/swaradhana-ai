import { FLAT_MAP, NOTES } from "./chordUtils";

export interface GuitarVoicing {
  frets: number[];
  startFret: number;
  barre?: number;
}

export interface ChordDiagramData {
  guitar: GuitarVoicing | null;
  keys: string[];
}

const FLAT_ALIASES: Record<string, string> = {
  "C#": "Db",
  "D#": "Eb",
  "F#": "Gb",
  "G#": "Ab",
  "A#": "Bb",
};

export const CHORD_INTERVALS: Record<string, number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  "7": [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  M7: [0, 4, 7, 11],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "9": [0, 4, 7, 10, 14],
  m9: [0, 3, 7, 10, 14],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  add9: [0, 4, 7, 14],
  "7sus4": [0, 5, 7, 10],
  mM7: [0, 3, 7, 11],
};

type ShapeFn = (n: number) => number[];

const E_SHAPES: Record<string, ShapeFn> = {
  "": (n) => [n, n + 2, n + 2, n + 1, n, n],
  m: (n) => [n, n + 2, n + 2, n, n, n],
  "7": (n) => [n, n + 2, n, n + 1, n, n],
  m7: (n) => [n, n + 2, n, n, n, n],
  M7: (n) => [n, n + 2, n + 1, n + 1, n, n],
  sus4: (n) => [n, n + 2, n + 2, n + 2, n, n],
  "9": (n) => [n, n + 2, n, n + 1, n, n + 2],
  m9: (n) => [n, n + 2, n, n, n, n + 2],
  m7b5: (n) => [n, n + 1, n, n, n, -1],
  dim7: (n) => [n, n + 1, n + 2, n, n + 2, -1],
  "7sus4": (n) => [n, n + 2, n, n + 2, n, n],
  mM7: (n) => [n, n + 2, n + 1, n, n, n],
};

const A_SHAPES: Record<string, ShapeFn> = {
  "": (n) => [-1, n, n + 2, n + 2, n + 2, n],
  m: (n) => [-1, n, n + 2, n + 2, n + 1, n],
  "7": (n) => [-1, n, n + 2, n, n + 2, n],
  m7: (n) => [-1, n, n + 2, n, n + 1, n],
  M7: (n) => [-1, n, n + 2, n + 1, n + 2, n],
  sus2: (n) => [-1, n, n + 2, n + 2, n, n],
  sus4: (n) => [-1, n, n + 2, n + 2, n + 3, n],
  dim: (n) => [-1, n, n + 1, n + 2, n + 1, -1],
  aug: (n) => [-1, n, n + 3, n + 2, n + 2, -1],
  "6": (n) => [-1, n, n + 2, n + 2, n + 2, n + 2],
  m6: (n) => [-1, n, n + 2, n + 2, n + 1, n + 2],
  m7b5: (n) => [-1, n, n + 1, n, n + 1, -1],
  dim7: (n) => [-1, n, n + 1, n + 2, n + 1, n + 2],
  add9: (n) => [-1, n, n + 2, n + 4, n + 2, n],
  "7sus4": (n) => [-1, n, n + 2, n, n + 3, n],
  mM7: (n) => [-1, n, n + 2, n + 1, n + 1, n],
};

const E_FRET: Record<string, number> = {
  C: 8, "C#": 9, D: 10, "D#": 11, E: 0, F: 1, "F#": 2, G: 3, "G#": 4, A: 5, "A#": 6, B: 7,
};
const A_FRET: Record<string, number> = {
  C: 3, "C#": 4, D: 5, "D#": 6, E: 7, F: 8, "F#": 9, G: 10, "G#": 11, A: 0, "A#": 1, B: 2,
};

const OPEN_VOICINGS: Record<string, GuitarVoicing> = {
  C: { frets: [-1, 3, 2, 0, 1, 0], startFret: 0 },
  D: { frets: [-1, -1, 0, 2, 3, 2], startFret: 0 },
  G: { frets: [3, 2, 0, 0, 0, 3], startFret: 0 },
  Dm: { frets: [-1, -1, 0, 2, 3, 1], startFret: 0 },
  Em: { frets: [0, 2, 2, 0, 0, 0], startFret: 0 },
  Am: { frets: [-1, 0, 2, 2, 1, 0], startFret: 0 },
  C7: { frets: [3, 3, 2, 3, 1, 0], startFret: 0 },
  D7: { frets: [-1, -1, 0, 2, 1, 2], startFret: 0 },
  E7: { frets: [0, 2, 0, 1, 0, 0], startFret: 0 },
  G7: { frets: [3, 2, 0, 0, 0, 1], startFret: 0 },
  A7: { frets: [-1, 0, 2, 0, 2, 0], startFret: 0 },
  B7: { frets: [-1, 2, 1, 2, 0, 2], startFret: 0 },
  Dm7: { frets: [-1, -1, 0, 2, 1, 1], startFret: 0 },
  CM7: { frets: [-1, 3, 2, 0, 0, 0], startFret: 0 },
  Em9: { frets: [0, 2, 0, 0, 0, 2], startFret: 0 },
  Gsus4: { frets: [3, 3, 0, 0, 1, 3], startFret: 0 },
  Dsus4: { frets: [-1, -1, 0, 2, 3, 3], startFret: 0 },
  Asus2: { frets: [-1, 0, 2, 2, 0, 0], startFret: 0 },
  Dsus2: { frets: [-1, -1, 0, 2, 3, 0], startFret: 0 },
  Eb: { frets: [-1, -1, 1, 3, 4, 3], startFret: 1 },
};

const SLASH_VOICINGS: Record<string, GuitarVoicing> = {
  "C/E": { frets: [0, 3, 2, 0, 1, 0], startFret: 0 },
  "C/G": { frets: [3, 3, 2, 0, 1, 0], startFret: 0 },
  "D/F#": { frets: [2, 0, 0, 2, 3, 2], startFret: 0 },
  "G/B": { frets: [-1, 2, 0, 0, 0, 3], startFret: 0 },
  "G/F#": { frets: [2, 2, 0, 0, 0, 3], startFret: 0 },
  "Am/E": { frets: [0, 0, 2, 2, 1, 0], startFret: 0 },
  "Am/G": { frets: [3, 0, 2, 2, 1, 0], startFret: 0 },
  "Am/C": { frets: [-1, 3, 2, 2, 1, 0], startFret: 0 },
  "Em/D": { frets: [-1, -1, 0, 0, 0, 0], startFret: 0 },
  "Em/B": { frets: [-1, 2, 2, 0, 0, 0], startFret: 0 },
  "Dm/F": { frets: [1, 0, 0, 2, 3, 1], startFret: 0 },
  "Dm/C": { frets: [-1, 3, 0, 2, 3, 1], startFret: 0 },
  "F/C": { frets: [-1, 3, 3, 2, 1, 1], startFret: 1 },
  "F/A": { frets: [-1, 0, 3, 2, 1, 1], startFret: 0 },
  "Cm/Bb": { frets: [-1, 1, 1, 0, 1, -1], startFret: 0 },
  "Cm/Eb": { frets: [-1, -1, 1, 0, 1, 3], startFret: 0 },
  "Cm/G": { frets: [3, 3, 5, 5, 4, 3], startFret: 3, barre: 3 },
  "Cm/A": { frets: [-1, 0, 1, 0, 1, 3], startFret: 0 },
};

function makeGuitarVoicing(shape: ShapeFn, fret: number): GuitarVoicing {
  const frets = shape(fret);
  const result: GuitarVoicing = { frets, startFret: fret > 0 ? fret : 0 };
  if (fret > 0) result.barre = fret;
  return result;
}

export const CHORD_DIAGRAMS: Record<string, ChordDiagramData> = (() => {
  const dict: Record<string, ChordDiagramData> = {};
  for (let rootIdx = 0; rootIdx < NOTES.length; rootIdx++) {
    const root = NOTES[rootIdx];
    for (const [quality, intervals] of Object.entries(CHORD_INTERVALS)) {
      const name = `${root}${quality}`;
      const keys = intervals.map((iv) => NOTES[(rootIdx + iv) % 12]);
      let guitar: GuitarVoicing | null = null;
      if (OPEN_VOICINGS[name]) {
        guitar = OPEN_VOICINGS[name];
      } else {
        const ef = E_FRET[root];
        const af = A_FRET[root];
        const eShape = E_SHAPES[quality];
        const aShape = A_SHAPES[quality];
        if (eShape && aShape) {
          guitar = ef <= af ? makeGuitarVoicing(eShape, ef) : makeGuitarVoicing(aShape, af);
        } else if (eShape) {
          guitar = makeGuitarVoicing(eShape, ef);
        } else if (aShape) {
          guitar = makeGuitarVoicing(aShape, af);
        }
      }
      const entry: ChordDiagramData = { guitar, keys };
      dict[name] = entry;
      const flat = FLAT_ALIASES[root];
      if (flat) dict[`${flat}${quality}`] = entry;
    }
  }
  return dict;
})();

function getSlashChordGuitar(
  originalData: GuitarVoicing,
  bassNote: string,
  chordName: string,
): GuitarVoicing {
  if (SLASH_VOICINGS[chordName]) return SLASH_VOICINGS[chordName];
  const bass = FLAT_MAP[bassNote] || bassNote;
  const bassIdx = NOTES.indexOf(bass as (typeof NOTES)[number]);
  if (bassIdx === -1) return originalData;

  const bassOnE = (bassIdx - 4 + 12) % 12;
  const bassOnA = (bassIdx - 9 + 12) % 12;
  const frets = originalData.frets.slice();
  let changed = false;

  if (bassOnE === 0) {
    frets[0] = 0;
    changed = true;
  } else if (bassOnA === 0) {
    frets[0] = -1;
    frets[1] = 0;
    changed = true;
  } else if (bassOnA <= 3 && frets[0] === -1) {
    frets[1] = bassOnA;
    changed = true;
  }
  if (!changed) return originalData;

  const playedFrets = frets.filter((f) => f > 0);
  if (playedFrets.length === 0) return { frets, startFret: 0 };

  const minFret = Math.min(...playedFrets);
  const maxFret = Math.max(...playedFrets);
  if (maxFret - minFret > 4) return originalData;

  const startFret = minFret > 3 ? minFret : 0;
  const result: GuitarVoicing = { frets, startFret };
  if (startFret > 0 && frets.filter((f) => f === minFret).length >= 2) {
    result.barre = minFret;
  }
  return result;
}

export function resolveChordDiagram(chordName: string): ChordDiagramData | null {
  if (!chordName) return null;
  const slashIdx = chordName.indexOf("/");
  const baseRaw = slashIdx >= 0 ? chordName.slice(0, slashIdx) : chordName;
  const bassNote = slashIdx >= 0 ? chordName.slice(slashIdx + 1) : null;
  const normalized = baseRaw.replace(/[()]/g, "").replace(/maj7$/, "M7");
  const entry = CHORD_DIAGRAMS[normalized];
  if (!entry) return null;

  let keys = entry.keys;
  let guitar = entry.guitar;
  if (bassNote) {
    const normalizedBass = FLAT_MAP[bassNote] || bassNote;
    if (!keys.includes(normalizedBass) && !keys.includes(bassNote)) {
      keys = [bassNote, ...keys];
    }
    if (guitar) {
      guitar = getSlashChordGuitar(guitar, bassNote, chordName);
    }
  }
  return { guitar, keys };
}

const DIAGRAM_COLORS = {
  primary: "var(--accent-green, #734b34)",
  accent: "var(--accent-coral, #a67458)",
  naturalKey: "var(--bg-hover, #242424)",
  accidentalKey: "var(--bg-black, #000000)",
  accidentalBorder: "var(--text-muted, #727272)",
  background: "var(--bg-black, #000000)",
  muted: "var(--text-muted, #727272)",
  border: "var(--border-subtle, #282828)",
};

export function renderGuitarSVG(data: GuitarVoicing): string {
  const { frets, startFret, barre } = data;
  const w = 120;
  const h = 160;
  const stringSpacing = 18;
  const fretSpacing = 28;
  const startX = 20;
  const startY = 30;
  let svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">`;

  if (startFret > 0) {
    svg += `<text x="${startX - 14}" y="${startY + fretSpacing - 4}" fill="${DIAGRAM_COLORS.muted}" font-size="11" text-anchor="middle">${startFret}</text>`;
  }
  if (startFret === 0) {
    svg += `<rect x="${startX}" y="${startY - 2}" width="${stringSpacing * 5}" height="4" fill="${DIAGRAM_COLORS.primary}" rx="1"/>`;
  }

  for (let f = 0; f <= 4; f++) {
    const y = startY + f * fretSpacing;
    svg += `<line x1="${startX}" y1="${y}" x2="${startX + stringSpacing * 5}" y2="${y}" stroke="${DIAGRAM_COLORS.border}" stroke-width="1"/>`;
  }
  for (let s = 0; s < 6; s++) {
    const x = startX + s * stringSpacing;
    svg += `<line x1="${x}" y1="${startY}" x2="${x}" y2="${startY + fretSpacing * 4}" stroke="${DIAGRAM_COLORS.muted}" stroke-width="1"/>`;
  }

  if (barre) {
    const barreY = startY + fretSpacing * 0.5;
    const barreStrings: number[] = [];
    frets.forEach((f, idx) => {
      if (f === barre) barreStrings.push(idx);
    });
    if (barreStrings.length >= 2) {
      const x1 = startX + barreStrings[0] * stringSpacing;
      const x2 = startX + barreStrings[barreStrings.length - 1] * stringSpacing;
      svg += `<rect x="${x1 - 4}" y="${barreY - 5}" width="${x2 - x1 + 8}" height="10" rx="5" fill="${DIAGRAM_COLORS.primary}"/>`;
    }
  }

  frets.forEach((fret, stringIdx) => {
    const x = startX + stringIdx * stringSpacing;
    if (fret === -1) {
      svg += `<text x="${x}" y="${startY - 8}" fill="${DIAGRAM_COLORS.accent}" font-size="12" text-anchor="middle">x</text>`;
    } else if (fret === 0) {
      svg += `<circle cx="${x}" cy="${startY - 10}" r="4" fill="none" stroke="${DIAGRAM_COLORS.primary}" stroke-width="1.5"/>`;
    } else {
      const relFret = fret - (startFret > 0 ? startFret - 1 : 0);
      const y = startY + (relFret - 0.5) * fretSpacing;
      if (!barre || fret !== barre) {
        svg += `<circle cx="${x}" cy="${y}" r="6" fill="${DIAGRAM_COLORS.primary}"/>`;
      }
    }
  });

  ["E", "A", "D", "G", "B", "e"].forEach((label, idx) => {
    const x = startX + idx * stringSpacing;
    svg += `<text x="${x}" y="${startY + fretSpacing * 4 + 16}" fill="${DIAGRAM_COLORS.muted}" font-size="9" text-anchor="middle">${label}</text>`;
  });

  svg += "</svg>";
  return svg;
}

const WHITE_KEYS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const BLACK_KEY_POSITIONS = [0, 1, 3, 4, 5] as const;
const BLACK_KEY_NOTES = ["C#", "D#", "F#", "G#", "A#"] as const;

export function renderKeyboardSVG(activeKeys: readonly string[]): string {
  const normalizedActive = new Set(activeKeys.map((k) => FLAT_MAP[k] || k));
  const w = 200;
  const h = 90;
  const whiteW = 26;
  const whiteH = 70;
  const blackW = 16;
  const blackH = 44;
  const startX = 8;
  const startY = 10;

  let svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">`;

  WHITE_KEYS.forEach((note, idx) => {
    const x = startX + idx * whiteW;
    const active = normalizedActive.has(note);
    svg += `<rect x="${x}" y="${startY}" width="${whiteW - 1}" height="${whiteH}" rx="2" fill="${active ? DIAGRAM_COLORS.primary : DIAGRAM_COLORS.naturalKey}" stroke="${DIAGRAM_COLORS.border}" stroke-width="1"/>`;
    if (active) {
      svg += `<text x="${x + whiteW / 2 - 0.5}" y="${startY + whiteH - 6}" fill="${DIAGRAM_COLORS.background}" font-size="9" text-anchor="middle" font-weight="600">${note}</text>`;
    }
  });

  BLACK_KEY_POSITIONS.forEach((pos, idx) => {
    const note = BLACK_KEY_NOTES[idx];
    const x = startX + pos * whiteW + whiteW * 0.65;
    const active = normalizedActive.has(note);
    svg += `<rect x="${x}" y="${startY}" width="${blackW}" height="${blackH}" rx="2" fill="${active ? DIAGRAM_COLORS.accent : DIAGRAM_COLORS.accidentalKey}" stroke="${active ? DIAGRAM_COLORS.accent : DIAGRAM_COLORS.accidentalBorder}" stroke-width="1"/>`;
    if (active) {
      svg += `<text x="${x + blackW / 2}" y="${startY + blackH - 5}" fill="${DIAGRAM_COLORS.background}" font-size="7" text-anchor="middle" font-weight="600">${note}</text>`;
    }
  });

  svg += "</svg>";
  return svg;
}
