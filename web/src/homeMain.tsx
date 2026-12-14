import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./home/home.css";
import { HomePage } from "./home/HomePage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HomePage />
  </StrictMode>,
);
