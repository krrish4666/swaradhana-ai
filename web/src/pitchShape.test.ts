import { describe, expect, it } from "vitest";
import { hzToFractionalMidi } from "./music";
import { buildShapedCurve, extractLineAnchors, extractShapedNotes } from "./pitchShape";

describe("pitchShape", () => {
  it("flattens baseless pitch wobble into a single straight anchor", () => {
    const saHz = 310.0;
    const hopS = 0.01;
    // 500 ms note around Sa (0 st) with erratic +/-0.25 st wander (< 0.60 st hysteresis & slow)
    const hz = Array.from({ length: 50 }, (_, i) => {
      const slowDriftSt = 0.25 * Math.sin(i * 0.08);
      return saHz * Math.pow(2, slowDriftSt / 12);
    });

    const anchors = extractLineAnchors({
      hz,
      hopS,
      startTime: 0,
      endTime: 0.5,
      saHz,
      notes: [],
    });

    expect(anchors).toHaveLength(1);
    expect(anchors[0].hasVibrato).toBe(false);
    expect(anchors[0].isMurki).toBe(false);

    const shaped = buildShapedCurve({
      hz,
      hopS,
      startTime: 0,
      endTime: 0.5,
      saHz,
      notes: [],
      timeToX: (t) => t * 200,
      midiToY: (m) => 500 - m * 10,
    });
    expect(shaped.dots).toHaveLength(1);
    const baseY = shaped.dots[0].y;
    const ys = shaped.points.map((p) => p.y);
    const maxOffsetPx = Math.max(...ys.map((y) => Math.abs(y - baseY)));
    // Subtle living movement stays tightly bounded around the target sur line (+-0.12 st = +-1.2px)
    expect(maxOffsetPx).toBeGreaterThan(0.1);
    expect(maxOffsetPx).toBeLessThanOrEqual(1.25);
    expect(shaped.points[0].y).toBe(baseY);
  });

  it("rounds step transitions instead of drawing 90-degree square corners", () => {
    const saHz = 310.0;
    const hopS = 0.01;
    const semi = (st: number) => saHz * Math.pow(2, st / 12);
    // Adjacent notes with zero silence gap: Sa (200ms) -> Ma' (+6 st, 250ms)
    const hz = [...Array(20).fill(semi(0)), ...Array(25).fill(semi(6))];

    const shaped = buildShapedCurve({
      hz,
      hopS,
      startTime: 0,
      endTime: 0.45,
      saHz,
      notes: [],
      timeToX: (t) => t * 300,
      midiToY: (m) => 600 - m * 20,
    });

    expect(shaped.dots).toHaveLength(2);
    // Every consecutive point pair during the jump advances cleanly in X (no sharp vertical walls)
    for (let i = 1; i < shaped.points.length; i++) {
      const dy = Math.abs(shaped.points[i].y - shaped.points[i - 1].y);
      const dx = shaped.points[i].x - shaped.points[i - 1].x;
      if (dy > 5) {
        expect(dx).toBeGreaterThan(0.5);
      }
    }
  });

  it("detects true periodic singing vibrato separately from baseless wobble", () => {
    const saHz = 310.0;
    const hopS = 0.01;
    // 600 ms sustained Pa (+7 st) with crisp 5.5 Hz +/-0.35 st vibrato
    const paHz = saHz * Math.pow(2, 7 / 12);
    const hz = Array.from({ length: 60 }, (_, i) => {
      const t = i * hopS;
      const vibSt = 0.35 * Math.sin(2 * Math.PI * 5.5 * t);
      return paHz * Math.pow(2, vibSt / 12);
    });

    const anchors = extractLineAnchors({
      hz,
      hopS,
      startTime: 0,
      endTime: 0.6,
      saHz,
      notes: [],
    });

    expect(anchors).toHaveLength(1);
    expect(anchors[0].hasVibrato).toBe(true);
    expect(anchors[0].vibAmpSt).toBeGreaterThan(0.1);
    expect(anchors[0].vibAmpSt).toBeLessThanOrEqual(0.22);
  });

  it("captures rapid alternating murki punches as distinct dots on grid lines", () => {
    const saHz = 310.0;
    const hopS = 0.01;
    const semi = (st: number) => saHz * Math.pow(2, st / 12);
    // Sa (80ms) -> ni (-2 st, 50ms) -> Sa (50ms) -> ni (-2 st, 50ms) -> Sa (120ms)
    const pattern = [
      ...Array(8).fill(semi(0)),
      ...Array(5).fill(semi(-2)),
      ...Array(5).fill(semi(0)),
      ...Array(5).fill(semi(-2)),
      ...Array(12).fill(semi(0)),
    ];

    const anchors = extractLineAnchors({
      hz: pattern,
      hopS,
      startTime: 0,
      endTime: pattern.length * hopS,
      saHz,
      notes: [],
    });

    expect(anchors.length).toBe(5);
    expect(anchors.some((a) => a.isMurki)).toBe(true);
    const diffs = anchors.map((a) => a.targetMidi - anchors[0].targetMidi);
    expect(diffs).toEqual([0, -2, 0, -2, 0]);
  });

  it("suppresses monotonic portamento staircase dots into a clean glide", () => {
    const saHz = 310.0;
    const hopS = 0.01;
    const semi = (st: number) => saHz * Math.pow(2, st / 12);
    // Steady Pa (-5) -> quick 30ms passing steps (-4, -3) -> steady Sa (0)
    const hz = [
      ...Array(15).fill(semi(-5)),
      ...Array(3).fill(semi(-4)),
      ...Array(3).fill(semi(-3)),
      ...Array(20).fill(semi(0)),
    ];

    const anchors = extractLineAnchors({
      hz,
      hopS,
      startTime: 0,
      endTime: hz.length * hopS,
      saHz,
      notes: [],
    });
    const diffs = anchors.map((a) => a.targetMidi - Math.round(69 + 12 * Math.log2(saHz / 440)));
    expect(diffs[0]).toBe(-5);
    expect(diffs[diffs.length - 1]).toBe(0);
    // Should not create punch dots for all intermediate monotonic glide steps
    expect(anchors.length).toBeLessThanOrEqual(3);
  });

  it("maps rapid murki dots to unique display notes and matching targetMidis", () => {
    const saHz = 293.48;
    const hopS = 0.01;
    const semi = (st: number) => saHz * Math.pow(2, st / 12);
    // Rapid 50ms murki phrase: .Dha (-3) -> Sa (0) -> .Ni (-1) -> ga (+3) -> Sa (0)
    const hz = [
      ...Array(6).fill(semi(-3)),
      ...Array(5).fill(semi(0)),
      ...Array(5).fill(semi(-1)),
      ...Array(6).fill(semi(3)),
      ...Array(15).fill(semi(0)),
    ];
    const duration = hz.length * hopS;
    const coarseNotes = [
      { id: "n1", word_id: null, start: 0, end: duration, hz: semi(0) },
    ];

    const shapedNotes = extractShapedNotes({
      hz,
      hopS,
      duration,
      saHz,
      notes: coarseNotes,
    });
    const shaped = buildShapedCurve({
      hz,
      hopS,
      startTime: 0,
      endTime: duration,
      saHz,
      notes: coarseNotes,
      timeToX: (t) => t * 100,
      midiToY: (m) => (72 - m) * 32,
    });

    expect(shapedNotes).toHaveLength(shaped.anchors.length);
    expect(shapedNotes.length).toBe(5);
    expect(new Set(shapedNotes.map((n) => n.id)).size).toBe(shapedNotes.length);
    expect(shaped.dots.map((d) => d.id)).toEqual(shapedNotes.map((n) => n.id));
    shapedNotes.forEach((n, idx) => {
      expect(Math.round(hzToFractionalMidi(n.hz))).toBe(shaped.anchors[idx].targetMidi);
    });
  });
});
