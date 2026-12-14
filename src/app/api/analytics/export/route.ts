import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { createClient } from "@/lib/supabase/server";
import { resolveAnalyticsRange } from "@/lib/analytics/range";

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = Array.isArray(value) ? value.join("; ") : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const header = columns.map(csvEscape).join(",");
  const body = rows.map((r) => columns.map((c) => csvEscape(r[c])).join(",")).join("\n");
  return `${header}\n${body}\n`;
}

export async function GET(request: Request) {
  try {
    const { accountId, role } = await getCurrentAccount();
    const supabase = await createClient();
    const url = new URL(request.url);
    const type = url.searchParams.get("type") || "leads";
    const range = resolveAnalyticsRange(url.searchParams.get("range"), url.searchParams.get("start"), url.searchParams.get("end"));

    let rows: Record<string, unknown>[] = [];
    let columns: string[] = [];
    let filename = `analytics-${type}.csv`;

    if (type === "properties") {
      const { data, error } = await supabase.from("properties")
        .select("id,title,listing_type,property_type,status,price,currency,area,bedrooms,bathrooms,created_at")
        .eq("account_id", accountId).gte("created_at", range.start).lt("created_at", range.end).order("created_at", { ascending: false }).limit(5000);
      if (error) throw error;
      rows = (data ?? []) as Record<string, unknown>[];
      columns = ["id","title","listing_type","property_type","status","price","currency","area","bedrooms","bathrooms","created_at"];
      filename = "properties-report.csv";
    } else if (type === "leads") {
      const { data, error } = await supabase.from("contacts")
        .select("id,name,phone,email,lead_status,preferred_location,preferred_listing_type,preferred_property_type,budget_min,budget_max,assigned_agent_id,last_interaction_at,next_follow_up_at,created_at")
        .eq("account_id", accountId).gte("created_at", range.start).lt("created_at", range.end).order("created_at", { ascending: false }).limit(5000);
      if (error) throw error;
      rows = (data ?? []) as Record<string, unknown>[];
      columns = ["id","name","phone","email","lead_status","preferred_location","preferred_listing_type","preferred_property_type","budget_min","budget_max","assigned_agent_id","last_interaction_at","next_follow_up_at","created_at"];
      filename = "leads-report.csv";
    } else if (type === "viewings") {
      const { data, error } = await supabase.from("viewings")
        .select("id,property_id,contact_id,assigned_agent_id,status,scheduled_at,duration_minutes,source,created_at,completed_at,cancelled_at")
        .eq("account_id", accountId).gte("created_at", range.start).lt("created_at", range.end).order("created_at", { ascending: false }).limit(5000);
      if (error) throw error;
      rows = (data ?? []) as Record<string, unknown>[];
      columns = ["id","property_id","contact_id","assigned_agent_id","status","scheduled_at","duration_minutes","source","created_at","completed_at","cancelled_at"];
      filename = "viewings-report.csv";
    } else if (type === "agent-performance") {
      if (role !== "owner" && role !== "admin") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const { data, error } = await supabase.rpc("analytics_agent_performance", { p_account_id: accountId, p_start: range.start, p_end: range.end });
      if (error) throw error;
      rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      columns = ["agent_name","agent_user_id","leads_assigned","leads_contacted","qualified_leads","viewings_arranged","viewings_completed","converted_leads","lost_leads","overdue_followups"];
      filename = "agent-performance-report.csv";
    } else if (type === "conversion") {
      const { data, error } = await supabase.rpc("analytics_lead_breakdown", { p_account_id: accountId, p_start: range.start, p_end: range.end, p_tz: range.tz });
      if (error) throw error;
      const funnel = (data as { funnel?: Array<{ stage: string; value: number }> })?.funnel ?? [];
      rows = funnel.map((r, i) => {
        const prev = i > 0 ? funnel[i - 1].value : r.value;
        const rate = prev > 0 ? ((r.value / prev) * 100).toFixed(1) + "%" : "0%";
        return { stage: r.stage, count: r.value, conversion_from_previous: rate };
      });
      columns = ["stage","count","conversion_from_previous"];
      filename = "conversion-report.csv";
    } else {
      return NextResponse.json({ error: "Invalid export type" }, { status: 400 });
    }

    const csv = toCsv(rows, columns);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
