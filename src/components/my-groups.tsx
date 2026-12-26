"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { canDelete, isLive, type GroupSummary } from "@/lib/commerce/group-state";
import { api } from "./api";
import { ConfirmDialog } from "./confirm-dialog";
import { clock, fade, timerColor, useSecondsLeft } from "./countdown";
import { ChevronRight, Trash } from "./icons";
import { STEP_LABEL } from "./order-view";
import { btn, errorBox } from "./ui";

const EVERY_MS = 5000;
const SHOWN = 3;
const when = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Fresh while the page is in view. A failed update keeps the last list: the timers carry on by themselves. */
export function useMyGroups(initial: GroupSummary[]) {
  const [groups, setGroups] = useState(initial);
  const [deleted, setDeleted] = useState<string[]>([]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden) {
        const next = await api<{ groups: GroupSummary[] }>("/api/groups").catch(() => null);
        if (!stopped && next) setGroups(next.groups);
      }
      if (!stopped) timer = setTimeout(poll, EVERY_MS);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  // An update that was already on its way may still have it.
  return { groups: groups.filter((g) => !deleted.includes(g.id)), onDeleted: (id: string) => setDeleted((d) => [...d, id]) };
}

/** Every group order this person started. The ones still going come first and are always shown. */
export function MyGroups({ groups, onDeleted }: { groups: GroupSummary[]; onDeleted: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<GroupSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function remove(g: GroupSummary) {
    setBusy(g.id);
    setError(null);
    try {
      await api(`/api/groups/${encodeURIComponent(g.id)}`, { method: "DELETE" });
      heading.current?.focus(); // the button that had it is about to go
      onDeleted(g.id);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }

  if (!groups.length) return null;
  const few = Math.max(SHOWN, groups.filter(isLive).length);
  return (
    <section aria-label="Your groups" className="mt-6">
      <h2 ref={heading} tabIndex={-1} className="font-display text-heading outline-none">
        Your groups
      </h2>
      {error && (
        <p role="alert" className={`mt-2 ${errorBox}`}>
          {error}
        </p>
      )}
      {asking && (
        <ConfirmDialog
          key={asking.id}
          title={`Delete “${asking.name}”?`}
          text={`${isLive(asking) ? "It's still open. The link stops working and everyone's dishes are lost." : "It disappears from your list, and the link stops working."} ${asking.state === "ordered" ? "The order stays in your earlier orders. " : ""}This can't be undone.`}
          yes="Delete"
          no="Keep it"
          onYes={() => void remove(asking)}
          // A closed dialog says so a moment later. By then the next question may be open, and that one has to stay.
          onClose={() => setAsking((now) => (now === asking ? null : now))}
        />
      )}
      <ul className="mt-2 space-y-2">
        {(all ? groups : groups.slice(0, few)).map((g) => (
          <li key={g.id} className="flex items-center rounded-2xl border border-line bg-surface hover:border-leaf">
            <Link href={`/group/${g.id}`} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl py-3 pr-1 pl-[min(1rem,5vw)]">
              <span className="min-w-0 flex-1">
                <span className="block font-medium break-words">{g.name}</span>
                <span className="block text-sm text-muted">{[g.restaurant, `${g.people} ${g.people === 1 ? "person" : "people"}`, `₹${g.total}`].join(" · ")}</span>
                <Status group={g} />
              </span>
              <ChevronRight className="shrink-0 text-muted" />
            </Link>
            {canDelete(g) ? (
              <button type="button" disabled={busy !== null} aria-label={`Delete ${g.name}`} onClick={() => setAsking(g)} className="mr-1 grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:text-chili disabled:opacity-50">
                <Trash />
              </button>
            ) : (
              <span className="mr-1 w-11 shrink-0" />
            )}
          </li>
        ))}
      </ul>
      {groups.length > few && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={`mt-1 -ml-3 ${btn.quiet}`}>
          {all ? "Show fewer" : `Show ${groups.length - few} more`}
        </button>
      )}
    </section>
  );
}

function Status({ group: g }: { group: GroupSummary }) {
  const adding = useSecondsLeft(g.seconds_left);
  const ordering = useSecondsLeft(g.order_seconds_left);
  const time = (s: number) => (
    <span role="timer" className="tabular-nums">
      {clock(s)}
    </span>
  );
  if (g.state === "open" && adding > 0) return <span className={`block text-sm font-medium ${fade}`} style={{ color: timerColor(adding) }}>Open · {time(adding)} left to add dishes</span>;
  if ((g.state === "open" || g.state === "time_up") && ordering > 0) return <span className="block text-sm font-medium text-warn">Closed for friends · {time(ordering)} left to order</span>;
  if (g.state === "placing") return <span className="block text-sm font-medium text-leaf">Placing the order</span>;
  const label = g.state === "ordered" ? (g.order_status === "PLACED" ? "Order placed" : STEP_LABEL[g.order_status!]) : g.cancelled ? "Order cancelled" : "Ended, not ordered";
  return (
    <span className="block text-sm text-muted">
      <span className={g.state === "ordered" ? "font-medium text-ink" : ""}>{label}</span> · <span suppressHydrationWarning>{when.format(new Date(g.created_at))}</span>
    </span>
  );
}
