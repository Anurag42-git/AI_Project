import { NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';
import { getUserFromRequest, publicUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { dishes } from '@/lib/db/schema';
import { checkDish, normalizeAllergens, type Diet } from '@/lib/guardrails';
import { getCart, listOrders } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type OrderWithItems = {
  id: string;
  total: number;
  placed_at: string;
  status: string;
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
};

/**
 * Read-only state for eval/smoke checks (Bearer token or session cookie):
 * GET /api/eval/state -> { user, cart, orders }
 * Order items are enriched with current dish safety data so eval can verify diet/allergens
 * through the API alone.
 */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const [cart, ordersResult] = await Promise.all([getCart(user.id), listOrders(user.id)]);
  const rawOrders = ordersResult.ok ? ((ordersResult as { orders?: OrderWithItems[] }).orders ?? []) : [];

  const dishIds = [...new Set(rawOrders.flatMap((o) => o.items.map((i) => i.dish_id)))];
  const rows = dishIds.length > 0 ? await getDb().select().from(dishes).where(inArray(dishes.id, dishIds)) : [];
  const dishById = new Map(rows.map((d) => [d.id, d]));
  const profile = { diet: user.diet as Diet, allergens: normalizeAllergens(user.allergens) };

  const orders = rawOrders.map((order) => ({
    ...order,
    items: order.items.map((item) => {
      const d = dishById.get(item.dish_id);
      if (!d) return { ...item, veg_type: null, jain_friendly: null, allergens: null, allowed: false, blocked_reason: 'Dish not found' };
      const verdict = checkDish(
        { name: d.name, vegType: d.vegType, jainFriendly: d.jainFriendly, allergens: d.allergens },
        profile,
      );
      return {
        ...item,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        allergens: d.allergens,
        allowed: verdict.allowed,
        blocked_reason: verdict.allowed ? null : verdict.reason,
      };
    }),
  }));

  return NextResponse.json({
    user: publicUser(user),
    cart: cart.ok ? cart : null,
    orders,
  });
}
