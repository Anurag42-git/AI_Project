import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getUserFromRequest, publicUser } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { CITY_CENTERS, normalizeCity } from '@/lib/geo';
import { DIETS, normalizeAllergens } from '@/lib/guardrails';
import { jsonError } from '@/lib/session-cookie';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, 'Log in first.');
  return NextResponse.json({ ok: true, user: publicUser(user) });
}

const patchSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  address: z.string().min(3).max(200).optional(),
  city: z.string().min(2).max(40).optional(),
  diet: z.enum(DIETS as [string, ...string[]]).optional(),
  allergens: z.array(z.string().min(1).max(30)).max(15).optional(),
  budget: z.number().int().min(20).max(100000).optional(),
});

export async function PATCH(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, 'Log in first.');
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, 'Send JSON.');
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'Invalid profile details.');

  const patch: Record<string, unknown> = {};
  const input = parsed.data;
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.address !== undefined) patch.address = input.address.trim();
  if (input.city !== undefined) {
    const city = normalizeCity(input.city);
    if (!city) return jsonError(400, 'Unknown city.');
    patch.city = city;
    patch.lat = CITY_CENTERS[city].lat;
    patch.lng = CITY_CENTERS[city].lng;
  }
  if (input.diet !== undefined) patch.diet = input.diet;
  if (input.allergens !== undefined) patch.allergens = normalizeAllergens(input.allergens);
  if (input.budget !== undefined) patch.budget = input.budget;

  const [updated] = await getDb().update(users).set(patch).where(eq(users.id, user.id)).returning();
  return NextResponse.json({ ok: true, user: publicUser(updated) });
}
