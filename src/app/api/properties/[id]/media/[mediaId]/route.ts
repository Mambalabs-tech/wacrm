import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { isUuid } from "@/lib/api/v1/pagination";
import { getT } from "@/lib/i18n/translate";
import type { PropertyMediaKind } from "@/lib/properties/types";
import {
  validateAltText,
  validateMediaKind,
  validateMediaPosition,
} from "@/lib/properties/validation";

const t = getT("Api.properties");

function notFound() {
  return NextResponse.json({ error: t("notFound") }, { status: 404 });
}

/** Load one media row scoped by account + property; null means 404. */
async function loadMedia(
  accountId: string,
  propertyId: string,
  mediaId: string,
): Promise<{ id: string; storage_path: string } | null> {
  const { data, error } = await supabaseAdmin()
    .from("property_media")
    .select("id, storage_path")
    .eq("id", mediaId)
    .eq("property_id", propertyId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { id: string; storage_path: string } | null) ?? null;
}

/**
 * PATCH /api/properties/[id]/media/[mediaId]
 *
 * Edit alt text, kind, or the display position (used for reordering).
 * Media is operational data, so agent+ can edit it.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; mediaId: string }> },
) {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id, mediaId } = await params;
  if (!isUuid(id) || !isUuid(mediaId)) return notFound();

  const body = await request.json().catch(() => null);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: t("invalidJson") }, { status: 400 });
  }
  const rec = body as Record<string, unknown>;

  const update: {
    alt_text?: string | null;
    kind?: PropertyMediaKind;
    position?: number;
  } = {};

  try {
    if (Object.prototype.hasOwnProperty.call(rec, "alt_text")) {
      update.alt_text = validateAltText(rec.alt_text);
    }
    if (Object.prototype.hasOwnProperty.call(rec, "kind")) {
      update.kind = validateMediaKind(rec.kind);
    }
    if (Object.prototype.hasOwnProperty.call(rec, "position")) {
      update.position = validateMediaPosition(rec.position);
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : t("invalidJson") },
      { status: 400 },
    );
  }

  try {
    const existing = await loadMedia(ctx.accountId, id, mediaId);
    if (!existing) return notFound();
    if (Object.keys(update).length === 0) {
      return NextResponse.json({ media: existing });
    }

    const { data, error } = await supabaseAdmin()
      .from("property_media")
      .update(update)
      .eq("id", mediaId)
      .eq("property_id", id)
      .eq("account_id", ctx.accountId)
      .select("*")
      .maybeSingle();

    if (error) {
      console.error("[property media] patch failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) return notFound();
    return NextResponse.json({ media: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/**
 * DELETE /api/properties/[id]/media/[mediaId]
 *
 * Removes the storage object and then the row. The object delete is
 * best-effort for the same reason as property deletion: an orphaned
 * object is a cleanup nit, not a reason to keep a broken media row.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; mediaId: string }> },
) {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }

  const { id, mediaId } = await params;
  if (!isUuid(id) || !isUuid(mediaId)) return notFound();

  try {
    const existing = await loadMedia(ctx.accountId, id, mediaId);
    if (!existing) return notFound();

    const admin = supabaseAdmin();
    if (existing.storage_path) {
      const { error: storageError } = await admin.storage
        .from("property-media")
        .remove([existing.storage_path]);
      if (storageError) {
        console.error(
          "[property media] storage cleanup failed:",
          storageError.message,
        );
      }
    }

    const { data: deleted, error } = await admin
      .from("property_media")
      .delete()
      .eq("id", mediaId)
      .eq("property_id", id)
      .eq("account_id", ctx.accountId)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[property media] delete failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!deleted) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
