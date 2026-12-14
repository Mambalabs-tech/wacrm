"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { PropertyDetail } from "@/lib/properties/types";
import { PropertyForm } from "@/components/properties/property-form";

export default function EditPropertyPage() {
  const t = useTranslations("Properties");
  const tForm = useTranslations("Properties.form");
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [property, setProperty] = useState<PropertyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/properties/${id}`);
      if (res.status === 404) {
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        toast.error(t("toast.loadFailed"));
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

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          href={`/properties/${id}`}
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          {tForm("back")}
        </Link>
        <h1 className="text-2xl font-bold text-foreground">
          {tForm("editTitle")}
        </h1>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : notFound || !property ? (
        <p className="rounded-xl border border-border/50 bg-card/60 p-6 text-sm text-muted-foreground">
          {t("toast.loadFailed")}
        </p>
      ) : (
        <PropertyForm mode="edit" property={property} />
      )}
    </div>
  );
}
