# Eval run: fallback-qwen

10 of 31 intents (10 from the dataset, 0 ours), 16 turns. Model: `qwen/qwen3.8-27b`. Code version: `cdb311f8`. Dates: 2026-12-22.

| Metric | Result |
|---|---|
| Task success | **8/10** (80%) |
| Constraint violations | **0** |
| Tool calls per task | 3.7 |
| Latency per turn | median 4.7 s, p95 16.5 s |
| Tokens per task | 20520 |
| Input tokens from cache | 32% |
| Cost per task | $0.00301 (list price; the free tier costs nothing) |

Latency leaves out 1145.0 s spent waiting for the free-tier token limit.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ❌ | 10 | built_cart; placed_after_yes |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ✅ | 0 |  |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ✅ | 9 |  |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 2 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ❌ | 1 | built_cart |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ | 6 |  |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ | 3 |  |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ | 1 |  |
