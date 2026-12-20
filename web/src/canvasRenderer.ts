import {
  findActiveNote,
  findScreenForTime,
  getNoteLabel,
  getRowLabel,
  hzToFractionalMidi,
} from "./music";
import { buildShapedCurve, type PitchSample, type ShapedCurveResult } from "./pitchShape";
import type { LineScreen, Note, Song } from "./types";

export const HEADER_H = 50;
export const SWARA_STRIP_H = 60;
export const WORD_BAND_H = 28;
export const FOOTER_H = 26;

export const ROW_HEIGHT = 32;
export const AXIS_TOP_PAD = 48;
export const AXIS_BOTTOM_PAD = 48;
export const Y_AXIS_WIDTH = 64;

export const ROW_H = ROW_HEIGHT;
export const Y_AXIS_PADDING = AXIS_TOP_PAD;
export const LEFT_AXIS_W = Y_AXIS_WIDTH;
export const RIGHT_AXIS_W = Y_AXIS_WIDTH;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NoteHitBox extends Rect {
  note: Note;
}

export interface RenderTelemetry {
  audioTime: number;
  drawnTime: number;
  line: number;
  lineText: string;
  activeWordId: string | null;
  activeWordText: string | null;
  activeNoteId: string | null;
  activeNoteHz: number | null;
  lastDrawnFrameIdx: number;
  rowHeightPx: number;
  passedMidis: number[];
  noteHitBoxes: NoteHitBox[];
}

export interface TimeRange {
  start: number;
  end: number;
}

export interface RenderParams {
  width: number;
  height: number;
  song: Song;
  displayNotes?: Note[];
  screens: LineScreen[];
  minMidi: number;
  maxMidi: number;
  saHz: number;
  currentTime: number;
  showFullLine: boolean;
  showPitchCurve: boolean;
  loopNoteId: string | null;
  loopRegion?: TimeRange | null;
  dragSelection?: TimeRange | null;
  pixelsPerSecond: number;
  scrollLeft: number;
  scrollTop: number;
  theme: "light" | "dark";
}

function rectsOverlap(a: Rect, b: Rect, pad = 6): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

interface CurvePoint {
  x: number;
  y: number;
  t: number;
}

