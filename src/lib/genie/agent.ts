import { setTimeout as sleep } from "node:timers/promises";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV4, LanguageModelV4FinishReason, LanguageModelV4StreamPart, LanguageModelV4ToolCall, LanguageModelV4Usage } from "@ai-sdk/provider";
import { isStepCount, pruneMessages, type ModelMessage } from "ai";
import type { Swap } from "./swap";
import { decidePlaceOrder, userTexts, type GateEvent } from "./gate";
import { CART_CHANGED, NOT_ORDERED, NOT_YET, ORDER_CANCELLED, ORDER_PLACED, quantityOnly, replyLanguage, SECOND_YES, wantsAnything, type Language } from "./language";

export const GENIE_MODEL = process.env.GENIE_MODEL ?? "openai/gpt-oss-120b";
export const MAX_STEPS = 10;

const BAD_TOOL_CALL = /tool_use_failed|tool call validation failed/i;
const BAD_CALL_RETRIES = 2;

/**
 * Groq refuses a malformed tool call, and sampling again usually works. The refusal is a 400,
 * or an error event inside a 200 when the reply is streamed.
 */
export function retryBadToolCall(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    for (let retry = 0; retry < BAD_CALL_RETRIES; retry++) {
      const res = await base(input, init);
      const usable = res.status === 400 ? (BAD_TOOL_CALL.test(await res.clone().text()) ? null : res) : await checkStreamStart(res);
      if (usable) return usable;
      console.warn("[genie] malformed tool call, sampling again");
    }
    return base(input, init);
  };
}

/**
 * Holds a stream back until its first words or tool call, then passes everything on. Null if a
 * malformed tool call came first: nothing was shown or run yet, so the request can be repeated.
 */
async function checkStreamStart(res: Response): Promise<Response | null> {
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) return res;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const held: Uint8Array[] = [];
  let pending = "";
  let started = false;
  while (!started) {
    const { done, value } = await reader.read();
    if (done) break;
    held.push(value);
    const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
    pending = lines.pop()!; // may be cut off mid-event
    for (const line of lines) {
      const event = parseEvent(line);
      if (event?.error && BAD_TOOL_CALL.test(JSON.stringify(event.error))) {
        await reader.cancel();
        return null;
      }
      const delta = event?.choices?.[0]?.delta;
      started = !!(event?.error || delta?.content || delta?.tool_calls?.length);
      if (started) break;
    }
  }
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of held) c.enqueue(chunk);
    },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, { status: res.status, headers: res.headers });
}

type StreamEvent = { error?: unknown; choices?: { delta?: { content?: string | null; tool_calls?: unknown[] } }[] };
function parseEvent(line: string): StreamEvent | null {
  if (!line.startsWith("data:")) return null;
  try {
    return JSON.parse(line.slice(5));
  } catch {
    return null; // "[DONE]"
  }
}

/** The smallest per-minute limit among our models is 7,000 tokens, and a bigger request is refused outright. */
const MAX_REQUEST_CHARS = 20_000; // about 6,000 tokens
const DROPPED = '{"note":"Older result removed to save space. Search again if you need it."}';

/** One turn can search several times. When the request gets too long, the oldest tool results go first, never the latest. */
export function fitRequest(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (typeof init?.body !== "string" || init.body.length <= MAX_REQUEST_CHARS) return base(input, init);
    const body = JSON.parse(init.body) as { messages?: { role: string; content?: unknown }[] };
    const results = (body.messages ?? []).filter((m) => m.role === "tool" && typeof m.content === "string");
    let size = init.body.length;
    for (const m of results.slice(0, -1)) {
      if (size <= MAX_REQUEST_CHARS) break;
      const was = JSON.stringify(m.content).length;
      if (was < 1000) continue; // carts and errors are short, and still matter
      m.content = DROPPED;
      size -= was - DROPPED.length;
    }
    return base(input, { ...init, body: JSON.stringify(body) });
  };
}

export function genieModel(modelId = GENIE_MODEL, fetchImpl?: typeof fetch) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set");
  return createGroq({ apiKey, fetch: retryBadToolCall(fitRequest(fetchImpl ?? fetch)) })(modelId);
}

/**
 * Free-tier limits are per model. When a model answers 429 (or 413: request too big for
 * its per-minute limit), send the same request to the next one instead of making the user
 * wait. If all of them are busy but one is free again within a few seconds, wait for that one:
 * a per-minute limit is usually over sooner than a person can retry. One of these per turn. Safety doesn't depend on the model: the kernel, the confirmation id and the order
 * gate are all code.
 */
