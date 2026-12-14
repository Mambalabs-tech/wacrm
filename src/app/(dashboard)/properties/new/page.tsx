"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { PropertyForm } from "@/components/properties/property-form";

export default function NewPropertyPage() {
  const t = useTranslations("Properties.form");

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          href="/properties"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          {t("back")}
        </Link>
        <h1 className="text-2xl font-bold text-foreground">{t("newTitle")}</h1>
      </div>

      <PropertyForm mode="create" />
    </div>
  );
}
