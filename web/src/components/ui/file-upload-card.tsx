import * as React from "react";
import { UploadCloud, X, CheckCircle2, Trash2, AlertCircle, Loader2 } from "lucide-react";
import { motion, AnimatePresence, type HTMLMotionProps } from "framer-motion";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

export interface UploadedFile {
  id: string;
  file: File;
  progress: number; // 0-100
  status: "uploading" | "completed" | "error";
  errorMessage?: string;
}

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
const ACCEPTED_MIME_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/flac",
  "audio/x-flac",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "video/mp4",
]);
const ACCEPTED_EXTENSIONS = [".mp3", ".wav", ".flac", ".m4a", ".ogg", ".mp4"];

const PIPELINE_STAGES = [
  { key: "normalize", label: "Normalize Audio" },
  { key: "separate", label: "Separate Stems" },
  { key: "pitch", label: "Extract Pitch" },
  { key: "clean", label: "Clean Curve" },
  { key: "segment", label: "Segment Notes" },
  { key: "suggest_sa", label: "Detect Sa Key" },
] as const;

const STAGE_DESCRIPTIONS: Record<string, string> = {
  queued: "Queued for processing…",
  normalize: "Decoding & normalizing audio…",
  separate: "Separating vocals & stems…",
  pitch: "Extracting 10 ms vocal pitch (RMVPE)…",
  clean: "Cleaning & smoothing pitch curve…",
  segment: "Segmenting discrete swaras…",
  suggest_sa: "Detecting tonic (Sa) key…",
  done: "Processing complete!",
};

export interface ProcessingStatus {
  status: string;
  stage: string;
  progress: number;
  error: string | null;
}

interface FileUploadCardProps
  extends Omit<
    HTMLMotionProps<"div">,
    "children" | "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart"
  > {
  files: UploadedFile[];
  onFilesChange: (files: File[]) => void;
  onFileRemove: (id: string) => void;
  onClose?: () => void;
  onConfirm?: (readyFiles: UploadedFile[]) => void;
  confirmLabel?: string;
  hideDropZone?: boolean;
  processingStatus?: ProcessingStatus | null;
  processingError?: string | null;
}

function getFormatBadge(file: File): string {
  const ext = file.name.split(".").pop()?.toUpperCase();
  if (ext === "JPEG") return "JPG";
  if (ext && ext.length <= 4) return ext;

  const subtype = file.type.split("/")[1]?.toUpperCase();
  if (subtype === "MPEG") return "MP3";
  return subtype?.slice(0, 3) || "FILE";
}

function isSupportedFile(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const extAllowed = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const mimeAllowed = file.type ? ACCEPTED_MIME_TYPES.has(file.type) : extAllowed;

  if (!extAllowed && !mimeAllowed) {
    return "Unsupported format. Use MP3, WAV, FLAC, M4A, or OGG audio.";
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return "File exceeds the 50 MB limit.";
  }
  return null;
}

