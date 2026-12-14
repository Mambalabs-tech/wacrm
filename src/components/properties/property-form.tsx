"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { CURRENCIES, formatCurrency } from "@/lib/currency";
import {
  LISTING_TYPES,
  PROPERTY_STATUSES,
  PROPERTY_TYPES,
  type PropertyDetail,
} from "@/lib/properties/types";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary";

interface FormState {
  title: string;
  description: string;
  listing_type: string;
  property_type: string;
  status: string;
  price: string;
  currency: string;
  service_charge: string;
  deposit: string;
  bedrooms: string;
  bathrooms: string;
  size_sqm: string;
  area: string;
  address: string;
  latitude: string;
  longitude: string;
  features: string;
  available_from: string;
  assigned_agent_id: string;
  owner_contact_id: string;
}

function toFormState(
  property: PropertyDetail | null,
  defaultCurrency: string,
): FormState {
  return {
    title: property?.title ?? "",
    description: property?.description ?? "",
    listing_type: property?.listing_type ?? "rent",
    property_type: property?.property_type ?? "apartment",
    status: property?.status ?? "available",
    price: property?.price === null || property?.price === undefined ? "" : String(property.price),
    currency: property?.currency ?? defaultCurrency,
    service_charge:
      property?.service_charge === null || property?.service_charge === undefined
        ? ""
        : String(property.service_charge),
    deposit:
      property?.deposit === null || property?.deposit === undefined
        ? ""
        : String(property.deposit),
    bedrooms:
      property?.bedrooms === null || property?.bedrooms === undefined
        ? ""
        : String(property.bedrooms),
    bathrooms:
      property?.bathrooms === null || property?.bathrooms === undefined
        ? ""
        : String(property.bathrooms),
    size_sqm:
      property?.size_sqm === null || property?.size_sqm === undefined
        ? ""
        : String(property.size_sqm),
    area: property?.area ?? "",
    address: property?.address ?? "",
    latitude:
      property?.latitude === null || property?.latitude === undefined
        ? ""
        : String(property.latitude),
    longitude:
      property?.longitude === null || property?.longitude === undefined
        ? ""
        : String(property.longitude),
    features: (property?.features ?? []).join(", "),
    available_from: property?.available_from ?? "",
    assigned_agent_id: property?.assigned_agent_id ?? "",
    owner_contact_id: property?.owner_contact_id ?? "",
  };
}

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

interface AgentOption {
  id: string;
  full_name: string | null;
}

interface ContactOption {
  id: string;
  name: string | null;
  phone: string | null;
}

interface PropertyFormProps {
  mode: "create" | "edit";
  property?: PropertyDetail | null;
}

