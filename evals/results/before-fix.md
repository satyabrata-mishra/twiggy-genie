# Eval run: before-fix

7 of 31 intents (7 from the dataset, 0 ours), 12 turns. Model: `openai/gpt-oss-120b`. Code version: `5d48cc53`. Dates: 2026-12-23.

| Metric | Result |
|---|---|
| Task success | **4/7** (57%) |
| Constraint violations | **0** |
| Tool calls per task | 3.0 |
| Latency per turn | median 1.6 s, p95 2.9 s |
| Tokens per task | 9958 |
| Input tokens from cache | 36% |
| Cost per task | $0.00134 (list price; the free tier costs nothing) |

Latency leaves out 280.0 s spent waiting for the free-tier token limit.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 4 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ | 4 |  |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ❌ | 0 | offers_real_dishes |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ❌ | 6 | said_why_twice |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ❌ | 3 | said_restaurant_missing |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
