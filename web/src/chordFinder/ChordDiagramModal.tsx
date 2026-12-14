import { useEffect, useState } from "react";
import { renderGuitarSVG, renderKeyboardSVG, resolveChordDiagram } from "./chordDiagrams";

interface ChordDiagramModalProps {
  chordName: string | null;
  initialInstrument: "guitar" | "keyboard";
  onClose: () => void;
}

export function ChordDiagramModal({
  chordName,
  initialInstrument,
  onClose,
}: ChordDiagramModalProps) {
  const [tab, setTab] = useState<"guitar" | "keyboard">(initialInstrument);

  useEffect(() => {
    setTab(initialInstrument);
  }, [initialInstrument, chordName]);

  useEffect(() => {
    if (!chordName) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chordName, onClose]);

  if (!chordName) return null;
  const diagram = resolveChordDiagram(chordName);

  return (
    <div
      className="cf-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${chordName} diagram`}
      onClick={onClose}
    >
      <div className="cf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cf-modal-head">
          <h3>{chordName}</h3>
          <button type="button" className="cf-ctrl-btn" onClick={onClose} aria-label="Close diagram">
            ✕
          </button>
        </div>

        {!diagram ? (
          <p className="cf-subtitle">No diagram available for this chord.</p>
        ) : (
          <div className="cf-modal-body">
            <div className="cf-segmented" role="tablist">
              <button
                type="button"
                className={`cf-seg-btn ${tab === "guitar" ? "active" : ""}`}
                onClick={() => setTab("guitar")}
              >
                Guitar
              </button>
              <button
                type="button"
                className={`cf-seg-btn ${tab === "keyboard" ? "active" : ""}`}
                onClick={() => setTab("keyboard")}
              >
                Keyboard
              </button>
            </div>

            {tab === "guitar" ? (
              diagram.guitar ? (
                <div dangerouslySetInnerHTML={{ __html: renderGuitarSVG(diagram.guitar) }} />
              ) : (
                <p className="cf-subtitle">No guitar voicing available.</p>
              )
            ) : (
              <div dangerouslySetInnerHTML={{ __html: renderKeyboardSVG(diagram.keys) }} />
            )}

            <div className="cf-pill">Notes: {diagram.keys.join(" · ")}</div>
          </div>
        )}
      </div>
    </div>
  );
}
