"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { PropertyStatus } from "@/lib/properties/types";

/**
 * Status chip for the property inventory. Colours mirror the deal
 * status palette elsewhere in the dashboard: primary = live/available,
 * amber = reserved, red = gone (sold/rented), muted = off market/draft.
 */
const STATUS_CLASS: Record<PropertyStatus, string> = {
  draft: "border-border bg-card text-muted-foreground",
  available: "border-primary/40 bg-primary/10 text-primary",
  reserved: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  sold: "border-red-500/40 bg-red-500/10 text-red-400",
  rented: "border-red-500/40 bg-red-500/10 text-red-400",
  off_market: "border-border bg-muted text-muted-foreground",
};

export function StatusBadge({
  status,
  className,
}: {
  status: PropertyStatus;
  className?: string;
}) {
  const t = useTranslations("Properties.status");
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        STATUS_CLASS[status],
        className,
      )}
    >
      {t(status)}
    </span>
  );
}
