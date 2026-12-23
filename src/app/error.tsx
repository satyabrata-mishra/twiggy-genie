"use client";

import { btn } from "@/components/ui";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4">
      <h1 className="font-display text-title">This page didn&apos;t load</h1>
      <p className="text-muted">Your cart and orders are safe on the server.</p>
      <button onClick={reset} className={`w-fit ${btn.primary}`}>
        Load it again
      </button>
    </main>
  );
}
