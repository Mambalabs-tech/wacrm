import { getT } from "@/lib/i18n/translate";
import {
  LISTING_TYPES,
  PROPERTY_MEDIA_KINDS,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type ListingType,
  type PropertyInput,
  type PropertyMediaKind,
  type PropertyStatus,
  type PropertyType,
} from "./types";

const t = getT("Api.properties");

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 5000;
const MAX_AREA = 120;
const MAX_ADDRESS = 300;
const MAX_ALT_TEXT = 300;
const MAX_FEATURES = 50;
const MAX_FEATURE_LENGTH = 80;

type Rec = Record<string, unknown>;

function fail<T>(error: string): ValidationResult<T> {
  return { ok: false, error };
}

function asRecord(value: unknown): Rec | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;
}

function has(rec: Rec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(rec, key);
}

function optionalString(value: unknown, label: string, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new Error(t("invalidString", { field: label }));
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) {
    throw new Error(t("tooLong", { field: label, max }));
  }
  return trimmed;
}

function requiredString(value: unknown, label: string, max: number): string {
  const parsed = optionalString(value, label, max);
  if (!parsed) throw new Error(t("required", { field: label }));
  return parsed;
}

function optionalNumber(
  value: unknown,
  label: string,
  opts: { min?: number; max?: number; integer?: boolean } = {},
): number | null {
  if (value === undefined || value === null || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) throw new Error(t("invalidNumber", { field: label }));
  if (opts.integer && !Number.isInteger(num)) {
    throw new Error(t("invalidInteger", { field: label }));
  }
  if (opts.min !== undefined && num < opts.min) {
    throw new Error(t("belowMin", { field: label, min: opts.min }));
  }
  if (opts.max !== undefined && num > opts.max) {
    throw new Error(t("aboveMax", { field: label, max: opts.max }));
  }
  return num;
}

function optionalUuid(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new Error(t("invalidUuid", { field: label }));
  }
  return value;
}

function optionalDate(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    throw new Error(t("invalidDate", { field: label }));
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(t("invalidDate", { field: label }));
  }
  return value;
}

function optionalFeatures(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(t("invalidFeatures"));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") throw new Error(t("invalidFeatures"));
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_FEATURE_LENGTH) {
      throw new Error(
        t("featureTooLong", { max: MAX_FEATURE_LENGTH }),
      );
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  if (out.length > MAX_FEATURES) {
    throw new Error(t("tooManyFeatures", { max: MAX_FEATURES }));
  }
  return out;
}

function optionalCurrency(value: unknown): string {
  if (value === undefined || value === null || value === "") return "USD";
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!CURRENCY_RE.test(code)) throw new Error(t("invalidCurrency"));
  return code;
}

function readListingType(value: unknown): ListingType {
  if (typeof value !== "string" || !(LISTING_TYPES as readonly string[]).includes(value)) {
    throw new Error(t("invalidListingType"));
  }
  return value as ListingType;
}

function readPropertyType(value: unknown): PropertyType {
  if (typeof value !== "string" || !(PROPERTY_TYPES as readonly string[]).includes(value)) {
    throw new Error(t("invalidPropertyType"));
  }
  return value as PropertyType;
}

function readStatus(value: unknown, fallback?: PropertyStatus): PropertyStatus {
  if (value === undefined && fallback) return fallback;
  if (typeof value !== "string" || !(PROPERTY_STATUSES as readonly string[]).includes(value)) {
    throw new Error(t("invalidStatus"));
  }
  return value as PropertyStatus;
}

/**
 * Validate a full create payload. Only `title`, `listing_type` and
 * `property_type` are mandatory; everything else is optional so an
 * agent can save a draft quickly and fill in details later.
 */
export function validatePropertyCreate(body: unknown): ValidationResult<PropertyInput> {
  const rec = asRecord(body);
  if (!rec) return fail(t("invalidJson"));

  try {
    return {
      ok: true,
      value: {
        title: requiredString(rec.title, t("fields.title"), MAX_TITLE),
        description: optionalString(rec.description, t("fields.description"), MAX_DESCRIPTION),
        listing_type: readListingType(rec.listing_type),
        property_type: readPropertyType(rec.property_type),
        status: readStatus(rec.status, "available"),
        price: optionalNumber(rec.price, t("fields.price"), { min: 0 }),
        currency: optionalCurrency(rec.currency),
        service_charge: optionalNumber(rec.service_charge, t("fields.service_charge"), {
          min: 0,
        }),
        deposit: optionalNumber(rec.deposit, t("fields.deposit"), { min: 0 }),
        bedrooms: optionalNumber(rec.bedrooms, t("fields.bedrooms"), {
          min: 0,
          max: 100,
          integer: true,
        }),
        bathrooms: optionalNumber(rec.bathrooms, t("fields.bathrooms"), {
          min: 0,
          max: 100,
        }),
        size_sqm: optionalNumber(rec.size_sqm, t("fields.size_sqm"), { min: 0 }),
        area: optionalString(rec.area, t("fields.area"), MAX_AREA),
        address: optionalString(rec.address, t("fields.address"), MAX_ADDRESS),
        latitude: optionalNumber(rec.latitude, t("fields.latitude"), {
          min: -90,
          max: 90,
        }),
        longitude: optionalNumber(rec.longitude, t("fields.longitude"), {
          min: -180,
          max: 180,
        }),
        features: optionalFeatures(rec.features),
        available_from: optionalDate(rec.available_from, t("fields.available_from")),
        assigned_agent_id: optionalUuid(
          rec.assigned_agent_id,
          t("fields.assigned_agent_id"),
        ),
        owner_contact_id: optionalUuid(
          rec.owner_contact_id,
          t("fields.owner_contact_id"),
        ),
      },
    };
  } catch (err) {
    return fail(err instanceof Error ? err.message : t("invalidJson"));
  }
}

