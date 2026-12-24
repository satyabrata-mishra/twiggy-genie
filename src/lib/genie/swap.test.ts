import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEvalUser, resolveToken } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { addToCart, getMenu, viewCart } from "@/lib/commerce";
import raw from "../../../data/dishes.json";
import places from "../../../data/restaurants.json";
import type { GateEvent } from "./gate";
import { genieInstructions } from "./prompt";
import { planSwap } from "./swap";
import { connectGenieTools, type GenieTools } from "./tools";

const prev = process.env.ENFORCE_HOURS;
beforeAll(() => void (process.env.ENFORCE_HOURS = "false"));
afterAll(() => void (process.env.ENFORCE_HOURS = prev));

const open = new Set((places as { id: string; city: string; is_open: boolean }[]).filter((r) => r.city === "Delhi" && r.is_open).map((r) => r.id));
const dishes = raw as { id: string; name: string; restaurant_id: string; spice_level: number; veg_type: string }[];
const milderAt = (d: (typeof dishes)[number]) => dishes.filter((x) => x.restaurant_id === d.restaurant_id && x.spice_level < d.spice_level && x.veg_type === "veg" && !x.name.startsWith("Paneer Butter"));
const paneer = dishes.find((d) => d.name.startsWith("Paneer Butter Masala") && open.has(d.restaurant_id) && milderAt(d).length > 2)!;
const twin = dishes.find((d) => d.name.startsWith("Paneer Butter Masala") && open.has(d.restaurant_id) && d.restaurant_id !== paneer.restaurant_id && d.spice_level === paneer.spice_level)!;

async function setup(said: string, quantity = 1, more?: string) {
  const { token } = await createEvalUser(profileInputSchema.parse({ diet: "veg", allergens: [], city: "Delhi", budget: 3000 }));
  const a = (await resolveToken(token, "api"))!;
  const actor = { userId: a.user.id, profile: a.profile };
  await addToCart(actor, { dish_id: paneer.id, quantity });
  if (more) await addToCart(actor, { dish_id: more });
  const cart = await viewCart(actor);
  const swap = await planSwap(actor, cart, said);
  const events: GateEvent[] = [{ kind: "user", text: said }];
  return { actor, cart, swap, genie: await connectGenieTools(actor, events, [], swap) };
}
type Out = { error?: { code: string; message: string }; items?: { dish_id: string; quantity: number }[]; preview?: { confirmation_id: string } };
const add = (g: GenieTools, input: unknown) => (g.tools.add_to_cart.execute as unknown as (i: unknown, o: unknown) => Promise<Out>)(input, { toolCallId: "t", messages: [] });

describe("swaps", () => {
  it("offers only different, milder dishes from the same restaurant", async () => {
    const { actor, cart, swap, genie } = await setup("swap it for something less spicy");
    expect(swap).toMatchObject({ elsewhere: false, wish: "milder" });
    const menu = await getMenu(actor, paneer.restaurant_id);
    for (const o of swap!.options) {
      expect(o.spice_level).toBeLessThan(paneer.spice_level);
      expect(o.name).not.toMatch(/^Paneer Butter Masala/);
      expect(menu.dishes.map((d) => d.dish_id)).toContain(o.dish_id);
    }
    expect(genieInstructions(actor, cart, { swap })).toContain(swap!.options[0].dish_id);
    await genie.close();
  });

  it("refuses the same dish from another restaurant, and leaves the cart alone", async () => {
    const { actor, genie } = await setup("swap it for something less spicy");
    const out = await add(genie, { dish_id: twin.id, replace_cart: true });
    expect(out.error?.code).toBe("SWAP_DOESNT_FIT");
    expect((await add(genie, { dish_id: paneer.id, mode: "set", quantity: 0 })).error?.code).toBe("SWAP_ADD_FIRST");
    expect((await viewCart(actor)).items).toMatchObject([{ dish_id: paneer.id, quantity: 1 }]);
    await genie.close();
  });

  it("swaps in one call, keeps the quantity and previews the new cart", async () => {
    const { genie, swap } = await setup("too spicy, something milder please", 2);
    const id = swap!.options[0].dish_id;
    const out = await add(genie, { dish_id: id });
    expect(out.items).toMatchObject([{ dish_id: id, quantity: 2 }]);
    expect(out.preview?.confirmation_id).toMatch(/^cnf_/);
    expect(await add(genie, { dish_id: paneer.id, mode: "set", quantity: 0 })).toMatchObject({ items: [{ dish_id: id }] }); // already done
    await genie.close();
  });

  it("swaps the named dish and keeps the others", async () => {
    const other = milderAt(paneer)[0].id;
    const { genie, swap } = await setup("change the paneer butter masala to something milder", 1, other);
    const id = swap!.options.find((o) => o.dish_id !== other)!.dish_id;
    expect((await add(genie, { dish_id: id })).items!.map((i) => i.dish_id).sort()).toEqual([other, id].sort());
    await genie.close();
  });

  it.each(["add something mild as well", "make it two", "I want a mild biryani", "swap it for dal makhani, less spicy", "Swap it for Dal Makhani from Dragon Express 9"])("isn't a swap for code to decide: %s", async (said) => {
    const { swap, genie } = await setup(said);
    expect(swap).toBeNull();
    await genie.close();
  });
});
