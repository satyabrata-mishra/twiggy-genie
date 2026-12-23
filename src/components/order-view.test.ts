import { describe, expect, it } from "vitest";
import { foodRules } from "./food-rules";
import { arrival } from "./order-view";

const order = (realSeconds: number) => ({ eta_minutes: 28, placed_at: new Date(0).toISOString(), estimated_delivery_at: new Date(realSeconds * 1000).toISOString() });

describe("arrival", () => {
  it("starts at the promised ETA and counts down, whatever the demo speed", () => {
    expect(arrival(order(157), 157)).toEqual({ minutes: 28, faster: true });
    expect(arrival(order(157), 78.5).minutes).toBe(14);
    expect(arrival(order(157), 0).minutes).toBe(1);
  });
  it("doesn't mention the demo at real speed", () => {
    expect(arrival(order(28 * 60 + 45), 60).faster).toBe(false);
  });
});

it("lists diet and allergies before anything that may be cut off", () => {
  expect(foodRules({ diet: "nonveg", allergens: ["tree_nut"], city: "Pune", budget: 400 })).toEqual(["Non-veg", "No tree nut", "Under ₹400", "Pune"]);
});
