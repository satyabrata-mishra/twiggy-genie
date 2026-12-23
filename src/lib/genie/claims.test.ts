import { describe, expect, it } from "vitest";
import type { UIMessageChunk } from "ai";
import { appendNote, emptyCartNote } from "./claims";
import type { ToolCallLog } from "./tools";

const call = (name: string, ok = true): ToolCallLog => ({ name, input: {}, ok, ms: 1 });
const note = (reply: string, over: Partial<Parameters<typeof emptyCartNote>[1]> = {}) => emptyCartNote(reply, { cartItems: 0, calls: [call("search_restaurants")], language: "English", ...over });

describe("false cart claims", () => {
  it.each([
    "I’ve added the Gulab Jamun combo to your cart – it’s a classic dessert. Would you like to place the order?", // eval intent 27
    "I’ll add **Paneer Butter Masala** from Tadka Express 33 to your cart – it’s a classic.\n\nShall I place the order?", // eval intent 9
    "**Masala Dosa** fits your request. Shall I place the order?",
    "Maine Masala Dosa cart mein add kar diya hai.",
    "Masala Dosa badhiya rahega. Order kar doon?",
    "मसाला डोसा कार्ट में जोड़ दिया है। ऑर्डर कर दूँ?",
  ])("corrects: %s", (reply) => {
    expect(note(reply)).toMatch(/still empty/);
    expect(note(reply, { calls: [call("add_to_cart", false)] })).toMatch(/still empty/); // the server refused it
    expect(note(reply, { calls: [call("add_to_cart")] })).toBeNull();
    expect(note(reply, { cartItems: 1 })).toBeNull();
  });
  it.each([
    "Which one would you like to add to your cart?",
    "Shall I add one of these to your cart and place the order?",
    "Would you like me to add one of these to your cart?",
    "Sure! What would you like to order?",
    "Your order was cancelled.",
  ])("leaves alone: %s", (reply) => expect(note(reply)).toBeNull());
  it("answers in the user's language", () => {
    expect(note("Order kar doon?", { language: "Hinglish" })).toMatch(/khaali/);
  });
  it("adds the correction to a streamed reply, before the end", async () => {
    const chunks: UIMessageChunk[] = [
      { type: "start" },
      { type: "text-start", id: "1" },
      { type: "text-delta", id: "1", delta: "I've added it to " },
      { type: "text-delta", id: "1", delta: "your cart." },
      { type: "text-end", id: "1" },
      { type: "finish" },
    ];
    const run = async (n: (r: string) => string | null) => {
      const out: UIMessageChunk[] = [];
      const src = new ReadableStream<UIMessageChunk>({ start: (c) => (chunks.forEach((x) => c.enqueue(x)), c.close()) });
      const reader = src.pipeThrough(appendNote(n)).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) out.push(r.value);
      return out;
    };
    const out = await run((r) => note(r));
    expect(out.slice(-4).map((c) => c.type)).toEqual(["text-start", "text-delta", "text-end", "finish"]);
    expect(await run(() => null)).toEqual(chunks);
  });
});