/**
 * Validate a partial edit against the stored row. Returns both the
 * merged, fully-typed property and the subset of columns the caller
 * actually supplied, so the UPDATE never rewrites untouched fields.
 */
export function validatePropertyPatch(
  body: unknown,
  existing: PropertyInput,
): ValidationResult<{ property: PropertyInput; update: Partial<PropertyInput> }> {
  const rec = asRecord(body);
  if (!rec) return fail(t("invalidJson"));

  const next: PropertyInput = { ...existing };
  const update: Partial<PropertyInput> = {};

  try {
    if (has(rec, "title")) {
      next.title = requiredString(rec.title, t("fields.title"), MAX_TITLE);
      update.title = next.title;
    }
    if (has(rec, "description")) {
      next.description = optionalString(
        rec.description,
        t("fields.description"),
        MAX_DESCRIPTION,
      );
      update.description = next.description;
    }
    if (has(rec, "listing_type")) {
      next.listing_type = readListingType(rec.listing_type);
      update.listing_type = next.listing_type;
    }
    if (has(rec, "property_type")) {
      next.property_type = readPropertyType(rec.property_type);
      update.property_type = next.property_type;
    }
    if (has(rec, "status")) {
      next.status = readStatus(rec.status);
      update.status = next.status;
    }
    if (has(rec, "price")) {
      next.price = optionalNumber(rec.price, t("fields.price"), { min: 0 });
      update.price = next.price;
    }
    if (has(rec, "currency")) {
      next.currency = optionalCurrency(rec.currency);
      update.currency = next.currency;
    }
    if (has(rec, "service_charge")) {
      next.service_charge = optionalNumber(rec.service_charge, t("fields.service_charge"), {
        min: 0,
      });
      update.service_charge = next.service_charge;
    }
    if (has(rec, "deposit")) {
      next.deposit = optionalNumber(rec.deposit, t("fields.deposit"), { min: 0 });
      update.deposit = next.deposit;
    }
    if (has(rec, "bedrooms")) {
      next.bedrooms = optionalNumber(rec.bedrooms, t("fields.bedrooms"), {
        min: 0,
        max: 100,
        integer: true,
      });
      update.bedrooms = next.bedrooms;
    }
    if (has(rec, "bathrooms")) {
      next.bathrooms = optionalNumber(rec.bathrooms, t("fields.bathrooms"), {
        min: 0,
        max: 100,
      });
      update.bathrooms = next.bathrooms;
    }
    if (has(rec, "size_sqm")) {
      next.size_sqm = optionalNumber(rec.size_sqm, t("fields.size_sqm"), { min: 0 });
      update.size_sqm = next.size_sqm;
    }
    if (has(rec, "area")) {
      next.area = optionalString(rec.area, t("fields.area"), MAX_AREA);
      update.area = next.area;
    }
    if (has(rec, "address")) {
      next.address = optionalString(rec.address, t("fields.address"), MAX_ADDRESS);
      update.address = next.address;
    }
    if (has(rec, "latitude")) {
      next.latitude = optionalNumber(rec.latitude, t("fields.latitude"), {
        min: -90,
        max: 90,
      });
      update.latitude = next.latitude;
    }
    if (has(rec, "longitude")) {
      next.longitude = optionalNumber(rec.longitude, t("fields.longitude"), {
        min: -180,
        max: 180,
      });
      update.longitude = next.longitude;
    }
    if (has(rec, "features")) {
      next.features = optionalFeatures(rec.features);
      update.features = next.features;
    }
    if (has(rec, "available_from")) {
      next.available_from = optionalDate(rec.available_from, t("fields.available_from"));
      update.available_from = next.available_from;
    }
    if (has(rec, "assigned_agent_id")) {
      next.assigned_agent_id = optionalUuid(
        rec.assigned_agent_id,
        t("fields.assigned_agent_id"),
      );
      update.assigned_agent_id = next.assigned_agent_id;
    }
    if (has(rec, "owner_contact_id")) {
      next.owner_contact_id = optionalUuid(
        rec.owner_contact_id,
        t("fields.owner_contact_id"),
      );
      update.owner_contact_id = next.owner_contact_id;
    }

    return { ok: true, value: { property: next, update } };
  } catch (err) {
    return fail(err instanceof Error ? err.message : t("invalidJson"));
  }
}

export function validateMediaKind(value: unknown): PropertyMediaKind {
  if (typeof value !== "string" || !(PROPERTY_MEDIA_KINDS as readonly string[]).includes(value)) {
    throw new Error(t("invalidMediaKind"));
  }
  return value as PropertyMediaKind;
}

export function validateAltText(value: unknown): string | null {
  return optionalString(value, t("fields.alt_text"), MAX_ALT_TEXT);
}

export function validateMediaPosition(value: unknown): number {
  const pos = optionalNumber(value, t("fields.position"), {
    min: 0,
    max: 10_000,
    integer: true,
  });
  if (pos === null) throw new Error(t("invalidPosition"));
  return pos;
}

/**
 * A property media object must live under
 * `account-<accountId>/<propertyId>/`. Mirrors the DB trigger in
 * migration 070; checked here too so the API gives a clean 400 instead
 * of surfacing a Postgres exception.
 */
export function isPropertyMediaPath(
  accountId: string,
  propertyId: string,
  path: string,
): boolean {
  if (typeof path !== "string" || !path.trim()) return false;
  if (path.includes("..") || path.includes("\\") || path.startsWith("/")) {
    return false;
  }
  return path.startsWith(`account-${accountId}/${propertyId}/`);
}
