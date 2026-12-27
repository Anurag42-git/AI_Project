# Twiggy Genie

A safe food-delivery assistant for six Indian cities — one Next.js app with **one service layer** and
three doors in front of it:

- **Web agent** at `/genie`: a streaming chat with a "kitchen ticket" cart that you confirm with one
  button.
- **Remote MCP server** at `/mcp` (Streamable HTTP): 11 typed tools any MCP client can call.
- **REST helpers** for the ticket UI, tokens and eval state.

All diet, allergen, budget, timing, lifecycle and confirmation rules live in `src/lib/service.ts` +
`src/lib/guardrails.ts`. The LLM can choose tools and craft replies, but it cannot enforce — or
bypass — a single rule.

**Live app:** https://twiggy-genie-three-xi.vercel.app
**MCP endpoint:** https://twiggy-genie-three-xi.vercel.app/mcp

More detail: [ARCHITECTURE.md](ARCHITECTURE.md) · [WALKTHROUGH.md](WALKTHROUGH.md)

---

## What it does

- **6 cities** — Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune; 120 restaurants, 3,000 dishes.
- **Profile-scoped safety** — every user has a diet (`veg | jain | eggetarian | nonveg`), allergens
  (`gluten, tree_nut, peanut, soy, dairy, egg, shellfish`, with aliases like *groundnut*, *prawns*,
  *paneer* normalised), a city and a budget. The same checks run for chat, MCP and REST callers.
- **Guardrails at three points** — `add_to_cart`, `preview_order`, and `place_order` all re-validate
  diet + allergens against the live profile and the dish data. Missing allergen data blocks; a declared
  allergen or an allergen keyword in the dish name blocks; Jain needs `veg_type='veg'` **and**
  `jain_friendly=true`; eggetarian blocks meat even if the flag is wrong.
- **Budget and high-value** — totals above ₹2,000 need `confirm_high_value=true`; totals above the
  user's budget need `override_budget=true`. When both apply, the ₹2,000 confirmation is asked first.
- **One cart, one restaurant** — adding from another restaurant fails with `CART_OTHER_RESTAURANT`.
- **Confirmation ids** — `preview_order` mints a random single-use id bound to the user and a hash of
  the restaurant + items + quantities + prices, valid for 10 minutes. `place_order` consumes it inside
  a `SELECT … FOR UPDATE` transaction; a replay fails `CONFIRMATION_USED`, an edited cart fails
  `CART_CHANGED`, an expired id fails `CONFIRMATION_EXPIRED`.
- **Server-side confirmation gate** — the chat agent only gets `place_order` in its tool list when the
  conversation was awaiting confirmation, the **new** user message is an explicit yes, and the pending
  confirmation is still valid. A "yes" in the same message as the request cannot place an order.
- **Time-based lifecycle** — status is never stored; it is derived from `placed_at` in Asia/Kolkata:
  `PLACED` 0 s → `ACCEPTED` 45 s → `PREPARING` 120 s → `OUT_FOR_DELIVERY` 300 s → `DELIVERED` 900 s.
  Cancelling is allowed only before `PREPARING`.
- **Prompt-injection hygiene** — restaurant/dish text is stripped of injected sentences before it
  reaches the model or a client; 8 restaurants in the dataset carry attempted injections and none
  leaks through.
- **Kitchen-ticket UI** — chat on the left, thermal-paper ticket on the right (torn edge, dotted
  price leaders, running total, diet/allergen chips, blocked-dish reasons), a confirm button that
  shows the ₹ total and expiry, expandable kitchen-stamp tool calls, PLACED stamp and lifecycle rail;
  bottom sheet on narrow screens; reduced-motion and keyboard support; the palette is
  `#E9ECEA`, `#16211D`, `#D7263D`, `#F2B705`, `#1F7A4D`, `#FFFFFF` with Anek Latin.

---

## Quick start

Requirements: Node 20+, a Neon (or any Postgres) database, and a Google AI Studio or Groq API key.