export const GENIE_FALLBACK_MODELS = (process.env.GENIE_FALLBACK_MODELS ?? "openai/gpt-oss-20b,qwen/qwen3.8-27b").split(",").map((m) => m.trim()).filter(Boolean);
export function createFallbackFetch(waitBudgetMs = MAX_LIMIT_WAIT_MS): typeof fetch {
  let left = waitBudgetMs; // for the whole turn: a turn makes several calls, and the server stops it after 60 s
  return async (input, init) => {
    let res = await fetch(input, init);
    if (typeof init?.body !== "string") return res;
    const body = JSON.parse(init.body);
    const ask = (model: string) => fetch(input, { ...init, body: JSON.stringify({ ...body, model }) });
    let soonest = freeAgain(res, body.model);
    for (const model of GENIE_FALLBACK_MODELS) {
      if (res.status !== 429 && res.status !== 413) return res;
      if (model === body.model) continue;
      console.warn(`[genie] rate limited, trying ${model}`);
      res = await ask(model);
      const next = freeAgain(res, model);
      if (next.ms < soonest.ms) soonest = next;
    }
    if (res.status !== 429 && res.status !== 413) return res;
    if (soonest.ms > left) return giveUp(res);
    left -= soonest.ms;
    console.warn(`[genie] every model is busy, waiting ${soonest.ms} ms for ${soonest.model}`);
    await sleep(soonest.ms, undefined, { signal: init.signal ?? undefined });
    const last = await ask(soonest.model);
    return last.status === 429 ? giveUp(last) : last;
  };
}

/** Without Groq's "retry after", the AI SDK retries once after 2 s. With it, the SDK would sleep up to a minute on top of our limit. */
function giveUp(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const h of ["retry-after", "retry-after-ms"]) headers.delete(h);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const MAX_LIMIT_WAIT_MS = 20_000;
/** When Groq says this model takes requests again. Infinity if it doesn't say: too big a request never fits. */
function freeAgain(res: Response, model: string) {
  const seconds = Number(res.headers.get("retry-after") ?? NaN);
  return { model, ms: res.status === 429 && seconds >= 0 ? seconds * 1000 + 250 : Infinity };
}

/**
 * Old search results are the biggest part of a long chat, and the reply that followed already
 * names what was offered. Without them a chat doesn't grow into the per-minute token limit.
 * The last few messages keep theirs, so "the second one" still has its id.
 */
export const trimHistory = (messages: ModelMessage[]) =>
  pruneMessages({ messages, reasoning: "all", toolCalls: [{ type: "before-last-6-messages", tools: ["search_restaurants", "get_menu"] }], emptyMessages: "remove" });

/** A stand-in "model" whose answer code has already decided. Nothing is sent to Groq. */
function codeStep(answer: LanguageModelV4ToolCall | { type: "text"; text: string }): LanguageModelV4 {
  const finishReason: LanguageModelV4FinishReason = { unified: answer.type === "text" ? "stop" : "tool-calls", raw: undefined };
  const usage: LanguageModelV4Usage = {
    inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 0, text: 0, reasoning: 0 },
  };
  const parts: LanguageModelV4StreamPart[] =
    answer.type === "text" ? [{ type: "text-start", id: "code" }, { type: "text-delta", id: "code", delta: answer.text }, { type: "text-end", id: "code" }] : [answer];
  return {
    specificationVersion: "v4",
    provider: "genie",
    modelId: "order-gate",
    supportedUrls: {},
    doGenerate: async () => ({ content: [answer], finishReason, usage, warnings: [] }),
    doStream: async () => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(c) {
          c.enqueue({ type: "stream-start", warnings: [] });
          for (const part of parts) c.enqueue(part);
          c.enqueue({ type: "finish", finishReason, usage });
          c.close();
        },
      }),
    }),
  };
}

const placeOrderStep = (confirmationId: string) =>
  codeStep({ type: "tool-call", toolCallId: `place_${confirmationId}`, toolName: "place_order", input: JSON.stringify({ confirmation_id: confirmationId }) });

/** Every dish the user can have, best first. The model picks two or three of them to offer. */
const browseStep = () => codeStep({ type: "tool-call", toolCallId: `browse_${crypto.randomUUID()}`, toolName: "search_restaurants", input: "{}" });

type StepResults = { toolResults: { toolName: string; input?: unknown; output: unknown }[] };

/** "Cancel it and get me a dosa": code can't answer the second half. */
const WANTS_MORE = /[?]|\b(?:and|then|instead|also|but|aur|phir)\b/i;

/** The reply after "make it two" or a finished swap. It says the same thing every time, so no model is needed. */
function changedReply(step: StepResults | undefined, swap: Swap | null, language: Language): string | null {
  const change = step?.toolResults.length === 1 && step.toolResults[0].toolName === "add_to_cart" ? step.toolResults[0] : null;
  const cart = change?.output as { restaurant?: { name: string } | null; items?: { dish_id: string; name: string; quantity: number; unit_price: number }[]; preview?: { confirmation_id?: string; total: number; budget: number; high_value: boolean; over_budget: boolean } } | undefined;
  const item = cart?.items?.find((i) => i.dish_id === (change!.input as { dish_id?: string }).dish_id);
  if (!item || !cart?.preview?.confirmation_id) return null; // refused, or it can't be ordered: the model explains
  const p = cart.preview;
  return CART_CHANGED[language]({ name: item.name, quantity: item.quantity, price: item.unit_price, instead: swap?.old.name ?? null, from: swap?.elsewhere ? (cart.restaurant?.name ?? null) : null, total: p.total, over: limitPassed(p) });
}

