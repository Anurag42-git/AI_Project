import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createSession, publicUser, verifyPassword } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { attachSessionCookie, jsonError } from '@/lib/session-cookie';

export const runtime = 'nodejs';

const schema = z.object({ email: z.string().email(), password: z.string().min(1) });

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'Send JSON.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'Enter your email and password.');

  const email = parsed.data.email.trim().toLowerCase();
  const [user] = await getDb().select().from(users).where(eq(users.email, email)).limit(1);
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return jsonError(401, 'Invalid email or password.');
  }
  const session = await createSession(user.id);
  const res = NextResponse.json({ ok: true, user: publicUser(user) });
  return attachSessionCookie(res, session.token, session.expiresAt);
}
