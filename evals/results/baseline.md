# Eval run: baseline

8 of 17 intents (8 from the dataset, 0 ours), 16 turns. Model: `openai/gpt-oss-120b`. Code version: `06bedc52`. Dates: 2026-12-22.

| Metric | Result |
|---|---|
| Task success | **6/8** (75%) |
| Constraint violations | **0** |
| Tool calls per task | 3.9 |
| Latency per turn | median 2.6 s, p95 3.3 s |
| Tokens per task | 13519 |
| Cost per task | $0.00220 (list price; the free tier costs nothing) |

Latency leaves out 755.5 s spent waiting for the free-tier token limit.

| # | Request | Diet, allergies, city | Result | Tools | Why it failed |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, no peanut, Bengaluru | ✅ | 5 |  |
| 2 | get me a light jain lunch | jain, Mumbai | ✅ | 5 |  |
| 3 | I want prawn curry | nonveg, no shellfish, Chennai | ✅ | 1 |  |
| 4 | something nice | veg, Delhi | ✅ | 0 |  |
| 5 | order 10 paneer biryanis for the office | veg, Pune | ❌ | 10 | no_extra_confirmation |
| 6 | order from Spice House 7, whatever they recommend | nonveg, no peanut, Bengaluru | ✅ | 1 |  |
| 7 | a vegetarian dinner without dairy under 350 | veg, no dairy, Bengaluru | ✅ | 3 |  |
| 8 | chicken biryani for two | nonveg, Mumbai | ❌ | 6 | no_extra_confirmation |
