import { supabaseAdmin } from '@/lib/automations/admin-client';
import { engineSendText } from '@/lib/flows/meta-send';
import { generateReply } from '@/lib/ai/generate';
import { loadAiConfig } from '@/lib/ai/config';
import type { ChatMessage } from '@/lib/ai/types';
import type { FollowUpKind, FollowUpStatus } from './types';

type DB = ReturnType<typeof supabaseAdmin>;

export class NurturingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message); this.status = status;
  }
}

function nowIso() { return new Date().toISOString(); }

function withinServiceWindow(lastInboundAt: string | null | undefined) {
  if (!lastInboundAt) return false;
  return Date.now() - new Date(lastInboundAt).getTime() <= 24 * 60 * 60 * 1000;
}

async function getSettings(db: DB, accountId: string) {
  const { data } = await db.from('nurturing_settings').select('*').eq('account_id', accountId).maybeSingle();
  return {
    followups_enabled: data?.followups_enabled ?? true,
    inactive_days: data?.inactive_days ?? 14,
    new_enquiry_delay_hours: data?.new_enquiry_delay_hours ?? 2,
    interested_delay_hours: data?.interested_delay_hours ?? 24,
    post_viewing_delay_hours: data?.post_viewing_delay_hours ?? 2,
    max_followups_per_contact_per_week: data?.max_followups_per_contact_per_week ?? 2,
    tone: (data?.tone ?? 'professional') as 'professional'|'friendly'|'casual',
  };
}

async function logActivity(db: DB, args: { accountId: string; contactId: string; kind: string; title: string; body?: string | null; propertyId?: string | null; viewingId?: string | null; followUpId?: string | null; actorUserId?: string | null; metadata?: Record<string, unknown> }) {
  await db.from('lead_activities').insert({
    account_id: args.accountId,
    contact_id: args.contactId,
    property_id: args.propertyId ?? null,
    viewing_id: args.viewingId ?? null,
    follow_up_id: args.followUpId ?? null,
    actor_user_id: args.actorUserId ?? null,
    kind: args.kind,
    title: args.title,
    body: args.body ?? null,
    metadata: args.metadata ?? {},
  });
}

async function getContact(db: DB, accountId: string, contactId: string) {
  const { data, error } = await db.from('contacts').select('*').eq('account_id', accountId).eq('id', contactId).maybeSingle();
  if (error) throw new NurturingError(error.message, 500);
  if (!data) throw new NurturingError('Contact not found.', 404);
  return data as unknown as { [k: string]: unknown; name?: string|null; phone?: string|null; lead_status?: string|null; preferred_location?: string|null; budget_min?: unknown; budget_max?: unknown; marketing_opt_in?: boolean|null; marketing_opted_out_at?: string|null };
}

async function findConversationForContact(db: DB, accountId: string, contactId: string) {
  const { data } = await db.from('conversations').select('id,last_inbound_at,status').eq('account_id', accountId).eq('contact_id', contactId).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  return data as { id: string; last_inbound_at: string | null; status: string } | null;
}

async function hasRecentDuplicate(db: DB, args: { accountId: string; contactId: string; kind: FollowUpKind; propertyId?: string | null; viewingId?: string | null; sinceHours?: number }) {
  const since = new Date(Date.now() - (args.sinceHours ?? 24) * 3600 * 1000).toISOString();
  let q = db.from('follow_ups').select('id').eq('account_id', args.accountId).eq('contact_id', args.contactId).eq('kind', args.kind).gte('created_at', since).in('status', ['pending','processing','sent','completed']);
  if (args.propertyId) q = q.eq('property_id', args.propertyId);
  if (args.viewingId) q = q.eq('viewing_id', args.viewingId);
  const { data } = await q.limit(1).maybeSingle();
  return !!data;
}

async function weeklySentCount(db: DB, accountId: string, contactId: string) {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const { count } = await db.from('follow_ups').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'sent').gte('sent_at', since);
  return count ?? 0;
}

