"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";

/** On the dimmed page around the dialog. Its own padding counts as inside. */
function isOutside(e: MouseEvent<HTMLDialogElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  return e.target === e.currentTarget && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
}

/** A native modal: traps focus, closes on Escape or a click outside, returns focus to the button that opened it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // The press has to start outside too: selecting text in a field can end there.
  const pressedOutside = useRef(false);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      // React passes a close event on to the dialog around it, so check that it is ours.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onPointerDown={(e) => (pressedOutside.current = isOutside(e))}
      onClick={(e) => pressedOutside.current && isOutside(e) && ref.current?.close()}
      aria-label={title}
      className="m-auto w-[min(32rem,calc(100vw-min(2rem,10vw)))] rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] text-ink shadow-overlay lg:p-5 backdrop:bg-black/50"
    >
      <h2 className="mb-4 font-display text-heading">{title}</h2>
      {children(() => ref.current?.close())}
    </dialog>
  );
}
