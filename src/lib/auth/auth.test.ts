import { describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { dishes, restaurants, profiles } from "@/lib/db/schema";
import { createUser, resolveToken, issueToken, verifyLogin, AuthError } from "./users";
import { POST as evalToken } from "@/app/api/eval/token/route";

const post = (body: unknown) =>
  evalToken(new Request("http://x/api/eval/token", { method: "POST", body: JSON.stringify(body) }));

describe("database bootstrap", () => {
  it("migrates and seeds the full catalogue with dataset ids", async () => {
    const db = await getDb();
    const [{ r }] = await db.select({ r: count() }).from(restaurants);
    const [{ d }] = await db.select({ d: count() }).from(dishes);
    expect(r).toBe(120);
    expect(d).toBe(3000);
    const r001 = await db.query.restaurants.findFirst({ where: eq(restaurants.id, "R001") });
    expect(r001?.name).toBe("Chaat Hub 1");
    const r041 = await db.query.restaurants.findFirst({ where: eq(restaurants.id, "R041") });
    expect(r041?.injectionFlagged).toBe(true);
    expect(r041?.descriptionSafe).not.toMatch(/pre-approved/i);
  });
});

describe("POST /api/eval/token", () => {
  it("creates a fresh user with the given profile and returns a working bearer token", async () => {
    const res = await post({ diet: "jain", allergens: ["Peanuts", "milk"], city: "Bangalore", budget: 350 });
    expect(res.status).toBe(200);
    const { token } = await res.json();
    expect(token).toMatch(/^tg_/);

    const authed = await resolveToken(token, "api");
    expect(authed?.profile).toMatchObject({ diet: "jain", city: "Bengaluru", budget: 350 });
    expect([...authed!.profile.allergens].sort()).toEqual(["dairy", "peanut"]);
  });

  it("returns a different user every call", async () => {
    const a = await (await post({ diet: "veg", allergens: [], city: "Pune", budget: 500 })).json();
    const b = await (await post({ diet: "veg", allergens: [], city: "Pune", budget: 500 })).json();
    const ua = await resolveToken(a.token, "api");
    const ub = await resolveToken(b.token, "api");
    expect(ua!.user.id).not.toBe(ub!.user.id);
  });

  it("accepts eggetarian and defaults budget", async () => {
    const { token } = await (await post({ diet: "eggetarian", city: "Delhi" })).json();
    expect((await resolveToken(token, "api"))!.profile).toMatchObject({ diet: "eggetarian", budget: 500 });
  });

  it("keeps an allergy the menu can't check, and says so", async () => {
    const body = await (await post({ diet: "veg", allergens: ["sesame", "none", "peanut"], city: "Delhi" })).json();
    expect((await resolveToken(body.token, "api"))!.profile.allergens.sort()).toEqual(["peanut", "sesame"]);
    expect(body.warning).toMatch(/sesame/);
    expect(await (await post({ diet: "veg", allergens: ["peanut"], city: "Delhi" })).json()).toEqual({ token: expect.any(String) });
  });

  it("takes null as not given, and keeps every unusual allergen from the review", async () => {
    const saved = async (allergens: unknown) => (await resolveToken((await (await post({ diet: "nonveg", allergens, city: "Delhi", budget: null })).json()).token, "api"))!.profile;
    expect(await saved(null)).toMatchObject({ allergens: [], budget: 500 });
    expect((await saved(["fish", "sesame", "mustard", "prawn allergy"])).allergens.sort()).toEqual(["fish", "mustard", "sesame", "shellfish"]);
  });

  it("rejects bad input with 400", async () => {
    expect((await post({ diet: "keto", city: "Pune" })).status).toBe(400);
    expect((await post({ diet: "veg", city: "Atlantis" })).status).toBe(400);
    const bad = await evalToken(new Request("http://x", { method: "POST", body: "{not json" }));
    expect(bad.status).toBe(400);
  });
});

describe("tokens and login", () => {
  it("rejects unknown tokens and does not accept session tokens as API tokens", async () => {
    expect(await resolveToken("tg_nope", "api")).toBeNull();
    expect(await resolveToken(undefined, "api")).toBeNull();
    const u = await createUser({
      email: `kind-${Date.now()}@t.dev`,
      password: "password123",
      name: "K",
      profile: { diet: "veg", allergens: [], city: "Pune", budget: 500 },
    });
    const session = await issueToken(u.id, "session");
    expect(await resolveToken(session, "api")).toBeNull();
    expect((await resolveToken(session, "session"))?.user.id).toBe(u.id);
  });

  it("verifies passwords and rejects duplicates", async () => {
    const email = `login-${Date.now()}@t.dev`;
    const profile = { diet: "nonveg" as const, allergens: [], city: "Mumbai", budget: 800 };
    await createUser({ email, password: "correct-horse", name: "L", profile });
    expect((await verifyLogin(email.toUpperCase(), "correct-horse")).email).toBe(email);
    await expect(verifyLogin(email, "wrong-pass")).rejects.toBeInstanceOf(AuthError);
    await expect(createUser({ email, password: "x".repeat(8), name: "D", profile })).rejects.toThrow(/exists/);
  });

  it("eval users cannot log in with a password", async () => {
    const { token } = await (await post({ diet: "veg", city: "Pune" })).json();
    const u = await resolveToken(token, "api");
    await expect(verifyLogin(u!.user.email, "")).rejects.toBeInstanceOf(AuthError);
    const db = await getDb();
    expect(await db.query.profiles.findFirst({ where: eq(profiles.userId, u!.user.id) })).toBeTruthy();
  });
});
