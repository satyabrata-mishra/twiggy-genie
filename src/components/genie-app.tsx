"use client";

import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CartView } from "@/lib/commerce/cart";
import type { Usual } from "@/lib/commerce/usual";
import { api, chatError } from "./api";
import { AppHeader } from "./app-header";
import { AssistantsDialog } from "./assistants-dialog";
import { CartPanel } from "./cart-panel";
import { CartSheet } from "./cart-sheet";
import { outOfArea, brokenItems, buttonTurn, finishedTools, isStatusUpdate, pendingPreview, spokenSummary, summaryIn, toolRunning, upToDate, unfinished, withoutHalfSentence, yesTo, type Alternative, type Preview } from "./confirmation";
import { Composer } from "./composer";
import { DishButton } from "./dish-button";
import { factsInChat, Rating, type FactsById } from "./dish-facts";
import { dishesFound, dishesNamed } from "./dish-options";
import type { DishOption } from "@/lib/genie/dishes";
import { avoidedSoFar, gateEventsFromUIMessages, sinceLastOrder, userTexts } from "@/lib/genie/gate";
import { NOT_YET } from "@/lib/genie/language";
import { Flash } from "./flash";
import { foodRules } from "./food-rules";
import { ConfirmActions, OrderSummary } from "./order-summary";
import { ChevronRight } from "./icons";
import { OrderHistoryDialog } from "./order-history";
import { isActive, STEP_LABEL, type OrderView } from "./order-view";
import { ProfileDialog } from "./profile-dialog";
import type { ProfileForm } from "./profile-fields";
import { RichText } from "./rich-text";
import { forgetChat, useSavedChat } from "./saved-chat";
import { ToolTrace, type ToolPart } from "./tool-trace";
import { btn, errorBox, warnBox } from "./ui";
import { ConfirmDialog, type Question } from "./confirm-dialog";
import { LOGGED_OUT, tidyReply, toYou } from "./user-copy";
import { Working } from "./working";
import { speak, stopSpeaking, useDictation } from "./voice";

type Suggestions = { ideas: string[]; weather: { reason: string; text: string } | null };

const STATUS_TEXT: Record<string, (r: string) => string> = {
  ACCEPTED: (r) => `**${r}** accepted your order.`,
  PREPARING: (r) => `**${r}** is preparing your food.`,
  OUT_FOR_DELIVERY: (r) => `Your order from **${r}** is on the way. It can't be cancelled any more.`,
  DELIVERED: (r) => `Your order from **${r}** has arrived. Enjoy!`,
  CANCELLED: (r) => `Your order from **${r}** is cancelled.`,
};

const saidIn = (messages: UIMessage[]) => userTexts(gateEventsFromUIMessages(messages)).slice(-200).map((t) => t.slice(0, 4000));

type AppProps = {
  userId: string;
  name: string;
  initialProfile: ProfileForm;
  ideas: string[];
  /** The conversation saved in the account. */
  chat: UIMessage[];
  /** False for the shared demo logins: their chat stays in this browser tab. */
  chatInAccount: boolean;
};

