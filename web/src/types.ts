export interface SaCandidate {
  hz: number;
  score: number;
}

export interface PitchCurve {
  hop_s: number;
  hz: number[];
}

export interface Word {
  id: string;
  line: number;
  text: string;
  roman: string;
  start: number;
  end: number;
  singer: string | null;
}

export interface Note {
  id: string;
  word_id: string | null;
  start: number;
  end: number;
  hz: number;
}

export interface Song {
  version: number;
  id: string;
  title: string;
  duration: number;
  sa_hz: number | null;
  sa_candidates: SaCandidate[];
  curve: PitchCurve;
  words: Word[];
  notes: Note[];
}

export interface SongStatus {
  id: string;
  status: "queued" | "processing" | "done" | "error" | string;
  stage: string;
  progress: number;
  error: string | null;
}

export interface SongSummary {
  id: string;
  title: string;
  duration: number;
  status: string;
}

export type TrackName = "original" | "vocals" | "instrumental";

export interface WordHighlightSpan {
  word: Word;
  highlightEnd: number;
}

export interface LineScreen {
  line: number;
  start: number;
  end: number;
  text: string;
  roman: string;
  words: WordHighlightSpan[];
}
