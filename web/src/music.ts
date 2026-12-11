import type { LineScreen, Note, Song, WordHighlightSpan } from "./types";

export const SARGAM = [
  "Sa",
  "re",
  "Re",
  "ga",
  "Ga",
  "Ma",
  "Ma'",
  "Pa",
  "dha",
  "Dha",
  "ni",
  "Ni",
] as const;

export const WEST = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

export const DEVANAGARI_BASE = [
  "सा",
  "रे",
  "रे",
  "ग",
  "ग",
  "म",
  "म'",
  "प",
  "ध",
  "ध",
  "नि",
  "नि",
] as const;

export const KOMAL_INDICES = new Set([1, 3, 8, 10]);

export function hzToFractionalMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToWestern(midi: number): string {
  const idx = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${WEST[idx]}${octave}`;
}

export interface NoteLabel {
  swara: string;
  devanagari: string;
  komal: boolean;
  octaveOffset: number;
  western: string;
  midi: number;
  stFromSa: number;
}

export function getNoteLabel(hz: number, saHz: number): NoteLabel {
  const saMidi = Math.round(hzToFractionalMidi(saHz));
  const st = Math.round(12 * Math.log2(hz / saHz));
  const midi = saMidi + st;
  const idx = ((st % 12) + 12) % 12;
  const octaveOffset = Math.floor(st / 12);
  return {
    swara: SARGAM[idx],
    devanagari: DEVANAGARI_BASE[idx],
    komal: KOMAL_INDICES.has(idx),
    octaveOffset,
    western: midiToWestern(midi),
    midi,
    stFromSa: st,
  };
}

export function getRowLabel(midi: number, saHz: number): NoteLabel {
  const saMidi = Math.round(hzToFractionalMidi(saHz));
  const st = midi - saMidi;
  const idx = ((st % 12) + 12) % 12;
  const octaveOffset = Math.floor(st / 12);
  return {
    swara: SARGAM[idx],
    devanagari: DEVANAGARI_BASE[idx],
    komal: KOMAL_INDICES.has(idx),
    octaveOffset,
    western: midiToWestern(midi),
    midi,
    stFromSa: st,
  };
}

export function resolveDefaultSaHz(song: Song): number {
  if (song.sa_hz && song.sa_hz > 0) return song.sa_hz;
  if (song.sa_candidates.length > 0 && song.sa_candidates[0].hz > 0) {
    return song.sa_candidates[0].hz;
  }
  return 261.63;
}

export function computePitchRange(song: Song): { minMidi: number; maxMidi: number } {
  const noteMidis: number[] = [];
  for (const n of song.notes) {
    if (n.hz > 0) {
      noteMidis.push(Math.round(hzToFractionalMidi(n.hz)));
    }
  }
  const curveMidis: number[] = [];
  if (noteMidis.length === 0) {
    for (const hz of song.curve.hz) {
      if (hz > 0) {
        curveMidis.push(Math.round(hzToFractionalMidi(hz)));
      }
    }
  }

  const base = noteMidis.length > 0 ? noteMidis : curveMidis;
  if (base.length === 0) {
    return { minMidi: 57, maxMidi: 72 };
  }

  const sorted = [...base].sort((a, b) => a - b);
  let minSung = sorted[0];
  let maxSung = sorted[sorted.length - 1];

  // Ignore only true isolated octave-glitch outliers (> 10 semitones outside core 10%-90% band)
  if (sorted.length >= 8) {
    const coreLo = sorted[Math.floor(sorted.length * 0.1)];
    const coreHi = sorted[Math.ceil(sorted.length * 0.9) - 1];
    const inCore = sorted.filter((m) => m >= coreLo - 10 && m <= coreHi + 10);
    if (inCore.length > 0) {
      minSung = inCore[0];
      maxSung = inCore[inCore.length - 1];
    }
  }

  // Include nearby melodic peaks/excursions (within 2 st of the original note bounds)
  if (noteMidis.length > 0) {
    const origMin = minSung;
    const origMax = maxSung;
    for (const hz of song.curve.hz) {
      if (hz <= 0) continue;
      const cm = Math.round(hzToFractionalMidi(hz));
      if (cm > maxSung && cm <= origMax + 2) maxSung = cm;
      if (cm < minSung && cm >= origMin - 2) minSung = cm;
    }
  }

  return {
    minMidi: minSung - 1,
    maxMidi: maxSung + 1,
  };
}

export function computeWordHighlightSpans(song: Song): WordHighlightSpan[] {
  const words = [...song.words].sort((a, b) => a.start - b.start);
  const { hop_s: hopS, hz } = song.curve;

  return words.map((word, idx) => {
    let highlightEnd = word.end;
    if (idx < words.length - 1 && hopS > 0 && hz.length > 0) {
      const nextWord = words[idx + 1];
      if (nextWord.start > word.end) {
        const startFrame = Math.max(0, Math.floor(word.end / hopS));
        const endFrame = Math.min(hz.length - 1, Math.floor(nextWord.start / hopS));
        let staysVoiced = startFrame <= endFrame;
        for (let f = startFrame; f <= endFrame; f++) {
          if (hz[f] <= 0) {
            staysVoiced = false;
            break;
          }
        }
        if (staysVoiced) {
          highlightEnd = nextWord.start;
        }
      }
    }
    return { word, highlightEnd };
  });
}

export function buildLineScreens(song: Song): LineScreen[] {
  const spans = computeWordHighlightSpans(song);
  if (spans.length === 0) {
    return [
      {
        line: 0,
        start: 0,
        end: Math.max(song.duration, 1),
        text: song.title,
        roman: "",
        words: [],
      },
    ];
  }

  const byLine = new Map<number, WordHighlightSpan[]>();
  for (const span of spans) {
    const arr = byLine.get(span.word.line) ?? [];
    arr.push(span);
    byLine.set(span.word.line, arr);
  }

  const lines = Array.from(byLine.entries()).sort((a, b) => a[0] - b[0]);
  const screens: LineScreen[] = [];

  for (let i = 0; i < lines.length; i++) {
    const [lineNum, lineWords] = lines[i];
    const firstWord = lineWords[0].word;
    const lastSpan = lineWords[lineWords.length - 1];
    const prevEnd = i === 0 ? 0 : screens[i - 1].end;

    let end: number;
    if (i < lines.length - 1) {
      const nextFirst = lines[i + 1][1][0].word;
      const gapMid = 0.5 * (Math.max(lastSpan.word.end, lastSpan.highlightEnd) + nextFirst.start);
      end = Math.min(nextFirst.start - 0.02, Math.max(lastSpan.word.end, gapMid));
      if (end <= firstWord.start) {
        end = nextFirst.start;
      }
    } else {
      end = Math.max(song.duration, lastSpan.word.end + 0.3);
    }

    screens.push({
      line: lineNum,
      start: prevEnd,
      end,
      text: lineWords.map((w) => w.word.text).join(" "),
      roman: lineWords.map((w) => w.word.roman).join(" "),
      words: lineWords,
    });
  }

  return screens;
}

export function findScreenForTime(screens: LineScreen[], timeS: number): LineScreen {
  for (const screen of screens) {
    if (timeS >= screen.start && timeS < screen.end) {
      return screen;
    }
  }
  if (timeS < screens[0].start) return screens[0];
  return screens[screens.length - 1];
}

export interface SongStats {
  swaraCount: number;
  peakNotesPerSec: number;
  spanSemitones: number;
}

export function computeSongStats(song: Song, minMidi: number, maxMidi: number): SongStats {
  const swaraCount = song.notes.length;
  const starts = song.notes.map((n: Note) => n.start).sort((a, b) => a - b);
  let peak = 0;
  let left = 0;
  for (let right = 0; right < starts.length; right++) {
    while (starts[right] - starts[left] > 1.0) {
      left++;
    }
    peak = Math.max(peak, right - left + 1);
  }
  let spanSemitones = Math.max(0, maxMidi - minMidi - 2);
  if (song.notes.length > 0) {
    const midis = song.notes.filter((n) => n.hz > 0).map((n) => Math.round(hzToFractionalMidi(n.hz)));
    if (midis.length > 0) {
      spanSemitones = Math.max(...midis) - Math.min(...midis);
    }
  }
  return {
    swaraCount,
    peakNotesPerSec: peak,
    spanSemitones,
  };
}

export function findActiveNote(notes: Note[], timeS: number): Note | null {
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const isLast = i === notes.length - 1;
    if (timeS >= n.start && (isLast ? timeS <= n.end : timeS < n.end)) {
      return n;
    }
  }
  for (const n of notes) {
    if (timeS >= n.start && timeS <= n.end) {
      return n;
    }
  }
  return null;
}

export function findAdjacentNote(
  notes: Note[],
  timeS: number,
  direction: -1 | 1,
  currentNoteId: string | null = null
): Note | null {
  if (notes.length === 0) return null;
  if (currentNoteId) {
    const idx = notes.findIndex((n) => n.id === currentNoteId);
    if (idx >= 0) {
      const target = Math.max(0, Math.min(notes.length - 1, idx + direction));
      return notes[target];
    }
  }
  if (direction === 1) {
    for (const n of notes) {
      if (n.start > timeS + 0.03) return n;
    }
    return notes[notes.length - 1];
  }
  for (let i = notes.length - 1; i >= 0; i--) {
    if (notes[i].start < timeS - 0.03) return notes[i];
  }
  return notes[0];
}
