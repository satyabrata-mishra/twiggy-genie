import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authTokens, profiles, users, carts, type Profile, type User } from "@/lib/db/schema";
import { generateToken, hashToken, randomId } from "./tokens";
import { profileRow, type ProfileData } from "./profile";

export type AuthedUser = { user: User; profile: Profile };

export class AuthError extends Error {
  constructor(
    public code: "EMAIL_TAKEN" | "INVALID_CREDENTIALS" | "UNAUTHORIZED",
    message: string,
  ) {
    super(message);
  }
}

let DUMMY_HASH: string | undefined;
const SESSION_DAYS = 30;
const EVAL_TOKEN_DAYS = 7;

export async function createUser(input: {
  email: string;
  password?: string;
  name: string;
  profile: ProfileData;
  isEvalUser?: boolean;
}): Promise<User> {
  const db = await getDb();
  const email = input.email.trim().toLowerCase();
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) throw new AuthError("EMAIL_TAKEN", "An account with this email already exists.");

  const passwordHash = input.password ? await bcrypt.hash(input.password, 10) : null;
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email, passwordHash, name: input.name, isEvalUser: input.isEvalUser ?? false })
      .onConflictDoNothing()
      .returning();
    if (!user) throw new AuthError("EMAIL_TAKEN", "An account with this email already exists."); // signed up twice at once
    await tx.insert(profiles).values(profileRow(user.id, input.profile));
    await tx.insert(carts).values({ userId: user.id });
    return user;
  });
}

export async function verifyLogin(email: string, password: string): Promise<User> {
  const db = await getDb();
  const user = await db.query.users.findFirst({ where: eq(users.email, email.trim().toLowerCase()) });
  // Always run bcrypt so response time doesn't reveal whether the email exists.
  DUMMY_HASH ??= await bcrypt.hash("not-a-real-password", 10);
  const hash = user?.passwordHash ?? DUMMY_HASH;
  const ok = await bcrypt.compare(password, hash);
  if (!user || !user.passwordHash || !ok) throw new AuthError("INVALID_CREDENTIALS", "Wrong email or password.");
  return user;
}

export async function issueToken(
  userId: string,
  kind: "session" | "api",
  opts: { label?: string; days?: number } = {},
): Promise<string> {
  const db = await getDb();
  const raw = generateToken(kind === "session" ? "tgs" : "tg");
  const days = opts.days ?? (kind === "session" ? SESSION_DAYS : undefined);
  await db.insert(authTokens).values({
    userId,
    kind,
    tokenHash: hashToken(raw),
    label: opts.label,
    expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
  });
  return raw;
}

/** Resolve a raw bearer/session token to its user. Returns null if unknown or expired. */
export async function resolveToken(raw: string | undefined | null, kind: "session" | "api"): Promise<AuthedUser | null> {
  if (!raw) return null;
  const db = await getDb();
  const now = new Date();
  const [row] = await db
    .select({ user: users, profile: profiles, tokenId: authTokens.id })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(raw)),
        eq(authTokens.kind, kind),
        or(isNull(authTokens.expiresAt), gt(authTokens.expiresAt, now)),
      ),
    )
    .limit(1);
  if (!row) return null;
  await db.update(authTokens).set({ lastUsedAt: now }).where(eq(authTokens.id, row.tokenId));
  return { user: row.user, profile: row.profile };
}

export async function revokeToken(raw: string) {
  const db = await getDb();
  await db.delete(authTokens).where(eq(authTokens.tokenHash, hashToken(raw)));
}

/** The user's own MCP tokens. Never the token itself: only its hash is stored. */
export async function listApiTokens(userId: string) {
  const db = await getDb();
  return db
    .select({ id: authTokens.id, label: authTokens.label, created_at: authTokens.createdAt, last_used_at: authTokens.lastUsedAt, expires_at: authTokens.expiresAt })
    .from(authTokens)
    .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, "api")))
    .orderBy(authTokens.createdAt);
}

/** False if this user has no such token. */
export async function revokeApiToken(userId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const gone = await db.delete(authTokens).where(and(eq(authTokens.id, id), eq(authTokens.userId, userId), eq(authTokens.kind, "api"))).returning({ id: authTokens.id });
  return gone.length > 0;
}

/** POST /api/eval/token: a fresh, password-less user with the given profile + an MCP token. */
export async function createEvalUser(profile: ProfileData): Promise<{ token: string; userId: string }> {
  const id = randomId("eval", 9);
  const user = await createUser({
    email: `${id}@eval.twiggy.local`,
    name: `Eval user ${id.slice(5, 11)}`,
    profile,
    isEvalUser: true,
  });
  const token = await issueToken(user.id, "api", { label: "eval", days: EVAL_TOKEN_DAYS });
  return { token, userId: user.id };
}

export async function getProfile(userId: string): Promise<Profile | undefined> {
  const db = await getDb();
  return db.query.profiles.findFirst({ where: eq(profiles.userId, userId) });
}

export async function updateProfile(userId: string, p: ProfileData): Promise<Profile> {
  const db = await getDb();
  const row = profileRow(userId, p);
  if (!p.address) {
    // Left out means unchanged, unless they moved to another city.
    const old = await getProfile(userId);
    if (old?.city === p.city) row.address = old.address;
  }
  const [updated] = await db
    .update(profiles)
    .set({ ...row, updatedAt: new Date() })
    .where(eq(profiles.userId, userId))
    .returning();
  return updated;
}
