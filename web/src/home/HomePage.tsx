import { useEffect, useState } from "react";

export function HomePage() {
  const [songCount, setSongCount] = useState<number | null>(null);
  const [chordCount, setChordCount] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/songs")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.songs)) setSongCount(data.songs.length);
      })
      .catch(() => {});

    fetch("/api/chords")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.analyses)) setChordCount(data.analyses.length);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="home-shell">
      <header className="home-topbar" role="banner">
        <div className="home-top-left">
          <a href="/" className="home-brand">
            <span className="home-brand-mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M9 18V5l12-2v13" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
            </span>
            <span>Swaradhana AI</span>
          </a>

          <nav className="home-nav" aria-label="Services">
            <a href="/" className="home-nav-link active">
              Home
            </a>
            <a href="/note-visualiser.html" className="home-nav-link">
              Note Visualiser
            </a>
            <a href="/chord-finder.html" className="home-nav-link">
              Chord Finder
            </a>
          </nav>
        </div>
      </header>

      <section className="home-hero" aria-labelledby="home-headline">
        {/* Decorative Classical Tanpura Mandala + Western 5-line Staff SVG */}
        <svg
          className="home-hero-bg"
          viewBox="0 0 1200 420"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          {/* Western 5-line staff */}
          <g stroke="#282828" strokeWidth="1.2">
            <line x1="0" y1="120" x2="1200" y2="120" />
            <line x1="0" y1="145" x2="1200" y2="145" />
            <line x1="0" y1="170" x2="1200" y2="170" />
            <line x1="0" y1="195" x2="1200" y2="195" />
            <line x1="0" y1="220" x2="1200" y2="220" />
          </g>

          {/* Tanpura / harmonic resonance rings on right */}
          <g transform="translate(960, 175)" fill="none">
            <circle r="150" stroke="rgba(29,185,84,0.16)" strokeWidth="1.2" strokeDasharray="6 6" />
            <circle r="112" stroke="rgba(56,189,248,0.16)" strokeWidth="1.2" />
            <circle r="74" stroke="rgba(251,113,133,0.18)" strokeWidth="1.2" strokeDasharray="3 5" />
            <circle r="34" stroke="rgba(29,185,84,0.28)" strokeWidth="1.5" />
          </g>

          {/* Flowing Vocal Meend / Pitch Contour */}
          <path
            d="M 40 235 C 160 235, 220 140, 340 165 C 450 188, 520 112, 640 135 C 760 158, 840 210, 960 175 C 1050 148, 1110 122, 1180 132"
            fill="none"
            stroke="rgba(29,185,84,0.38)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="340" cy="165" r="5" fill="#1db954" opacity="0.6" />
          <circle cx="640" cy="135" r="5" fill="#38bdf8" opacity="0.6" />
          <circle cx="960" cy="175" r="6" fill="#fb7185" opacity="0.6" />
        </svg>

        <div className="home-hero-content">
          <div className="home-eyebrow">
            <span className="home-eyebrow-dev">स्वराधना</span>
            <span>·</span>
            <span>Indian Classical Swaras × Western Harmony</span>
          </div>

          <h1 id="home-headline" className="home-headline">
            One Studio for <span className="home-headline-accent">Sargam Melody</span> and{" "}
            <span className="home-headline-accent">AI Chords</span>.
          </h1>

          <p className="home-lead">
            Swaradhana AI brings together two independent music analysis engines: isolate vocals to
            trace every microtonal swara and meend on a Sargam canvas, or detect live chord
            progressions with Guitar and Keyboard voicings in seconds.
          </p>

          <div className="home-cta-row">
            <a href="/note-visualiser.html" className="home-btn home-btn-primary">
              Launch Note Visualiser →
            </a>
            <a href="/chord-finder.html" className="home-btn home-btn-secondary">
              Launch Chord Finder →
            </a>
          </div>
        </div>

        <div className="home-motif-strip">
          <div className="home-swara-ribbon" aria-label="Musical notation bridge">
            <span className="home-note-chip">सा</span>
            <span className="home-note-chip">रे</span>
            <span className="home-note-chip">ग</span>
            <span className="home-note-chip">म</span>
            <span className="home-note-chip">प</span>
            <span className="home-note-chip">ध</span>
            <span className="home-note-chip">नि</span>
            <span>⇄</span>
            <span className="home-note-chip west">Cmaj7</span>
            <span className="home-note-chip west">Am</span>
            <span className="home-note-chip west">F</span>
            <span className="home-note-chip west">G7</span>
          </div>
          <span>Independent pipelines · Fast local playback</span>
        </div>
      </section>

      <section className="home-services-grid" aria-label="Swaradhana AI Services">
        {/* Card 1: Note Visualiser */}
        <article className="service-card">
          <div>
            <div className="service-card-head">
              <div>
                <div className="service-tag">Indian Classical · Vocal Pitch</div>
                <h2 className="service-title">Note Visualiser</h2>
              </div>
              <span className="service-count-pill">
                {songCount === null ? "Vocal Studio" : `${songCount} processed`}
              </span>
            </div>

            <p className="service-desc">
              Isolate vocals with stem separation, trace continuous 10 ms pitch curves with RMVPE,
              auto-detect tonic (Sa), and study gamakas in Devanagari, Latin Sargam, or Western
              notation.
            </p>
          </div>

          <div className="service-preview" aria-hidden="true">
            <div className="preview-header">
              <span>Pitch Contour · 10 ms resolution</span>
              <span>Sa = D#4</span>
            </div>
            <svg width="100%" height="44" viewBox="0 0 360 44" preserveAspectRatio="none">
              <line x1="0" y1="12" x2="360" y2="12" stroke="#242424" strokeDasharray="4 4" />
              <line x1="0" y1="28" x2="360" y2="28" stroke="#242424" strokeDasharray="4 4" />
              <path
                d="M 8 34 Q 55 34, 85 20 T 170 16 T 255 24 T 350 10"
                fill="none"
                stroke="#1db954"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
            <div className="preview-pill-row">
              <span className="preview-swara">सा Sa</span>
              <span className="preview-swara">रे Re</span>
              <span className="preview-swara active">ग Ga</span>
              <span className="preview-swara">म' Ma'</span>
              <span className="preview-swara">प Pa</span>
            </div>
          </div>

          <ul className="service-bullets">
            <li><span className="bullet-dot" />Vocal &amp; instrumental stem switcher</li>
            <li><span className="bullet-dot" />Automatic Sa / Thaat tonic detection</li>
            <li><span className="bullet-dot" />Interactive note loop &amp; slow-down</li>
            <li><span className="bullet-dot" />Synthesized tanpura / reference tone</li>
          </ul>

          <div className="service-card-footer">
            <a href="/note-visualiser.html" className="home-btn home-btn-primary service-launch">
              Open Note Visualiser →
            </a>
          </div>
        </article>

        {/* Card 2: Chord Finder */}
        <article className="service-card">
          <div>
            <div className="service-card-head">
              <div>
                <div className="service-tag coral">Western Harmony · AI Chords</div>
                <h2 className="service-title">Chord Finder</h2>
              </div>
              <span className="service-count-pill">
                {chordCount === null ? "BTC Transformer" : `${chordCount} analyzed`}
              </span>
            </div>

            <p className="service-desc">
              Upload any song to extract 170-class chord progressions in seconds using a
              Bi-directional Transformer + Viterbi HMM, complete with synced playback and live
              diagrams.
            </p>
          </div>

          <div className="service-preview" aria-hidden="true">
            <div className="preview-header">
              <span>Now Playing · Synced Timeline</span>
              <span>Capo 3 · Easy</span>
            </div>
            <div className="preview-chord-row">
              <div className="preview-chord-box active">
                <div className="preview-chord-name">G</div>
                <div className="preview-chord-sub">Now</div>
              </div>
              <div className="preview-chord-box">
                <div className="preview-chord-name">Em</div>
                <div className="preview-chord-sub">Next</div>
              </div>
              <div className="preview-chord-box">
                <div className="preview-chord-name">C</div>
                <div className="preview-chord-sub">After</div>
              </div>
            </div>
            <div className="preview-pill-row">
              <span className="preview-swara active">Guitar SVGs</span>
              <span className="preview-swara">Keyboard SVGs</span>
              <span className="preview-swara">Transpose ±11</span>
            </div>
          </div>

          <ul className="service-bullets">
            <li><span className="bullet-dot" />Fast CPU inference (~1–3s/song)</li>
            <li><span className="bullet-dot" />216+ Guitar &amp; Piano SVG voicings</li>
            <li><span className="bullet-dot" />Beginner Mode + auto Capo solver</li>
            <li><span className="bullet-dot" />Click-to-seek synced chord timeline</li>
          </ul>

          <div className="service-card-footer">
            <a href="/chord-finder.html" className="home-btn home-btn-secondary service-launch">
              Open Chord Finder →
            </a>
          </div>
        </article>
      </section>

      <section className="home-pillars" aria-label="Architecture highlights">
        <div className="pillar-card">
          <h3 className="pillar-title">Precision Pitch &amp; Gamaka</h3>
          <p className="pillar-desc">
            Stem-isolated vocal F0 curves render microtonal slides, komal/tivra intervals, and
            sustained notes without harmonic clutter.
          </p>
        </div>
        <div className="pillar-card">
          <h3 className="pillar-title">Instant Harmonic Timeline</h3>
          <p className="pillar-desc">
            Overlapping CQT Transformer windows with HMM smoothing detect clean chord changes
            straight from full-mix audio.
          </p>
        </div>
        <div className="pillar-card">
          <h3 className="pillar-title">Practice-Ready Controls</h3>
          <p className="pillar-desc">
            Loop difficult swaras, shift Sa or transpose semitones, and view optimal beginner capo
            fingerings side by side.
          </p>
        </div>
      </section>

      <footer className="home-footer">
        Swaradhana AI — Classical Sargam &amp; Western Chord Practice Suite
      </footer>
    </div>
  );
}
