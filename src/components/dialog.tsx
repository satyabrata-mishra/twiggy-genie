"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { Cross } from "./icons";
import { closeBtn } from "./ui";

/** On the dimmed page around the dialog. Its own padding counts as inside. */
function isOutside(e: MouseEvent<HTMLDialogElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  return e.target === e.currentTarget && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
}

/** A native modal: traps focus, closes on Escape or a click outside, returns focus to the button that opened it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // The press has to start outside too: selecting text in a field can end there.
  const pressedOutside = useRef(false);
  useEffect(() => {
    if (ref.current?.open) return;
    ref.current?.showModal();
    // The browser picks the first control, which is the ✕ on phones. Start in the content instead, at [data-first] if there is one.
    (body.current?.querySelector<HTMLElement>("[data-first]") ?? body.current?.querySelector<HTMLElement>("button, input, select, textarea, a[href]"))?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      // React passes a close event on to the dialog around it, so check that it is ours.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onPointerDown={(e) => (pressedOutside.current = isOutside(e))}
      onClick={(e) => pressedOutside.current && isOutside(e) && ref.current?.close()}
      aria-label={title}
      className="m-auto scroll-pt-16 w-[min(32rem,calc(100vw-min(2rem,10vw)))] rounded-2xl border border-line bg-surface p-[min(1rem,5vw)] text-ink shadow-overlay lg:p-5 backdrop:bg-black/50"
    >
      {/* On phones the title and ✕ stay in view while a long form scrolls. */}
      <div className="mb-4 flex items-center justify-between gap-2 max-lg:sticky max-lg:-top-[min(1rem,5vw)] max-lg:z-10 max-lg:-mx-[min(1rem,5vw)] max-lg:-mt-[min(1rem,5vw)] max-lg:mb-2 max-lg:bg-surface max-lg:px-[min(1rem,5vw)] max-lg:py-2">
        <h2 className="min-w-0 font-display text-heading">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className={`${closeBtn} lg:hidden`}>
          <Cross />
        </button>
      </div>
      <div ref={body}>{children(() => ref.current?.close())}</div>
    </dialog>
  );
}