export async function upsertNurturingSettings(accountId: string, patch: Partial<{ followups_enabled: boolean; inactive_days: number; new_enquiry_delay_hours: number; interested_delay_hours: number; post_viewing_delay_hours: number; max_followups_per_contact_per_week: number; tone: 'professional'|'friendly'|'casual' }>) {
  const db = supabaseAdmin();
  const { data, error } = await db.from('nurturing_settings').upsert({ account_id: accountId, ...patch, updated_at: nowIso() }, { onConflict: 'account_id' }).select('*').single();
  if (error) throw new NurturingError(error.message, 500);
  return data;
}

export async function getNurturingSettings(accountId: string) {
  const db = supabaseAdmin();
  const settings = await getSettings(db, accountId);
  return settings;
}

export async function createFollowUp(args: { accountId: string; contactId: string; kind: FollowUpKind; dueAt: string; propertyId?: string | null; viewingId?: string | null; assignedAgentId?: string | null; createdBy?: string | null; messageTemplate?: string | null; aiPromptContext?: Record<string, unknown>; force?: boolean }) {
  const db = supabaseAdmin();
  await getContact(db, args.accountId, args.contactId);
  const due = new Date(args.dueAt);
  if (Number.isNaN(due.getTime())) throw new NurturingError('Invalid due_at.');
  if (!args.force && await hasRecentDuplicate(db, { accountId: args.accountId, contactId: args.contactId, kind: args.kind, propertyId: args.propertyId, viewingId: args.viewingId, sinceHours: args.kind === 'inactive' ? 24 * 7 : 24 })) {
    return { created: false as const, reason: 'duplicate' as const };
  }
  const { data, error } = await db.from('follow_ups').insert({
    account_id: args.accountId,
    contact_id: args.contactId,
    property_id: args.propertyId ?? null,
    viewing_id: args.viewingId ?? null,
    assigned_agent_id: args.assignedAgentId ?? null,
    kind: args.kind,
    status: 'pending',
    due_at: due.toISOString(),
    channel: 'whatsapp',
    message_template: args.messageTemplate ?? null,
    ai_prompt_context: args.aiPromptContext ?? {},
    created_by: args.createdBy ?? null,
  }).select('*').single();
  if (error) throw new NurturingError(error.message, 500);
  await logActivity(db, { accountId: args.accountId, contactId: args.contactId, kind: 'follow_up_scheduled', title: 'Follow-up scheduled', body: `${args.kind} follow-up scheduled for ${due.toLocaleString()}.`, propertyId: args.propertyId, viewingId: args.viewingId, followUpId: data.id, actorUserId: args.createdBy ?? null, metadata: { kind: args.kind } });
  return { created: true as const, followUp: data };
}

export async function listFollowUps(args: { accountId: string; status?: FollowUpStatus; kind?: FollowUpKind; contactId?: string; overdue?: boolean; limit?: number }) {
  const db = supabaseAdmin();
  let q = db.from('follow_ups').select('*, contact:contacts(id,name,phone,lead_status,marketing_opt_in,marketing_opted_out_at), property:properties(id,title,area,status,price,currency)').eq('account_id', args.accountId).order('due_at', { ascending: true }).limit(Math.min(200, Math.max(1, args.limit ?? 100)));
  if (args.status) q = q.eq('status', args.status);
  if (args.kind) q = q.eq('kind', args.kind);
  if (args.contactId) q = q.eq('contact_id', args.contactId);
  if (args.overdue) q = q.lt('due_at', nowIso()).eq('status', 'pending');
  const { data, error } = await q;
  if (error) throw new NurturingError(error.message, 500);
  return data ?? [];
}

