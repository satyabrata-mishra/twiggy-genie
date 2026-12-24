import { describe, expect, it } from "vitest";
import type { Actor, CartView } from "@/lib/commerce";
import { genieInstructions } from "./prompt";

describe("genieInstructions", () => {
  it("keeps the long static part first and identical for everyone, so it can be cached", () => {
    const empty = { items: [], warnings: [], total: 0, restaurant: null } as unknown as CartView;
    const p = (diet: string) => ({ profile: { diet, allergens: [], city: "Pune", budget: 400, address: "A" } }) as unknown as Actor;
    const [a, b] = [genieInstructions(p("veg"), empty, { now: new Date(0) }), genieInstructions(p("jain"), empty, { now: new Date(9e8), language: "Hinglish" })];
    let same = 0;
    while (a[same] === b[same]) same++;
    expect(same / a.length).toBeGreaterThan(0.85);
  });
});
