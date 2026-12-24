"use client";

import { useEffect, useState } from "react";
import { Spinner } from "./spinner";

const SLOW_MS = 8000;

/** Shown whenever Genie is busy and no words are arriving. A rate-limited model can take most of a minute. */
export function Working({ canOrder }: { canOrder: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  if (canOrder) return <p className="text-sm text-muted">Genie is still writing, but you can order now.</p>;
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <Spinner />
      {slow ? "Still working, sorry for the wait…" : "Genie is thinking…"}
    </p>
  );
}
