import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createApiToken, hashPassword } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { CITY_CENTERS, normalizeCity } from '@/lib/geo';
import { DIETS, normalizeAllergens } from '@/lib/guardrails';

export const runtime = 'nodejs';

const schema = z.object({
  diet: z.enum(DIETS as [string, ...string[]]),
  allergens: z.array(z.string().max(30)).optional(),
  city: z.string().min(2).max(40),
  budget: z.number().int().min(20).max(100000).optional(),
});

/**
 * Eval/test hook: creates a brand-new user with the given profile and returns a fresh MCP token.
 * POST /api/eval/token {"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
 * -> {"token":"tg_..."}
 */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Send JSON.' }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid profile.', issues: parsed.error.issues.map((i) => i.message) }, { status: 400 });
  }
  const city = normalizeCity(parsed.data.city);
  if (!city) return NextResponse.json({ error: 'Unknown city.' }, { status: 400 });

  const center = CITY_CENTERS[city];
  const db = getDb();
  const suffix = randomUUID();
  const [user] = await db
    .insert(users)
    .values({
      email: `eval-${suffix}@eval.twiggy.local`,
      name: `Eval ${parsed.data.diet}`,
      passwordHash: hashPassword(`eval-${suffix}-${randomUUID()}`),
      address: `Eval address, ${city}`,
      city,
      lat: center.lat,
      lng: center.lng,
      diet: parsed.data.diet,
      allergens: normalizeAllergens(parsed.data.allergens ?? []),
      budget: parsed.data.budget ?? 500,
    })
    .returning();

  const { token } = await createApiToken(user.id, 'eval token');
  return NextResponse.json({ token });
}
