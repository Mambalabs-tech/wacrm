"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { BarChart } from "@/components/tremor/bar-chart";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type AnyObj = Record<string, any>;

const RANGES = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "year", label: "This year" },
  { key: "custom", label: "Custom" },
] as const;

function num(v: unknown) { return typeof v === "number" ? v : Number(v || 0) || 0; }
function pct(a: number, b: number) { return b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "0%"; }

function Kpi({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        {sub ? <div className="mt-1 text-xs text-muted-foreground">{sub}</div> : null}
      </CardContent>
    </Card>
  );
}

function StatTable({ title, columns, rows }: { title: string; columns: string[]; rows: AnyObj[] }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        {rows.length === 0 ? <div className="text-sm text-muted-foreground">No data.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground"><tr>{columns.map(c => <th key={c} className="pb-2 pr-4 font-medium">{c}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border/40">{columns.map(c => <td key={c} className="py-2 pr-4">{String(r[c] ?? "")}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function AnalyticsPage() {
  const [range, setRange] = useState<string>("30d");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AnyObj | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ range });
      if (range === "custom" && start) params.set("start", new Date(start).toISOString());
      if (range === "custom" && end) params.set("end", new Date(end).toISOString());
      const res = await fetch(`/api/analytics?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load analytics");
      setData(json);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Failed to load analytics");
    } finally { setLoading(false); }
  }, [range, start, end]);

  useEffect(() => { void load(); }, [load]);

  const exportCsv = (type: string) => {
    const params = new URLSearchParams({ type, range });
    if (range === "custom" && start) params.set("start", new Date(start).toISOString());
    if (range === "custom" && end) params.set("end", new Date(end).toISOString());
    window.open(`/api/analytics/export?${params.toString()}`, "_blank");
  };

  const overview = (data?.overview ?? {}) as AnyObj;
  const p = (overview.properties ?? {}) as AnyObj;
  const l = (overview.leads ?? {}) as AnyObj;
  const v = (overview.viewings ?? {}) as AnyObj;
  const f = (overview.followups ?? {}) as AnyObj;
  const props = (data?.properties ?? {}) as AnyObj;
  const leads = (data?.leads ?? {}) as AnyObj;
  const viewings = (data?.viewings ?? {}) as AnyObj;
  const comms = (data?.comms ?? {}) as AnyObj;
  const agentPerf = Array.isArray(data?.agentPerformance) ? (data?.agentPerformance as AnyObj[]) : [];

  const funnelRows = useMemo(() => {
    const funnel = (Array.isArray(leads.funnel) ? leads.funnel : []) as AnyObj[];
    return funnel.map((r: AnyObj, i: number) => {
      const prev = i > 0 ? Number((funnel[i - 1] as AnyObj).value || 0) : Number(r.value || 0);
      return { Stage: String(r.stage || ""), Count: Number(r.value || 0), "Conversion from previous": pct(Number(r.value || 0), prev) };
    });
  }, [leads.funnel]);

  const leadStatusChart = (Array.isArray(leads.by_status) ? leads.by_status : []).map((x: AnyObj) => ({ name: String(x.name || "unknown"), Leads: Number(x.value || 0) }));
  const propTypeChart = (Array.isArray(props.by_type) ? props.by_type : []).map((x: AnyObj) => ({ name: String(x.name || "unknown"), Properties: Number(x.value || 0) }));
  const locationChart = (Array.isArray(props.by_location) ? props.by_location : []).map((x: AnyObj) => ({ name: String(x.name || "Unknown"), Properties: Number(x.value || 0) }));
  const leadsOverTime = (Array.isArray(leads.leads_over_time) ? leads.leads_over_time : []).map((x: AnyObj) => ({ name: String(x.date || ""), Leads: Number(x.count || 0) }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Analytics & Reports</h1>
          <p className="mt-1 text-sm text-muted-foreground">Business performance from real CRM, property, viewing, and messaging records (Africa/Nairobi).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={range} onChange={(e)=>setRange(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
            {RANGES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
          {range === "custom" && <>
            <Input type="date" value={start} onChange={(e)=>setStart(e.target.value)} className="w-auto" />
            <Input type="date" value={end} onChange={(e)=>setEnd(e.target.value)} className="w-auto" />
          </>}
          <Button variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`size-4 ${loading?"animate-spin":""}`} /> Refresh</Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={()=>exportCsv("properties")}><Download className="size-4" /> Properties CSV</Button>
        <Button variant="outline" size="sm" onClick={()=>exportCsv("leads")}><Download className="size-4" /> Leads CSV</Button>
        <Button variant="outline" size="sm" onClick={()=>exportCsv("viewings")}><Download className="size-4" /> Viewings CSV</Button>
        <Button variant="outline" size="sm" onClick={()=>exportCsv("conversion")}><Download className="size-4" /> Conversion CSV</Button>
        {data?.role === "owner" || data?.role === "admin" ? <Button variant="outline" size="sm" onClick={()=>exportCsv("agent-performance")}><Download className="size-4" /> Agent Performance CSV</Button> : null}
      </div>

      {loading && !data ? <div className="flex justify-center py-16 text-muted-foreground"><Loader2 className="size-6 animate-spin" /></div> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Total properties" value={num(p.total_properties)} sub={`Available ${num(p.available_properties)} · Reserved ${num(p.reserved_properties)}`} />
        <Kpi label="Sold / Rented" value={`${num(p.sold_properties)} / ${num(p.rented_properties)}`} sub={`Draft ${num(p.draft_properties)} · Off market ${num(p.off_market_properties)}`} />
        <Kpi label="Total leads" value={num(l.total_leads)} sub={`New ${num(l.new_leads)} · Qualified ${num(l.qualified_leads)}`} />
        <Kpi label="Converted / Lost" value={`${num(l.converted_leads)} / ${num(l.lost_leads)}`} sub={`Active ${num(l.active_leads)} · Inactive ${num(l.inactive_leads)}`} />
        <Kpi label="Viewing requests" value={num(v.total_viewings)} sub={`Confirmed ${num(v.confirmed_viewings)} · Completed ${num(v.completed_viewings)}`} />
        <Kpi label="Cancelled / No-show" value={`${num(v.cancelled_viewings)} / ${num(v.no_show_viewings)}`} sub={`Completion ${pct(num(v.completed_viewings), num(v.total_viewings))}`} />
        <Kpi label="Upcoming appointments" value={num(v.upcoming_viewings)} sub="Requested/confirmed/rescheduled in future" />
        <Kpi label="Overdue follow-ups" value={num(f.overdue_followups)} sub={`Upcoming ${num(f.upcoming_followups)} · Completed ${num(f.completed_followups)}`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Leads by status</CardTitle></CardHeader>
          <CardContent>{leadStatusChart.length ? <BarChart data={leadStatusChart} index="name" categories={["Leads"]} colors={["blue"]} valueFormatter={(n)=>String(n)} yAxisWidth={40} /> : <div className="text-sm text-muted-foreground">No data.</div>}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">New leads over time</CardTitle></CardHeader>
          <CardContent>{leadsOverTime.length ? <BarChart data={leadsOverTime} index="name" categories={["Leads"]} colors={["emerald"]} valueFormatter={(n)=>String(n)} yAxisWidth={40} /> : <div className="text-sm text-muted-foreground">No data.</div>}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Properties by type</CardTitle></CardHeader>
          <CardContent>{propTypeChart.length ? <BarChart data={propTypeChart} index="name" categories={["Properties"]} colors={["violet"]} valueFormatter={(n)=>String(n)} yAxisWidth={40} /> : <div className="text-sm text-muted-foreground">No data.</div>}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Properties by location</CardTitle></CardHeader>
          <CardContent>{locationChart.length ? <BarChart data={locationChart} index="name" categories={["Properties"]} colors={["amber"]} valueFormatter={(n)=>String(n)} yAxisWidth={40} layout="vertical" /> : <div className="text-sm text-muted-foreground">No data.</div>}</CardContent>
        </Card>
      </div>

      <StatTable title="Lead conversion funnel" columns={["Stage","Count","Conversion from previous"]} rows={funnelRows} />

      <div className="grid gap-4 xl:grid-cols-2">
        <StatTable title="Most requested properties (by viewings)" columns={["title","area","count"]} rows={((props.most_viewed as AnyObj[] | undefined) ?? []).map((x: AnyObj)=>({ title:String(x.title||""), area:String(x.area||""), count:Number(x.viewings||0) }))} />
        <StatTable title="Stale listings (available/reserved, no viewings in 30 days)" columns={["title","area","status","days_listed"]} rows={((props.stale_listings as AnyObj[] | undefined) ?? []).map((x: AnyObj)=>({ title:String(x.title||""), area:String(x.area||""), status:String(x.status||""), days_listed:Number(x.days_listed||0) }))} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <StatTable title="Lead locations" columns={["name","value"]} rows={((leads.by_location as AnyObj[] | undefined) ?? []).map((x:AnyObj)=>({name:String(x.name||""),value:Number(x.value||0)}))} />
        <StatTable title="Lead budget ranges" columns={["name","value"]} rows={((leads.by_budget as AnyObj[] | undefined) ?? []).map((x:AnyObj)=>({name:String(x.name||""),value:Number(x.value||0)}))} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <StatTable title="Upcoming viewings" columns={["scheduled_at","property_title","contact_name","status"]} rows={((viewings.upcoming as AnyObj[] | undefined) ?? []).map((x:AnyObj)=>({ scheduled_at: x.scheduled_at ? new Date(String(x.scheduled_at)).toLocaleString() : "", property_title: String(x.property_title||""), contact_name: String(x.contact_name || x.contact_phone || ""), status: String(x.status||"") }))} />
        <Card>
          <CardHeader><CardTitle className="text-base">Viewing outcomes</CardTitle></CardHeader>
          <CardContent>{(((viewings.by_status as AnyObj[] | undefined)?.length) ? <BarChart data={((viewings.by_status as AnyObj[])||[]).map((x:AnyObj)=>({name:String(x.name||""),value:Number(x.value||0)}))} index="name" categories={["value"]} colors={["blue"]} valueFormatter={(n)=>String(n)} yAxisWidth={40} /> : <div className="text-sm text-muted-foreground">No data.</div>)}</CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">WhatsApp & AI performance</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 text-sm">
              {[
                ["Incoming conversations", comms.incoming_conversations],
                ["Incoming messages", comms.incoming_messages],
                ["Outbound messages", comms.outbound_messages],
                ["AI bot messages", comms.ai_bot_messages],
                ["Human agent messages", comms.human_agent_messages],
                ["Failed outbound messages", comms.failed_outbound_messages],
                ["Conversations with AI reply", comms.conversations_with_ai_reply],
                ["Conversations with human reply", comms.conversations_with_human_reply],
                ["AI tool executions", comms.ai_tool_executions],
                ["AI tool failures", comms.ai_tool_failures],
                ["Property recommendations (tool calls)", comms.property_recommendations],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-border/40 p-3">
                  <div className="text-muted-foreground">{label}</div>
                  <div className="mt-1 text-lg font-semibold">{Number(value || 0)}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Metrics are based on available message/conversation and AI tool execution logs. No AI accuracy/satisfaction scores are invented.</p>
          </CardContent>
        </Card>

        <StatTable title="Top viewing locations" columns={["name","value"]} rows={((viewings.top_locations as AnyObj[] | undefined) ?? []).map((x:AnyObj)=>({name:String(x.name||""),value:Number(x.value||0)}))} />
      </div>

      {agentPerf.length > 0 && (
        <StatTable
          title="Agent performance (admin/owner)"
          columns={["agent_name","leads_assigned","leads_contacted","qualified_leads","viewings_arranged","viewings_completed","converted_leads","lost_leads","overdue_followups"]}
          rows={agentPerf}
        />
      )}
    </div>
  );
}
