import { generateText, type ModelMessage } from "ai";
import { viewCart, type Actor } from "@/lib/commerce";
import { genieModel, genieProviderOptions, genieStopWhen, GENIE_MODEL } from "./agent";
import type { GateEvent } from "./gate";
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
  ms: number;
  model: string;
};

export function newConversation(actor: Actor): Conversation {
  return { actor, history: [], events: [] };
}

export async function runTurn(conv: Conversation, userText: string, modelId = GENIE_MODEL): Promise<TurnResult> {
  conv.history.push({ role: "user", content: userText });
  conv.events.push({ kind: "user", text: userText });
  const genie = await connectGenieTools(conv.actor, conv.events);
  const t0 = Date.now();
  try {
    const res = await generateText({
      model: genieModel(modelId),
      instructions: genieInstructions(conv.actor.profile, await viewCart(conv.actor)),
      messages: conv.history,
      tools: genie.tools,
      stopWhen: genieStopWhen,
      providerOptions: genieProviderOptions,
    });
    conv.history.push(...res.response.messages);
    return {
      text: res.text,
      toolCalls: genie.calls,
      inputTokens: res.totalUsage.inputTokens ?? 0,
      outputTokens: res.totalUsage.outputTokens ?? 0,
      ms: Date.now() - t0,
      model: modelId,
    };
  } finally {
    await genie.close();
  }
}