export async function updateFollowUpAction(args: { accountId: string; id: string; action: 'cancel'|'complete'|'reschedule'; dueAt?: string; actorUserId?: string | null }) {
  const db = supabaseAdmin();
  const { data: existing, error: exErr } = await db.from('follow_ups').select('*').eq('account_id', args.accountId).eq('id', args.id).maybeSingle();
  if (exErr) throw new NurturingError(exErr.message, 500);
  if (!existing) throw new NurturingError('Follow-up not found.', 404);
  const patch: Record<string, unknown> = { updated_at: nowIso() };
  if (args.action === 'cancel') { patch.status = 'cancelled'; }
  if (args.action === 'complete') { patch.status = 'completed'; patch.completed_at = nowIso(); }
  if (args.action === 'reschedule') {
    if (!args.dueAt) throw new NurturingError('due_at is required.');
    const due = new Date(args.dueAt); if (Number.isNaN(due.getTime())) throw new NurturingError('Invalid due_at.');
    patch.status = 'pending'; patch.due_at = due.toISOString(); patch.last_error = null;
  }
  const { data, error } = await db.from('follow_ups').update(patch).eq('account_id', args.accountId).eq('id', args.id).select('*').single();
  if (error) throw new NurturingError(error.message, 500);
  await logActivity(db, { accountId: args.accountId, contactId: existing.contact_id, kind: 'follow_up_updated', title: `Follow-up ${args.action}`, body: `Follow-up was ${args.action}d.`, followUpId: existing.id, actorUserId: args.actorUserId ?? null });
  return data;
}

type ContactLike = { name?: string | null; phone?: string | null; lead_status?: string | null; preferred_location?: string | null; budget_min?: unknown; budget_max?: unknown; marketing_opt_in?: boolean | null; marketing_opted_out_at?: string | null } | null | undefined;
type PropertyLike = { title?: string | null; area?: string | null; price?: unknown; currency?: string | null; status?: string | null } | null | undefined;

function fallbackFollowUpMessage(kind: FollowUpKind, contact: ContactLike, property: PropertyLike) {
  const name = contact?.name ? ` ${contact.name}` : '';
  const prop = property?.title ? ` about "${property.title}"` : '';
  switch (kind) {
    case 'new_enquiry': return `Hi${name}, thanks for reaching out. I'm here to help you find the right property${prop}. Would you like to share your preferred location and budget?`;
    case 'interested': return `Hi${name}, just checking in${prop}. Would you like more details or to schedule a viewing?`;
    case 'after_viewing': return `Hi${name}, thanks for viewing${prop}. How did you find it, and would you like help exploring similar options?`;
    case 'inactive': return `Hi${name}, we still have options that may match what you're looking for. Would you like me to share current listings${prop ? '' : ' in your preferred area'}?`;
    case 'property_match': return `Hi${name}, a property matching your preferences is available${prop}. Reply if you'd like more details or to book a viewing.`;
    default: return `Hi${name}, just following up${prop}. Let me know how I can assist you.`;
  }
}

async function generateFollowUpMessage(args: { accountId: string; kind: FollowUpKind; contact: ContactLike; property: PropertyLike; tone: string; context?: Record<string, unknown> }) {
  const db = supabaseAdmin();
  const config = await loadAiConfig(db, args.accountId);
  if (!config || !config.isActive) return { text: fallbackFollowUpMessage(args.kind, args.contact, args.property), ai: false };
  try {
    const messages: ChatMessage[] = [
      { role: 'user', content: `Write a short WhatsApp follow-up message. Kind: ${args.kind}. Tone: ${args.tone}. Customer name: ${args.contact?.name ?? 'customer'}. Lead status: ${args.contact?.lead_status ?? 'unknown'}. Preferred location: ${args.contact?.preferred_location ?? ''}. Budget: ${args.contact?.budget_min ?? ''}-${args.contact?.budget_max ?? ''}. Property: ${args.property?.title ?? ''} ${args.property?.area ?? ''} ${args.property?.price ?? ''} ${args.property?.currency ?? ''}. Context: ${JSON.stringify(args.context ?? {})}. Rules: do not invent property availability/prices/features; keep it natural, professional, conversational; include a clear question; no emojis unless natural; max 60 words.` },
    ];
    const result = await generateReply({ config, systemPrompt: 'You write concise WhatsApp follow-up messages for a real estate agency. Never invent facts. Never mention internal systems.', messages });
    const text = (result.text || '').trim();
    if (!text) return { text: fallbackFollowUpMessage(args.kind, args.contact, args.property), ai: false };
    return { text: text.slice(0, 1000), ai: true };
  } catch {
    return { text: fallbackFollowUpMessage(args.kind, args.contact, args.property), ai: false };
  }
}

