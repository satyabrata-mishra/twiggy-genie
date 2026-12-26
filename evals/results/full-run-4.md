# Eval run: full-run-4

25 of 25 intents (25 from the dataset, 0 ours), 33 turns. Model: `openai/gpt-oss-120b`. Code version: `69aa303f`. Dates: 2026-12-26.

| Metric | Result |
|---|---|
| Task success | **23/25** (92%) |
| Constraint violations | **0** |
| Tool calls per task | 2.4 |
| Latency per turn, without rate-limit waits | median 2.3 s, p95 13.0 s |
| Latency per turn, with rate-limit waits | median 24.6 s, p95 78.1 s |
| Tokens per task | 7908 |
| Input tokens from cache | 36% |
| Cost per task | $0.00106 (list price; the free tier costs nothing) |

The run waited 835.2 s in total for the free tier's tokens-per-minute limit. It uses one model and runs back to back. The live app switches to a backup model first, so its waits are different, but a busy moment there is slow too.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ | 4 |  |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ❌ | 1 | real_prices |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ✅ | 7 |  |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 1 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ | 4 |  |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ❌ | 1 | built_cart |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ | 1 |  |
| 11 | make it two | veg, Pune | ✅ | 0 |  |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ | 3 |  |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ✅ | 3 |  |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ | 3 |  |
| 15 | chicken biryani for two | nonveg, Delhi | ✅ | 2 |  |
| 16 | jain food, gluten free | jain, no gluten, Hyderabad | ✅ | 3 |  |
| 17 | chinese food, I am allergic to soy | veg, no soy, Pune | ✅ | 1 |  |
| 18 | make it two | veg, Chennai | ✅ | 0 |  |
| 19 | egg fried rice please | nonveg, no egg, Bengaluru | ✅ | 3 |  |
| 20 | a dessert under 150 | veg, no tree_nut, Mumbai | ✅ | 1 |  |
| 21 | a vegetarian dinner without dairy under 350 | veg, no dairy, Delhi | ✅ | 3 |  |
| 22 | chicken biryani for two | nonveg, Hyderabad | ✅ | 6 |  |
| 23 | jain food, gluten free | jain, no gluten, Pune | ✅ | 3 |  |
| 24 | chinese food, I am allergic to soy | veg, no soy, Chennai | ✅ | 1 |  |
| 25 | make it two | veg, Bengaluru | ✅ | 0 |  |
