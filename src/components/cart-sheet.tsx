"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { Cross } from "./icons";
import { closeBtn } from "./ui";

/** The cart on small screens: a native modal dialog docked to the bottom. */
export function CartSheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
    // From 1024px the cart has its own column, so a sheet left open would only block the page.
    const wide = matchMedia("(min-width: 64rem)");
    const close = () => wide.matches && dialog?.close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);

  return (
    <dialog
      ref={ref}
      // React passes a close event on to the dialog around it, so check that it is ours.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      aria-label="Your cart and latest order"
      className="sheet mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-bg text-ink shadow-overlay backdrop:bg-black/50"
    >
      <div className="px-[min(1rem,5vw)] pb-6">
        <div className="sticky top-0 z-10 flex justify-end bg-bg py-2">
          <button aria-label="Close" onClick={() => ref.current?.close()} className={closeBtn}>
            <Cross />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