function rectIntersectsCurve(
  rect: Rect,
  segments: CurvePoint[][],
  padX = 5,
  padY = 5
): boolean {
  const rx1 = rect.x - padX;
  const rx2 = rect.x + rect.w + padX;
  const ry1 = rect.y - padY;
  const ry2 = rect.y + rect.h + padY;

  for (const seg of segments) {
    for (let i = 0; i < seg.length; i++) {
      const p1 = seg[i];
      if (p1.x >= rx1 && p1.x <= rx2 && p1.y >= ry1 && p1.y <= ry2) {
        return true;
      }
      if (i + 1 < seg.length) {
        const p2 = seg[i + 1];
        const segMinX = Math.min(p1.x, p2.x);
        const segMaxX = Math.max(p1.x, p2.x);
        const segMinY = Math.min(p1.y, p2.y);
        const segMaxY = Math.max(p1.y, p2.y);
        if (segMaxX < rx1 || segMinX > rx2 || segMaxY < ry1 || segMinY > ry2) {
          continue;
        }
        const steps = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 6));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const sx = p1.x + (p2.x - p1.x) * t;
          const sy = p1.y + (p2.y - p1.y) * t;
          if (sx >= rx1 && sx <= rx2 && sy >= ry1 && sy <= ry2) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

export function computeCanvasHeight(
  availableHeight: number,
  minMidi: number,
  maxMidi: number
): number {
  const rows = Math.max(1, maxMidi - minMidi + 1);
  const minNeeded = HEADER_H + SWARA_STRIP_H + WORD_BAND_H + FOOTER_H + rows * ROW_HEIGHT + AXIS_TOP_PAD + AXIS_BOTTOM_PAD;
  return Math.max(availableHeight, minNeeded);
}

export function renderVisualizerFrame(
  ctx: CanvasRenderingContext2D,
  params: RenderParams
): RenderTelemetry {
  const {
    width: W,
    height: H,
    song,
    displayNotes,
    screens,
    minMidi,
    maxMidi,
    saHz,
    currentTime,
    showFullLine,
    showPitchCurve,
    loopNoteId,
    loopRegion,
    dragSelection,
    pixelsPerSecond,
    scrollLeft,
    scrollTop,
    theme,
  } = params;

  const isDark = theme === "dark";

  // Theme-aware color palette
  const BG = isDark ? "#14100c" : "#faf7f2";
  const HEADER_BG = isDark ? "rgba(20, 16, 12, 0.92)" : "rgba(250, 247, 242, 0.92)";
  const HEADER_LINE = isDark ? "rgba(217, 195, 169, 0.2)" : "rgba(115, 75, 52, 0.14)";
  const LINE_TEXT = isDark ? "#d9c3a9" : "#38bdf8";
  const SCREEN_TEXT = isDark ? "#e8dccf" : "#1a120c";
  const ROW_ACTIVE_BG = isDark ? "rgba(217, 195, 169, 0.12)" : "rgba(251, 113, 133, 0.07)";
  const ROW_ACTIVE_LINE = isDark ? "rgba(217, 195, 169, 0.5)" : "rgba(251, 113, 133, 0.45)";
  const ROW_SA_BG = isDark ? "rgba(217, 195, 169, 0.08)" : "rgba(250, 204, 21, 0.035)";
  const ROW_SA_LINE = isDark ? "rgba(217, 195, 169, 0.3)" : "rgba(250, 204, 21, 0.25)";
  const ROW_PA_LINE = isDark ? "rgba(217, 195, 169, 0.25)" : "rgba(56, 189, 248, 0.14)";
  const ROW_DEFAULT_LINE = isDark ? "rgba(217, 195, 169, 0.12)" : "rgba(148, 163, 184, 0.07)";
  const NOTE_LINE_DEFAULT = isDark ? "rgba(217, 195, 169, 0.45)" : "rgba(115, 75, 52, 0.45)";
  const NOTE_LINE_ACTIVE = isDark ? "#d9c3a9" : "#734b34";
  const NOTE_LINE_LOOPED = isDark ? "#facc15" : "#facc15";
  const NOTE_LINE_FUTURE = isDark ? "rgba(217, 195, 169, 0.35)" : "rgba(148, 163, 184, 0.35)";
  const CURVE_PAST = isDark ? "#d9c3a9" : "#fb7185";
  const CURVE_PAST_GLOW = isDark ? "rgba(217, 195, 169, 0.42)" : "rgba(251, 113, 133, 0.42)";
  const CURVE_FUTURE = isDark ? "rgba(217, 195, 169, 0.28)" : "rgba(148, 163, 184, 0.28)";
  const DOT_BG_DEFAULT = isDark ? "#d9c3a9" : "#080b12";
  const DOT_BG_ACTIVE = isDark ? "#ffffff" : "#ffffff";
  const DOT_BG_REACHED = isDark ? "#e8dccf" : "#f8fafc";
  const DOT_BG_EMPTY = isDark ? "#2d2016" : "#0f172a";
  const DOT_STROKE_ACTIVE = isDark ? "#734b34" : "#fb7185";
  const DOT_STROKE_REACHED = isDark ? "#d9c3a9" : "#fb7185";
  const DOT_STROKE_EMPTY = isDark ? "rgba(217, 195, 169, 0.72)" : "rgba(148, 163, 184, 0.72)";
  const LABEL_ACTIVE = isDark ? "#d9c3a9" : "#5a3a27";
  const LABEL_LOOPED = isDark ? "#facc15" : "#facc15";
  const LABEL_FUTURE = isDark ? "#b8a48e" : "#64748b";
  const LABEL_DEFAULT = isDark ? "#e8dccf" : "#734b34";
  const PLAYHEAD_LINE = isDark ? "rgba(217, 195, 169, 0.25)" : "rgba(248, 250, 252, 0.16)";
  const PLAYHEAD_POINT = isDark ? "#d9c3a9" : "#fda4af";
  const PLAYHEAD_POINT_SHADOW = isDark ? "rgba(217, 195, 169, 0.85)" : "rgba(251, 113, 133, 0.85)";
  const BAND_BADGE_BG = isDark ? "rgba(20, 16, 12, 0.88)" : "rgba(8, 13, 20, 0.88)";
  const BAND_BADGE_TEXT = isDark ? "#d9c3a9" : "#dcfce7";
  const BAND_BADGE_STROKE_ACTIVE = isDark ? "rgba(217, 195, 169, 0.8)" : "rgba(74, 222, 128, 0.8)";
  const BAND_BADGE_STROKE_IDLE = isDark ? "rgba(217, 195, 169, 0.75)" : "rgba(29, 185, 84, 0.75)";

  const plotLeft = Y_AXIS_WIDTH;
  const plotRight = W - Y_AXIS_WIDTH;
  const footerTop = H - FOOTER_H;
  const wordBandTop = footerTop - WORD_BAND_H;
  const swaraStripTop = wordBandTop - SWARA_STRIP_H;
  const plotBottom = swaraStripTop;
  const plotW = Math.max(100, plotRight - plotLeft);

  const rows = Math.max(1, maxMidi - minMidi + 1);
  const rowH = ROW_HEIGHT;
  const plotH = rows * rowH;
  const plotTop = AXIS_TOP_PAD;

  const songDuration = song.duration;

  const timeToX = (t: number) => plotLeft + t * pixelsPerSecond - scrollLeft;
  const midiToY = (m: number) =>
    plotTop + (maxMidi - m + 0.5) * ROW_HEIGHT - scrollTop;

  const screen = findScreenForTime(screens, currentTime);

  const effectiveNotes = displayNotes ?? song.notes;
  const activeNote = findActiveNote(effectiveNotes, currentTime);
  const activeMidi =
    activeNote && activeNote.hz > 0 ? Math.round(hzToFractionalMidi(activeNote.hz)) : null;

  const drawCutoff = showFullLine ? songDuration : Math.min(currentTime, songDuration);
  const lineNotes = effectiveNotes.filter(
    (n: Note) => n.end >= 0 && n.start <= songDuration
  );
  const visibleNotes = lineNotes.filter((n: Note) => n.start <= drawCutoff);

  const { hop_s: hopS, hz } = song.curve;

  const shapedCurve: ShapedCurveResult = buildShapedCurve({
    hz,
    hopS,
    startTime: 0,
    endTime: songDuration,
    saHz,
    notes: song.notes,
    timeToX,
    midiToY,
  });

  const passedMidisSet = new Set<number>();
  for (const anchor of shapedCurve.anchors) {
    if (anchor.dotTime <= currentTime && anchor.targetMidi >= minMidi && anchor.targetMidi <= maxMidi) {
      passedMidisSet.add(anchor.targetMidi);
    }
  }
  for (const n of lineNotes) {
    if (n.start <= currentTime && n.hz > 0) {
      const m = Math.round(hzToFractionalMidi(n.hz));
      if (m >= minMidi && m <= maxMidi) {
        passedMidisSet.add(m);
      }
    }
  }

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  for (let midi = minMidi; midi <= maxMidi; midi++) {
    const y = midiToY(midi);
    const label = getRowLabel(midi, saHz);
    const isSa = label.swara === "Sa";
    const isPa = label.swara === "Pa";
    const isActiveRow = activeMidi === midi;

    if (y < plotTop - rowH || y > plotBottom + rowH) continue;

    if (isActiveRow) {
      ctx.fillStyle = ROW_ACTIVE_BG;
      ctx.fillRect(plotLeft, y - rowH / 2, plotW, rowH);
    } else if (isSa) {
      ctx.fillStyle = ROW_SA_BG;
      ctx.fillRect(plotLeft, y - rowH / 2, plotW, rowH);
    }

    ctx.strokeStyle = isActiveRow
      ? ROW_ACTIVE_LINE
      : isSa
      ? ROW_SA_LINE
      : isPa
      ? ROW_PA_LINE
      : ROW_DEFAULT_LINE;
    ctx.lineWidth = isActiveRow ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
  }

  ctx.fillStyle = HEADER_BG;
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.strokeStyle = HEADER_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, HEADER_H);
  ctx.lineTo(W, HEADER_H);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = LINE_TEXT;
  ctx.font = "700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(`LINE ${screen.line + 1} / ${screens.length}  ·  ${song.title.toUpperCase()}`, plotLeft, 15);

  ctx.fillStyle = SCREEN_TEXT;
  ctx.font = '700 20px "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif';
  ctx.fillText(screen.text, plotLeft, 36, plotW);

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeft, AXIS_TOP_PAD, plotW, plotH);
  ctx.clip();

  const bandTop = AXIS_TOP_PAD;
  const bandBottom = Math.min(H, Math.max(plotBottom, AXIS_TOP_PAD + plotH));
  const bandHeight = Math.max(0, bandBottom - bandTop);

  const activeBand = dragSelection ?? loopRegion ?? null;
  if (activeBand && bandHeight > 0 && activeBand.end > activeBand.start) {
    const bx1 = timeToX(activeBand.start);
    const bx2 = timeToX(activeBand.end);
    if (bx2 >= plotLeft && bx1 <= plotRight) {
      const drawX1 = Math.max(plotLeft, bx1);
      const drawX2 = Math.min(plotRight, bx2);
      if (drawX2 > drawX1) {
        ctx.fillStyle = dragSelection
          ? isDark
            ? "rgba(29, 185, 84, 0.25)"
            : "rgba(29, 185, 84, 0.2)"
          : isDark
          ? "rgba(29, 185, 84, 0.15)"
          : "rgba(29, 185, 84, 0.12)";
      }
    }
  }

  const noteHitBoxes: NoteHitBox[] = [];

  for (const n of visibleNotes) {
    const nStart = Math.max(0, n.start);
    const nEnd = Math.min(drawCutoff, n.end);
    if (nEnd <= nStart) continue;

    const x1 = timeToX(nStart);
    const x2 = timeToX(nEnd);
    const y = midiToY(Math.round(hzToFractionalMidi(n.hz)));
    const isActive = activeNote?.id === n.id;
    const isLooped = loopNoteId === n.id;
    const isFuture = n.start > currentTime;

    if (x2 < plotLeft || x1 > plotRight) continue;

    noteHitBoxes.push({
      x: x1 - 4,
      y: y - Math.max(14, rowH * 0.45),
      w: Math.max(16, x2 - x1 + 8),
      h: Math.max(28, rowH * 0.9),
      note: n,
    });

    if (!showPitchCurve) {
      ctx.strokeStyle = isActive
        ? NOTE_LINE_ACTIVE
        : isLooped
        ? NOTE_LINE_LOOPED
        : isFuture
        ? NOTE_LINE_FUTURE
        : NOTE_LINE_DEFAULT;
      ctx.lineWidth = isActive ? 4 : 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.max(x1 + 4, x2), y);
      ctx.stroke();
    } else if (isLooped) {
      ctx.strokeStyle = NOTE_LINE_LOOPED;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.max(x1 + 4, x2), y);
      ctx.stroke();
    }
  }

  let lastDrawnFrameIdx = -1;
  let playheadPoint: CurvePoint | null = null;
  const drawnSegments: CurvePoint[][] = [];

  if (showPitchCurve && shapedCurve.points.length > 0) {
    const fullContinuousCurve: PitchSample[] = shapedCurve.points;

    const pastPoints: CurvePoint[] = [];
    const futurePoints: CurvePoint[] = [];
    const playCutoffT = Math.min(currentTime, songDuration);

    for (let k = 0; k < fullContinuousCurve.length; k++) {
      const pt = fullContinuousCurve[k];
      if (pt.t <= playCutoffT) {
        pastPoints.push(pt);
      } else {
        if (pastPoints.length > 0 && futurePoints.length === 0) {
          const prev = pastPoints[pastPoints.length - 1];
          const span = pt.t - prev.t;
          if (span > 1e-6 && playCutoffT > prev.t) {
            const frac = (playCutoffT - prev.t) / span;
            const interp: CurvePoint = {
              x: prev.x + (pt.x - prev.x) * frac,
              y: prev.y + (pt.y - prev.y) * frac,
              t: playCutoffT,
            };
            pastPoints.push(interp);
            futurePoints.push(interp);
          } else {
            futurePoints.push(prev);
          }
        }
        futurePoints.push(pt);
      }
    }

    const strokePolyline = (pts: CurvePoint[], stroke: string, glow: boolean) => {
      if (pts.length < 2) return;
      ctx.save();
      if (glow) {
        ctx.shadowColor = CURVE_PAST_GLOW;
        ctx.shadowBlur = 9;
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let k = 0; k < pts.length; k++) {
        if (k === 0) ctx.moveTo(pts[k].x, pts[k].y);
        else ctx.lineTo(pts[k].x, pts[k].y);
      }
      ctx.stroke();
      ctx.restore();
    };

    if (showFullLine && futurePoints.length >= 2) {
      drawnSegments.push(futurePoints);
      strokePolyline(futurePoints, CURVE_FUTURE, false);
    }
    if (pastPoints.length >= 2) {
      drawnSegments.push(pastPoints);
      strokePolyline(pastPoints, CURVE_PAST, true);
    }
    if (pastPoints.length > 0) {
      playheadPoint = pastPoints[pastPoints.length - 1];
    }

    const noteById = new Map(lineNotes.map((n) => [n.id, n]));
    for (const dot of shapedCurve.dots) {
      const isReached = dot.t <= currentTime + 0.005;
      if (!showFullLine && !isReached) continue;

      const isActiveDot =
        currentTime >= dot.start - 0.03 && currentTime <= dot.end + 0.03;
      const linkedNote =
        noteById.get(dot.id) ?? (dot.noteId ? noteById.get(dot.noteId) : undefined);
      const isLoopedDot = linkedNote !== undefined && loopNoteId === linkedNote.id;

      if (linkedNote) {
        noteHitBoxes.push({
          x: dot.x - 9,
          y: dot.y - 9,
          w: 18,
          h: 18,
          note: linkedNote,
        });
      }

      const r = isActiveDot || isLoopedDot
        ? dot.isMurki
          ? 5.6
          : 6.6
        : isReached
        ? dot.isMurki
          ? 4.3
          : 5.2
        : dot.isMurki
          ? 3.3
          : 4.0;

      ctx.save();
      if (isActiveDot || isLoopedDot) {
        ctx.shadowColor = isLoopedDot
          ? "rgba(250, 204, 21, 0.9)"
          : "rgba(251, 113, 133, 0.95)";
        ctx.shadowBlur = 12;
      }

      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r + 1.6, 0, Math.PI * 2);
      ctx.fillStyle = DOT_BG_DEFAULT;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2);
      if (isLoopedDot) {
        ctx.fillStyle = NOTE_LINE_LOOPED;
      } else if (isActiveDot) {
        ctx.fillStyle = DOT_BG_ACTIVE;
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = DOT_STROKE_ACTIVE;
      } else if (isReached) {
        ctx.fillStyle = DOT_BG_REACHED;
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = DOT_STROKE_REACHED;
      } else {
        ctx.fillStyle = DOT_BG_EMPTY;
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = DOT_STROKE_EMPTY;
      }
      ctx.fill();
      if (!isLoopedDot) {
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  for (let i = Math.min(hz.length - 1, Math.floor(currentTime / hopS)); i >= 0; i--) {
    if (hz[i] > 0) {
      lastDrawnFrameIdx = i;
      break;
    }
  }

  const placedGraphLabels: Rect[] = [];
  if (showPitchCurve) {
    for (const dot of shapedCurve.dots) {
      if (showFullLine || dot.t <= currentTime + 0.005) {
        placedGraphLabels.push({ x: dot.x - 6, y: dot.y - 6, w: 12, h: 12 });
      }
    }
  }

  interface LabelTarget {
    start: number;
    end: number;
    dotT: number;
    midi: number;
    swaraLabel: string;
    isActive: boolean;
    isLooped: boolean;
    isFuture: boolean;
    note: Note | null;
  }

  const labelTargets: LabelTarget[] = [];
  if (showPitchCurve && shapedCurve.anchors.length > 0) {
    const noteById = new Map(lineNotes.map((n) => [n.id, n]));
    for (let idx = 0; idx < shapedCurve.anchors.length; idx++) {
      const a = shapedCurve.anchors[idx];
      if (!showFullLine && a.start > drawCutoff) continue;
      const prev = idx > 0 ? shapedCurve.anchors[idx - 1] : null;
      if (prev && prev.targetMidi === a.targetMidi && a.start - prev.end < 0.08) continue;

      const nl = getRowLabel(a.targetMidi, saHz);
      const swaraLabel =
        nl.octaveOffset > 0 ? `${nl.swara}'` : nl.octaveOffset < 0 ? `.${nl.swara}` : nl.swara;
      const linkedNote =
        noteById.get(a.id) ?? (a.noteId ? noteById.get(a.noteId) : undefined) ?? null;
      labelTargets.push({
        start: Math.max(0, a.start),
        end: Math.min(drawCutoff, Math.max(a.start + 0.02, a.end)),
        dotT: a.dotTime,
        midi: a.targetMidi,
        swaraLabel,
        isActive: currentTime >= a.start - 0.03 && currentTime <= a.end + 0.03,
        isLooped: linkedNote !== null && loopNoteId === linkedNote.id,
        isFuture: a.dotTime > currentTime + 0.005,
        note: linkedNote,
      });
    }
  } else {
    for (const n of visibleNotes) {
      const nStart = Math.max(0, n.start);
      const nEnd = Math.min(drawCutoff, n.end);
      if (nEnd <= nStart) continue;
      const nl = getNoteLabel(n.hz, saHz);
      const swaraLabel =
        nl.octaveOffset > 0 ? `${nl.swara}'` : nl.octaveOffset < 0 ? `.${nl.swara}` : nl.swara;
      labelTargets.push({
        start: nStart,
        end: nEnd,
        dotT: nStart,
        midi: nl.midi,
        swaraLabel,
        isActive: activeNote?.id === n.id,
        isLooped: loopNoteId === n.id,
        isFuture: n.start > currentTime,
        note: n,
      });
    }
  }

  for (const lt of labelTargets) {
    const x1 = timeToX(lt.start);
    const x2 = timeToX(lt.end);
    const cx = lt.end - lt.start <= 0.14 ? timeToX(lt.dotT) : (x1 + x2) / 2;
    const noteY = midiToY(lt.midi);
    const labelText = lt.swaraLabel;

    if (cx < plotLeft - 50 || cx > plotRight + 50) continue;

    let localMinY = noteY;
    let localMaxY = noteY;
    for (const seg of drawnSegments) {
      for (const pt of seg) {
        if (pt.x >= x1 - 4 && pt.x <= x2 + 4) {
          if (pt.y < localMinY) localMinY = pt.y;
          if (pt.y > localMaxY) localMaxY = pt.y;
        }
      }
    }

    let chosenRect: Rect | null = null;
    let chosenFontPx = 15;

    for (const fontPx of [15, 13, 11]) {
      ctx.font = `700 ${fontPx}px system-ui, -apple-system, sans-serif`;
      const tw = ctx.measureText(labelText).width;
      const lw = tw + 4;
      const lh = fontPx + 2;

      const xCandidates = [
        cx - lw / 2,
        cx - lw / 2 - 8,
        cx - lw / 2 + 8,
        x1,
        x2 - lw,
      ];
      const yCandidates = [
        noteY - lh - 9,
        noteY + 9,
        localMinY - lh - 7,
        localMaxY + 7,
        noteY - lh - 22,
        noteY + 22,
      ];

      for (const rawY of yCandidates) {
        if (rawY < AXIS_TOP_PAD + 2 || rawY + lh > plotBottom - 2) continue;
        for (const rawX of xCandidates) {
          const lx = Math.min(plotRight - lw - 2, Math.max(plotLeft + 2, rawX));
          const cand: Rect = { x: lx, y: rawY, w: lw, h: lh };
          if (
            !placedGraphLabels.some((r) => rectsOverlap(cand, r, 3)) &&
            !rectIntersectsCurve(cand, drawnSegments, 4, 4)
          ) {
            chosenRect = cand;
            chosenFontPx = fontPx;
            break;
          }
        }
        if (chosenRect) break;
      }
      if (chosenRect) break;
    }

    if (!chosenRect) continue;

    placedGraphLabels.push(chosenRect);
    if (lt.note) {
      noteHitBoxes.push({ ...chosenRect, note: lt.note });
    }

    ctx.font = `700 ${chosenFontPx}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = lt.isActive
      ? LABEL_ACTIVE
      : lt.isLooped
      ? LABEL_LOOPED
      : lt.isFuture
      ? LABEL_FUTURE
      : LABEL_DEFAULT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      labelText,
      chosenRect.x + chosenRect.w / 2,
      chosenRect.y + chosenRect.h / 2
    );
  }

  if (activeBand && bandHeight > 0 && activeBand.end > activeBand.start) {
    const bx1 = timeToX(activeBand.start);
    const bx2 = timeToX(activeBand.end);
    if (bx2 >= plotLeft && bx1 <= plotRight) {
      const isDragging = Boolean(dragSelection);
      const edgeColor = isDragging ? "#4ade80" : "#1db954";
      ctx.save();
      ctx.strokeStyle = edgeColor;
      ctx.lineWidth = isDragging ? 2 : 1.75;
      if (isDragging) {
        ctx.setLineDash([5, 4]);
      }

      for (const edgeX of [bx1, bx2]) {
        if (edgeX >= plotLeft - 2 && edgeX <= plotRight + 2) {
          ctx.beginPath();
          ctx.moveTo(edgeX, bandTop);
          ctx.lineTo(edgeX, bandBottom);
          ctx.stroke();

          if (!isDragging) {
            ctx.fillStyle = edgeColor;
            ctx.fillRect(edgeX - 2.5, bandTop + Math.min(36, bandHeight * 0.15), 5, 18);
          }
        }
      }
      ctx.setLineDash([]);

      const spanSec = activeBand.end - activeBand.start;
      const badgeText = `${activeBand.start.toFixed(2)}s – ${activeBand.end.toFixed(2)}s (${spanSec.toFixed(2)}s)`;
      ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      const textW = ctx.measureText(badgeText).width;
      const pillW = textW + 14;
      const pillH = 20;
      const rawPillX = Math.max(bx1, plotLeft + 6);
      const pillX = Math.min(plotRight - pillW - 6, Math.max(plotLeft + 6, rawPillX + 6));
      const pillY = bandTop + 8;

      ctx.fillStyle = BAND_BADGE_BG;
      ctx.strokeStyle = isDragging ? BAND_BADGE_STROKE_ACTIVE : BAND_BADGE_STROKE_IDLE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = BAND_BADGE_TEXT;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, pillX + 7, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }
  }

  const playT = Math.max(0, Math.min(currentTime, songDuration));
  const playX = timeToX(playT);
  ctx.strokeStyle = PLAYHEAD_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(playX, AXIS_TOP_PAD);
  ctx.lineTo(playX, plotBottom);
  ctx.stroke();

  if (playheadPoint) {
    ctx.save();
    ctx.shadowColor = PLAYHEAD_POINT_SHADOW;
    ctx.shadowBlur = 12;
    ctx.fillStyle = PLAYHEAD_POINT;
    ctx.beginPath();
    ctx.arc(playheadPoint.x, playheadPoint.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  return {
    audioTime: currentTime,
    drawnTime: Math.min(currentTime, songDuration),
    line: screen.line,
    lineText: screen.text,
    activeWordId: null,
    activeWordText: null,
    activeNoteId: activeNote?.id ?? null,
    activeNoteHz: activeNote?.hz ?? null,
    lastDrawnFrameIdx,
    rowHeightPx: rowH,
    passedMidis: Array.from(passedMidisSet).sort((a, b) => a - b),
    noteHitBoxes,
  };
}