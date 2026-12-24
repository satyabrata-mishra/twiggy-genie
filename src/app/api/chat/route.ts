import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { currentUser } from "@/lib/auth/session";
import { avoiding, usualFor, viewCart, withStatedBudget, withStatedRules } from "@/lib/commerce";
import { errorJson, handleError } from "@/lib/http";
import { limit } from "@/lib/rate-limit";
import { createFallbackFetch, genieModel, genieProviderOptions, genieStopWhen, prepareGenieStep, trimHistory } from "@/lib/genie/agent";
import { appendSettled, settleReply } from "@/lib/genie/claims";
import { dishesShown } from "@/lib/genie/dishes";
import { avoidedSoFar, gateEventsFromUIMessages, sinceLastOrder, userTexts } from "@/lib/genie/gate";
import { replyLanguage } from "@/lib/genie/language";
import { genieInstructions } from "@/lib/genie/prompt";
import { withoutThinking } from "@/lib/genie/thinking";
import { planSwap } from "@/lib/genie/swap";
import { connectGenieTools } from "@/lib/genie/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_HISTORY = 40;

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return errorJson("UNAUTHORIZED", "Sign in to chat with Genie.", 401);

  try {
    await limit("chatUser", me.user.id);
  } catch (e) {
    return handleError(e);
  }

  let messages: UIMessage[];
  try {
    ({ messages } = (await req.json()) as { messages: UIMessage[] });
    if (!Array.isArray(messages) || !messages.length) throw new Error();
  } catch {
    return errorJson("INVALID_INPUT", "Expected { messages: UIMessage[] }.", 400);
  }
  // From the whole chat: an allergy mentioned long ago still counts.
  const said = userTexts(gateEventsFromUIMessages(messages));
  const avoided = avoidedSoFar(messages);
  const sinceOrder = userTexts(gateEventsFromUIMessages(sinceLastOrder(messages)));
  messages = messages.slice(-MAX_HISTORY);
  while (messages.length > 1 && messages[0].role !== "user") messages = messages.slice(1);

  // A leaked tag in the history would teach the next model to write one too.
  messages = messages.map((m) => (m.role === "assistant" ? { ...m, parts: m.parts.map((p) => (p.type === "text" ? { ...p, text: withoutThinking(p.text) } : p)) } : m));

  const actor = withStatedBudget(avoiding(withStatedRules({ userId: me.user.id, profile: me.profile }, said), avoided), sinceOrder);
  const events = gateEventsFromUIMessages(messages);
  const cart = await viewCart(actor);
  const swap = await planSwap(actor, cart, said.at(-1) ?? "");
  const genie = await connectGenieTools(actor, events, dishesShown(messages), swap);

  const before = messages.flatMap((m) => (m.role === "assistant" ? m.parts : [])).map((p) => (p.type === "text" ? p.text : "")).join("\n");
  const language = replyLanguage(userTexts(events));
  const result = streamText({
    model: genieModel(undefined, createFallbackFetch()),
    instructions: genieInstructions(actor, cart, { usual: await usualFor(actor), swap, language }),
    messages: trimHistory(await convertToModelMessages(messages, { tools: genie.tools, ignoreIncompleteToolCalls: true })),
    maxRetries: 1, // createFallbackFetch already waits out short rate limits
    tools: genie.tools,
    stopWhen: genieStopWhen,
    prepareStep: prepareGenieStep(events, cart.items.length, genie.found.earlier.length > 0, { swap, onlyDish: cart.items.length === 1 ? cart.items[0].dish_id : null }),
    providerOptions: genieProviderOptions,
    // When the user stops a reply, or answers its order card early, the old turn must not go on.
    abortSignal: req.signal,
    onAbort: () => void genie.close(),
    onError: ({ error }) => {
      console.error("[genie]", error);
      void genie.close();
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: (e) =>
        /rate limit|too large/i.test(String(e))
          ? "Genie has hit its model limit for the moment. Your cart is safe, so try again in a minute."
          : "Genie couldn't finish that reply. Check your cart, then try again.",
    }).pipeThrough(
      appendSettled(async (reply) => {
        try {
          return req.signal.aborted ? null : await settleReply(withoutThinking(reply), { actor, genie, cartItems: cart.items.length, language, before });
        } finally {
          void genie.close(); // only now: settling may still need the tools
        }
      }),
    ),
  });
}
