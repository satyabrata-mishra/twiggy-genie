"use client";

import { useSyncExternalStore } from "react";
import { currentTheme, onThemeChange, setTheme, THEMES, type Theme } from "./theme";

const LABEL: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

export function ThemeSwitch() {
  const theme = useSyncExternalStore(onThemeChange, currentTheme, () => "system" as Theme);
  return (
    <div role="group" aria-label="Theme" className="grid grid-cols-3 gap-1 rounded-lg bg-bg p-1 text-sm">
      {THEMES.map((t) => (
        <button
          key={t}
          aria-pressed={t === theme}
          onClick={() => setTheme(t)}
          className={`min-h-11 rounded-lg ${t === theme ? "bg-leaf font-medium text-leaf-ink" : "text-muted hover:text-ink"}`}
        >
          {LABEL[t]}
        </button>
      ))}
    </div>
  );
}
