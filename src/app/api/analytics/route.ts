import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { createClient } from "@/lib/supabase/server";
import { resolveAnalyticsRange } from "@/lib/analytics/range";

export async function GET(request: Request) {
  try {
    const { accountId, role } = await getCurrentAccount();
    const supabase = await createClient();
    const url = new URL(request.url);
    const range = resolveAnalyticsRange(
      url.searchParams.get("range"),
      url.searchParams.get("start"),
      url.searchParams.get("end"),
    );

    const [overviewRes, propertiesRes, leadsRes, viewingsRes, commsRes] = await Promise.all([
      supabase.rpc("analytics_overview", { p_account_id: accountId, p_start: range.start, p_end: range.end, p_tz: range.tz }),
      supabase.rpc("analytics_property_breakdown", { p_account_id: accountId, p_start: range.start, p_end: range.end }),
      supabase.rpc("analytics_lead_breakdown", { p_account_id: accountId, p_start: range.start, p_end: range.end, p_tz: range.tz }),
      supabase.rpc("analytics_viewing_breakdown", { p_account_id: accountId, p_start: range.start, p_end: range.end }),
      supabase.rpc("analytics_comms_breakdown", { p_account_id: accountId, p_start: range.start, p_end: range.end }),
    ]);

    const errors = [overviewRes.error, propertiesRes.error, leadsRes.error, viewingsRes.error, commsRes.error].filter(Boolean);
    if (errors.length) {
      console.error("[analytics] rpc error", errors[0]);
      return NextResponse.json({ error: errors[0]!.message }, { status: 500 });
    }

    let agentPerformance: unknown = null;
    if (role === "owner" || role === "admin") {
      const agentRes = await supabase.rpc("analytics_agent_performance", { p_account_id: accountId, p_start: range.start, p_end: range.end });
      if (agentRes.error) {
        console.error("[analytics] agent rpc error", agentRes.error);
      } else {
        agentPerformance = agentRes.data;
      }
    }

    return NextResponse.json({
      range,
      role,
      overview: overviewRes.data,
      properties: propertiesRes.data,
      leads: leadsRes.data,
      viewings: viewingsRes.data,
      comms: commsRes.data,
      agentPerformance,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
