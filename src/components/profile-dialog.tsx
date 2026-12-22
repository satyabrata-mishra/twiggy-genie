"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { ProfileFields, type ProfileForm } from "./profile-fields";

export function ProfileDialog({ profile, onClose, onSaved }: { profile: ProfileForm; onClose: () => void; onSaved: (p: ProfileForm) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(profile);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  async function attempt(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label="Your profile"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-6 text-ink backdrop:bg-black/50"
    >
      <h2 className="mb-4 font-display text-2xl font-bold">Your profile</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          attempt(async () => {
            await api("/api/me", { method: "PUT", body: form });
            onSaved(form);
            ref.current?.close();
          });
        }}
      >
        <ProfileFields value={form} onChange={setForm} />
        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-chili-soft px-3 py-2 text-sm text-chili">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => ref.current?.close()} className="rounded-lg px-4 py-2 text-muted hover:text-ink">
            Cancel
          </button>
          <button disabled={busy} className="rounded-lg bg-leaf px-4 py-2 font-medium text-leaf-ink disabled:opacity-60">
            Save profile
          </button>
        </div>
      </form>
      <section className="mt-6 border-t border-line pt-5">
        <h3 className="font-medium">Order from Claude, Cursor or another assistant</h3>
        <p className="mt-1 text-sm text-muted">
          Create a token and use it as the bearer token for this site&apos;s /mcp address. It is shown once and lasts 90 days.
        </p>
        {token ? (
          <div className="mt-3 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-bg px-3 py-2 font-mono text-sm">{token}</code>
            <button
              type="button"
              className="rounded-lg border border-line px-3 py-2 text-sm hover:border-leaf"
              onClick={() => attempt(() => navigator.clipboard.writeText(token).then(() => setCopied(true)))}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            className="mt-3 rounded-lg border border-line px-3 py-2 text-sm hover:border-leaf"
            onClick={() => attempt(async () => setToken((await api<{ token: string }>("/api/tokens", { method: "POST" })).token))}
          >
            Create token
          </button>
        )}
      </section>
    </dialog>
  );
}
