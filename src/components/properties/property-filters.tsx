"use client";

import { useTranslations } from "next-intl";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  LISTING_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type ListingType,
  type PropertyStatus,
  type PropertyType,
} from "@/lib/properties/types";

/**
 * Filter state kept as strings: price/bedroom inputs are plain text
 * fields, and converting on every keystroke would fight the user (an
 * empty field is "" not null, "10." is mid-typing, etc.). The list page
 * serialises this into the API query on submit.
 */
export interface PropertyFilterState {
  q: string;
  listing_type: "" | ListingType;
  property_type: "" | PropertyType;
  status: "" | PropertyStatus;
  area: string;
  min_price: string;
  max_price: string;
  bedrooms: string;
  sort: "newest" | "price_asc" | "price_desc";
}

export const EMPTY_PROPERTY_FILTERS: PropertyFilterState = {
  q: "",
  listing_type: "",
  property_type: "",
  status: "",
  area: "",
  min_price: "",
  max_price: "",
  bedrooms: "",
  sort: "newest",
};

export function hasActiveFilters(filters: PropertyFilterState): boolean {
  return (
    !!filters.q.trim() ||
    !!filters.listing_type ||
    !!filters.property_type ||
    !!filters.status ||
    !!filters.area.trim() ||
    !!filters.min_price ||
    !!filters.max_price ||
    !!filters.bedrooms
  );
}

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary";

interface PropertyFiltersProps {
  value: PropertyFilterState;
  onChange: (next: PropertyFilterState) => void;
  /** Called when the user submits the search field / presses Enter. */
  onSearch: () => void;
  onClear: () => void;
}

export function PropertyFilters({
  value,
  onChange,
  onSearch,
  onClear,
}: PropertyFiltersProps) {
  const t = useTranslations("Properties.filters");
  const tRoot = useTranslations("Properties");
  const tListing = useTranslations("Properties.listingType");
  const tType = useTranslations("Properties.propertyType");
  const tStatus = useTranslations("Properties.status");
  const set = <K extends keyof PropertyFilterState>(
    key: K,
    next: PropertyFilterState[K],
  ) => onChange({ ...value, [key]: next });

  return (
    <div className="space-y-3 rounded-xl border border-border/50 bg-card/60 p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={value.q}
            onChange={(e) => set("q", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSearch();
            }}
            placeholder={tRoot("searchPlaceholder")}
            className="border-border bg-muted pl-8 text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <Button
          type="button"
          onClick={onSearch}
          className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Search className="size-4" />
          {t("search")}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("listingType")}
          <select
            value={value.listing_type}
            onChange={(e) =>
              set("listing_type", e.target.value as PropertyFilterState["listing_type"])
            }
            className={SELECT_CLASS}
          >
            <option value="">{t("all")}</option>
            {LISTING_TYPES.map((type) => (
              <option key={type} value={type}>
                {tListing(type)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("propertyType")}
          <select
            value={value.property_type}
            onChange={(e) =>
              set(
                "property_type",
                e.target.value as PropertyFilterState["property_type"],
              )
            }
            className={SELECT_CLASS}
          >
            <option value="">{t("all")}</option>
            {PROPERTY_TYPES.map((type) => (
              <option key={type} value={type}>
                {tType(type)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("status")}
          <select
            value={value.status}
            onChange={(e) =>
              set("status", e.target.value as PropertyFilterState["status"])
            }
            className={SELECT_CLASS}
          >
            <option value="">{t("all")}</option>
            {PROPERTY_STATUSES.map((status) => (
              <option key={status} value={status}>
                {tStatus(status)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("area")}
          <Input
            value={value.area}
            onChange={(e) => set("area", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSearch();
            }}
            placeholder={t("areaPlaceholder")}
            className="h-9 border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("bedrooms")}
          <Input
            type="number"
            min={0}
            value={value.bedrooms}
            onChange={(e) => set("bedrooms", e.target.value)}
            className="h-9 border-border bg-muted text-foreground"
          />
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("sort")}
          <select
            value={value.sort}
            onChange={(e) =>
              set("sort", e.target.value as PropertyFilterState["sort"])
            }
            className={SELECT_CLASS}
          >
            <option value="newest">{t("newest")}</option>
            <option value="price_asc">{t("priceAsc")}</option>
            <option value="price_desc">{t("priceDesc")}</option>
          </select>
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("minPrice")}
          <Input
            type="number"
            min={0}
            value={value.min_price}
            onChange={(e) => set("min_price", e.target.value)}
            className="h-9 border-border bg-muted text-foreground"
          />
        </label>

        <label className="grid gap-1 text-[11px] text-muted-foreground">
          {t("maxPrice")}
          <Input
            type="number"
            min={0}
            value={value.max_price}
            onChange={(e) => set("max_price", e.target.value)}
            className="h-9 border-border bg-muted text-foreground"
          />
        </label>
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onClear}
          className="border-border text-muted-foreground hover:bg-muted"
        >
          <X className="size-4" />
          {t("clear")}
        </Button>
      </div>
    </div>
  );
}
