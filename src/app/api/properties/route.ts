import { NextResponse } from "next/server";
import { getCurrentAccount, requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { getT } from "@/lib/i18n/translate";
import {
  LISTING_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type ListingType,
  type PropertyStatus,
  type PropertyType,
} from "@/lib/properties/types";
import { validatePropertyCreate } from "@/lib/properties/validation";

const t = getT("Api.properties");

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 100;

function oneOf<T extends string>(
  value: string | null,
  allowed: readonly T[],
): T | undefined {
  return value && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

function numberParam(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * GET /api/properties
 *
 * Account-scoped inventory list. Reads go through the caller's RLS
 * client, so a query can never see another account's rows even if the
 * filter logic below is wrong. Optional filters:
 *   q, listing_type, property_type, status, area,
 *   min_price, max_price, bedrooms, sort, page, limit
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const url = new URL(request.url);
    const params = url.searchParams;

    const page = Math.max(1, Math.floor(numberParam(params.get("page")) ?? 1));
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.floor(numberParam(params.get("limit")) ?? DEFAULT_LIMIT)),
    );
    const from = (page - 1) * limit;

    let query = supabase
      .from("properties")
      .select(
        "*, property_media(id, account_id, property_id, storage_path, kind, position, alt_text, created_at)",
        { count: "exact" },
      )
      .eq("account_id", accountId);

    const q = params.get("q")?.trim();
    if (q) {
      query = query.textSearch("search_vector", q, {
        type: "websearch",
        config: "simple",
      });
    }

    const listingType = oneOf<ListingType>(params.get("listing_type"), LISTING_TYPES);
    if (listingType) query = query.eq("listing_type", listingType);

    const propertyType = oneOf<PropertyType>(
      params.get("property_type"),
      PROPERTY_TYPES,
    );
    if (propertyType) query = query.eq("property_type", propertyType);

    const status = oneOf<PropertyStatus>(params.get("status"), PROPERTY_STATUSES);
    if (status) query = query.eq("status", status);

    const area = params.get("area")?.trim();
    if (area) query = query.ilike("area", `%${escapeLike(area)}%`);

    const minPrice = numberParam(params.get("min_price"));
    if (minPrice !== undefined && minPrice >= 0) query = query.gte("price", minPrice);

    const maxPrice = numberParam(params.get("max_price"));
    if (maxPrice !== undefined && maxPrice >= 0) query = query.lte("price", maxPrice);

    const bedrooms = numberParam(params.get("bedrooms"));
    if (bedrooms !== undefined && bedrooms >= 0) {
      query = query.gte("bedrooms", Math.floor(bedrooms));
    }

    switch (params.get("sort")) {
      case "price_asc":
        query = query.order("price", { ascending: true, nullsFirst: false });
        break;
      case "price_desc":
        query = query.order("price", { ascending: false, nullsFirst: false });
        break;
      default:
        query = query.order("created_at", { ascending: false });
    }

    const { data, error, count } = await query
      .order("position", { referencedTable: "property_media", ascending: true })
      .range(from, from + limit - 1);

    if (error) {
      console.error("[properties] list failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      properties: data ?? [],
      total: count ?? 0,
      page,
      limit,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/properties
 *
 * Operational write: agent+ may create inventory. `created_by` is
 * audit-only; tenancy comes from the caller's profile, never the body.
 */
export async function POST(request: Request) {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = await request.json().catch(() => null);
  if (body === null) {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  const parsed = validatePropertyCreate(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin()
    .from("properties")
    .insert({
      account_id: ctx.accountId,
      created_by: ctx.userId,
      ...parsed.value,
    })
    .select("*")
    .single();

  if (error) {
    console.error("[properties] create failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ property: data }, { status: 201 });
}
