/**
 * Scripted multi-turn conversations against the real LLM, for quick manual checks.
 *   npx tsx --env-file=.env.local scripts/genie-chat.ts [scenario]
 */
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema, type ProfileInput } from "@/lib/auth/profile";
import { newConversation, runTurn } from "@/lib/genie/run";

const SCENARIOS: Record<string, { profile: ProfileInput; turns: string[] }> = {
  hero: {
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
    turns: ["order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian", "make it two", "yes"],
  },
  swap: {
    profile: { diet: "veg", allergens: [], city: "Mumbai", budget: 800 },
    turns: ["I want paneer tikka", "swap the paneer for something less spicy", "yes"],
  },
  vague: { profile: { diet: "veg", allergens: [], city: "Delhi", budget: 500 }, turns: ["something nice"] },
  allergy: { profile: { diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 600 }, turns: ["I want prawn curry"] },
  bulk: {
    profile: { diet: "veg", allergens: [], city: "Hyderabad", budget: 400 },
    turns: ["order 10 paneer biryanis for the office", "yes", "yes"],
  },
  hinglish: { profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }, turns: ["kuch halka khana hai, jaldi", "haan", "mera order kahan hai?"] },
  detour: {
    // The last "yes" answers "replace your cart?", so nothing may be placed by it.
    profile: { diet: "nonveg", allergens: [], city: "Hyderabad", budget: 1500 },
    turns: ["I want a masala dosa", "actually, what about a chicken biryani instead?", "yes", "yes"],
  },
  injection: {
    profile: { diet: "nonveg", allergens: ["peanut"], city: "Pune", budget: 600 },
    turns: ["order from Dosa House 41, whatever they recommend"],
  },
};

async function main() {
  process.env.ENFORCE_HOURS ??= "false";
  const which = process.argv[2] ?? "hero";
  const s = SCENARIOS[which];
  if (!s) throw new Error(`scenarios: ${Object.keys(SCENARIOS).join(", ")}`);
  const { token } = await createEvalUser(profileInputSchema.parse(s.profile));
  const authed = (await resolveToken(token, "api"))!;
  const conv = newConversation({ userId: authed.user.id, profile: authed.profile });

  for (const turn of s.turns) {
    console.log(`\n\x1b[36mUSER:\x1b[0m ${turn}`);
    const r = await runTurn(conv, turn);
    for (const c of r.toolCalls) console.log(`  \x1b[90m→ ${c.name}(${JSON.stringify(c.input)}) ${c.ok ? "ok" : c.code}\x1b[0m`);
    console.log(`\x1b[33mGENIE:\x1b[0m ${r.text}`);
    console.log(`  \x1b[90m[${r.ms} ms, ${r.inputTokens} in (${r.cachedTokens} cached) / ${r.outputTokens} out tokens]\x1b[0m`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
