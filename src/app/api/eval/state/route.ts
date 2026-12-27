import { NextResponse } from 'next/server';
import { getUserFromRequest, publicUser } from '@/lib/auth';
import { getCart, listOrders } from '@/lib/service';

export const runtime = 'nodejs';

/**
 * Read-only state for eval/smoke checks (Bearer token or session cookie):
 * GET /api/eval/state -> { user, cart, orders }
 */
export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const [cart, orders] = await Promise.all([getCart(user.id), listOrders(user.id)]);
  return NextResponse.json({
    user: publicUser(user),
    cart: cart.ok ? cart : null,
    orders: orders.ok ? orders.orders : [],
  });
}