export const FileUploadCard = React.forwardRef<HTMLDivElement, FileUploadCardProps>(
  (
    {
      className,
      files = [],
      onFilesChange,
      onFileRemove,
      onClose,
      onConfirm,
      confirmLabel = "Use file",
      hideDropZone = false,
      processingStatus = null,
      processingError = null,
      ...props
    },
    ref
  ) => {
    const [isDragging, setIsDragging] = React.useState(false);
    const [validationError, setValidationError] = React.useState<string | null>(null);
    const fileInputRef = React.useRef<HTMLInputElement>(null);

    const dragDepthRef = React.useRef(0);

    const handleIncomingFiles = (incoming: File[]) => {
      if (incoming.length === 0) return;

      const validFiles: File[] = [];
      let lastError: string | null = null;

      for (const file of incoming) {
        const err = isSupportedFile(file);
        if (err) {
          lastError = err;
        } else {
          validFiles.push(file);
        }
      }

      setValidationError(lastError);
      if (validFiles.length > 0) {
        onFilesChange(validFiles);
      }
    };

    const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDragging(true);
    };

    const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    };

    const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragging(false);
      const droppedFiles = Array.from(e.dataTransfer.files || []);
      handleIncomingFiles(droppedFiles);
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      const selectedFiles = Array.from(e.target.files || []);
      handleIncomingFiles(selectedFiles);
      e.target.value = "";
    };

    const triggerFileSelect = () => fileInputRef.current?.click();

    const formatFileSize = (bytes: number) => {
      if (bytes === 0) return "0 KB";
      const k = 1024;
      const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
    };

    const completedFiles = files.filter((f) => f.status === "completed");
    const activePct = Math.max(
      0,
      Math.min(100, Math.round(processingStatus?.progress ?? files[0]?.progress ?? 0))
    );
    const activeStageKey = processingStatus?.stage ?? "queued";
    const activeStageLabel =
      STAGE_DESCRIPTIONS[activeStageKey] ??
      (activeStageKey ? `Stage: ${activeStageKey}` : "Processing your audio…");
    const activeStageIdx =
      processingStatus?.status === "done"
        ? PIPELINE_STAGES.length
        : PIPELINE_STAGES.findIndex((s) => s.key === activeStageKey);
    const circleRadius = 28;
    const circleCircumference = 2 * Math.PI * circleRadius;
    const circleOffset = circleCircumference * (1 - activePct / 100);
    const displayedError = validationError || processingError || processingStatus?.error || null;

    return (
      <motion.div
        ref={ref}
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.985 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-modal-title"
        className={cn(
          "w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--upload-border)] bg-[var(--upload-card-bg)] text-[var(--upload-text)] shadow-[0_24px_60px_rgba(15,23,42,0.28)]",
          className
        )}
        {...props}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--upload-border)] px-6 py-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--upload-border)] bg-[var(--upload-surface)] text-[var(--upload-teal)]">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="upload-modal-title"
                className="text-base font-semibold leading-tight tracking-tight"
              >
                Upload files
              </h3>
              <p className="mt-1 text-xs text-[var(--upload-text-muted)]">
                Add audio, notes, or media to visualize
              </p>
            </div>
          </div>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close upload modal"
              className="h-8 w-8 shrink-0 rounded-lg text-[var(--upload-text-muted)] hover:bg-[var(--upload-surface)] hover:text-[var(--upload-text)]"
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          {!hideDropZone ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Choose a file or drag and drop it here"
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  triggerFileSelect();
                }
              }}
              onDragEnter={handleDragEnter}
              onDragLeave={handleDragLeave}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onClick={triggerFileSelect}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--upload-teal)]",
                isDragging
                  ? "border-[var(--upload-teal)] bg-[var(--upload-surface-hover)]"
                  : "border-[var(--upload-border-dashed)] bg-[var(--upload-surface)] hover:border-[var(--upload-teal)] hover:bg-[var(--upload-surface-hover)]"
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.flac,.m4a,.ogg,audio/*"
                className="hidden"
                onChange={handleFileSelect}
              />
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--upload-border)] bg-[var(--upload-badge-bg)] text-[var(--upload-teal)]">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-[var(--upload-text)]">
                Drag &amp; drop an audio file here, or{" "}
                <span className="font-semibold text-[var(--upload-teal)] underline underline-offset-4">
                  Browse files
                </span>
              </p>
              <p className="mt-1.5 text-xs text-[var(--upload-text-muted)]">
                MP3, WAV, FLAC, M4A, and OGG · Up to 50 MB
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-2 text-center" data-testid="job-status">
              <div className="relative mb-3 flex h-[72px] w-[72px] items-center justify-center">
                <svg className="h-[72px] w-[72px] -rotate-90" viewBox="0 0 68 68" aria-hidden="true">
                  <circle
                    cx="34"
                    cy="34"
                    r={circleRadius}
                    fill="none"
                    stroke="var(--upload-progress-track)"
                    strokeWidth="5"
                  />
                  <circle
                    cx="34"
                    cy="34"
                    r={circleRadius}
                    fill="none"
                    stroke="var(--upload-accent)"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={circleCircumference}
                    strokeDashoffset={circleOffset}
                    style={{ transition: "stroke-dashoffset 280ms ease-out" }}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--upload-accent)]" />
                  <span className="mt-0.5 text-xs font-bold tabular-nums text-[var(--upload-text)]">
                    {activePct}%
                  </span>
                </div>
              </div>

              <p className="text-sm font-semibold text-[var(--upload-text)]">
                {activeStageLabel}
              </p>
              {files.length > 0 && (
                <p className="mt-0.5 max-w-full truncate text-xs text-[var(--upload-text-muted)]">
                  {files[0].file.name}
                </p>
              )}

              <div className="mt-3 w-full">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[var(--upload-text-muted)]">
                  <span>
                    Stage: <strong className="text-[var(--upload-text)]">{activeStageKey}</strong>
                  </span>
                  <span className="tabular-nums">{activePct}%</span>
                </div>
                <Progress value={activePct} className="h-2" />
              </div>

              {/* Pipeline Stage Timeline */}
              <div className="mt-4 w-full rounded-xl border border-[var(--upload-border)] bg-[var(--upload-surface)] px-3.5 py-3 text-left">
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                  {PIPELINE_STAGES.map((stage, idx) => {
                    const isDone = activeStageIdx > idx;
                    const isCurrent = activeStageIdx === idx;
                    return (
                      <div
                        key={stage.key}
                        className={cn(
                          "flex items-center gap-2 text-xs transition-colors",
                          isDone
                            ? "font-medium text-[var(--upload-teal)]"
                            : isCurrent
                              ? "font-semibold text-[var(--upload-accent)]"
                              : "text-[var(--upload-text-subtle)]"
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                            isDone
                              ? "border-[var(--upload-teal)] bg-[var(--upload-teal)] text-[var(--upload-check-fg,#faf6ee)]"
                              : isCurrent
                                ? "border-[var(--upload-accent)] bg-[var(--upload-progress-track)] text-[var(--upload-accent)]"
                                : "border-[var(--upload-border)] bg-transparent"
                          )}
                        >
                          {isDone ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : isCurrent ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--upload-text-subtle)]" />
                          )}
                        </span>
                        <span className="truncate">{stage.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {displayedError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/12 px-3.5 py-2.5 text-xs font-medium text-red-500"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{displayedError}</span>
            </div>
          )}

          {/* File list */}
          {!hideDropZone && files.length > 0 && (
            <ul className="space-y-2.5">
              <AnimatePresence initial={false}>
                {files.map((item) => (
                  <motion.li
                    key={item.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16 }}
                    layout
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--upload-border)] bg-[var(--upload-surface)] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex h-10 w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--upload-border)] bg-[var(--upload-badge-bg)] text-[11px] font-bold tracking-wide text-[var(--upload-text)]">
                        {getFormatBadge(item.file)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--upload-text)]">
                          {item.file.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--upload-text-muted)]">
                          <span>
                            {item.status === "uploading"
                              ? `${formatFileSize((item.file.size * item.progress) / 100)} of ${formatFileSize(item.file.size)}`
                              : formatFileSize(item.file.size)}
                          </span>
                          <span>·</span>
                          <span
                            className={cn(
                              "font-medium",
                              item.status === "completed" && "text-[var(--upload-accent)]",
                              item.status === "uploading" && "text-[var(--upload-teal)]",
                              item.status === "error" && "text-red-500"
                            )}
                          >
                            {item.status === "uploading"
                              ? `${Math.round(item.progress)}%`
                              : item.status === "error"
                                ? item.errorMessage || "Failed"
                                : "Completed"}
                          </span>
                        </div>
                        {item.status === "uploading" && (
                          <Progress value={item.progress} className="mt-2 h-1.5" />
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.status === "completed" && (
                        <CheckCircle2 className="h-4 w-4 text-[var(--upload-accent)]" />
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${item.file.name}`}
                        className="h-8 w-8 rounded-lg text-[var(--upload-text-muted)] hover:bg-red-500/15 hover:text-red-500"
                        onClick={() => onFileRemove(item.id)}
                      >
                        {item.status === "completed" ? (
                          <Trash2 className="h-4 w-4" />
                        ) : (
                          <X className="h-4 w-4" />
                        )}
                      </Button>
                    </div>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </div>

        {/* Footer */}
        {(onClose || onConfirm) && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--upload-border)] bg-[var(--upload-footer-bg)] px-6 py-4">
            {onClose && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={hideDropZone}
                className="rounded-lg border-[var(--upload-border)] bg-[var(--upload-surface)] text-[var(--upload-text)] hover:bg-[var(--upload-surface-hover)] disabled:opacity-45"
                onClick={onClose}
              >
                {hideDropZone ? "Processing…" : "Cancel"}
              </Button>
            )}
            {onConfirm && (
              <Button
                type="button"
                size="sm"
                disabled={completedFiles.length === 0}
                className="rounded-lg bg-[var(--upload-teal)] text-[#faf4e5] hover:opacity-90"
                onClick={() => onConfirm(completedFiles)}
              >
                {confirmLabel}
              </Button>
            )}
          </div>
        )}
      </motion.div>
    );
  }
);

FileUploadCard.displayName = "FileUploadCard";