/** Genie's tool layer without an LLM: auto-preview and the order gate over the real MCP server. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateText, streamText, type UIMessage } from "ai";
import dishes from "../../../data/dishes.json";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { createFallbackFetch, fitRequest, GENIE_FALLBACK_MODELS, genieModel, genieProviderOptions, genieStopWhen, MAX_STEPS, prepareGenieStep, retryBadToolCall, trimHistory } from "./agent";
import { compactForModel } from "./compact";
import { gateEventsFromUIMessages, type GateEvent } from "./gate";
import { settleClaim } from "./claims";
import { cleanDishId, connectGenieTools, type GenieTools } from "./tools";

let prev: string | undefined;
beforeAll(() => {
  prev = process.env.ENFORCE_HOURS;
  process.env.ENFORCE_HOURS = "false";
});
afterAll(() => {
  if (prev === undefined) delete process.env.ENFORCE_HOURS;
  else process.env.ENFORCE_HOURS = prev;
});

async function setup(budget = 1000) {
  const { token } = await createEvalUser(profileInputSchema.parse({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget }));
  const a = (await resolveToken(token, "api"))!;
  const events: GateEvent[] = [];
  const genie = await connectGenieTools({ userId: a.user.id, profile: a.profile }, events);
  return { genie, events, actor: { userId: a.user.id, profile: a.profile } };
}
type Out = Record<string, unknown> & { error?: { code: string }; preview?: { confirmation_id: string }; status?: string };
const exec = (g: GenieTools, name: string, input: unknown) =>
  (g.tools[name].execute as unknown as (i: unknown, o: unknown) => Promise<Out>)(input, { toolCallId: "t", messages: [] });

describe("genie tools", () => {
  it("previews automatically on every cart change and still waits for the user", async () => {
    const { genie, events } = await setup();
    events.push({ kind: "user", text: "yes order a dosa" });
    const cart = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    const id = cart.preview!.confirmation_id;
    expect(id).toMatch(/^cnf_/);
    expect((await exec(genie, "place_order", { confirmation_id: id })).error?.code).toBe("AWAITING_USER_CONFIRMATION");
    events.push({ kind: "user", text: "Yes, place it" });
    // the model's id is irrelevant: the gate uses the one the user confirmed
    expect((await exec(genie, "place_order", { confirmation_id: "conf_123456" })).status).toBe("PLACED");
    await genie.close();
  });

  it("adds the dish Genie said it added, and still waits for a yes", async () => {
    const { genie, events, actor } = await setup();
    events.push({ kind: "user", text: "kuch teekha chahiye" });
    await exec(genie, "search_restaurants", { query: "dosa" });
    const d = genie.found.now[0];
    const turn = { actor, genie, cartItems: 0, language: "Hinglish" as const };
    expect(await settleClaim("Dish cart me add kar diya. Order kar doon?", turn)).toHaveProperty("note"); // no dish named
    const settled = await settleClaim(`${d.name} from ${d.restaurant}, ₹${d.price}. Cart me add kar diya. Order kar doon?`, turn);
    expect(settled).toMatchObject({ calls: [{ input: { dish_id: d.dish_id, quantity: 1 }, output: { item_count: 1 } }] });
    expect((await exec(genie, "place_order", {})).error?.code).toBe("AWAITING_USER_CONFIRMATION");
    expect(await settleClaim("Cart me add kar diya.", turn)).toBeNull(); // true by now
    await genie.close();
  });

  it("corrects the reply when the server refuses the dish it claimed", async () => {
    const { genie, actor } = await setup();
    const bad = dishes.find((x) => (x as { dish_id?: string; id?: string }).dish_id === "D0010" || (x as { id?: string }).id === "D0010") as { name: string };
    genie.found.now.push({ dish_id: "D0010", name: bad.name, price: 1, eta_minutes: 1, restaurant: "X", restaurant_id: "X" });
    expect(await settleClaim(`I've added ${bad.name} to your cart.`, { actor, genie, cartItems: 0, language: "English" })).toHaveProperty("note");
    await genie.close();
  });

  it("answers \"Not yet\" itself, in the chat's language", async () => {
    const after = (items: number) => prepareGenieStep([{ kind: "user", text: "kuch teekha chahiye" }, { kind: "user", text: "No, don't order yet" }], items)({ stepNumber: 0 }) as { model: { doGenerate: () => Promise<{ content: { text: string }[] }> } } | undefined;
    expect((await after(1)!.model.doGenerate()).content[0].text).toMatch(/^Theek hai, order nahi kiya/);
    expect(after(0)).toBeUndefined();
  });

  it("starts with a search when the user will take anything, and only then", () => {
    const first = (text: string, items = 0, offered = false, stepNumber = 0) =>
      !!(prepareGenieStep([{ kind: "user", text }], items, offered)({ stepNumber }) as { model?: unknown } | undefined)?.model;
    expect(first("surprise me with something nice")).toBe(true);
    expect(first("something spicy")).toBe(false);
    expect(first("anything", 1)).toBe(false); // there is a cart to talk about
    expect(first("anything", 0, true)).toBe(false); // dishes were already offered
    expect(first("surprise me", 0, false, 1)).toBe(false); // the model answers
  });

  it("tells the model the time left, not the first estimate", () => {
    const o = { order_id: "o", status: "OUT_FOR_DELIVERY", restaurant: { name: "R" }, total: 1, eta_minutes: 25, placed_at: new Date(0).toISOString(), estimated_delivery_at: new Date(145_000).toISOString(), seconds_remaining: 36 };
    expect(compactForModel("track_order", o)).toMatchObject({ arrives_in_minutes: 7 });
    expect(compactForModel("track_order", o)).not.toHaveProperty("eta_minutes");
    expect(compactForModel("track_order", { ...o, status: "DELIVERED" })).not.toHaveProperty("arrives_in_minutes");
    expect(compactForModel("place_order", o)).toMatchObject({ eta_minutes: 25 });
  });

  it("ignores acknowledgement flags set by the model", async () => {
    const { genie, events } = await setup(100);
    const cart = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    events.push({ kind: "user", text: "yes" });
    const out = await exec(genie, "place_order", { confirmation_id: cart.preview!.confirmation_id, acknowledge_over_budget: true });
    expect(out.error?.code).toBe("AWAITING_SECOND_CONFIRMATION");
    await genie.close();
  });

  it("returns readable errors, including the SDK's own input validation", async () => {
    const { genie } = await setup();
    expect((await exec(genie, "add_to_cart", { dish_id: "D0010" })).error?.code).toBe("ALLERGEN_CONFLICT");
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001", quantity: 999 })).error?.code).toBe("INVALID_INPUT");
    await genie.close();
  });

  it("searches for the dish the user named when the model gives no filters", async () => {
    const search = async (said: string, input: object) => {
      const { genie, events } = await setup();
      events.push({ kind: "user", text: said });
      const out = await exec(genie, "search_restaurants", input);
      await genie.close();
      return (out.restaurants as { top_dishes: { name: string }[] }[])[0].top_dishes[0].name;
    };
    expect(await search("I'd like a rava upma please", { query: null })).toMatch(/Rava Upma/);
    expect(await search("I'd like a rava upma please", { query: "idli" })).toMatch(/Idli/);
    const usual = await search("surprise me", {});
    expect(await search("something for dinner tonight, I am tired", { query: null })).toBe(usual); // no dish in it
    expect(await search("anything but rava upma, something else", { query: null })).toBe(usual);
  });

  it("refuses a dish from another city (a guessed id)", async () => {
    const { genie } = await setup();
    const pune = (dishes as { id: string; restaurant_id: string }[]).find((d) => d.restaurant_id === "R041")!; // Pune
    expect((await exec(genie, "add_to_cart", { dish_id: pune.id })).error?.code).toBe("OUT_OF_AREA");
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001" })).item_count).toBe(1);
    await genie.close();
  });

  it("doesn't order a cart left over from another city, even after a yes", async () => {
    const { genie, events, actor } = await setup();
    await exec(genie, "add_to_cart", { dish_id: "D0001" });
    events.push({ kind: "user", text: "Yes, place it" });
    const moved = await connectGenieTools({ ...actor, profile: { ...actor.profile, city: "Delhi" } }, events);
    expect((await exec(moved, "place_order", {})).error?.code).toBe("OUT_OF_AREA");
    expect((await exec(moved, "preview_order", {})).error?.code).toBe("OUT_OF_AREA");
    expect((await exec(genie, "place_order", {})).status).toBe("PLACED"); // the same yes, at home
    await moved.close();
    await genie.close();
  });

  it("never swaps a named restaurant without asking", async () => {
    const { genie } = await setup();
    const found = await exec(genie, "search_restaurants", { query: "Spice House 7" });
    expect(JSON.stringify(compactForModel("search_restaurants", found))).toContain("no restaurant called Spice House 7");
    expect(compactForModel("search_restaurants", found)).not.toHaveProperty("reply_language");
    expect(compactForModel("search_restaurants", found, "Hinglish")).toHaveProperty("reply_language", expect.stringMatching(/^Hinglish, every sentence/));
    await exec(genie, "search_restaurants", { query: "" }); // a second search doesn't lift it
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001" })).error?.code).toBe("RESTAURANT_UNAVAILABLE");
    await genie.close();
  });

  it("tells the model to say why an order needs a second yes", async () => {
    const note = async (budget: number, quantity: number) => {
      const { genie } = await setup(budget);
      const out = await exec(genie, "add_to_cart", { dish_id: "D0001", quantity });
      await genie.close();
      return (compactForModel("add_to_cart", out) as { preview: { note: string } }).preview.note;
    };
    expect(await note(1000, 1)).toMatch(/Do NOT write the price, total/);
    expect(await note(100, 1)).toMatch(/over their ₹100 budget/);
    expect(await note(5000, 10)).toMatch(/above ₹2,000/);
  });

  it("treats null optional arguments as not given", async () => {
    const { genie } = await setup();
    const found = await exec(genie, "search_restaurants", { query: "dosa", cuisine: null, max_price: null, spice_min: null, sort: null });
    expect(found.total_matches).toBeGreaterThan(0);
    expect((await exec(genie, "add_to_cart", { dish_id: "D0001", quantity: null, mode: null })).item_count).toBe(1);
    await genie.close();
  });

  it("rebuilds the gate from chat history and shows the model a compact preview", async () => {
    const { genie } = await setup();
    const output = await exec(genie, "add_to_cart", { dish_id: "D0001" });
    const messages = [
      { id: "1", role: "user", parts: [{ type: "text", text: "dosa" }] },
      { id: "2", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "add_to_cart", toolCallId: "t", state: "output-available", input: {}, output }] },
    ] as unknown as UIMessage[];
    expect(gateEventsFromUIMessages(messages).map((e) => e.kind)).toEqual(["user", "preview"]);
    expect(JSON.stringify(compactForModel("add_to_cart", output))).toContain(output.preview!.confirmation_id);
    await genie.close();
  });
});

describe("agent helpers", () => {
  const preview: GateEvent = { kind: "preview", confirmationId: "cnf_1", total: 300, highValue: false, overBudget: false, signature: "a" };
  const yes: GateEvent = { kind: "user", text: "yes" };

  it("places the order in code only for a confirmed, non-empty cart, on the first step", async () => {
    const placed = (events: GateEvent[], items: number, stepNumber = 0) => !!(prepareGenieStep(events, items)({ stepNumber }) as { model?: unknown } | undefined)?.model;
    const firstTool = async (events: GateEvent[]) => (await (prepareGenieStep(events, 1)({ stepNumber: 0 }) as unknown as { model: { doGenerate: () => Promise<{ content: { toolName?: string }[] }> } }).model.doGenerate()).content[0].toolName;
    expect(await firstTool([preview, yes])).toBe("place_order");
    expect(placed([preview, yes], 1, 1)).toBe(false);
    expect(placed([preview, yes], 0)).toBe(false); // "ok" after the order went through
    expect(placed([preview, { kind: "user", text: "make it two" }], 1)).toBe(false);
    expect(await firstTool([{ ...preview, highValue: true }, yes])).toBe("preview_order"); // asks again, doesn't order
  });

  it.each([
    ["generate", "Yes, place it", 0],
    ["stream", "Yes, place it", 0],
    ["generate", "Yes, is it spicy?", 1],
    ["stream", "Yes, is it spicy?", 1],
  ])("a yes places one order, and only a question needs the model (%s, %s)", async (mode, yes, expected) => {
    const { genie, events } = await setup();
    await exec(genie, "add_to_cart", { dish_id: "D0001" });
    events.push({ kind: "user", text: yes });
    // A stand-in for Groq: counts requests and answers with plain text.
    let requests = 0;
    const spy = vi.fn(async (_u: unknown, init?: RequestInit) => {
      requests++;
      expect(init!.body as string).toContain("PLACED"); // it sees the finished order
      const base = { id: "1", created: 1, model: "m" };
      if (mode === "generate") return Response.json({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "Order ho gaya!" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
      const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
      return new Response(chunk({ role: "assistant", content: "Order ho gaya!" }, null) + chunk({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
    vi.stubEnv("GROQ_API_KEY", "test");
    const options = { model: genieModel("m", spy as unknown as typeof fetch), prompt: yes, tools: genie.tools, stopWhen: genieStopWhen, prepareStep: prepareGenieStep(events, 1), providerOptions: genieProviderOptions };
    const text = mode === "generate" ? (await generateText(options)).text : await streamText(options).text;
    vi.unstubAllEnvs();
    expect(text).toMatch(expected ? /^Order ho gaya!$/ : /^Your order from .+ is placed\. It should arrive in about \d+ minutes\.$/);
    expect(requests).toBe(expected);
    expect(genie.calls.filter((c) => c.name === "place_order").map((c) => c.ok)).toEqual([true]);
    await genie.close();
  });

  it("leaves a failed order to the model, and confirms a placed one in the user's language", async () => {
    const after = (output: unknown, text = "Yes, place it") =>
      prepareGenieStep([{ kind: "user", text: "kuch teekha chahiye" }, { kind: "user", text }], 1)({ stepNumber: 1, steps: [{ toolResults: [{ toolName: "place_order", output }] }] }) as { model: { doGenerate: () => Promise<{ content: { text: string }[] }> } } | undefined;
    expect(after({ error: { code: "CART_CHANGED" } })).toBeUndefined();
    const reply = await after({ order_id: "ord_1", eta_minutes: 25, restaurant: { name: "One" } })!.model.doGenerate();
    expect(reply.content[0].text).toBe("Order ho gaya! One se aapka khana lagbhag 25 minute mein pahunch jayega.");
  });

  it("keeps the last step for a reply, so a turn never ends in silence", () => {
    expect(prepareGenieStep([], 0)({ stepNumber: MAX_STEPS - 1 })).toEqual({ toolChoice: "none" });
    expect(prepareGenieStep([], 0)({ stepNumber: MAX_STEPS - 2 })).toBeUndefined();
  });

  it("recovers a dish id wrapped in junk, and never picks between two", () => {
    expect(cleanDishId("$[user_id, 'D0932']")).toBe("D0932");
    expect(cleanDishId("R098rD2449q")).toBe("D2449");
    for (const junk of ["Qo5vMz8hYBtFZ9Wj", "D0001 or D0002", "D00011", ""]) expect(cleanDishId(junk)).toBe(junk);
  });

  describe("a malformed tool call inside a stream", () => {
    const chunk = (delta: object) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`;
    const bad = `data: ${JSON.stringify({ error: { message: "Tool call validation failed: attempted to call tool 'add_to_cart<|channel|>assistant'", type: "invalid_request_error" } })}\n\n`;
    const thinking = chunk({ reasoning: "Tool call validation failed is only a thought" });
    // Small pieces, so events arrive cut in half as they do on a network.
    const stream = (text: string) => {
      const pieces = text.match(/[^]{1,25}/g)!.map((p) => new TextEncoder().encode(p));
      return new Response(new ReadableStream({ pull: (c) => (pieces.length ? c.enqueue(pieces.shift()!) : c.close()) }), { headers: { "content-type": "text/event-stream" } });
    };
    const run = async (...replies: string[]) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const base = vi.fn(async () => stream(replies.shift()!));
      const text = await (await retryBadToolCall(base as unknown as typeof fetch)("https://x.test")).text();
      return { text, requests: base.mock.calls.length };
    };
    const good = thinking + chunk({ content: "Here you go ₹99" }) + "data: [DONE]\n\n";

    it("is sampled again, and the user only gets the good reply", async () => {
      expect(await run(thinking + bad, good)).toEqual({ text: good, requests: 2 });
    });
    it("gives up after three tries and passes the error on", async () => {
      expect(await run(bad, bad, bad, good)).toEqual({ text: bad, requests: 3 });
    });
    it("is not repeated once words or a tool call have gone out", async () => {
      const spoke = chunk({ content: "Adding it" }) + bad;
      expect(await run(spoke, good)).toEqual({ text: spoke, requests: 1 });
      const called = chunk({ tool_calls: [{ index: 0, id: "1", function: { name: "add_to_cart", arguments: "{}" } }] }) + bad;
      expect(await run(called, good)).toEqual({ text: called, requests: 1 });
    });
    it("leaves good replies and other errors alone", async () => {
      expect(await run(good)).toEqual({ text: good, requests: 1 });
      const other = `data: ${JSON.stringify({ error: { message: "Rate limit reached" } })}\n\n`;
      expect(await run(other, good)).toEqual({ text: other, requests: 1 });
    });
  });

  it("samples again after a malformed tool call", async () => {
    const replies = [new Response('{"error":{"code":"tool_use_failed"}}', { status: 400 }), new Response("{}", { status: 200 })];
    const res = await retryBadToolCall(async () => replies.shift()!)("https://x.test");
    expect(res.status).toBe(200);
  });

  it("places a large order after two yeses, though the server refuses every first call", async () => {
    const { genie, events } = await setup(5000);
    await exec(genie, "add_to_cart", { dish_id: "D0001", quantity: 7 });
    events.push({ kind: "user", text: "yes" });
    expect((await exec(genie, "place_order", {})).error?.code).toBe("AWAITING_SECOND_CONFIRMATION");
    events.push({ kind: "user", text: "yes" });
    expect((await exec(genie, "place_order", {})).status).toBe("PLACED");
    await genie.close();
  });

  it("waits for the model that is free first when all are briefly busy", async () => {
    const seen: string[] = [];
    const waits: Record<string, string> = { main: "30", [GENIE_FALLBACK_MODELS[0]]: "0", [GENIE_FALLBACK_MODELS[1]]: "20" };
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      const { model } = JSON.parse(init!.body as string);
      seen.push(model);
      return seen.length > 3 ? new Response("{}") : new Response("{}", { status: 429, headers: { "retry-after": waits[model] } });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await createFallbackFetch()("https://x.test", { method: "POST", body: JSON.stringify({ model: "main" }) });
    expect(res.status).toBe(200);
    expect(seen).toEqual(["main", ...GENIE_FALLBACK_MODELS, GENIE_FALLBACK_MODELS[0]]);
    spy.mockRestore();
  });

  it("drops old search results from the history but keeps the latest and every cart change", () => {
    const turn = (n: number, tool: string) => [
      { role: "user" as const, content: `ask ${n}` },
      { role: "assistant" as const, content: [{ type: "tool-call" as const, toolCallId: `c${n}`, toolName: tool, input: {} }] },
      { role: "tool" as const, content: [{ type: "tool-result" as const, toolCallId: `c${n}`, toolName: tool, output: { type: "json" as const, value: n } }] },
      { role: "assistant" as const, content: `answer ${n}` },
    ];
    const kept = trimHistory([...turn(1, "search_restaurants"), ...turn(2, "add_to_cart"), ...turn(3, "search_restaurants"), { role: "user", content: "yes" }]);
    const text = JSON.stringify(kept);
    expect(text).not.toContain('"c1"');
    for (const s of ["answer 1", '"c2"', '"c3"']) expect(text).toContain(s);
    const ids = (type: string) => kept.flatMap((m) => (Array.isArray(m.content) ? (m.content as { type: string; toolCallId: string }[]) : [])).flatMap((p) => (p.type === type ? [p.toolCallId] : []));
    expect(ids("tool-call")).toEqual(ids("tool-result"));
  });

  it("drops the oldest long results when a request is too big, and never the latest", async () => {
    const send = async (sizes: number[]) => {
      let sent = "";
      await fitRequest(async (_u, init) => ((sent = init!.body as string), new Response("{}")))("https://x.test", {
        method: "POST",
        body: JSON.stringify({ messages: [{ role: "system", content: "s" }, ...sizes.map((n) => ({ role: "tool", content: "r".repeat(n) }))] }),
      });
      return (JSON.parse(sent).messages as { content: string }[]).slice(1).map((m) => m.content.startsWith("r"));
    };
    expect(await send([5000, 5000])).toEqual([true, true]);
    expect(await send([9000, 200, 9000, 9000])).toEqual([false, true, true, true]);
    expect(await send([30_000])).toEqual([true]);
  });

  it("tries each fallback model in turn when rate limited", async () => {
    const seen: string[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      seen.push(JSON.parse(init!.body as string).model);
      return new Response("{}", { status: 429 });
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await createFallbackFetch()("https://x.test", { method: "POST", body: JSON.stringify({ model: "main" }) });
    expect(seen).toEqual(["main", ...GENIE_FALLBACK_MODELS]);
    spy.mockRestore();
  });
});
