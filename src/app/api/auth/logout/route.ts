import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { SESSION_COOKIE, sha256 } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { sessions } from '@/lib/db/schema';
import { clearSessionCookie } from '@/lib/session-cookie';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const cookie = req.headers.get('cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(cookie);
  if (match?.[1]) {
    await getDb().delete(sessions).where(eq(sessions.id, sha256(decodeURIComponent(match[1]))));
  }
  return clearSessionCookie(NextResponse.json({ ok: true }));
}
