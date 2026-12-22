"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { Usual } from "@/lib/commerce/usual";
import { api } from "./api";
import { CartPanel, type OrderView } from "./cart-panel";
import { ProfileDialog } from "./profile-dialog";
import type { ProfileForm } from "./profile-fields";
import { RichText } from "./rich-text";
import { ToolTrace, type ToolPart } from "./tool-trace";
import { speak, stopSpeaking, useDictation } from "./voice";

type Suggestions = { ideas: string[]; weather: { reason: string; text: string } | null };

const finishedTools = (m: UIMessage) => (m.parts as ToolPart[]).filter((p) => p.type === "dynamic-tool" && p.state === "output-available");

/** Delivery updates pushed by the server, shown in the chat as messages. */
const isStatusUpdate = (m: UIMessage) => m.id.startsWith("status-");
const STATUS_TEXT: Record<string, (r: string) => string> = {
  ACCEPTED: (r) => `**${r}** accepted your order.`,
  PREPARING: (r) => `**${r}** is preparing your food.`,
  OUT_FOR_DELIVERY: (r) => `Your order from **${r}** is on the way. It can't be cancelled any more.`,
  DELIVERED: (r) => `Your order from **${r}** has arrived. Enjoy!`,
  CANCELLED: (r) => `Your order from **${r}** is cancelled.`,
};

/** True when Genie's last step was an order preview (or the gate holding one) that still needs a yes. */
function awaitingYes(all: UIMessage[]): boolean {
  const last = all.filter((m) => !isStatusUpdate(m)).at(-1);
  if (last?.role !== "assistant") return false;
  const out = finishedTools(last).at(-1)?.output as
    | { confirmation_id?: string; preview?: { confirmation_id?: string }; error?: { code: string } }
    | undefined;
  return !!(out?.confirmation_id ?? out?.preview?.confirmation_id) || !!out?.error?.code.startsWith("AWAITING");
}

