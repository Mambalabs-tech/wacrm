import type { AiTool, ToolContext, ToolExecutionResult } from './types';
import { getPropertyForAccount } from '@/lib/properties/search';
import { checkViewingAvailability, createViewingRequest, ViewingError } from '@/lib/viewings/service';

function str(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s) return undefined;
  return s.slice(0, max);
}

function int(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return undefined;
}

function parseScheduledAt(args: Record<string, unknown>): string | null {
  const scheduledAt = str(args.scheduled_at, 64);
  if (scheduledAt) return scheduledAt;
  const date = str(args.date, 32);
  const time = str(args.time, 32);
  if (!date || !time) return null;
  // Interpret as local Nairobi time (+03:00) when no timezone provided.
  const normalized = `${date}T${time.length === 5 ? `${time}:00` : time}`;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(normalized)) return normalized;
  return `${normalized}+03:00`;
}

export const bookViewingTool: AiTool = {
  name: 'book_viewing',
  definition: {
    name: 'book_viewing',
    description:
      'Create a property viewing request for the current WhatsApp contact. Use only after the customer has identified a property and provided a preferred date and time. This creates a REQUESTED appointment (not confirmed). Check availability and do not confirm.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        property_id: { type: 'string', description: 'Property UUID from search results.' },
        scheduled_at: { type: 'string', description: 'Preferred appointment datetime in ISO 8601 format, e.g. 2026-12-15T10:00:00+03:00.' },
        date: { type: 'string', description: 'Preferred date (YYYY-MM-DD) if scheduled_at is not provided.' },
        time: { type: 'string', description: 'Preferred time (HH:MM, 24h) if scheduled_at is not provided.' },
        duration_min: { type: 'integer', description: 'Duration in minutes (default 30).' },
        notes: { type: 'string', description: 'Short booking note (customer preference/context).' },
      },
      required: ['property_id'],
    },
  },
  async execute(ctx: ToolContext, args: unknown): Promise<ToolExecutionResult> {
    if (!ctx.contactId) return { ok: false, error: 'No contact is associated with this conversation.' };
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
    const propertyId = str(a.property_id, 64);
    if (!propertyId) return { ok: false, error: 'property_id is required.' };

    const scheduledAt = parseScheduledAt(a);
    if (!scheduledAt) {
      return { ok: false, error: 'Preferred date and time are required. Ask the customer for a preferred date and time before booking.' };
    }

    const when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) {
      return { ok: false, error: 'The provided date/time is invalid. Ask the customer for a valid date and time.' };
    }
    if (when.getTime() < Date.now() - 5 * 60 * 1000) {
      return { ok: false, error: 'The requested time is in the past. Ask the customer for another preferred date/time.' };
    }

    const property = await getPropertyForAccount(ctx.db, ctx.accountId, propertyId);
    if (!property) return { ok: false, error: 'Property not found.' };
    if (property.status === 'sold' || property.status === 'rented' || property.status === 'off_market') {
      return { ok: false, error: `This property is ${property.status} and not available for viewing. Ask the customer if they want alternatives.` };
    }

    const durationMin = Math.min(480, Math.max(15, int(a.duration_min) ?? 30));
    // Availability check (no assigned agent known at AI stage; checks schedule validity only here)
    const availability = await checkViewingAvailability({
      accountId: ctx.accountId,
      scheduledAt: when.toISOString(),
      durationMin,
    });
    if (!availability.available) {
      return { ok: false, error: 'That time is not available. Ask the customer for another preferred date/time.' };
    }

    try {
      const viewing = await createViewingRequest({
        accountId: ctx.accountId,
        propertyId,
        contactId: ctx.contactId,
        scheduledAt: when.toISOString(),
        durationMin,
        notes: str(a.notes, 500) ?? null,
        createdBy: null,
        actorUserId: null,
        status: 'requested',
        notifyCustomer: true,
      });
      return {
        ok: true,
        data: {
          viewing_id: viewing.id,
          status: viewing.status,
          scheduled_at: viewing.scheduled_at,
          duration_min: viewing.duration_min,
          property: { id: property.id, title: property.title, area: property.area, address: property.address },
          message: 'Viewing request submitted. It is pending confirmation by the team/agent and is NOT confirmed yet.',
        },
      };
    } catch (err) {
      if (err instanceof ViewingError) {
        return { ok: false, error: err.message };
      }
      return { ok: false, error: 'Could not create the viewing request.' };
    }
  },
};