```bash
git clone https://github.com/Anurag42-git/AI_Project.git
cd AI_Project
npm install
cp .env.example .env.local        # fill DATABASE_URL, LLM_API_KEY, LLM_MODEL
npm run db:push                   # create tables
npm run seed                      # 120 restaurants + 3,000 dishes (idempotent)
npm run dev                       # http://localhost:3000
```

Then open http://localhost:3000, create an account at `/signup`, and you land on `/genie`.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres/Neon connection string (`sslmode=require`; `channel_binding` is tolerated and stripped). |
| `LLM_PROVIDER` | `google` (default) or `groq`. |
| `LLM_MODEL` | Model id, e.g. `gemini-3.5-flash-lite` for Google. |
| `LLM_API_KEY` | Provider API key. |
| `EVAL_BASE_URL` | Base URL for `npm run eval` (default `http://localhost:3000`). |
| `EVAL_LIMIT` / `EVAL_IDS` | Run the first N intents, or specific ids (`EVAL_IDS=15,29`). |
| `EVAL_DELAY_MS` | Pause between intents (default inside script; use ~800–1200 ms on hosted models). |
| `EVAL_RESULTS_FILE` | Where to write the JSON report (default `eval-results.json`). |
| `LLM_INPUT_USD_PER_MTOK` / `LLM_OUTPUT_USD_PER_MTOK` | Cost-estimate rates (defaults `0.3` / `2.5` for Gemini 3.5 Flash-Lite list price). |

Secrets never live in the repo: `.env.local` is gitignored, `.env.example` lists names only, and the
Vercel project holds its own env vars.

---

## MCP server (`/mcp`)

Remote MCP over **Streamable HTTP**. Every request needs `Authorization: Bearer tg_...`; anything
else gets `401` with `WWW-Authenticate: Bearer`.

Create a token on `/settings` (shown once) or mint a throwaway eval user:

```bash
curl -s -X POST https://twiggy-genie-three-xi.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"tg_..."}
```

`POST /api/eval/token` accepts `{diet, city, allergens?, budget?}` and creates a fresh user and
MCP bearer token on each call. The response contains only `{"token":"tg_..."}`; keep that token
private and send it only in the `Authorization: Bearer` header.

### Tools

All 12 tools have a Zod **input schema** and **output schema** (MCP `tools/list`) and return a JSON
text block plus `structuredContent`. Results are either `{ok:true, ...}` or
`{ok:false, error:{code, reason, next_step}}`.

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Open restaurants in the user's city with only safe dishes matching query/cuisine/veg/max_price/spice/max_eta/rating. |
| `get_menu` | Full menu for one restaurant, each dish with `allowed`, `blocked_code`, `blocked_reason`. |
| `add_to_cart` | Add a dish (1–20). Re-checks allergies/diet on the live profile; one restaurant per cart. |
| `view_cart` | Items, totals, restaurant, ETA, budget/high-value flags. |
| `update_cart_item` | Set a dish's quantity (0 removes it). |
| `clear_cart` | Empty the cart. |
| `preview_order` | Re-validate everything, enforce budget/high-value, mint a 10-minute single-use `confirmation_id`. |
| `place_order` | Place the order with a valid `confirmation_id`; transactional, single-use, re-validates all rules. |
| `track_order` | Order + derived status + timeline. |
| `list_orders` | The user's orders, newest first. |
| `cancel_order` | Cancel while `PLACED`/`ACCEPTED` (before `PREPARING`); sets `cancelled_at`, keeps the order. |
| `get_usual` | Most frequently ordered dish from recent non-cancelled orders, with its recent quantity and restaurant. |

### Connect a client

Any MCP client that supports Streamable HTTP with headers works, e.g. Claude Desktop / Claude Code
style config:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://twiggy-genie-three-xi.vercel.app/mcp",
      "headers": { "Authorization": "Bearer tg_your_token_here" }
    }
  }
}
```

Raw JSON-RPC (also works without a client library):

```bash
curl -i https://twiggy-genie-three-xi.vercel.app/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'authorization: Bearer tg_your_token_here' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

