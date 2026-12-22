import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { currentUser } from "@/lib/auth/session";
import { usualFor, viewCart } from "@/lib/commerce";
import { errorJson } from "@/lib/http";
import { fallbackFetch, genieModel, genieProviderOptions, genieStopWhen, placeOnYes, gateEventsFromUIMessages } from "@/lib/genie/agent";
import { genieInstructions } from "@/lib/genie/prompt";
import { connectGenieTools } from "@/lib/genie/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_HISTORY = 40;

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return errorJson("UNAUTHORIZED", "Sign in to chat with Genie.", 401);

  let messages: UIMessage[];
  try {
    ({ messages } = (await req.json()) as { messages: UIMessage[] });
    if (!Array.isArray(messages) || !messages.length) throw new Error();
  } catch {
    return errorJson("INVALID_INPUT", "Expected { messages: UIMessage[] }.", 400);
  }
  messages = messages.slice(-MAX_HISTORY);
  while (messages.length > 1 && messages[0].role !== "user") messages = messages.slice(1);

  const actor = { userId: me.user.id, profile: me.profile };
  const events = gateEventsFromUIMessages(messages);
  const genie = await connectGenieTools(actor, events);

  const cart = await viewCart(actor);
  const result = streamText({
    model: genieModel(undefined, fallbackFetch),
    instructions: genieInstructions(me.profile, cart, await usualFor(actor)),
    messages: await convertToModelMessages(messages, { tools: genie.tools, ignoreIncompleteToolCalls: true }),
    tools: genie.tools,
    stopWhen: genieStopWhen,
    prepareStep: placeOnYes(events, cart.items.length),
    providerOptions: genieProviderOptions,
    onFinish: () => void genie.close(),
    onError: ({ error }) => {
      console.error("[genie]", error);
      void genie.close();
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: () => "Genie hit a snag talking to the model. Please try again.",
    }),
  });
}
