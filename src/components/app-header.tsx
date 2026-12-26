"use client";

import Link from "next/link";
import { useRef } from "react";
import { ThemeSwitch } from "./theme-switch";

const MENU = "account-menu";
const item = "flex min-h-11 w-full items-center rounded-lg px-3 text-left hover:bg-leaf-soft disabled:opacity-50";

type Props = {
  name: string;
  rules: string[];
  aloud: boolean;
  /** Null when there is no conversation to leave. */
  onNewChat: (() => void) | null;
  onProfile: () => void;
  onAloud: () => void;
  onAssistants: () => void;
  onLogout: () => void;
};

export function AppHeader({ name, rules, aloud, onNewChat, onProfile, onAloud, onAssistants, onLogout }: Props) {
  // A native popover: closes on Escape or a click outside, and gives focus back.
  // The menu button takes focus first: a dialog gives it back to whatever had it, and the menu item will be gone.
  const menuRef = useRef<HTMLButtonElement>(null);
  const pick = (action: () => void) => ({
    onClick: () => {
      menuRef.current?.focus();
      action();
    },
    popoverTarget: MENU, popoverTargetAction: "hide" as const,
    className: item,
  });
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 lg:h-16">
      <p className="shrink-0 font-display text-heading text-leaf">Twiggy Genie</p>
      <button
        onClick={onProfile}
        aria-label={`Your food rules: ${rules.join(", ")}. Change them`}
        title={rules.join(" · ")}
        className="flex min-h-11 min-w-0 items-center text-left text-sm tight:hidden"
      >
        <span className="truncate rounded-full bg-leaf-soft px-3 py-2 hover:underline">{rules.join(" · ")}</span>
      </button>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {onNewChat && (
          <button onClick={onNewChat} className="hidden min-h-11 rounded-lg px-3 text-sm text-muted hover:text-ink sm:block">
            New chat
          </button>
        )}
        <button ref={menuRef} popoverTarget={MENU} aria-label="Account menu" className="grid size-11 place-items-center rounded-full">
          <span className="grid size-9 place-items-center rounded-full border border-line-strong bg-surface font-medium">{name.trim().charAt(0).toUpperCase()}</span>
        </button>
      </div>
      <div
        id={MENU}
        popover="auto"
        className="fixed inset-auto top-14 right-[max(1rem,calc((100vw-var(--shell))/2+1rem))] m-0 w-[min(15rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-2 text-ink shadow-overlay"
      >
        {onNewChat && <button {...pick(onNewChat)}>New chat</button>}
        <button {...pick(onProfile)}>Food profile</button>
        <Link href="/group" className={item}>Group orders</Link>
        <button {...pick(onAloud)}>{aloud ? "Stop reading replies aloud" : "Read replies aloud"}</button>
        <button {...pick(onAssistants)}>Connected assistants</button>
        <p className="px-3 pt-2 pb-1 text-sm text-muted">Theme</p>
        <ThemeSwitch />
        <button {...pick(onLogout)}>Log out</button>
      </div>
    </header>
  );
}
