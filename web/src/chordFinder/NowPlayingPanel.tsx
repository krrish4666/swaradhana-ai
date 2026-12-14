import type { RefObject } from "react";
import { renderGuitarSVG, renderKeyboardSVG, resolveChordDiagram } from "./chordDiagrams";
import { getDisplayChord, type ChordEvent } from "./chordUtils";

interface NowPlayingPanelProps {
  chords: readonly ChordEvent[];
  activeIdx: number;
  beginnerMode: boolean;
  capoPosition: number;
  transpose: number;
  mode: "diagram" | "chords";
  instrument: "guitar" | "keyboard";
  traceFillRef: RefObject<HTMLDivElement | null>;
  onModeChange: (mode: "diagram" | "chords") => void;
  onInstrumentChange: (instrument: "guitar" | "keyboard") => void;
  onSelectChord: (chordName: string) => void;
}

const SLOTS = [
  { cls: "current", label: "Now", offset: 0 },
  { cls: "next", label: "Next", offset: 1 },
  { cls: "next2", label: "After", offset: 2 },
] as const;

export function NowPlayingPanel({
  chords,
  activeIdx,
  beginnerMode,
  capoPosition,
  transpose,
  mode,
  instrument,
  traceFillRef,
  onModeChange,
  onInstrumentChange,
  onSelectChord,
}: NowPlayingPanelProps) {
  return (
    <section className="cf-card" aria-label="Now Playing Chords">
      <div className="cf-npp-header">
        <strong>Now Playing</strong>
        <div className="cf-npp-controls">
          <div className="cf-segmented" role="group" aria-label="Display mode">
            <button
              type="button"
              className={`cf-seg-btn ${mode === "diagram" ? "active" : ""}`}
              onClick={() => onModeChange("diagram")}
            >
              Diagrams
            </button>
            <button
              type="button"
              className={`cf-seg-btn ${mode === "chords" ? "active" : ""}`}
              onClick={() => onModeChange("chords")}
            >
              Chords
            </button>
          </div>

          {mode === "diagram" && (
            <div className="cf-segmented" role="group" aria-label="Instrument">
              <button
                type="button"
                className={`cf-seg-btn ${instrument === "guitar" ? "active" : ""}`}
                onClick={() => onInstrumentChange("guitar")}
              >
                Guitar
              </button>
              <button
                type="button"
                className={`cf-seg-btn ${instrument === "keyboard" ? "active" : ""}`}
                onClick={() => onInstrumentChange("keyboard")}
              >
                Keyboard
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="cf-npp-cards">
        {SLOTS.map((slot) => {
          const idx = activeIdx >= 0 ? activeIdx + slot.offset : -1;
          const evt = idx >= 0 && idx < chords.length ? chords[idx] : null;
          const chordName = evt
            ? getDisplayChord(evt.chord, beginnerMode, capoPosition, transpose)
            : "—";
          const diagram = evt && mode === "diagram" ? resolveChordDiagram(chordName) : null;
          const svg =
            diagram && mode === "diagram"
              ? instrument === "keyboard"
                ? renderKeyboardSVG(diagram.keys)
                : diagram.guitar
                  ? renderGuitarSVG(diagram.guitar)
                  : ""
              : "";

          return (
            <div
              key={slot.cls}
              className={`cf-npp-card ${slot.cls}`}
              onClick={() => {
                if (evt) onSelectChord(chordName);
              }}
              role="button"
              tabIndex={evt ? 0 : -1}
              onKeyDown={(e) => {
                if (evt && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onSelectChord(chordName);
                }
              }}
            >
              {mode === "diagram" && (
                <div className="cf-npp-diagram">
                  {svg ? (
                    <div dangerouslySetInnerHTML={{ __html: svg }} />
                  ) : evt ? (
                    <span className="cf-subtitle">?</span>
                  ) : null}
                </div>
              )}
              <div className="cf-npp-chord">{chordName}</div>
              <div className="cf-npp-label">{slot.label}</div>

              {slot.cls === "current" && (
                <div className="cf-trace-track" aria-hidden="true">
                  <div ref={traceFillRef} className="cf-trace-fill" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
