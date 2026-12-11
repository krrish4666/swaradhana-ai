import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeCanvasHeight,
  renderVisualizerFrame,
  type NoteHitBox,
  type RenderTelemetry,
} from "./canvasRenderer";
import {
  buildLineScreens,
  computePitchRange,
  WEST,
  findActiveNote,
  findAdjacentNote,
  hzToFractionalMidi,
  midiToWestern,
  resolveDefaultSaHz,
} from "./music";
import type { Note, Song, SongStatus, SongSummary, TrackName } from "./types";

declare global {
  interface Window {
    __SARGAM_SYNC__?: Omit<RenderTelemetry, "noteHitBoxes"> & {
      actualAudioTime: number;
      syncDeltaMs: number;
      paused: boolean;
      readyState: number;
      canvasWidth: number;
      canvasHeight: number;
      viewportWidth: number;
      viewportHeight: number;
      pageScrollX: number;
      pageScrollY: number;
    };
  }
}

type SourceMode = "backend" | "local";

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00.0";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(1)}`;
}

export function App() {
  const [mode, setMode] = useState<SourceMode>("backend");
  const [drawerOpen, setDrawerOpen] = useState(true);

  // Backend state
  const [songsList, setSongsList] = useState<SongSummary[]>([]);
  const [backendAvailable, setBackendAvailable] = useState(true);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadLyrics, setUploadLyrics] = useState("");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<SongStatus | null>(null);
  const [uiError, setUiError] = useState<string | null>(null);

  // Local offline files state
  const [localAudioUrls, setLocalAudioUrls] = useState<Partial<Record<TrackName, string>>>({});
  const localUrlsRef = useRef<Partial<Record<TrackName, string>>>({});

  // Active song & player state
  const [song, setSong] = useState<Song | null>(null);
  const [saHz, setSaHz] = useState<number>(261.63);
  const [track, setTrack] = useState<TrackName>("original");
  const [speed, setSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Verification controls
  const [showFullLine, setShowFullLine] = useState(false);
  const [showPitchCurve, setShowPitchCurve] = useState(true);
  const [loopNoteId, setLoopNoteId] = useState<string | null>(null);

  // Canvas container sizing
  const graphPaneRef = useRef<HTMLDivElement | null>(null);
  const [paneSize, setPaneSize] = useState({ width: 1000, height: 560 });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const hitBoxesRef = useRef<NoteHitBox[]>([]);
  const pendingSeekRef = useRef<{ time: number; resume: boolean } | null>(null);

  const fetchSongsList = useCallback(async () => {
    try {
      const res = await fetch("/api/songs");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSongsList(data.songs ?? []);
      setBackendAvailable(true);
    } catch {
      setBackendAvailable(false);
    }
  }, []);

  useEffect(() => {
    fetchSongsList();
  }, [fetchSongsList]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(localUrlsRef.current)) {
        if (url) URL.revokeObjectURL(url);
      }
    };
  }, []);

  // Track exact graph-pane inner dimensions (clientWidth/clientHeight) for >= 28px rows
  useEffect(() => {
    const el = graphPaneRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setPaneSize({ width: w, height: h });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener("resize", updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, [song]);

  const loadBackendSong = useCallback(async (songId: string) => {
    setUiError(null);
    try {
      const res = await fetch(`/api/songs/${encodeURIComponent(songId)}`);
      if (!res.ok) throw new Error(`Failed to load song (${res.status})`);
      const loaded: Song = await res.json();
      setMode("backend");
      setSong(loaded);
      setSaHz(resolveDefaultSaHz(loaded));
      setTrack("original");
      setCurrentTime(0);
      setDuration(loaded.duration);
      setIsPlaying(false);
      setLoopNoteId(null);
      setDrawerOpen(false);
    } catch (err) {
      setUiError(err instanceof Error ? err.message : "Failed to load song");
    }
  }, []);

  // Poll processing job status
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;

    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/songs/${encodeURIComponent(activeJobId)}/status`);
        if (!res.ok) return;
        const st: SongStatus = await res.json();
        if (cancelled) return;
        setJobStatus(st);
        if (st.status === "done") {
          window.clearInterval(timer);
          setActiveJobId(null);
          await fetchSongsList();
          await loadBackendSong(st.id);
        } else if (st.status === "error") {
          window.clearInterval(timer);
          setActiveJobId(null);
          setUiError(st.error || "Processing failed");
        }
      } catch {
        // Keep polling on transient proxy errors
      }
    }, 500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobId, fetchSongsList, loadBackendSong]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      setUiError("Please choose an MP3 or WAV audio file.");
      return;
    }
    setUiError(null);
    const form = new FormData();
    form.append("audio", uploadFile);
    form.append("lyrics", uploadLyrics);
    if (uploadTitle.trim()) form.append("title", uploadTitle.trim());

    try {
      const res = await fetch("/api/songs", { method: "POST", body: form });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || `Upload failed (${res.status})`);
      }
      const { id } = await res.json();
      setActiveJobId(id);
      setJobStatus({ id, status: "queued", stage: "queued", progress: 0, error: null });
    } catch (err) {
      setUiError(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const handleLocalSongJson = async (file: File | undefined) => {
    if (!file) return;
    setUiError(null);
    try {
      const text = await file.text();
      const parsed: Song = JSON.parse(text);
      setMode("local");
      setSong(parsed);
      setSaHz(resolveDefaultSaHz(parsed));
      setCurrentTime(0);
      setDuration(parsed.duration);
      setIsPlaying(false);
      setLoopNoteId(null);
      if (localUrlsRef.current.original) {
        setDrawerOpen(false);
      }
    } catch (err) {
      setUiError(err instanceof Error ? err.message : "Invalid song.json");
    }
  };

  const handleLocalAudioFile = (targetTrack: TrackName, file: File | undefined) => {
    if (!file) return;
    const prevUrl = localUrlsRef.current[targetTrack];
    if (prevUrl) URL.revokeObjectURL(prevUrl);
    const url = URL.createObjectURL(file);
    localUrlsRef.current = { ...localUrlsRef.current, [targetTrack]: url };
    setLocalAudioUrls({ ...localUrlsRef.current });
    setMode("local");
    setTrack(targetTrack);
    if (song && targetTrack === "original") {
      setDrawerOpen(false);
    }
  };

  const audioSrc = useMemo(() => {
    if (!song) return "";
    if (mode === "local") {
      return localAudioUrls[track] || localAudioUrls.original || "";
    }
    return `/api/songs/${encodeURIComponent(song.id)}/audio?track=${track}`;
  }, [song, mode, track, localAudioUrls]);

  const pitchRange = useMemo(
    () => (song ? computePitchRange(song) : { minMidi: 57, maxMidi: 72 }),
    [song]
  );
  const lineScreens = useMemo(() => (song ? buildLineScreens(song) : []), [song]);

  const canvasHeight = useMemo(
    () => computeCanvasHeight(paneSize.height, pitchRange.minMidi, pitchRange.maxMidi),
    [paneSize.height, pitchRange.minMidi, pitchRange.maxMidi]
  );

  const loopNote = useMemo(
    () => (song && loopNoteId ? song.notes.find((n) => n.id === loopNoteId) ?? null : null),
    [song, loopNoteId]
  );

  const drawFrame = useCallback(
    (timeOverride?: number) => {
      const canvas = canvasRef.current;
      const audio = audioRef.current;
      if (!canvas || !song) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const logicalW = Math.max(320, paneSize.width);
      const logicalH = Math.max(240, canvasHeight);
      const targetW = Math.round(logicalW * dpr);
      const targetH = Math.round(logicalH * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const t = timeOverride ?? audio?.currentTime ?? currentTime;
      const telemetry = renderVisualizerFrame(ctx, {
        width: logicalW,
        height: logicalH,
        song,
        screens: lineScreens,
        minMidi: pitchRange.minMidi,
        maxMidi: pitchRange.maxMidi,
        saHz,
        currentTime: t,
        showFullLine,
        showPitchCurve,
        loopNoteId,
      });

      hitBoxesRef.current = telemetry.noteHitBoxes;
      const { noteHitBoxes: _ignore, ...telemetrySummary } = telemetry;
      const actual = audio ? audio.currentTime : t;
      window.__SARGAM_SYNC__ = {
        ...telemetrySummary,
        actualAudioTime: actual,
        syncDeltaMs: Math.abs(actual - telemetry.drawnTime) * 1000,
        paused: audio ? audio.paused : true,
        readyState: audio ? audio.readyState : 0,
        canvasWidth: logicalW,
        canvasHeight: logicalH,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        pageScrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        pageScrollY: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      };
    },
    [
      song,
      paneSize.width,
      canvasHeight,
      lineScreens,
      pitchRange,
      saHz,
      currentTime,
      showFullLine,
      showPitchCurve,
      loopNoteId,
    ]
  );

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed, audioSrc]);

  useEffect(() => {
    drawFrame();
  }, [drawFrame]);

  // Continuous requestAnimationFrame loop (handles note-loop wrap + canvas sync)
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    const tick = () => {
      const audio = audioRef.current;
      if (audio) {
        if (loopNote && audio.currentTime >= loopNote.end) {
          audio.currentTime = loopNote.start;
        }
        const t = audio.currentTime;
        setCurrentTime(t);
        drawFrame(t);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, loopNote, drawFrame]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioSrc) return;
    if (audio.paused) {
      if (loopNote && (audio.currentTime < loopNote.start || audio.currentTime > loopNote.end)) {
        audio.currentTime = loopNote.start;
      }
      try {
        await audio.play();
        setIsPlaying(true);
      } catch (err) {
        setUiError(err instanceof Error ? err.message : "Audio playback failed");
      }
    } else {
      audio.pause();
      setIsPlaying(false);
      drawFrame(audio.currentTime);
    }
  }, [audioSrc, loopNote, drawFrame]);

  const handleSeek = useCallback(
    (newTime: number) => {
      const audio = audioRef.current;
      setCurrentTime(newTime);
      if (audio) {
        audio.currentTime = newTime;
        drawFrame(newTime);
      }
    },
    [drawFrame]
  );

  const jumpToNote = useCallback(
    (note: Note | null, enableLoop = false) => {
      if (!note) return;
      if (enableLoop || loopNoteId !== null) {
        setLoopNoteId(note.id);
      }
      handleSeek(note.start);
    },
    [loopNoteId, handleSeek]
  );

  const handleStepNote = useCallback(
    (direction: -1 | 1) => {
      if (!song) return;
      const curNote = findActiveNote(song.notes, currentTime);
      const target = findAdjacentNote(
        song.notes,
        currentTime,
        direction,
        loopNoteId ?? curNote?.id ?? null
      );
      if (target) {
        jumpToNote(target, loopNoteId !== null);
      }
    },
    [song, currentTime, loopNoteId, jumpToNote]
  );

  // Keyboard shortcuts: Space = play/pause, Left/Right = prev/next note, Escape = clear loop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        handleStepNote(-1);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        handleStepNote(1);
      } else if (e.code === "Escape") {
        setLoopNoteId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePlay, handleStepNote]);

  const handleCanvasClick = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const hit = hitBoxesRef.current.find(
      (b) => x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 4 && y <= b.y + b.h + 4
    );
    if (!hit) {
      setLoopNoteId(null);
      return;
    }

    if (loopNoteId === hit.note.id) {
      setLoopNoteId(null);
      return;
    }

    setLoopNoteId(hit.note.id);
    handleSeek(hit.note.start);
    const audio = audioRef.current;
    if (audio && audioSrc && audio.paused) {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        // Allow looping selection even if autoplay blocked
      }
    }
  };

  const handleTrackSwitch = (nextTrack: TrackName) => {
    const audio = audioRef.current;
    if (audio) {
      pendingSeekRef.current = { time: audio.currentTime, resume: !audio.paused };
    }
    setTrack(nextTrack);
  };

  const handleSaChange = async (newSaHz: number) => {
    if (!Number.isFinite(newSaHz) || newSaHz <= 0) return;
    setSaHz(newSaHz);
    if (mode === "backend" && song) {
      try {
        await fetch(`/api/songs/${encodeURIComponent(song.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sa_hz: newSaHz }),
        });
      } catch {
        // Non-blocking
      }
    }
  };

  return (
    <div className="app-viewport">
      {/* Top Bar */}
      <header className="top-bar">
        <div className="top-left">
          <button
            type="button"
            className={`btn ${drawerOpen ? "active" : ""}`}
            onClick={() => setDrawerOpen((v) => !v)}
            data-testid="drawer-toggle"
          >
            {drawerOpen ? "✕ Close Drawer" : "☰ Songs & Upload"}
          </button>
          <span className="brand-title">Sargam Visualizer</span>
          {song && <span className="song-badge">{song.title}</span>}
        </div>

        <div className="top-right">
          <span className="shortcut-hint">
            Space: Play/Pause · ←/→: Prev/Next Note · Click note: Loop
          </span>
          <button
            type="button"
            className={`toggle-pill ${showFullLine ? "active" : ""}`}
            onClick={() => setShowFullLine((v) => !v)}
            data-testid="toggle-full-line"
          >
            {showFullLine ? "✓ Show full line" : "Show full line"}
          </button>
          <button
            type="button"
            className={`toggle-pill ${showPitchCurve ? "active" : ""}`}
            onClick={() => setShowPitchCurve((v) => !v)}
            data-testid="toggle-pitch-curve"
          >
            {showPitchCurve ? "✓ Pitch curve" : "Pitch curve"}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="workspace">
        {drawerOpen && (
          <>
            <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />
            <aside className="side-drawer" data-testid="side-drawer">
              <div className="drawer-header">
                <strong style={{ fontSize: "0.95rem" }}>Songs & Upload</strong>
                <button type="button" className="btn" onClick={() => setDrawerOpen(false)}>
                  ✕
                </button>
              </div>

              <div className="tabs">
                <button
                  type="button"
                  className={`btn ${mode === "backend" ? "active" : ""}`}
                  onClick={() => setMode("backend")}
                >
                  Backend API
                </button>
                <button
                  type="button"
                  className={`btn ${mode === "local" ? "active" : ""}`}
                  onClick={() => setMode("local")}
                >
                  Local Files
                </button>
              </div>

              {mode === "backend" ? (
                <>
                  <form onSubmit={handleUpload}>
                    <div className="form-group">
                      <label htmlFor="audio-upload">Audio (MP3 or WAV)</label>
                      <input
                        id="audio-upload"
                        type="file"
                        accept=".mp3,.wav,audio/*"
                        onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="song-title">Title (optional)</label>
                      <input
                        id="song-title"
                        type="text"
                        placeholder="My song"
                        value={uploadTitle}
                        onChange={(e) => setUploadTitle(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="song-lyrics">Lyrics (one line per sung line)</label>
                      <textarea
                        id="song-lyrics"
                        placeholder="Paste lyrics here..."
                        value={uploadLyrics}
                        onChange={(e) => setUploadLyrics(e.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn gold"
                      style={{ width: "100%" }}
                      disabled={!backendAvailable || activeJobId !== null}
                    >
                      {activeJobId ? "Processing..." : "Upload & Analyze"}
                    </button>
                  </form>

                  {jobStatus && jobStatus.status !== "done" && (
                    <div className="status-box" data-testid="job-status">
                      <div>
                        Stage: <strong>{jobStatus.stage}</strong> ({jobStatus.progress}%)
                      </div>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${jobStatus.progress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 6,
                      }}
                    >
                      <span className="hud-label">
                        Processed Songs {!backendAvailable && "(API offline)"}
                      </span>
                      <button type="button" className="btn" onClick={fetchSongsList}>
                        Refresh
                      </button>
                    </div>
                    <div className="song-list">
                      {songsList.length === 0 ? (
                        <div style={{ fontSize: "0.8rem", color: "#64748b" }}>
                          No processed songs yet.
                        </div>
                      ) : (
                        songsList.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`song-item ${song?.id === item.id ? "active" : ""}`}
                            onClick={() => item.status === "done" && loadBackendSong(item.id)}
                          >
                            <span>{item.title}</span>
                            <span style={{ fontSize: "0.75rem", color: "#94a3b8" }}>
                              {item.status === "done" ? `${item.duration.toFixed(1)}s` : item.status}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <div className="form-group">
                    <label htmlFor="local-song-json">song.json</label>
                    <input
                      id="local-song-json"
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => handleLocalSongJson(e.target.files?.[0])}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="local-original">Original Audio (WAV/MP3)</label>
                    <input
                      id="local-original"
                      type="file"
                      accept="audio/*,.wav,.mp3"
                      onChange={(e) => handleLocalAudioFile("original", e.target.files?.[0])}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="local-vocals">Vocals Stem (optional)</label>
                    <input
                      id="local-vocals"
                      type="file"
                      accept="audio/*,.wav,.mp3"
                      onChange={(e) => handleLocalAudioFile("vocals", e.target.files?.[0])}
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="local-inst">Instrumental Stem (optional)</label>
                    <input
                      id="local-inst"
                      type="file"
                      accept="audio/*,.wav,.mp3"
                      onChange={(e) => handleLocalAudioFile("instrumental", e.target.files?.[0])}
                    />
                  </div>
                </div>
              )}

              {uiError && <div className="error-text">{uiError}</div>}
            </aside>
          </>
        )}

        {/* Main Graph Viewport (>= 80% of screen width) */}
        <div className="graph-pane" ref={graphPaneRef} data-testid="graph-pane">
          {song ? (
            <canvas
              ref={canvasRef}
              style={{
                width: `${paneSize.width}px`,
                height: `${canvasHeight}px`,
              }}
              onClick={handleCanvasClick}
              data-testid="sargam-canvas"
            />
          ) : (
            <div className="empty-graph">
              <h2 style={{ color: "#e2e8f0", margin: 0 }}>Select or Upload a Song</h2>
              <p style={{ margin: 0, maxWidth: 420, lineHeight: 1.5 }}>
                Open <strong>Songs &amp; Upload</strong> to pick a processed song, upload new
                audio + lyrics, or load a local <code>song.json</code> offline.
              </p>
              <button
                type="button"
                className="btn gold"
                onClick={() => setDrawerOpen(true)}
              >
                Open Songs &amp; Upload
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Controls Bar */}
      <footer className="bottom-bar" data-testid="bottom-bar">
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          preload="auto"
          onLoadedMetadata={(e) => {
            const a = e.currentTarget;
            if (Number.isFinite(a.duration) && a.duration > 0) {
              setDuration(a.duration);
            }
            a.playbackRate = speed;
            if (pendingSeekRef.current) {
              const { time, resume } = pendingSeekRef.current;
              pendingSeekRef.current = null;
              a.currentTime = time;
              if (resume) {
                a.play().then(() => setIsPlaying(true)).catch(() => {});
              }
            }
            drawFrame(a.currentTime);
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            if (e.currentTarget.paused) drawFrame(t);
          }}
          onSeeked={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            drawFrame(t);
          }}
          onEnded={() => {
            if (loopNote && audioRef.current) {
              audioRef.current.currentTime = loopNote.start;
              audioRef.current.play().catch(() => setIsPlaying(false));
              return;
            }
            setIsPlaying(false);
            if (audioRef.current) drawFrame(audioRef.current.currentTime);
          }}
        />

        <div className="btn-group">
          <button
            type="button"
            className="btn gold"
            onClick={togglePlay}
            disabled={!song || !audioSrc}
            data-testid="play-pause-btn"
          >
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => handleStepNote(-1)}
            disabled={!song || song.notes.length === 0}
            title="Previous note (Left arrow)"
            data-testid="prev-note-btn"
          >
            ←
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => handleStepNote(1)}
            disabled={!song || song.notes.length === 0}
            title="Next note (Right arrow)"
            data-testid="next-note-btn"
          >
            →
          </button>
        </div>

        <input
          type="range"
          className="seek-slider"
          min={0}
          max={Math.max(duration, song?.duration ?? 0, 0.1)}
          step={0.01}
          value={currentTime}
          disabled={!song}
          onChange={(e) => handleSeek(parseFloat(e.target.value))}
          aria-label="Seek audio"
          data-testid="seek-slider"
        />

        <span className="time-readout" data-testid="time-readout">
          {formatTime(currentTime)} / {formatTime(duration || song?.duration || 0)}
        </span>

        <div className="btn-group">
          {(["original", "vocals", "instrumental"] as TrackName[]).map((tr) => {
            const disabled =
              !song || (mode === "local" && tr !== "original" && !localAudioUrls[tr]);
            return (
              <button
                key={tr}
                type="button"
                disabled={disabled}
                className={`btn ${track === tr ? "active" : ""}`}
                onClick={() => handleTrackSwitch(tr)}
              >
                {tr === "original" ? "Orig" : tr === "vocals" ? "Vocals" : "Inst"}
              </button>
            );
          })}
        </div>

        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => setSpeed(parseFloat(e.target.value))}
          disabled={!song}
        >
          {[0.5, 0.75, 1, 1.25, 1.5].map((s) => (
            <option key={s} value={s}>
              {s}x
            </option>
          ))}
        </select>

        <div className="sa-controls">
          <span style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 600 }}>Key / Sa</span>
          {(() => {
            const detectedSaHz = song ? resolveDefaultSaHz(song) : saHz;
            const detectedFracMidi = hzToFractionalMidi(detectedSaHz);
            const detectedMidi = Math.round(detectedFracMidi);
            const detectedPc = ((detectedMidi % 12) + 12) % 12;
            const tuningOffsetSt = detectedFracMidi - detectedMidi;

            const currentMidi = Math.round(hzToFractionalMidi(saHz));
            const currentPc = ((currentMidi % 12) + 12) % 12;
            const octave = Math.floor(currentMidi / 12) - 1;
            const isModified = Boolean(song && Math.abs(saHz - detectedSaHz) > 0.25);

            return (
              <>
                <select
                  aria-label="Sa key"
                  data-testid="sa-key-select"
                  disabled={!song}
                  value={currentPc}
                  onChange={(e) => {
                    const pc = parseInt(e.target.value, 10);
                    if (!Number.isFinite(pc)) return;
                    const targetMidi = Math.round((detectedMidi - pc) / 12) * 12 + pc;
                    const nextHz = Number(
                      (440 * Math.pow(2, (targetMidi + tuningOffsetSt - 69) / 12)).toFixed(2)
                    );
                    handleSaChange(nextHz);
                  }}
                >
                  {WEST.map((name, pc) => (
                    <option key={name} value={pc}>
                      {name}
                      {song && pc === detectedPc ? " (Auto)" : ""}
                    </option>
                  ))}
                </select>
                <span
                  style={{ fontSize: "0.75rem", color: "#94a3b8", minWidth: "2.1rem" }}
                  title={`Detected tonic: ${midiToWestern(detectedMidi)} (${detectedSaHz.toFixed(2)} Hz)`}
                >
                  {`${WEST[currentPc]}${octave}`}
                </span>
                {isModified && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleSaChange(detectedSaHz)}
                    title={`Reset to detected key ${midiToWestern(detectedMidi)}`}
                  >
                    Auto
                  </button>
                )}
              </>
            );
          })()}
          <input
            aria-label="Sa frequency in Hz"
            className="sa-hz-input"
            type="number"
            step="0.1"
            min="50"
            max="1000"
            disabled={!song}
            value={Number(saHz.toFixed(2))}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              if (Number.isFinite(val) && val >= 50 && val <= 1000) {
                handleSaChange(val);
              }
            }}
          />
        </div>
      </footer>
    </div>
  );
}
