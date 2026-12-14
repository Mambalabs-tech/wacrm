import { supabaseAdmin } from '@/lib/automations/admin-client';
import { engineSendText } from '@/lib/flows/meta-send';
import { ACTIVE_VIEWING_STATUSES, type ViewingRow, type ViewingStatus } from './types';

async function schedulePostViewingFollowUp(db: DB, accountId: string, contactId: string, propertyId: string, viewingId: string) {
  try {
    const { data: settings } = await db.from('nurturing_settings').select('post_viewing_delay_hours, followups_enabled').eq('account_id', accountId).maybeSingle();
    if (settings && settings.followups_enabled === false) return;
    const hours = settings?.post_viewing_delay_hours ?? 2;
    const dueAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: existing } = await db.from('follow_ups').select('id').eq('account_id', accountId).eq('contact_id', contactId).eq('viewing_id', viewingId).eq('kind', 'after_viewing').gte('created_at', since).limit(1).maybeSingle();
    if (existing) return;
    await db.from('follow_ups').insert({ account_id: accountId, contact_id: contactId, property_id: propertyId, viewing_id: viewingId, kind: 'after_viewing', status: 'pending', due_at: dueAt, channel: 'whatsapp', ai_prompt_context: { reason: 'after_viewing' } });
  } catch (e) { console.error('[viewings] failed to schedule post-viewing follow-up', e); }
}

async function touchLeadForViewing(db: DB, accountId: string, contactId: string, status: ViewingStatus) {
  try {
    const patch: Record<string, unknown> = { last_interaction_at: new Date().toISOString() };
    if (status === 'requested' || status === 'confirmed' || status === 'rescheduled') patch.lead_status = 'viewing_scheduled';
    if (status === 'completed') patch.lead_status = 'interested';
    await db.from('contacts').update(patch).eq('account_id', accountId).eq('id', contactId);
  } catch (e) { console.error('[viewings] failed to update lead profile', e); }
}

type DB = ReturnType<typeof supabaseAdmin>;

export class ViewingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function asDate(value: string): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new ViewingError('Invalid scheduled_at date/time.');
  return d;
}

function assertFutureOrPresent(d: Date) {
  // allow a small grace for clock skew
  if (d.getTime() < Date.now() - 5 * 60 * 1000) {
    throw new ViewingError('Scheduled time must be in the future.');
  }
}

function overlap(aStart: Date, aDur: number, bStart: Date, bDur: number) {
  const aEnd = aStart.getTime() + aDur * 60000;
  const bEnd = bStart.getTime() + bDur * 60000;
  return aStart.getTime() < bEnd && bStart.getTime() < aEnd;
}

