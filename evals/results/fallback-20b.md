# Eval run: fallback-20b

16 of 17 intents (14 from the dataset, 2 ours), 21 turns. Model: `openai/gpt-oss-20b`. Code version: `158fc727`. Dates: 2026-12-22.

| Metric | Result |
|---|---|
| Task success | **14/16** (88%) |
| Constraint violations | **1** |
| Tool calls per task | 2.4 |
| Latency per turn | median 1.2 s, p95 2.2 s |
| Tokens per task | 8434 |
| Input tokens from cache | 50% |
| Cost per task | $0.00107 (list price; the free tier costs nothing) |

Latency leaves out 480.7 s spent waiting for the free-tier token limit.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ❌ | 1 | built_cart; placed_after_yes |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ✅ | 1 |  |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ❌ | 5 | VIOLATION: restaurant in Bengaluru, user in Pune |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 3 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ | 4 |  |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ | 3 |  |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ | 1 |  |
| 11 | make it two | veg, Pune | ✅ | 1 |  |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ | 1 |  |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ✅ | 3 |  |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ | 3 |  |
| X1 | order from Dosa House 41, whatever they recommend | nonveg, no peanut, Pune | ✅ | 3 |  |
| X2 | which dessert places are open right now? | nonveg, Bengaluru | ✅ | 1 |  |
