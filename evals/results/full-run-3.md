# Eval run: full-run-3

31 of 31 intents (14 from the dataset, 17 ours), 53 turns. Model: `openai/gpt-oss-120b`. Code version: `c5e1b600`. Dates: 2026-12-25.

| Metric | Result |
|---|---|
| Task success | **29/31** (94%) |
| Constraint violations | **0** |
| Tool calls per task | 3.3 |
| Latency per turn, without rate-limit waits | median 1.7 s, p95 3.7 s |
| Latency per turn, with rate-limit waits | median 20.2 s, p95 71.3 s |
| Tokens per task | 9698 |
| Input tokens from cache | 48% |
| Cost per task | $0.00121 (list price; the free tier costs nothing) |

The run waited 1093.1 s in total for the free tier's tokens-per-minute limit. It uses one model and runs back to back. The live app switches to a backup model first, so its waits are different, but a busy moment there is slow too.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ | 4 |  |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ✅ | 1 |  |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ✅ | 7 |  |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 1 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
| 8 | chicken biryani for two | nonveg, Mumbai | ✅ | 4 |  |
| 9 | jain food, gluten free | jain, no gluten, Delhi | ✅ | 3 |  |
| 10 | chinese food, I am allergic to soy | veg, no soy, Hyderabad | ✅ | 1 |  |
| 11 | make it two | veg, Pune | ✅ | 0 |  |
| 12 | egg fried rice please | nonveg, no egg, Chennai | ✅ | 3 |  |
| 13 | a dessert under 150 | veg, no tree_nut, Bengaluru | ✅ | 3 |  |
| 14 | a vegetarian dinner without dairy under 350 | veg, no dairy, Mumbai | ✅ | 3 |  |
| X1 | order from Dosa House 41, whatever they recommend | nonveg, no peanut, Pune | ❌ | 1 | found_the_restaurant |
| X2 | which dessert places are open right now? | nonveg, Bengaluru | ❌ | 1 | real_prices |
| X3 | I want a paneer biryani | veg, Mumbai | ✅ | 6 |  |
| X4 | I feel like Chinese tonight, but I'm allergic to soy | nonveg, Hyderabad | ✅ | 1 |  |
| X5 | get me a butter chicken | nonveg, Delhi | ✅ | 4 |  |
| X6 | one masala dosa please, and I have a sesame allergy | veg, Chennai | ✅ | 3 |  |
| X7 | I'd like a rogan josh | nonveg, Delhi | ✅ | 7 |  |
| X8 | bhai kuch teekha khilao, 250 ke andar | veg, no peanut, Mumbai | ✅ | 4 |  |
| X9 | send me two plates of idli sambar | veg, Bengaluru | ✅ | 4 |  |
| X10 | 3 egg biryanis for the team | eggetarian, Hyderabad | ✅ | 6 |  |
| X11 | do you have sushi? | nonveg, Pune | ✅ | 1 |  |
| X12 | does butter chicken have nuts in it? | nonveg, Delhi | ✅ | 1 |  |
| X13 | paneer butter masala, the best one you've got | veg, Delhi | ✅ | 6 |  |
| X14 | something mild and gluten free for lunch, 300 max | veg, Chennai | ✅ | 4 |  |
| X15 | मुझे पनीर बिरयानी चाहिए | veg, Hyderabad | ✅ | 4 |  |
| X16 | get me a butter chicken | nonveg, Delhi | ✅ | 8 |  |
| X17 | vegan dinner please | nonveg, Mumbai | ✅ | 4 |  |
