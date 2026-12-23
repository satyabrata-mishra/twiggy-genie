"use client";

import { useState, type ReactNode } from "react";

/** Highlights its content briefly when `value` changes. Never on first sight. */
export function Flash({ value, children }: { value: unknown; children: ReactNode }) {
  const [seen, setSeen] = useState({ value, changes: 0 });
  if (seen.value !== value) setSeen({ value, changes: seen.changes + 1 });
  // A new key restarts the animation.
  return (
    <span key={seen.changes} className={seen.changes ? "flash" : undefined}>
      {children}
    </span>
  );
}