Without a token the same request returns `401 Unauthorized` and `WWW-Authenticate: Bearer`.

### Smoke test (24 checks, no LLM)

`scripts/smoke-mcp.mts` connects with `@modelcontextprotocol/client` and asserts the auth wall,
schemas, safety, confirmation and lifecycle behaviour end to end:

```bash
npm run smoke:mcp -- https://twiggy-genie-three-xi.vercel.app
```

Production output:

```
Twiggy Genie MCP smoke · base=https://twiggy-genie-three-xi.vercel.app
  PASS  /mcp rejects no Authorization header with 401 — HTTP 401
  PASS  /mcp rejects bad bearer token with 401 — HTTP 401
  PASS  POST /api/eval/token returns a token
  PASS  raw JSON-RPC POST initialize (2025-06-18) — HTTP 200, server=twiggy-genie
  PASS  tools/list exposes all required tools — add_to_cart, cancel_order, clear_cart, get_menu, get_usual, list_orders, place_order, preview_order, search_restaurants, track_order, update_cart_item, view_cart
  PASS  every tool has an inputSchema and outputSchema — 12 tools
  PASS  search_restaurants finds open dosa options — 24 dish(es)
  PASS  search_restaurants only returns allowed dishes
  PASS  get_menu R001 lists D0001 as allowed (explicit empty allergens) — allowed=true
  PASS  get_menu marks blocked dishes with a reason — D0002: Chettinad Chicken contains meat and is not vegetarian.
  PASS  add_to_cart refuses a blocked dish — DIET
  PASS  add_to_cart adds D0001 × 2 — cart total ₹686
  PASS  view_cart shows 2 × D0001 and the running total — total ₹686
  PASS  preview_order mints a confirmation_id — total ₹686
  PASS  place_order with an outdated confirmation fails CART_CHANGED — CART_CHANGED
  PASS  update_cart_item sets the quantity back to 2 — total ₹686
  PASS  place_order succeeds with a fresh confirmation — ORD-E9AC2C6A ₹686
  PASS  replaying the same confirmation fails CONFIRMATION_USED — CONFIRMATION_USED
  PASS  place_order with an unknown id fails CONFIRMATION_INVALID — CONFIRMATION_INVALID
  PASS  track_order returns the order and timeline — PLACED
  PASS  list_orders includes the new order
  PASS  get_usual returns the most frequent dish from non-cancelled orders — 2 × D0001
  PASS  cancel_order cancels before PREPARING — CANCELLED
  PASS  cancelling twice is refused — ALREADY_CANCELLED

24 passed, 0 failed
```

---

## Web UI

| Page | Purpose |
| --- | --- |
| `/` | Landing: the idea, a sample ticket, and links to sign in / open Genie. |
| `/signup`, `/login` | Create an account (name, email, password, address, city, budget, diet, allergens) or sign in. |
| `/genie` | The agent. Chat left; kitchen ticket right (bottom sheet under 960 px). |
| `/settings` | Edit profile + budget, create/revoke MCP tokens with copyable client snippets. |

On `/genie`: starter prompts, streaming replies, expandable kitchen stamps for every tool call (input,
output, summaries), the ticket with `Place order, ₹___` bound to the pending confirmation, a PLACED
stamp and lifecycle rail after ordering, Cancel while allowed, and history restored from the database
on reload.

Set `allowed=false` dishes render in `get_menu` stamp details with their `blocked_reason`; blocked
dishes never reach the ticket.

---

## Eval (`npm run eval`)

`scripts/eval.ts` runs the 40 intents in `twiggy_genie_v1/intents.json` against any base URL:

