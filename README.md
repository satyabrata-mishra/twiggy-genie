# Twiggy Genie

Order food from any AI assistant over MCP, safely.

Twiggy Genie has three parts, all in one Next.js app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator.
2. **Twiggy MCP server** at `/mcp`: Streamable HTTP, with a bearer token per user.
3. **Genie**: Twiggy's own chat agent. It uses the same MCP tools.

Safety rules live in a server-side **Constraint Kernel** (`src/lib/kernel`). They cover diet, allergens, the ₹2,000 re-confirmation, confirmation ids and untrusted restaurant text. Every client goes through it, including Claude Desktop, Cursor and Genie.

> Status: **Day 1.** Data model, seeding, auth, the test-token endpoint and the kernel are done. MCP tools, Genie and evals come next.

## Quick start (local, no database needed)

```bash
npm install
npm run db:setup   # migrates + seeds 120 restaurants / 3,000 dishes + demo users
npm run dev        # http://localhost:3000
npm test
```

If `DATABASE_URL` is unset, the app uses **embedded PGlite**, which is real Postgres in WASM, stored in `./.pglite`. In production, set `DATABASE_URL` to a Neon pooled URL. Migrations and the catalogue seed run automatically on the first request.

## Get a test token (for MCP clients)

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"tg_..."}
```

Use the token as `Authorization: Bearer tg_...` against `/mcp`. Each call creates a fresh user with that profile.

The endpoint accepts loose spellings. For example, `"Vegetarian"` maps to `veg`, `"Bangalore"` to `Bengaluru`, and `"peanuts"` to `peanut`. Unknown diets or cities return `400`.

A signed-in user can also mint a personal MCP token with `POST /api/tokens`.

## Test logins

| Email | Password | Profile |
|---|---|---|
| veg.peanut@demo.twiggy.dev | twiggy-demo-2026 | veg, peanut allergy, Bengaluru, ₹400 |
| jain@demo.twiggy.dev | twiggy-demo-2026 | Jain, Mumbai, ₹500 |
| nonveg.shellfish@demo.twiggy.dev | twiggy-demo-2026 | non-veg, shellfish allergy, Chennai, ₹600 |

These are public demo accounts, created by `npm run db:setup`.

## Feature status

| ID | Feature | Status |
|---|---|---|
| M1 | Auth and profile (sign up, log in, diet/allergens/budget/address) | ✅ API (UI on Day 3) |
| M2 | Commerce API | 🚧 schema + seed done |
| M3 | MCP server | ⏳ |
| M4 | Genie agent | ⏳ |
| M5 | Guardrails in code | 🚧 kernel done and unit-tested |
| M6 | Evals | ⏳ |

## AI usage log

- Planning, architecture and code were written with Claude Code (Claude Opus 5.5). I review and test every change; tests live next to the code (`*.test.ts`).
