import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { getViewingForAccount, updateViewing, ViewingError } from '@/lib/viewings/service';

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { accountId } = await getCurrentAccount();
    const { id } = await params;
    const viewing = await getViewingForAccount(accountId, id);
    return NextResponse.json({ viewing });
  } catch (err) {
    if (err instanceof ViewingError) return bad(err.message, err.status);
    return toErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let ctx;
  try {
    ctx = await requireRole('agent');
  } catch (err) {
    return toErrorResponse(err);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return bad('Invalid JSON body.');
  const b = body as Record<string, unknown>;
  const action = b.action;
  const allowed = ['confirm', 'reschedule', 'cancel', 'complete', 'no_show', 'assign'] as const;
  type Action = typeof allowed[number];
  if (typeof action !== 'string' || !allowed.includes(action as Action)) {
    return bad('Invalid action.');
  }
  try {
    const { id } = await params;
    const viewing = await updateViewing({
      accountId: ctx.accountId,
      viewingId: id,
      actorUserId: ctx.userId,
      action: action as Action,
      scheduledAt: typeof b.scheduled_at === 'string' ? b.scheduled_at : undefined,
      durationMin: typeof b.duration_min === 'number' ? b.duration_min : undefined,
      agentId: b.agent_id === null ? null : typeof b.agent_id === 'string' ? b.agent_id : undefined,
      notes: typeof b.notes === 'string' ? b.notes : b.notes === null ? null : undefined,
      notifyCustomer: b.notify_customer !== false,
    });
    return NextResponse.json({ viewing });
  } catch (err) {
    if (err instanceof ViewingError) return bad(err.message, err.status);
    console.error('[viewings] update failed:', err);
    return bad('Failed to update viewing.', 500);
  }
}
