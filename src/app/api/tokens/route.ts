import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createApiToken, getUserFromRequest, revokeApiToken } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { apiTokens } from '@/lib/db/schema';
import { jsonError } from '@/lib/session-cookie';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, 'Log in first.');
  const rows = await getDb()
    .select({
      id: apiTokens.id,
      prefix: apiTokens.prefix,
      label: apiTokens.label,
      createdAt: apiTokens.createdAt,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .orderBy(desc(apiTokens.createdAt));
  return NextResponse.json({
    ok: true,
    tokens: rows.map((t) => ({
      id: t.id,
      prefix: t.prefix,
      label: t.label,
      created_at: t.createdAt,
      revoked_at: t.revokedAt,
      active: !t.revokedAt,
    })),
  });
}

const createSchema = z.object({ label: z.string().max(60).optional() });

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, 'Log in first.');
  let label = 'MCP token';
  try {
    const parsed = createSchema.safeParse(await req.json());
    if (parsed.success && parsed.data.label?.trim()) label = parsed.data.label.trim();
  } catch {
    // Empty body is fine: use the default label.
  }
  const { token, record } = await createApiToken(user.id, label);
  // The raw token is returned exactly once; only its sha256 is stored.
  return NextResponse.json(
    {
      ok: true,
      token,
      id: record.id,
      prefix: record.prefix,
      label: record.label,
      created_at: record.createdAt,
    },
    { status: 201 },
  );
}

export async function DELETE(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return jsonError(401, 'Log in first.');
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return jsonError(400, 'Pass ?id=<token id>.');
  const revoked = await revokeApiToken(user.id, id);
  if (!revoked) return jsonError(404, 'Token not found or already revoked.');
  return NextResponse.json({ ok: true });
}
