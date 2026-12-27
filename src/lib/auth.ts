import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { apiTokens, sessions, users } from '@/lib/db/schema';

export const SESSION_COOKIE = 'tg_session';
const SESSION_DAYS = 30;

/** Password hashing with Node's built-in scrypt (no native dependency on Vercel). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Raw tokens are only shown once; the database stores their sha256. */
export function newRawToken(prefix: 'tg' | 'sess'): string {
  return `${prefix}_${randomBytes(24).toString('hex')}`;
}

export type UserRow = typeof users.$inferSelect;

export async function createSession(userId: string) {
  const token = newRawToken('sess');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await getDb().insert(sessions).values({ id: sha256(token), userId, expiresAt });
  return { token, expiresAt };
}

export async function createApiToken(userId: string, label = 'MCP token') {
  const token = newRawToken('tg');
  const [row] = await getDb()
    .insert(apiTokens)
    .values({ userId, tokenHash: sha256(token), prefix: token.slice(0, 10), label: label.slice(0, 60) })
    .returning();
  return { token, record: row };
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export async function getUserFromSessionCookie(cookieHeader: string | null): Promise<UserRow | null> {
  const token = parseCookies(cookieHeader)[SESSION_COOKIE];
  if (!token || !token.startsWith('sess_')) return null;
  const db = getDb();
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0]?.user ?? null;
}

/** MCP / API bearer authentication: Authorization: Bearer tg_... */
export async function getUserFromBearer(authHeader: string | null): Promise<UserRow | null> {
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader ?? '');
  if (!match || !match[1].startsWith('tg_')) return null;
  const db = getDb();
  const rows = await db
    .select({ user: users })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, sha256(match[1])), isNull(apiTokens.revokedAt)))
    .limit(1);
  return rows[0]?.user ?? null;
}

/** Web routes accept the session cookie; eval/automation may use a bearer token instead. */
export async function getUserFromRequest(req: Request): Promise<UserRow | null> {
  const auth = req.headers.get('authorization');
  if (auth) return getUserFromBearer(auth);
  return getUserFromSessionCookie(req.headers.get('cookie'));
}

export async function revokeApiToken(userId: string, tokenId: string): Promise<boolean> {
  const rows = await getDb()
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning();
  return rows.length > 0;
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    address: u.address,
    city: u.city,
    diet: u.diet,
    allergens: u.allergens,
    budget: u.budget,
  };
}
