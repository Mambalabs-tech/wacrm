import { NextResponse } from 'next/server';
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { createFollowUp, listFollowUps, NurturingError } from '@/lib/nurturing/service';
import type { FollowUpKind, FollowUpStatus } from '@/lib/nurturing/types';

function bad(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount();
    const url = new URL(request.url);
    const status = url.searchParams.get('status') as FollowUpStatus | null;
    const kind = url.searchParams.get('kind') as FollowUpKind | null;
    const overdue = url.searchParams.get('overdue') === 'true';
    const rows = await listFollowUps({ accountId, status: status ?? undefined, kind: kind ?? undefined, contactId: url.searchParams.get('contact_id') ?? undefined, overdue });
    return NextResponse.json({ followUps: rows });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  let ctx; try { ctx = await requireRole('agent'); } catch (err) { return toErrorResponse(err); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return bad('Invalid JSON body.');
  const contactId = typeof body.contact_id === 'string' ? body.contact_id : '';
  const dueAt = typeof body.due_at === 'string' ? body.due_at : '';
  const kind = (typeof body.kind === 'string' ? body.kind : 'manual') as FollowUpKind;
  if (!contactId || !dueAt) return bad('contact_id and due_at are required.');
  try {
    const result = await createFollowUp({ accountId: ctx.accountId, contactId, dueAt, kind, propertyId: typeof body.property_id === 'string' ? body.property_id : null, viewingId: typeof body.viewing_id === 'string' ? body.viewing_id : null, assignedAgentId: typeof body.assigned_agent_id === 'string' ? body.assigned_agent_id : null, createdBy: ctx.userId, messageTemplate: typeof body.message_template === 'string' ? body.message_template : null, force: true });
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (err) {
    if (err instanceof NurturingError) return bad(err.message, err.status);
    return bad('Failed to create follow-up.', 500);
  }
}
