import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth';
import { cancelOrder } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Log in first.' }, { status: 401 });
  const { id } = await params;
  const result = await cancelOrder(user.id, id);
  if (!result.ok) {
    const code = result.error.code;
    const status = code === 'ORDER_NOT_FOUND' ? 404 : 409;
    return NextResponse.json({ ok: false, error: result.error }, { status });
  }
  return NextResponse.json({ ok: true, order: (result as unknown as { order: unknown }).order });
}
