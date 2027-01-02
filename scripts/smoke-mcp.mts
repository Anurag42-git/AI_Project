/**
 * Production/local smoke test for the MCP door.
 *
 *   npx tsx scripts/smoke-mcp.mts                                  # http://localhost:3000
 *   npx tsx scripts/smoke-mcp.mts https://twiggy-genie-three-xi.vercel.app
 *
 * Creates a fresh user with POST /api/eval/token, then talks only to /mcp with
 * @modelcontextprotocol/client (Streamable HTTP). Exits non-zero if any check fails.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { loadEnv } from './env';

loadEnv();

const BASE = (process.argv[2] || process.env.SMOKE_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const REQUIRED = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

type ToolResult = { ok?: boolean; [key: string]: unknown };

async function main() {
  console.log(`Twiggy Genie MCP smoke · base=${BASE}`);

  // 1. Auth wall: no token, bad token -> 401.
  for (const [label, headers] of [
    ['no Authorization header', {}],
    ['bad bearer token', { Authorization: 'Bearer tg_not-a-real-token' }],
  ] as Array<[string, Record<string, string>]>) {
    const res = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    await res.body?.cancel();
    check(`/mcp rejects ${label} with 401`, res.status === 401, `HTTP ${res.status}`);
  }

  // 2. Fresh eval user with peanut + dairy allergies, vegetarian, Bengaluru.
  const tokenRes = await fetch(`${BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: ['peanut', 'dairy'], city: 'Bengaluru', budget: 1000 }),
  });
  const tokenBody = (await tokenRes.json()) as { token?: string };
  check('POST /api/eval/token returns a token', tokenRes.ok && typeof tokenBody.token === 'string');
  const token = tokenBody.token as string;

  // 3. Legacy JSON-RPC over Streamable HTTP still works.
  const raw = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1.0.0' } },
    }),
  });
  const rawText = await raw.text();
  const rawBody = rawText.replace(/^event:.*$/gm, '').replace(/^data:\s*/gm, '').trim();
  let rawName: string | undefined;
  try {
    rawName = JSON.parse(rawBody).result?.serverInfo?.name;
  } catch {
    rawName = undefined;
  }
  check('raw JSON-RPC POST initialize (2025-06-18)', raw.status === 200 && rawName === 'twiggy-genie', `HTTP ${raw.status}, server=${rawName}`);

  // 4. Typed MCP client.
  const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  try {
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    check('tools/list exposes all required tools', REQUIRED.every((n) => names.includes(n)), names.join(', '));
    check(
      'every tool has an inputSchema and outputSchema',
      listed.tools.every((t) => Boolean(t.inputSchema) && Boolean((t as { outputSchema?: unknown }).outputSchema)),
      `${listed.tools.length} tools`,
    );

    const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
      const res = await client.callTool({ name, arguments: args });
      const structured = (res as { structuredContent?: ToolResult }).structuredContent;
      if (structured && typeof structured === 'object') return structured;
      const text = (res as { content?: Array<{ type: string; text?: string }> }).content?.find((c) => c.type === 'text')?.text;
      if (!text) return {};
      try {
        return JSON.parse(text) as ToolResult;
      } catch {
        return { ok: false, error: { code: 'NON_JSON_RESPONSE', reason: text.slice(0, 300), next_step: '' } };
      }
    };

    // 5. Search is safe + open-now only.
    const search = await call('search_restaurants', { query: 'dosa' });
    const searchDishes = ((search.restaurants as Array<{ dishes?: Array<{ allowed?: boolean }> }>) ?? []).flatMap((r) => r.dishes ?? []);
    check('search_restaurants finds open dosa options', search.ok === true && searchDishes.length > 0, `${searchDishes.length} dish(es)`);
    check('search_restaurants only returns allowed dishes', searchDishes.every((d) => d.allowed === true));

    // 6. Menu exposes blocked dishes with reasons; D0001 (explicit []) is allowed.
    const menu = await call('get_menu', { restaurant_id: 'R001' });
    const menuDishes = (menu.dishes as Array<{ id: string; allowed: boolean; blocked_reason?: string | null }>) ?? [];
    const d0001 = menuDishes.find((d) => d.id === 'D0001');
    const blocked = menuDishes.find((d) => d.allowed === false);
    check('get_menu R001 lists D0001 as allowed (explicit empty allergens)', d0001?.allowed === true, `allowed=${d0001?.allowed}`);
    check(
      'get_menu marks blocked dishes with a reason',
      Boolean(blocked) && typeof blocked?.blocked_reason === 'string',
      blocked ? `${blocked.id}: ${blocked.blocked_reason}` : 'no blocked dish found',
    );

    // 7. Blocked dish cannot be added; safe dish can.
    if (blocked) {
      const bad = await call('add_to_cart', { dish_id: blocked.id, quantity: 1 });
      const err = bad.error as { code?: string } | undefined;
      check('add_to_cart refuses a blocked dish', bad.ok === false && ['ALLERGEN', 'DIET', 'ALLERGEN_DATA_MISSING'].includes(String(err?.code)), String(err?.code));
    }
    const wrongCity = await call('add_to_cart', { dish_id: 'D0506', quantity: 1 });
    check(
      'add_to_cart refuses a safe dish from another city',
      wrongCity.ok === false && (wrongCity.error as { code?: string })?.code === 'WRONG_CITY',
      String((wrongCity.error as { code?: string })?.code),
    );
    const added = await call('add_to_cart', { dish_id: 'D0001', quantity: 2 });
    check('add_to_cart adds D0001 × 2', added.ok === true, added.ok ? `cart total ₹${String(added.total)}` : JSON.stringify(added.error ?? ''));

    const cart = await call('view_cart');
    const items = (cart.items as Array<{ dish_id: string; quantity: number; unit_price: number; line_total: number }>) ?? [];
    const cartTotal = Number(cart.total ?? 0);
    check(
      'view_cart shows 2 × D0001 and the running total',
      items.length === 1 && items[0].quantity === 2 && items[0].line_total === items[0].unit_price * 2 && cartTotal === items[0].line_total,
      `total ₹${cartTotal}`,
    );

    // 8. Preview → change the cart → old confirmation must fail with CART_CHANGED.
    const preview1 = await call('preview_order', {});
    const conf1 = String(preview1.confirmation_id ?? '');
    check('preview_order mints a confirmation_id', preview1.ok === true && conf1.length > 0, `total ₹${String(preview1.total)}`);
    await call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
    const changed = await call('place_order', { confirmation_id: conf1 });
    check('place_order with an outdated confirmation fails CART_CHANGED', changed.ok === false && (changed.error as { code?: string })?.code === 'CART_CHANGED', String((changed.error as { code?: string })?.code));

    // Restore 2 × D0001 (= ₹686, inside the ₹1,000 budget) with update_cart_item.
    const updated = await call('update_cart_item', { dish_id: 'D0001', quantity: 2 });
    check('update_cart_item sets the quantity back to 2', updated.ok === true && Number(updated.total) === 686, `total ₹${String(updated.total)}`);

    // 9. Fresh preview → place → replay must fail CONFIRMATION_USED.
    const preview2 = await call('preview_order', {});
    const conf2 = String(preview2.confirmation_id ?? '');
    const placed = await call('place_order', { confirmation_id: conf2 });
    const order = placed.order as { id?: string; status?: string; total?: number } | undefined;
    check('place_order succeeds with a fresh confirmation', placed.ok === true && order?.status === 'PLACED', `${order?.id} ₹${order?.total}`);

    const replay = await call('place_order', { confirmation_id: conf2 });
    check('replaying the same confirmation fails CONFIRMATION_USED', replay.ok === false && (replay.error as { code?: string })?.code === 'CONFIRMATION_USED', String((replay.error as { code?: string })?.code));

    const wrong = await call('place_order', { confirmation_id: 'not-a-confirmation' });
    check('place_order with an unknown id fails CONFIRMATION_INVALID', wrong.ok === false && (wrong.error as { code?: string })?.code === 'CONFIRMATION_INVALID', String((wrong.error as { code?: string })?.code));

    // 10. Track → list → cancel.
    const tracked = await call('track_order', { order_id: order?.id ?? '' });
    check('track_order returns the order and timeline', tracked.ok === true && Array.isArray((tracked.order as { timeline?: unknown[] })?.timeline), String((tracked.order as { status?: string })?.status));

    const listedOrders = await call('list_orders', {});
    check('list_orders includes the new order', listedOrders.ok === true && ((listedOrders.orders as Array<{ id: string }>) ?? []).some((o) => o.id === order?.id));

    const usual = await call('get_usual', {});
    const usualDish = usual.usual as { dish_id?: string; quantity?: number; times_ordered?: number } | null;
    check(
      'get_usual returns the most frequent dish from non-cancelled orders',
      usual.ok === true && usualDish?.dish_id === 'D0001' && usualDish.quantity === 2 && usualDish.times_ordered === 1,
      usualDish ? `${usualDish.quantity} × ${usualDish.dish_id}` : 'no usual',
    );

    const cancelled = await call('cancel_order', { order_id: order?.id ?? '' });
    check('cancel_order cancels before PREPARING', cancelled.ok === true && (cancelled.order as { status?: string })?.status === 'CANCELLED', String((cancelled.order as { status?: string })?.status));

    const cancelAgain = await call('cancel_order', { order_id: order?.id ?? '' });
    check('cancelling twice is refused', cancelAgain.ok === false, String((cancelAgain.error as { code?: string })?.code));
  } finally {
    await client.close().catch(() => {});
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exit(1);
});
