import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { isUuid } from "@/lib/api/v1/pagination";
import { getT } from "@/lib/i18n/translate";
import type { PropertyMediaKind } from "@/lib/properties/types";
import {
  isPropertyMediaPath,
  validateAltText,
  validateMediaKind,
} from "@/lib/properties/validation";

const t = getT("Api.properties");

function notFound() {
  return NextResponse.json({ error: t("notFound") }, { status: 404 });
}

async function propertyExists(
  accountId: string,
  propertyId: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}

/**
 * GET /api/properties/[id]/media
 *
 * Media rows for one property, ordered for display. Scoped by account
 * and by the property id so an id from another account is a 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let accountId: string;
  try {
    const ctx = await requireRole("viewer");
    accountId = ctx.accountId;
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id } = await params;
  if (!isUuid(id)) return notFound();

  try {
    if (!(await propertyExists(accountId, id))) return notFound();

    const { data, error } = await supabaseAdmin()
      .from("property_media")
      .select("*")
      .eq("property_id", id)
      .eq("account_id", accountId)
      .order("position", { ascending: true });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ media: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * POST /api/properties/[id]/media
 *
 * Registers an object that the browser has already uploaded to the
 * private `property-media` bucket under
 * `account-<accountId>/<propertyId>/...`. The server re-checks the
 * prefix, so a client cannot attach an object from another account or
 * another property.
 */
export async function POST(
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
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }

  const rec = body as Record<string, unknown>;
  const storagePath = typeof rec.storage_path === "string" ? rec.storage_path.trim() : "";
  if (!storagePath || storagePath.length > 500) {
    return NextResponse.json({ error: t("invalidStoragePath") }, { status: 400 });
  }
  if (!isPropertyMediaPath(ctx.accountId, id, storagePath)) {
    return NextResponse.json({ error: t("invalidStoragePath") }, { status: 400 });
  }

  let kind: PropertyMediaKind = "image";
  let altText: string | null = null;
  try {
    if (rec.kind !== undefined) kind = validateMediaKind(rec.kind);
    altText = validateAltText(rec.alt_text);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : t("invalidJson") },
      { status: 400 },
    );
  }

  try {
    if (!(await propertyExists(ctx.accountId, id))) return notFound();

    const admin = supabaseAdmin();
    const { data: last } = await admin
      .from("property_media")
      .select("position")
      .eq("property_id", id)
      .eq("account_id", ctx.accountId)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();

    const position =
      last && typeof last.position === "number" ? last.position + 1 : 0;

    const { data, error } = await admin
      .from("property_media")
      .insert({
        account_id: ctx.accountId,
        property_id: id,
        storage_path: storagePath,
        kind,
        position,
        alt_text: altText,
      })
      .select("*")
      .single();

    if (error) {
      console.error("[property media] insert failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ media: data }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
