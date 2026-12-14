import type { SupabaseClient } from '@supabase/supabase-js'
import {
  LISTING_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type ListingType,
  type PropertyStatus,
  type PropertyType,
  type PropertyWithMedia,
} from './types'

export interface PropertySearchFilters {
  /** Free-text location hint (matched against area/address/title/description). */
  location?: string
  /** Specific area/neighbourhood filter. */
  area?: string
  listing_type?: ListingType
  property_type?: PropertyType
  status?: PropertyStatus
  min_price?: number
  max_price?: number
  bedrooms?: number
  bathrooms?: number
  min_size_sqm?: number
  max_size_sqm?: number
  /** Amenities/features that must all be present (case-insensitive). */
  amenities?: string[]
  limit?: number
}

export interface PropertySearchResult {
  properties: PropertyWithMedia[]
  total: number
}

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 10

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function normalizeAmenities(values: string[] | undefined): string[] {
  if (!values) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const v of values) {
    if (typeof v !== 'string') continue
    const trimmed = v.trim().toLowerCase()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out.slice(0, 10)
}

/**
 * Account-scoped property search for the AI agent. Uses structured DB
 * filters only (never AI guesses). The caller MUST pass a trusted
 * accountId; every query is scoped by account_id.
 */
export async function searchPropertiesForAccount(
  db: SupabaseClient,
  accountId: string,
  filters: PropertySearchFilters,
): Promise<PropertySearchResult> {
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Math.floor(filters.limit ?? DEFAULT_LIMIT)),
  )

  let query = db
    .from('properties')
    .select(
      'id, account_id, title, description, listing_type, property_type, status, price, currency, service_charge, deposit, bedrooms, bathrooms, size_sqm, area, address, latitude, longitude, features, available_from, assigned_agent_id, owner_contact_id, created_at, updated_at, property_media(id, account_id, property_id, storage_path, kind, position, alt_text, created_at)',
      { count: 'exact' },
    )
    .eq('account_id', accountId)

  if (filters.listing_type && LISTING_TYPES.includes(filters.listing_type)) {
    query = query.eq('listing_type', filters.listing_type)
  }
  if (filters.property_type && PROPERTY_TYPES.includes(filters.property_type)) {
    query = query.eq('property_type', filters.property_type)
  }
  if (filters.status && PROPERTY_STATUSES.includes(filters.status)) {
    query = query.eq('status', filters.status)
  } else {
    // Default to available listings for customer-facing recommendations.
    query = query.eq('status', 'available')
  }

  const area = filters.area?.trim()
  if (area) query = query.ilike('area', `%${escapeLike(area)}%`)

  const location = filters.location?.trim()
  if (location) {
    // Match location against indexed/searchable text fields via websearch.
    // Also catches address/title/description mentions.
    query = query.textSearch('search_vector', location, {
      type: 'websearch',
      config: 'simple',
    })
  }

  if (typeof filters.min_price === 'number' && Number.isFinite(filters.min_price) && filters.min_price >= 0) {
    query = query.gte('price', filters.min_price)
  }
  if (typeof filters.max_price === 'number' && Number.isFinite(filters.max_price) && filters.max_price >= 0) {
    query = query.lte('price', filters.max_price)
  }
  if (typeof filters.bedrooms === 'number' && Number.isFinite(filters.bedrooms) && filters.bedrooms >= 0) {
    query = query.gte('bedrooms', Math.floor(filters.bedrooms))
  }
  if (typeof filters.bathrooms === 'number' && Number.isFinite(filters.bathrooms) && filters.bathrooms >= 0) {
    query = query.gte('bathrooms', filters.bathrooms)
  }
  if (typeof filters.min_size_sqm === 'number' && Number.isFinite(filters.min_size_sqm) && filters.min_size_sqm >= 0) {
    query = query.gte('size_sqm', filters.min_size_sqm)
  }
  if (typeof filters.max_size_sqm === 'number' && Number.isFinite(filters.max_size_sqm) && filters.max_size_sqm >= 0) {
    query = query.lte('size_sqm', filters.max_size_sqm)
  }

  const amenities = normalizeAmenities(filters.amenities)
  if (amenities.length > 0) {
    // features is a JSONB array of lowercase strings; require all requested amenities.
    query = query.contains('features', amenities)
  }

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('position', { referencedTable: 'property_media', ascending: true })
    .limit(limit)

  if (error) throw error

  return {
    properties: (data ?? []) as unknown as PropertyWithMedia[],
    total: count ?? 0,
  }
}

export async function getPropertyForAccount(
  db: SupabaseClient,
  accountId: string,
  propertyId: string,
): Promise<PropertyWithMedia | null> {
  const { data, error } = await db
    .from('properties')
    .select(
      'id, account_id, title, description, listing_type, property_type, status, price, currency, service_charge, deposit, bedrooms, bathrooms, size_sqm, area, address, latitude, longitude, features, available_from, assigned_agent_id, owner_contact_id, created_at, updated_at, property_media(id, account_id, property_id, storage_path, kind, position, alt_text, created_at)',
    )
    .eq('account_id', accountId)
    .eq('id', propertyId)
    .maybeSingle()

  if (error) throw error
  return (data as unknown as PropertyWithMedia | null) ?? null
}
