"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { isLive, type GroupSummary } from "@/lib/commerce/group-state";
import type { GroupMode } from "@/lib/db/schema";
import { api } from "./api";
import { card, GroupFrame } from "./group-frame";
import { ModeChoice } from "./group-mode";
import { MyGroups, useMyGroups } from "./my-groups";
import { chip, inputCls } from "./profile-fields";
import { btn, errorBox, warnBox } from "./ui";

type Place = { id: string; name: string; cuisine: string; rating: number; note: string | null };
type Props = { name: string; minutes: { min: number; max: number }; places: Place[]; city: string; budget: number; cart: { restaurant: string; items: number } | null; groups: GroupSummary[] };

export function StartGroup({ name: suggested, minutes, places, city, budget, cart, groups: initial }: Props) {
  const router = useRouter();
  const { groups, onDeleted } = useMyGroups(initial);
  const [name, setName] = useState(suggested);
  const [place, setPlace] = useState(places.find((p) => p.id === cart?.restaurant)?.id ?? places[0]?.id ?? "");
  const [limit, setLimit] = useState(String(budget));
  const [time, setTime] = useState("5");
  const [mode, setMode] = useState<GroupMode>("individual");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = places.find((p) => p.id === place);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await api<{ id: string }>("/api/groups", { method: "POST", body: { restaurant_id: place, budget: Number(limit), minutes: Number(time), mode, name } });
      router.push(`/group/${id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <GroupFrame back="chat">
      <main className="mx-auto max-w-xl">
        <h1 className="mt-6 font-display text-title text-balance">Order with friends</h1>
        <p className="mt-2 text-muted">Pick a restaurant and share the link. Friends add their own dishes without an account. Genie hides what they can&apos;t eat, and you place the order.</p>
        <MyGroups groups={groups} onDeleted={onDeleted} />
        {groups.length > 0 && <h2 className="mt-8 font-display text-heading">Start a new group</h2>}
        {places.length ? (
          <form onSubmit={start} className={`${groups.length ? "mt-2" : "mt-6"} space-y-4 ${card}`}>
            <label className="block text-sm font-medium">
              Group name
              <input required maxLength={40} autoComplete="off" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
              <span className="mt-1 block font-normal text-muted">Everyone with the link sees it.</span>
            </label>
            <label className="block text-sm font-medium">
              Restaurant in {city}
              <select className={inputCls} value={place} onChange={(e) => setPlace(e.target.value)}>
                {places.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.cuisine} · {p.rating.toFixed(1)}
                  </option>
                ))}
              </select>
            </label>
            {picked?.note && <p className={warnBox}>{picked.note}</p>}
            <label className="block text-sm font-medium">
              Budget for the whole group (₹)
              <input type="number" min={1} max={100000} required className={inputCls} value={limit} onChange={(e) => setLimit(e.target.value)} />
            </label>
            <ModeChoice value={mode} onChange={setMode} />
            <fieldset>
              <legend className="text-sm font-medium">Time to add dishes</legend>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {["3", "5", "10"].map((m) => (
                  <button key={m} type="button" aria-pressed={time === m} onClick={() => setTime(m)} className={chip(time === m)}>
                    {m} min
                  </button>
                ))}
                <label className="flex items-center gap-2 text-sm">
                  or
                  <input type="number" aria-label="Minutes to add dishes" min={minutes.min} max={minutes.max} required className={`${inputCls} mt-0! w-20!`} value={time} onChange={(e) => setTime(e.target.value)} />
                  minutes (up to {minutes.max})
                </label>
              </div>
              <p className="mt-2 text-sm text-muted">Everyone sees the same countdown, and you can close the link sooner. When it ends, friends can&apos;t change their dishes, and you review and place the order.</p>
            </fieldset>
            {cart && (
              <p className="text-sm text-muted">
                {groups.some(isLive) ? "The dishes in your cart won't be added, because you have another group open. Reviewing a group order replaces them." : cart.restaurant === place ? "The dishes in your cart come along." : "Your cart has dishes from another restaurant. They'll be replaced when you review the group order."}
              </p>
            )}
            {error && (
              <p role="alert" className={errorBox}>
                {error}
              </p>
            )}
            <button disabled={busy} className={`w-full ${btn.primary}`}>
              Get a link to share
            </button>
          </form>
        ) : (
          <p className={`mt-6 ${warnBox}`}>No restaurant in {city} is open right now with food you can have.</p>
        )}
      </main>
    </GroupFrame>
  );
}
