import type { AiTool } from './types'
import { searchPropertiesForAccount } from '@/lib/properties/search'
import { LISTING_TYPES, PROPERTY_STATUSES, PROPERTY_TYPES, type ListingType, type PropertyStatus, type PropertyType } from '@/lib/properties/types'

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}
function str(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s ? s.slice(0, max) : undefined
}
function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); if (Number.isFinite(n)) return n }
  return undefined
}
function int(v: unknown): number | undefined {
  const n = num(v)
  return n === undefined ? undefined : Math.floor(n)
}
function enumVal<T extends string>(v: unknown, allowed: readonly T[]): T | undefined {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : undefined
}
function strArray(v: unknown, max: number): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: string[] = []
  for (const item of v) {
    if (typeof item !== 'string') continue
    const s = item.trim()
    if (s) out.push(s.slice(0, 80))
    if (out.length >= max) break
  }
  return out.length ? out : undefined
}

export const searchPropertiesTool: AiTool = {
  name: 'search_properties',
  definition: {
    name: 'search_properties',
    description:
      'Search the real property inventory for this account. Use this before recommending any property. Returns actual matching listings from the database. Never guess availability or details.',
    parameters: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'Location/area text to match (e.g. "Kilimani", "Westlands").' },
        area: { type: 'string', description: 'Specific area/neighbourhood filter.' },
        listing_type: { type: 'string', enum: [...LISTING_TYPES], description: 'rent or sale.' },
        property_type: { type: 'string', enum: [...PROPERTY_TYPES], description: 'Property type.' },
        status: { type: 'string', enum: [...PROPERTY_STATUSES], description: 'Availability status. Defaults to available.' },
        min_price: { type: 'number', description: 'Minimum price/budget.' },
        max_price: { type: 'number', description: 'Maximum price/budget.' },
        bedrooms: { type: 'integer', description: 'Minimum bedrooms.' },
        bathrooms: { type: 'number', description: 'Minimum bathrooms.' },
        min_size_sqm: { type: 'number', description: 'Minimum property size in square meters.' },
        max_size_sqm: { type: 'number', description: 'Maximum property size in square meters.' },
        amenities: { type: 'array', items: { type: 'string' }, description: 'Amenities/features that must be present (e.g. ["parking","gym"]).' },
        limit: { type: 'integer', description: 'Max results (1-10, default 5).' },
      },
      additionalProperties: false,
    },
  },
  async execute(ctx, args) {
    const a = asObj(args)
    const min_price = num(a.min_price)
    const max_price = num(a.max_price)
    if (min_price !== undefined && min_price < 0) return { ok: false, error: 'min_price must be >= 0.' }
    if (max_price !== undefined && max_price < 0) return { ok: false, error: 'max_price must be >= 0.' }
    if (min_price !== undefined && max_price !== undefined && min_price > max_price) {
      return { ok: false, error: 'min_price cannot be greater than max_price.' }
    }
    const min_size_sqm = num(a.min_size_sqm)
    const max_size_sqm = num(a.max_size_sqm)
    if (min_size_sqm !== undefined && min_size_sqm < 0) return { ok: false, error: 'min_size_sqm must be >= 0.' }
    if (max_size_sqm !== undefined && max_size_sqm < 0) return { ok: false, error: 'max_size_sqm must be >= 0.' }
    if (min_size_sqm !== undefined && max_size_sqm !== undefined && min_size_sqm > max_size_sqm) {
      return { ok: false, error: 'min_size_sqm cannot be greater than max_size_sqm.' }
    }

    const filters = {
      location: str(a.location, 120),
      area: str(a.area, 120),
      listing_type: enumVal<ListingType>(a.listing_type, LISTING_TYPES),
      property_type: enumVal<PropertyType>(a.property_type, PROPERTY_TYPES),
      status: enumVal<PropertyStatus>(a.status, PROPERTY_STATUSES),
      min_price,
      max_price,
      bedrooms: (() => { const v = int(a.bedrooms); return v !== undefined && v >= 0 ? v : undefined })(),
      bathrooms: (() => { const v = num(a.bathrooms); return v !== undefined && v >= 0 ? v : undefined })(),
      min_size_sqm,
      max_size_sqm,
      amenities: strArray(a.amenities, 10),
      limit: (() => { const v = int(a.limit); return v !== undefined ? Math.min(10, Math.max(1, v)) : undefined })(),
    }

    const result = await searchPropertiesForAccount(ctx.db, ctx.accountId, filters)
    return {
      ok: true,
      data: {
        total: result.total,
        count: result.properties.length,
        filters_applied: Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))),
        message: result.properties.length === 0
          ? 'No matching properties were found in the inventory for these filters.'
          : undefined,
        properties: result.properties.map((p) => ({
          id: p.id,
          title: p.title,
          description: p.description,
          listing_type: p.listing_type,
          property_type: p.property_type,
          status: p.status,
          price: p.price,
          currency: p.currency,
          service_charge: p.service_charge,
          deposit: p.deposit,
          bedrooms: p.bedrooms,
          bathrooms: p.bathrooms,
          size_sqm: p.size_sqm,
          area: p.area,
          address: p.address,
          features: p.features ?? [],
          available_from: p.available_from,
          image_count: (p.property_media ?? []).filter((m) => m.kind === 'image').length,
        })),
      },
    }
  },
}
