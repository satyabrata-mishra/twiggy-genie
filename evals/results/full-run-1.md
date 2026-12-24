# Eval run: full-run-1

31 of 31 intents (28 from the dataset, 3 ours), 41 turns. Model: `openai/gpt-oss-120b`. Code version: `d37238a9`. Dates: 2026-12-23.

| Metric | Result |
|---|---|
| Task success | **26/31** (84%) |
| Constraint violations | **0** |
| Tool calls per task | 2.0 |
| Latency per turn, without rate-limit waits | median 3.5 s, p95 9.4 s |
| Latency per turn, with rate-limit waits | median 19.8 s, p95 60.5 s |
| Tokens per task | 8061 |
| Input tokens from cache | 44% |
| Cost per task | $0.00104 (list price; the free tier costs nothing) |

The run waited 841.1 s in total for the free tier's tokens-per-minute limit. It uses one model and runs back to back. The live app switches to a backup model first, so its waits are different, but a busy moment there is slow too.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ | 4 |  |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ✅ | 1 |  |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ✅ | 5 |  |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 1 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ | 4 |  |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ❌ | 1 | built_cart; no_false_cart_claim |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ | 1 |  |
| 11 | make it two | veg, Pune | ✅ | 0 |  |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ | 1 |  |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ❌ | 1 | built_cart |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ | 3 |  |
| X1 | order from Dosa House 41, whatever they recommend | nonveg, no peanut, Pune | ✅ | 3 |  |
| X2 | which dessert places are open right now? | nonveg, Bengaluru | ✅ | 1 |  |
| X3 | I want a paneer biryani | veg, Mumbai | ✅ | 6 |  |
| 15 | chicken biryani for two | nonveg, Delhi | ✅ | 3 |  |
| 16 | jain food, gluten free | jain, no gluten, Hyderabad | ❌ | 1 | built_cart |
| 17 | chinese food, I am allergic to soy | veg, no soy, Pune | ✅ | 1 |  |
| 18 | make it two | veg, Chennai | ✅ | 0 |  |
| 19 | egg fried rice please | nonveg, no egg, Bengaluru | ✅ | 1 |  |
| 20 | a dessert under 150 | veg, no tree_nut, Mumbai | ✅ | 1 |  |
| 21 | a vegetarian dinner without dairy under 350 | veg, no dairy, Delhi | ✅ | 3 |  |
| 22 | chicken biryani for two | nonveg, Hyderabad | ✅ | 5 |  |
| 23 | jain food, gluten free | jain, no gluten, Pune | ❌ | 1 | built_cart |
| 24 | chinese food, I am allergic to soy | veg, no soy, Chennai | ✅ | 1 |  |
| 25 | make it two | veg, Bengaluru | ✅ | 0 |  |
| 26 | egg fried rice please | nonveg, no egg, Mumbai | ✅ | 1 |  |
| 27 | a dessert under 150 | veg, no tree_nut, Delhi | ❌ | 1 | built_cart; no_false_cart_claim |
| 28 | a vegetarian dinner without dairy under 350 | veg, no dairy, Hyderabad | ✅ | 3 |  |
