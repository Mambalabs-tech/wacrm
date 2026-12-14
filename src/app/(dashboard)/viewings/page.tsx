"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  CalendarDays,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  UserRound,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type ViewingStatus = "requested" | "confirmed" | "rescheduled" | "completed" | "cancelled" | "no_show";

interface Viewing {
  id: string;
  account_id: string;
  property_id: string;
  contact_id: string;
  agent_id: string | null;
  scheduled_at: string;
  duration_min: number;
  status: ViewingStatus;
  notes: string | null;
  created_at: string;
  property?: { id: string; title: string; area?: string | null; address?: string | null; price?: number | null; currency?: string | null; status?: string | null } | null;
  contact?: { id: string; name?: string | null; phone?: string | null; email?: string | null } | null;
  agent?: { user_id: string; full_name?: string | null; email?: string | null } | null;
}

interface AgentOption { user_id: string; full_name?: string | null; email?: string | null; account_role?: string; }

const STATUS_COLORS: Record<ViewingStatus, string> = {
  requested: "bg-amber-500/10 text-amber-700 border-amber-500/20",
  confirmed: "bg-emerald-500/10 text-emerald-700 border-emerald-500/20",
  rescheduled: "bg-blue-500/10 text-blue-700 border-blue-500/20",
  completed: "bg-slate-500/10 text-slate-700 border-slate-500/20",
  cancelled: "bg-rose-500/10 text-rose-700 border-rose-500/20",
  no_show: "bg-orange-500/10 text-orange-700 border-orange-500/20",
};

