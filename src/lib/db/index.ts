import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

/**
 * One lazily created postgres.js pool per server process.
 * `prepare: false` is required for Neon's transaction pooler (PgBouncer).
 */
const globalForDb = globalThis as unknown as {
  __twiggySql?: ReturnType<typeof postgres>;
  __twiggyDb?: ReturnType<typeof drizzle<typeof schema>>;
};

export function connectionString(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  // postgres.js does not support channel_binding; Neon does not require it.
  return url.replace(/[?&]channel_binding=require/, '');
}

export function getSql() {
  if (!globalForDb.__twiggySql) {
    globalForDb.__twiggySql = postgres(connectionString(), {
      ssl: 'require',
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
    });
  }
  return globalForDb.__twiggySql;
}

export function getDb() {
  if (!globalForDb.__twiggyDb) {
    globalForDb.__twiggyDb = drizzle(getSql(), { schema });
  }
  return globalForDb.__twiggyDb;
}

export type Db = ReturnType<typeof getDb>;
