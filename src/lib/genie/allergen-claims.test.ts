import { describe, expect, it } from "vitest";
import raw from "../../../data/dishes.json";
import type { Actor } from "@/lib/commerce";
import { allergenCorrection } from "./allergen-claims";
import { uncheckedAllergyNote } from "./claims";

const menu = raw as { name: string; allergens: string[] }[];
const fix = (reply: string) => allergenCorrection(reply, menu, "English");
describe("what Genie says about allergens", () => {
  it.each([
    ["**Butter Chicken** contains nuts and dairy, so I left it out.", "dairy for Butter Chicken"],
    ["Chilli Paneer contains gluten.", "dairy, soy for Chilli Paneer"],
    ["Paneer Tikka Salad is dairy-free.", "dairy for Paneer Tikka Salad"],
    ["I added the **Pav Bhaji (Large)**. It's gluten-free and spicy.", "dairy, gluten for Pav Bhaji"],
    ["Dal Makhani has no dairy.", "dairy for Dal Makhani"],
    ["Masala Dosa contains gluten.", "no allergens for Masala Dosa"],
  ])("corrects: %s", (reply, lists) => expect(fix(reply)).toBe(`Correction: the menu lists ${lists}.`));
  it.each([
    "Lemon Rice contains peanut, so it's out.",
    "Kung Pao Chicken contains peanuts and soy.",
    "Quinoa Salad contains tree nuts.",
    "Vada Pav contains nuts.",
    "Dal Makhani contains dairy, so here are options with no dairy.",
    "Masala Dosa is dairy-free.",
    "Paneer Tikka Salad isn't dairy-free.",
    "Is Dal Makhani dairy-free?",
    "**Schezwan Fried Rice** from Urban Point 120.\nIt's the closest match to egg fried rice that's safe for your egg allergy.",
    "This is a dairy-free alternative to Dal Makhani.",
    "I avoided dairy. Sprouts Chaat and Dal Makhani are popular.",
    "Egg Fried Rice contains egg.",
    "I've added Masala Dosa. Shall I place the order?",
  ])("leaves alone: %s", (reply) => expect(fix(reply)).toBeNull());
});

describe("an allergy the menu can't check", () => {
  const turn = (allergens: string[], before = "") => ({ actor: { profile: { allergens } } as unknown as Actor, language: "English" as const, before });
  it("is mentioned once per chat, whatever the model says", () => {
    const note = uncheckedAllergyNote("Added Masala Dosa.", turn(["sesame", "dairy"]))!;
    expect(note).toMatch(/don't list sesame,/);
    expect(uncheckedAllergyNote("Want another?", turn(["sesame"], note))).toBeNull();
    expect(uncheckedAllergyNote("Our menu doesn't say if it has sesame.", turn(["sesame"]))).toBeNull();
    expect(uncheckedAllergyNote("A sesame-free dosa, enjoy!", turn(["sesame"]))).not.toBeNull();
    expect(uncheckedAllergyNote("Both are safe for your sesame allergy (the menu doesn't list sesame).", turn(["sesame"]))).not.toBeNull();
    expect(uncheckedAllergyNote("Added.", turn(["dairy"]))).toBeNull();
  });
});
