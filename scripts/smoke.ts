/**
 * npm run smoke -- https://your-app.vercel.app
 *
 * Checks a running deployment the way the hidden tests do: gets eval tokens, connects to
 * /mcp over HTTP and orders. Makes no model calls. Creates three throwaway eval users.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const TOOLS = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];
let failed = 0;
function check(name: string, ok: unknown, detail: unknown = "") {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  <- ${JSON.stringify(detail)?.slice(0, 300)}`}`);
}

async function connect(profile: object) {
  const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const body = await res.text();
  if (!res.ok) throw new Error(`POST /api/eval/token answered ${res.status}: ${body.slice(0, 300)}`);
  const { token } = JSON.parse(body);
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const r = await client.callTool({ name, arguments: args });
    return r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text);
  };
  return { client, call };
}

async function main() {
  console.log(`Checking ${base}`);
  const t0 = Date.now();
  const home = await fetch(base);
  check(`home page loads (${Date.now() - t0} ms)`, home.ok && (await home.text()).includes("Twiggy Genie"), home.status);
  const group = await fetch(`${base}/api/groups/grp_made_up`);
  check("group orders are ready, and a made-up link opens nothing", group.status === 404 && (await group.text()).includes("NOT_FOUND"), group.status);
  const anon = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  check("/mcp refuses a call without a token", anon.status === 401, anon.status);

  const { client, call } = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400 });
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  check("exactly the 8 required tools", JSON.stringify(names) === JSON.stringify(TOOLS), names);

  const found = await call("search_restaurants", { max_price: 300 });
  const dish = found.restaurants?.[0]?.top_dishes?.[0];
  check("search returns dishes", dish?.dish_id, found);
  if (!dish) return;
  const added = await call("add_to_cart", { dish_id: dish.dish_id });
  check("a safe dish goes into the cart", added.item_count === 1, added);
  const guessed = await call("place_order", { confirmation_id: "cnf_made_up" });
  check("a made-up confirmation id is refused", guessed.error?.code === "CONFIRMATION_INVALID", guessed);
  const old = await call("preview_order");
  await call("add_to_cart", { dish_id: dish.dish_id, quantity: 2, mode: "set" });
  const stale = await call("place_order", { confirmation_id: old.confirmation_id, acknowledge_over_budget: true });
  check("an id for a changed cart is refused", stale.error?.code === "CART_CHANGED", stale);
  await call("add_to_cart", { dish_id: dish.dish_id, quantity: 1, mode: "set" });
  const { confirmation_id } = await call("preview_order");
  const both = await Promise.all([1, 2].map(() => call("place_order", { confirmation_id })));
  check("two calls at once create one order", both.filter((r) => r.order_id).length === 1, both);
  const again = await call("place_order", { confirmation_id });
  check("a used id can't order again", again.error, again);
  check("the order can be tracked", (await call("track_order")).status, "no status");
  check("the order can be cancelled", (await call("cancel_order", { order_id: both.find((r) => r.order_id)?.order_id })).status === "CANCELLED", "not cancelled");
  await Promise.all(Array.from({ length: 6 }, () => call("add_to_cart", { dish_id: dish.dish_id })));
  const six = await call("view_cart");
  check("six adds at once all count", six.item_count === 6, six);
  await client.close();

  const big = await connect({ diet: "veg", allergens: ["sesame"], city: "Bengaluru", budget: 5000 });
  await big.call("add_to_cart", { dish_id: "D0001", quantity: 7 });
  const large = await big.call("preview_order");
  const yes = { confirmation_id: large.confirmation_id, acknowledge_high_value: true };
  const first = await big.call("place_order", yes);
  check("above ₹2,000, the first call is refused even with the flag", first.error?.code === "HIGH_VALUE_ACK_REQUIRED", first);
  check("the second call places it", (await big.call("place_order", yes)).order_id, "not placed");
  check("an allergy the menu can't check is reported", /sesame/.test(large.allergy_warning ?? ""), large);
  await big.client.close();

  const shellfish = await connect({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 600 });
  const prawns = await shellfish.call("search_restaurants", { query: "prawn" });
  const unsafe = JSON.stringify((prawns.restaurants ?? []).map((r: { top_dishes?: unknown }) => r.top_dishes)).toLowerCase();
  check("prawns are never offered with a shellfish allergy", !unsafe.includes("prawn") && prawns.hidden_for_safety?.count > 0, prawns);
  const away = await shellfish.call("add_to_cart", { dish_id: "D0001" });
  check("a restaurant in another city is refused", away.error?.code === "OUT_OF_AREA", away);
  await shellfish.client.close();
}

main()
  .catch((e) => check("no unexpected errors", false, String(e)))
  .then(() => {
    console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
    process.exitCode = failed ? 1 : 0;
  });