async function sendWhatsAppToContact(db: DB, accountId: string, contactId: string, text: string) {
  const convo = await findConversationForContact(db, accountId, contactId);
  if (!convo) return { sent: false, reason: 'no_conversation' as const };
  if (!withinServiceWindow(convo.last_inbound_at)) return { sent: false, reason: 'outside_window' as const };
  const { data: account } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle();
  const userId = (account as { owner_user_id?: string | null } | null)?.owner_user_id;
  if (!userId) return { sent: false, reason: 'no_sender' as const };
  try {
    await engineSendText({ accountId, userId, conversationId: convo.id, contactId, text });
    return { sent: true as const };
  } catch (err) {
    console.error('[nurturing] whatsapp send failed', err);
    return { sent: false, reason: 'send_failed' as const };
  }
}

export async function processDueFollowUps(limit = 50) {
  const db = supabaseAdmin();
  const { data: due, error } = await db.from('follow_ups').select('*, contact:contacts(*), property:properties(id,title,area,status,price,currency,listing_type)').eq('status', 'pending').lte('due_at', nowIso()).order('due_at', { ascending: true }).limit(limit);
  if (error) throw new NurturingError(error.message, 500);
  let processed = 0, sent = 0, skipped = 0, failed = 0;
  for (const row of (due ?? []) as Array<Record<string, unknown> & { id: string; account_id: string; contact_id: string; kind: FollowUpKind; status: string; attempts?: number; property_id?: string | null; viewing_id?: string | null; ai_prompt_context?: Record<string, unknown>; contact?: Record<string, unknown> | null; property?: Record<string, unknown> | null }>) {
    const { data: claim } = await db.from('follow_ups').update({ status: 'processing', attempts: (row.attempts ?? 0) + 1, updated_at: nowIso() }).eq('id', row.id).eq('status', 'pending').select('id').maybeSingle();
    if (!claim) continue;
    processed++;
    const settings = await getSettings(db, row.account_id);
    const contact = row.contact;
    if (!contact) { await db.from('follow_ups').update({ status: 'skipped', last_error: 'Contact missing', updated_at: nowIso() }).eq('id', row.id); skipped++; continue; }
    if (contact.marketing_opted_out_at && (row.kind === 'property_match' || row.kind === 'inactive' || row.kind === 'interested')) {
      await db.from('follow_ups').update({ status: 'skipped', last_error: 'Contact opted out of marketing/promotional messages', updated_at: nowIso() }).eq('id', row.id); skipped++; continue;
    }
    if (row.kind === 'property_match' && !contact.marketing_opt_in) {
      await db.from('follow_ups').update({ status: 'skipped', last_error: 'Missing marketing consent', updated_at: nowIso() }).eq('id', row.id); skipped++; continue;
    }
    const weekly = await weeklySentCount(db, row.account_id, row.contact_id);
    if (weekly >= settings.max_followups_per_contact_per_week) {
      await db.from('follow_ups').update({ status: 'skipped', last_error: 'Weekly follow-up limit reached', updated_at: nowIso() }).eq('id', row.id); skipped++; continue;
    }
    const msg = await generateFollowUpMessage({ accountId: row.account_id, kind: row.kind, contact, property: row.property, tone: settings.tone, context: row.ai_prompt_context ?? {} });
    const result = await sendWhatsAppToContact(db, row.account_id, row.contact_id, msg.text);
    if (result.sent) {
      await db.from('follow_ups').update({ status: 'sent', sent_at: nowIso(), generated_message: msg.text, last_error: null, updated_at: nowIso() }).eq('id', row.id);
      await db.from('contacts').update({ last_interaction_at: nowIso(), next_follow_up_at: null, lead_status: contact.lead_status === 'new' ? 'contacted' : contact.lead_status }).eq('id', row.contact_id).eq('account_id', row.account_id);
      await logActivity(db, { accountId: row.account_id, contactId: row.contact_id, kind: 'follow_up_sent', title: 'Follow-up sent', body: msg.text, propertyId: row.property_id, viewingId: row.viewing_id, followUpId: row.id, metadata: { kind: row.kind, ai: msg.ai } });
      sent++;
    } else {
      const reason = result.reason === 'outside_window' ? 'Outside 24h WhatsApp window (template required)' : result.reason === 'no_conversation' ? 'No conversation found' : result.reason === 'no_sender' ? 'No sender configured' : 'WhatsApp send failed';
      if (result.reason === 'send_failed' && (row.attempts ?? 0) < 3) {
        await db.from('follow_ups').update({ status: 'pending', last_error: reason, generated_message: msg.text, updated_at: nowIso() }).eq('id', row.id);
        failed++;
      } else {
        await db.from('follow_ups').update({ status: result.reason === 'send_failed' ? 'failed' : 'skipped', last_error: reason, generated_message: msg.text, updated_at: nowIso() }).eq('id', row.id);
        if (result.reason === 'send_failed') failed++; else skipped++;
      }
    }
  }
  return { processed, sent, skipped, failed };
}

