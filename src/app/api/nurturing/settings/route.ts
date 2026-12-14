import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { getNurturingSettings, upsertNurturingSettings, NurturingError } from '@/lib/nurturing/service';

function bad(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount();
    const settings = await getNurturingSettings(accountId);
    return NextResponse.json({ settings });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  let ctx; try { ctx = await requireRole('admin'); } catch (err) { return toErrorResponse(err); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return bad('Invalid JSON body.');
  try {
    const settings = await upsertNurturingSettings(ctx.accountId, {
      followups_enabled: typeof body.followups_enabled === 'boolean' ? body.followups_enabled : undefined,
      inactive_days: typeof body.inactive_days === 'number' ? body.inactive_days : undefined,
      new_enquiry_delay_hours: typeof body.new_enquiry_delay_hours === 'number' ? body.new_enquiry_delay_hours : undefined,
      interested_delay_hours: typeof body.interested_delay_hours === 'number' ? body.interested_delay_hours : undefined,
      post_viewing_delay_hours: typeof body.post_viewing_delay_hours === 'number' ? body.post_viewing_delay_hours : undefined,
      max_followups_per_contact_per_week: typeof body.max_followups_per_contact_per_week === 'number' ? body.max_followups_per_contact_per_week : undefined,
      tone: body.tone === 'professional' || body.tone === 'friendly' || body.tone === 'casual' ? body.tone : undefined,
    });
    return NextResponse.json({ settings });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return bad('Failed to update settings.', 500);
  }
}
