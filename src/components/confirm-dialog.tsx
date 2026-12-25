"use client";

import { Dialog } from "./dialog";
import { btn } from "./ui";

export type Question = { title: string; text: string; yes: string; no: string; onYes: () => void };

/** Asks before something that can't be undone. The safe answer comes first, so it has the focus and Enter never does harm. */
export function ConfirmDialog({ title, text, yes, no, onYes, onClose }: Question & { onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose}>
      {(close) => (
        <>
          <p className="text-muted">{text}</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button onClick={close} className={btn.secondary}>
              {no}
            </button>
            <button
              onClick={() => {
                close(); // gives focus back first, so the action can move it on
                onYes();
              }}
              className={btn.danger}
            >
              {yes}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
