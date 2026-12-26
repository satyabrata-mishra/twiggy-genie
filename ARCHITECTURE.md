# Architecture

One Next.js app serves three things: a commerce API, an MCP server and the Genie chat app. They share one set of rules and one Postgres database.

```mermaid
flowchart TB
  subgraph Clients
    UI["Genie web app<br/>chat, voice, cart"]
    EXT["Claude Desktop, Cursor,<br/>MCP Inspector, hidden tests"]
  end

  subgraph App["Next.js app"]
    CHAT["POST /api/chat<br/>Genie agent loop"]
    GATE["Order gate<br/>was that a yes to this cart?"]
    REST["REST routes<br/>/api/cart, /api/orders, ..."]
    MCP["MCP server, 8 tools<br/>POST /mcp"]
    COM["Commerce layer<br/>search, cart, preview, orders"]
    KER["Constraint Kernel<br/>diet, allergens, hours, injection, limits"]
  end

  LLM["Groq<br/>chat models, Whisper"]
  DB[("Postgres<br/>Neon or PGlite")]

  UI --> CHAT
  UI --> REST
  EXT -- "bearer token" --> MCP
  CHAT <--> LLM
  CHAT --> GATE -- "in-memory MCP" --> MCP
  MCP --> COM
  REST --> COM
  COM --> KER
  COM --> DB
```

Two smaller routes are left out: `/api/voice` sends a recording to Groq Whisper and returns text, and `/api/suggestions` reads the weather for the user's city from Open-Meteo.

## Where each rule lives

The main idea is that the model proposes and code decides. A rule belongs in the lowest layer that has the facts to enforce it, so every client above that layer gets it.

| Rule | Enforced in | Applies to |
|---|---|---|
| Diet and allergens | `kernel/policy.ts`, called by search, menu, cart, preview and order | Everyone |
| Confirmation id: one use, 10 minutes, this user, this exact cart | `commerce/orders.ts` | Everyone |
| Extra acknowledgement above ₹2,000 or over budget. The first call is always refused | `commerce/orders.ts` | Everyone |
| Delivery address comes only from the profile | No tool has an address input | Everyone |
| Instruction-like restaurant text removed | `kernel/injection.ts`, at seed time | Everyone |
| The user really said yes to the latest preview, twice for large orders | `genie/gate.ts` | Genie |
| A named restaurant is never swapped for another without asking | `commerce/catalogue.ts` reports it, `genie/tools.ts` refuses the add | Reported to all clients, refused in Genie |
| Restaurants in another city refused | `commerce/cart.ts`, `commerce/orders.ts` | Everyone |
| One cart change at a time per user | `lockCart` in `commerce/cart.ts` | Everyone |
| Allergies the user mentions in the chat | `kernel/stated.ts` for Genie, `avoid_allergens` for MCP clients | Genie by code; other clients must pass it on |
| A swap really is milder (or cheaper) | `genie/swap.ts` | Genie |
| Only a clear yes counts, and a question never does | `genie/gate.ts` | Genie |
| "Under ₹300" in the chat limits that order | `kernel/stated.ts` | Genie |
| An API token can't change the profile or address | `api/me` | REST |
| Cancelling an order takes a request and a clear yes | `genie/gate.ts` | Genie |
| "Added" or "removed" in a reply matches the cart | `genie/claims.ts` | Genie |
| A false statement about allergens is corrected | `genie/allergen-claims.ts` | Genie |
| Rate limits | `lib/rate-limit.ts`, counted in Postgres | Login, sign-up, eval token, chat, voice |
| Tone, when to ask, how to summarise | `genie/prompt.ts` | Genie; quality, not safety |

## Why the confirmation id lives in code

A prompt saying "always confirm first" is a request. A model can forget it, or restaurant text can talk it out of it. So `place_order` needs something the model can't produce by itself:

1. `preview_order` checks the cart again, then stores a random id with the user, a hash of the restaurant and items, the total and an expiry time.
2. `place_order` looks the id up and refuses if it is unknown, someone else's, expired, used, or if the cart hash has changed since.
3. The id is marked as used and the order is written in one transaction. The update only succeeds while `used_at` is null, so two calls at once create one order. The cart is locked and compared again inside that transaction.
4. Above ₹2,000 or over budget, the first call is refused even if it already carries the acknowledgement, and the refusal is stored with the preview. Only a later call can acknowledge.

This proves that a preview of this exact cart happened. It can't prove that a person agreed, because an external client could call the tools in a row, and even repeat the call after a refusal. Genie closes that gap with the order gate, which reads the conversation and allows the call only after a yes to the latest preview. For other clients, that step depends on the client asking its user.

## One Genie turn

```mermaid
sequenceDiagram
  actor U as User
  participant G as Genie
  participant M as Model
  participant T as MCP tools
  U->>G: something spicy under ₹300
  G->>M: rules, profile, live cart, message
  M->>T: search_restaurants
  T-->>M: safe dishes, and what was hidden
  M->>T: add_to_cart
  Note over G,T: code previews the cart after every change
  T-->>M: cart, preview, confirmation id
  M-->>U: summary, "shall I place it?"
  U->>G: yes
  Note over G: gate checks the yes and supplies the id
  G->>T: place_order
  T-->>U: order placed, then live status
```

**Ask or act.** If the request names anything orderable (a dish, taste, price or time), Genie acts and shows a preview, which costs the user nothing to refuse. It asks one question when there is nothing to search for ("something nice") or the choice is the user's, such as replacing a cart from another restaurant.

**Language.** Code detects English, Hinglish or Hindi from the last few messages and tells the model which to use. When the prompt only said "reply in the user's language", Hinglish requests were understood but answered in English.

