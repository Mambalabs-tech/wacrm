import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { processDueViewingReminders } from '@/lib/viewings/service';

/**
 * Process due viewing reminders.
 * Secure: requires x-cron-secret matching VIEWINGS_CRON_SECRET or AUTOMATION_CRON_SECRET.
 * Idempotent: reminders are claimed (pending -> processing) before send.
 */
export async function GET(request: Request) {
  const expected = process.env.VIEWINGS_CRON_SECRET || process.env.AUTOMATION_CRON_SECRET || process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }
  const supplied = request.headers.get('x-cron-secret') ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i,'') ?? '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await processDueViewingReminders(50);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[viewings] cron failed:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
