import { NextResponse } from "next/server";
import { getCurrentAccount, requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { isUuid } from "@/lib/api/v1/pagination";
import { getT } from "@/lib/i18n/translate";
import type { PropertyInput } from "@/lib/properties/types";
import { validatePropertyPatch } from "@/lib/properties/validation";

const t = getT("Api.properties");

function notFound() {
  return NextResponse.json({ error: t("notFound") }, { status: 404 });
}

function asPropertyInput(row: Record<string, unknown>): PropertyInput {
  return {
    title: String(row.title ?? ""),
    description: (row.description as string | null) ?? null,
    listing_type: row.listing_type as PropertyInput["listing_type"],
    property_type: row.property_type as PropertyInput["property_type"],
    status: row.status as PropertyInput["status"],
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    currency: String(row.currency ?? "USD"),
    service_charge:
      row.service_charge === null || row.service_charge === undefined
        ? null
        : Number(row.service_charge),
    deposit:
      row.deposit === null || row.deposit === undefined ? null : Number(row.deposit),
    bedrooms:
      row.bedrooms === null || row.bedrooms === undefined ? null : Number(row.bedrooms),
    bathrooms:
      row.bathrooms === null || row.bathrooms === undefined
        ? null
        : Number(row.bathrooms),
    size_sqm:
      row.size_sqm === null || row.size_sqm === undefined ? null : Number(row.size_sqm),
    area: (row.area as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    latitude:
      row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
    longitude:
      row.longitude === null || row.longitude === undefined
        ? null
        : Number(row.longitude),
    features: Array.isArray(row.features) ? (row.features as string[]) : [],
    available_from: (row.available_from as string | null) ?? null,
    assigned_agent_id: (row.assigned_agent_id as string | null) ?? null,
    owner_contact_id: (row.owner_contact_id as string | null) ?? null,
  };
}

/**
 * GET /api/properties/[id]
 *
 * Detail + media. The `.eq("account_id", …)` is redundant with RLS on
 * the session client, but keeps the route safe if it is ever switched
 * to the service-role client. Cross-account ids resolve to 404 — never
 * 403 — so the route does not confirm that a foreign property exists.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { id } = await params;
    if (!isUuid(id)) return notFound();

    const { data: property, error } = await supabase
      .from("properties")
      .select(
        "*, property_media(id, account_id, property_id, storage_path, kind, position, alt_text, created_at)",
      )
      .eq("id", id)
      .eq("account_id", accountId)
      .order("position", { referencedTable: "property_media", ascending: true })
      .maybeSingle();

    if (error) {
      console.error("[properties] detail failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!property) return notFound();

    // Resolve the two optional references separately instead of an
    // embedded FK join. Named embeds depend on PostgREST's schema cache
    // and are the same failure mode documented in getCurrentAccount().
    let assigned_agent_name: string | null = null;
    let owner_contact_name: string | null = null;
    let owner_contact_phone: string | null = null;

    if (property.assigned_agent_id) {
      const { data: agent } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", property.assigned_agent_id)
        .eq("account_id", accountId)
        .maybeSingle();
      assigned_agent_name = (agent?.full_name as string | null) ?? null;
    }

    if (property.owner_contact_id) {
      const { data: contact } = await supabase
        .from("contacts")
        .select("name, phone")
        .eq("id", property.owner_contact_id)
        .eq("account_id", accountId)
        .maybeSingle();
      owner_contact_name = (contact?.name as string | null) ?? null;
      owner_contact_phone = (contact?.phone as string | null) ?? null;
    }

    return NextResponse.json({
      property: {
        ...property,
        assigned_agent_name,
        owner_contact_name,
        owner_contact_phone,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * PATCH /api/properties/[id]
 *
 * Full or partial edit, including the availability/status transition.
 * Agent+ only; the row is loaded scoped by account first, so a patch
 * against a foreign id is a 404.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const body = await request.json().catch(() => null);
  if (body === null) {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  const admin = supabaseAdmin();
  const { data: existing, error: loadError } = await admin
    .from("properties")
    .select("*")
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .maybeSingle();

  if (loadError) {
    console.error("[properties] patch load failed:", loadError.message);
    return NextResponse.json({ error: loadError.message }, { status: 500 });
  }
  if (!existing) return notFound();

  const parsed = validatePropertyPatch(
    body,
    asPropertyInput(existing as Record<string, unknown>),
  );
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  if (Object.keys(parsed.value.update).length === 0) {
    return NextResponse.json({ property: existing });
  }

  const { data, error } = await admin
    .from("properties")
    .update(parsed.value.update)
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .select("*")
    .maybeSingle();

  if (error) {
    console.error("[properties] patch failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) return notFound();

  return NextResponse.json({ property: data });
}

/**
 * DELETE /api/properties/[id]
 *
 * Destructive operations require admin+ (a stronger guard than the
 * agent-level create/edit). Media objects are removed from the private
 * bucket first; the row delete cascades `property_media` rows via the
 * composite FK.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let ctx;
  try {
    ctx = await requireRole("admin");
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const admin = supabaseAdmin();
  const { data: property, error: loadError } = await admin
    .from("properties")
    .select("id, property_media(storage_path)")
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .maybeSingle();

  if (loadError) {
    console.error("[properties] delete load failed:", loadError.message);
    return NextResponse.json({ error: loadError.message }, { status: 500 });
  }
  if (!property) return notFound();

  const media = (property.property_media ?? []) as Array<{ storage_path: string }>;
  const paths = media.map((m) => m.storage_path).filter(Boolean);
  if (paths.length > 0) {
    const { error: storageError } = await admin.storage
      .from("property-media")
      .remove(paths);
    if (storageError) {
      // A failed object delete must not block the row delete: leaving
      // the property behind would be worse than an orphaned object.
      console.error("[properties] media cleanup failed:", storageError.message);
    }
  }

  const { data: deleted, error } = await admin
    .from("properties")
    .delete()
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("[properties] delete failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!deleted) return notFound();

  return NextResponse.json({ ok: true });
}
