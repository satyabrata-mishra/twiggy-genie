"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A native modal: traps focus, closes on Escape, returns focus to the button that opened it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="m-auto w-[min(32rem,calc(100vw-min(2rem,10vw)))] rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] text-ink shadow-overlay lg:p-5 backdrop:bg-black/50"
    >
      <h2 className="mb-4 font-display text-heading">{title}</h2>
      {children(() => ref.current?.close())}
    </dialog>
  );
}
