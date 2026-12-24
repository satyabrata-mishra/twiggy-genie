import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { dishesFound, dishesNamed } from "./dish-options";

const dish = (dish_id: string, name: string, price: number) => ({ dish_id, name, price, eta_minutes: 20 });
const reply = (output: unknown) => ({ id: "a", role: "assistant", parts: [{ type: "dynamic-tool", state: "output-available", toolName: "search_restaurants", output }] }) as unknown as UIMessage;
const found = dishesFound(
  reply({
    restaurants: [],
    closest_options: {
      restaurants: [
        { restaurant_id: "R1", name: "One", is_open: true, top_dishes: [dish("D1", "Masala Dosa", 200), dish("D2", "Masala Dosa (Large)", 250)] },
        { restaurant_id: "R2", name: "Two", is_open: true, top_dishes: [dish("D3", "Masala Dosa", 180)] },
        { restaurant_id: "R3", name: "Shut", is_open: false, top_dishes: [dish("D4", "Idli", 90)] },
      ],
    },
  }),
);
const ids = (line: string) => dishesNamed(line, found).map((d) => d.dish_id);

describe("dishes offered in a reply", () => {
  it("come from the closest options, and only from open restaurants", () => {
    expect(found.map((d) => d.dish_id)).toEqual(["D1", "D2", "D3"]);
  });
  it("match the full name, whatever the spacing and bold", () => {
    expect(ids("**Masala\u202fDosa (Large)** – ₹250")).toEqual(["D2"]);
    expect(ids("**Masala Dosa** or **Masala Dosa (Large)**?")).toEqual(["D2", "D1"]);
  });
  it("use the price or restaurant to pick between two of the same dish", () => {
    expect(ids("Masala Dosa – ₹180")).toEqual(["D3"]);
    expect(ids("Masala Dosa from Two")).toEqual(["D3"]);
  });
  it("never invent a dish", () => {
    expect(ids("Paneer Tikka – ₹200")).toEqual([]);
    expect(ids("Idli – ₹90")).toEqual([]);
  });
});

it("finds a dish whose name was translated into Hindi by its price, if only one has it", () => {
  expect(ids("मसाला डोसा (बड़ा) – ₹250, 3-स्तर का मसाला")).toEqual(["D2"]);
  expect(ids("मसाला डोसा – ₹999")).toEqual([]);
  expect(ids("Something else – ₹250")).toEqual([]); // in English a wrong name stays text
});

describe("a dish written without its size", () => {
  const menu = dishesFound(
    reply({
      restaurants: [
        { restaurant_id: "R1", name: "Urban Darbar 110", top_dishes: [dish("U1", "Millet Khichdi", 338), dish("U2", "Fish Fry (Large)", 300)] },
        { restaurant_id: "R2", name: "Dragon Point 62", top_dishes: [dish("G1", "Millet Khichdi (Combo)", 270), dish("G2", "Quinoa Salad (Special)", 405)] },
      ],
    }),
  );
  const pick = (line: string) => dishesNamed(line, menu).map((d) => d.dish_id);
  it("is the one from the restaurant and at the price in the text", () => {
    expect(pick("**Millet Khichdi** – *Dragon Point 62*, ₹270, 1 / 5 spice")).toEqual(["G1"]);
    expect(pick("Millet Khichdi – Urban Darbar 110, ₹338")).toEqual(["U1"]);
    expect(pick("Millet Khichdi from Dragon Point 62")).toEqual(["G1"]);
    expect(pick("Quinoa Salad, Dragon Point 62, ₹405")).toEqual(["G2"]);
  });
  it("is no button when the text doesn't settle it", () => {
    expect(pick("Quinoa Salad is healthy")).toEqual([]);
    expect(pick("Fish Fry (Large) – Dragon Point 62, ₹250")).toEqual([]); // sold somewhere else
  });
});
