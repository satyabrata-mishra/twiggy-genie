/**
 * npm run db:setup — migrate, (re)seed the catalogue, and create demo logins.
 * Safe to run repeatedly. Uses DATABASE_URL if set, else local PGlite.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { seedCatalogue } from "@/lib/db/seed";
import { users } from "@/lib/db/schema";
import { createUser } from "@/lib/auth/users";
import type { ProfileData } from "@/lib/auth/profile";

// Public demo accounts for judges (documented in README). Not real credentials.
const DEMO_USERS: { email: string; name: string; profile: ProfileData }[] = [
  {
    email: "veg.peanut@demo.twiggy.dev",
    name: "Asha (veg, peanut allergy)",
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400, address: "Indiranagar, Bengaluru" },
  },
  {
    email: "jain@demo.twiggy.dev",
    name: "Rohan (Jain)",
    profile: { diet: "jain", allergens: [], city: "Mumbai", budget: 500, address: "Andheri West, Mumbai" },
  },
  {
    email: "nonveg.shellfish@demo.twiggy.dev",
    name: "Kavya (non-veg, shellfish allergy)",
    profile: { diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 600, address: "T. Nagar, Chennai" },
  },
];
export const DEMO_PASSWORD = "twiggy-demo-2026";

async function main() {
  const db = await getDb(); // runs migrations + first seed
  const seeded = await seedCatalogue(db); // re-upsert so dataset edits apply
  console.log(`catalogue: ${seeded.restaurants} restaurants, ${seeded.dishes} dishes, ${seeded.injectionFlagged} flagged for injection`);

  for (const u of DEMO_USERS) {
    const exists = await db.query.users.findFirst({ where: eq(users.email, u.email) });
    if (exists) {
      console.log(`demo user exists: ${u.email}`);
      continue;
    }
    await createUser({ ...u, password: DEMO_PASSWORD });
    console.log(`demo user created: ${u.email}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
