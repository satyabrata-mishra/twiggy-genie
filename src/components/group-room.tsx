"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { GroupView, JoinedGroup } from "@/lib/commerce/groups";
import { api, ApiError } from "./api";
import { ConfirmDialog, type Question } from "./confirm-dialog";
import type { Preview } from "./confirmation";
import { foodRules } from "./food-rules";
import { card, GroupFrame } from "./group-frame";
import { ModeChoice, MODES } from "./group-mode";
import { Check, Minus, Pencil, Plus, Star } from "./icons";
import { STEP_LABEL } from "./order-view";
import { ALLERGY_ERROR, FoodFields, inputCls } from "./profile-fields";
import { RemoveFriend, Removed } from "./remove-friend";
import { Spinner } from "./spinner";
import { btn, errorBox, stepBtn, warnBox } from "./ui";

type Me = { name: string; diet: string; allergens: string[] } | null;
const EVERY_MS = 3000;

export function GroupRoom({ id, me }: { id: string; me: Me }) {
  const [group, setGroup] = useState<GroupView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const url = `/api/groups/${encodeURIComponent(id)}`;

  /** Only the newest request may change the page: a slow poll must not undo a tap. */
  const load = useCallback(async (request: () => Promise<GroupView>) => {
    const mine = ++latest.current;
    const next = await request();
    if (mine === latest.current) setGroup(next);
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let failed = false;
    async function poll() {
      if (!document.hidden) {
        const before = latest.current;
        try {
          const next = await api<GroupView>(url);
          if (!stopped && before === latest.current) setGroup(next);
          if (failed) setError(null);
          failed = false;
        } catch (e) {
          if (stopped) return;
          if (e instanceof ApiError && e.code === "NOT_FOUND") return setError("This group order doesn't exist. Check the link.");
          failed = true;
          setError((e as Error).message);
        }
      }
      if (!stopped) timer = setTimeout(poll, EVERY_MS);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url]);

  /** `first`: something outside this group's own routes, before the group is loaded again. */
  async function act(path: string, method: string, body?: unknown, first?: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await first?.();
      await load(() => api<GroupView>(`${url}${path}`, { method, body }));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const problem = error && (
    <p role="alert" className={`mt-4 ${errorBox}`}>
      {error}
    </p>
  );
  if (!group) {
    return (
      <GroupFrame back={!!me}>
        <main className="mx-auto max-w-xl">
          <h1 className="mt-6 font-display text-title">Group order</h1>
          {problem || <p className="py-12 text-center text-leaf"><Spinner label="Loading the group order" className="size-8" /></p>}
        </main>
      </GroupFrame>
    );
  }
  if (!group.you && group.removed) {
    return (
      <GroupFrame back={!!me}>
        <Removed host={group.host} group={group.name} note={group.removed.note} />
      </GroupFrame>
    );
  }
  return (
    <GroupFrame back={!!me}>
      <TimeLeft group={group} busy={busy} onExtend={() => act("/extend", "POST")} onClose={() => act("/close", "POST")} />
      {group.you ? (
        <Room group={group as JoinedGroup} url={url} busy={busy} problem={problem} act={act} load={load} />
      ) : (
        <Join group={group} me={me} busy={busy} problem={problem} onJoin={(body) => act("/join", "POST", body)} />
      )}
    </GroupFrame>
  );
}

/** Every screen counts down from the server's number, so they agree even if a phone's clock is wrong. */
function useSecondsLeft(fromServer: number) {
  const [left, setLeft] = useState(fromServer);
  const end = useRef(0);
  useEffect(() => {
    const now = performance.now();
    // The server rounds, and answers take a moment. Only a real difference may move the clock.
    if (Math.abs(end.current - (now + fromServer * 1000)) > 1500) end.current = now + fromServer * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((end.current - performance.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [fromServer]);
  return left;
}

const clock = (s: number) => {
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

/** Stays at the top while the menu scrolls. */
function TimeLeft({ group: g, busy, onExtend, onClose }: { group: GroupView; busy: boolean; onExtend: () => void; onClose: () => void }) {
  const [question, setQuestion] = useState<Question | null>(null);
  const left = useSecondsLeft(g.seconds_left);
  if (g.state !== "open" && g.state !== "time_up") return null;
  const host = !!g.you?.is_host;
  const up = g.state === "time_up" || left === 0;
  const text = host ? "Closed for friends. Review and place the order." : `Closed. ${g.host} is reviewing the order.`;
  return (
    <div className={`sticky top-2 z-10 mb-4 shadow-overlay flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl border px-[min(1rem,5vw)] py-1.5 ${up || left <= 120 ? "border-warn bg-warn-soft text-warn" : "border-line bg-surface"}`}>
      <p role="timer" className="flex items-baseline gap-2">
        {!up && <span className="font-display text-heading tabular-nums">{clock(left)}</span>}
        <span className="text-sm">{up ? text : <>left<span className="max-sm:sr-only"> to add dishes</span></>}</span>
      </p>
      {host && (
        <span className="flex gap-2">
          {!up && (
            <button
              disabled={busy}
              onClick={() => setQuestion({ title: "Close the link now?", text: "Friends can't join or change their dishes after this. You can still review the order, or open the link again.", yes: "Close link", no: "Keep it open", onYes: onClose })}
              className={btn.secondary}
            >
              Close link
            </button>
          )}
          {(up || g.can_extend) && (
            <button disabled={busy} onClick={onExtend} className={btn.secondary}>
              {up ? "Open for 5 min" : "+5 min"}
            </button>
          )}
        </span>
      )}
      {question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />}
      <span role="status" className="sr-only">
        {up ? text : left <= 120 ? "Less than 2 minutes left to add dishes" : ""}
      </span>
    </div>
  );
}

function Join({ group, me, busy, problem, onJoin }: { group: GroupView; me: Me; busy: boolean; problem: React.ReactNode; onJoin: (body: object) => void }) {
  const [name, setName] = useState(me?.name.slice(0, 30) ?? "");
  const [food, setFood] = useState<{ diet: string; allergens: string[] | null }>({ diet: me?.diet ?? "", allergens: me?.allergens ?? null });
  const [missing, setMissing] = useState<{ diet: boolean; allergy: boolean }>({ diet: false, allergy: false });
  const over = group.state !== "open" || group.full;

  function submit(e: FormEvent) {
    e.preventDefault();
    const gaps = { diet: !food.diet, allergy: !food.allergens };
    setMissing(gaps);
    if (!gaps.diet && !gaps.allergy) onJoin({ name, ...food });
  }
  return (
    <main className="mx-auto max-w-xl">
      <h1 className="mt-6 font-display text-title text-balance break-words">{group.name}</h1>
      <p className="mt-2 text-muted">
        Order with {group.host} from {group.restaurant.name} · {group.restaurant.cuisine}
      </p>
      {over ? (
        <p className={`mt-6 ${warnBox}`}>{group.state === "ordered" ? "This group order has already been placed." : group.full ? "This group is full." : group.state === "time_up" ? "This link is closed. The host can open it again." : "This group order isn't taking new people. Ask the host for a new link."}</p>
      ) : (
        <form onSubmit={submit} className={`mt-6 space-y-4 ${card}`}>
          <label className="block text-sm font-medium">
            Your name
            <input required maxLength={30} autoComplete="given-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <FoodFields value={food} allergyError={missing.allergy && !food.allergens ? ALLERGY_ERROR : null} onChange={(patch) => setFood((f) => ({ ...f, ...patch }))} />
          {missing.diet && !food.diet && (
            <p role="alert" className="text-sm text-chili">
              Pick your diet.
            </p>
          )}
          <p className="text-sm text-muted">{group.mode === "shared" ? "Genie only shows dishes that are safe for everyone. The group sees the combined food rules, not who they came from." : "Genie shows you the dishes that are safe for you. The group sees your dishes, not your food rules."}</p>
          <button disabled={busy} className={`w-full ${btn.primary}`}>
            Join the order
          </button>
        </form>
      )}
      {problem}
    </main>
  );
}

type Act = (path: string, method: string, body?: unknown, first?: () => Promise<unknown>) => Promise<void>;
type RoomProps = { group: JoinedGroup; url: string; busy: boolean; problem: React.ReactNode; act: Act; load: (request: () => Promise<GroupView>) => Promise<void> };

function Room({ group: g, url, busy, problem, act, load }: RoomProps) {
  const [question, setQuestion] = useState<Question | null>(null);
  const host = g.you!.is_host;
  const open = g.state === "open";
  const active = open || g.state === "time_up";
  const canEdit = open || (host && active); // after the time is up, only the host can change things
  const mine = new Map(g.members.find((m) => m.member_id === g.you!.member_id)?.items.map((i) => [i.dish_id, i.quantity]));
  const set = (dish_id: string, quantity: number, member_id?: string) => act("/items", "PUT", { dish_id, quantity, member_id });
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const askToLeave = (id: string) =>
    setQuestion({
      title: "Leave this group?",
      text: "Your dishes will be taken off this order.",
      yes: "Leave",
      no: "Stay",
      onYes: () => void act(`/members?id=${id}`, "DELETE"),
    });
  const askToCancel = (orderId: string) =>
    setQuestion({
      title: "Cancel this order?",
      text: "The group opens again with everyone's dishes, so you can all change them and order again.",
      yes: "Cancel order",
      no: "Keep it",
      onYes: () =>
        void act("", "GET", undefined, () => api(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" })),
    });
  const rules = foodRules({ ...g.rules, city: "", budget: 0 }).slice(g.rules.diet === "nonveg" ? 1 : 0, -2); // "non-veg" rules nothing out

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_24rem]">
      {question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />}
      {removing && <RemoveFriend name={removing.name} onRemove={(note) => void act(`/members?id=${removing.id}`, "DELETE", { note })} onClose={() => setRemoving(null)} />}
      <div className="lg:col-start-1">
        <GroupName name={g.name} editable={host && active} busy={busy} onSave={(name) => act("/name", "PUT", { name })} />
        <p className="mt-1 text-muted">
          {host ? "Your group order" : `Ordering with ${g.host}`} · {g.restaurant.name} · {g.restaurant.cuisine}
        </p>
        {g.state === "ordered" && g.order && (
          <p role="status" className={`mt-4 ${card} font-medium`}>
            {g.order.status === "CANCELLED" ? "This order was cancelled." : g.order.status === "DELIVERED" ? "Delivered. Enjoy!" : `${g.order.status === "PLACED" ? "Order placed" : STEP_LABEL[g.order.status]}. About ${g.order.minutes} min to go.`}
          </p>
        )}
        {host && g.order?.cancel_id && (
          <button disabled={busy} onClick={() => askToCancel(g.order!.cancel_id!)} className={`mt-2 ${btn.danger}`}>
            Cancel order
          </button>
        )}
        {g.cancelled && active && <p role="status" className={`mt-4 ${warnBox}`}>The order was cancelled. Everyone&apos;s dishes are still here{canEdit ? ", and you can change yours" : ""}.</p>}
        {g.state === "ended" && <p className={`mt-4 ${warnBox}`}>This group order has ended. {host ? <Link href="/group" className="font-medium underline underline-offset-4">Start a new one</Link> : "Ask the host for a new link."}</p>}
        {g.closed_reason && active && <p className={`mt-4 ${warnBox}`}>{g.restaurant.name} is closed right now ({g.closed_reason}).</p>}
        {g.hours_warning && active && <p className={`mt-4 ${warnBox}`}>{g.hours_warning}</p>}
        {host && open && <Share />}
        {active && (
          <div className={`mt-4 ${card}`}>
            {host ? (
              <ModeChoice value={g.mode} busy={busy} onChange={(mode) => void act("/mode", "PUT", { mode })} />
            ) : (
              <p role="status" className="text-sm">
                <span className="font-medium">{MODES[g.mode].name}.</span> <span className="text-muted">{MODES[g.mode].text}</span>
              </p>
            )}
          </div>
        )}
        {problem}
      </div>

      <aside className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <section aria-label="Everyone's dishes" className="ticket px-[min(1rem,5vw)] pt-4 text-sm tabular-nums lg:sticky lg:top-20 lg:pt-5">
          <h2 className="text-center font-display text-heading">Everyone&apos;s dishes</h2>
          <ul className="mt-4 space-y-4">
            {g.members.map((m) => {
              const you = m.member_id === g.you!.member_id;
              return (
                <li key={m.member_id} className="border-t border-dashed border-line pt-4">
                  <p className="flex justify-between gap-3 font-medium">
                    <span className="min-w-0 break-words">
                      {m.name}
                      {(you || m.is_host) && <span className="font-normal text-muted"> ({[you && "you", m.is_host && "host"].filter(Boolean).join(", ")})</span>}
                    </span>
                    <span>₹{m.owes}</span>
                  </p>
                  {!m.items.length && <p className="text-muted">Nothing yet</p>}
                  <ul>
                    {m.items.map((i) => (
                      <li key={i.dish_id} className="mt-1">
                        <span className="flex items-center justify-between gap-3">
                          <span className="min-w-0 text-muted">
                            {i.quantity} × {i.name}
                          </span>
                          {i.problem && canEdit && (host || you) ? (
                            <button disabled={busy} onClick={() => set(i.dish_id, 0, m.member_id)} className="min-h-11 shrink-0 text-chili underline underline-offset-4">
                              Take off
                            </button>
                          ) : (
                            <span className="text-muted">₹{i.line_total}</span>
                          )}
                        </span>
                        {i.problem && <span className={`mt-1 block ${errorBox}`}>{i.problem}</span>}
                      </li>
                    ))}
                  </ul>
                  {canEdit && !m.is_host && (host || you) && (
                    <button disabled={busy} onClick={() => (you ? askToLeave(m.member_id) : setRemoving({ id: m.member_id, name: m.name }))} aria-label={you ? "Leave the group" : `Remove ${m.name}`} className="min-h-11 text-muted underline underline-offset-4">
                      {you ? "Leave" : "Remove"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-4 flex justify-between border-t border-line pt-4 text-heading">
            <span>Total</span>
            <span>₹{g.total}</span>
          </p>
          <p className="text-muted">Group budget ₹{g.budget} · Free delivery</p>
          {rules.length > 0 && (
            <div className="mt-4 border-t border-dashed border-line pt-4">
              <h3 className="text-caption text-muted">{g.mode === "shared" ? "Food rules for this group" : "Your food rules"}</h3>
              <ul className="mt-2 space-y-1">
                {rules.map((r) => (
                  <li key={r} className="flex gap-2">
                    {!r.includes(":") && <Check className="text-leaf" />}
                    {r}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {g.unchecked.length > 0 && <p className={`mt-4 ${warnBox}`}>Restaurants don&apos;t tell us about {g.unchecked.join(" or ")}, so no dish here is checked for it. Ask the restaurant.</p>}
          {host && g.state === "time_up" && <p className="mt-4 text-center text-muted">You have {g.order_minutes_left} min to place it.</p>}
          {host && active && <HostOrder group={g} url={url} load={load} />}
          {host && g.state === "ordered" && (
            <Link href="/" className={`mt-4 flex w-full items-center justify-center ${btn.secondary}`}>
              Track it in Genie
            </Link>
          )}
          {!host && open && <p className="mt-4 text-center text-muted">{g.host} places the order when everyone is ready.</p>}
        </section>
      </aside>

      {canEdit && (
        <section aria-label="Menu" className="min-w-0">
          <h2 className="font-display text-heading">{g.mode === "shared" ? "Safe for everyone here" : "Safe for you"}</h2>
          {g.hidden > 0 && (
            <p className="mt-1 text-sm text-muted">
              {g.hidden} {g.hidden === 1 ? "dish is" : "dishes are"} hidden because {g.mode === "shared" ? "someone in the group" : "you"} can&apos;t have {g.hidden === 1 ? "it" : "them"}.
            </p>
          )}
          {!g.menu.length && <p className={`mt-4 ${warnBox}`}>Nothing on this menu is safe for {g.mode === "shared" ? "everyone" : "you"}. {g.mode === "individual" ? "" : host ? "Start a new group at another restaurant." : "Ask the host to pick another restaurant."}</p>}
          <ul className={`mt-4 divide-y divide-line ${card} py-0!`}>
            {g.menu.map((d) => {
              const n = mine.get(d.dish_id) ?? 0;
              return (
                <li key={d.dish_id} className="flex items-center justify-between gap-3 py-3 tight:flex-wrap">
                  <span className="min-w-0">
                    <span className="block font-medium">{d.name}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted tabular-nums">
                      ₹{d.price}
                      <span className="inline-flex items-center gap-1">
                        <Star className="size-3.5! fill-current" />
                        <span className="sr-only">Rated </span>
                        {d.rating.toFixed(1)}
                      </span>
                      <span>Spice {d.spice_level}/5</span>
                    </span>
                  </span>
                  {n ? (
                    <span className="flex shrink-0 items-center gap-2">
                      <button aria-disabled={busy} aria-label={`One less ${d.name}`} className={stepBtn} onClick={() => set(d.dish_id, n - 1)}>
                        <Minus />
                      </button>
                      <span className="w-5 text-center tabular-nums">{n}</span>
                      <button aria-disabled={busy} disabled={n >= 20} aria-label={`One more ${d.name}`} className={stepBtn} onClick={() => set(d.dish_id, n + 1)}>
                        <Plus />
                      </button>
                    </span>
                  ) : (
                    <button aria-disabled={busy} aria-label={`Add ${d.name}`} className={`shrink-0 ${btn.secondary}`} onClick={() => set(d.dish_id, 1)}>
                      Add
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The page's title. The host can change it until the order is placed. */
function GroupName({ name, editable, busy, onSave }: { name: string; editable: boolean; busy: boolean; onSave: (name: string) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null); // null: not editing
  const edit = useRef<HTMLButtonElement>(null);
  const close = () => {
    setDraft(null);
    setTimeout(() => edit.current?.focus()); // the button is back after this render
  };
  if (draft === null || !editable) {
    return (
      <div className="mt-2 flex items-start gap-1">
        <h1 className="min-w-0 font-display text-title text-balance break-words">{name}</h1>
        {editable && (
          <button ref={edit} type="button" aria-label="Rename the group" onClick={() => setDraft(name)} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:text-ink">
            <Pencil />
          </button>
        )}
      </div>
    );
  }
  return (
    <form
      className="mt-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (draft.trim() !== name) await onSave(draft);
        close();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <h1 className="sr-only">{name}</h1>
      <label className="block text-sm font-medium">
        Group name
        <input autoFocus required pattern=".*\S.*" title="Type a name" maxLength={40} autoComplete="off" onFocus={(e) => e.target.select()} className={inputCls} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <div className="mt-2 flex gap-2">
        <button disabled={busy} className={btn.primary}>
          Save name
        </button>
        <button type="button" onClick={close} className={btn.quiet}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Share() {
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setLink(window.location.href.split(/[?#]/)[0]), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      input.current?.select(); // not allowed here: they can copy it by hand
    }
  }
  return (
    <div className={`mt-4 ${card}`}>
      <label className="block text-sm font-medium">
        Share this link with your friends
        <span className="mt-2 flex gap-2">
          <input ref={input} readOnly value={link} onFocus={(e) => e.target.select()} className={`${inputCls} mt-0! min-w-0 text-sm!`} />
          <button type="button" onClick={copy} className={`shrink-0 ${btn.primary}`}>
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </button>
        </span>
      </label>
    </div>
  );
}

const contents = (g: JoinedGroup) => JSON.stringify([g.members.map((m) => m.items.map((i) => [i.dish_id, i.quantity])), g.rules, g.mode]);

/** Review, then yes, then a second yes above ₹2,000 or over budget. The server enforces each step. */
function HostOrder({ group: g, url, load }: Pick<RoomProps, "group" | "url" | "load">) {
  const [review, setReview] = useState<{ preview: Preview; of: string } | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = !g.members.some((m) => m.items.length);
  const unsafe = g.members.some((m) => m.items.some((i) => i.problem));
  const p = review?.preview;
  const stale = !!review && review.of !== contents(g);

  async function run(step: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (e) {
      const code = (e as ApiError).code;
      if (code === "HIGH_VALUE_ACK_REQUIRED" || code === "OVER_BUDGET_ACK_REQUIRED") setAgain(true);
      else {
        setReview(null);
        setError((e as Error).message);
      }
    }
    setBusy(false);
  }
  const start = () =>
    run(async () => {
      const of = contents(g);
      setAgain(false);
      setReview({ preview: await api<Preview>(`${url}/preview`, { method: "POST" }), of });
    });
  const place = () =>
    run(() => load(() => api<GroupView>(`${url}/order`, { method: "POST", body: { confirmation_id: p!.confirmation_id, ...(again ? { acknowledge_high_value: true, acknowledge_over_budget: true } : {}) } })));

  return (
    <div className="mt-4 border-t border-dashed border-line pt-4">
      {error && (
        <p role="alert" className={`mb-3 ${errorBox}`}>
          {error}
        </p>
      )}
      {!p || stale ? (
        <>
          {stale && <p role="status" className={`mb-3 ${warnBox}`}>The group changed. Review the order again.</p>}
          <button disabled={busy || empty || unsafe} onClick={start} className={`w-full ${btn.primary}`}>
            Review order
          </button>
          {unsafe && <p className="mt-2 text-center text-muted">Take off the marked dishes first.</p>}
        </>
      ) : (
        <div role="group" aria-label="Confirm the order">
          <p className="font-medium">
            ₹{p.total} from {p.restaurant.name}, in about {p.eta_minutes} min
          </p>
          <p className="text-muted">To: {p.delivery_address}</p>
          {g.mode === "individual" && g.members.length > 1 && <p className="mt-2 text-muted">Each dish was checked only for the person who picked it.</p>}
          {p.over_budget && <p className={`mt-2 ${warnBox}`}>₹{p.total - p.budget} over the ₹{p.budget} group budget</p>}
          {again && <p role="status" className="mt-2 font-medium">{p.high_value ? `₹${p.total} is a large order. Place it anyway?` : "This is over the group budget. Place it anyway?"}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy} onClick={place} className={`flex-auto ${p.requires.acknowledge_high_value || p.requires.acknowledge_over_budget ? (again ? btn.order : btn.primary) : btn.order}`}>
              {again ? `Yes, order for ₹${p.total}` : p.requires.acknowledge_high_value || p.requires.acknowledge_over_budget ? `Continue · ₹${p.total}` : `Yes, place it · ₹${p.total}`}
            </button>
            <button disabled={busy} onClick={() => setReview(null)} className={btn.secondary}>
              Not yet
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
