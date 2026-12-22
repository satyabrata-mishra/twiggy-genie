"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5">
      <h1 className="font-display text-3xl font-bold">This page didn&apos;t load</h1>
      <p className="text-muted">Your cart and orders are safe on the server.</p>
      <button onClick={reset} className="w-fit rounded-lg bg-leaf px-4 py-2.5 font-medium text-leaf-ink">
        Load it again
      </button>
    </main>
  );
}
