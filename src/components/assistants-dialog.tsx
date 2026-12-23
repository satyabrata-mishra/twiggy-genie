"use client";

import { useState } from "react";
import { api } from "./api";
import { Dialog } from "./dialog";
import { btn, errorBox } from "./ui";

/** Personal tokens for MCP clients such as Claude Desktop and Cursor. */
export function AssistantsDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    <Dialog title="Connected assistants" onClose={onClose}>
      {(close) => (
        <>
          <p className="text-muted">Order from Claude, Cursor or another assistant. Your diet, allergies and confirmations apply there too.</p>
          <p className="mt-4 text-sm font-medium">Server address</p>
          <code className="mt-2 block rounded-lg bg-bg px-3 py-2 font-mono text-sm break-all">{window.location.origin}/mcp</code>
          <p className="mt-4 text-sm font-medium">Access token</p>
          <p className="mt-1 text-sm text-muted">Use it as the bearer token. It is shown once and lasts 90 days.</p>
          {token ? (
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-bg px-3 py-2 font-mono text-sm">{token}</code>
              <button
                className={btn.secondary}
                onClick={() => attempt(() => navigator.clipboard.writeText(token).then(() => setCopied(true)))}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <button
              disabled={busy}
              className={`mt-2 ${btn.secondary}`}
              onClick={() => attempt(async () => setToken((await api<{ token: string }>("/api/tokens", { method: "POST" })).token))}
            >
              Create token
            </button>
          )}
          {error && (
            <p role="alert" className={`mt-4 ${errorBox}`}>
              {error}
            </p>
          )}
          <div className="mt-6 flex justify-end">
            <button onClick={close} className={btn.quiet}>
              Close
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
