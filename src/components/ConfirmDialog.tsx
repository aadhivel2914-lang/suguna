import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'neutral';
  loading?: boolean;
  checkboxLabel?: string;
  checkboxChecked?: boolean;
  onCheckboxChange?: (checked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  checkboxLabel,
  checkboxChecked = false,
  onCheckboxChange,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#24382A] bg-[#0D1510] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                tone === 'danger'
                  ? 'border-red-500/30 bg-red-950/50 text-red-400'
                  : 'border-emerald-500/30 bg-emerald-950/50 text-emerald-400'
              }`}
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="confirm-dialog-title"
                className="font-display text-lg font-semibold text-[#F0F7F2]"
              >
                {title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#9BB2A2]">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-[#7F9887] transition-colors hover:bg-[#17251B] hover:text-[#EFF6F1] focus-visible:outline-2 focus-visible:outline-emerald-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {checkboxLabel && onCheckboxChange && (
          <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-[#1E3124] bg-[#09100B] p-3 text-sm text-[#C3D6C9]">
            <input
              type="checkbox"
              checked={checkboxChecked}
              onChange={(e) => onCheckboxChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#314D39] bg-[#0D1510] accent-emerald-600"
            />
            <span>{checkboxLabel}</span>
          </label>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="whitespace-nowrap rounded-lg border border-[#24382A] bg-transparent px-4 py-2 text-sm font-medium text-[#C3D6C9] transition-colors hover:bg-[#152219] focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-red-600 hover:bg-red-500 focus-visible:outline-red-500'
                : 'bg-emerald-600 hover:bg-emerald-500 focus-visible:outline-emerald-500'
            }`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
