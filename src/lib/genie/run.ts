import { generateText, type ModelMessage } from "ai";
import { usualFor, viewCart, type Actor } from "@/lib/commerce";
import { genieModel, genieProviderOptions, genieStopWhen, prepareGenieStep, GENIE_MODEL } from "./agent";
import { userTexts, type GateEvent } from "./gate";
import { settleClaim } from "./claims";
import { compactForModel } from "./compact";
import type { DishOption } from "./dishes";
import { replyLanguage } from "./language";
import { genieInstructions } from "./prompt";
import { withoutThinking } from "./thinking";
import { connectGenieTools, type ToolCallLog } from "./tools";

/**
 * Headless Genie: the same model, prompt, MCP tools and order gate as /api/chat,
 * without the UI stream. Used by the eval runner and scripted tests.
 */
export type Conversation = { actor: Actor; history: ModelMessage[]; events: GateEvent[]; found: DishOption[] };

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
  return { actor, history: [], events: [], found: [] };
}

export async function runTurn(conv: Conversation, userText: string, modelId = GENIE_MODEL, fetchImpl?: typeof fetch): Promise<TurnResult> {
  conv.history.push({ role: "user", content: userText });
  conv.events.push({ kind: "user", text: userText });
  const genie = await connectGenieTools(conv.actor, conv.events, conv.found);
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
      prepareStep: prepareGenieStep(conv.events, cart.items.length, conv.found.length > 0),
      providerOptions: genieProviderOptions,
    });
    conv.history.push(...res.response.messages);
    const text = withoutThinking(res.text);
    const settled = await settleClaim(text, { actor: conv.actor, genie, cartItems: cart.items.length, language });
    const note = settled && "note" in settled ? settled.note : null;
    if (note) conv.history.push({ role: "assistant", content: note });
    if (settled && "call" in settled) {
      const { toolCallId, input, output } = settled.call;
      const toolName = "add_to_cart";
      conv.history.push(
        { role: "assistant", content: [{ type: "tool-call", toolCallId, toolName, input }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId, toolName, output: { type: "json", value: compactForModel(toolName, output) as never } }] },
      );
    }
    conv.found = [...genie.found.now, ...conv.found];
    return {
      text: note ? `${text}\n\n${note}` : text,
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