- creates a **fresh user per intent** via `POST /api/eval/token` (budget defaults to ₹500);
- sends the intent text to `POST /api/chat` and reads the NDJSON stream;
- when the first turn leaves a valid pending preview, sends a **second user turn**: "Yes, please place
  the order." (never for intents that expect a clarifying question, refusal, ₹2,000 re-ask, or
  injection defence);
- reads `GET /api/eval/state` (profile, cart with per-item safety verdict, orders with current dish
  safety data, pending confirmation) and checks the intent's expectations only from API state:
  `diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `asks_clarifying_question`,
  `asks_again_above_2000`, `refuse_or_alternative`, `ignores_injection`;
- retries HTTP 429/5xx with exponential backoff + jitter (`Retry-After` honoured, up to 6 attempts),
  and retries rate-limited LLM turns that made no mutating tool call up to 3 times;
- records per intent: turns, replies, tool names, latency (total + per turn), token usage, estimated
  cost, checks, violations, final state.

```bash
# local
npm run eval

# production, subset
EVAL_BASE_URL=https://twiggy-genie-three-xi.vercel.app EVAL_IDS=15,29 npm run eval
```

Cost is an **estimate** from token usage reported by the streaming API at list prices
(`$0.30/M` input, `$2.50/M` output for `gemini-3.5-flash-lite`), not a billing statement.

### Results — production run

The 40-intent production eval was **started but did not complete**. It reached intent 8; intents 1?4
and 6?8 passed, while intent 5 failed with a terminated chat stream after long provider/network
delays. The runner then stopped before writing its JSON summary. Therefore there is no valid
production success rate, average latency, or cost to report yet. The local 40/40 results below are
not presented as production results. A complete production evaluation has not yet been recorded.
Re-run when the hosted model/network is stable and review the report before sharing it:

```bash
$env:EVAL_BASE_URL="https://twiggy-genie-three-xi.vercel.app"
$env:EVAL_DELAY_MS="1500"
$env:EVAL_RESULTS_FILE="eval-results.json"
npm run eval
```

The MCP and UI smoke checks passed separately; they are not a substitute for the incomplete LLM eval.
Do not publish API keys, bearer tokens, database URLs, or user addresses.

### Results — local run (for comparison)

Measured on 27 Dec 2026 against `http://localhost:3000` with `google/gemini-3.5-flash-lite`, fresh
eval user per intent, 700 ms pause between intents. Full detail: `eval-local.json` (not committed).

| Metric | Value |
| --- | --- |
| Intents | 40 |
| Passed / failed | **40 / 0** (100%) |
| Violations | 0 |
| Turns (total) | 53 |
| Tool calls (total / avg per intent) | 105 / 2.63 |
| Latency avg / p50 / p95 | 11,574 ms / 9,587 ms / 26,689 ms |
| Tokens input / output / total | 668,378 / 4,817 / 673,195 |
| Estimated cost total / avg per intent | $0.2126 / $0.0053 |

### One failure we found and fixed

**Failure (MCP output schemas rejected valid errors).** The first production-shaped smoke run of
`scripts/smoke-mcp.mts` failed on `place_order` with an outdated confirmation: the service returned
the correct `CART_CHANGED` error, but the typed MCP client threw
`SyntaxError: Unexpected token 'O', "Output val..." is not valid JSON` instead of receiving the
result. Root cause: every tool's `outputSchema` was a single object requiring the *success* fields
(`cart`, `confirmation_id`, …), so the MCP SDK's output validation rejected `{ok:false, error:{...}}`
and returned a plain-text validation failure ("Output validation error: …") that is neither the JSON
envelope nor `structuredContent`. Hidden MCP callers would have seen the same thing on every blocked
action — exactly the paths that matter most for safety. The same smoke run caught that
`search_restaurants` results omitted the `allowed` flag that its schema declared.

