import { describe, expect, it } from "vitest";
import { checkDish, profileAllergens, safetyReceipt, statedRules, uncheckedNote } from "./index";

const avoid = (...said: string[]) => statedRules(said).avoid.sort();
describe("food rules stated in the chat", () => {
  it.each([
    ["chinese food, I am allergic to soy", ["soy"]],
    ["I'm allergic to peanuts and dairy but show me something sweet", ["dairy", "peanut"]],
    ["I'm allergic to sesame", ["sesame"]],
    ["allergic to prawns, please suggest a curry", ["shellfish"]],
    ["mujhe dairy se allergy hai", ["dairy"]],
    ["I have a nut allergy", ["peanut", "tree_nut"]],
    ["I'm lactose intolerant", ["dairy"]],
    ["a vegetarian dinner without dairy under 350", ["dairy"]],
    ["order something spicy under 300, no peanuts, I am vegetarian", ["peanut"]],
    ["no nuts or gluten", ["gluten", "peanut", "tree_nut"]],
    ["jain food, gluten free", ["gluten"]],
    ["I don't eat egg", ["egg"]],
    ["kuch bhi, dairy nahi", ["dairy"]],
    ["biryani but no paneer", ["paneer"]],
    ["I'm allergic to buttermilk", ["dairy"]],
    ["mujhe chaas se allergy hai", ["dairy"]],
    ["no lassi or chaas", ["chaas", "lassi"]],
  ])("%s", (said, want) => expect(avoid(said)).toEqual(want));
  it.each(["I want prawn curry", "egg fried rice please", "why is there no paneer?", "no, paneer tikka", "No, don't order yet", "I'll take the Paneer Butter Masala from Tadka Express 33", "I'm not allergic to dairy", "extra cheese please", "I have no nut allergy", "yes"])("adds nothing for: %s", (said) => expect(avoid(said)).toEqual([]));
  it("lasts for the chat, and only a wish can be taken back with \"is fine\"", () => {
    expect(avoid("no dairy please", "make it two")).toEqual(["dairy"]);
    expect(avoid("no dairy please", "actually dairy is fine")).toEqual([]);
    expect(avoid("I'm allergic to dairy", "dairy is fine")).toEqual(["dairy"]);
    expect(avoid("I'm allergic to dairy", "sorry, I'm not allergic to dairy")).toEqual([]);
  });
  it("takes the user's own diet, not a dish's", () => {
    expect(statedRules(["I'm vegetarian"]).diet).toBe("veg");
    expect(statedRules(["we are Jain"]).diet).toBe("jain");
    expect(statedRules(["I'm vegan"])).toEqual({ avoid: ["dairy", "egg"], diet: "veg" });
    expect(statedRules(["a vegetarian dinner", "I'm not vegetarian"]).diet).toBeNull();
  });
});

describe("allergies the menu data doesn't cover", () => {
  it("knows buttermilk, chaas and lassi are dairy, and doesn't mistake chaat for chaas", () => {
    for (const w of ["buttermilk", "Butter milk", "chaas", "chaach", "Lassi", "sweet lassi"]) expect(profileAllergens([w]), w).toContain("dairy");
    expect(uncheckedNote(profileAllergens(["buttermilk", "chaas", "lassi"]))).toBeNull();
    const d = (name: string) => ({ id: "1", name, vegType: "veg" as const, jainFriendly: true, allergens: [] });
    expect(checkDish({ diet: "veg", allergens: ["dairy"] }, d("Masala Chaas")).allowed).toBe(false);
    for (const allergens of [["dairy"], ["chaas"]]) expect(checkDish({ diet: "veg", allergens }, d("Papdi Chaat")).allowed).toBe(true);
  });
  it("keeps them, and ignores 'none'", () => {
    expect(profileAllergens(["Sesame seeds", "Peanuts", "milk and eggs", "none", ""]).sort()).toEqual(["dairy", "egg", "peanut", "sesame seed"]);
    expect(profileAllergens(["nut allergy", "ghee"]).sort()).toEqual(["dairy", "peanut", "tree_nut"]);
  });
  it("blocks by name, says it can't be sure, and never claims a dish is free of it", () => {
    const fish = { id: "1", name: "Fish Fry", vegType: "nonveg" as const, jainFriendly: false, allergens: [] };
    const profile = { diet: "nonveg" as const, allergens: ["fish", "soy"] };
    expect(checkDish(profile, fish).allowed).toBe(false);
    expect(safetyReceipt(profile, { ...fish, name: "Butter Chicken" })).toEqual(["no soy"]);
    expect(uncheckedNote(profile.allergens)).toMatch(/contain fish/);
    expect(uncheckedNote(["soy"])).toBeNull();
  });
  it("\"no paneer\" removes paneer dishes, not all dairy", () => {
    const d = (name: string) => ({ id: "1", name, vegType: "veg" as const, jainFriendly: true, allergens: ["dairy"] });
    const profile = { diet: "veg" as const, allergens: ["paneer"], stated: ["paneer"] };
    expect(checkDish(profile, d("Kadai Paneer")).violations[0].message).toMatch(/said they can't have/);
    expect(checkDish(profile, d("Dal Makhani")).allowed).toBe(true);
  });
});
