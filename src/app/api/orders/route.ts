import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth';
import { listOrders } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Log in first.' }, { status: 401 });
  const result = await listOrders(user.id);
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true, orders: (result as unknown as { orders: unknown[] }).orders });
}
