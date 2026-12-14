"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  Bath,
  BedDouble,
  Building2,
  CalendarDays,
  Loader2,
  MapPin,
  Pencil,
  Ruler,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { formatCurrency } from "@/lib/currency";
import {
  PROPERTY_STATUSES,
  type PropertyDetail,
} from "@/lib/properties/types";
import { GatedButton } from "@/components/ui/gated-button";
import { PropertyGallery } from "@/components/properties/property-gallery";
import { PropertyMediaManager } from "@/components/properties/property-media-manager";
import { StatusBadge } from "@/components/properties/status-badge";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60";

function formatDate(value: string | null, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function PropertyDetailPage() {
  const t = useTranslations("Properties");
  const tDetail = useTranslations("Properties.detail");
  const tFields = useTranslations("Properties.fields");
  const tStatus = useTranslations("Properties.status");
  const tGate = useTranslations("GatedButton");
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const locale = useLocale();
  const canEdit = useCan("send-messages");
  const id = params.id;

  const [property, setProperty] = useState<PropertyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingStatus, setSavingStatus] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/properties/${id}`);
      if (!res.ok) {
        setProperty(null);
        return;
      }
      const json = (await res.json()) as { property: PropertyDetail };
      setProperty(json.property);
    } catch {
      toast.error(t("toast.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateStatus(status: string) {
    if (!property || !canEdit) return;
    setSavingStatus(true);
    try {
      const res = await fetch(`/api/properties/${property.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        toast.error(json?.error ?? t("toast.saveFailed"));
        return;
      }
      setProperty((prev) =>
        prev ? { ...prev, status: status as PropertyDetail["status"] } : prev,
      );
      toast.success(t("form.savedTitle"));
    } catch {
      toast.error(t("toast.saveFailed"));
    } finally {
      setSavingStatus(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  }

  if (!property) {
    return (
      <div className="space-y-4">
        <Link
          href="/properties"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          {tDetail("back")}
        </Link>
        <p className="rounded-xl border border-border/50 bg-card/60 p-6 text-sm text-muted-foreground">
          {t("toast.loadFailed")}
        </p>
      </div>
    );
  }

  const location = [property.area, property.address].filter(Boolean).join(" · ");
  const listed = formatDate(property.created_at, locale);
  const updated = formatDate(property.updated_at, locale);
  const availableFrom = formatDate(property.available_from, locale);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link
            href="/properties"
            className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            {tDetail("back")}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground">
              {property.title}
            </h1>
            <StatusBadge status={property.status} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Building2 className="size-3.5" />
              {t(`listingType.${property.listing_type}`)} ·{" "}
              {t(`propertyType.${property.property_type}`)}
            </span>
            {location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5" />
                {location}
              </span>
            )}
          </p>
        </div>

        <GatedButton
          type="button"
          canAct={canEdit}
          gateReason={tGate("reasons.editProperties")}
          onClick={() => router.push(`/properties/${property.id}/edit`)}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Pencil className="size-4" />
          {tDetail("edit")}
        </GatedButton>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <PropertyGallery
            title={property.title}
            media={property.property_media ?? []}
          />

          <section className="space-y-2 rounded-xl border border-border/50 bg-card/60 p-4">
            <h2 className="text-sm font-semibold text-foreground">
              {tDetail("description")}
            </h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
              {property.description || tDetail("noDescription")}
            </p>
          </section>

          <section className="space-y-2 rounded-xl border border-border/50 bg-card/60 p-4">
            <h2 className="text-sm font-semibold text-foreground">
              {tDetail("features")}
            </h2>
            {property.features.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tDetail("noFeatures")}
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {property.features.map((feature) => (
                  <li
                    key={feature}
                    className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] text-foreground"
                  >
                    {feature}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <PropertyMediaManager
            propertyId={property.id}
            media={property.property_media ?? []}
            onChange={load}
          />
        </div>

        <aside className="space-y-4">
          <section className="space-y-3 rounded-xl border border-border/50 bg-card/60 p-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                {tFields("price")}
              </p>
              <p className="text-xl font-bold text-primary">
                {property.price === null
                  ? t("card.priceOnRequest")
                  : formatCurrency(property.price, property.currency)}
                {property.price !== null &&
                  property.listing_type === "rent" && (
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("card.perMonth")}
                    </span>
                  )}
              </p>
            </div>

            {(property.service_charge !== null ||
              property.deposit !== null) && (
              <dl className="grid grid-cols-2 gap-2 text-xs">
                {property.service_charge !== null && (
                  <div>
                    <dt className="text-muted-foreground">
                      {tFields("serviceCharge")}
                    </dt>
                    <dd className="font-medium text-foreground">
                      {formatCurrency(
                        property.service_charge,
                        property.currency,
                      )}
                    </dd>
                  </div>
                )}
                {property.deposit !== null && (
                  <div>
                    <dt className="text-muted-foreground">
                      {tFields("deposit")}
                    </dt>
                    <dd className="font-medium text-foreground">
                      {formatCurrency(property.deposit, property.currency)}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </section>

          <section className="space-y-3 rounded-xl border border-border/50 bg-card/60 p-4">
            <h2 className="text-sm font-semibold text-foreground">
              {tDetail("specs")}
            </h2>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                <BedDouble className="size-4" />
                <span className="text-foreground">
                  {property.bedrooms ?? tDetail("notSet")}
                </span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Bath className="size-4" />
                <span className="text-foreground">
                  {property.bathrooms ?? tDetail("notSet")}
                </span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Ruler className="size-4" />
                <span className="text-foreground">
                  {property.size_sqm !== null
                    ? t("card.sqm", { size: property.size_sqm })
                    : tDetail("notSet")}
                </span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <CalendarDays className="size-4" />
                <span className="text-foreground">
                  {availableFrom ?? tDetail("notSet")}
                </span>
              </div>
            </div>
          </section>

          <section className="space-y-3 rounded-xl border border-border/50 bg-card/60 p-4">
            <h2 className="text-sm font-semibold text-foreground">
              {tDetail("availability")}
            </h2>
            <select
              value={property.status}
              disabled={!canEdit || savingStatus}
              onChange={(e) => void updateStatus(e.target.value)}
              className={SELECT_CLASS}
            >
              {PROPERTY_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {tStatus(status)}
                </option>
              ))}
            </select>
            {!canEdit && (
              <p className="text-[11px] text-muted-foreground">
                {t("form.readOnly")}
              </p>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-border/50 bg-card/60 p-4 text-sm">
            <h2 className="text-sm font-semibold text-foreground">
              {tDetail("owner")}
            </h2>
            <p className="text-muted-foreground">
              {property.owner_contact_name ??
                property.owner_contact_phone ??
                tDetail("notSet")}
            </p>
            <h2 className="pt-2 text-sm font-semibold text-foreground">
              {tDetail("assignedAgent")}
            </h2>
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <UserRound className="size-3.5" />
              {property.assigned_agent_name ?? tDetail("notSet")}
            </p>
            <div className="pt-3 text-[11px] text-muted-foreground">
              {listed && <p>{tDetail("listed", { date: listed })}</p>}
              {updated && <p>{tDetail("updated", { date: updated })}</p>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
