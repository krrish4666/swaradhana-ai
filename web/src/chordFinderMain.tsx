import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./chordFinder/chordFinder.css";
import { ChordFinderPage } from "./chordFinder/ChordFinderPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChordFinderPage />
  </StrictMode>,
);
