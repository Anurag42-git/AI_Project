import { NextResponse } from 'next/server';
import { getSql } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const sql = getSql();
    const rows = await sql`select 1 as ok`;
    return NextResponse.json({
      ok: true,
      service: 'twiggy-genie',
      db: rows[0]?.ok === 1 ? 'connected' : 'unknown',
      time: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, service: 'twiggy-genie', db: 'error', message: (err as Error).message },
      { status: 500 },
    );
  }
}
