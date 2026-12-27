import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { createSession, hashPassword, publicUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { CITY_CENTERS, normalizeCity } from '@/lib/geo';
import { DIETS, normalizeAllergens } from '@/lib/guardrails';
import { attachSessionCookie, jsonError } from '@/lib/session-cookie';

export const runtime = 'nodejs';

const schema = z.object({
  name: z.string().min(1).max(60).optional(),
  email: z.string().email().max(120),
  password: z.string().min(8).max(100),
  address: z.string().min(3).max(200),
  city: z.string().min(2).max(40),
  diet: z.enum(DIETS as [string, ...string[]]),
  allergens: z.array(z.string().min(1).max(30)).max(15).optional(),
  budget: z.number().int().min(20).max(100000).optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'Send JSON.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return jsonError(400, 'Invalid signup details.', { issues: parsed.error.issues.map((i) => i.message) });
  }
  const input = parsed.data;
  const city = normalizeCity(input.city);
  if (!city) return jsonError(400, 'City must be one of Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.');

  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) return jsonError(409, 'An account with this email already exists.');

  const center = CITY_CENTERS[city];
  const [user] = await db
    .insert(users)
    .values({
      email,
      name: input.name?.trim() || email.split('@')[0],
      passwordHash: hashPassword(input.password),
      address: input.address.trim(),
      city,
      lat: center.lat,
      lng: center.lng,
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens ?? []),
      budget: input.budget ?? 500,
    })
    .returning();

  const session = await createSession(user.id);
  const res = NextResponse.json({ ok: true, user: publicUser(user) }, { status: 201 });
  return attachSessionCookie(res, session.token, session.expiresAt);
}