export function GenieApp({ name, initialProfile, ideas }: { name: string; initialProfile: ProfileForm; ideas: string[] }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialProfile);
  const [editing, setEditing] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [updates, setUpdates] = useState<OrderView[]>([]);
  const [usual, setUsual] = useState<Usual | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [input, setInput] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestions>({ ideas, weather: null });
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [aloud, setAloud] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const { messages, setMessages, sendMessage, status, error, regenerate, stop } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const working = status === "submitted" || status === "streaming";

  // Weather can take a moment, so the time-based ideas render first and this fills in.
  useEffect(() => {
    api<Suggestions>("/api/suggestions").then(setSuggestions, () => {});
  }, [profile.city]);

  const refresh = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([api<CartView>("/api/cart"), api<{ orders: OrderView[]; usual: Usual | null }>("/api/orders")]);
      setUsual(o.usual);
      setCart(c);
      setOrder(o.orders[0] ?? null);
      setCartError(null);
    } catch (e) {
      setCartError((e as Error).message);
    }
  }, []);

  // The cart panel follows the agent: re-read it after every finished tool call.
  const toolCount = messages.reduce((n, m) => n + finishedTools(m).length, 0);
  useEffect(() => {
    void refresh();
  }, [toolCount, refresh]);

  // Live tracking, pushed by the server (SSE), while an order is on its way.
  const activeOrderId = order && order.status !== "DELIVERED" && order.status !== "CANCELLED" ? order.order_id : null;
  useEffect(() => {
    if (!activeOrderId) return;
    let known: string | null = null;
    const es = new EventSource(`/api/orders/${activeOrderId}/events`);
    es.addEventListener("status", (ev) => {
      const o = JSON.parse(ev.data) as OrderView;
      setOrder(o);
      // The first event is only the current state. Later ones are news.
      if (known && known !== o.status) setUpdates((u) => [...u, o]);
      known = o.status;
    });
    return () => es.close();
  }, [activeOrderId]);

  // Put news into the chat between replies, never into the middle of one.
  useEffect(() => {
    if (working || !updates.length) return;
    setMessages((ms) => {
      const news = updates
        .map((o) => ({ id: `status-${o.order_id}-${o.status}`, role: "assistant" as const, parts: [{ type: "text" as const, text: STATUS_TEXT[o.status]?.(o.restaurant.name) ?? o.status }] }))
        .filter((n) => !ms.some((m) => m.id === n.id));
      return news.length ? [...ms, ...news] : ms;
    });
    setUpdates([]);
  }, [updates, working, setMessages]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [messages, status]);

  // Read each finished reply once, only while "read aloud" is on.
  const last = messages.at(-1);
  const spokenId = useRef<string | null>(null);
  useEffect(() => {
    if (working || last?.role !== "assistant" || spokenId.current === last.id) return;
    spokenId.current = last.id;
    if (aloud) speak(last.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(". "));
  }, [aloud, last, working]);
  useEffect(() => () => void stopSpeaking(), []);

  const needsYes = !working && awaitingYes(messages);
  const dictation = useDictation((text) => {
    setVoiceError(null);
    // Speech never confirms an order by itself: a misheard "yes" must not buy food.
    if (needsYes || working) {
      setInput(text);
      inputRef.current?.focus();
    } else send(text);
  }, setVoiceError);

  function send(text: string) {
    if (!text.trim() || working) return;
    stopSpeaking();
    setVoiceError(null);
    void sendMessage({ text: text.trim() });
    setInput("");
  }

  async function cartAction(path: string, body?: unknown) {
    setCartBusy(true);
    try {
      await api(path, { method: "POST", body });
      await refresh();
    } catch (e) {
      setCartError((e as Error).message);
    }
    setCartBusy(false);
  }

  const chips = [
    profile.diet === "nonveg" ? "non-veg" : profile.diet,
    ...profile.allergens.map((a) => `no ${a.replace("_", " ")}`),
    profile.city,
    `₹${profile.budget}`,
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
        <p className="font-display text-xl font-bold text-leaf">Twiggy Genie</p>
        <ul className="flex flex-wrap gap-1.5 text-sm" aria-label="Rules Genie follows for you">
          {chips.map((c) => (
            <li key={c} className="rounded-full bg-leaf-soft px-2.5 py-1">
              {c}
            </li>
          ))}
        </ul>
        <div className="ml-auto flex gap-4 text-sm text-muted">
          <button
            aria-pressed={aloud}
            onClick={() => {
              if (aloud) stopSpeaking();
              setAloud(!aloud);
            }}
            className={aloud ? "font-medium text-leaf" : "hover:text-ink"}
          >
            {aloud ? "Reading aloud" : "Read aloud"}
          </button>
          <button onClick={() => setEditing(true)} className="hover:text-ink">
            Profile
          </button>
          <button onClick={() => api("/api/auth/logout", { method: "POST" }).then(() => router.refresh())} className="hover:text-ink">
            Log out
          </button>
        </div>
      </header>

      <div className="grid flex-1 grid-cols-1 gap-6 pb-4 lg:min-h-0 lg:grid-cols-[1fr_22rem]">
        <main className="flex h-[75dvh] flex-col rounded-2xl border border-line bg-surface lg:h-auto lg:min-h-0">
          <div ref={logRef} className="flex-1 space-y-5 overflow-y-auto p-5" role="log" aria-label="Conversation with Genie">
            {messages.length === 0 && (
              <div className="py-8">
                <h1 className="font-display text-3xl font-bold text-balance">Hi {name.split(" ")[0]}, what are you craving?</h1>
                <p className="mt-2 text-muted">Name a dish, or just a mood, a price and a time limit.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {usual?.available && (
                    <button onClick={() => send(usual.times > 1 ? "My usual, please" : "Same as last time, please")} className="rounded-full bg-mango px-4 py-2 text-left font-medium text-[#2b1b00]">
                      {usual.times > 1 ? "My usual" : "Order again"}: {usual.items.map((i) => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ""}`).join(", ")}
                    </button>
                  )}
                  {suggestions.weather && (
                    <button onClick={() => send(suggestions.weather!.text)} className="rounded-full border border-line px-4 py-2 text-left hover:border-leaf">
                      <span className="text-muted">{suggestions.weather.reason}:</span> {suggestions.weather.text}
                    </button>
                  )}
                  {suggestions.ideas.map((s) => (
                    <button key={s} onClick={() => send(s)} className="rounded-full border border-line px-4 py-2 text-left hover:border-leaf">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-leaf px-4 py-2.5 text-leaf-ink">
                  {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
                </div>
              ) : (
                <div key={m.id} className="max-w-[92%] space-y-2">
                  {m.parts.map((p, i) => {
                    if (p.type === "text") return <RichText key={i} text={p.text} />;
                    return p.type === "dynamic-tool" ? <ToolTrace key={i} part={p as ToolPart} /> : null;
                  })}
                </div>
              ),
            )}
            {status === "submitted" && <p className="animate-pulse text-sm text-muted">Genie is thinking…</p>}
            {error && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-chili-soft px-4 py-3 text-sm text-chili">
                <span>{/^Genie /.test(error.message) ? error.message : "Genie couldn't finish that reply. Check your cart, then try again."}</span>
                <button onClick={() => regenerate()} className="font-medium underline underline-offset-4">
                  Try again
                </button>
              </div>
            )}
          </div>

          <div className="border-t border-line p-4">
            {needsYes && (
              <div className="mb-3 flex gap-2">
                <button onClick={() => send("Yes, place it")} className="rounded-full bg-mango px-4 py-2 font-medium text-[#2b1b00]">
                  Yes, place it
                </button>
                <button onClick={() => send("No, don't order yet")} className="rounded-full border border-line px-4 py-2 hover:border-leaf">
                  Not yet
                </button>
              </div>
            )}
            {voiceError && (
              <p role="alert" className="mb-3 rounded-lg bg-chili-soft px-3 py-2 text-sm text-chili">
                {voiceError}
              </p>
            )}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <button
                type="button"
                aria-label={dictation.state === "recording" ? "Stop recording" : "Speak to Genie"}
                aria-pressed={dictation.state === "recording"}
                disabled={dictation.state === "transcribing" || working}
                onClick={() => {
                  stopSpeaking();
                  dictation.toggle();
                }}
                className={`grid size-12 shrink-0 place-items-center rounded-full border disabled:opacity-50 ${dictation.state === "recording" ? "animate-pulse border-chili bg-chili-soft text-chili" : "border-line hover:border-leaf"}`}
              >
                {dictation.state === "recording" ? <span className="size-3.5 rounded-sm bg-current" /> : <MicIcon />}
              </button>
              <input
                ref={inputRef}
                aria-label="Message Genie"
                className="min-w-0 flex-1 rounded-full border border-line bg-bg px-5 py-3 placeholder:text-muted"
                placeholder={dictation.state === "recording" ? "Listening. Tap the square when you're done" : dictation.state === "transcribing" ? "Writing down what you said…" : "Spicy, under ₹300, in 30 minutes"}
                value={input}
                maxLength={1000}
                onChange={(e) => setInput(e.target.value)}
              />
              {working ? (
                <button type="button" onClick={() => stop()} className="rounded-full border border-line px-5 py-3 font-medium">
                  Stop
                </button>
              ) : (
                <button disabled={!input.trim()} className="rounded-full bg-leaf px-5 py-3 font-medium text-leaf-ink disabled:opacity-50">
                  Send
                </button>
              )}
            </form>
          </div>
        </main>

        <aside className="lg:overflow-y-auto">
          <CartPanel
            cart={cart}
            budget={profile.budget}
            order={order}
            error={cartError}
            busy={cartBusy || working}
            onQuantity={(dish_id, quantity) => cartAction("/api/cart", { dish_id, quantity, mode: "set" })}
            onCancel={(id) => cartAction(`/api/orders/${id}/cancel`)}
            onReview={() => send("Show me the order summary")}
          />
        </aside>
      </div>

      {editing && (
        <ProfileDialog
          profile={profile}
          onClose={() => setEditing(false)}
          onSaved={(p) => {
            setProfile(p);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
