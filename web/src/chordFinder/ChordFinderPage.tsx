import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sun, Moon, Search, Trash2 } from "lucide-react";
import { ConfirmDeleteModal } from "../components/ui/confirm-delete-modal";
import { ChordDiagramModal } from "./ChordDiagramModal";
import { ChordTimeline } from "./ChordTimeline";
import { NowPlayingPanel } from "./NowPlayingPanel";
import {
  computeDifficulty,
  findActiveChordIndex,
  findOptimalCapo,
  getDisplayChord,
  type ChordEvent,
} from "./chordUtils";

interface ChordAnalysis {
  id: string;
  title: string;
  duration: number;
  chords: ChordEvent[];
  processing_time_ms: number;
}

interface ChordSummary {
  id: string;
  title: string;
  duration: number;
  chord_count: number;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function ChordFinderPage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<ChordSummary[]>([]);
  const [analysis, setAnalysis] = useState<ChordAnalysis | null>(null);

  const [transpose, setTranspose] = useState(0);
  const [beginnerMode, setBeginnerMode] = useState(false);
  const [nppMode, setNppMode] = useState<"diagram" | "chords">(
    () => (localStorage.getItem("swaram-npp-mode") === "chords" ? "chords" : "diagram"),
  );
  const [nppInstrument, setNppInstrument] = useState<"guitar" | "keyboard">(
    () => (localStorage.getItem("swaram-npp-instrument") === "keyboard" ? "keyboard" : "guitar"),
  );

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem("swaradhana-theme");
      return stored === "dark" ? "dark" : "light";
    }
    return "light";
  });

  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("swaradhana-theme", theme);
  }, [theme]);

  const [modalChord, setModalChord] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChordSummary | null>(null);
  const [isDeletingItem, setIsDeletingItem] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeIdx, setActiveIdx] = useState(-1);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const traceFillRef = useRef<HTMLDivElement | null>(null);
  const lastActiveIdxRef = useRef(-1);
  const rafRef = useRef<number | null>(null);

  const fetchHistory = useCallback(async () => {
    try {
      const resp = await fetch("/api/chords");
      if (!resp.ok) return;
      const payload = (await resp.json()) as { analyses?: ChordSummary[] };
      if (Array.isArray(payload.analyses)) {
        setHistory(payload.analyses);
      }
    } catch {
      // ignore offline startup hiccup
    }
  }, []);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const loadAnalysis = useCallback(async (id: string) => {
    setError(null);
    try {
      const resp = await fetch(`/api/chords/${encodeURIComponent(id)}`);
      if (!resp.ok) throw new Error(`Failed to load analysis (${resp.status})`);
      const data = (await resp.json()) as ChordAnalysis;
      setAnalysis(data);
      setTranspose(0);
      setActiveIdx(-1);
      lastActiveIdxRef.current = -1;
      setCurrentTime(0);
      setIsPlaying(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load chord analysis.");
    }
  }, []);

  const handleAnalyze = async () => {
    if (!selectedFile || loading) return;
    setLoading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("audio", selectedFile);
      if (titleInput.trim()) form.append("title", titleInput.trim());

      const resp = await fetch("/api/chords/analyze", { method: "POST", body: form });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(typeof data?.detail === "string" ? data.detail : `HTTP ${resp.status}`);
      }
      setAnalysis(data as ChordAnalysis);
      setTranspose(0);
      setActiveIdx(-1);
      lastActiveIdxRef.current = -1;
      setCurrentTime(0);
      setIsPlaying(false);
      await fetchHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chord analysis failed.");
    } finally {
      setLoading(false);
    }
  };

  const updateTrace = useCallback(
    (idx: number, time: number) => {
      const el = traceFillRef.current;
      if (!el) return;
      const chords = analysis?.chords;
      if (!chords || idx < 0 || idx >= chords.length) {
        el.style.transform = "scaleX(0)";
        return;
      }
      const cur = chords[idx];
      const next = chords[idx + 1];
      const end = next ? next.time : cur.time + cur.duration;
      const span = end - cur.time;
      const progress = span > 0 ? Math.min(1, Math.max(0, (time - cur.time) / span)) : 0;
      el.style.transform = `scaleX(${progress.toFixed(3)})`;
    },
    [analysis],
  );

  const syncOnce = useCallback(() => {
    const audio = audioRef.current;
    const chords = analysis?.chords;
    if (!audio || !chords) return;
    const t = audio.currentTime;
    const idx = findActiveChordIndex(chords, t);
    updateTrace(idx, t);
    if (idx !== lastActiveIdxRef.current) {
      lastActiveIdxRef.current = idx;
      setActiveIdx(idx);
    }
  }, [analysis, updateTrace]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const tick = () => {
      syncOnce();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, syncOnce]);

  const handleSeekTo = useCallback(
    (time: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.currentTime = time;
      setCurrentTime(time);
      lastActiveIdxRef.current = -1;
      syncOnce();
      if (audio.paused) {
        audio.play().catch(() => {});
      }
    },
    [syncOnce],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget || isDeletingItem) return;
    setIsDeletingItem(true);
    setDeleteError(null);
    const targetId = deleteTarget.id;
    const wasActive = analysis?.id === targetId;

    if (wasActive) {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      setIsPlaying(false);
      setActiveIdx(-1);
      lastActiveIdxRef.current = -1;
      setCurrentTime(0);
      setDuration(0);
      setAnalysis(null);
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }

    try {
      const resp = await fetch(`/api/chords/${encodeURIComponent(targetId)}`, {
        method: "DELETE",
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(typeof body?.detail === "string" ? body.detail : `HTTP ${resp.status}`);
      }
      setHistory((prev) => prev.filter((item) => item.id !== targetId));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete chord analysis.");
    } finally {
      setIsDeletingItem(false);
    }
  }, [deleteTarget, isDeletingItem, analysis?.id]);

  const capoPosition = useMemo(() => {
    if (!beginnerMode || !analysis?.chords.length) return 0;
    return findOptimalCapo(analysis.chords, transpose).capo;
  }, [beginnerMode, analysis, transpose]);

  const difficulty = useMemo(() => {
    if (!beginnerMode || !analysis?.chords.length) return null;
    return computeDifficulty(analysis.chords, capoPosition, transpose);
  }, [beginnerMode, analysis, capoPosition, transpose]);

  const uniqueDisplayChords = useMemo(() => {
    if (!analysis?.chords) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const evt of analysis.chords) {
      const display = getDisplayChord(evt.chord, beginnerMode, capoPosition, transpose);
      if (!seen.has(display)) {
        seen.add(display);
        out.push(display);
      }
    }
    return out;
  }, [analysis, beginnerMode, capoPosition, transpose]);

  const filteredHistory = useMemo(() => {
    if (!searchQuery.trim()) return history;
    const q = searchQuery.toLowerCase();
    return history.filter((item) => item.title.toLowerCase().includes(q));
  }, [history, searchQuery]);

  return (
    <div className="app-shell">
      {/* Top Navbar */}
      <header className="top-bar" role="banner">
        <div className="top-left">
          <a href="/" className="brand-link">
            <span className="brand-title">Swaradhana AI</span>
          </a>
        </div>

        <div className="top-center">
          <nav className="top-nav" aria-label="Services">
            <a href="/" className="top-nav-link">
              Home
            </a>
            <a href="/note-visualiser.html" className="top-nav-link">
              Note Visualiser
            </a>
            <a href="/chord-finder.html" className="top-nav-link active">
              Chord Finder
            </a>
          </nav>
        </div>

        <div className="top-right">
          {/* Navbar Search Input - always visible */}
          <div className="navbar-search">
            <Search className="navbar-search-icon" size={15} aria-hidden="true" />
            <input
              type="text"
              className="navbar-search-input"
              placeholder="Search songs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.code === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.currentTarget.value) {
                    setSearchQuery("");
                  } else {
                    e.currentTarget.blur();
                  }
                } else if (e.key === "Enter" && filteredHistory.length > 0) {
                  e.preventDefault();
                  loadAnalysis(filteredHistory[0].id);
                  e.currentTarget.blur();
                }
              }}
              aria-label="Search songs"
            />
            {searchQuery && (
              <button
                type="button"
                className="navbar-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          {/* Theme Toggle (Day / Night) */}
          <div
            className="tooltip-wrapper tooltip-bottom tooltip-align-right"
            aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            <button
              type="button"
              className="nav-icon-btn"
              onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
              aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {theme === "dark" ? (
                <Sun width="18" height="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <Moon width="18" height="18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              )}
            </button>
            <div className="tooltip" role="tooltip">
              {theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            </div>
          </div>
        </div>
      </header>

      <div className="cf-grid">
        <aside className="cf-sidebar">
          <div className="cf-card">
            <h1 className="cf-title">AI Chord Finder</h1>
            <p className="cf-subtitle">
              Upload any song (MP3, WAV, M4A, FLAC, OGG) to detect chords, transpose keys, and
              preview Guitar &amp; Keyboard voicings.
            </p>

            <div
              className={`cf-dropzone ${dragOver ? "drag-over" : ""}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) {
                  setSelectedFile(f);
                  if (!titleInput) setTitleInput(f.name.replace(/\.[^.]+$/, ""));
                }
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.flac,.m4a,.ogg,.opus,.aac,.wma,.webm,.mp4,audio/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setSelectedFile(f);
                    if (!titleInput) setTitleInput(f.name.replace(/\.[^.]+$/, ""));
                  }
                }}
              />
              <div className="cf-dropzone-title">
                {selectedFile ? selectedFile.name : "Choose or drop an audio file"}
              </div>
              <div className="cf-dropzone-hint">Up to 30 MB · 8 minutes max</div>
            </div>

            <div className="cf-field">
              <label className="cf-label" htmlFor="cf-song-title">
                Song Title (optional)
              </label>
              <input
                id="cf-song-title"
                className="cf-input"
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="e.g. Chahat"
              />
            </div>

            <button
              type="button"
              className="cf-btn cf-btn-primary"
              disabled={!selectedFile || loading}
              onClick={handleAnalyze}
            >
              {loading ? "Detecting Chords..." : "Detect Chords"}
            </button>

            {error && <div className="cf-error">{error}</div>}
          </div>

          <div className="cf-card">
            <h2 className="cf-title">Analyzed Songs</h2>
            {history.length === 0 ? (
              <p className="cf-subtitle">No chord analyses saved yet.</p>
            ) : filteredHistory.length === 0 ? (
              <p className="cf-subtitle">No songs matching &ldquo;{searchQuery}&rdquo;.</p>
            ) : (
              <div className="cf-history-list">
                {filteredHistory.map((item) => (
                  <div
                    key={item.id}
                    className={`cf-history-row ${analysis?.id === item.id ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className={`cf-history-item ${analysis?.id === item.id ? "active" : ""}`}
                      onClick={() => loadAnalysis(item.id)}
                    >
                      <span className="cf-history-name">{item.title}</span>
                      <span className="cf-history-meta">{item.chord_count} chords</span>
                    </button>
                    <button
                      type="button"
                      className="cf-history-delete-btn"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(item);
                      }}
                      aria-label={`Delete ${item.title}`}
                      title={`Permanently delete ${item.title}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <main className="cf-workspace">
          {!analysis ? (
            <div className="cf-card cf-empty">
              <p>Upload an audio file or pick a previously analyzed song to launch the Chord Player.</p>
            </div>
          ) : (
            <>
              <section className="cf-card">
                <div className="cf-song-header">
                  <h2 className="cf-song-title">{analysis.title}</h2>
                  <div className="cf-pills">
                    <span className="cf-pill">{analysis.chords.length} chord events</span>
                    <span className="cf-pill">{formatTime(analysis.duration)}</span>
                    <span className="cf-pill">{analysis.processing_time_ms} ms</span>
                    {beginnerMode && difficulty && (
                      <span className="cf-pill cf-pill-accent">
                        {capoPosition > 0 ? `Capo ${capoPosition}` : "No Capo"} · {difficulty}
                      </span>
                    )}
                  </div>
                </div>

                <div className="cf-toolbar">
                  <div className="cf-segmented" role="group" aria-label="Chord difficulty mode">
                    <button
                      type="button"
                      className={`cf-seg-btn ${!beginnerMode ? "active" : ""}`}
                      onClick={() => setBeginnerMode(false)}
                    >
                      Original
                    </button>
                    <button
                      type="button"
                      className={`cf-seg-btn ${beginnerMode ? "active" : ""}`}
                      onClick={() => setBeginnerMode(true)}
                    >
                      Beginner
                    </button>
                  </div>

                  <div className="cf-transpose">
                    <button
                      type="button"
                      className="cf-ctrl-btn"
                      onClick={() => setTranspose((v) => Math.max(-11, v - 1))}
                      aria-label="Transpose down"
                    >
                      -
                    </button>
                    <span className="cf-pill">
                      Transpose: {transpose > 0 ? `+${transpose}` : transpose}
                    </span>
                    <button
                      type="button"
                      className="cf-ctrl-btn"
                      onClick={() => setTranspose((v) => Math.min(11, v + 1))}
                      aria-label="Transpose up"
                    >
                      +
                    </button>
                    {transpose !== 0 && (
                      <button
                        type="button"
                        className="cf-ctrl-btn"
                        onClick={() => setTranspose(0)}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              </section>

              <section className="cf-card cf-player-bar">
                <audio
                  ref={audioRef}
                  src={`/api/chords/${encodeURIComponent(analysis.id)}/audio`}
                  preload="metadata"
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || analysis.duration)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => {
                    setIsPlaying(false);
                    lastActiveIdxRef.current = -1;
                    setActiveIdx(-1);
                    if (traceFillRef.current) traceFillRef.current.style.transform = "scaleX(0)";
                  }}
                />
                <button
                  type="button"
                  className="cf-play-btn"
                  aria-label={isPlaying ? "Pause" : "Play"}
                  onClick={() => {
                    const audio = audioRef.current;
                    if (!audio) return;
                    if (audio.paused) audio.play().catch(() => {});
                    else audio.pause();
                  }}
                >
                  {isPlaying ? "❚❚" : "▶"}
                </button>
                <input
                  type="range"
                  className="cf-seek"
                  min={0}
                  max={duration || analysis.duration || 1}
                  step={0.05}
                  value={currentTime}
                  aria-label="Seek audio"
                  onChange={(e) => handleSeekTo(Number(e.target.value))}
                />
                <span className="cf-time">
                  {formatTime(currentTime)} / {formatTime(duration || analysis.duration)}
                </span>
              </section>

              <NowPlayingPanel
                chords={analysis.chords}
                activeIdx={activeIdx}
                beginnerMode={beginnerMode}
                capoPosition={capoPosition}
                transpose={transpose}
                mode={nppMode}
                instrument={nppInstrument}
                traceFillRef={traceFillRef}
                onModeChange={(m) => {
                  setNppMode(m);
                  localStorage.setItem("swaram-npp-mode", m);
                }}
                onInstrumentChange={(inst) => {
                  setNppInstrument(inst);
                  localStorage.setItem("swaram-npp-instrument", inst);
                }}
                onSelectChord={(c) => setModalChord(c)}
              />

              <ChordTimeline
                chords={analysis.chords}
                activeIdx={activeIdx}
                beginnerMode={beginnerMode}
                capoPosition={capoPosition}
                transpose={transpose}
                onSeek={handleSeekTo}
              />

              <section className="cf-card">
                <h3 className="cf-title">Chords Used</h3>
                <div className="cf-chords-used">
                  {uniqueDisplayChords.map((chord) => (
                    <button
                      key={chord}
                      type="button"
                      className="cf-chord-badge"
                      onClick={() => setModalChord(chord)}
                    >
                      {chord}
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
        </main>
      </div>

      <ChordDiagramModal
        chordName={modalChord}
        initialInstrument={nppInstrument}
        onClose={() => setModalChord(null)}
      />

      <ConfirmDeleteModal
        isOpen={deleteTarget !== null}
        itemTitle={deleteTarget?.title ?? ""}
        itemTypeLabel="Chord Analysis"
        detailsText="The saved chord progression data and audio file for this song will be permanently deleted from disk."
        isDeleting={isDeletingItem}
        error={deleteError}
        onCancel={() => {
          if (!isDeletingItem) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