**Voice.** The browser measures loudness and ends the recording 1.5 seconds after the last word. It compares speech with the background noise, so a fan doesn't keep it running (`components/end-of-speech.ts`). Speech becomes text and then follows the same path as typing. If Genie is waiting for a yes, the words go into the message box instead of being sent, so a misheard "yes" can't buy food. Replies are read out by the browser's own voice.

## Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--o{ auth_tokens : "signs in with"
  users ||--o| carts : has
  carts ||--o{ cart_items : contains
  restaurants ||--o{ dishes : serves
  dishes ||--o{ cart_items : "added as"
  users ||--o{ order_previews : requests
  order_previews ||--o| orders : "becomes at most one"
  users ||--o{ orders : places
```

- `auth_tokens` covers browser sessions and MCP tokens. Only SHA-256 hashes are stored.
- `restaurants` keeps the original description and a cleaned one. Only the cleaned one is ever returned.
- `order_previews.id` is the confirmation id. `orders.preview_id` is unique, so the database also blocks a second order from one preview.
- `orders` copies the items, prices and address, so later changes don't rewrite history.
- There is no status column. Status is worked out from `placed_at` and the time since, so nothing needs a background worker.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| One app, not three services | One deploy, one rule set, no network hop between Genie and its tools | The parts can't scale separately |
| Genie uses the MCP server in process | It uses the same tools as every other client, so they can't drift apart | Some protocol overhead per turn |
| Stateless MCP | Works on serverless without sticky sessions | No server-initiated messages over MCP |
| Status derived from time | No worker or cron, and it survives restarts | Real kitchens would need real events |
| Live tracking by SSE, with the server checking the database | Simple, reconnects by itself | One open request per viewer |
| Unsafe dishes are hidden, with the reason | The model can't offer what it never sees | "Where's the paneer?" needs the explanation we return |
| Allergens matched by tag and by dish name | Catches an untagged "Prawn Curry" | Can hide a dish that is actually safe |
| Opening hours off by default | Most cities have nothing open from 23:00 to 10:00, so a night visitor would see an empty app. `is_open=false` always applies | Late-night orders succeed at places whose posted hours say closed. The user sees a warning first |
| Free Groq tier with fallback models | No cost, and a limit on one model doesn't stop the chat | Reply quality can vary; safety doesn't, since it is in code |

## Group orders

A group adds no second way to order. `groups.ts` turns the food rules into an `Actor` with the host's account and address and the group's budget. The usual kernel, cart, `preview_order` and `place_order` code then runs with it. The MCP tools and Genie don't know about groups.

- **Whose rules:** the host picks. At a *shared table* the `Actor` has the strictest diet and all allergies, because a mix-up at the table shouldn't be dangerous. With *individual plates* each dish is checked with the rules of the person who picked it: when it is added, at the review and again right before the order. One order can then hold dishes the host can't have, so `place_order` gets only the rules that everyone shares, and the check per person in `groups.ts` is the one that counts. The cost is that a dish isn't safe to pass around, and the page says so.
- **Cancelling:** `cancelOrder` reopens the group in the same transaction (`reopen-group.ts`), whether the host cancels on the group page, in Genie or through MCP. The dishes were never deleted. A used confirmation id stays used, so the new order needs a new summary.
- **Who is who:** the host is known by their login session. A friend gets a random token in an httpOnly cookie, and only its hash is stored. The group id in the link is 15 random bytes.
- **Time limit:** the server decides when time is up and sends the seconds left, not a clock time, so a phone with the wrong time shows the same countdown. Closing the link early sets that end time to now, so it needs no second kind of "closed".
- **Two people at once:** every change locks the group's row. While the order is being placed, changes are refused, so no dish can be left out without anyone noticing.
- **Limits:** reviewing a group order replaces what is in the host's cart. The page asks for updates every 3 seconds instead of holding a connection open for each friend. If the host orders the reviewed cart through Genie instead, the group page doesn't know.

## Known limits

- The chat is saved per account (`lib/chats.ts`), but the browser still sends the history with each message, so someone could forge a "yes" in their own session. They gain nothing by it: it is their own cart, they could press the button instead, and the server still checks the confirmation id, diet and allergens.
- Injection cleaning uses patterns. It catches all 8 planted descriptions in the dataset, but new wording could get through. The model would then read it, but still couldn't change the address, skip the confirmation or add an unsafe dish.
- Migrations also run on first use, with no lock between server instances. A new database should be prepared with `npm run db:setup:prod` before it gets traffic.
- Rate limits don't cover `/mcp` itself, only the ways to get a token. The per-address limits trust the address header that Vercel sets.
- Above ₹2,000, `/mcp` can prove that the client was refused once and called again, not that a person said yes. In the Genie chat, code checks the user's own words.
- One saved chat per account. With the app open on two devices, the last one used wins, and the other shows the new messages after a reload.
- `avoid_allergens` holds for one MCP call. A client that forgets it later falls back to the profile. The server instructions tell clients to keep sending it.
- The menu is cached for up to a minute per server instance, so a price or closure changed in the database shows up within that time.
- Chat allergies are found with patterns. Unusual wording can slip through, which is why the profile is the place for a real allergy.
- The menu data covers seven allergens. For any other, Genie can only match the dish name and say that it can't be sure.
- The address isn't geocoded. Distance and ETA are measured to the city centre, so they are the same for every address in a city.
- MCP clients need a bearer token. There is no OAuth sign-in, so a client that only supports OAuth can't connect directly; `mcp-remote` covers Claude Desktop and Cursor.
- The free model quota is shared by everyone using the live app. When all three models are busy, Genie waits up to 20 seconds in total per turn and then says so.
- Payments and an admin view were left out to keep the ordering path solid.
