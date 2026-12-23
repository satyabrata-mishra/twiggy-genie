"use client";

import { useEffect, useState } from "react";

const SLOW_MS = 8000;

/** Shown whenever Genie is busy and no words are arriving. A rate-limited model can take most of a minute. */
export function Working() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return <p className="animate-pulse text-sm text-muted">{slow ? "Still working, sorry for the wait…" : "Genie is thinking…"}</p>;
}