/** The reply once an order is placed, or null if the last step didn't place one. */
function placedReply(step: StepResults | undefined, language: Language): string | null {
  const placed = step?.toolResults.find((r) => r.toolName === "place_order")?.output as { order_id?: string; eta_minutes: number; restaurant: { name: string } } | undefined;
  return placed?.order_id ? ORDER_PLACED[language](placed.restaurant.name, placed.eta_minutes) : null;
}

const limitPassed = (p: { high_value?: boolean; over_budget?: boolean; budget?: number }) => (p.high_value ? "₹2,000" : p.over_budget ? `₹${p.budget}` : null);

/** The question for the second yes, or null if the cart changed on screen and no longer needs one. */
function secondYesReply(step: StepResults | undefined, language: Language): string | null {
  const p = step?.toolResults.find((r) => r.toolName === "preview_order")?.output as { confirmation_id?: string; total: number; high_value?: boolean; over_budget?: boolean; budget?: number } | undefined;
  const over = p?.confirmation_id ? limitPassed(p) : null;
  return over ? SECOND_YES[language](p!.total, over) : null;
}

/** The reply once an order is cancelled, or null. */
function cancelledReply(step: StepResults | undefined, language: Language): string | null {
  const cancelled = step?.toolResults.find((r) => r.toolName === "cancel_order")?.output as { status?: string; restaurant: { name: string } } | undefined;
  return cancelled?.status === "CANCELLED" ? ORDER_CANCELLED[language](cancelled.restaurant.name) : null;
}

/**
 * When the gate already says "this yes confirms this cart", code calls place_order as the
 * first step. Left to choose, the model often previewed again; forced to choose, it sometimes
 * called another tool and the turn failed. Code also writes the reply: when the models are rate
 * limited, waiting for one made a finished order look stuck. Only if the yes came with a
 * question, or the order failed, does the model answer.
 *
 * "Surprise me" starts with a search for the same reason: the model is told to offer real dishes,
 * but often only asked which cuisine. Not when dishes were already offered: then "anything" means those.
 *
 * The first yes to an order that needs two is answered by code as well, so the amount is always exact.
 *
 * "Make it two" with one dish in the cart needs no model at all, and a swap needs it only to pick
 * the dish. Each call saved is one that can't be rate limited.
 *
 * On the last allowed step no tools may be called, so a turn that went wrong still ends
 * with a reply. Without this, a run of failed tool calls left the user with nothing.
 */
export function prepareGenieStep(events: GateEvent[], cartItems: number, offered = false, { swap = null, onlyDish = null }: { swap?: Swap | null; onlyDish?: string | null } = {}) {
  const decision = decidePlaceOrder(events);
  const said = userTexts(events);
  const browse = !cartItems && !offered && wantsAnything(said.at(-1) ?? "");
  const asked = !!said.at(-1)?.includes("?");
  const quantity = onlyDish ? quantityOnly(said.at(-1) ?? "") : null;
  const second = !decision.allowed && decision.code === "AWAITING_SECOND_CONFIRMATION" && cartItems > 0;
  const more = said.slice(-2).some((t) => WANTS_MORE.test(t)); // "yes" may answer "cancel it and get me a dosa"
  return ({ stepNumber, steps = [] }: { stepNumber: number; steps?: StepResults[] }) => {
    const reply = asked ? null : (placedReply(steps.at(-1), replyLanguage(said)) ?? (more ? null : cancelledReply(steps.at(-1), replyLanguage(said))) ?? (quantity || (swap && !WANTS_MORE.test(said.at(-1)!.replace(/\binstead\b/i, ""))) ? changedReply(steps.at(-1), swap, replyLanguage(said)) : null));
    if (reply) return { model: codeStep({ type: "text", text: reply }) };
    if (second && stepNumber === 0) return { model: codeStep({ type: "tool-call", toolCallId: `second_${crypto.randomUUID()}`, toolName: "preview_order", input: "{}" }) };
    const again = second && stepNumber === 1 ? secondYesReply(steps.at(-1), replyLanguage(said)) : null;
    if (again) return { model: codeStep({ type: "text", text: again }) };
    if (stepNumber === MAX_STEPS - 1) return { toolChoice: "none" as const };
    if (cartItems > 0 && stepNumber === 0 && said.at(-1) === NOT_YET) return { model: codeStep({ type: "text", text: NOT_ORDERED[replyLanguage(said)] }) };
    if (quantity && stepNumber === 0) return { model: codeStep({ type: "tool-call", toolCallId: `quantity_${crypto.randomUUID()}`, toolName: "add_to_cart", input: JSON.stringify({ dish_id: onlyDish, mode: "set", quantity }) }) };
    if (browse && stepNumber === 0) return { model: browseStep() };
    return decision.allowed && cartItems > 0 && stepNumber === 0 ? { model: placeOrderStep(decision.confirmationId) } : undefined;
  };
}

export const genieProviderOptions = { groq: { reasoningEffort: "low" as const } };
export const genieStopWhen = isStepCount(MAX_STEPS);