function fmt(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function toLocalInputValue(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ViewingsPage() {
  const t = useTranslations("Viewings");
  const [viewings, setViewings] = useState<Viewing[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Viewing | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [rescheduleAt, setRescheduleAt] = useState("");
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [assignAgentId, setAssignAgentId] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      const res = await fetch(`/api/viewings?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load viewings");
      setViewings((json.viewings ?? []) as Viewing[]);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, t]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/viewings/agents');
        const json = await res.json();
        if (res.ok) setAgents((json.agents ?? []) as AgentOption[]);
      } catch { /* ignore */ }
    })();
  }, []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return viewings;
    return viewings.filter((v) => {
      const hay = [v.property?.title, v.property?.area, v.contact?.name, v.contact?.phone, v.agent?.full_name, v.status].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(needle);
    });
  }, [q, viewings]);

  const counts = useMemo(() => {
    const c = { requested: 0, confirmed: 0, rescheduled: 0, completed: 0, cancelled: 0, no_show: 0, upcoming: 0 };
    const now = Date.now();
    for (const v of viewings) {
      c[v.status]++;
      if (["requested", "confirmed", "rescheduled"].includes(v.status) && new Date(v.scheduled_at).getTime() >= now) c.upcoming++;
    }
    return c;
  }, [viewings]);

  function openDetails(v: Viewing) {
    setSelected(v);
    setRescheduleAt(toLocalInputValue(v.scheduled_at));
    setAssignAgentId(v.agent_id || "");
    setRescheduleOpen(false);
  }

  async function runAction(id: string, action: string, body: Record<string, unknown> = {}) {
    setActionBusy(true);
    try {
      const res = await fetch(`/api/viewings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...body }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t("actionFailed"));
      toast.success(t("actionSuccess"));
      setRescheduleOpen(false);
      setSelected(null);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t("actionFailed"));
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          {t("refresh")}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("stats.upcoming")}</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{counts.upcoming}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("stats.pending")}</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{counts.requested}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("stats.confirmed")}</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{counts.confirmed}</div></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t("stats.completed")}</CardTitle></CardHeader><CardContent><div className="text-2xl font-bold">{counts.completed}</div></CardContent></Card>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("searchPlaceholder")} className="sm:max-w-sm" />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-md border border-input bg-background px-3 text-sm sm:w-48"
        >
          <option value="all">{t("allStatuses")}</option>
          {(["requested","confirmed","rescheduled","completed","cancelled","no_show"] as ViewingStatus[]).map((s) => (
            <option key={s} value={s}>{t(`status.${s}`)}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground"><Loader2 className="size-6 animate-spin" /></div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border/50 bg-card/60 py-20 text-center">
          <CalendarDays className="size-8 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">{t("emptyTitle")}</h2>
          <p className="max-w-sm text-xs text-muted-foreground">{t("emptyDesc")}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border/50 bg-card/60">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("table.when")}</th>
                  <th className="px-4 py-3 font-medium">{t("table.property")}</th>
                  <th className="px-4 py-3 font-medium">{t("table.customer")}</th>
                  <th className="px-4 py-3 font-medium">{t("table.agent")}</th>
                  <th className="px-4 py-3 font-medium">{t("table.status")}</th>
                  <th className="px-4 py-3 font-medium">{t("table.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((v) => (
                  <tr key={v.id} className="border-t border-border/40 align-top">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium text-foreground">{fmt(v.scheduled_at)}</div>
                      <div className="text-xs text-muted-foreground">{v.duration_min} min</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{v.property?.title || t("unknownProperty")}</div>
                      <div className="text-xs text-muted-foreground">{[v.property?.area, v.property?.address].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{v.contact?.name || t("unknownCustomer")}</div>
                      <div className="text-xs text-muted-foreground">{v.contact?.phone || v.contact?.email || ""}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-foreground">{v.agent?.full_name || t("unassigned")}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className={STATUS_COLORS[v.status]}>{t(`status.${v.status}`)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => openDetails(v)}>{t("details")}</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={!!selected} onOpenChange={(open) => { if (!open) { setSelected(null); setRescheduleOpen(false); } }}>
        <DialogContent className="max-w-2xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{t("detailsTitle")}</DialogTitle>
                <DialogDescription>{t("detailsDesc")}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 sm:grid-cols-2 text-sm">
                <div><div className="text-muted-foreground">{t("table.property")}</div><div className="font-medium">{selected.property?.title || t("unknownProperty")}</div><div className="text-xs text-muted-foreground">{[selected.property?.area, selected.property?.address].filter(Boolean).join(" · ")}</div></div>
                <div><div className="text-muted-foreground">{t("table.customer")}</div><div className="font-medium">{selected.contact?.name || t("unknownCustomer")}</div><div className="text-xs text-muted-foreground">{selected.contact?.phone || ""}{selected.contact?.email ? ` · ${selected.contact.email}` : ""}</div></div>
                <div><div className="text-muted-foreground">{t("table.when")}</div><div className="font-medium">{fmt(selected.scheduled_at)}</div><div className="text-xs text-muted-foreground">{selected.duration_min} min</div></div>
                <div><div className="text-muted-foreground">{t("table.agent")}</div><div className="font-medium">{selected.agent?.full_name || t("unassigned")}</div></div>
                <div><div className="text-muted-foreground">{t("table.status")}</div><Badge variant="outline" className={STATUS_COLORS[selected.status]}>{t(`status.${selected.status}`)}</Badge></div>
                {selected.notes && <div className="sm:col-span-2"><div className="text-muted-foreground">{t("notes")}</div><div className="whitespace-pre-wrap">{selected.notes}</div></div>}
                <div className="sm:col-span-2 space-y-2 rounded-md border border-border p-3">
                  <label className="text-sm font-medium">{t("assignAgent")}</label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select value={assignAgentId} onChange={(e) => setAssignAgentId(e.target.value)} className="h-10 flex-1 rounded-md border border-input bg-background px-3 text-sm">
                      <option value="">{t("unassigned")}</option>
                      {agents.map((a) => (
                        <option key={a.user_id} value={a.user_id}>{a.full_name || a.email || a.user_id}</option>
                      ))}
                    </select>
                    <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => void runAction(selected.id, "assign", { agent_id: assignAgentId || null })}>{t("actions.assign")}</Button>
                  </div>
                </div>
              </div>

              {rescheduleOpen && (
                <div className="space-y-2 rounded-md border border-border p-3">
                  <label className="text-sm font-medium">{t("newDateTime")}</label>
                  <Input type="datetime-local" value={rescheduleAt} onChange={(e) => setRescheduleAt(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" disabled={actionBusy || !rescheduleAt} onClick={() => void runAction(selected.id, "reschedule", { scheduled_at: new Date(rescheduleAt).toISOString() })}>
                      {actionBusy ? <Loader2 className="size-4 animate-spin" /> : <Clock3 className="size-4" />} {t("saveReschedule")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRescheduleOpen(false)}>{t("cancelAction")}</Button>
                  </div>
                </div>
              )}

              <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  {selected.status !== "confirmed" && selected.status !== "completed" && selected.status !== "cancelled" && (
                    <Button size="sm" disabled={actionBusy} onClick={() => void runAction(selected.id, "confirm")}>
                      {actionBusy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} {t("actions.confirm")}
                    </Button>
                  )}
                  {selected.status !== "completed" && selected.status !== "cancelled" && (
                    <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => setRescheduleOpen((v) => !v)}>
                      <Clock3 className="size-4" /> {t("actions.reschedule")}
                    </Button>
                  )}
                  {selected.status !== "completed" && selected.status !== "cancelled" && (
                    <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => void runAction(selected.id, "complete")}>
                      <CheckCircle2 className="size-4" /> {t("actions.complete")}
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.status !== "completed" && selected.status !== "cancelled" && (
                    <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => void runAction(selected.id, "no_show")}>
                      <UserRound className="size-4" /> {t("actions.noShow")}
                    </Button>
                  )}
                  {selected.status !== "cancelled" && selected.status !== "completed" && (
                    <Button size="sm" variant="destructive" disabled={actionBusy} onClick={() => void runAction(selected.id, "cancel")}>
                      <XCircle className="size-4" /> {t("actions.cancel")}
                    </Button>
                  )}
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