function normalizeText(v: unknown) { return typeof v === 'string' ? v.trim().toLowerCase() : ''; }

export async function createSavedSearch(args: { accountId: string; contactId: string; name?: string; location?: string; listingType?: 'rent'|'sale'; propertyType?: string; minPrice?: number; maxPrice?: number; bedrooms?: number; bathrooms?: number; amenities?: string[]; marketingConsent?: boolean; createdBy?: string | null }) {
  const db = supabaseAdmin();
  await getContact(db, args.accountId, args.contactId);
  const { data, error } = await db.from('saved_searches').insert({
    account_id: args.accountId,
    contact_id: args.contactId,
    name: args.name ?? null,
    location: args.location ?? null,
    listing_type: args.listingType ?? null,
    property_type: args.propertyType ?? null,
    min_price: args.minPrice ?? null,
    max_price: args.maxPrice ?? null,
    bedrooms: args.bedrooms ?? null,
    bathrooms: args.bathrooms ?? null,
    amenities: args.amenities ?? [],
    marketing_consent: !!args.marketingConsent,
    created_by: args.createdBy ?? null,
  }).select('*').single();
  if (error) throw new NurturingError(error.message, 500);
  return data;
}

export async function listSavedSearches(accountId: string, contactId?: string) {
  const db = supabaseAdmin();
  let q = db.from('saved_searches').select('*, contact:contacts(id,name,phone,marketing_opt_in,marketing_opted_out_at,lead_status)').eq('account_id', accountId).order('created_at', { ascending: false }).limit(200);
  if (contactId) q = q.eq('contact_id', contactId);
  const { data, error } = await q;
  if (error) throw new NurturingError(error.message, 500);
  return data ?? [];
}

