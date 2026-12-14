"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Bath, BedDouble, Building2, MapPin, Ruler } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { mediaProxyUrl } from "@/lib/storage/media-ref";
import type { PropertyWithMedia } from "@/lib/properties/types";
import { StatusBadge } from "./status-badge";

function primaryImage(property: PropertyWithMedia): string | null {
  const images = (property.property_media ?? [])
    .filter((m) => m.kind === "image")
    .sort((a, b) => a.position - b.position);
  const first = images[0];
  return first ? mediaProxyUrl("property-media", first.storage_path) : null;
}

export function PropertyCard({ property }: { property: PropertyWithMedia }) {
  const t = useTranslations("Properties");
  const locale = useLocale();
  const image = primaryImage(property);
  const location = property.area || property.address;

  return (
    <Link
      href={`/properties/${property.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-border/50 bg-muted/70 shadow-sm transition-all hover:-translate-y-0.5 hover:border-border hover:bg-muted hover:shadow-lg"
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-card">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={property.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <Building2 className="size-8" />
          </div>
        )}
        <div className="absolute left-2 top-2 flex items-center gap-1.5">
          <span className="rounded-full bg-background/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-foreground backdrop-blur">
            {t(`listingType.${property.listing_type}`)}
          </span>
          <StatusBadge status={property.status} />
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
          {property.title}
        </h3>
        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
          <MapPin className="size-3 shrink-0" />
          {location || t("detail.notSet")}
        </p>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          {property.bedrooms !== null && (
            <span className="flex items-center gap-1">
              <BedDouble className="size-3.5" />
              {t("card.beds", { count: property.bedrooms })}
            </span>
          )}
          {property.bathrooms !== null && (
            <span className="flex items-center gap-1">
              <Bath className="size-3.5" />
              {t("card.baths", { count: property.bathrooms })}
            </span>
          )}
          {property.size_sqm !== null && (
            <span className="flex items-center gap-1">
              <Ruler className="size-3.5" />
              {t("card.sqm", { size: property.size_sqm })}
            </span>
          )}
        </div>

        <div className="mt-auto pt-1">
          <span className="text-base font-bold text-primary">
            {property.price === null
              ? t("card.priceOnRequest")
              : formatCurrency(property.price, property.currency)}
            {property.price !== null && property.listing_type === "rent" && (
              <span className="text-xs font-medium text-muted-foreground">
                {t("card.perMonth")}
              </span>
            )}
          </span>
        </div>

        <p className="text-[10px] text-muted-foreground/70">
          {new Date(property.updated_at).toLocaleDateString(locale, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </p>
      </div>
    </Link>
  );
}
