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
  "image/jpeg",
  "image/png",
  "application/pdf",
  "video/mp4",
  "audio/mpeg",
  "audio/mp3",
]);
const ACCEPTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".pdf", ".mp4", ".mp3"];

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
    return "Unsupported format. Use JPEG, PNG, PDF, MP4, or MP3.";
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
          "w-full max-w-lg overflow-hidden rounded-2xl border border-black/10 bg-[#faf6ee] text-[#1f2421] shadow-[0_24px_60px_rgba(15,23,42,0.18)]",
          className
        )}
        {...props}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-black/8 px-6 py-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-white/80 text-[#354f52]">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="upload-modal-title"
                className="text-base font-semibold leading-tight tracking-tight"
              >
                Upload files
              </h3>
              <p className="mt-1 text-xs text-black/60">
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
              className="h-8 w-8 shrink-0 rounded-lg text-black/60 hover:bg-black/5 hover:text-black"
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
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#354f52]",
                isDragging
                  ? "border-[#354f52] bg-[#354f52]/10"
                  : "border-black/20 bg-white/65 hover:border-[#354f52]/60 hover:bg-white/90"
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.pdf,.mp4,.mp3,image/jpeg,image/png,application/pdf,video/mp4,audio/mpeg"
                className="hidden"
                onChange={handleFileSelect}
              />
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-black/5 text-[#354f52]">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-black/90">
                Drag &amp; drop files here, or{" "}
                <span className="font-semibold text-[#354f52] underline underline-offset-4">
                  Browse files
                </span>
              </p>
              <p className="mt-1.5 text-xs text-black/55">
                JPEG, PNG, PDF, MP4, and MP3 · Up to 50 MB
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#734b34]/10 text-[#734b34] mb-4 animate-pulse">
                <Loader2 className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium text-black/90 mb-2">
                Processing your audio…
              </p>
              {files.length > 0 && (
                <div className="w-full max-w-md">
                  <p className="text-xs font-medium text-black/60 mb-1 truncate">
                    {files[0].file.name}
                  </p>
                  <Progress value={files[0].progress} className="h-2" />
                  <p className="text-xs text-black/50 mt-1">
                    {Math.round(files[0].progress)}%
                  </p>
                </div>
              )}
            </div>
          )}

          {validationError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          {/* File list */}
          {files.length > 0 && (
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
                    className="flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-white/85 px-3.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="flex h-10 w-11 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-[#f2e2bf]/70 text-[11px] font-bold tracking-wide text-[#2f3e46]">
                        {getFormatBadge(item.file)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-black/90">
                          {item.file.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-black/60">
                          <span>
                            {item.status === "uploading"
                              ? `${formatFileSize((item.file.size * item.progress) / 100)} of ${formatFileSize(item.file.size)}`
                              : formatFileSize(item.file.size)}
                          </span>
                          <span>·</span>
                          <span
                            className={cn(
                              "font-medium",
                              item.status === "completed" && "text-[#734b34]",
                              item.status === "uploading" && "text-[#354f52]",
                              item.status === "error" && "text-red-700"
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
                        <CheckCircle2 className="h-4 w-4 text-[#734b34]" />
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${item.file.name}`}
                        className="h-8 w-8 rounded-lg text-black/55 hover:bg-red-500/10 hover:text-red-700"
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
          <div className="flex items-center justify-end gap-2.5 border-t border-black/8 bg-white/40 px-6 py-4">
            {onClose && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-lg border-black/15 bg-white/80 text-black/80 hover:bg-white"
                onClick={onClose}
              >
                Cancel
              </Button>
            )}
            {onConfirm && (
              <Button
                type="button"
                size="sm"
                disabled={completedFiles.length === 0}
                className="rounded-lg bg-[#354f52] text-[#faf4e5] hover:bg-[#2f3e46]"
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