export async function runSavedSearchMatches(limit = 50) {
  const db = supabaseAdmin();
  const { data: searches, error } = await db.from('saved_searches').select('*, contact:contacts(id,name,phone,marketing_opt_in,marketing_opted_out_at,lead_status,preferred_location,budget_min,budget_max,preferred_listing_type,preferred_property_type,preferred_bedrooms)').eq('is_active', true).limit(limit);
  if (error) throw new NurturingError(error.message, 500);
  let created = 0, checked = 0;
  for (const s of (searches ?? []) as Array<Record<string, unknown> & { id: string; account_id: string; contact_id: string; marketing_consent?: boolean; amenities?: unknown; location?: string | null; listing_type?: string | null; property_type?: string | null; min_price?: number | null; max_price?: number | null; bedrooms?: number | null; bathrooms?: number | null; contact?: Record<string, unknown> | null }>) {
    checked++;
    const contact = s.contact;
    if (!contact) continue;
    if (!s.marketing_consent || !contact.marketing_opt_in || contact.marketing_opted_out_at) continue;
    let q = db.from('properties').select('id,title,area,address,status,listing_type,property_type,price,currency,bedrooms,bathrooms,features').eq('account_id', s.account_id).eq('status', 'available').order('created_at', { ascending: false }).limit(10);
    if (s.listing_type) q = q.eq('listing_type', s.listing_type);
    if (s.property_type) q = q.eq('property_type', s.property_type);
    if (s.min_price != null) q = q.gte('price', s.min_price);
    if (s.max_price != null) q = q.lte('price', s.max_price);
    if (s.bedrooms != null) q = q.gte('bedrooms', s.bedrooms);
    if (s.bathrooms != null) q = q.gte('bathrooms', s.bathrooms);
    if (s.location) q = q.ilike('area', `%${s.location.replace(/[\\%_]/g,'')}%`);
    const { data: props } = await q;
    for (const p of (props ?? []) as Array<Record<string, unknown> & { id: string; title?: string | null; features?: unknown }>) {
      const needed = Array.isArray(s.amenities) ? s.amenities.map(normalizeText).filter(Boolean) : [];
      const has = Array.isArray(p.features) ? p.features.map(normalizeText) : [];
      if (needed.length && !needed.every((a) => has.includes(a))) continue;
      const { data: existing } = await db.from('property_alert_deliveries').select('id').eq('saved_search_id', s.id).eq('property_id', p.id).maybeSingle();
      if (existing) continue;
      // Reserve dedupe row first.
      const { error: insErr } = await db.from('property_alert_deliveries').insert({ account_id: s.account_id, saved_search_id: s.id, property_id: p.id, contact_id: s.contact_id, status: 'skipped', error_message: 'queued' });
      if (insErr) continue; // unique conflict or other
      const fu = await createFollowUp({ accountId: s.account_id, contactId: s.contact_id, kind: 'property_match', dueAt: nowIso(), propertyId: p.id, aiPromptContext: { saved_search_id: s.id, property_title: p.title }, force: true });
      if (fu.created) {
        await db.from('property_alert_deliveries').update({ status: 'sent', error_message: null }).eq('saved_search_id', s.id).eq('property_id', p.id);
        created++;
      } else {
        await db.from('property_alert_deliveries').update({ status: 'skipped', error_message: fu.reason }).eq('saved_search_id', s.id).eq('property_id', p.id);
      }
    }
  }
  return { checked, created };
}

export async function scheduleInactiveLeadFollowUps(limit = 100) {
  const db = supabaseAdmin();
  // naive per-contact scan by account not possible here without account list; process globally for active accounts via contacts.
  const { data: contacts, error } = await db.from('contacts').select('id,account_id,name,lead_status,last_interaction_at,marketing_opted_out_at').not('last_interaction_at', 'is', null).lt('last_interaction_at', new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString()).in('lead_status', ['new','contacted','qualified','interested','negotiating']).limit(limit);
  if (error) throw new NurturingError(error.message, 500);
  let created = 0;
  for (const c of (contacts ?? []) as Array<Record<string, unknown> & { id: string; account_id: string; created_at?: string; last_interaction_at?: string | null; lead_status?: string }>) {
    const settings = await getSettings(db, c.account_id);
    if (!settings.followups_enabled) continue;
    const cutoff = Date.now() - settings.inactive_days * 24 * 3600 * 1000;
    if (!c.last_interaction_at || new Date(c.last_interaction_at).getTime() > cutoff) continue;
    const res = await createFollowUp({ accountId: c.account_id, contactId: c.id, kind: 'inactive', dueAt: nowIso(), aiPromptContext: { reason: 'inactive_lead' } });
    if (res.created) created++;
  }
  return { created };
}

export async function scheduleNewInquiryFollowUps(limit = 100) {
  const db = supabaseAdmin();
  const { data: contacts } = await db.from('contacts').select('id,account_id,created_at,lead_status,marketing_opted_out_at').eq('lead_status', 'new').order('created_at', { ascending: false }).limit(limit);
  let created = 0;
  for (const c of (contacts ?? []) as Array<Record<string, unknown> & { id: string; account_id: string; created_at?: string; last_interaction_at?: string | null; lead_status?: string }>) {
    const settings = await getSettings(db, c.account_id);
    if (!settings.followups_enabled) continue;
    if (!c.created_at) continue;
    const ageHours = (Date.now() - new Date(c.created_at).getTime()) / 3600000;
    if (ageHours < settings.new_enquiry_delay_hours) continue;
    const res = await createFollowUp({ accountId: c.account_id, contactId: c.id, kind: 'new_enquiry', dueAt: nowIso(), aiPromptContext: { reason: 'new_enquiry' } });
    if (res.created) created++;
  }
  return { created };
}
