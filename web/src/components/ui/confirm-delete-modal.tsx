import React, { useEffect } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  itemTitle: string;
  itemTypeLabel?: string;
  detailsText: string;
  isDeleting?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Theme-aware confirmation modal for permanent file & stem deletion. */
export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  itemTitle,
  itemTypeLabel = "Song",
  detailsText,
  isDeleting = false,
  error = null,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDeleting) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, isDeleting, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) {
          onCancel();
        }
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        aria-describedby="confirm-delete-desc"
        data-testid="confirm-delete-modal"
        className="w-full max-w-md overflow-hidden rounded-2xl border border-[var(--upload-border)] bg-[var(--upload-card-bg)] text-[var(--upload-text)] shadow-[0_24px_60px_rgba(15,23,42,0.32)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--upload-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/12 text-red-500">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="confirm-delete-title"
                className="text-base font-semibold leading-tight tracking-tight"
              >
                Delete {itemTypeLabel} Permanently
              </h3>
              <p className="mt-0.5 text-xs text-[var(--upload-text-muted)]">
                This action cannot be undone
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isDeleting}
            aria-label="Close delete confirmation"
            onClick={onCancel}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent text-[var(--upload-text-muted)] transition-colors hover:bg-[var(--upload-surface)] hover:text-[var(--upload-text)] disabled:opacity-45 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 px-6 py-5">
          <p id="confirm-delete-desc" className="text-sm leading-relaxed text-[var(--upload-text)]">
            Are you sure you want to permanently delete{" "}
            <strong className="font-semibold text-[var(--upload-accent)]">
              &ldquo;{itemTitle}&rdquo;
            </strong>
            ?
          </p>
          <p className="rounded-xl border border-[var(--upload-border)] bg-[var(--upload-surface)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--upload-text-muted)]">
            {detailsText}
          </p>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-500/12 px-3.5 py-2.5 text-xs font-medium text-red-500"
            >
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--upload-border)] bg-[var(--upload-footer-bg)] px-6 py-4">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="rounded-lg border border-[var(--upload-border)] bg-[var(--upload-surface)] px-4 py-2 text-xs font-semibold text-[var(--upload-text)] transition-colors hover:bg-[var(--upload-surface-hover)] disabled:opacity-45 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            data-testid="confirm-delete-btn"
            className="inline-flex items-center gap-1.5 rounded-lg border-0 bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-55 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{isDeleting ? "Deleting…" : "Delete Permanently"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