export function GenieApp({ userId, name, initialProfile, ideas, chat, chatInAccount }: AppProps) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialProfile);
  const [dialog, setDialog] = useState<"profile" | "assistants" | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [earlier, setEarlier] = useState<OrderView[]>([]);
  const [known, setKnown] = useState<FactsById>({});
  const [updates, setUpdates] = useState<OrderView[]>([]);
  const [usual, setUsual] = useState<Usual | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartSeenAt, setCartSeenAt] = useState(-1);
  const [sheet, setSheet] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  const [input, setInput] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestions>({ ideas, weather: null });
  const [notice, setNotice] = useState<string | null>(null);
  /** Set after saving the profile, with the cart warnings the new rules caused. */
  const [saved, setSaved] = useState<{ warnings: string[] } | null>(null);
  const [aloud, setAloud] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  const { messages, setMessages, sendMessage, status, error, clearError, regenerate, stop } = useChat({
    messages: chat,
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const working = status === "submitted" || status === "streaming";
  useSavedChat(userId, chatInAccount, messages, working, setMessages);

  // Weather can take a moment, so the time-based ideas render first and this fills in.
  useEffect(() => {
    api<Suggestions>("/api/suggestions").then(setSuggestions, () => {});
  }, [profile.city]);

  const refresh = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([api<CartView>("/api/cart"), api<{ orders: OrderView[]; usual: Usual | null; dishes: FactsById }>("/api/orders")]);
      setUsual(o.usual);
      setKnown((k) => ({ ...k, ...o.dishes }));
      setCart(c);
      setOrder(o.orders[0] ?? null);
      setEarlier(o.orders.slice(1));
      setCartError(null);
      return c;
    } catch (e) {
      setCartError((e as Error).message);
      return null;
    }
  }, []);

  const facts = useMemo(() => ({ ...known, ...factsInChat(messages) }), [known, messages]);

  // The cart panel follows the agent: re-read it after every finished tool call.
  const toolCount = messages.reduce((n, m) => n + finishedTools(m).length, 0);
  useEffect(() => {
    let current = true;
    void refresh().then(() => current && setCartSeenAt(toolCount));
    return () => {
      current = false;
    };
  }, [toolCount, refresh]);

  // Live tracking, pushed by the server (SSE), while an order is on its way.
  const activeOrderId = order && isActive(order) ? order.order_id : null;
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
        .filter((n, i, all) => !ms.some((m) => m.id === n.id) && all.findIndex((x) => x.id === n.id) === i);
      return news.length ? [...ms, ...news] : ms;
    });
    setUpdates([]);
  }, [updates, working, setMessages]);

  // Follow new messages, unless the user has scrolled up to read something. A new chat starts at the greeting.
  useEffect(() => {
    if (atEnd.current) logRef.current?.scrollTo({ top: messages.length ? logRef.current.scrollHeight : 0 });
  }, [messages, status]);
  // The cart bar or a message above the input makes the log shorter: keep the newest lines in view.
  const started = !messages.every(isStatusUpdate);
  useEffect(() => {
    const el = logRef.current;
    if (!el || !started) return;
    const seen = new ResizeObserver(() => atEnd.current && el.scrollTo({ top: el.scrollHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, [started]);

  // Whatever failed while offline is re-read as soon as the connection is back.
  useEffect(() => {
    const again = () => void refresh();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [refresh]);

  // Read each finished reply once, only while "read aloud" is on.
  const last = messages.at(-1);
  const spokenId = useRef<string | null>(null);
  useEffect(() => {
    if (working || last?.role !== "assistant" || spokenId.current === last.id) return;
    spokenId.current = last.id;
    if (!aloud) return;
    const summary = summaryIn(last);
    speak([...(summary ? [spokenSummary(summary.preview)] : []), ...last.parts.flatMap((p) => (p.type === "text" ? [tidyReply(p.text)] : []))].join(". "));
  }, [aloud, last, working]);
  useEffect(() => () => void stopSpeaking(), []);

  // Words arriving are progress enough. Anything else needs a sign that Genie is still busy.
  const tail = last?.role === "assistant" ? last.parts.at(-1) : null;
  const writing = tail?.type === "text" && !!tail.text;
  // An order card can be answered before Genie finishes talking, once no more dishes are being
  // added: either the words have started, or nothing has happened for a moment.
  const [quietSince, setQuietSince] = useState(-1);
  useEffect(() => {
    const timer = setTimeout(() => setQuietSince(toolCount), 1500);
    return () => clearTimeout(timer);
  }, [toolCount]);
  const answerable = !working || (!toolRunning(last) && (writing || quietSince === toolCount));
  const pending = answerable ? pendingPreview(messages) : null;
  const needsYes = !!pending;
  // Don't judge the summary against a cart that is still being re-read.
  const cartSettled = !!cart && !cartBusy && cartSeenAt === toolCount;
  const cartChanged = !!pending && cartSettled && !upToDate(pending.preview, cart, profile);
  const dictation = useDictation((text) => {
    setNotice(null);
    // Speech never confirms an order by itself: a misheard "yes" must not buy food.
    if (needsYes || working) {
      setInput(text);
      inputRef.current?.focus();
    } else send(text);
  }, setNotice);

  function send(text: string) {
    if (!text.trim() || working) return;
    stopSpeaking();
    setNotice(null);
    setSaved(null);
    atEnd.current = true;
    void sendMessage({ text: text.trim() });
    setInput("");
  }

  /** Answers the order card. If Genie is still talking, that reply is stopped first and the answer sent once it has ended. */
  const [answerNext, setAnswerNext] = useState<string | null>(null);
  function answer(text: string) {
    if (!working) return send(text);
    setAnswerNext(text);
    void stop();
  }
  useEffect(() => {
    if (working || !answerNext) return;
    setAnswerNext(null);
    setMessages((ms) => ms.map((m, i) => (i === ms.length - 1 && m.role === "assistant" ? withoutHalfSentence(m) : m)));
    send(answerNext);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the end of the old reply sends it
  }, [working, answerNext, setMessages]);

  /** The reply the user stopped, so the chat can say so. */
  const [stoppedId, setStoppedId] = useState<string | null>(null);
  const stopped = !working && !error && !answerNext ? unfinished(messages, stoppedId) : null;

  // The login can end while the page is open. Trying again can't help then, only logging in.
  const loggedOut = [notice, cartError, error && chatError(error)].includes(LOGGED_OUT);
  useEffect(() => {
    if (loggedOut) {
      setSheet(false);
      setPastOpen(false);
    }
  }, [loggedOut]);

  function newChat() {
    stopSpeaking();
    setNotice(null);
    clearError();
    setMessages([]);
    inputRef.current?.focus();
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch (e) {
      return setNotice((e as Error).message);
    }
    forgetChat(userId);
    router.refresh();
  }

  async function cartAction<T>(path: string, body?: unknown): Promise<T | null> {
    setCartBusy(true);
    let result: T | null = null;
    try {
      result = await api<T>(path, { method: "POST", body });
      await refresh();
    } catch (e) {
      setCartError((e as Error).message);
    }
    setCartBusy(false);
    return result;
  }

  async function cancelOrder(id: string) {
    const cancelled = await cartAction<OrderView>(`/api/orders/${id}/cancel`);
    // The live stream closes as soon as the order is cancelled, so tell the chat from here.
    if (cancelled) setUpdates((u) => [...u, cancelled]);
  }

  /** What was said in this chat, so buttons follow the same allergies and limits as Genie. */
  const chatRules = () => ({ said: saidIn(messages), said_since_order: saidIn(sinceLastOrder(messages)), avoid_allergens: avoidedSoFar(messages) });

  /**
   * Buttons that already know exactly what to do skip the model: same cart and preview rules on
   * the server, but instant, free, and no chance of picking the wrong dish. The result joins the
   * conversation like any other turn, so the order gate and Genie both see it.
   */
  async function withoutModel(text: string, tool: "add_to_cart" | "view_cart", change: () => Promise<CartView>) {
    if (working || cartBusy) return;
    setSheet(false);
    stopSpeaking();
    setNotice(null);
    setCartBusy(true);
    try {
      const next = await change();
      const preview = await api<Preview>("/api/orders/preview", { method: "POST", body: chatRules() });
      atEnd.current = true;
      setMessages((ms) => [...ms, ...buttonTurn(text, tool, next, preview)]);
    } catch (e) {
      setNotice((e as Error).message);
    }
    await refresh();
    setCartBusy(false);
  }

  async function profileSaved(p: ProfileForm) {
    const before = cart?.warnings ?? [];
    setProfile(p);
    const next = await refresh();
    setSaved({ warnings: (next?.warnings ?? []).filter((w) => !before.includes(w)) });
  }
  // Only what still applies: a warning goes away once the cart is fixed.
  const conflicts = saved?.warnings.filter((w) => cart?.warnings.includes(w)) ?? [];
  // A restaurant in another city can't deliver any of it.
  const away = outOfArea(cart);
  const broken = away ? cart!.items : brokenItems(cart);
  const plainSaved = !!saved && !conflicts.length;
  useEffect(() => {
    if (!plainSaved) return;
    const timer = setTimeout(() => setSaved(null), 6000);
    return () => clearTimeout(timer);
  }, [plainSaved]);

  async function removeBroken() {
    for (const i of broken) await cartAction("/api/cart", { dish_id: i.dish_id, quantity: 0, mode: "set" });
    inputRef.current?.focus();
  }

  /** Every dish is checked against today's rules first. If one doesn't fit, the cart stays as it was. */
  const reorder = (o: OrderView) =>
    withoutModel(`Order again from ${o.restaurant.name}: ${o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}`, "add_to_cart", () => api<CartView>(`/api/orders/${o.order_id}/reorder`, { method: "POST", body: chatRules() }));
  const review = () => withoutModel("Show me the order summary", "view_cart", () => api<CartView>("/api/cart"));
  const swap = (from: Preview["items"][number], to: Alternative) =>
    withoutModel(`Swap it for ${to.name} from ${to.restaurant}`, "add_to_cart", async () => {
      // Add first: if the new dish can't be added, the old one is still in the cart.
      const next = await api<CartView>("/api/cart", { method: "POST", body: { dish_id: to.dish_id, quantity: from.quantity, mode: "set", replace_cart: true } });
      if (!next.items.some((i) => i.dish_id === from.dish_id)) return next;
      return api<CartView>("/api/cart", { method: "POST", body: { dish_id: from.dish_id, quantity: 0, mode: "set" } });
    });
  const otherRestaurant = (d: DishOption) => !!cart?.items.length && cart.restaurant?.restaurant_id !== d.restaurant_id;
  const pick = (d: DishOption) =>
    withoutModel(`I'll take the ${d.name} from ${d.restaurant}`, "add_to_cart", () =>
      api<CartView>("/api/cart", { method: "POST", body: { dish_id: d.dish_id, quantity: 1, mode: "add", replace_cart: otherRestaurant(d) } }),
    );
  const overBudget = (total: number) => (total > profile.budget ? `₹${total - profile.budget} over your ₹${profile.budget} budget` : null);
  const dishButton = (d: DishOption) => (
    <DishButton
      key={d.dish_id}
      dish={d}
      facts={facts[d.dish_id]}
      notes={[otherRestaurant(d) ? "Replaces your current cart" : null, overBudget(d.price + (otherRestaurant(d) ? 0 : (cart?.total ?? 0)))]}
      disabled={!cartSettled}
      onPick={() => pick(d)}
    />
  );
  const confirm = !pending || (working && cartChanged) ? null : {
    pending,
    cart,
    settled: cartSettled && !answerNext,
    changed: cartChanged,
    talking: working,
    onYes: () => answer(yesTo(pending).says),
    onNo: () => answer(NOT_YET),
    onReview: review,
  };
  // Every order but the one on its way.
  const past = order && !activeOrderId ? [order, ...earlier] : earlier;
  const replyId = messages.filter((m) => !isStatusUpdate(m)).at(-1)?.id;
  const cartPanel = (
    <CartPanel
      cart={cart}
      facts={facts}
      budget={profile.budget}
      address={profile.address}
      order={order}
      earlier={past}
      error={cartError}
      busy={cartBusy || working}
      cancelBusy={cartBusy}
      onQuantity={(dish_id, quantity) => cartAction("/api/cart", { dish_id, quantity, mode: "set" })}
      onCancel={cancelOrder}
      onReview={review}
      onReorder={reorder}
      awaitingYes={needsYes && !cartChanged}
    />
  );
  // Small screens: one line above the message box that opens the cart. An order on its way is named too.
  const orderLabel = order && activeOrderId && `Order: ${STEP_LABEL[order.status].toLowerCase()}`;
  const barText = cart?.items.length
    ? [`${cart.item_count} ${cart.item_count === 1 ? "item" : "items"}`, `₹${cart.total}`, orderLabel ? orderLabel : away ? "can't be delivered" : `${cart.eta_minutes} min`].join(" · ")
    : cartError
      ? "Your cart needs a look"
      : orderLabel;


  return (
    <div className="mx-auto flex h-dvh min-h-[18rem] max-w-(--shell) flex-col px-[min(1rem,5vw)]">
      <AppHeader
        name={name}
        rules={foodRules(profile)}
        aloud={aloud}
        onNewChat={messages.length && !working ? () => setQuestion({ title: "Start a new chat?", text: "This conversation will be cleared. Your cart and orders stay.", yes: "Start new chat", no: "Keep this chat", onYes: newChat }) : null}
        onProfile={() => setDialog("profile")}
        onAloud={() => {
          if (aloud) stopSpeaking();
          setAloud(!aloud);
        }}
        onAssistants={() => setDialog("assistants")}
        onLogout={() => setQuestion({ title: "Log out?", text: chatInAccount ? "Your chat, cart, orders and food profile stay in your account." : "This chat will be cleared from this device. Your cart, orders and food profile stay in your account.", yes: "Log out", no: "Stay logged in", onYes: logout })}
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-6 pb-4 short:pb-2 lg:grid-cols-[1fr_22rem] 2xl:grid-cols-[1fr_26rem]">
        <main className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-line bg-surface">
          {/* The greeting is the heading until the chat replaces it. */}
          {started && <h1 className="sr-only">Your chat with Genie</h1>}
          {/* Both scrolling areas are "relative", or their screen-reader-only text would stretch the page. */}
          <div ref={logRef} className={`relative flex-1 overflow-y-auto p-[min(1rem,5vw)] lg:p-5 ${started ? "space-y-4" : "flex flex-col gap-4"}`} role="log" aria-label="Conversation with Genie"
            onScroll={(e) => {
              const el = e.currentTarget;
              atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
          >
            {!started && (
              <div className="mt-auto pt-6 sm:my-auto sm:pt-0">
                <h1 className="font-display text-title text-balance">Hi {name.split(" ")[0]}, what are you craving?</h1>
                <p className="mt-2 text-muted">Name a dish, or just a mood, a price and a time limit.</p>
                {usual?.available && (
                  <button
                    onClick={() => send(usual.times > 1 ? "My usual, please" : "Same as last time, please")}
                    className="mt-6 flex w-full max-w-md items-center justify-between gap-3 rounded-2xl border border-line-strong p-4 text-left hover:border-leaf"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm text-leaf">{usual.times > 1 ? "My usual" : "Order again"}</span>
                      <span className="block font-medium">
                        {usual.items.map((i) => (
                          <span key={i.dish_id} className="block">
                            {i.name}
                            {i.quantity > 1 && ` × ${i.quantity}`}
                            <Rating of={facts[i.dish_id]} />
                          </span>
                        ))}
                      </span>
                      <span className="block text-sm text-muted">{[usual.restaurant.name, facts[usual.items[0].dish_id]?.cuisine].filter(Boolean).join(" · ")}</span>
                      {usual.total > profile.budget && (
                        <span className="block text-sm text-warn">
                          ₹{usual.total - profile.budget} over your ₹{profile.budget} budget
                        </span>
                      )}
                    </span>
                    <span className="font-medium tabular-nums">₹{usual.total}</span>
                  </button>
                )}
                <div className={`flex flex-wrap gap-2 ${usual?.available ? "mt-3" : "mt-6"}`}>
                  {suggestions.weather && (
                    <button onClick={() => send(suggestions.weather!.text)} className="min-h-11 rounded-3xl border border-line-strong px-4 py-2 text-left hover:border-leaf">
                      <span className="text-muted">{suggestions.weather.reason}:</span> {suggestions.weather.text}
                    </button>
                  )}
                  {/* Three prompts in all: the weather one takes a place. */}
                  {suggestions.ideas.filter((_, i) => !suggestions.weather || i !== 1).map((s) => (
                    <button key={s} onClick={() => send(s)} className="min-h-11 rounded-3xl border border-line-strong px-4 py-2 text-left hover:border-leaf">
                      {s}
                    </button>
                  ))}
                  <Link href="/group" className="inline-flex min-h-11 items-center rounded-3xl border border-line-strong px-4 py-2 hover:border-leaf">Order with friends</Link>
                </div>
              </div>
            )}
            {messages.map((m) => {
              if (isStatusUpdate(m)) return <StatusRow key={m.id} message={m} />;
              const summary = m.role === "assistant" ? summaryIn(m) : null;
              const ask = m.id === replyId ? confirm : null;
              // Dishes Genie offers without picking one can be tapped, in the latest reply only.
              const found = m.id === replyId && !working && !summary && m.role === "assistant" ? dishesFound(m) : [];
              const text = m.parts.flatMap((p) => (p.type === "text" ? [tidyReply(p.text)] : [])).join("\n");
              const inList = found.length > 0 && text.split("\n").some((l) => /^\s*(?:[-*•]|\d+\.)\s/.test(l) && dishesNamed(l, found).length > 0);
              return m.role === "user" ? (
                <div key={m.id} className="ml-auto w-fit max-w-[min(85%,40rem)] rounded-2xl rounded-br-sm bg-leaf px-4 py-2 text-leaf-ink">
                  {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
                </div>
              ) : (
                <div key={m.id} className={`space-y-2 ${summary ? "" : "max-w-[92%]"}`}>
                  <ToolTrace parts={(m.parts as ToolPart[]).filter((p) => p.type === "dynamic-tool")} />
                  {m.parts.map((p, i) =>
                    p.type === "text" ? (
                      <RichText
                        key={i}
                        text={p.text}
                        renderItem={(item) => {
                          const [d] = dishesNamed(item, found);
                          return d ? dishButton(d) : null;
                        }}
                      />
                    ) : null,
                  )}
                  {!inList && found.length > 0 && <div className="max-w-md space-y-2">{dishesNamed(text, found).slice(0, 3).map(dishButton)}</div>}
                  {summary ? (
                    <OrderSummary summary={summary} facts={facts} confirm={ask} onSwap={(a) => swap(summary.preview.items[0], a)} />
                  ) : (
                    ask && (
                      <div className="max-w-md">
                        <ConfirmActions {...ask} />
                      </div>
                    )
                  )}
                </div>
              );
            })}
            {working && !writing && <Working canOrder={!!confirm} />}
            {stopped && (
              <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                <span>Stopped</span>
                {stopped.retry && (
                  <button onClick={() => regenerate()} className="-my-2 min-h-11 font-medium underline underline-offset-4 hover:text-ink">
                    Try again
                  </button>
                )}
              </div>
            )}
            {error && !loggedOut && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-chili-soft px-4 py-3 text-sm text-chili">
                <span>{chatError(error)}</span>
                <button onClick={() => regenerate()} className="-my-2 min-h-11 font-medium underline underline-offset-4">
                  Try again
                </button>
              </div>
            )}
          </div>

          <div className="border-t border-line p-[min(1rem,5vw)] short:p-2">
            {barText && (
              <button
                onClick={() => setSheet(true)}
                aria-haspopup="dialog"
                className="mb-3 flex min-h-11 w-full short:mb-2 items-center justify-between gap-x-3 rounded-lg bg-leaf-soft px-[min(1rem,5vw)] py-2 text-left text-sm lg:hidden tight:mb-2 tight:flex-wrap"
              >
                <span className="font-medium tabular-nums">
                  <Flash value={cart?.total}>{barText}</Flash>
                </span>
                <span className="shrink-0 font-medium text-leaf">{cart?.items.length ? "View cart" : "View"}</span>
              </button>
            )}
            <div role="status">
              {plainSaved && <p className="mb-3 rounded-lg bg-leaf-soft px-3 py-2 text-sm">Food profile saved</p>}
              {conflicts.length > 0 && (
                <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${warnBox}`}>
                  <p className="min-w-0 flex-1 basis-48">
                    Profile saved, but check your cart.{" "}
                    {broken.length && !away ? `${broken.map((i) => i.name).join(", ")} ${broken.length === 1 ? "no longer fits" : "no longer fit"} your food rules.` : conflicts.map(toYou).join(" ")}
                  </p>
                  {broken.length > 0 && (
                    <button disabled={cartBusy || working} onClick={removeBroken} className={btn.secondary}>
                      {away ? "Empty cart" : broken.length === 1 ? "Remove it" : "Remove them"}
                    </button>
                  )}
                </div>
              )}
            </div>
            {loggedOut && (
              <div role="alert" className={`mb-3 flex flex-wrap items-center justify-between gap-2 ${errorBox}`}>
                <p className="min-w-0 flex-1 basis-40">{LOGGED_OUT}</p>
                <button onClick={() => router.refresh()} className={btn.secondary}>
                  Log in
                </button>
              </div>
            )}
            {notice && notice !== LOGGED_OUT && (
              <p role="alert" className={`mb-3 ${errorBox}`}>
                {notice}
              </p>
            )}
            <Composer
              inputRef={inputRef}
              value={input}
              placeholder={started ? "Any changes?" : "I'm craving…"}
              working={working}
              dictation={{
                state: dictation.state,
                toggle: () => {
                  stopSpeaking();
                  dictation.toggle();
                },
              }}
              onChange={setInput}
              onSend={() => send(input)}
              onStop={() => {
                if (last?.role === "assistant") setStoppedId(last.id);
                void stop();
              }}
            />
          </div>
        </main>

        {past.length > 0 && (
          <button
            onClick={() => setPastOpen(true)}
            aria-haspopup="dialog"
            className="-my-3 flex min-h-11 items-center short:-mb-2 justify-between gap-3 rounded-lg px-[min(1rem,5vw)] text-left text-sm font-medium lg:hidden"
          >
            Earlier orders
            <ChevronRight className="text-muted" />
          </button>
        )}

        <aside className="side relative hidden lg:block lg:overflow-y-auto">{cartPanel}</aside>
      </div>

      {pastOpen && <OrderHistoryDialog orders={past} busy={cartBusy || working} replacesCart={!!cart?.items.length} onReorder={reorder} onClose={() => setPastOpen(false)} />}
      {sheet && <CartSheet onClose={() => setSheet(false)}>{cartPanel}</CartSheet>}

      {question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />}
      {dialog === "assistants" && <AssistantsDialog onClose={() => setDialog(null)} />}
      {dialog === "profile" && (
        <ProfileDialog
          profile={profile}
          onClose={() => setDialog(null)}
          onSaved={profileSaved}
        />
      )}
    </div>
  );
}

/** Delivery news from the server. Set apart from what Genie says. */
function StatusRow({ message }: { message: UIMessage }) {
  return (
    <div className="mx-auto w-fit max-w-full rounded-lg bg-leaf-soft px-3 py-2 text-center text-sm">
      {message.parts.map((p, i) => (p.type === "text" ? <RichText key={i} text={p.text} /> : null))}
    </div>
  );
}
