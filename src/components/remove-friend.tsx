"use client";

import { useState } from "react";
import { Dialog } from "./dialog";
import { inputCls } from "./profile-fields";
import { btn } from "./ui";

/** The host takes someone out, for example a stranger who got the link, and can tell them why. */
export function RemoveFriend({ name, onRemove, onClose }: { name: string; onRemove: (note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState("Sorry, I don't recognise you, so I've removed you from this group order.");
  return (
    <Dialog title={`Remove ${name}?`} onClose={onClose}>
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            close(); // gives focus back first
            onRemove(note);
          }}
        >
          <p className="text-muted">Their dishes and food rules will be taken off this order, and they can&apos;t join again from the same browser.</p>
          <label className="mt-4 block text-sm font-medium">
            Message to {name} (optional)
            <textarea rows={3} maxLength={200} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="mt-2 text-sm text-muted">If you don&apos;t know who has your link, close it too once your friends are in.</p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <button type="button" data-first onClick={close} className={btn.secondary}>
              Keep them
            </button>
            <button className={btn.danger}>Remove</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** What the person who was taken out sees: a dialog, and the same words on the page after it closes. */
export function Removed({ host, group, note }: { host: string; group: string; note: string }) {
  const [open, setOpen] = useState(true);
  const text = (
    <>
      <p className="text-muted">
        {host} removed you from “{group}”. Any dishes you added are off the order.
      </p>
      {note && (
        <figure className="mt-4 rounded-lg border border-line bg-bg px-3 py-2">
          <figcaption className="text-caption text-muted">Message from {host}</figcaption>
          <blockquote className="mt-1 break-words">{note}</blockquote>
        </figure>
      )}
      <p className="mt-4 text-sm text-muted">If you think this is a mistake, talk to {host}.</p>
    </>
  );
  return (
    <main className="mx-auto max-w-xl">
      <h1 className="mt-6 font-display text-title text-balance">You were removed from this group</h1>
      <div className="mt-4">{text}</div>
      {open && (
        <Dialog title="You were removed from this group" onClose={() => setOpen(false)}>
          {(close) => (
            <>
              {text}
              <div className="mt-6 flex justify-end">
                <button onClick={close} className={btn.primary}>
                  OK
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </main>
  );
}
