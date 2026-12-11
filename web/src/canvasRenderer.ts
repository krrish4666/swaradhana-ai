import {
  computeSongStats,
  findActiveNote,
  findScreenForTime,
  getNoteLabel,
  getRowLabel,
  hzToFractionalMidi,
  midiToWestern,
} from "./music";
import { buildShapedCurve, type PitchSample, type ShapedCurveResult } from "./pitchShape";
import type { LineScreen, Note, Song, Word } from "./types";

export const HEADER_H = 50;
export const SWARA_STRIP_H = 60;
export const WORD_BAND_H = 28;
export const FOOTER_H = 26;
export const LEFT_AXIS_W = 84;
export const RIGHT_AXIS_W = 84;
export const MIN_ROW_H = 28;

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

export interface RenderParams {
  width: number;
  height: number;
  song: Song;
  screens: LineScreen[];
  minMidi: number;
  maxMidi: number;
  saHz: number;
  currentTime: number;
  showFullLine: boolean;
  showPitchCurve: boolean;
  loopNoteId: string | null;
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
        // Sample along the connecting segment to catch steep vertical jumps passing through rect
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

function drawDevanagariSwara(
  ctx: CanvasRenderingContext2D,
  text: string,
  komal: boolean,
  octaveOffset: number,
  cx: number,
  cy: number,
  fontPx: number,
  color: string,
  bold = false
): void {
  ctx.font = `${bold ? "700" : "600"} ${fontPx}px "Noto Sans Devanagari", "Nirmala UI", sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy);

  if (komal) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, fontPx * 0.09);
    const halfW = Math.max(8, fontPx * 0.48);
    ctx.beginPath();
    ctx.moveTo(cx - halfW, cy + fontPx * 0.54);
    ctx.lineTo(cx + halfW, cy + fontPx * 0.54);
    ctx.stroke();
  }

  if (octaveOffset !== 0) {
    const dotCount = Math.min(2, Math.abs(octaveOffset));
    const dotY =
      octaveOffset > 0
        ? cy - fontPx * 0.58
        : cy + fontPx * (komal ? 0.72 : 0.58);
    ctx.fillStyle = color;
    for (let d = 0; d < dotCount; d++) {
      const dx = dotCount === 1 ? 0 : d === 0 ? -4 : 4;
      ctx.beginPath();
      ctx.arc(cx + dx, dotY, Math.max(1.8, fontPx * 0.1), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function computeCanvasHeight(
  availableHeight: number,
  minMidi: number,
  maxMidi: number
): number {
  const rows = Math.max(1, maxMidi - minMidi + 1);
  const minNeeded = HEADER_H + SWARA_STRIP_H + WORD_BAND_H + FOOTER_H + rows * MIN_ROW_H;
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
    screens,
    minMidi,
    maxMidi,
    saHz,
    currentTime,
    showFullLine,
    showPitchCurve,
    loopNoteId,
  } = params;

  const plotLeft = LEFT_AXIS_W;
  const plotRight = W - RIGHT_AXIS_W;
  const plotTop = HEADER_H;
  const footerTop = H - FOOTER_H;
  const wordBandTop = footerTop - WORD_BAND_H;
  const swaraStripTop = wordBandTop - SWARA_STRIP_H;
  const plotBottom = swaraStripTop;
  const plotW = Math.max(100, plotRight - plotLeft);
  const plotH = Math.max(100, plotBottom - plotTop);

  const screen = findScreenForTime(screens, currentTime);
  const spanTime = Math.max(0.2, screen.end - screen.start);
  const rows = Math.max(1, maxMidi - minMidi + 1);
  const rowH = plotH / rows;

  const timeToX = (t: number) => plotLeft + ((t - screen.start) / spanTime) * plotW;
  const midiToY = (m: number) =>
    plotBottom - ((m - minMidi + 0.5) / rows) * plotH;

  const activeNote = findActiveNote(song.notes, currentTime);
  const activeMidi =
    activeNote && activeNote.hz > 0 ? Math.round(hzToFractionalMidi(activeNote.hz)) : null;

  const drawCutoff = showFullLine ? screen.end : Math.min(currentTime, screen.end);
  const lineNotes = song.notes.filter(
    (n: Note) => n.end >= screen.start && n.start <= screen.end
  );
  const visibleNotes = lineNotes.filter((n: Note) => n.start <= drawCutoff);

  // Collect every note/semitone row the graph has passed through on this line up to currentTime
  const { hop_s: hopS, hz } = song.curve;
  const startIdx = Math.max(0, Math.floor(screen.start / hopS));
  const endIdx = Math.min(hz.length - 1, Math.floor(drawCutoff / hopS));
  const currentIdx = Math.min(hz.length - 1, Math.floor(Math.min(currentTime, screen.end) / hopS));

  const shapedCurve: ShapedCurveResult = buildShapedCurve({
    hz,
    hopS,
    startTime: screen.start,
    endTime: screen.end,
    saHz,
    notes: lineNotes,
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

  // 1. Clean dark background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, "#080b12");
  bgGrad.addColorStop(1, "#0d1321");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Uncluttered semitone grid & axes
  const axisFontPx = Math.min(19, Math.max(14, Math.floor(rowH * 0.56)));

  for (let midi = minMidi; midi <= maxMidi; midi++) {
    const y = midiToY(midi);
    const label = getRowLabel(midi, saHz);
    const isSa = label.swara === "Sa";
    const isPa = label.swara === "Pa";
    const isActiveRow = activeMidi === midi;
    const isPassedRow = passedMidisSet.has(midi);

    if (isActiveRow) {
      ctx.fillStyle = "rgba(251, 113, 133, 0.07)";
      ctx.fillRect(plotLeft, y - rowH / 2, plotW, rowH);
    } else if (isSa) {
      ctx.fillStyle = "rgba(250, 204, 21, 0.035)";
      ctx.fillRect(plotLeft, y - rowH / 2, plotW, rowH);
    }

    ctx.strokeStyle = isActiveRow
      ? "rgba(251, 113, 133, 0.45)"
      : isSa
      ? "rgba(250, 204, 21, 0.25)"
      : isPa
      ? "rgba(56, 189, 248, 0.14)"
      : "rgba(148, 163, 184, 0.07)";
    ctx.lineWidth = isActiveRow ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();

    const leftColor = isActiveRow ? "#fb7185" : isSa ? "#fde047" : "#cbd5e1";
    drawDevanagariSwara(
      ctx,
      label.devanagari,
      label.komal,
      label.octaveOffset,
      LEFT_AXIS_W / 2,
      y,
      axisFontPx,
      leftColor,
      isActiveRow || isSa
    );

    // Right Y-axis: highlight active note in coral, any note passed through by the graph in bright sky/white!
    const rightDotColor = isActiveRow
      ? "#fb7185"
      : isPassedRow
      ? "#38bdf8"
      : "rgba(148, 163, 184, 0.25)";
    const rightTextColor = isActiveRow
      ? "#fb7185"
      : isPassedRow
      ? "#38bdf8"
      : isSa
      ? "#fde047"
      : "#475569";

    if (isPassedRow || isActiveRow) {
      ctx.save();
      ctx.shadowColor = isActiveRow ? "rgba(251, 113, 133, 0.8)" : "rgba(56, 189, 248, 0.65)";
      ctx.shadowBlur = 8;
      ctx.fillStyle = rightDotColor;
      ctx.beginPath();
      ctx.arc(plotRight + 10, y, isActiveRow ? 3.5 : 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = rightDotColor;
      ctx.beginPath();
      ctx.arc(plotRight + 10, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.font = `${isActiveRow || isPassedRow || isSa ? "700" : "500"} 13px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = rightTextColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label.western, plotRight + RIGHT_AXIS_W / 2 + 5, y);
  }

  // 3. Minimal top header
  ctx.fillStyle = "rgba(10, 14, 24, 0.92)";
  ctx.fillRect(0, 0, W, HEADER_H);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, HEADER_H);
  ctx.lineTo(W, HEADER_H);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#38bdf8";
  ctx.font = "700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(`LINE ${screen.line + 1} / ${screens.length}  ·  ${song.title.toUpperCase()}`, plotLeft, 15);

  ctx.fillStyle = "#f8fafc";
  ctx.font = '700 20px "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif';
  ctx.fillText(screen.text, plotLeft, 36, plotW);

  // Clip plot area strictly between header and swara strip so nothing intersects labels
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeft, plotTop, plotW, plotH);
  ctx.clip();

  const noteHitBoxes: NoteHitBox[] = [];

  // 4. Invisible/minimal note hit targets on grid (subtle thin line only when Pitch Curve is OFF)
  for (const n of visibleNotes) {
    const nStart = Math.max(screen.start, n.start);
    const nEnd = Math.min(drawCutoff, n.end);
    if (nEnd <= nStart) continue;

    const x1 = timeToX(nStart);
    const x2 = timeToX(nEnd);
    const y = midiToY(Math.round(hzToFractionalMidi(n.hz)));
    const isActive = activeNote?.id === n.id;
    const isLooped = loopNoteId === n.id;
    const isFuture = n.start > currentTime;

    noteHitBoxes.push({
      x: x1 - 4,
      y: y - Math.max(14, rowH * 0.45),
      w: Math.max(16, x2 - x1 + 8),
      h: Math.max(28, rowH * 0.9),
      note: n,
    });

    if (!showPitchCurve) {
      ctx.strokeStyle = isActive
        ? "#fb7185"
        : isLooped
        ? "#facc15"
        : isFuture
        ? "rgba(148, 163, 184, 0.35)"
        : "#38bdf8";
      ctx.lineWidth = isActive ? 4 : 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.max(x1 + 4, x2), y);
      ctx.stroke();
    } else if (isLooped) {
      ctx.strokeStyle = "rgba(250, 204, 21, 0.8)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.max(x1 + 4, x2), y);
      ctx.stroke();
    }
  }

  // 5. Shaped continuous pitch curve (straight lines on intended surs, subtle vibratos, and bold punch dots)
  let lastDrawnFrameIdx = -1;
  let playheadPoint: CurvePoint | null = null;
  const drawnSegments: CurvePoint[][] = [];

  if (showPitchCurve && shapedCurve.points.length > 0) {
    const fullContinuousCurve: PitchSample[] = shapedCurve.points;

    // Split continuous polyline at currentTime for live draw-up-to-playhead
    const pastPoints: CurvePoint[] = [];
    const futurePoints: CurvePoint[] = [];
    const playCutoffT = Math.min(currentTime, screen.end);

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
        ctx.shadowColor = "rgba(251, 113, 133, 0.42)";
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
      strokePolyline(futurePoints, "rgba(148, 163, 184, 0.28)", false);
    }
    if (pastPoints.length >= 2) {
      drawnSegments.push(pastPoints);
      strokePolyline(pastPoints, "#fb7185", true);
    }
    if (pastPoints.length > 0) {
      playheadPoint = pastPoints[pastPoints.length - 1];
    }

    // 5a. Bold "punch dots" on the exact horizontal sur lines (including rapid murki turns)
    const noteById = new Map(lineNotes.map((n) => [n.id, n]));
    for (const dot of shapedCurve.dots) {
      const isReached = dot.t <= currentTime + 0.005;
      if (!showFullLine && !isReached) continue;

      const isActiveDot =
        currentTime >= dot.start - 0.03 && currentTime <= dot.end + 0.03;
      const isLoopedDot = dot.noteId !== null && loopNoteId === dot.noteId;

      const linkedNote = dot.noteId ? noteById.get(dot.noteId) : undefined;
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

      // Dark outer halo ring so every dot pops unmistakably on top of the line and grid
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r + 1.6, 0, Math.PI * 2);
      ctx.fillStyle = "#080b12";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2);
      if (isLoopedDot) {
        ctx.fillStyle = "#facc15";
      } else if (isActiveDot) {
        ctx.fillStyle = "#ffffff";
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = "#fb7185";
      } else if (isReached) {
        ctx.fillStyle = "#f8fafc";
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = "#fb7185";
      } else {
        ctx.fillStyle = "#0f172a";
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.72)";
      }
      ctx.fill();
      if (!isLoopedDot) {
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  for (let i = Math.min(endIdx, currentIdx); i >= startIdx; i--) {
    if (hz[i] > 0) {
      lastDrawnFrameIdx = i;
      break;
    }
  }

  // 5b. Box-free swara labels anchored strictly to each shaped note/peak row (zero curve/dot intersection)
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
      // Avoid labeling repeated unison flat segments close together (< 80ms gap on same swara)
      const prev = idx > 0 ? shapedCurve.anchors[idx - 1] : null;
      if (prev && prev.targetMidi === a.targetMidi && a.start - prev.end < 0.08) continue;

      const nl = getRowLabel(a.targetMidi, saHz);
      const swaraLabel =
        nl.octaveOffset > 0 ? `${nl.swara}'` : nl.octaveOffset < 0 ? `.${nl.swara}` : nl.swara;
      const linkedNote = a.noteId ? noteById.get(a.noteId) ?? null : null;
      labelTargets.push({
        start: Math.max(screen.start, a.start),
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
      const nStart = Math.max(screen.start, n.start);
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

    // Find local curve min/max Y around [x1, x2] to anchor label right above or below the curve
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

      // Stay tightly centered near the dot/anchor horizontally so labels never wander onto adjacent swaras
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
        if (rawY < plotTop + 2 || rawY + lh > plotBottom - 2) continue;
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

    // Skip dense murki mid-cycle labels cleanly if no non-overlapping pocket exists nearby
    if (!chosenRect) continue;

    placedGraphLabels.push(chosenRect);
    if (lt.note) {
      noteHitBoxes.push({ ...chosenRect, note: lt.note });
    }

    ctx.font = `700 ${chosenFontPx}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = lt.isActive
      ? "#fb7185"
      : lt.isLooped
      ? "#facc15"
      : lt.isFuture
      ? "#64748b"
      : "#f8fafc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      labelText,
      chosenRect.x + chosenRect.w / 2,
      chosenRect.y + chosenRect.h / 2
    );
  }

  // Subtle vertical playhead line + glowing playhead dot
  const playT = Math.max(screen.start, Math.min(currentTime, screen.end));
  const playX = timeToX(playT);
  ctx.strokeStyle = "rgba(248, 250, 252, 0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(playX, plotTop);
  ctx.lineTo(playX, plotBottom);
  ctx.stroke();

  if (playheadPoint) {
    ctx.save();
    ctx.shadowColor = "rgba(251, 113, 133, 0.85)";
    ctx.shadowBlur = 12;
    ctx.fillStyle = "#fda4af";
    ctx.beginPath();
    ctx.arc(playheadPoint.x, playheadPoint.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  // 6. Clean Bottom Swara Sequence Strip (labels only, no rectangular boxes)
  ctx.fillStyle = "rgba(8, 11, 18, 0.96)";
  ctx.fillRect(0, swaraStripTop, W, SWARA_STRIP_H);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, swaraStripTop);
  ctx.lineTo(W, swaraStripTop);
  ctx.stroke();

  const stripNotes = showFullLine
    ? lineNotes
    : lineNotes.filter((n: Note) => n.start <= currentTime);

  if (stripNotes.length > 0) {
    const availW = plotW;
    const cellW = Math.min(54, Math.max(26, availW / stripNotes.length));
    const totalStripW = cellW * stripNotes.length;
    const startX = plotLeft + (availW - totalStripW) / 2;
    const devaSize = cellW >= 38 ? 22 : cellW >= 30 ? 19 : 16;
    const romSize = cellW >= 38 ? 12.5 : 11;

    stripNotes.forEach((n, idx) => {
      const cx = startX + cellW * (idx + 0.5);
      const nl = getNoteLabel(n.hz, saHz);
      const isActive = activeNote?.id === n.id;
      const isLooped = loopNoteId === n.id;
      const isFuture = n.start > currentTime;

      const color = isActive
        ? "#fb7185"
        : isLooped
        ? "#facc15"
        : isFuture
        ? "#475569"
        : "#f8fafc";

      noteHitBoxes.push({
        x: startX + cellW * idx,
        y: swaraStripTop + 2,
        w: cellW,
        h: SWARA_STRIP_H - 4,
        note: n,
      });

      drawDevanagariSwara(
        ctx,
        nl.devanagari,
        nl.komal,
        nl.octaveOffset,
        cx,
        swaraStripTop + 21,
        devaSize,
        color,
        true
      );

      ctx.font = `${isActive ? "700" : "600"} ${romSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = isActive ? "#fb7185" : isLooped ? "#facc15" : isFuture ? "#475569" : "#94a3b8";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(nl.western, cx, swaraStripTop + 47, cellW - 2);

      if (isActive || isLooped) {
        ctx.strokeStyle = isActive ? "#fb7185" : "#facc15";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - 10, swaraStripTop + 56);
        ctx.lineTo(cx + 10, swaraStripTop + 56);
        ctx.stroke();
      }
    });
  }

  // 7. Word Labels below Swara Strip (plain text labels only — zero boxes)
  ctx.fillStyle = "rgba(10, 14, 24, 0.96)";
  ctx.fillRect(0, wordBandTop, W, WORD_BAND_H);

  let activeWord: Word | null = null;
  let lastWordRight = plotLeft;
  const wordRects: Rect[] = [];

  for (const { word, highlightEnd } of screen.words) {
    const isLastWordOverall =
      song.words.length > 0 && word.id === song.words[song.words.length - 1].id;
    const isActive = isLastWordOverall
      ? currentTime >= word.start && currentTime <= highlightEnd
      : currentTime >= word.start && currentTime < highlightEnd;
    if (isActive) {
      activeWord = word;
    }

    ctx.font = `${isActive ? "700" : "600"} 13.5px "Noto Sans Devanagari", "Nirmala UI", system-ui, sans-serif`;
    const tw = ctx.measureText(word.text).width;
    const boxW = tw + 4;
    const boxH = 20;
    const idealX = timeToX(word.start);
    const x = Math.min(plotRight - boxW - 4, Math.max(lastWordRight + 8, idealX));
    const y = wordBandTop + (WORD_BAND_H - boxH) / 2;

    const wr: Rect = { x, y, w: boxW, h: boxH };
    if (wordRects.some((r) => rectsOverlap(wr, r, 6))) {
      continue;
    }
    wordRects.push(wr);
    lastWordRight = x + boxW;

    ctx.fillStyle = isActive ? "#fb7185" : "#94a3b8";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(word.text, x + boxW / 2, y + boxH / 2);
  }

  // 8. Clean Footer
  ctx.fillStyle = "rgba(8, 11, 18, 0.98)";
  ctx.fillRect(0, footerTop, W, FOOTER_H);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.beginPath();
  ctx.moveTo(0, footerTop);
  ctx.lineTo(W, footerTop);
  ctx.stroke();

  const stats = computeSongStats(song, minMidi, maxMidi);
  const sungSoFar = song.notes.filter((n) => n.start <= currentTime).length;
  const saWestern = midiToWestern(Math.round(hzToFractionalMidi(saHz)));
  const footerText = `SWARAS SUNG ${String(sungSoFar).padStart(2, "0")} / ${stats.swaraCount}   ·   PEAK ${stats.peakNotesPerSec} NOTES/S   ·   SPAN ${stats.spanSemitones} ST   ·   SA = ${saWestern} (${saHz.toFixed(1)} HZ)   ·   _ = KOMAL   ·   ' = TIVRA`;

  ctx.fillStyle = "#64748b";
  ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(footerText, W / 2, footerTop + FOOTER_H / 2);

  return {
    audioTime: currentTime,
    drawnTime: Math.min(currentTime, screen.end),
    line: screen.line,
    lineText: screen.text,
    activeWordId: activeWord?.id ?? null,
    activeWordText: activeWord?.text ?? null,
    activeNoteId: activeNote?.id ?? null,
    activeNoteHz: activeNote?.hz ?? null,
    lastDrawnFrameIdx,
    rowHeightPx: rowH,
    passedMidis: Array.from(passedMidisSet).sort((a, b) => a - b),
    noteHitBoxes,
  };
}
