import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeCanvasHeight,
  renderVisualizerFrame,
  type NoteHitBox,
  type RenderTelemetry,
  type TimeRange,
  ROW_HEIGHT,
  AXIS_TOP_PAD,
  AXIS_BOTTOM_PAD,
  Y_AXIS_WIDTH,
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
import { extractShapedNotes } from "./pitchShape";
import type { Note, Song, SongStatus, SongSummary, TrackName } from "./types";
import { FileUploadCard, type UploadedFile } from "@/components/ui/file-upload-card";
import { ConfirmDeleteModal } from "@/components/ui/confirm-delete-modal";
import { UploadCloud, Sun, Moon, Search, Trash2 } from "lucide-react";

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

const DEVANAGARI_LABELS = ["सा", "रे", "रे", "ग", "ग", "म", "म'", "प", "ध", "ध", "नि", "नि"];
const LATIN_SARGAM_LABELS = ["Sa", "re", "Re", "ga", "Ga", "Ma", "Ma'", "Pa", "dha", "Dha", "ni", "Ni"];
const KOMAL_INDICES = new Set([1, 3, 8, 10]);
const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5] as const;

interface LyricWordToken {
  text: string;
  start: number;
  end: number;
}

interface WordNoteGroup {
  token: LyricWordToken;
  notes: Note[];
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00.0";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  const ms = Math.floor((sec * 10) % 10);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}.${ms}`;
}

function formatTimeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

function formatNoteSargam(hz: number, saHz: number): { devanagari: string; latin: string; western: string } {
  const midi = Math.round(hzToFractionalMidi(hz));
  const saMidi = Math.round(hzToFractionalMidi(saHz));
  const st = midi - saMidi;
  const idx = ((st % 12) + 12) % 12;
  const octaveOffset = Math.floor(st / 12);
  const komal = KOMAL_INDICES.has(idx);

  const devBase = DEVANAGARI_LABELS[idx];
  const devanagari = `${devBase}${komal ? "_" : ""}${octaveOffset > 0 ? "'" : octaveOffset < 0 ? "." : ""}`;

  const latinBase = LATIN_SARGAM_LABELS[idx];
  const latin = octaveOffset > 0 ? `${latinBase}'` : octaveOffset < 0 ? `.${latinBase}` : latinBase;

  return {
    devanagari,
    latin,
    western: midiToWestern(midi),
  };
}

function buildLineWordTokens(
  text: string,
  lineStart: number,
  lineEnd: number,
  notes: Note[]
): LyricWordToken[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const start = notes.length > 0 ? Math.min(lineStart, notes[0].start) : lineStart;
  const end =
    notes.length > 0
      ? Math.max(lineEnd, notes[notes.length - 1].end)
      : Math.max(lineEnd, start + 0.5);
  const span = Math.max(0.1, end - start);

  const totalChars = words.reduce((sum, w) => sum + w.length, 0) || 1;
  let cursor = start;

  return words.map((word) => {
    const wordDuration = (word.length / totalChars) * span;
    const token: LyricWordToken = {
      text: word,
      start: cursor,
      end: cursor + wordDuration,
    };
    cursor += wordDuration;
    return token;
  });
}

// Defined at module scope so 60fps playback updates never remount buttons or cause hover jitter
function Tooltip({
  children,
  label,
  placement = "top",
  align = "center",
}: {
  children: React.ReactElement;
  label: string;
  placement?: "top" | "bottom";
  align?: "center" | "left" | "right";
}) {
  return (
    <div
      className={`tooltip-wrapper tooltip-${placement} tooltip-align-${align}`}
      aria-label={label}
    >
      {children}
      <div className="tooltip" role="tooltip">
        {label}
      </div>
    </div>
  );
}

