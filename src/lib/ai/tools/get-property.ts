import type { AiTool } from './types'
import { getPropertyForAccount } from '@/lib/properties/search'
import { mediaProxyUrl } from '@/lib/storage/media-ref'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const getPropertyTool: AiTool = {
  name: 'get_property',
  definition: {
    name: 'get_property',
    description:
      'Get complete details for a specific property by ID, including images. Use after search when a customer asks for more information about a listing. Only returns properties in this account.',
    parameters: {
      type: 'object',
      properties: {
        property_id: { type: 'string', description: 'The property UUID.' },
      },
      required: ['property_id'],
      additionalProperties: false,
    },
  },
  async execute(ctx, args) {
    const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
    const propertyId = typeof a.property_id === 'string' ? a.property_id.trim() : ''
    if (!UUID_RE.test(propertyId)) {
      return { ok: false, error: 'property_id must be a valid UUID.' }
    }

    const p = await getPropertyForAccount(ctx.db, ctx.accountId, propertyId)
    if (!p) {
      return { ok: false, error: 'Property not found.' }
    }

    const images = (p.property_media ?? [])
      .filter((m) => m.kind === 'image')
      .sort((a, b) => a.position - b.position)
      .map((m) => ({
        id: m.id,
        storage_path: m.storage_path,
        url: mediaProxyUrl('property-media', m.storage_path),
        alt_text: m.alt_text,
        position: m.position,
      }))

    return {
      ok: true,
      data: {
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
        latitude: p.latitude,
        longitude: p.longitude,
        features: p.features ?? [],
        available_from: p.available_from,
        created_at: p.created_at,
        updated_at: p.updated_at,
        images,
      },
    }
  },
}
