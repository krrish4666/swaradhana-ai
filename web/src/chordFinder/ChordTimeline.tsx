import { useEffect, useRef } from "react";
import { getDisplayChord, transposeChord, type ChordEvent } from "./chordUtils";

interface ChordTimelineProps {
  chords: readonly ChordEvent[];
  activeIdx: number;
  beginnerMode: boolean;
  capoPosition: number;
  transpose: number;
  onSeek: (time: number) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function ChordTimeline({
  chords,
  activeIdx,
  beginnerMode,
  capoPosition,
  transpose,
  onSeek,
}: ChordTimelineProps) {
  const blockRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (activeIdx >= 0 && blockRefs.current[activeIdx]) {
      blockRefs.current[activeIdx]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
    }
  }, [activeIdx]);

  return (
    <section className="cf-card" aria-label="Chord Timeline">
      <div className="cf-timeline">
        {chords.map((evt, idx) => {
          const display = getDisplayChord(evt.chord, beginnerMode, capoPosition, transpose);
          const transposedOrig = transposeChord(evt.chord, transpose);
          const showOrig = beginnerMode && display !== transposedOrig;
          const minWidth = Math.max(68, Math.min(200, Math.round(evt.duration * 52)));
          const stateClass =
            idx === activeIdx ? "active" : activeIdx >= 0 && idx < activeIdx ? "past" : "";

          return (
            <button
              key={`${evt.time}-${idx}`}
              ref={(el) => {
                blockRefs.current[idx] = el;
              }}
              type="button"
              className={`cf-chord-block ${stateClass}`}
              style={{ minWidth: `${minWidth}px` }}
              onClick={() => onSeek(evt.time)}
            >
              <span className="cf-chord-block-name">{display}</span>
              {showOrig && <span className="cf-chord-block-orig">{transposedOrig}</span>}
              <span className="cf-chord-block-time">{formatTime(evt.time)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
