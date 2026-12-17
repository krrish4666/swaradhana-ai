import { hzToFractionalMidi } from "./music";
import type { Note } from "./types";

export interface ShapedAnchor {
  id: string;
  start: number;
  end: number;
  dotTime: number;
  targetMidi: number;
  isMurki: boolean;
  hasVibrato: boolean;
  vibCyclesPerSec: number;
  vibAmpSt: number;
  noteId: string | null;
}

export interface PitchSample {
  x: number;
  y: number;
  t: number;
}

export interface ShapedDot {
  id: string;
  x: number;
  y: number;
  t: number;
  start: number;
  end: number;
  targetMidi: number;
  isMurki: boolean;
  noteId: string | null;
}

export interface ShapedCurveResult {
  anchors: ShapedAnchor[];
  dots: ShapedDot[];
  points: PitchSample[];
}

interface FramePoint {
  idx: number;
  t: number;
  midi: number;
}

/**
 * Light 3-frame weighted filter preserving fast 30-50 ms murki turns
 * while suppressing single-frame RMVPE octave/pitch glitches.
 */
function smoothFrameMidi(hz: number[], idx: number, tuningOffsetSt: number): number | null {
  const f0 = hz[idx];
  if (f0 <= 0) return null;
  const center = hzToFractionalMidi(f0) - tuningOffsetSt;
  const weights = [0.22, 0.56, 0.22];
  let wSum = 0;
  let mSum = 0;
  for (let offset = -1; offset <= 1; offset++) {
    const j = idx + offset;
    if (j < 0 || j >= hz.length || hz[j] <= 0) continue;
    const m = hzToFractionalMidi(hz[j]) - tuningOffsetSt;
    if (Math.abs(m - center) > 4.0) continue;
    const w = weights[offset + 1];
    mSum += w * m;
    wSum += w;
  }
  return wSum > 0 ? mSum / wSum : center;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function analyzeVibrato(
  frames: FramePoint[],
  targetMidi: number
): { hasVibrato: boolean; cyclesPerSec: number; ampSt: number } {
  if (frames.length < 24) {
    return { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 };
  }
  const spanS = frames[frames.length - 1].t - frames[0].t;
  if (spanS < 0.24) {
    return { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 };
  }

  // Trim 30 ms entry/exit edges so portamento glides do not masquerade as vibrato
  const trim = Math.min(3, Math.floor(frames.length * 0.15));
  const core = frames.slice(trim, frames.length - trim);
  if (core.length < 18) {
    return { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 };
  }

  const residuals = core.map((f) => f.midi - targetMidi);
  const meanRes = residuals.reduce((a, b) => a + b, 0) / residuals.length;
  const centered = residuals.map((r) => r - meanRes);
  const rms = Math.sqrt(centered.reduce((acc, r) => acc + r * r, 0) / centered.length);

  // Baseless pitch wander / jitter under ~0.13 semitone RMS is drawn flat/straight
  if (rms < 0.13) {
    return { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 };
  }

  let zeroCrossings = 0;
  let prevSign = 0;
  for (const v of centered) {
    if (Math.abs(v) < 0.04) continue;
    const sign = v > 0 ? 1 : -1;
    if (prevSign !== 0 && sign !== prevSign) {
      zeroCrossings += 1;
    }
    prevSign = sign;
  }

  const coreSpan = Math.max(0.05, core[core.length - 1].t - core[0].t);
  const cyclesPerSec = zeroCrossings / (2 * coreSpan);

  // True singing vibrato pulses at ~3.2 to 9.5 Hz with at least 1.5 full cycles
  if (zeroCrossings >= 3 && cyclesPerSec >= 3.2 && cyclesPerSec <= 9.5) {
    return {
      hasVibrato: true,
      cyclesPerSec,
      ampSt: Math.min(0.22, Math.max(0.11, rms * 0.65)),
    };
  }
  return { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 };
}

function findOverlappingNoteId(start: number, end: number, targetMidi: number, notes: Note[], tuningOffsetSt: number): string | null {
  let bestId: string | null = null;
  let bestScore = -1;
  for (const n of notes) {
    const overlap = Math.min(end, n.end) - Math.max(start, n.start);
    if (overlap <= -0.02) continue;
    const nMidi = Math.round(hzToFractionalMidi(n.hz) - tuningOffsetSt);
    const pitchMatch = nMidi === targetMidi ? 1.0 : 0.25;
    const score = Math.max(0.001, overlap) + pitchMatch * 0.05;
    if (score > bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }
  return bestId;
}

/**
 * Segment voiced F0 frames over [startTime, endTime] into intended swara anchors ("punch" targets),
 * capturing rapid murki touches, distinguishing true periodic vibrato from baseless wobble,
 * and representing flat/steady notes cleanly on horizontal grid lines.
 */
export function extractLineAnchors(params: {
  hz: number[];
  hopS: number;
  startTime: number;
  endTime: number;
  saHz: number;
  notes: Note[];
}): ShapedAnchor[] {
  const { hz, hopS, startTime, endTime, saHz, notes } = params;
  if (hz.length === 0 || hopS <= 0 || endTime <= startTime) return [];

  const saFrac = hzToFractionalMidi(saHz);
  const tuningOffsetSt = saFrac - Math.round(saFrac);

  const startIdx = Math.max(0, Math.floor(startTime / hopS));
  const endIdx = Math.min(hz.length - 1, Math.floor(endTime / hopS));

  // 1. Collect contiguous voiced runs
  const runs: FramePoint[][] = [];
  let cur: FramePoint[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const m = smoothFrameMidi(hz, i, tuningOffsetSt);
    if (m === null) {
      if (cur.length > 0) {
        runs.push(cur);
        cur = [];
      }
      continue;
    }
    cur.push({ idx: i, t: i * hopS, midi: m });
  }
  if (cur.length > 0) runs.push(cur);

  interface RawSegment {
    frames: FramePoint[];
    targetMidi: number;
  }
  const rawSegments: RawSegment[] = [];

  // 2. Hysteresis pitch segmentation preserving rapid >=20ms murkis while suppressing micro-wobble
  for (const run of runs) {
    if (run.length < 2) continue;
    let segStart = 0;
    let anchorMidi = Math.round(
      medianOf(run.slice(0, Math.min(4, run.length)).map((f) => f.midi))
    );
    let candStart: number | null = null;
    let candSign = 0;

    let i = 0;
    while (i < run.length) {
      const delta = run[i].midi - anchorMidi;
      const absDelta = Math.abs(delta);

      if (absDelta > 0.72) {
        const sign = delta > 0 ? 1 : -1;
        if (candStart === null || sign !== candSign) {
          candStart = i;
          candSign = sign;
        }
        const candLen = i - candStart + 1;
        // Fast murki leaps (> 1.15 st) confirm in 2 frames (20ms); closer steps require 4 frames (40ms)
        // so baseless vibrato tails around +-0.65 st remain straight on the intended sur line.
        const needed = absDelta > 1.15 ? 2 : 4;
        if (candLen >= needed) {
          const prevFrames = run.slice(segStart, candStart);
          if (prevFrames.length >= 2) {
            rawSegments.push({ frames: prevFrames, targetMidi: anchorMidi });
          }
          segStart = candStart;
          const lookahead = run.slice(segStart, Math.min(run.length, segStart + 4)).map((f) => f.midi);
          anchorMidi = Math.round(medianOf(lookahead));
          candStart = null;
          candSign = 0;
          i = segStart + 1;
          continue;
        }
      } else {
        candStart = null;
        candSign = 0;
      }
      i += 1;
    }

    const tail = run.slice(segStart);
    if (tail.length >= 2) {
      // Refine anchorMidi to the true median of the settled core frames
      const settledMidi = Math.round(medianOf(tail.map((f) => f.midi)));
      rawSegments.push({ frames: tail, targetMidi: settledMidi });
    }
  }

  // Refine targetMidi for sustained segments (>= 60ms) using median of core frames
  for (const seg of rawSegments) {
    if (seg.frames.length >= 6) {
      const core = seg.frames.slice(1, seg.frames.length - 1);
      seg.targetMidi = Math.round(medianOf(core.map((f) => f.midi)));
    }
  }

  // 3. Merge adjacent segments that land on the same targetMidi across a <= 50ms gap
  const merged: RawSegment[] = [];
  for (const seg of rawSegments) {
    if (merged.length === 0) {
      merged.push(seg);
      continue;
    }
    const prev = merged[merged.length - 1];
    const gap = seg.frames[0].t - prev.frames[prev.frames.length - 1].t;
    if (prev.targetMidi === seg.targetMidi && gap <= 0.055) {
      prev.frames = prev.frames.concat(seg.frames);
    } else {
      merged.push(seg);
    }
  }

  // Drop monotonic glide stepping-stones (<= 70 ms passing through pitch toward next target)
  // and ultra-short (< 45 ms) leading/trailing glide artifacts next to a gap.
  const filtered: RawSegment[] = [];
  for (let idx = 0; idx < merged.length; idx++) {
    const seg = merged[idx];
    const dur = seg.frames[seg.frames.length - 1].t - seg.frames[0].t + hopS;
    const prev = idx > 0 ? merged[idx - 1] : null;
    const next = idx < merged.length - 1 ? merged[idx + 1] : null;
    const gapBefore = prev ? seg.frames[0].t - prev.frames[prev.frames.length - 1].t : 1.0;
    const gapAfter = next ? next.frames[0].t - seg.frames[seg.frames.length - 1].t : 1.0;

    if (dur < 0.045 && (gapBefore > 0.04 || gapAfter > 0.04)) {
      continue;
    }
    if (dur <= 0.075 && prev && next && gapBefore <= 0.05 && gapAfter <= 0.05) {
      const isPassingStep =
        (prev.targetMidi < seg.targetMidi && seg.targetMidi < next.targetMidi) ||
        (prev.targetMidi > seg.targetMidi && seg.targetMidi > next.targetMidi);
      if (isPassingStep) continue;
    }
    filtered.push(seg);
  }

  // Re-merge if filtering created consecutive identical targets close in time
  const coalesced: RawSegment[] = [];
  for (const seg of filtered) {
    if (coalesced.length > 0) {
      const prev = coalesced[coalesced.length - 1];
      const gap = seg.frames[0].t - prev.frames[prev.frames.length - 1].t;
      if (prev.targetMidi === seg.targetMidi && gap <= 0.06) {
        prev.frames = prev.frames.concat(seg.frames);
        continue;
      }
    }
    coalesced.push(seg);
  }

  // 4. Convert to ShapedAnchor descriptors
  return coalesced.map((seg, idx) => {
    const start = seg.frames[0].t;
    const end = seg.frames[seg.frames.length - 1].t + hopS;
    const dur = end - start;
    const prevM = idx > 0 ? coalesced[idx - 1].targetMidi : null;
    const nextM = idx < coalesced.length - 1 ? coalesced[idx + 1].targetMidi : null;
    const isTurnaround =
      prevM !== null &&
      nextM !== null &&
      ((seg.targetMidi > prevM && seg.targetMidi > nextM) ||
        (seg.targetMidi < prevM && seg.targetMidi < nextM));
    const isMurki = dur <= 0.16 && (isTurnaround || (prevM !== null && prevM !== seg.targetMidi && dur <= 0.11));

    const vib = isMurki ? { hasVibrato: false, cyclesPerSec: 0, ampSt: 0 } : analyzeVibrato(seg.frames, seg.targetMidi);
    const dotTime = isMurki ? (start + end) / 2 : start + Math.min(0.03, dur * 0.2);

    return {
      id: `a${idx + 1}`,
      start,
      end,
      dotTime,
      targetMidi: seg.targetMidi,
      isMurki,
      hasVibrato: vib.hasVibrato,
      vibCyclesPerSec: vib.cyclesPerSec,
      vibAmpSt: vib.ampSt,
      noteId: findOverlappingNoteId(start, end, seg.targetMidi, notes, tuningOffsetSt),
    };
  });
}

function pushSmoothSCurve(
  points: PitchSample[],
  p0: PitchSample,
  p1: PitchSample
): void {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dt = p1.t - p0.t;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(8, Math.min(28, Math.ceil(dist / 3)));
  for (let s = 1; s < steps; s++) {
    const u = s / steps;
    // Quintic smootherstep for ultra-round C2-continuous inflection curves
    const ease = u * u * u * (u * (u * 6 - 15) + 10);
    points.push({
      x: p0.x + dx * u,
      y: p0.y + dy * ease,
      t: p0.t + dt * u,
    });
  }
}

function sampleGentleResidualSt(
  hz: number[],
  hopS: number,
  t: number,
  targetMidi: number,
  tuningOffsetSt: number
): number {
  if (hz.length === 0 || hopS <= 0) return 0;
  const fIdx = t / hopS;
  const i0 = Math.max(0, Math.min(hz.length - 1, Math.floor(fIdx)));
  const i1 = Math.max(0, Math.min(hz.length - 1, i0 + 1));
  const frac = Math.max(0, Math.min(1, fIdx - i0));
  const m0 = smoothFrameMidi(hz, i0, tuningOffsetSt);
  const m1 = smoothFrameMidi(hz, i1, tuningOffsetSt);
  if (m0 === null && m1 === null) return 0;
  const m = m0 !== null && m1 !== null ? m0 + (m1 - m0) * frac : (m0 ?? m1!);
  const res = m - targetMidi;
  // Softly damp true tiny shimmer to <= 0.10 st while ignoring large boundary transition tails
  if (Math.abs(res) > 0.65) return 0;
  return Math.max(-0.10, Math.min(0.10, res * 0.28));
}

/**
 * Build screen-space polyline points (round S-curve transitions without square steps,
 * subtle living micro-wave on steady notes, delicate ripples for true vibratos,
 * and continuous bridge across rests) plus punch dot coordinates.
 */
export function buildShapedCurve(params: {
  hz: number[];
  hopS: number;
  startTime: number;
  endTime: number;
  saHz: number;
  notes: Note[];
  timeToX: (t: number) => number;
  midiToY: (m: number) => number;
}): ShapedCurveResult {
  const anchors = extractLineAnchors(params);
  const { hz, hopS, startTime, endTime, saHz, timeToX, midiToY } = params;
  if (anchors.length === 0) {
    return { anchors: [], dots: [], points: [] };
  }

  const saFrac = hzToFractionalMidi(saHz);
  const tuningOffsetSt = saFrac - Math.round(saFrac);

  const points: PitchSample[] = [];
  const dots: ShapedDot[] = [];

  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const targetY = midiToY(a.targetMidi);
    const dur = Math.max(0.01, a.end - a.start);
    const dotX = timeToX(a.dotTime);

    const hasPrev = i > 0;
    const prev = hasPrev ? anchors[i - 1] : null;
    const prevConnected = Boolean(
      prev && a.start - prev.end <= 0.12 && prev.targetMidi !== a.targetMidi
    );
    const next = i < anchors.length - 1 ? anchors[i + 1] : null;
    const nextConnected = Boolean(
      next && next.start - a.end <= 0.12 && next.targetMidi !== a.targetMidi
    );

    // Define core horizontal body [bodyStartT, bodyEndT] leaving generous rounded shoulders on joints
    let bodyStartT = a.start;
    let bodyEndT = a.end;
    if (a.isMurki) {
      // Murki peaks/valleys touch tangentially right through dotTime -> smooth rounded bell/U
      bodyStartT = a.dotTime;
      bodyEndT = a.dotTime;
    } else {
      if (prevConnected) {
        bodyStartT = Math.max(a.start, a.dotTime);
      }
      if (nextConnected) {
        const leavePad = Math.min(0.048, Math.max(0.015, (a.end - bodyStartT) * 0.28));
        bodyEndT = Math.max(bodyStartT, a.end - leavePad);
      }
    }

    const bodyStartX = timeToX(bodyStartT);
    const bodyEndX = timeToX(bodyEndT);
    const entryPt: PitchSample = { x: bodyStartX, y: targetY, t: bodyStartT };

    if (prev && points.length > 0) {
      const prevEndPt = points[points.length - 1];
      const gapDt = a.start - prev.end;
      const dx = entryPt.x - prevEndPt.x;

      if (gapDt > 0.12 && dx > 2) {
        // Silence/phrase gap: remain at last anchor pitch, then curve smoothly into next punch
        const glideW = Math.min(
          dx * 0.48,
          Math.max(16, timeToX(prev.end + 0.22) - prevEndPt.x),
          42
        );
        const holdEndX = entryPt.x - glideW;
        const holdEndT = entryPt.t - (entryPt.t - prevEndPt.t) * (glideW / dx);
        const holdPt: PitchSample =
          holdEndX - prevEndPt.x > 1.5
            ? { x: holdEndX, y: prevEndPt.y, t: holdEndT }
            : prevEndPt;
        if (holdPt !== prevEndPt) {
          points.push(holdPt);
        }
        pushSmoothSCurve(points, holdPt, entryPt);
      } else if (dx > 0.5 && prevEndPt.y !== entryPt.y) {
        // Connected jump or murki turn: wide smooth rounded S-curve with horizontal tangents
        pushSmoothSCurve(points, prevEndPt, entryPt);
      }
    }

    dots.push({
      id: a.id,
      x: dotX,
      y: targetY,
      t: a.dotTime,
      start: a.start,
      end: a.end,
      targetMidi: a.targetMidi,
      isMurki: a.isMurki,
      noteId: a.noteId,
    });

    const bodyDur = bodyEndT - bodyStartT;
    const bodyPx = Math.max(0, bodyEndX - bodyStartX);

    if (a.hasVibrato && bodyDur >= 0.22 && bodyPx > 8) {
      // Subtle centered vibrato ripple along the horizontal sur line
      const numSamples = Math.max(12, Math.ceil(bodyPx / 3));
      const ampPx = Math.abs(midiToY(a.targetMidi - a.vibAmpSt) - targetY);
      points.push(entryPt);
      for (let s = 1; s < numSamples; s++) {
        const u = s / numSamples;
        const t = bodyStartT + bodyDur * u;
        const env = Math.sin((Math.PI / 2) * Math.min(1, Math.min(u, 1 - u) * 5));
        const wave = Math.sin(2 * Math.PI * a.vibCyclesPerSec * (t - bodyStartT));
        points.push({
          x: bodyStartX + bodyPx * u,
          y: targetY + ampPx * env * wave,
          t,
        });
      }
      points.push({ x: bodyEndX, y: targetY, t: bodyEndT });
    } else if (!a.isMurki && bodyDur >= 0.14 && bodyPx > 10) {
      // Gentle living wave on sustained holds (stays tightly centered on targetMidi within +-0.12 st)
      const numSamples = Math.max(10, Math.ceil(bodyPx / 3));
      const oneSemitonePx = Math.abs(midiToY(a.targetMidi - 1) - targetY);
      points.push(entryPt);
      for (let s = 1; s < numSamples; s++) {
        const u = s / numSamples;
        const t = bodyStartT + bodyDur * u;
        const env = Math.sin((Math.PI / 2) * Math.min(1, Math.min(u, 1 - u) * 4));
        const realSt = sampleGentleResidualSt(hz, hopS, t, a.targetMidi, tuningOffsetSt);
        const softBreathSt =
          dur >= 0.22 ? 0.055 * Math.sin(2 * Math.PI * 2.6 * (t - bodyStartT)) : 0;
        const totalSt =
          env * Math.max(-0.12, Math.min(0.12, realSt * 0.75 + softBreathSt));
        points.push({
          x: bodyStartX + bodyPx * u,
          y: targetY - totalSt * oneSemitonePx,
          t,
        });
      }
      points.push({ x: bodyEndX, y: targetY, t: bodyEndT });
    } else {
      points.push(entryPt);
      if (bodyPx > 1) {
        points.push({ x: bodyEndX, y: targetY, t: bodyEndT });
      }
    }
  }

  // Hold flat to line end
  const last = points[points.length - 1];
  if (last && last.t < endTime) {
    points.push({ x: timeToX(Math.max(endTime, startTime)), y: last.y, t: endTime });
  }

  return { anchors, dots, points };
}

/**
 * Derive discrete Note entries 1-to-1 from shaped pitch anchors so the progression strip,
 * Y-axis highlights, and loop selection stay exact on rapid murki passages.
 */
export function extractShapedNotes(params: {
  hz: number[];
  hopS: number;
  duration: number;
  saHz: number;
  notes: Note[];
}): Note[] {
  const { hz, hopS, duration, saHz, notes } = params;
  if (hz.length === 0 || hopS <= 0 || duration <= 0) return notes;

  const anchors = extractLineAnchors({
    hz,
    hopS,
    startTime: 0,
    endTime: duration,
    saHz,
    notes,
  });
  if (anchors.length === 0) return notes;

  const saFrac = hzToFractionalMidi(saHz);
  const clampedOffset = Math.max(-0.49, Math.min(0.49, saFrac - Math.round(saFrac)));
  const noteById = new Map(notes.map((n) => [n.id, n]));

  return anchors.map((a) => {
    const start = Number(a.start.toFixed(3));
    const end = Number(Math.max(start + 0.001, a.end).toFixed(3));
    const hzVal = Number((440 * Math.pow(2, (a.targetMidi + clampedOffset - 69) / 12)).toFixed(2));
    return {
      id: a.id,
      word_id: a.noteId ? noteById.get(a.noteId)?.word_id ?? null : null,
      start,
      end,
      hz: hzVal,
    };
  });
}