export function App() {
  const [searchQuery, setSearchQuery] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isSongsMenuOpen, setIsSongsMenuOpen] = useState(false);
  const [isPlayerMenuOpen, setIsPlayerMenuOpen] = useState(false);

  // Theme state (light / dark) persisted across routes & reloads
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

  // Backend state
  const [songsList, setSongsList] = useState<SongSummary[]>([]);
  const [_backendAvailable, _setBackendAvailable] = useState(true);
  const [_uploadFile, _setUploadFile] = useState<File | null>(null);
  const [_uploadTitle, _setUploadTitle] = useState("");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<SongStatus | null>(null);
  const [_uiError, _setUiError] = useState<string | null>(null);

  // File upload state for new component
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<SongSummary | null>(null);
  const [isDeletingSong, setIsDeletingSong] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Active song & player state
  const [song, setSong] = useState<Song | null>(null);
  const [saHz, setSaHz] = useState<number>(261.63);
  const [track, setTrack] = useState<TrackName>("original");
  const [speed, setSpeed] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Display & loop controls
  const [showFullLine, setShowFullLine] = useState(false);
  const [showPitchCurve, setShowPitchCurve] = useState(true);
  const [loopNoteId, setLoopNoteId] = useState<string | null>(null);
  const [loopRegion, setLoopRegion] = useState<TimeRange | null>(null);
  const [dragSelection, setDragSelection] = useState<TimeRange | null>(null);
  const [selectLoopMode, setSelectLoopMode] = useState(false);
  const [isRegionDragging, setIsRegionDragging] = useState(false);
  const [hoverEdge, setHoverEdge] = useState<"start" | "end" | null>(null);

  // Timeline zoom, scroll & auto-follow state
  const [pixelsPerSecond, setPixelsPerSecond] = useState(90);
  const [scrollTop, setScrollTop] = useState(0);
  const [autoFollow, setAutoFollow] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  // Viewport & menu refs
  const graphViewportRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null);
  const stripScrollerRef = useRef<HTMLDivElement | null>(null);
  const activeChipRef = useRef<HTMLButtonElement | null>(null);
  const songsMenuRef = useRef<HTMLDivElement | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const playerMenuRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 1200, height: 500 });

  // Playback & interaction refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const hitBoxesRef = useRef<NoteHitBox[]>([]);
  const pendingSeekRef = useRef<{ time: number; resume: boolean } | null>(null);
  const isDraggingSeekRef = useRef(false);
  const isPanningRef = useRef(false);
  const didDragPanRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const regionDragRef = useRef<{ anchorTime: number; startX: number; isResize: boolean } | null>(null);
  const didRegionDragRef = useRef(false);
  const dragSelectionRef = useRef<TimeRange | null>(null);

  const fetchSongsList = useCallback(async () => {
    try {
      const res = await fetch("/api/songs");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSongsList(data.songs ?? []);
      _setBackendAvailable(true);
    } catch {
      _setBackendAvailable(false);
    }
  }, []);

  useEffect(() => {
    fetchSongsList();
  }, [fetchSongsList]);

  // Close Processed Songs notification menu when clicking outside both the menu and search bar
  useEffect(() => {
    if (!isSongsMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      const inSongsMenu = songsMenuRef.current?.contains(target) ?? false;
      const inSearch = searchContainerRef.current?.contains(target) ?? false;
      if (!inSongsMenu && !inSearch) {
        setIsSongsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isSongsMenuOpen]);

  // Close Small-Screen Player Hamburger menu when clicking outside
  useEffect(() => {
    if (!isPlayerMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (playerMenuRef.current && !playerMenuRef.current.contains(e.target as Node)) {
        setIsPlayerMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isPlayerMenuOpen]);

  // Measure graph viewport
  useEffect(() => {
    const el = graphViewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setViewportSize({ width: w, height: h });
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
    _setUiError(null);
    try {
      const res = await fetch(`/api/songs/${encodeURIComponent(songId)}`);
      if (!res.ok) throw new Error(`Failed to load song (${res.status})`);
      const loaded: Song = await res.json();
      setSong(loaded);
      setSaHz(resolveDefaultSaHz(loaded));
      setTrack("original");
      setCurrentTime(0);
      setDuration(loaded.duration);
      setIsPlaying(false);
      setLoopNoteId(null);
      setLoopRegion(null);
      setDragSelection(null);
      dragSelectionRef.current = null;
      setPixelsPerSecond(90);
      setAutoFollow(false);
      setIsSongsMenuOpen(false);
      setSearchQuery("");
    } catch (err) {
      _setUiError(err instanceof Error ? err.message : "Failed to load song");
    }
  }, []);

  // Poll backend processing status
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
        setUploadedFiles((prev) =>
          prev.map((f, idx) =>
            idx === 0
              ? {
                  ...f,
                  progress: st.progress,
                  status:
                    st.status === "done"
                      ? ("completed" as const)
                      : st.status === "error"
                        ? ("error" as const)
                        : ("uploading" as const),
                  errorMessage: st.error || undefined,
                }
              : f
          )
        );
        if (st.status === "done") {
          window.clearInterval(timer);
          setActiveJobId(null);
          setIsUploadModalOpen(false);
          setUploadedFiles([]);
          await fetchSongsList();
          await loadBackendSong(st.id);
        } else if (st.status === "error") {
          window.clearInterval(timer);
          setActiveJobId(null);
          _setUiError(st.error || "Processing failed");
        }
      } catch {
        // Ignore transient proxy errors while polling
      }
    }, 500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobId, fetchSongsList, loadBackendSong]);

  // Handlers for FileUploadCard component
  const handleFilesChange = useCallback((files: File[]) => {
    const newUploadedFiles: UploadedFile[] = files.map((file) => ({
      id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      file,
      progress: 0,
      status: "uploading" as const,
    }));
    setUploadedFiles(newUploadedFiles);
    
    // Auto-upload the first file if no job is active
    if (!activeJobId && !isUploading && files.length > 0) {
      const firstFile = files[0];
      _setUploadFile(firstFile);
      _setUploadTitle(firstFile.name.replace(/\.[^/.]+$/, ""));
      // Trigger upload
      const form = new FormData();
      form.append("audio", firstFile);
      if (firstFile.name.replace(/\.[^/.]+$/, "").trim()) {
        form.append("title", firstFile.name.replace(/\.[^/.]+$/, "").trim());
      }
      
      setIsUploading(true);
      setJobStatus({ id: "", status: "queued", stage: "queued", progress: 0, error: null });
      fetch("/api/songs", { method: "POST", body: form })
        .then(async (res) => {
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody.detail || `Upload failed (${res.status})`);
          }
          const { id } = await res.json();
          setActiveJobId(id);
          setJobStatus({ id, status: "queued", stage: "queued", progress: 0, error: null });
        })
        .catch((err) => {
          _setUiError(err instanceof Error ? err.message : "Upload failed");
          setJobStatus(null);
          setUploadedFiles((prev) => prev.map((f) => 
            f.id === newUploadedFiles[0].id ? { ...f, status: "error" as const } : f
          ));
        })
        .finally(() => {
          setIsUploading(false);
        });
    }
  }, [activeJobId, isUploading]);

  const handleFileRemove = useCallback((id: string) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const handleCloseUploadModal = useCallback(() => {
    if (isUploading || !!activeJobId) return;
    setIsUploadModalOpen(false);
    setUploadedFiles([]);
  }, [isUploading, activeJobId]);

  const handleConfirmDeleteSong = useCallback(async () => {
    if (!deleteTarget || isDeletingSong) return;
    setIsDeletingSong(true);
    setDeleteError(null);
    const targetId = deleteTarget.id;
    const wasActive = song?.id === targetId;

    if (wasActive) {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      setIsPlaying(false);
      setLoopNoteId(null);
      setLoopRegion(null);
      setDragSelection(null);
      dragSelectionRef.current = null;
      setCurrentTime(0);
      setDuration(0);
      setSong(null);
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }

    try {
      const res = await fetch(`/api/songs/${encodeURIComponent(targetId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.detail === "string" ? errBody.detail : `Delete failed (${res.status})`
        );
      }
      setSongsList((prev) => prev.filter((item) => item.id !== targetId));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete song.");
    } finally {
      setIsDeletingSong(false);
    }
  }, [deleteTarget, isDeletingSong, song?.id]);

  const audioSrc = useMemo(() => {
    if (!song) return "";
    return `/api/songs/${encodeURIComponent(song.id)}/audio?track=${track}`;
  }, [song, track]);

  const pitchRange = useMemo(
    () => (song ? computePitchRange(song) : { minMidi: 57, maxMidi: 72 }),
    [song]
  );
  const lineScreens = useMemo(() => (song ? buildLineScreens(song) : []), [song]);

  // Strip lyric text from screens passed to canvasRenderer so it never draws cut-off text inside the canvas
  const canvasScreens = useMemo(
    () => lineScreens.map((s) => ({ ...s, text: "" })),
    [lineScreens]
  );

  const plotWidth = Math.max(240, viewportSize.width - Y_AXIS_WIDTH * 2);
  const plotHeight = Math.max(200, viewportSize.height);

  const canvasHeight = useMemo(
    () => computeCanvasHeight(plotHeight, pitchRange.minMidi, pitchRange.maxMidi),
    [plotHeight, pitchRange.minMidi, pitchRange.maxMidi]
  );

  const virtualTimelineWidth = useMemo(() => {
    if (!song) return plotWidth;
    return Math.max(plotWidth, Math.ceil(song.duration * pixelsPerSecond));
  }, [song, plotWidth, pixelsPerSecond]);

  const displayNotes = useMemo(() => {
    if (!song) return [];
    if (!showPitchCurve || song.curve.hz.length === 0) return song.notes;
    return extractShapedNotes({
      hz: song.curve.hz,
      hopS: song.curve.hop_s,
      duration: song.duration,
      saHz,
      notes: song.notes,
    });
  }, [song, showPitchCurve, saHz]);

  const loopNote = useMemo(
    () => (loopNoteId ? displayNotes.find((n) => n.id === loopNoteId) ?? null : null),
    [displayNotes, loopNoteId]
  );

  const filteredSongs = useMemo(() => {
    if (!searchQuery.trim()) return songsList;
    const q = searchQuery.toLowerCase();
    return songsList.filter((s) => s.title.toLowerCase().includes(q));
  }, [songsList, searchQuery]);

  const activeLineIndex = useMemo(() => {
    if (!lineScreens.length) return 0;
    const idx = lineScreens.findIndex((s) => currentTime >= s.start && currentTime < s.end);
    return idx >= 0 ? idx : 0;
  }, [lineScreens, currentTime]);

  const activeScreen = lineScreens[activeLineIndex] ?? null;

  const activeLineNotes = useMemo(() => {
    if (!song || !activeScreen) return [];
    return displayNotes.filter(
      (n) => n.hz > 0 && n.end >= activeScreen.start - 0.02 && n.start <= activeScreen.end + 0.02
    );
  }, [song, displayNotes, activeScreen]);

  const currentActiveNote = useMemo(
    () => (song ? findActiveNote(displayNotes, currentTime) : null),
    [song, displayNotes, currentTime]
  );

  const activeDisplayMidi = useMemo(
    () =>
      currentActiveNote && currentActiveNote.hz > 0
        ? Math.round(hzToFractionalMidi(currentActiveNote.hz))
        : null,
    [currentActiveNote]
  );

  const passedDisplayMidis = useMemo(() => {
    const passed = new Set<number>();
    for (const n of displayNotes) {
      if (n.hz > 0 && n.start <= currentTime) {
        passed.add(Math.round(hzToFractionalMidi(n.hz)));
      }
    }
    return passed;
  }, [displayNotes, currentTime]);

  const livePitchText = useMemo(() => {
    if (!song || !currentActiveNote || currentActiveNote.hz <= 0) return "—";
    const midi = Math.round(hzToFractionalMidi(currentActiveNote.hz));
    return `${WEST[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1} · ${currentActiveNote.hz.toFixed(1)} Hz`;
  }, [song, currentActiveNote]);

  const selectedSaPc = useMemo(() => {
    const currentMidi = Math.round(hzToFractionalMidi(saHz));
    return ((currentMidi % 12) + 12) % 12;
  }, [saHz]);

  const autoSaPc = useMemo(() => {
    if (!song) return -1;
    return ((Math.round(hzToFractionalMidi(resolveDefaultSaHz(song))) % 12) + 12) % 12;
  }, [song]);

  const lineWordTokens = useMemo(() => {
    if (!activeScreen?.text) return [];
    return buildLineWordTokens(
      activeScreen.text,
      activeScreen.start,
      activeScreen.end,
      activeLineNotes
    );
  }, [activeScreen, activeLineNotes]);

  const activeWordIndex = useMemo(() => {
    if (!lineWordTokens.length) return -1;
    const idx = lineWordTokens.findIndex((w) => currentTime >= w.start && currentTime <= w.end);
    if (idx !== -1) return idx;
    return currentTime < lineWordTokens[0].start ? 0 : lineWordTokens.length - 1;
  }, [lineWordTokens, currentTime]);

  // Pair each lyric word token with the exact Sargam notes sung during that word
  const wordNoteGroups = useMemo<WordNoteGroup[]>(() => {
    if (!activeScreen) return [];
    if (lineWordTokens.length === 0) {
      return [
        {
          token: {
            text: `Line ${activeLineIndex + 1}`,
            start: activeScreen.start,
            end: activeScreen.end,
          },
          notes: activeLineNotes,
        },
      ];
    }

    const groups: WordNoteGroup[] = lineWordTokens.map((token) => ({
      token,
      notes: [],
    }));

    for (const note of activeLineNotes) {
      const noteMid = (note.start + note.end) / 2;
      let targetIdx = groups.findIndex(
        (g) => noteMid >= g.token.start && noteMid <= g.token.end
      );

      if (targetIdx === -1) {
        let bestDist = Infinity;
        groups.forEach((g, idx) => {
          const wordMid = (g.token.start + g.token.end) / 2;
          const dist = Math.abs(noteMid - wordMid);
          if (dist < bestDist) {
            bestDist = dist;
            targetIdx = idx;
          }
        });
      }

      if (targetIdx >= 0) {
        groups[targetIdx].notes.push(note);
      }
    }

    return groups;
  }, [activeScreen, activeLineIndex, lineWordTokens, activeLineNotes]);

  // Center the song's median pitch vertically when a song loads
  const centerVerticalPitch = useCallback(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper || !song) return;
    const pitchedMidis = song.notes
      .filter((n) => n.hz > 0)
      .map((n) => Math.round(hzToFractionalMidi(n.hz)))
      .sort((a, b) => a - b);

    if (pitchedMidis.length === 0) {
      wrapper.scrollTop = 0;
      setScrollTop(0);
      return;
    }
    const medianMidi = pitchedMidis[Math.floor(pitchedMidis.length / 2)];
    const medianY = AXIS_TOP_PAD + (pitchRange.maxMidi - medianMidi) * ROW_HEIGHT + ROW_HEIGHT / 2;
    const targetTop = Math.max(0, Math.min(canvasHeight - plotHeight, medianY - plotHeight / 2));
    wrapper.scrollTop = targetTop;
    setScrollTop(targetTop);
  }, [song, pitchRange.maxMidi, canvasHeight, plotHeight]);

  useEffect(() => {
    if (!song) return;
    const wrapper = canvasWrapperRef.current;
    if (wrapper) wrapper.scrollLeft = 0;
    centerVerticalPitch();
  }, [song, centerVerticalPitch]);

  // Smoothly auto-center active phrase vertically when line changes
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper || !song || !autoFollow || activeLineNotes.length === 0) return;

    const midis = activeLineNotes
      .map((n) => Math.round(hzToFractionalMidi(n.hz)))
      .sort((a, b) => a - b);
    const medianMidi = midis[Math.floor(midis.length / 2)];
    const medianY = AXIS_TOP_PAD + (pitchRange.maxMidi - medianMidi) * ROW_HEIGHT + ROW_HEIGHT / 2;
    const maxScroll = Math.max(0, canvasHeight - plotHeight);
    const targetTop = Math.max(0, Math.min(maxScroll, medianY - plotHeight * 0.48));

    wrapper.scrollTo({ top: targetTop, behavior: "smooth" });
  }, [activeLineIndex, song, autoFollow, activeLineNotes, pitchRange.maxMidi, canvasHeight, plotHeight]);

  const scrollStripToActiveChip = useCallback(
    (behavior: ScrollBehavior = "auto", forceAlign = false) => {
      const container = stripScrollerRef.current;
      const chip = activeChipRef.current;
      if (!container || !chip) return;

      const edgePad = 24;
      const cRect = container.getBoundingClientRect();
      const chipRect = chip.getBoundingClientRect();
      const clippedLeft = chipRect.left < cRect.left + edgePad;
      const clippedRight = chipRect.right > cRect.right - edgePad;

      if (!forceAlign && !clippedLeft && !clippedRight) return;

      const targetLeft = Math.max(
        0,
        container.scrollLeft + (chipRect.left - cRect.left) - edgePad
      );
      container.scrollTo({ left: targetLeft, behavior });
    },
    []
  );

  const jumpToPlayhead = useCallback(() => {
    setAutoFollow(false);
    requestAnimationFrame(() => {
      const wrapper = canvasWrapperRef.current;
      if (wrapper && song) {
        const t = audioRef.current?.currentTime ?? currentTime;
        wrapper.scrollLeft = Math.max(0, t * pixelsPerSecond - plotWidth * 0.2);
        drawFrame(t);
      }
    });
  }, [song, currentTime, pixelsPerSecond, plotWidth]);

  const drawFrame = useCallback(
    (timeOverride?: number) => {
      const canvas = canvasRef.current;
      const audio = audioRef.current;
      const wrapper = canvasWrapperRef.current;
      if (!canvas || !song) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const logicalW = plotWidth;
      const logicalH = plotHeight;
      const targetW = Math.round(logicalW * dpr);
      const targetH = Math.round(logicalH * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const curScrollLeft = wrapper?.scrollLeft ?? 0;
      const curScrollTop = wrapper?.scrollTop ?? 0;
      const t = timeOverride ?? audio?.currentTime ?? currentTime;

      const frameArgs = {
        width: logicalW,
        height: logicalH,
        song,
        displayNotes,
        screens: canvasScreens,
        minMidi: pitchRange.minMidi,
        maxMidi: pitchRange.maxMidi,
        saHz,
        currentTime: t,
        showFullLine,
        showPitchCurve,
        loopNoteId,
        loopRegion,
        dragSelection,
        pixelsPerSecond,
        scrollLeft: curScrollLeft,
        scrollTop: curScrollTop,
        panTime: curScrollLeft / pixelsPerSecond,
        panPitch: curScrollTop / ROW_HEIGHT,
        theme,
      } as Parameters<typeof renderVisualizerFrame>[1];

      const telemetry = renderVisualizerFrame(ctx, frameArgs);

      // Clear top header strip completely so no blue bar or cut-off text appears inside the canvas
      ctx.fillStyle = theme === "dark" ? "#14100c" : "#faf7f2";
      ctx.fillRect(0, 0, logicalW, Math.max(0, AXIS_TOP_PAD - 6));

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
      displayNotes,
      plotWidth,
      plotHeight,
      canvasScreens,
      pitchRange,
      saHz,
      currentTime,
      showFullLine,
      showPitchCurve,
      loopNoteId,
      loopRegion,
      dragSelection,
      pixelsPerSecond,
      theme,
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

  // Continuous 60fps playback animation loop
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
        if (loopRegion) {
          if (audio.currentTime >= loopRegion.end || audio.currentTime < loopRegion.start - 0.05) {
            audio.currentTime = loopRegion.start;
          }
        } else if (loopNote && audio.currentTime >= loopNote.end) {
          audio.currentTime = loopNote.start;
        }
        const t = audio.currentTime;
        setCurrentTime(t);

        if (autoFollow && song) {
          const wrapper = canvasWrapperRef.current;
          if (wrapper) {
            const targetScrollLeft = Math.max(0, t * pixelsPerSecond - plotWidth * 0.35);
            wrapper.scrollLeft = targetScrollLeft;
          }
        }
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
  }, [isPlaying, loopNote, loopRegion, drawFrame, autoFollow, plotWidth, pixelsPerSecond, song]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioSrc) return;
    if (audio.paused) {
      if (loopRegion) {
        if (audio.currentTime < loopRegion.start || audio.currentTime > loopRegion.end) {
          audio.currentTime = loopRegion.start;
        }
      } else if (loopNote && (audio.currentTime < loopNote.start || audio.currentTime > loopNote.end)) {
        audio.currentTime = loopNote.start;
      }
      try {
        await audio.play();
        setIsPlaying(true);
      } catch (err) {
        _setUiError(err instanceof Error ? err.message : "Audio playback failed");
      }
    } else {
      audio.pause();
      setIsPlaying(false);
      drawFrame(audio.currentTime);
    }
  }, [audioSrc, loopNote, loopRegion, drawFrame]);

  const handleSeek = useCallback(
    (newTime: number) => {
      const audio = audioRef.current;
      const clampedTime = Math.max(0, Math.min(newTime, song?.duration || newTime));
      setCurrentTime(clampedTime);
      if (audio) {
        audio.currentTime = clampedTime;
      }
      const wrapper = canvasWrapperRef.current;
      if (wrapper && song) {
        wrapper.scrollLeft = Math.max(0, clampedTime * pixelsPerSecond - plotWidth * 0.35);
      }
      drawFrame(clampedTime);
    },
    [drawFrame, song, pixelsPerSecond, plotWidth]
  );

  const handleSeekStart = useCallback(() => {
    isDraggingSeekRef.current = true;
    setAutoFollow(false);
  }, []);

  const handleSeekEnd = useCallback(() => {
    isDraggingSeekRef.current = false;
  }, []);

  const jumpToNote = useCallback(
    (note: Note | null, enableLoop = false) => {
      if (!note) return;
      if (enableLoop || loopNoteId !== null) {
        setLoopRegion(null);
        setLoopNoteId(note.id);
      }
      handleSeek(note.start);
    },
    [loopNoteId, handleSeek]
  );

  const handleStepNote = useCallback(
    (direction: -1 | 1) => {
      if (!song) return;
      const curNote = findActiveNote(displayNotes, currentTime);
      const target = findAdjacentNote(
        displayNotes,
        currentTime,
        direction,
        loopNoteId ?? curNote?.id ?? null
      );
      if (target) {
        jumpToNote(target, loopNoteId !== null);
      }
    },
    [song, displayNotes, currentTime, loopNoteId, jumpToNote]
  );

  const clearLoop = useCallback(() => {
    setLoopNoteId(null);
    setLoopRegion(null);
    setDragSelection(null);
    dragSelectionRef.current = null;
  }, []);

  const zoomIn = useCallback(() => {
    setPixelsPerSecond((prev) => Math.min(prev * 1.35, 320));
  }, []);

  const zoomOut = useCallback(() => {
    setPixelsPerSecond((prev) => Math.max(prev / 1.35, 25));
  }, []);

  const resetZoom = useCallback(() => {
    setPixelsPerSecond(90);
    setAutoFollow(false);
    centerVerticalPitch();
  }, [centerVerticalPitch]);

  // Non-passive native wheel listener for cursor-anchored zoom and horizontal Shift+Wheel
  useEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper || !song) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = wrapper.getBoundingClientRect();
        const pointerX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
        const anchorTime = (wrapper.scrollLeft + pointerX) / pixelsPerSecond;
        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        const nextPPS = Math.max(25, Math.min(320, pixelsPerSecond * factor));

        setPixelsPerSecond(nextPPS);
        setAutoFollow(false);
        requestAnimationFrame(() => {
          wrapper.scrollLeft = Math.max(0, anchorTime * nextPPS - pointerX);
          drawFrame();
        });
        return;
      }

      if (e.shiftKey && Math.abs(e.deltaY) > 0 && e.deltaX === 0) {
        e.preventDefault();
        wrapper.scrollLeft += e.deltaY;
        setAutoFollow(false);
      } else if (Math.abs(e.deltaX) > 2) {
        setAutoFollow(false);
      }
    };

    wrapper.addEventListener("wheel", onWheel, { passive: false });
    return () => wrapper.removeEventListener("wheel", onWheel);
  }, [song, pixelsPerSecond, plotWidth, drawFrame]);

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const canvas = canvasRef.current;
      const wrapper = canvasWrapperRef.current;
      if (!canvas || !wrapper || !song) return 0;
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const t = (x - Y_AXIS_WIDTH + wrapper.scrollLeft) / pixelsPerSecond;
      return Math.max(0, Math.min(song.duration, t));
    },
    [song, pixelsPerSecond]
  );

  // Global mousemove/mouseup tracking while dragging an A-B region or handle
  useEffect(() => {
    if (!isRegionDragging) return;

    const onMove = (e: MouseEvent) => {
      const drag = regionDragRef.current;
      if (!drag) return;
      const movePx = Math.abs(e.clientX - drag.startX);
      if (movePx > (drag.isResize ? 2 : 4)) {
        didRegionDragRef.current = true;
      }
      const curT = clientXToTime(e.clientX);
      const nextSel: TimeRange = {
        start: Math.min(drag.anchorTime, curT),
        end: Math.max(drag.anchorTime, curT),
      };
      dragSelectionRef.current = nextSel;
      setDragSelection(nextSel);
    };

    const onUp = () => {
      const drag = regionDragRef.current;
      const sel = dragSelectionRef.current;
      regionDragRef.current = null;
      dragSelectionRef.current = null;
      setDragSelection(null);
      setIsRegionDragging(false);

      const minSpan = drag?.isResize ? 0.1 : 0.15;
      if (didRegionDragRef.current && sel && sel.end - sel.start >= minSpan) {
        const nextRegion: TimeRange = {
          start: Number(sel.start.toFixed(3)),
          end: Number(sel.end.toFixed(3)),
        };
        setLoopRegion(nextRegion);
        setLoopNoteId(null);

        const audio = audioRef.current;
        setCurrentTime(nextRegion.start);
        if (audio) {
          audio.currentTime = nextRegion.start;
          if (audioSrc && audio.paused) {
            audio.play().then(() => setIsPlaying(true)).catch(() => {});
          }
        }
        drawFrame(nextRegion.start);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isRegionDragging, clientXToTime, audioSrc, drawFrame]);

  // Click-and-drag 2D panning or Shift/Select-Mode A-B region selection
  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const wrapper = canvasWrapperRef.current;
      const canvas = canvasRef.current;
      if (!song || !wrapper || !canvas) return;

      if (e.button === 0) {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;

        if (!e.shiftKey && loopRegion) {
          const startEdgeX = Y_AXIS_WIDTH + loopRegion.start * pixelsPerSecond - wrapper.scrollLeft;
          const endEdgeX = Y_AXIS_WIDTH + loopRegion.end * pixelsPerSecond - wrapper.scrollLeft;
          if (Math.abs(x - startEdgeX) <= 7) {
            regionDragRef.current = { anchorTime: loopRegion.end, startX: e.clientX, isResize: true };
            didRegionDragRef.current = false;
            dragSelectionRef.current = { ...loopRegion };
            setDragSelection({ ...loopRegion });
            setIsRegionDragging(true);
            setAutoFollow(false);
            return;
          }
          if (Math.abs(x - endEdgeX) <= 7) {
            regionDragRef.current = { anchorTime: loopRegion.start, startX: e.clientX, isResize: true };
            didRegionDragRef.current = false;
            dragSelectionRef.current = { ...loopRegion };
            setDragSelection({ ...loopRegion });
            setIsRegionDragging(true);
            setAutoFollow(false);
            return;
          }
        }

        if (e.shiftKey || selectLoopMode) {
          const anchorTime = clientXToTime(e.clientX);
          regionDragRef.current = { anchorTime, startX: e.clientX, isResize: false };
          didRegionDragRef.current = false;
          const initialSel: TimeRange = { start: anchorTime, end: anchorTime };
          dragSelectionRef.current = initialSel;
          setDragSelection(initialSel);
          setIsRegionDragging(true);
          setAutoFollow(false);
          return;
        }
      }

      if (e.button === 0 || e.button === 1) {
        panStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          scrollLeft: wrapper.scrollLeft,
          scrollTop: wrapper.scrollTop,
        };
        isPanningRef.current = true;
        didDragPanRef.current = false;
      }
    },
    [song, loopRegion, pixelsPerSecond, selectLoopMode, clientXToTime]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const wrapper = canvasWrapperRef.current;
      const canvas = canvasRef.current;
      if (!wrapper || !canvas) return;

      if (regionDragRef.current) return;

      if (!isPanningRef.current) {
        if (loopRegion) {
          const rect = canvas.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const startEdgeX = Y_AXIS_WIDTH + loopRegion.start * pixelsPerSecond - wrapper.scrollLeft;
          const endEdgeX = Y_AXIS_WIDTH + loopRegion.end * pixelsPerSecond - wrapper.scrollLeft;
          if (Math.abs(x - startEdgeX) <= 7) {
            setHoverEdge("start");
          } else if (Math.abs(x - endEdgeX) <= 7) {
            setHoverEdge("end");
          } else if (hoverEdge !== null) {
            setHoverEdge(null);
          }
        } else if (hoverEdge !== null) {
          setHoverEdge(null);
        }
        return;
      }

      if (!panStartRef.current) return;
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        didDragPanRef.current = true;
        setIsPanning(true);
        setAutoFollow(false);
      }
      if (didDragPanRef.current) {
        wrapper.scrollLeft = panStartRef.current.scrollLeft - dx;
        wrapper.scrollTop = panStartRef.current.scrollTop - dy;
      }
    },
    [loopRegion, pixelsPerSecond, hoverEdge]
  );

  const handleMouseUp = useCallback(() => {
    isPanningRef.current = false;
    panStartRef.current = null;
    setIsPanning(false);
  }, []);

  const handleCanvasScroll = useCallback(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;
    setScrollTop(wrapper.scrollTop);
    drawFrame();
  }, [drawFrame]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Escape") {
        if (isUploadModalOpen || isSongsMenuOpen || isPlayerMenuOpen) {
          e.preventDefault();
          if (isUploadModalOpen) handleCloseUploadModal();
          setIsSongsMenuOpen(false);
          setIsPlayerMenuOpen(false);
          return;
        }
        e.preventDefault();
        clearLoop();
        return;
      }

      if (isUploadModalOpen) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        handleStepNote(-1);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        handleStepNote(1);
      } else if (e.code === "KeyF" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        jumpToPlayhead();
      } else if (e.code === "KeyC" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        requestAnimationFrame(() => {
          scrollStripToActiveChip("auto", true);
        });
      } else if (e.code === "KeyR") {
        e.preventDefault();
        resetZoom();
      } else if ((e.code === "Equal" || e.code === "NumpadAdd") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        zoomIn();
      } else if ((e.code === "Minus" || e.code === "NumpadSubtract") && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        zoomOut();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isUploadModalOpen,
    handleCloseUploadModal,
    isSongsMenuOpen,
    isPlayerMenuOpen,
    togglePlay,
    handleStepNote,
    clearLoop,
    jumpToPlayhead,
    scrollStripToActiveChip,
    resetZoom,
    zoomIn,
    zoomOut,
  ]);

  const handleCanvasClick = useCallback(
    async (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (didDragPanRef.current || didRegionDragRef.current) {
        didDragPanRef.current = false;
        didRegionDragRef.current = false;
        return;
      }
      if (selectLoopMode) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      let hit: NoteHitBox | null = null;
      let bestDistSq = Infinity;
      for (const b of hitBoxesRef.current) {
        if (x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 6 && y <= b.y + b.h + 6) {
          const innerLeft = Math.min(b.x + b.w / 2, b.x + 8);
          const innerRight = Math.max(b.x + b.w / 2, b.x + b.w - 8);
          const nearestX = Math.max(innerLeft, Math.min(innerRight, x));
          const cy = b.y + b.h / 2;
          const distSq = (x - nearestX) ** 2 + (y - cy) ** 2;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            hit = b;
          }
        }
      }
      if (!hit) {
        setLoopNoteId(null);
        return;
      }

      setLoopRegion(null);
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
          // Allow loop selection even if autoplay blocked
        }
      }
    },
    [selectLoopMode, loopNoteId, handleSeek, audioSrc]
  );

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
    if (song) {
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

  const handleSaSelectChange = (pcValue: string) => {
    const pc = parseInt(pcValue, 10);
    if (!Number.isFinite(pc)) return;
    const detectedSaHz = song ? resolveDefaultSaHz(song) : saHz;
    const detectedFracMidi = hzToFractionalMidi(detectedSaHz);
    const detectedMidi = Math.round(detectedFracMidi);
    const tuningOffsetSt = detectedFracMidi - detectedMidi;
    const targetMidi = Math.round((detectedMidi - pc) / 12) * 12 + pc;
    const nextHz = Number((440 * Math.pow(2, (targetMidi + tuningOffsetSt - 69) / 12)).toFixed(2));
    handleSaChange(nextHz);
  };

  const handleChipClick = useCallback(
    (note: Note, e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.shiftKey || loopNoteId === note.id) {
        setLoopRegion(null);
        setLoopNoteId((prev) => (prev === note.id ? null : note.id));
      }
      handleSeek(note.start);
    },
    [loopNoteId, handleSeek]
  );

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
            <a href="/note-visualiser.html" className="top-nav-link active">
              Note Visualiser
            </a>
            <a href="/chord-finder.html" className="top-nav-link">
              Chord Finder
            </a>
          </nav>
        </div>

        <div className="top-right">
          {/* Navbar Search Input - always visible */}
          <div className="navbar-search" ref={searchContainerRef}>
            <Search className="navbar-search-icon" size={15} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              className="navbar-search-input"
              placeholder="Search songs..."
              value={searchQuery}
              onFocus={() => setIsSongsMenuOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!isSongsMenuOpen) setIsSongsMenuOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.code === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.currentTarget.value) {
                    setSearchQuery("");
                  } else {
                    setIsSongsMenuOpen(false);
                    e.currentTarget.blur();
                  }
                } else if (e.key === "Enter") {
                  const firstReady = filteredSongs.find((item) => item.status === "done");
                  if (firstReady) {
                    e.preventDefault();
                    loadBackendSong(firstReady.id);
                    searchInputRef.current?.blur();
                  }
                }
              }}
              aria-label="Search songs"
              aria-expanded={isSongsMenuOpen}
              aria-controls="songs-popover-menu"
            />
            {searchQuery && (
              <button
                type="button"
                className="navbar-search-clear"
                onClick={() => {
                  setSearchQuery("");
                  setIsSongsMenuOpen(true);
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          {/* Theme Toggle (Day / Night) */}
          <Tooltip
            label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            placement="bottom"
            align="right"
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
          </Tooltip>

          {/* Processed Songs Notification Menu Button */}
          <div className="navbar-songs-anchor" ref={songsMenuRef}>
            <Tooltip label="Processed Songs" placement="bottom" align="right">
              <button
                type="button"
                className={`nav-icon-btn ${isSongsMenuOpen ? "active" : ""}`}
                onClick={() => setIsSongsMenuOpen((v) => !v)}
                aria-label="Processed Songs"
                aria-expanded={isSongsMenuOpen}
                aria-haspopup="dialog"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 18V5l12-2v13" />
                  <circle cx="6" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                </svg>
                {songsList.length > 0 && (
                  <span className="nav-badge">{songsList.length}</span>
                )}
              </button>
            </Tooltip>

            {isSongsMenuOpen && (
              <div
                id="songs-popover-menu"
                className="songs-popover-menu"
                role="dialog"
                aria-label="Processed songs list"
              >
                <div className="songs-popover-header">
                  <span className="songs-popover-title">Processed Songs</span>
                  <span className="songs-popover-count">
                    {filteredSongs.length} {filteredSongs.length === 1 ? "song" : "songs"}
                  </span>
                </div>

                <div className="songs-popover-list" role="listbox">
                  {filteredSongs.length === 0 ? (
                    <div className="songs-popover-empty">
                      {searchQuery.trim()
                        ? `No songs matching "${searchQuery}".`
                        : "No processed songs yet. Click Upload to add one."}
                    </div>
                  ) : (
                    filteredSongs.map((item: SongSummary) => {
                      const isSelected = song?.id === item.id;
                      const isProcessingItem =
                        item.id === activeJobId ||
                        item.status === "queued" ||
                        item.status === "processing";
                      return (
                        <div
                          key={item.id}
                          className={`popover-song-row ${isSelected ? "active" : ""}`}
                        >
                          <button
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className={`popover-song-item ${isSelected ? "active" : ""}`}
                            onClick={() => item.status === "done" && loadBackendSong(item.id)}
                            disabled={item.status !== "done"}
                          >
                            <div className="popover-song-icon">
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                                <path d="M9 18V5l12-2v13" />
                                <circle cx="6" cy="18" r="3" />
                                <circle cx="18" cy="16" r="3" />
                              </svg>
                            </div>
                            <div className="popover-song-info">
                              <span className="popover-song-title">{item.title}</span>
                              <span className="popover-song-meta">
                                {item.status === "done" ? `${item.duration.toFixed(1)}s` : item.status}
                              </span>
                            </div>
                            <span className="popover-song-duration">
                              {item.status === "done" ? formatTimeShort(item.duration) : ""}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="popover-song-delete-btn"
                            disabled={isProcessingItem}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteError(null);
                              setDeleteTarget(item);
                              setIsSongsMenuOpen(false);
                            }}
                            aria-label={`Delete ${item.title}`}
                            title={
                              isProcessingItem
                                ? "Wait for processing to finish"
                                : `Permanently delete ${item.title}`
                            }
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Upload Button */}
          <Tooltip
            label={activeJobId ? `Processing (${jobStatus?.progress ?? 0}%)...` : "Upload Music"}
            placement="bottom"
            align="right"
          >
            <button
              type="button"
              className={`nav-upload-btn ${activeJobId ? "is-processing" : ""}`}
              onClick={() => {
                _setUiError(null);
                if (!isUploading && !activeJobId) {
                  setUploadedFiles([]);
                  setJobStatus(null);
                }
                setIsUploadModalOpen(true);
              }}
              aria-label="Upload Music"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              <span className="nav-upload-text">
                {activeJobId ? `${jobStatus?.progress ?? 0}%` : "Upload"}
              </span>
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Main Content (Full-Width Visualizer) */}
      <div className="main-content" role="main">
        <section className="visualizer-panel" aria-label="Pitch Visualizer">
          <div className="visualizer-header">
            <div className="visualizer-title">
              {song ? (
                <>
                  <span className="song-title-display">{song.title}</span>
                  {lineScreens.length > 0 && (
                    <Tooltip label="Current line / phrase" placement="bottom">
                      <span className="current-phrase">
                        Line {activeLineIndex + 1} / {lineScreens.length}
                      </span>
                    </Tooltip>
                  )}
                </>
              ) : (
                <span className="song-title-display" style={{ color: "var(--text-muted)" }}>
                  No song loaded
                </span>
              )}
            </div>

            <div className="visualizer-actions">
              <Tooltip label={`Show full line (${showFullLine ? "On" : "Off"})`} placement="bottom">
                <button
                  type="button"
                  className={`filter-chip ${showFullLine ? "active" : ""}`}
                  onClick={() => setShowFullLine((v) => !v)}
                  data-testid="toggle-full-line"
                >
                  Show full line
                </button>
              </Tooltip>

              <Tooltip label={`Pitch curve (${showPitchCurve ? "On" : "Off"})`} placement="bottom">
                <button
                  type="button"
                  className={`filter-chip ${showPitchCurve ? "active gold" : ""}`}
                  onClick={() => setShowPitchCurve((v) => !v)}
                  data-testid="toggle-pitch-curve"
                >
                  Pitch curve
                </button>
              </Tooltip>

              <Tooltip
                label={`A–B Loop select mode (${selectLoopMode ? "ON" : "OFF"}) — or hold Shift + Drag`}
                placement="bottom"
              >
                <button
                  type="button"
                  className={`filter-chip ${selectLoopMode ? "active green" : ""}`}
                  onClick={() => setSelectLoopMode((v) => !v)}
                  data-testid="toggle-ab-loop"
                >
                  A–B Loop
                </button>
              </Tooltip>

              {loopRegion && (
                <span className="loop-region-pill" data-testid="loop-region-pill">
                  <span>
                    {loopRegion.start.toFixed(2)}s – {loopRegion.end.toFixed(2)}s
                  </span>
                  <button
                    type="button"
                    className="loop-region-clear"
                    onClick={clearLoop}
                    aria-label="Clear loop region"
                    title="Clear A–B loop (Esc)"
                  >
                    ×
                  </button>
                </span>
              )}

              <span className="toolbar-divider" aria-hidden="true" />

              <Tooltip label="Zoom Out (Ctrl/Cmd + -)" placement="bottom">
                <button type="button" className="zoom-btn" onClick={zoomOut} aria-label="Zoom Out">
                  −
                </button>
              </Tooltip>
              <Tooltip label="Zoom In (Ctrl/Cmd + =)" placement="bottom">
                <button type="button" className="zoom-btn" onClick={zoomIn} aria-label="Zoom In">
                  +
                </button>
              </Tooltip>
              <Tooltip label="Reset View (R)" placement="bottom" align="right">
                <button type="button" className="zoom-btn" onClick={resetZoom} aria-label="Reset View">
                  ⟲
                </button>
              </Tooltip>
              <Tooltip
                label="Jump graph to playhead (F) · C for strip"
                placement="top"
                align="right"
              >
                <button
                  type="button"
                  className="view-toggle"
                  onClick={jumpToPlayhead}
                  aria-label="Jump graph to playhead"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="12" cy="12" r="10" />
                    <path d="M12 6v6l4 2" />
                  </svg>
                </button>
              </Tooltip>

              <Tooltip label="Full screen (Esc to exit)" placement="bottom" align="right">
                <button
                  type="button"
                  className="view-toggle"
                  aria-label="Toggle full screen"
                  onClick={() => {
                    if (document.fullscreenElement) document.exitFullscreen();
                    else document.documentElement.requestFullscreen();
                  }}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path className="fs-enter" d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5" />
                    <path className="fs-exit" d="M3 8h5V3M21 8h-5V3M16 21v-5h5M8 21v-5H3" />
                  </svg>
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Graph Viewport */}
          <div className="graph-viewport" ref={graphViewportRef}>
            {song ? (
              <>
                {/* Left Y-Axis (Devanagari Sargam) */}
                <div
                  className="y-axis-left"
                  aria-hidden="true"
                  id="y-axis-left"
                  style={{ bottom: 0, width: Y_AXIS_WIDTH, padding: 0 }}
                >
                  <div
                    className="y-axis-track"
                    style={{
                      paddingTop: AXIS_TOP_PAD,
                      paddingBottom: AXIS_BOTTOM_PAD,
                      transform: `translateY(${-scrollTop}px)`,
                    }}
                  >
                    {Array.from({ length: pitchRange.maxMidi - pitchRange.minMidi + 1 }, (_, i) => {
                      const midi = pitchRange.maxMidi - i;
                      const saMidi = Math.round(hzToFractionalMidi(saHz));
                      const st = midi - saMidi;
                      const idx = ((st % 12) + 12) % 12;
                      const octaveOffset = Math.floor(st / 12);
                      const komal = KOMAL_INDICES.has(idx);
                      const devanagari = DEVANAGARI_LABELS[idx];
                      const isActive = activeDisplayMidi === midi;
                      const isPitched = passedDisplayMidis.has(midi);
                      return (
                        <div
                          key={midi}
                          className={`y-axis-label ${isActive ? "active" : ""} ${isPitched ? "pitched" : ""}`}
                          style={{ height: ROW_HEIGHT, justifyContent: "center" }}
                        >
                          <span className="devanagari" style={{ fontSize: 14 }}>
                            {devanagari}
                            {komal ? "_" : ""}
                            {octaveOffset > 0 ? "'" : octaveOffset < 0 ? "." : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Right Y-Axis (Western Notes) */}
                <div
                  className="y-axis-right"
                  aria-hidden="true"
                  id="y-axis-right"
                  style={{ bottom: 0, width: Y_AXIS_WIDTH, padding: 0 }}
                >
                  <div
                    className="y-axis-track"
                    style={{
                      paddingTop: AXIS_TOP_PAD,
                      paddingBottom: AXIS_BOTTOM_PAD,
                      transform: `translateY(${-scrollTop}px)`,
                    }}
                  >
                    {Array.from({ length: pitchRange.maxMidi - pitchRange.minMidi + 1 }, (_, i) => {
                      const midi = pitchRange.maxMidi - i;
                      const label = midiToWestern(midi);
                      const isActive = activeDisplayMidi === midi;
                      const isPitched = passedDisplayMidis.has(midi);
                      return (
                        <div
                          key={midi}
                          className={`y-axis-label ${isActive ? "active" : ""} ${isPitched ? "pitched" : ""}`}
                          style={{ height: ROW_HEIGHT, justifyContent: "center" }}
                        >
                          <span className="western" style={{ fontSize: 12 }}>
                            {label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Scrollable Plot Area strictly between Left & Right Y-Axes */}
                <div
                  className="graph-canvas-wrapper"
                  ref={canvasWrapperRef}
                  onScroll={handleCanvasScroll}
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: Y_AXIS_WIDTH,
                    right: Y_AXIS_WIDTH,
                    overflowX: "auto",
                    overflowY: "auto",
                  }}
                >
                  <div
                    style={{
                      width: `${virtualTimelineWidth}px`,
                      height: `${canvasHeight}px`,
                      position: "relative",
                    }}
                  >
                    <canvas
                      ref={canvasRef}
                      style={{
                        width: `${plotWidth}px`,
                        height: `${plotHeight}px`,
                        position: "sticky",
                        top: 0,
                        left: 0,
                      }}
                      onClick={handleCanvasClick}
                      onMouseDown={handleMouseDown}
                      onMouseMove={handleMouseMove}
                      onMouseUp={handleMouseUp}
                      onMouseLeave={() => {
                        setHoverEdge(null);
                        if (!isRegionDragging) handleMouseUp();
                      }}
                      onMouseDownCapture={(e) => e.button === 1 && e.preventDefault()}
                      data-testid="sargam-canvas"
                      className={`graph-canvas ${isPanning ? "panning" : ""} ${
                        hoverEdge ? "resizing-edge" : selectLoopMode || isRegionDragging ? "selecting" : ""
                      }`}
                      tabIndex={0}
                      aria-label="Sargam pitch timeline"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="empty-graph">
                <h2>Select or Upload a Song</h2>
                <p>
                  Choose a processed song from the music menu in the top bar or click{" "}
                  <strong>Upload</strong> to analyze new audio.
                </p>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => setIsUploadModalOpen(true)}
                    aria-label="Upload a Song"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "10px 22px",
                      borderRadius: 8,
                      border: "none",
                      background: "#734b34",
                      color: "#faf4e5",
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      transition: "background 180ms ease, transform 120ms ease, box-shadow 180ms ease",
                      boxShadow: "0 2px 6px rgba(0,0,0,0.06)",
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.background = "#5a3a27";
                      (e.currentTarget as HTMLButtonElement).style.transform = "translateY(-1px)";
                      (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 4px 10px rgba(0,0,0,0.1)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.background = "#734b34";
                      (e.currentTarget as HTMLButtonElement).style.transform = "translateY(0)";
                      (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 2px 6px rgba(0,0,0,0.06)";
                    }}
                  >
                    <UploadCloud size={16} strokeWidth={2} />
                    Upload a Song
                  </button>
                  {songsList.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsSongsMenuOpen(true)}
                      aria-label="Browse Processed Songs"
                      style={{
                        background: "none",
                        border: "none",
                        padding: 0,
                        fontSize: 14,
                        color: "#734b34",
                        cursor: "pointer",
                        textDecoration: "none",
                        transition: "color 180ms ease, text-decoration 180ms ease",
                      }}
                      onMouseEnter={(e) => {
                        (e.currentTarget as HTMLButtonElement).style.textDecoration = "underline";
                      }}
                      onMouseLeave={(e) => {
                        (e.currentTarget as HTMLButtonElement).style.textDecoration = "none";
                      }}
                    >
                      Browse Processed Songs ({songsList.length})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Strip: Centered Lyrics Directly Aligned Above Corresponding Sargam Notes */}
          {song && activeScreen && (
            <div className="sargam-bottom-strip" aria-live="polite">
              <div className="strip-top-meta">
                <span className="strip-meta-badge">
                  {activeLineNotes.length} swaras • Sa ={" "}
                  {midiToWestern(Math.round(hzToFractionalMidi(saHz)))} ({Math.round(saHz)} Hz)
                </span>
              </div>

              <div
                className="aligned-lyric-notes-scroller"
                ref={stripScrollerRef}
                role="list"
                aria-label="Aligned lyrics and Sargam sequence"
              >
                <div className="aligned-lyric-notes-track">
                  {wordNoteGroups.map((group, gIdx) => {
                    const isWordSinging =
                      lineWordTokens.length > 0 && gIdx === activeWordIndex;
                    const isWordSung =
                      lineWordTokens.length > 0 && gIdx < activeWordIndex;

                    return (
                      <div
                        key={`pair-${group.token.text}-${gIdx}`}
                        className={`lyric-note-column ${
                          isWordSinging ? "is-singing" : isWordSung ? "is-sung" : "is-upcoming"
                        }`}
                      >
                        <button
                          type="button"
                          className="aligned-lyric-word"
                          onClick={() => handleSeek(group.token.start)}
                          title={`Jump to "${group.token.text}"`}
                        >
                          {group.token.text}
                        </button>

                        <div className="aligned-word-notes">
                          {group.notes.length > 0 ? (
                            group.notes.map((note, nIdx) => {
                              const isCurrent = currentActiveNote?.id === note.id;
                              const isPast = note.end < currentTime;
                              const isLooped = loopNoteId === note.id;
                              const isInLoopRegion =
                                loopRegion !== null &&
                                note.end > loopRegion.start + 0.01 &&
                                note.start < loopRegion.end - 0.01;
                              const formatted = formatNoteSargam(note.hz, saHz);
                              return (
                                <button
                                  key={note.id ?? `${note.start}-${nIdx}`}
                                  ref={isCurrent ? activeChipRef : null}
                                  type="button"
                                  onClick={(e) => handleChipClick(note, e)}
                                  className={`sargam-chip ${isCurrent ? "is-current" : ""} ${
                                    isPast ? "is-past" : ""
                                  } ${isLooped ? "is-looped" : ""} ${
                                    isInLoopRegion ? "is-region-looped" : ""
                                  }`}
                                  title={`${formatted.latin} (${formatted.devanagari} • ${formatted.western}) — Click to seek, Shift+Click to loop`}
                                >
                                  <span className="chip-dev">{formatted.devanagari}</span>
                                  <span className="chip-swara">{formatted.latin}</span>
                                  <span className="chip-west">{formatted.western}</span>
                                </button>
                              );
                            })
                          ) : (
                            <span className="aligned-empty-slot" aria-hidden="true">
                              ·
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bottom Player Bar */}
      <footer className="bottom-bar" role="contentinfo" aria-label="Playback controls">
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          preload="auto"
          onLoadedMetadata={(e) => {
            const a = e.currentTarget;
            if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
            a.playbackRate = speed;
            if (pendingSeekRef.current) {
              const { time, resume } = pendingSeekRef.current;
              pendingSeekRef.current = null;
              a.currentTime = time;
              if (resume) a.play().then(() => setIsPlaying(true)).catch(() => {});
            }
            drawFrame(a.currentTime);
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            if (!isDraggingSeekRef.current) setCurrentTime(t);
            if (e.currentTarget.paused) drawFrame(t);
          }}
          onSeeked={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            drawFrame(t);
          }}
          onEnded={() => {
            if (loopRegion && audioRef.current) {
              audioRef.current.currentTime = loopRegion.start;
              audioRef.current.play().catch(() => setIsPlaying(false));
              return;
            }
            if (loopNote && audioRef.current) {
              audioRef.current.currentTime = loopNote.start;
              audioRef.current.play().catch(() => setIsPlaying(false));
              return;
            }
            setIsPlaying(false);
            if (audioRef.current) drawFrame(audioRef.current.currentTime);
          }}
        />

        {/* Left Section - Now Playing Info */}
        <div className="player-left">
          <div className="now-playing">
            <div className="track-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M9 18V5l12-2v13" />
                <circle cx="6" cy="18" r="3" />
                <circle cx="18" cy="16" r="3" />
              </svg>
            </div>
            <div className="track-meta">
              <div className="track-name">{song ? song.title : "No song loaded"}</div>
              <div className="track-context">
                {song && lineScreens.length > 0 ? (
                  <>
                    Line {activeLineIndex + 1} / {lineScreens.length}
                    {saHz && ` • Key: ${midiToWestern(Math.round(hzToFractionalMidi(saHz)))}`}
                  </>
                ) : (
                  "Ready to play"
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Center Section - Transport (Unloop, Prev, Play/Pause, Next, Loop) & Scrubber Line */}
        <div className="player-center">
          <div className="transport-row">
            <Tooltip label="Unloop / Resume Continuous Flow (Esc)" placement="top" align="left">
              <button
                type="button"
                className={`transport-btn unloop-btn ${loopNoteId || loopRegion ? "active" : ""}`}
                onClick={clearLoop}
                disabled={!song || (!loopNoteId && !loopRegion)}
                aria-label="Unloop"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 1l4 4-4 4" />
                  <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                  <line x1="2" y1="2" x2="22" y2="22" />
                </svg>
              </button>
            </Tooltip>

            <Tooltip label="Previous Phrase (←)" placement="top">
              <button
                type="button"
                className="transport-btn prev-btn"
                onClick={() => handleStepNote(-1)}
                disabled={!song || displayNotes.length === 0}
                aria-label="Previous Phrase"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="19 20 9 12 19 4 19 20" />
                  <line x1="5" y1="19" x2="5" y2="5" />
                </svg>
              </button>
            </Tooltip>

            <Tooltip label={isPlaying ? "Pause (Space)" : "Play (Space)"} placement="top">
              <button
                type="button"
                className={`transport-btn play-pause-btn ${isPlaying ? "playing" : ""}`}
                onClick={togglePlay}
                disabled={!song || !audioSrc}
                aria-label={isPlaying ? "Pause" : "Play"}
              >
                {isPlaying ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="4" width="4" height="16" rx="1" />
                    <rect x="14" y="4" width="4" height="16" rx="1" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                    <polygon points="5 3 19 12 5 21 5 3" />
                  </svg>
                )}
              </button>
            </Tooltip>

            <Tooltip label="Next Phrase (→)" placement="top">
              <button
                type="button"
                className="transport-btn next-btn"
                onClick={() => handleStepNote(1)}
                disabled={!song || displayNotes.length === 0}
                aria-label="Next Phrase"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="5 4 15 12 5 20 5 4" />
                  <line x1="19" y1="5" x2="19" y2="19" />
                </svg>
              </button>
            </Tooltip>

            <Tooltip label="Loop Current Phrase" placement="top">
              <button
                type="button"
                className={`transport-btn loop-btn ${loopNoteId ? "active" : ""}`}
                onClick={() => {
                  if (!song) return;
                  const curNote = findActiveNote(displayNotes, currentTime);
                  if (curNote) setLoopNoteId(curNote.id);
                }}
                disabled={!song || displayNotes.length === 0}
                aria-label="Loop Current Phrase"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="17 1 21 5 17 9" />
                  <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                  <polyline points="7 23 3 19 7 15" />
                  <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                </svg>
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="progress-row">
          <span className="time-display">{formatTime(currentTime)}</span>
            <div
              className="progress-container"
              onClick={(e) => {
                if (!song) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const percent = (e.clientX - rect.left) / rect.width;
                handleSeek(percent * (song.duration || 0));
              }}
            >
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${song ? (currentTime / (song.duration || 1)) * 100 : 0}%` }}
                />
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
                onMouseDown={handleSeekStart}
                onMouseUp={handleSeekEnd}
                onTouchStart={handleSeekStart}
                onTouchEnd={handleSeekEnd}
                aria-label="Seek audio"
                data-testid="seek-slider"
                style={{ width: "100%", height: "100%", margin: 0 }}
              />
            </div>
            <span className="time-display end">{formatTime(duration || song?.duration || 0)}</span>
          </div>

        {/* Right Section - Inline on Desktop, Wrapped in Hamburger Menu on Small Screens */}
        <div className="player-right">
          {/* Desktop Inline Controls */}
          <div className="control-group desktop-player-controls">
            <div className="stem-switcher" role="group" aria-label="Audio stem selection">
              {(["original", "vocals", "instrumental"] as TrackName[]).map((tr) => (
                <Tooltip
                  key={tr}
                  label={tr === "original" ? "Original Mix" : tr === "vocals" ? "Vocals Stem" : "Instrumental Stem"}
                  placement="top"
                >
                  <button
                    type="button"
                    disabled={!song}
                    className={`stem-btn ${track === tr ? "active" : ""}`}
                    onClick={() => handleTrackSwitch(tr)}
                    aria-pressed={track === tr}
                  >
                    {tr === "original" ? "Orig" : tr === "vocals" ? "Vocals" : "Inst"}
                  </button>
                </Tooltip>
              ))}
            </div>

            <Tooltip label="Playback Speed" placement="top">
              <select
                className="speed-select"
                aria-label="Playback speed"
                value={speed}
                onChange={(e) => setSpeed(parseFloat(e.target.value))}
                disabled={!song}
              >
                {PLAYBACK_SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </Tooltip>

            <Tooltip label="Tonic / Sa Key" placement="top" align="right">
              <div className="sa-control">
                <span className="sa-label">Sa</span>
                <select
                  className="sa-select"
                  aria-label="Sa key"
                  disabled={!song}
                  value={selectedSaPc}
                  onChange={(e) => handleSaSelectChange(e.target.value)}
                >
                  {WEST.map((name, pc) => (
                    <option key={name} value={pc}>
                      {name}
                      {pc === autoSaPc ? " (Auto)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </Tooltip>

            <Tooltip label="Live pitch readout" placement="top" align="right">
              <span className="pitch-readout">{livePitchText}</span>
            </Tooltip>
          </div>

          {/* Small-Screen Hamburger Trigger + Popover */}
          <div className="mobile-player-menu-anchor" ref={playerMenuRef}>
            <Tooltip label="Audio & Pitch Controls" placement="top" align="right">
              <button
                type="button"
                className={`player-hamburger-btn ${isPlayerMenuOpen ? "active" : ""}`}
                onClick={() => setIsPlayerMenuOpen((v) => !v)}
                aria-label="Audio & Pitch Controls"
                aria-expanded={isPlayerMenuOpen}
                aria-haspopup="dialog"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            </Tooltip>

            {isPlayerMenuOpen && (
              <div
                className="player-controls-popover"
                role="dialog"
                aria-label="Audio stem, speed, Sa key, and live pitch"
              >
                <div className="popover-control-row">
                  <span className="popover-control-label">Audio Stem</span>
                  <div className="stem-switcher" role="group" aria-label="Audio stem selection">
                    {(["original", "vocals", "instrumental"] as TrackName[]).map((tr) => (
                      <button
                        key={tr}
                        type="button"
                        disabled={!song}
                        className={`stem-btn ${track === tr ? "active" : ""}`}
                        onClick={() => handleTrackSwitch(tr)}
                        aria-pressed={track === tr}
                      >
                        {tr === "original" ? "Orig" : tr === "vocals" ? "Vocals" : "Inst"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="popover-control-row">
                  <span className="popover-control-label">Speed</span>
                  <select
                    className="speed-select"
                    aria-label="Playback speed"
                    value={speed}
                    onChange={(e) => setSpeed(parseFloat(e.target.value))}
                    disabled={!song}
                  >
                    {PLAYBACK_SPEEDS.map((s) => (
                      <option key={s} value={s}>
                        {s}x
                      </option>
                    ))}
                  </select>
                </div>

                <div className="popover-control-row">
                  <span className="popover-control-label">Sa Key</span>
                  <div className="sa-control">
                    <span className="sa-label">Sa</span>
                    <select
                      className="sa-select"
                      aria-label="Sa key"
                      disabled={!song}
                      value={selectedSaPc}
                      onChange={(e) => handleSaSelectChange(e.target.value)}
                    >
                      {WEST.map((name, pc) => (
                        <option key={name} value={pc}>
                          {name}
                          {pc === autoSaPc ? " (Auto)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="popover-control-row">
                  <span className="popover-control-label">Live Pitch</span>
                  <span className="pitch-readout">{livePitchText}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </footer>

      {/* Permanent Song Delete Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={deleteTarget !== null}
        itemTitle={deleteTarget?.title ?? ""}
        itemTypeLabel="Song"
        detailsText="All separated audio stems (vocals, instrumental, bass), pitch curves, and analysis files for this song will be permanently deleted from disk."
        isDeleting={isDeletingSong}
        error={deleteError}
        onCancel={() => {
          if (!isDeletingSong) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDeleteSong}
      />

      {/* Upload Music Modal */}
      {isUploadModalOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseUploadModal();
            }
          }}
        >
          <div
            className="upload-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-modal-title"
          >
            <FileUploadCard
              files={uploadedFiles}
              onFilesChange={handleFilesChange}
              onFileRemove={handleFileRemove}
              onClose={handleCloseUploadModal}
              hideDropZone={isUploading || !!activeJobId}
              processingStatus={jobStatus}
              processingError={_uiError}
            />
          </div>
        </div>
      )}
    </div>
  );
}