import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  items?: string[];
  warningNote?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  items,
  warningNote,
  confirmLabel,
  cancelLabel = 'Cancelar',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    const timer = window.setTimeout(() => confirmButtonRef.current?.focus(), 20);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.clearTimeout(timer);
    };
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17202E]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-lg border border-[#E0DBD0] bg-white">
        <div className="flex items-start justify-between gap-4 border-b border-[#E0DBD0] px-6 py-4">
          <h2
            id="confirm-modal-title"
            className="text-lg font-semibold text-[#17202E]"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Cerrar diálogo"
            className="shrink-0 p-1 text-[#525E70] transition-colors hover:text-[#17202E] disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5 text-sm text-[#17202E]">
          <p className="leading-relaxed text-[#525E70]">{description}</p>

          {items && items.length > 0 && (
            <ul className="max-h-52 divide-y divide-[#E0DBD0] overflow-y-auto border border-[#E0DBD0] bg-[#FAF8F4]">
              {items.map((label, idx) => (
                <li
                  key={`${idx}-${label}`}
                  className="px-3.5 py-2 text-xs font-medium text-[#17202E]"
                >
                  {label}
                </li>
              ))}
            </ul>
          )}

          {warningNote && (
            <p className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs leading-relaxed text-[#8E1F27]">
              {warningNote}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[#E0DBD0] bg-[#FAF8F4] px-6 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="whitespace-nowrap border border-[#C9C2B3] bg-white px-4 py-2 text-sm font-medium text-[#17202E] transition-colors hover:bg-[#F3F0E9] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`whitespace-nowrap px-4 py-2 text-sm font-medium text-white transition-colors disabled:opacity-60 ${
              tone === 'danger'
                ? 'bg-[#C9363F] hover:bg-[#A92A32]'
                : 'bg-[#0C3168] hover:bg-[#09244D]'
            }`}
          >
            {busy ? 'Procesando...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
