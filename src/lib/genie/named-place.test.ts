/** The two wrong answers of the 25 Dec eval run: X1 (a restaurant that "isn't listed") and X2 (a wrong option in a list). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { settleReply } from "./claims";
import type { GateEvent } from "./gate";
import { connectGenieTools, searchQuery, type GenieTools } from "./tools";

let prev: string | undefined;
beforeAll(() => {
  prev = process.env.ENFORCE_HOURS;
  process.env.ENFORCE_HOURS = "false";
});
afterAll(() => {
  if (prev === undefined) delete process.env.ENFORCE_HOURS;
  else process.env.ENFORCE_HOURS = prev;
});

async function chat(text: string, profile: object) {
  const { token } = await createEvalUser(profileInputSchema.parse(profile));
  const a = (await resolveToken(token, "api"))!;
  const events: GateEvent[] = [{ kind: "user", text }];
  const actor = { userId: a.user.id, profile: a.profile };
  return { actor, genie: await connectGenieTools(actor, events) };
}
type Out = { restaurants: { name: string }[] };
const search = (g: GenieTools, input: object) => (g.tools.search_restaurants.execute as unknown as (i: unknown, o: unknown) => Promise<Out>)(input, { toolCallId: "t", messages: [] });
const PUNE = { diet: "nonveg", allergens: ["peanut"], city: "Pune", budget: 600 };
const BLR = { diet: "nonveg", allergens: [], city: "Bengaluru" };

describe("a restaurant the user names", () => {
  it("is searched for even when the model leaves the name out", async () => {
    const { genie } = await chat("order from Dosa House 41, whatever they recommend", PUNE);
    const out = await search(genie, { query: null, sort: "relevance" });
    expect(out.restaurants.map((r) => r.name)).toEqual(["Dosa House 41"]);
    await genie.close();
  });
  it.each([
    ["order from Dosa House 41, whatever they recommend", {}, "Dosa House 41"],
    ["Dosa House 41 se kuch bhi mangwa do", { query: null }, "Dosa House 41"],
    ["dosa house 41 please, something cheap", { max_price: 250 }, "Dosa House 41"],
    ["jeera rice from Dosa House 41", { query: "jeera rice" }, "Dosa House 41 jeera rice"],
    ["jeera rice from Dosa House 41", {}, "Dosa House 41 Jeera Rice"],
    ["something from Dosa House 41", { query: "Dosa House 41" }, "Dosa House 41"],
    ["anything but Dosa House 41", { query: "biryani" }, "biryani"],
    ["I ordered from Dosa House 41 yesterday, something new today", { query: "biryani" }, "biryani"],
    ["Dosa House 41 se nahi, kahin aur se", { query: "biryani" }, "biryani"],
    ["get me a jeera rice", {}, "Jeera Rice"],
    ["something spicy", { query: "spicy" }, "spicy"],
  ])("%s", async (said, args, query) => expect(await searchQuery(args, said, "Pune")).toBe(query));
  it("doesn't send the user to a restaurant in another city", async () => {
    expect(await searchQuery({ query: "dosa" }, "dosa from Dosa House 41", "Delhi")).toBe("dosa");
  });
});

describe("a list of options", () => {
  const reply = async (text: string, language: "English" | "Hinglish" | "Hindi" = "English") => {
    const { actor, genie } = await chat("which dessert places are open right now?", BLR);
    await search(genie, { query: "dessert", sort: "rating" });
    const settled = await settleReply(text, { actor, genie, cartItems: 0, language });
    await genie.close();
    return settled?.note ?? null;
  };
  it("is corrected when the restaurant doesn't have that dish at that price", async () => {
    const note = await reply("Which one?\n- **Fruit Custody** – Spice Kitchen 79 – ₹100\n- **Rasmalai (Large)** – Biryani Express 31 – ₹124");
    expect(note).toMatch(/^Correction: I got the ₹100 option at Spice Kitchen 79 wrong\. It has \*\*Chocolate Brownie\*\* \(₹186\)/);
    expect(note).not.toMatch(/Biryani Express/);
  });
  it("is corrected when only the dish is wrong, and in the user's language", async () => {
    expect(await reply("- **Masala Dosa** – Biryani Express 31 – ₹124")).toMatch(/Biryani Express 31 wrong/);
    expect(await reply("- **Rasmalai** – Biryani Express 31 – ₹9", "Hinglish")).toMatch(/galat/);
    expect(await reply("- **रसमलाई** – Biryani Express 31 – ₹9", "Hindi")).toMatch(/गलत/);
  });
  it.each([
    "- **Rasmalai (Large)** – Biryani Express 31 – ₹124",
    "1. **Rasmalai** from Biryani Express\u202f31 (₹\u202f124)",
    "- **रसमलाई** – Biryani Express 31 – ₹124",
    "- 2 × Rasmalai (Large) from Biryani Express 31: ₹248",
    "- Biryani Express 31 has desserts under ₹150",
    "- Desserts at Biryani Express 31 and Desi Cafe 55 cost about ₹111",
    "Biryani Express 31 took ₹999 last time.",
  ])("is left alone when it is right, or isn't a price for one dish: %s", async (line) => expect(await reply(line)).toBeNull());
});