async function getProperty(db: DB, accountId: string, propertyId: string) {
  const { data, error } = await db
    .from('properties')
    .select('id, account_id, title, status, area, address')
    .eq('id', propertyId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  if (!data) throw new ViewingError('Property not found.', 404);
  return data;
}

async function getContact(db: DB, accountId: string, contactId: string) {
  const { data, error } = await db
    .from('contacts')
    .select('id, account_id, name, phone')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  if (!data) throw new ViewingError('Contact not found.', 404);
  return data;
}

async function assertAgentInAccount(db: DB, accountId: string, agentId: string) {
  const { data, error } = await db
    .from('profiles')
    .select('user_id, account_id, full_name')
    .eq('user_id', agentId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  if (!data) throw new ViewingError('Assigned agent not found in this account.', 400);
  return data;
}

async function findConflictingAgentViewing(
  db: DB,
  args: { accountId: string; agentId: string; scheduledAt: Date; durationMin: number; excludeId?: string },
) {
  const windowStart = new Date(args.scheduledAt.getTime() - 24 * 60 * 60000).toISOString();
  const windowEnd = new Date(args.scheduledAt.getTime() + 24 * 60 * 60000).toISOString();
  let q = db
    .from('viewings')
    .select('id, scheduled_at, duration_min, status')
    .eq('account_id', args.accountId)
    .eq('agent_id', args.agentId)
    .in('status', [...ACTIVE_VIEWING_STATUSES])
    .gte('scheduled_at', windowStart)
    .lte('scheduled_at', windowEnd);
  if (args.excludeId) q = q.neq('id', args.excludeId);
  const { data, error } = await q;
  if (error) throw new ViewingError(error.message, 500);
  return (data ?? []).find((v) => overlap(args.scheduledAt, args.durationMin, new Date(v.scheduled_at), v.duration_min ?? 30)) ?? null;
}

async function findDuplicateViewing(
  db: DB,
  args: { accountId: string; propertyId: string; contactId: string; scheduledAt: Date; excludeId?: string },
) {
  let q = db
    .from('viewings')
    .select('id, status')
    .eq('account_id', args.accountId)
    .eq('property_id', args.propertyId)
    .eq('contact_id', args.contactId)
    .eq('scheduled_at', args.scheduledAt.toISOString())
    .in('status', [...ACTIVE_VIEWING_STATUSES]);
  if (args.excludeId) q = q.neq('id', args.excludeId);
  const { data, error } = await q.limit(1).maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  return data;
}

async function logAction(db: DB, args: { accountId: string; viewingId: string; actorUserId?: string | null; action: string; details?: Record<string, unknown> }) {
  // Best-effort audit log into ai_tool_executions? No, wrong table. Use console + notification body; keep simple.
  console.info('[viewings] action', { ...args, at: new Date().toISOString() });
}

type ViewingDbRow = ViewingRow & { property_id: string; contact_id: string; agent_id: string | null };

async function enrichViewings(db: DB, accountId: string, rows: ViewingDbRow[]) {
  if (rows.length === 0) return rows;
  const propertyIds = [...new Set(rows.map((r) => r.property_id).filter(Boolean))];
  const contactIds = [...new Set(rows.map((r) => r.contact_id).filter(Boolean))];
  const agentIds = [...new Set(rows.map((r) => r.agent_id).filter(Boolean))];
  const [propsRes, contactsRes, agentsRes] = await Promise.all([
    propertyIds.length ? db.from('properties').select('id,title,area,address,price,currency,status,listing_type').eq('account_id', accountId).in('id', propertyIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    contactIds.length ? db.from('contacts').select('id,name,phone,email').eq('account_id', accountId).in('id', contactIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    agentIds.length ? db.from('profiles').select('user_id,full_name,email').eq('account_id', accountId).in('user_id', agentIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const propRows = ((propsRes as { data?: Record<string, unknown>[] | null }).data ?? []) as Array<Record<string, unknown> & { id: string }>;
  const contactRows = ((contactsRes as { data?: Record<string, unknown>[] | null }).data ?? []) as Array<Record<string, unknown> & { id: string }>;
  const agentRows = ((agentsRes as { data?: Record<string, unknown>[] | null }).data ?? []) as Array<Record<string, unknown> & { user_id: string }>;
  const props = new Map(propRows.map((p) => [p.id, p]));
  const contacts = new Map(contactRows.map((c) => [c.id, c]));
  const agents = new Map(agentRows.map((a) => [a.user_id, a]));
  return rows.map((r) => ({ ...r, property: props.get(r.property_id) ?? null, contact: contacts.get(r.contact_id) ?? null, agent: r.agent_id ? (agents.get(r.agent_id) ?? null) : null }));
}

export async function listViewingsForAccount(args: {
  accountId: string;
  status?: ViewingStatus;
  agentId?: string;
  propertyId?: string;
  contactId?: string;
  from?: string;
  to?: string;
  limit?: number;
}) {
  const db = supabaseAdmin();
  let q = db
    .from('viewings')
    .select('*')
    .eq('account_id', args.accountId)
    .order('scheduled_at', { ascending: true })
    .limit(Math.min(200, Math.max(1, args.limit ?? 100)));
  if (args.status) q = q.eq('status', args.status);
  if (args.agentId) q = q.eq('agent_id', args.agentId);
  if (args.propertyId) q = q.eq('property_id', args.propertyId);
  if (args.contactId) q = q.eq('contact_id', args.contactId);
  if (args.from) q = q.gte('scheduled_at', args.from);
  if (args.to) q = q.lte('scheduled_at', args.to);
  const { data, error } = await q;
  if (error) throw new ViewingError(error.message, 500);
  return enrichViewings(db, args.accountId, (data ?? []) as ViewingDbRow[]);
}

export async function getViewingForAccount(accountId: string, viewingId: string) {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('viewings')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', viewingId)
    .maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  if (!data) throw new ViewingError('Viewing not found.', 404);
  const rows = await enrichViewings(db, accountId, [data as ViewingDbRow]);
  return rows[0];
}

const DEFAULT_REMINDER_MINUTES = [1440, 60]; // 24h and 1h

async function scheduleReminders(db: DB, viewing: ViewingRow) {
  const rows = DEFAULT_REMINDER_MINUTES.map((minutes_before) => {
    const dueAt = new Date(new Date(viewing.scheduled_at).getTime() - minutes_before * 60000).toISOString();
    return {
      account_id: viewing.account_id,
      viewing_id: viewing.id,
      minutes_before,
      due_at: dueAt,
      status: new Date(dueAt).getTime() <= Date.now() ? 'skipped' : 'pending',
    };
  });
  const { error } = await db.from('viewing_reminders').upsert(rows, { onConflict: 'viewing_id,minutes_before', ignoreDuplicates: true });
  if (error) console.error('[viewings] schedule reminders failed:', error.message);
}

async function cancelPendingReminders(db: DB, viewingId: string) {
  await db.from('viewing_reminders').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('viewing_id', viewingId).in('status', ['pending', 'failed']);
}

async function refreshRemindersForViewing(db: DB, viewing: ViewingRow) {
  await cancelPendingReminders(db, viewing.id);
  if (['requested', 'confirmed', 'rescheduled'].includes(viewing.status)) {
    await scheduleReminders(db, viewing);
  }
}

function fmtWhen(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' });
}

async function getAgentRecipientIds(db: DB, accountId: string, assignedAgentId?: string | null) {
  if (assignedAgentId) return [assignedAgentId];
  const { data } = await db.from('profiles').select('user_id, account_role').eq('account_id', accountId).in('account_role', ['owner', 'admin']);
  return ((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id).filter(Boolean);
}

async function createInAppNotification(db: DB, args: { accountId: string; userId: string; type: 'viewing_requested'|'viewing_confirmed'|'viewing_rescheduled'|'viewing_cancelled'; title: string; body: string; contactId?: string | null; actorUserId?: string | null; dedupeKey?: string }) {
  // Dedupe: avoid duplicate unread notification with same type/body for same user in last 2 minutes.
  const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: existing } = await db.from('notifications')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('user_id', args.userId)
    .eq('type', args.type)
    .eq('body', args.body)
    .gte('created_at', since)
    .limit(1)
    .maybeSingle();
  if (existing) return;
  const { error } = await db.from('notifications').insert({
    account_id: args.accountId,
    user_id: args.userId,
    type: args.type,
    contact_id: args.contactId ?? null,
    actor_user_id: args.actorUserId ?? null,
    title: args.title,
    body: args.body,
  });
  if (error) console.error('[viewings] notification insert failed:', error.message);
}

async function notifyAgents(db: DB, args: { accountId: string; assignedAgentId?: string | null; contactId?: string | null; actorUserId?: string | null; type: 'viewing_requested'|'viewing_rescheduled'|'viewing_cancelled'; title: string; body: string }) {
  const recipients = await getAgentRecipientIds(db, args.accountId, args.assignedAgentId);
  for (const userId of recipients) {
    if (args.actorUserId && userId === args.actorUserId) continue;
    await createInAppNotification(db, { accountId: args.accountId, userId, type: args.type, title: args.title, body: args.body, contactId: args.contactId, actorUserId: args.actorUserId });
  }
}

async function findConversationForContact(db: DB, accountId: string, contactId: string) {
  const { data } = await db
    .from('conversations')
    .select('id, last_inbound_at, status')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return data as { id: string; last_inbound_at: string | null; status: string } | null;
}

function withinServiceWindow(lastInboundAt: string | null | undefined) {
  if (!lastInboundAt) return false;
  return Date.now() - new Date(lastInboundAt).getTime() <= 24 * 60 * 60 * 1000;
}

async function notifyCustomerWhatsApp(db: DB, args: { accountId: string; contactId: string; text: string }) {
  const convo = await findConversationForContact(db, args.accountId, args.contactId);
  if (!convo) {
    console.info('[viewings] no conversation for customer WhatsApp notification', { accountId: args.accountId, contactId: args.contactId });
    return { sent: false, reason: 'no_conversation' as const };
  }
  if (!withinServiceWindow(convo.last_inbound_at)) {
    console.info('[viewings] skipped customer WhatsApp notification outside 24h window', { conversationId: convo.id });
    return { sent: false, reason: 'outside_window' as const };
  }
  const { data: account } = await db.from('accounts').select('owner_user_id').eq('id', args.accountId).maybeSingle();
  const userId = (account as { owner_user_id?: string | null } | null)?.owner_user_id;
  if (!userId) return { sent: false, reason: 'no_sender' as const };
  try {
    await engineSendText({ accountId: args.accountId, userId, conversationId: convo.id, contactId: args.contactId, text: args.text });
    return { sent: true as const };
  } catch (err) {
    console.error('[viewings] customer WhatsApp notification failed:', err instanceof Error ? err.message : err);
    return { sent: false, reason: 'send_failed' as const };
  }
}

export async function createViewingRequest(args: {
  accountId: string;
  propertyId: string;
  contactId: string;
  scheduledAt: string;
  durationMin?: number;
  notes?: string | null;
  agentId?: string | null;
  createdBy?: string | null;
  status?: 'requested' | 'confirmed';
  actorUserId?: string | null;
  notifyCustomer?: boolean;
}) {
  const db = supabaseAdmin();
  const scheduledAt = asDate(args.scheduledAt);
  assertFutureOrPresent(scheduledAt);
  const durationMin = Math.min(480, Math.max(15, Math.floor(args.durationMin ?? 30)));
  const status = args.status ?? 'requested';

  const [property, contact] = await Promise.all([
    getProperty(db, args.accountId, args.propertyId),
    getContact(db, args.accountId, args.contactId),
  ]);

  if (property.status && !['available', 'reserved', 'rented', 'sold'].includes(property.status) && status === 'requested') {
    // still allow request creation, but caller should have checked
  }
  if (property.status === 'sold' || property.status === 'rented') {
    throw new ViewingError(`This property is currently ${property.status} and not available for viewing.`);
  }

  const agentId = args.agentId ?? null;
  if (agentId) {
    await assertAgentInAccount(db, args.accountId, agentId);
    const conflict = await findConflictingAgentViewing(db, { accountId: args.accountId, agentId, scheduledAt, durationMin });
    if (conflict) throw new ViewingError('This agent already has an overlapping appointment at that time.', 409);
  }

  const duplicate = await findDuplicateViewing(db, { accountId: args.accountId, propertyId: args.propertyId, contactId: args.contactId, scheduledAt });
  if (duplicate) throw new ViewingError('A viewing request for this property and time already exists.', 409);

  const { data, error } = await db.from('viewings').insert({
    account_id: args.accountId,
    property_id: args.propertyId,
    contact_id: args.contactId,
    agent_id: agentId,
    scheduled_at: scheduledAt.toISOString(),
    duration_min: durationMin,
    status,
    notes: args.notes?.slice(0, 1000) ?? null,
    created_by: args.createdBy ?? null,
  }).select('*').single();
  if (error) throw new ViewingError(error.message, 500);

  const viewing = data as ViewingRow;
  await scheduleReminders(db, viewing);
  await touchLeadForViewing(db, args.accountId, viewing.contact_id, viewing.status);
  await logAction(db, { accountId: args.accountId, viewingId: viewing.id, actorUserId: args.actorUserId ?? args.createdBy, action: 'created', details: { status } });

  const when = fmtWhen(viewing.scheduled_at);
  const who = contact.name || contact.phone || 'A customer';
  await notifyAgents(db, {
    accountId: args.accountId,
    assignedAgentId: agentId,
    contactId: args.contactId,
    actorUserId: args.actorUserId ?? null,
    type: 'viewing_requested',
    title: 'New viewing request',
    body: `${who} requested a viewing for "${property.title}" on ${when}.`,
  });

  if (args.notifyCustomer !== false) {
    const msg = status === 'confirmed'
      ? `Your viewing for "${property.title}" is confirmed for ${when}. If you need to change it, reply to this message.`
      : `We received your viewing request for "${property.title}" on ${when}. Our team will confirm the appointment shortly.`;
    await notifyCustomerWhatsApp(db, { accountId: args.accountId, contactId: args.contactId, text: msg });
  }

  return viewing;
}

async function getOwnedViewing(db: DB, accountId: string, viewingId: string): Promise<ViewingRow> {
  const { data, error } = await db.from('viewings').select('*').eq('account_id', accountId).eq('id', viewingId).maybeSingle();
  if (error) throw new ViewingError(error.message, 500);
  if (!data) throw new ViewingError('Viewing not found.', 404);
  return data as ViewingRow;
}

export async function updateViewing(args: {
  accountId: string;
  viewingId: string;
  actorUserId: string;
  action: 'confirm' | 'reschedule' | 'cancel' | 'complete' | 'no_show' | 'assign';
  scheduledAt?: string;
  durationMin?: number;
  agentId?: string | null;
  notes?: string | null;
  notifyCustomer?: boolean;
}) {
  const db = supabaseAdmin();
  const existing = await getOwnedViewing(db, args.accountId, args.viewingId);
  const patch: Partial<ViewingRow> & { updated_at: string } = { updated_at: new Date().toISOString() };
  let nextScheduled = new Date(existing.scheduled_at);
  let nextDuration = existing.duration_min ?? 30;
  let nextAgent = existing.agent_id;

  if (args.action === 'assign' || args.agentId !== undefined) {
    if (args.agentId === null) {
      nextAgent = null;
      patch.agent_id = null;
    } else if (args.agentId) {
      await assertAgentInAccount(db, args.accountId, args.agentId);
      nextAgent = args.agentId;
      patch.agent_id = args.agentId;
    }
  }

  if (args.action === 'reschedule') {
    if (!args.scheduledAt) throw new ViewingError('scheduled_at is required when rescheduling.');
    nextScheduled = asDate(args.scheduledAt);
    assertFutureOrPresent(nextScheduled);
    patch.scheduled_at = nextScheduled.toISOString();
    patch.status = 'rescheduled';
  }
  if (args.durationMin !== undefined) {
    nextDuration = Math.min(480, Math.max(15, Math.floor(args.durationMin)));
    patch.duration_min = nextDuration;
  }
  if (args.notes !== undefined) patch.notes = args.notes?.slice(0, 1000) ?? null;

  if (args.action === 'confirm') {
    if (existing.status === 'cancelled' || existing.status === 'completed') throw new ViewingError(`Cannot confirm a ${existing.status} viewing.`);
    patch.status = 'confirmed';
  }
  if (args.action === 'cancel') {
    if (existing.status === 'completed') throw new ViewingError('Cannot cancel a completed viewing.');
    patch.status = 'cancelled';
  }
  if (args.action === 'complete') {
    if (existing.status === 'cancelled') throw new ViewingError('Cannot complete a cancelled viewing.');
    patch.status = 'completed';
  }
  if (args.action === 'no_show') {
    if (existing.status === 'cancelled') throw new ViewingError('Cannot mark a cancelled viewing as no-show.');
    patch.status = 'no_show';
  }
  if (args.action === 'assign') {
    // keep status unless explicitly changed
  }

  // Conflict check when agent/time may conflict.
  if (nextAgent && (patch.scheduled_at || patch.agent_id !== undefined || patch.duration_min !== undefined || args.action === 'confirm' || args.action === 'reschedule')) {
    const conflict = await findConflictingAgentViewing(db, {
      accountId: args.accountId,
      agentId: nextAgent,
      scheduledAt: nextScheduled,
      durationMin: nextDuration,
      excludeId: existing.id,
    });
    if (conflict) throw new ViewingError('This agent already has an overlapping appointment at that time.', 409);
  }

  // Prevent duplicate active booking on reschedule.
  if (args.action === 'reschedule') {
    const duplicate = await findDuplicateViewing(db, { accountId: args.accountId, propertyId: existing.property_id, contactId: existing.contact_id, scheduledAt: nextScheduled, excludeId: existing.id });
    if (duplicate) throw new ViewingError('A viewing request for this property and time already exists.', 409);
  }

  const { data, error } = await db.from('viewings').update(patch).eq('account_id', args.accountId).eq('id', args.viewingId).select('*').single();
  if (error) throw new ViewingError(error.message, 500);
  const viewing = data as ViewingRow;
  await refreshRemindersForViewing(db, viewing);
  await touchLeadForViewing(db, args.accountId, viewing.contact_id, viewing.status);
  if (args.action === 'complete') {
    await schedulePostViewingFollowUp(db, args.accountId, viewing.contact_id, viewing.property_id, viewing.id);
  }
  await logAction(db, { accountId: args.accountId, viewingId: viewing.id, actorUserId: args.actorUserId, action: args.action, details: { from: existing.status, to: viewing.status, scheduled_at: viewing.scheduled_at } });

  const [property, contact] = await Promise.all([
    getProperty(db, args.accountId, viewing.property_id),
    getContact(db, args.accountId, viewing.contact_id),
  ]);
  const when = fmtWhen(viewing.scheduled_at);
  const who = contact.name || contact.phone || 'Customer';

  if (args.action === 'cancel') {
    await notifyAgents(db, { accountId: args.accountId, assignedAgentId: viewing.agent_id, contactId: viewing.contact_id, actorUserId: args.actorUserId, type: 'viewing_cancelled', title: 'Viewing cancelled', body: `${who}'s viewing for "${property.title}" on ${when} was cancelled.` });
  }
  if (args.action === 'reschedule') {
    await notifyAgents(db, { accountId: args.accountId, assignedAgentId: viewing.agent_id, contactId: viewing.contact_id, actorUserId: args.actorUserId, type: 'viewing_rescheduled', title: 'Viewing rescheduled', body: `${who}'s viewing for "${property.title}" was rescheduled to ${when}.` });
  }

  if (args.notifyCustomer !== false) {
    if (args.action === 'confirm') {
      await notifyCustomerWhatsApp(db, { accountId: args.accountId, contactId: viewing.contact_id, text: `Your viewing for "${property.title}" is confirmed for ${when}. If you need to change it, reply to this message.` });
      // also notify assigned agent? not required; agent did it
      if (viewing.agent_id && viewing.agent_id !== args.actorUserId) {
        await createInAppNotification(db, { accountId: args.accountId, userId: viewing.agent_id, type: 'viewing_confirmed', title: 'Viewing confirmed', body: `"${property.title}" viewing for ${who} was confirmed for ${when}.`, contactId: viewing.contact_id, actorUserId: args.actorUserId });
      }
    }
    if (args.action === 'reschedule') {
      await notifyCustomerWhatsApp(db, { accountId: args.accountId, contactId: viewing.contact_id, text: `Your viewing for "${property.title}" has been rescheduled to ${when}. If this time does not work, reply to this message.` });
    }
    if (args.action === 'cancel') {
      await notifyCustomerWhatsApp(db, { accountId: args.accountId, contactId: viewing.contact_id, text: `Your viewing for "${property.title}" scheduled for ${when} has been cancelled. Reply if you'd like to book another time.` });
    }
  }

  return viewing;
}

export async function checkViewingAvailability(args: {
  accountId: string;
  agentId?: string | null;
  scheduledAt: string;
  durationMin?: number;
  excludeId?: string;
}) {
  const db = supabaseAdmin();
  const scheduledAt = asDate(args.scheduledAt);
  assertFutureOrPresent(scheduledAt);
  const durationMin = Math.min(480, Math.max(15, Math.floor(args.durationMin ?? 30)));
  if (!args.agentId) {
    return { available: true, conflict: null as null, checkedAgent: false };
  }
  await assertAgentInAccount(db, args.accountId, args.agentId);
  const conflict = await findConflictingAgentViewing(db, {
    accountId: args.accountId,
    agentId: args.agentId,
    scheduledAt,
    durationMin,
    excludeId: args.excludeId,
  });
  return { available: !conflict, conflict, checkedAgent: true };
}

export async function processDueViewingReminders(limit = 50) {
  const db = supabaseAdmin();
  const now = new Date().toISOString();
  const { data: due, error } = await db
    .from('viewing_reminders')
    .select('*, viewing:viewings(*, property:properties(id,title,area,address), contact:contacts(id,name,phone))')
    .eq('status', 'pending')
    .lte('due_at', now)
    .order('due_at', { ascending: true })
    .limit(limit);
  if (error) throw new ViewingError(error.message, 500);

  let processed = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of (due ?? []) as Array<{
    id: string; account_id: string; viewing_id: string; minutes_before: number; due_at: string; status: string; attempts?: number;
    viewing?: (ViewingRow & { property?: { title?: string | null } | null; contact?: { id?: string; name?: string | null; phone?: string | null } | null }) | null;
  }>) {
    // Claim
    const { data: claim } = await db.from('viewing_reminders')
      .update({ status: 'processing', attempts: (row.attempts ?? 0) + 1, updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (!claim) continue;
    processed++;

    const viewing = row.viewing;
    if (!viewing || !['requested', 'confirmed', 'rescheduled'].includes(viewing.status)) {
      await db.from('viewing_reminders').update({ status: 'skipped', last_error: 'Viewing no longer active', updated_at: new Date().toISOString() }).eq('id', row.id);
      skipped++;
      continue;
    }
    // Don't send reminders for past viewings.
    if (new Date(viewing.scheduled_at).getTime() < Date.now() - 10 * 60 * 1000) {
      await db.from('viewing_reminders').update({ status: 'skipped', last_error: 'Viewing time passed', updated_at: new Date().toISOString() }).eq('id', row.id);
      skipped++;
      continue;
    }

    const propTitle = viewing.property?.title || 'your property viewing';
    const when = fmtWhen(viewing.scheduled_at);
    const text = `Reminder: your viewing for "${propTitle}" is scheduled for ${when}. Reply if you need to reschedule.`;
    const result = await notifyCustomerWhatsApp(db, { accountId: row.account_id, contactId: viewing.contact_id, text });

    if (result.sent) {
      await db.from('viewing_reminders').update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', row.id);
      sent++;
    } else {
      const reason = result.reason === 'outside_window' ? 'Outside 24h WhatsApp window' : result.reason === 'no_conversation' ? 'No conversation found' : 'WhatsApp send failed';
      // outside window/no conversation => skip (not retryable by default); send_failed => failed for retry
      if (result.reason === 'send_failed' && (row.attempts ?? 0) < 3) {
        await db.from('viewing_reminders').update({ status: 'pending', last_error: reason, updated_at: new Date().toISOString() }).eq('id', row.id);
        failed++;
      } else {
        await db.from('viewing_reminders').update({ status: result.reason === 'send_failed' ? 'failed' : 'skipped', last_error: reason, updated_at: new Date().toISOString() }).eq('id', row.id);
        if (result.reason === 'send_failed') failed++; else skipped++;
      }
    }
  }

  return { processed, sent, skipped, failed };
}
