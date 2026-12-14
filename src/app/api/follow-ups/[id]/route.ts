import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { updateFollowUpAction, NurturingError } from '@/lib/nurturing/service';

function bad(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx; try { ctx = await requireRole('agent'); } catch (err) { return toErrorResponse(err); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const action = body?.action;
  if (action !== 'cancel' && action !== 'complete' && action !== 'reschedule') return bad('Invalid action.');
  try {
    const { id } = await params;
    const followUp = await updateFollowUpAction({ accountId: ctx.accountId, id, action, dueAt: typeof body?.due_at === 'string' ? body.due_at : undefined, actorUserId: ctx.userId });
    return NextResponse.json({ followUp });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return bad('Failed to update follow-up.', 500);
  }
}
