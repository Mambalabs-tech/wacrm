import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { createFollowUp } from '@/lib/nurturing/service';

function bad(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }

export async function PATCH(request: Request) {
  let ctx; try { ctx = await requireRole('agent'); } catch (err) { return toErrorResponse(err); }
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.contact_id !== 'string') return bad('contact_id is required.');
  const contactId = body.contact_id;
  const patch: Record<string, unknown> = {};
  const allowed = ['lead_status','preferred_location','budget_min','budget_max','preferred_listing_type','preferred_property_type','preferred_bedrooms','preferred_bathrooms','timeline','preferred_contact_method','marketing_opt_in','lead_notes','next_follow_up_at'] as const;
  for (const k of allowed) {
    if (k in body) patch[k] = body[k] === '' ? null : body[k];
  }
  if ('preferred_amenities' in body && Array.isArray(body.preferred_amenities)) patch.preferred_amenities = body.preferred_amenities.filter((x): x is string => typeof x === 'string');
  if (Object.keys(patch).length === 0) return bad('No fields to update.');
  patch.updated_at = new Date().toISOString();
  const db = supabaseAdmin();
  const { data, error } = await db.from('contacts').update(patch).eq('account_id', ctx.accountId).eq('id', contactId).select('*').single();
  if (error) return bad(error.message, 500);

  // If marked interested, schedule an interested follow-up (configurable by settings/default 24h).
  if (patch.lead_status === 'interested') {
    const { data: settings } = await db.from('nurturing_settings').select('interested_delay_hours, followups_enabled').eq('account_id', ctx.accountId).maybeSingle();
    if (settings?.followups_enabled !== false) {
      const hours = settings?.interested_delay_hours ?? 24;
      await createFollowUp({ accountId: ctx.accountId, contactId, kind: 'interested', dueAt: new Date(Date.now() + hours * 3600 * 1000).toISOString(), createdBy: ctx.userId, aiPromptContext: { reason: 'lead_marked_interested' } }).catch(() => {});
    }
  }
  return NextResponse.json({ contact: data });
}
