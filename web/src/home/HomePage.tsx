import "./home.css";
import { Sun, Moon } from "lucide-react";
import { useState, useEffect } from "react";

/* ═══════════════════════════════════════════════
   Musical background
   ═══════════════════════════════════════════════ */

function MusicalBackground() {
  return (
    <div className="home-music-background" aria-hidden="true">
      <svg
        className="home-music-svg"
        viewBox="0 0 1440 500"
        preserveAspectRatio="none"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        focusable="false"
      >
        <defs>
          {/* Quarter note */}

          <g id="home-quarter-note">
            <ellipse
              cx="0"
              cy="0"
              rx="11"
              ry="7.5"
              transform="rotate(-22)"
              fill="currentColor"
            />

            <path
              d="M9 -3V-63"
              stroke="currentColor"
              strokeWidth="3.4"
              strokeLinecap="round"
            />
          </g>

          {/* Eighth note */}

          <g id="home-eighth-note">
            <ellipse
              cx="0"
              cy="0"
              rx="11"
              ry="7.5"
              transform="rotate(-22)"
              fill="currentColor"
            />

            <path
              d="M9 -3V-69"
              stroke="currentColor"
              strokeWidth="3.4"
              strokeLinecap="round"
            />

            <path
              d="
                M9 -69
                C14 -52 35 -49 38 -34
                C40 -23 35 -16 29 -10
                C35 -23 33 -32 26 -38
                C19 -44 13 -45 9 -49
                Z
              "
              fill="currentColor"
            />
          </g>

          {/* Half note */}

          <g id="home-half-note">
            <ellipse
              cx="0"
              cy="0"
              rx="11"
              ry="7"
              transform="rotate(-22)"
              stroke="currentColor"
              strokeWidth="3.5"
            />

            <path
              d="M9 -3V-65"
              stroke="currentColor"
              strokeWidth="3.3"
              strokeLinecap="round"
            />
          </g>

          {/* Connected eighth notes */}

          <g id="home-beamed-notes">
            <ellipse
              cx="0"
              cy="0"
              rx="10.5"
              ry="7"
              transform="rotate(-22)"
              fill="currentColor"
            />

            <ellipse
              cx="48"
              cy="-9"
              rx="10.5"
              ry="7"
              transform="rotate(-22 48 -9)"
              fill="currentColor"
            />

            <path
              d="M8 -3V-59M56 -12V-68"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
            />

            <path
              d="M7 -60L57 -70V-59L7 -49Z"
              fill="currentColor"
            />
          </g>

          {/* Connected sixteenth notes */}

          <g id="home-sixteenth-notes">
            <ellipse
              cx="0"
              cy="0"
              rx="10"
              ry="7"
              transform="rotate(-22)"
              fill="currentColor"
            />

            <ellipse
              cx="46"
              cy="-9"
              rx="10"
              ry="7"
              transform="rotate(-22 46 -9)"
              fill="currentColor"
            />

            <path
              d="M8 -3V-59M54 -12V-68"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
            />

            <path
              d="M7 -60L55 -70V-60L7 -50Z"
              fill="currentColor"
            />

            <path
              d="M7 -44L55 -54V-46L7 -36Z"
              fill="currentColor"
            />
          </g>

          {/* Three connected notes */}

          <g id="home-triple-notes">
            <ellipse
              cx="0"
              cy="0"
              rx="10"
              ry="7"
              transform="rotate(-22)"
              fill="currentColor"
            />

            <ellipse
              cx="42"
              cy="-6"
              rx="10"
              ry="7"
              transform="rotate(-22 42 -6)"
              fill="currentColor"
            />

            <ellipse
              cx="84"
              cy="-12"
              rx="10"
              ry="7"
              transform="rotate(-22 84 -12)"
              fill="currentColor"
            />

            <path
              d="
                M8 -3V-59
                M50 -9V-65
                M92 -15V-71
              "
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
            />

            <path
              d="M7 -60L93 -73V-62L7 -49Z"
              fill="currentColor"
            />
          </g>

          {/* Treble clef */}

          <g id="home-treble-clef">
            <path
              d="
                M6 47
                C-12 51 -30 39 -30 20
                C-30 2 -12 -10 3 -24
                C20 -39 29 -57 20 -74
                C16 -82 10 -80 6 -70
                C-3 -50 4 -24 9 1
                L20 55
                C24 74 12 86 0 83
                C-11 80 -14 69 -7 63
                C0 58 8 63 7 70
                C7 76 0 78 -5 74
              "
              stroke="currentColor"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            <path
              d="
                M-3 34
                C-17 27 -16 11 -4 4
                C10 -5 28 3 30 18
                C32 34 20 45 6 47
                C-11 50 -27 40 -30 20
              "
              stroke="currentColor"
              strokeWidth="4.5"
              strokeLinecap="round"
            />

            <path
              d="
                M-27 7
                C-23 -5 -8 -16 5 -28
                C24 -45 27 -60 20 -74
                C26 -50 10 -38 -7 -22
                C-22 -9 -31 1 -27 7
                Z
              "
              fill="currentColor"
            />

            <circle cx="0" cy="70" r="6" fill="currentColor" />
          </g>
        </defs>

        {/* Five flowing musical staff lines */}

        <g
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {Array.from({ length: 5 }, (_, index) => (
            <path
              key={index}
              transform={`translate(0 ${index * 14})`}
              d="
                M-120 150

                C30 43
                 155 76
                 280 187

                C405 298
                 505 398
                 720 398

                C935 398
                 1035 298
                 1160 187

                C1285 76
                 1410 43
                 1560 150
              "
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>

        {/* Left musical notation */}

        <g>
          <use
            href="#home-treble-clef"
            transform="translate(65 119) rotate(5) scale(0.93)"
          />

          <use
            href="#home-beamed-notes"
            transform="translate(143 144) rotate(25) scale(0.88)"
          />

          <use
            href="#home-eighth-note"
            transform="translate(249 201) rotate(16) scale(1.05)"
          />

          <use
            href="#home-quarter-note"
            transform="translate(330 262) rotate(18) scale(0.95)"
          />

          <use
            href="#home-sixteenth-notes"
            transform="translate(402 326) rotate(31) scale(0.88)"
          />

          <use
            href="#home-half-note"
            transform="translate(510 382) rotate(12) scale(0.9)"
          />
        </g>

        {/* Lower center notation */}

        <g>
          <use
            href="#home-eighth-note"
            transform="translate(600 419) rotate(5) scale(0.85)"
          />

          <use
            href="#home-beamed-notes"
            transform="translate(700 438) rotate(2) scale(0.9)"
          />

          <use
            href="#home-quarter-note"
            transform="translate(830 417) rotate(-8) scale(0.92)"
          />
        </g>

        {/* Right musical notation */}

        <g>
          <use
            href="#home-triple-notes"
            transform="translate(918 389) rotate(-24) scale(0.85)"
          />

          <use
            href="#home-eighth-note"
            transform="translate(1048 315) rotate(-13) scale(1.08)"
          />

          <use
            href="#home-sixteenth-notes"
            transform="translate(1121 248) rotate(-29) scale(0.96)"
          />

          <use
            href="#home-half-note"
            transform="translate(1235 155) rotate(-10) scale(1.1)"
          />

          <use
            href="#home-beamed-notes"
            transform="translate(1310 121) rotate(-4) scale(0.95)"
          />

          <use
            href="#home-eighth-note"
            transform="translate(1413 117) rotate(11) scale(0.94)"
          />
        </g>
      </svg>
    </div>
  );
}

/* ═══════════════════════════════════════════════
   Note Visualiser illustration
   ═══════════════════════════════════════════════ */

function PitchIllustration() {
  const notes = [
    { name: "Sa", x: 68, y: 98 },
    { name: "Re", x: 148, y: 104 },
    { name: "Ga", x: 232, y: 76 },
    { name: "Ma", x: 316, y: 100 },
    { name: "Pa", x: 392, y: 72 },
  ];

  return (
    <svg
      className="home-tool-art"
      viewBox="0 0 440 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      {/* Five-line staff */}

      <g stroke="var(--clay)" strokeWidth="1.2" opacity="0.7">
        {[36, 56, 76, 96, 116].map((y) => (
          <line
            key={y}
            x1="32"
            y1={y}
            x2="408"
            y2={y}
          />
        ))}
      </g>

      {/* Flowing pitch curve */}

      <path
        d="
          M32 108
          C52 108 58 101 68 98
          C100 87 121 93 148 104
          C180 118 205 70 232 76
          C262 82 285 115 316 100
          C344 87 365 70 392 72
          C400 73 404 67 408 62
        "
        stroke="var(--walnut)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Musical notes */}

      {notes.map((note) => (
        <g key={note.name}>
          <ellipse
            cx={note.x}
            cy={note.y}
            rx="7.5"
            ry="5.5"
            transform={`rotate(-22 ${note.x} ${note.y})`}
            fill="var(--walnut)"
          />

          <path
            d={`M${note.x + 6} ${note.y - 2}V${note.y - 55}`}
            stroke="var(--walnut)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />

          <text
            x={note.x}
            y="157"
            fill="var(--walnut)"
            fontFamily="var(--sans)"
            fontSize="13"
            fontWeight="500"
            textAnchor="middle"
          >
            {note.name}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* ═══════════════════════════════════════════════
   Chord Finder illustration
   ═══════════════════════════════════════════════ */

function ChordIllustration() {
  const chords = [
    {
      name: "G",
      frets: [3, 2, 0, 0, 0, 3],
    },
    {
      name: "Em",
      frets: [0, 2, 2, 0, 0, 0],
    },
    {
      name: "C",
      frets: [-1, 3, 2, 0, 1, 0],
    },
    {
      name: "D",
      frets: [-1, -1, 0, 2, 3, 2],
    },
  ];

  return (
    <svg
      className="home-tool-art"
      viewBox="0 0 440 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      {chords.map((chord, index) => (
        <g
          key={chord.name}
          transform={`translate(${25 + index * 105} 0)`}
        >
          {/* Chord title */}

          <text
            x="37.5"
            y="28"
            textAnchor="middle"
            fontFamily="var(--serif)"
            fontSize="26"
            fill="var(--deep)"
          >
            {chord.name}
          </text>

          {/* Guitar strings */}

          <g stroke="var(--clay)" strokeWidth="1.2">
            {Array.from({ length: 6 }, (_, i) => (
              <line
                key={i}
                x1={i * 15}
                y1="60"
                x2={i * 15}
                y2="160"
              />
            ))}
          </g>

          {/* Frets */}

          <g stroke="var(--copper)" strokeWidth="1.1">
            {Array.from({ length: 5 }, (_, i) => (
              <line
                key={i}
                x1="0"
                y1={60 + i * 25}
                x2="75"
                y2={60 + i * 25}
              />
            ))}
          </g>

          {/* Guitar nut */}

          <line
            x1="0"
            y1="60"
            x2="75"
            y2="60"
            stroke="var(--walnut)"
            strokeWidth="3"
            strokeLinecap="round"
          />

          {/* Finger positions */}

          {chord.frets.map((fret, stringIndex) => {
            const x = stringIndex * 15;

            if (fret === -1) {
              return (
                <g
                  key={stringIndex}
                  stroke="var(--copper)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                >
                  <path d={`M${x - 3.5} 42L${x + 3.5} 49`} />
                  <path d={`M${x + 3.5} 42L${x - 3.5} 49`} />
                </g>
              );
            }

            if (fret === 0) {
              return (
                <circle
                  key={stringIndex}
                  cx={x}
                  cy="45.5"
                  r="3.8"
                  stroke="var(--copper)"
                  strokeWidth="1.4"
                />
              );
            }

            return (
              <circle
                key={stringIndex}
                cx={x}
                cy={60 + (fret - 0.5) * 25}
                r="5.8"
                fill="var(--walnut)"
              />
            );
          })}
        </g>
      ))}
    </svg>
  );
}

/* ═══════════════════════════════════════════════
   Arrow icon
   ═══════════════════════════════════════════════ */

function ArrowIcon() {
  return (
    <svg
      className="home-arrow"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4 12H20" />
      <path d="M13 5L20 12L13 19" />
    </svg>
  );
}

/* ═══════════════════════════════════════════════
   Home page
   ═══════════════════════════════════════════════ */

export function HomePage() {
  // Theme state (light / dark) persisted across reloads
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem("swaradhana-theme");
      return stored === "dark" ? "dark" : "light";
    }
    return "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("swaradhana-theme", theme);
  }, [theme]);

  return (
    <div className="home-page">
      {/* Header */}

      <header className="home-header">
        <div className="home-container home-header-inner">
          <a
            href="/"
            className="home-brand"
            aria-label="Swaradhana home"
          >
            Swaradhana
          </a>

          <nav
            className="home-nav"
            aria-label="Main navigation"
          >
            <a
              href="/"
              className="home-nav-link"
              aria-current="page"
            >
              Home
            </a>

            <a
              href="/note-visualiser.html"
              className="home-nav-link"
            >
              Note Visualiser
            </a>

            <a
              href="/chord-finder.html"
              className="home-nav-link"
            >
              Chord Finder
            </a>
          </nav>

          {/* Theme Toggle (Day / Night) */}
          <button
            type="button"
            className="home-theme-toggle"
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
            aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {theme === "dark" ? (
              <Sun width="18" height="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <Moon width="18" height="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            )}
          </button>
        </div>
      </header>

      <main className="home-main">
        {/* Hero section */}

        <section
          className="home-hero"
          aria-labelledby="home-headline"
        >
          {/* Full-width background illustration */}

          <MusicalBackground />

          {/* Centered hero content */}

          <div className="home-container home-hero-inner">
            <div className="home-hero-content">
              <h1
                id="home-headline"
                className="home-headline"
              >
                Swaradhana
              </h1>

              <p className="home-hero-description">
                Start Learning your favourite music Now!
              </p>

              <div className="home-hero-actions">
                <a
                  href="/note-visualiser.html"
                  className="home-button home-button-primary"
                >
                  Note Visualiser
                  <ArrowIcon />
                </a>

                <a
                  href="/chord-finder.html"
                  className="home-button home-button-primary"
                >
                  Chord Finder
                  <ArrowIcon />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Practice tools */}

        <section
          className="home-tools"
          aria-labelledby="home-tools-title"
        >
          <div className="home-container">
            <div className="home-section-heading">
              <span
                className="home-section-line"
                aria-hidden="true"
              />

              <h2
                id="home-tools-title"
                className="home-section-title"
              >
                Practice tools
              </h2>

              <span
                className="home-section-line"
                aria-hidden="true"
              />
            </div>

            <div className="home-tools-grid">
              {/* Note Visualiser */}

              <article className="home-tool-card">
                <div
                  className="home-tool-illustration"
                  aria-hidden="true"
                >
                  <PitchIllustration />
                </div>

                <div className="home-tool-content">
                  <h3 className="home-tool-title">
                    Note Visualiser
                  </h3>

                  <p className="home-tool-description">
                    Visualise every swara and meend in your vocal melody.
                  </p>
                </div>

                <div className="home-tool-action">
                  <a
                    href="/note-visualiser.html"
                    className="home-button home-button-primary home-button-large"
                  >
                    Open Note Visualiser
                    <ArrowIcon />
                  </a>
                </div>
              </article>

              {/* Chord Finder */}

              <article className="home-tool-card">
                <div
                  className="home-tool-illustration"
                  aria-hidden="true"
                >
                  <ChordIllustration />
                </div>

                <div className="home-tool-content">
                  <h3 className="home-tool-title">
                    Chord Finder
                  </h3>

                  <p className="home-tool-description">
                    Discover song chords and play along on guitar or piano.
                  </p>
                </div>

                <div className="home-tool-action">
                  <a
                    href="/chord-finder.html"
                    className="home-button home-button-primary home-button-large"
                  >
                    Open Chord Finder
                    <ArrowIcon />
                  </a>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}

      <footer className="home-footer">
        <div className="home-container home-footer-inner">
          <span className="home-footer-brand">
            Swaradhana
          </span>

          <span className="home-footer-copyright">
            © {new Date().getFullYear()} Swaradhana
          </span>
        </div>
      </footer>
    </div>
  );
}