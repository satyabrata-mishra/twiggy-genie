import { generateText, type ModelMessage } from "ai";
import { usualFor, viewCart, type Actor } from "@/lib/commerce";
import { genieModel, genieProviderOptions, genieStopWhen, prepareGenieStep, GENIE_MODEL } from "./agent";
import { userTexts, type GateEvent } from "./gate";
import { emptyCartNote } from "./claims";
import { replyLanguage } from "./language";
import { genieInstructions } from "./prompt";
import { connectGenieTools, type ToolCallLog } from "./tools";

/**
 * Headless Genie: the same model, prompt, MCP tools and order gate as /api/chat,
 * without the UI stream. Used by the eval runner and scripted tests.
 */
export type Conversation = { actor: Actor; history: ModelMessage[]; events: GateEvent[] };

export type TurnResult = {
  text: string;
  toolCalls: ToolCallLog[];
  inputTokens: number;
  outputTokens: number;
  /** Part of inputTokens served from Groq's prompt cache (half price, not rate limited). */
  cachedTokens: number;
  ms: number;
  model: string;
};

export function newConversation(actor: Actor): Conversation {
  return { actor, history: [], events: [] };
}

export async function runTurn(conv: Conversation, userText: string, modelId = GENIE_MODEL, fetchImpl?: typeof fetch): Promise<TurnResult> {
  conv.history.push({ role: "user", content: userText });
  conv.events.push({ kind: "user", text: userText });
  const genie = await connectGenieTools(conv.actor, conv.events);
  const t0 = Date.now();
  const cart = await viewCart(conv.actor);
  const language = replyLanguage(userTexts(conv.events));
  try {
    const res = await generateText({
      model: genieModel(modelId, fetchImpl),
      instructions: genieInstructions(conv.actor.profile, cart, { usual: await usualFor(conv.actor), language }),
      messages: conv.history,
      tools: genie.tools,
      stopWhen: genieStopWhen,
      prepareStep: prepareGenieStep(conv.events, cart.items.length),
      providerOptions: genieProviderOptions,
    });
    conv.history.push(...res.response.messages);
    const note = emptyCartNote(res.text, { cartItems: cart.items.length, calls: genie.calls, language });
    if (note) conv.history.push({ role: "assistant", content: note });
    return {
      text: note ? `${res.text}\n\n${note}` : res.text,
      toolCalls: genie.calls,
      inputTokens: res.totalUsage.inputTokens ?? 0,
      outputTokens: res.totalUsage.outputTokens ?? 0,
      cachedTokens: res.totalUsage.inputTokenDetails?.cacheReadTokens ?? 0,
      ms: Date.now() - t0,
      model: modelId,
    };
  } finally {
    await genie.close();
  }
}
