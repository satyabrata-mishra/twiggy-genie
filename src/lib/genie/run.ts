import { generateText, type ModelMessage } from "ai";
import { avoiding, usualFor, viewCart, withStatedBudget, withStatedRules, type Actor } from "@/lib/commerce";
import { genieModel, genieProviderOptions, genieStopWhen, prepareGenieStep, trimHistory, GENIE_MODEL } from "./agent";
import { userTexts, type GateEvent } from "./gate";
import { settleReply } from "./claims";
import { compactForModel } from "./compact";
import type { DishOption } from "./dishes";
import { replyLanguage } from "./language";
import { genieInstructions } from "./prompt";
import { withoutThinking } from "./thinking";
import { planSwap } from "./swap";
import { connectGenieTools, type ToolCallLog } from "./tools";

/**
 * Headless Genie: the same model, prompt, MCP tools and order gate as /api/chat,
 * without the UI stream. Used by the eval runner and scripted tests.
 */
export type Conversation = { actor: Actor; history: ModelMessage[]; events: GateEvent[]; found: DishOption[]; /** Allergens the model passed to a tool. */ avoided: string[]; /** Where the messages after the last order start. */ sinceOrder: number };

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
  return { actor, history: [], events: [], found: [], avoided: [], sinceOrder: 0 };
}

export async function runTurn(conv: Conversation, userText: string, modelId = GENIE_MODEL, fetchImpl?: typeof fetch): Promise<TurnResult> {
  conv.history.push({ role: "user", content: userText });
  conv.events.push({ kind: "user", text: userText });
  const actor = withStatedBudget(avoiding(withStatedRules(conv.actor, userTexts(conv.events)), conv.avoided), userTexts(conv.events.slice(conv.sinceOrder)));
  const cart = await viewCart(actor);
  const swap = await planSwap(actor, cart, userText);
  const genie = await connectGenieTools(actor, conv.events, conv.found, swap);
  const before = conv.history.flatMap((m) => (m.role === "assistant" ? [typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n")] : [])).join("\n");
  const t0 = Date.now();
  const language = replyLanguage(userTexts(conv.events));
  try {
    const res = await generateText({
      model: genieModel(modelId, fetchImpl),
      instructions: genieInstructions(actor, cart, { usual: await usualFor(actor), swap, language }),
      messages: trimHistory(conv.history),
      tools: genie.tools,
      stopWhen: genieStopWhen,
      prepareStep: prepareGenieStep(conv.events, cart.items.length, conv.found.length > 0, { swap, onlyDish: cart.items.length === 1 ? cart.items[0].dish_id : null }),
      providerOptions: genieProviderOptions,
    });
    conv.history.push(...res.response.messages);
    const text = withoutThinking(res.text);
    const settled = await settleReply(text, { actor, genie, cartItems: cart.items.length, language, before });
    const note = settled?.note;
    if (note) conv.history.push({ role: "assistant", content: note });
    for (const { toolCallId, toolName = "add_to_cart", input, output } of settled?.calls ?? []) {
      conv.history.push(
        { role: "assistant", content: [{ type: "tool-call", toolCallId, toolName, input }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId, toolName, output: { type: "json", value: compactForModel(toolName, output) as never } }] },
      );
    }
    conv.avoided = [...new Set([...conv.avoided, ...genie.calls.flatMap((c) => (c.input as { avoid_allergens?: string[] | null }).avoid_allergens ?? [])])];
    if (genie.calls.some((c) => c.ok && c.name === "place_order")) conv.sinceOrder = conv.events.length;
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
