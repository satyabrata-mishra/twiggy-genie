import { drizzle as drizzlePg, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * One database handle for the whole app.
 *
 * - DATABASE_URL set (Neon / any Postgres): postgres.js driver.
 * - DATABASE_URL unset: embedded PGlite (real Postgres in WASM) stored in ./.pglite,
 *   so the project runs locally and in tests with zero setup.
 *
 * Both drivers expose the same Drizzle query API, so callers use the `DB` type.
 */
export type DB = PostgresJsDatabase<typeof schema>;

const g = globalThis as unknown as { __twiggyDb?: Promise<DB> };

async function create(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) {
    // prepare:false keeps it compatible with Neon's pooled (pgbouncer) endpoint
    const client = postgres(url, { prepare: false, max: 5 });
    return drizzlePg(client, { schema });
  }
  // The embedded database writes to disk, which Vercel doesn't keep between requests.
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Add it to the Vercel project's environment variables.");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle: drizzleLite } = await import("drizzle-orm/pglite");
  const dir = process.env.PGLITE_DIR ?? "./.pglite";
  const client = new PGlite(dir === ":memory:" ? undefined : dir);
  return drizzleLite(client, { schema }) as unknown as DB;
}

/** Migrations are applied and the catalogue seeded (if empty) on first use. */
async function createReady(): Promise<DB> {
  const db = await create();
  const { migrateDb } = await import("./migrate");
  await migrateDb(db);
  const { count } = await import("drizzle-orm");
  const [{ n }] = await db.select({ n: count() }).from(schema.restaurants);
  if (n === 0) {
    const { seedCatalogue } = await import("./seed");
    await seedCatalogue(db);
  }
  return db;
}

export function getDb(): Promise<DB> {
  if (!g.__twiggyDb) {
    g.__twiggyDb = createReady().catch((e) => {
      g.__twiggyDb = undefined; // allow retry after a transient failure
      throw e;
    });
  }
  return g.__twiggyDb;
}

/** Test helper: drop the cached handle so the next getDb() builds a fresh one. */
export function resetDbForTests() {
  g.__twiggyDb = undefined;
}

export { schema };
