import { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * window.confirm 대신 쓰는 앱 내 확인창.
 * (임베드·샌드박스 환경이나 홈 화면 앱에서는 브라우저 기본 confirm 이 막히거나 어색하게 뜨기 때문)
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '확인',
  cancelLabel = '취소',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[60] flex items-end justify-center bg-pet-ink/30 p-4 pb-[max(24px,env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-sm animate-fade-up rounded-[28px] border border-white/60 bg-white/85 p-6 text-center shadow-soft backdrop-blur-xl"
      >
        <h3 id="confirm-title" className="text-[18px] font-extrabold text-pet-ink">
          {title}
        </h3>
        <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-pet-ink/65">{message}</p>
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-12 rounded-[16px] bg-pet-ink/5 text-[15px] font-bold text-pet-ink/70 transition active:scale-95"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-12 rounded-[16px] bg-gradient-to-r from-pet-coral to-[#FF7AA2] text-[15px] font-bold text-white shadow-glow transition active:scale-95"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