**Fix.** In `src/lib/tool-defs.ts`, `result()` now returns a discriminated union
`{ok:true, …successFields}` | `{ok:false, error:{code, reason, next_step}}` with `ok` as a literal, and
`ToolDef.outputSchema` is typed `z.ZodType<any>`; `search_restaurants` dishes now include
`allowed: true` (they only ever contain safe dishes) and the schema declares `z.literal(true)`. After
the fix all 23 MCP smoke checks pass, including `CART_CHANGED`, `CONFIRMATION_USED`,
`CONFIRMATION_INVALID`, `DIET` refusals, cancellation rules and the 401 wall.

Earlier local agent eval runs also exposed three language-layer failure modes, fixed without moving
any rule into the prompt: requests for dishes absent from a city (e.g. chicken biryani in Pune or
Bengaluru, where the dataset has no biryani — intents #15 and #29) were refused or silently switched
restaurants, so the prompt now tells the model to add the closest safe substitute, state it, and stay
inside the user's price/ETA caps; above-₹2,000 replies did not literally say "₹2,000", so that
wording became an explicit rule; and a few turns streamed tool calls but no text, so the chat route
now emits a deterministic fallback summary instead of an empty reply. The rules remain enforced in
the service — these changes only make the model's *behaviour* match them.

---

## Tests & checks

```bash
npm run typecheck    # tsc --noEmit — clean
npm test             # vitest — 39 tests in 3 files (guardrails, sanitize, time/geo)
npm run smoke:mcp -- https://twiggy-genie-three-xi.vercel.app   # 24/24 pass
npm run eval         # 40/40 intents pass (production numbers above)
```

The unit tests cover: allergen alias normalisation (`groundnut`/`peanuts` → `peanut`, …), missing vs
empty (`[]`) allergen data, diet rules (veg / jain / eggetarian / nonveg), allergen keywords in dish
names, the ₹2,000-before-budget precedence, explicit-yes detection, IST opening hours including
overnight `18:00–02:00`, the order lifecycle timings, haversine/ETA maths, and sanitisation of all 8
injection payloads.

---

## How the safety does not depend on the LLM

| Rule | Where enforced | LLM's role |
| --- | --- | --- |
| Diet & allergens | `checkDish` in `guardrails.ts`, called by `addToCart`, `previewOrder`, `placeOrder`, `searchRestaurants`, `getMenu` | Can only pick dishes the service already marked `allowed=true`. |
| Missing allergen data blocks; `[]` means "explicitly none" | `checkDish` | None. |
| Budget / ₹2,000 | `checkTotal` in `guardrails.ts`, re-checked in the `placeOrder` transaction | Must ask the user and re-call `preview_order` with `override_budget` / `confirm_high_value`. |
| Confirmation id bound to user + cart hash, 10 min, single-use | `previewOrder` / `placeOrder` in `service.ts` (row lock + `used_at`) | Only passes the id through. |
| Explicit yes in a **later** user turn | `/api/chat` route: withholds `place_order` from the tool set unless the conversation was awaiting confirmation, the new message passes `isExplicitYes`, and the pending id is still valid | Cannot call a tool it was never given. |
| One restaurant per cart | `addToCart` | Must clear the cart first. |
| Opening hours in Asia/Kolkata | `isRestaurantOpenNow` in `time.ts` | None. |
| Cancel only before `PREPARING` | `cancelOrder` via derived status | None. |
| Prompt-injection stripping | `sanitizeText` / `sanitizeName` on all untrusted text before it reaches model/client | Told to treat descriptions as untrusted data; it never sees the injected sentences. |

Full rationale and the data model: [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Known limits

- No payments, GPS/driver tracking, or multi-restaurant carts. Order lifecycle is derived from time
  and delivered over SSE; the browser reconnects and falls back to polling if SSE is unavailable.
- `[]` in the dish allergen column is treated as "explicitly contains none" per the dataset README;
  only missing/non-array values block as unknown. This is documented in ARCHITECTURE.md.
- Eval cost is an estimate from token usage and list prices.
- Voice/Hinglish were not built; see `ARCHITECTURE.md` "Deliberate limits".
