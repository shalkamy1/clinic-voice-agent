'use client';

import { X } from 'lucide-react';
import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';

/** The one look of a form that opens over the page. */
export function Sheet({
  title,
  under,
  busy,
  onClose,
  children,
}: {
  title: string;
  under?: string | undefined;
  /** Something is being saved, so Escape does not close it */
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Closed before it leaves the page, so that the browser puts the focus back where it was.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // The browser would choose the closing button.
    element?.querySelector<HTMLElement>('[data-first]')?.focus();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-form overflow-y-auto rounded-box border border-line bg-sheet p-20 text-ink shadow-float backdrop:bg-ink/40"
    >
      <div className="mb-16 flex items-start justify-between gap-12">
        <div>
          <h2 id={id} className="text-21">
            {title}
          </h2>
          {under && <p className="text-14 text-ink-2">{under}</p>}
        </div>
        <button
          type="button"
          aria-label="اقفل من غير حفظ"
          className="grid size-touch shrink-0 place-items-center rounded-field text-ink-2 hover:bg-raised"
          disabled={busy}
          onClick={onClose}
        >
          <X aria-hidden className="size-icon" strokeWidth={1.5} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
