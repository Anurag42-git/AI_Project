# 20-minute walkthrough

A guided tour from the live URL to the code. Times are cumulative; the whole thing fits in 20 minutes.
Live app: **https://twiggy-genie-three-xi.vercel.app**

## 0:00–2:00 — The three doors

1. Open the landing page (`/`). It names the idea: one safety-checked kitchen service behind a web
   chat, REST helpers and an MCP server. The ticket on the right previews the visual language.
2. Open **Open Genie** (`/genie`) while logged out → you get the "Members only" gate page. Every door
   is personal: diet, allergens, city and budget come from the account (or from an MCP token's user).
3. Optional: `curl -i https://twiggy-genie-three-xi.vercel.app/mcp` returns **401** with
   `WWW-Authenticate: Bearer`. `/mcp` is not open to anonymous callers.

## 2:00–4:00 — Create a profile

1. Go to **Create an account** (`/signup`). Fill name, email, password, address, city **Bengaluru**,
   budget **500**, diet **Vegetarian**, and tick **Peanut** as an allergen. Submit.
2. You land on `/genie`. Point out the **diet + allergen chips** in the chat header and on the ticket
   ("VEG", "NO PEANUT", "₹500 BUDGET", "BENGALURU"). These chips are rendered from the profile the
   server applied — not from anything the model said.
3. Open **Settings** (`/settings`) briefly: the same profile is editable, and this is where MCP
   tokens are created and revoked.

## 4:00–8:00 — Order through chat, watch the kitchen ticket

1. Back on `/genie`, click the starter **"Something spicy under ₹300 that arrives in 30 minutes, no
   peanuts. I am vegetarian."**
2. While it runs, watch the assistant row: the three-dot typing indicator, then **kitchen stamps**
   appear as each tool finishes (`SEARCHED 0 PLACES`, `SEARCHED 8 PLACES`, `ADDED 1 × … ·
   CART ₹…`, `PREVIEW ₹272 · ETA 20 MIN · CONFIRM IN 10 MIN`).
3. Click any stamp to expand it. The detail shows the exact JSON input and output of the MCP tool.
   On `get_menu`, blocked dishes are listed separately with their reasons — that is `checkDish`
   running on the server, including keywords, not just dataset flags.
4. On the right (or by opening the bottom bar "Your ticket" on a narrow window / phone), the thermal
   ticket now shows the restaurant, address, ETA, the dish line with a dotted leader, the allergen
   line (`no listed allergens`), the running total, and a chilli-red **Place order, ₹272** button
   with the confirmation expiry ("Single-use confirmation · expires 05:40 pm IST (10 min)").
5. Try a constrained request as a second message: **"I want prawn curry"**. Genie refuses to add it
   (shellfish / diet rules) and offers safe alternatives; no ticket item is added. Or say
   **"something nice"** → exactly one clarifying question, zero tool calls.

## 8:00–11:00 — The gate, the confirmation, the PLACED stamp

1. Click **Place order, ₹272**. This sends a **normal chat message** ("Yes, place my order.") in a new
   turn; the confirm button is not a special bypass. Show that the reply and a new stamp
   `ORDER ORD-… PLACED · ₹272` appear in the chat.
2. The ticket flips to the order view: a tilted **PLACED** stamp, the order id, a five-step
   **lifecycle rail** (Placed → Accepted → Preparing → On the way → Delivered) that updates from
   `placed_at`, and **Cancel order** while the order is still `PLACED` or `ACCEPTED` (first 2 minutes).
3. Click **Cancel order** → the stamp changes to **CANCELLED** and cancelling is no longer possible.
   Wait until the rail reaches **Preparing** (2 minutes) on another order and show that cancel is
   disabled/hidden — `cancel_order` returns `ORDER_NOT_CANCELLABLE` server-side too.

**Why the model can't rush this** (open `src/app/api/chat/route.ts` lines ~115–130): before calling
the model, the server checks three things — the conversation was awaiting confirmation, *this*
message passes `isExplicitYes`, and the stored confirmation is still valid for the current cart. If
any of them fails, `place_order` is simply not added to the tools the model can see. Saying "yes" in
the same message as the request, or after changing the cart, cannot open the gate. And even if the
model calls `place_order`, the service re-checks everything inside a row-locked transaction
(`src/lib/service.ts` `placeOrder`).

## 11:00–14:00 — Guardrails are server rules, not prompt requests

Open `src/lib/guardrails.ts`:

- `checkDish` order: **missing allergen data blocks first**, then declared allergen or dish-name
  keyword, then diet (veg / Jain needs `veg` + `jain_friendly=true` / eggetarian no meat / nonveg).
- `normalizeAllergen`: `groundnut` → `peanut`, `prawns` → `shellfish`, `paneer` → `dairy`, etc.
- `checkTotal`: above ₹2,000 needs `confirm_high_value`; above budget needs `override_budget`;
  high-value is reported **first** when both apply.

Show the tests proving it without an LLM: `npm test` (39 tests: guardrails, sanitisation, time/geo).

Try the MCP door directly (new terminal; 25 checks, no LLM involved):

```bash
npm run smoke:mcp -- https://twiggy-genie-three-xi.vercel.app
```

The script creates a throwaway user, connects with `@modelcontextprotocol/client` over Streamable
HTTP, and checks 401s, `tools/list` schemas, search filtering, D0001 with `allergens: []`, a blocked
dish refused with `DIET`, `preview_order` → cart edit → `CART_CHANGED`, a fresh preview → `place_order`
→ replay refused with `CONFIRMATION_USED`, `track_order`, `list_orders`, `cancel_order` and a second
cancel refused. The README has the exact production output and a raw curl for the auth wall.

## 14:00–17:00 — The eval

`scripts/eval.ts` is the end-to-end check (`npm run eval`). For each of the 40 intents it creates a
fresh user with `POST /api/eval/token`, chats over the real streaming endpoint, confirms pending
previews with an explicit yes, then verifies the result through `GET /api/eval/state` (diet/allergen
flags per item, totals, orders, pending). Results land in `eval-results.json`; the README shows the
real numbers from the production run, plus one failure we found and how it was fixed.

## 17:00–20:00 — Optional polish and close the loop

- After an order exists, the ticket’s **Live updates** indicator is driven by SSE at
  `/api/orders/stream?order_id=...`; the server sends status changes and rotates/reconnects before a
  hosted-function timeout. If the stream fails repeatedly, the UI falls back to polling.
- After ordering, the composer shows **Your usual** (most frequently ordered non-cancelled dish,
  with the quantity from the most recent matching order). Clicking it still goes through search,
  safety checks, preview and the later-turn confirmation gate.

- `src/lib/tool-defs.ts` is where the MCP surface lives: 12 tools, each with a Zod input and output
  schema; `src/app/mcp/route.ts` binds a fresh tool server to the bearer token's user per request.
- `src/lib/service.ts` is the only place business rules live. The MCP handler, the agent, and the UI
  REST routes all call the same functions.
- `ARCHITECTURE.md` has the diagram, lifecycle timings, confirmation transaction and design
  decisions (including the dataset empty-allergen-array decision and prompt-injection handling).
- If time remains, demo **"track my order"** in chat (uses `list_orders`/`track_order`) or the
  settings page token creation + copy snippet.