export function PropertyForm({ mode, property }: PropertyFormProps) {
  const t = useTranslations("Properties");
  const tFields = useTranslations("Properties.fields");
  const tForm = useTranslations("Properties.form");
  const tListing = useTranslations("Properties.listingType");
  const tType = useTranslations("Properties.propertyType");
  const tStatus = useTranslations("Properties.status");
  const tGate = useTranslations("GatedButton");
  const router = useRouter();
  const supabase = createClient();
  const { defaultCurrency } = useAuth();
  const canEdit = useCan("send-messages");
  const canDelete = useCan("edit-settings");

  const [form, setForm] = useState<FormState>(() =>
    toFormState(property ?? null, defaultCurrency),
  );
  // Value the form was last seeded with. Used to tell "the user has not
  // touched the currency field" apart from "the user picked a currency
  // before the account default finished loading" — the latter must win.
  const seededCurrency = useRef(defaultCurrency);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);

  // Re-seed when the account default currency resolves (the first render
  // happens before useAuth finishes loading) — but never clobber a value
  // the user already picked or an existing property's currency.
  useEffect(() => {
    if (mode !== "create" || property) return;
    setForm((prev) =>
      prev.currency === seededCurrency.current
        ? { ...prev, currency: defaultCurrency }
        : prev,
    );
    seededCurrency.current = defaultCurrency;
  }, [defaultCurrency, mode, property]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [agentRes, contactRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, full_name")
          .order("full_name", { ascending: true })
          .limit(100),
        supabase
          .from("contacts")
          .select("id, name, phone")
          .order("name", { ascending: true })
          .limit(200),
      ]);
      if (cancelled) return;
      setAgents((agentRes.data ?? []) as AgentOption[]);
      setContacts((contactRes.data ?? []) as ContactOption[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const features = useMemo(
    () =>
      form.features
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    [form.features],
  );

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canEdit) return;

    if (!form.title.trim()) {
      toast.error(tForm("required"));
      return;
    }

    const payload = {
      title: form.title.trim(),
      description: stringOrNull(form.description),
      listing_type: form.listing_type,
      property_type: form.property_type,
      status: form.status,
      price: numberOrNull(form.price),
      currency: form.currency,
      service_charge: numberOrNull(form.service_charge),
      deposit: numberOrNull(form.deposit),
      bedrooms: numberOrNull(form.bedrooms),
      bathrooms: numberOrNull(form.bathrooms),
      size_sqm: numberOrNull(form.size_sqm),
      area: stringOrNull(form.area),
      address: stringOrNull(form.address),
      latitude: numberOrNull(form.latitude),
      longitude: numberOrNull(form.longitude),
      features,
      available_from: form.available_from || null,
      assigned_agent_id: form.assigned_agent_id || null,
      owner_contact_id: form.owner_contact_id || null,
    };

    setSaving(true);
    try {
      const res = await fetch(
        mode === "create" ? "/api/properties" : `/api/properties/${property?.id}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = (await res.json().catch(() => null)) as
        | { property?: { id: string }; error?: string }
        | null;
      if (!res.ok || !json?.property) {
        toast.error(json?.error ?? t("toast.saveFailed"));
        return;
      }
      toast.success(
        mode === "create" ? tForm("createdTitle") : tForm("savedTitle"),
      );
      router.push(`/properties/${json.property.id}`);
      router.refresh();
    } catch {
      toast.error(t("toast.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!property || !canDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/properties/${property.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        toast.error(json?.error ?? t("toast.deleteFailed"));
        return;
      }
      toast.success(tForm("deletedTitle"));
      router.push("/properties");
      router.refresh();
    } catch {
      toast.error(t("toast.deleteFailed"));
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid gap-4 rounded-xl border border-border/50 bg-card/60 p-4 sm:grid-cols-2">
        <div className="grid gap-2 sm:col-span-2">
          <Label className="text-muted-foreground">{tFields("title")}</Label>
          <Input
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder={tFields("title")}
            required
            maxLength={200}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="grid gap-2 sm:col-span-2">
          <Label className="text-muted-foreground">
            {tFields("description")}
          </Label>
          <Textarea
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            rows={4}
            maxLength={5000}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("listingType")}
          </Label>
          <select
            value={form.listing_type}
            onChange={(e) => set("listing_type", e.target.value)}
            className={SELECT_CLASS}
          >
            {LISTING_TYPES.map((value) => (
              <option key={value} value={value}>
                {tListing(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("propertyType")}
          </Label>
          <select
            value={form.property_type}
            onChange={(e) => set("property_type", e.target.value)}
            className={SELECT_CLASS}
          >
            {PROPERTY_TYPES.map((value) => (
              <option key={value} value={value}>
                {tType(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("status")}</Label>
          <select
            value={form.status}
            onChange={(e) => set("status", e.target.value)}
            className={SELECT_CLASS}
          >
            {PROPERTY_STATUSES.map((value) => (
              <option key={value} value={value}>
                {tStatus(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("currency")}</Label>
          <select
            value={form.currency}
            onChange={(e) => set("currency", e.target.value)}
            className={SELECT_CLASS}
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </select>
        </label>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("price")}</Label>
          <Input
            type="number"
            min={0}
            step="any"
            value={form.price}
            onChange={(e) => set("price", e.target.value)}
            placeholder={tForm("priceHint")}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
          {form.price && (
            <p className="text-[11px] text-muted-foreground">
              {formatCurrency(Number(form.price) || 0, form.currency)}
            </p>
          )}
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("serviceCharge")}
          </Label>
          <Input
            type="number"
            min={0}
            step="any"
            value={form.service_charge}
            onChange={(e) => set("service_charge", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("deposit")}</Label>
          <Input
            type="number"
            min={0}
            step="any"
            value={form.deposit}
            onChange={(e) => set("deposit", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("bedrooms")}
          </Label>
          <Input
            type="number"
            min={0}
            value={form.bedrooms}
            onChange={(e) => set("bedrooms", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("bathrooms")}
          </Label>
          <Input
            type="number"
            min={0}
            step="0.5"
            value={form.bathrooms}
            onChange={(e) => set("bathrooms", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("sizeSqm")}</Label>
          <Input
            type="number"
            min={0}
            step="any"
            value={form.size_sqm}
            onChange={(e) => set("size_sqm", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("availableFrom")}
          </Label>
          <Input
            type="date"
            value={form.available_from}
            onChange={(e) => set("available_from", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("area")}</Label>
          <Input
            value={form.area}
            onChange={(e) => set("area", e.target.value)}
            placeholder={tFields("area")}
            maxLength={120}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">{tFields("address")}</Label>
          <Input
            value={form.address}
            onChange={(e) => set("address", e.target.value)}
            placeholder={tFields("address")}
            maxLength={300}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("latitude")}
          </Label>
          <Input
            type="number"
            step="any"
            min={-90}
            max={90}
            value={form.latitude}
            onChange={(e) => set("latitude", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("longitude")}
          </Label>
          <Input
            type="number"
            step="any"
            min={-180}
            max={180}
            value={form.longitude}
            onChange={(e) => set("longitude", e.target.value)}
            className="border-border bg-muted text-foreground"
          />
        </div>

        <div className="grid gap-2 sm:col-span-2">
          <Label className="text-muted-foreground">
            {tFields("features")}
          </Label>
          <Input
            value={form.features}
            onChange={(e) => set("features", e.target.value)}
            placeholder={tFields("featuresHint")}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("assignedAgent")}
          </Label>
          <select
            value={form.assigned_agent_id}
            onChange={(e) => set("assigned_agent_id", e.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">{tFields("none")}</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.full_name || agent.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2">
          <Label className="text-muted-foreground">
            {tFields("ownerContact")}
          </Label>
          <select
            value={form.owner_contact_id}
            onChange={(e) => set("owner_contact_id", e.target.value)}
            className={SELECT_CLASS}
          >
            <option value="">{tFields("none")}</option>
            {contacts.map((contact) => (
              <option key={contact.id} value={contact.id}>
                {contact.name || contact.phone || contact.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push("/properties")}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            {tForm("cancel")}
          </Button>
          {mode === "edit" && property && (
            <GatedButton
              type="button"
              variant="outline"
              canAct={canDelete}
              gateReason={tGate("reasons.deleteProperties")}
              onClick={() => setDeleteOpen(true)}
              className="border-red-500/40 text-red-400 hover:bg-red-500/10"
            >
              <Trash2 className="size-4" />
              {tForm("delete")}
            </GatedButton>
          )}
        </div>

        <GatedButton
          type="submit"
          canAct={canEdit}
          gateReason={tGate("reasons.editProperties")}
          disabled={saving}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          {saving
            ? tForm("saving")
            : mode === "create"
              ? tForm("create")
              : tForm("save")}
        </GatedButton>
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tForm("deleteTitle")}</DialogTitle>
            <DialogDescription>{tForm("deleteDesc")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {tForm("cancel")}
            </Button>
            <Button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="bg-red-500 text-white hover:bg-red-600"
            >
              {deleting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Trash2 className="size-4" />
              )}
              {deleting ? tForm("deleting") : tForm("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
