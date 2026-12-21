import path from "node:path";
import type { DB } from "./index";

/** Apply SQL migrations in ./drizzle with whichever driver getDb() picked. */
export async function migrateDb(db: DB) {
  const migrationsFolder = path.join(process.cwd(), "drizzle");
  if (process.env.DATABASE_URL) {
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(db, { migrationsFolder });
  } else {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    // Same runtime object; getDb() only casts the type.
    await migrate(db as unknown as Parameters<typeof migrate>[0], { migrationsFolder });
  }
}
