/**
 * Property inventory domain types (Phase 1).
 *
 * These mirror `supabase/migrations/070_properties.sql`. They are kept
 * separate from `src/types/index.ts` so the CRM-wide barrel does not
 * grow a dependency on the real-estate module.
 */

export const LISTING_TYPES = ["rent", "sale"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export const PROPERTY_TYPES = [
  "apartment",
  "house",
  "land",
  "commercial",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_STATUSES = [
  "draft",
  "available",
  "reserved",
  "sold",
  "rented",
  "off_market",
] as const;
export type PropertyStatus = (typeof PROPERTY_STATUSES)[number];

export const PROPERTY_MEDIA_KINDS = ["image", "video", "document"] as const;
export type PropertyMediaKind = (typeof PROPERTY_MEDIA_KINDS)[number];

export interface Property {
  id: string;
  account_id: string;
  created_by: string | null;
  assigned_agent_id: string | null;
  title: string;
  description: string | null;
  listing_type: ListingType;
  property_type: PropertyType;
  status: PropertyStatus;
  price: number | null;
  currency: string;
  service_charge: number | null;
  deposit: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  size_sqm: number | null;
  area: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  features: string[];
  available_from: string | null;
  owner_contact_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PropertyMedia {
  id: string;
  account_id: string;
  property_id: string;
  storage_path: string;
  kind: PropertyMediaKind;
  position: number;
  alt_text: string | null;
  created_at: string;
}

export interface PropertyWithMedia extends Property {
  property_media: PropertyMedia[];
}

/**
 * Detail payload adds resolved display names for the two optional
 * references. Kept optional so the list route can return bare rows.
 */
export interface PropertyDetail extends PropertyWithMedia {
  assigned_agent_name?: string | null;
  owner_contact_name?: string | null;
  owner_contact_phone?: string | null;
}

export interface PropertyInput {
  title: string;
  description: string | null;
  listing_type: ListingType;
  property_type: PropertyType;
  status: PropertyStatus;
  price: number | null;
  currency: string;
  service_charge: number | null;
  deposit: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  size_sqm: number | null;
  area: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  features: string[];
  available_from: string | null;
  assigned_agent_id: string | null;
  owner_contact_id: string | null;
}

export interface PropertyListFilters {
  q?: string;
  listing_type?: ListingType;
  property_type?: PropertyType;
  status?: PropertyStatus;
  area?: string;
  min_price?: number;
  max_price?: number;
  bedrooms?: number;
  sort?: "newest" | "price_asc" | "price_desc";
}
