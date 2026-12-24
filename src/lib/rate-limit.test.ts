import { describe, expect, it, vi } from "vitest";
import { createUser } from "@/lib/auth/users";
import { profileInputSchema } from "@/lib/auth/profile";
import { clearLimit, limit, LIMITS, RateLimitError } from "./rate-limit";

vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined, delete: () => {} }) }));
import { POST as login } from "@/app/api/auth/login/route";

describe("rate limits", () => {
  it("stops after the limit, per person, and starts again in the next window", async () => {
    const t = new Date("2026-12-24T06:00:00Z");
    const { max, minutes } = LIMITS.loginAccount;
    await Promise.all(Array.from({ length: max }, () => limit("loginAccount", "a@x.in", t)));
    const e = await limit("loginAccount", " A@x.in ", t).catch((x) => x);
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.retryAfter).toBe(minutes * 60);
    await limit("loginAccount", "b@x.in", t);
    await limit("loginAccount", "a@x.in", new Date(t.getTime() + minutes * 60_000));
  });
  it("can be cleared", async () => {
    for (let i = 0; i < LIMITS.loginAccount.max; i++) await limit("loginAccount", "c@x.in");
    await clearLimit("loginAccount", "c@x.in");
    await limit("loginAccount", "c@x.in");
  });
  it("answers 429 with Retry-After after repeated wrong passwords, even for the right one", async () => {
    await createUser({ email: "guess@x.in", password: "correct horse", name: "G", profile: profileInputSchema.parse({ diet: "veg", city: "Pune" }) });
    const attempt = (password: string) => login(new Request("http://x/api/auth/login", { method: "POST", body: JSON.stringify({ email: "guess@x.in", password }) }));
    expect((await attempt("correct horse")).status).toBe(200); // clears the count
    for (let i = 0; i < LIMITS.loginAccount.max; i++) expect((await attempt("wrong")).status).toBe(401);
    const blocked = await attempt("correct horse");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await blocked.json()).error.code).toBe("RATE_LIMITED");
  });
});
