"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Building2, ChevronLeft, ChevronRight, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import type { PropertyWithMedia } from "@/lib/properties/types";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { PropertyCard } from "@/components/properties/property-card";
import {
  EMPTY_PROPERTY_FILTERS,
  PropertyFilters,
  hasActiveFilters,
  type PropertyFilterState,
} from "@/components/properties/property-filters";

const PAGE_SIZE = 24;

interface ListResponse {
  properties: PropertyWithMedia[];
  total: number;
  page: number;
  limit: number;
}

function buildQuery(filters: PropertyFilterState, page: number): string {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("limit", String(PAGE_SIZE));

  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.listing_type) params.set("listing_type", filters.listing_type);
  if (filters.property_type) params.set("property_type", filters.property_type);
  if (filters.status) params.set("status", filters.status);
  if (filters.area.trim()) params.set("area", filters.area.trim());
  if (filters.min_price) params.set("min_price", filters.min_price);
  if (filters.max_price) params.set("max_price", filters.max_price);
  if (filters.bedrooms) params.set("bedrooms", filters.bedrooms);
  if (filters.sort !== "newest") params.set("sort", filters.sort);

  return params.toString();
}

export default function PropertiesPage() {
  const t = useTranslations("Properties");
  const tGate = useTranslations("GatedButton");
  const router = useRouter();
  const canEdit = useCan("send-messages");

  const [filters, setFilters] = useState<PropertyFilterState>(
    EMPTY_PROPERTY_FILTERS,
  );
  const [applied, setApplied] = useState<PropertyFilterState>(
    EMPTY_PROPERTY_FILTERS,
  );
  const [page, setPage] = useState(1);
  const [properties, setProperties] = useState<PropertyWithMedia[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (active: PropertyFilterState, nextPage: number) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/properties?${buildQuery(active, nextPage)}`,
        );
        if (!res.ok) {
          toast.error(t("toast.loadFailed"));
          return;
        }
        const json = (await res.json()) as ListResponse;
        setProperties(json.properties ?? []);
        setTotal(json.total ?? 0);
      } catch {
        toast.error(t("toast.loadFailed"));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void load(applied, page);
  }, [applied, page, load]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtering = hasActiveFilters(applied);

  const subtitle = useMemo(
    () => t("list.showing", { count: total }),
    [t, total],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {total > 0 ? subtitle : t("subtitle")}
          </p>
        </div>
        <GatedButton
          type="button"
          canAct={canEdit}
          gateReason={tGate("reasons.createProperties")}
          onClick={() => router.push("/properties/new")}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="size-4" />
          {t("addProperty")}
        </GatedButton>
      </div>

      <PropertyFilters
        value={filters}
        onChange={setFilters}
        onSearch={() => {
          setPage(1);
          setApplied(filters);
        }}
        onClear={() => {
          setFilters(EMPTY_PROPERTY_FILTERS);
          setApplied(EMPTY_PROPERTY_FILTERS);
          setPage(1);
        }}
      />

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : properties.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border/50 bg-card/60 py-20 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">
            {filtering ? t("list.noMatches") : t("list.emptyTitle")}
          </h2>
          {!filtering && (
            <p className="max-w-sm text-xs text-muted-foreground">
              {t("list.emptyDesc")}
            </p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {properties.map((property) => (
            <PropertyCard key={property.id} property={property} />
          ))}
        </div>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <ChevronLeft className="size-4" />
            {t("list.prev")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t("list.pageOf", { page, pages: pageCount })}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={page >= pageCount}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            {t("list.next")}
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
