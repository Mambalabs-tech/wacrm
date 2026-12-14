import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { processDueFollowUps, runSavedSearchMatches, scheduleInactiveLeadFollowUps, scheduleNewInquiryFollowUps } from '@/lib/nurturing/service';

export async function GET(request: Request) {
  const expected = process.env.NURTURING_CRON_SECRET || process.env.AUTOMATION_CRON_SECRET || process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  const supplied = request.headers.get('x-cron-secret') ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i,'') ?? '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const newInquiries = await scheduleNewInquiryFollowUps(100);
    const inactive = await scheduleInactiveLeadFollowUps(100);
    const matches = await runSavedSearchMatches(50);
    const followUps = await processDueFollowUps(50);
    return NextResponse.json({ ok: true, newInquiries, inactive, matches, followUps });
  } catch (err) {
    console.error('[nurturing] cron failed:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
