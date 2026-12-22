import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { DEMO_ADMIN_SUMMARY } from "@/lib/demo-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 관리자 일·주·월 결산 요약 (정산·심사 적체·구독 현황) */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.user.role !== "admin") return fail(403, "admin_only", "관리자만 접근할 수 있습니다.");

  if (session.demo || isDemoMode()) {
    return json({ ...DEMO_ADMIN_SUMMARY, generatedAt: new Date().toISOString(), demo: true });
  }

  try {
    const db = getServiceClient();
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const monthStartIso = monthStart.toISOString();

    const { data: settlements } = await db
      .from("settlement_ledger")
      .select("source,gross_amount,withholding_amount,net_amount,status")
      .gte("created_at", monthStartIso);

    const bySource: Record<string, number> = {};
    let pendingGross = 0;
    let withholding = 0;
    let paidNet = 0;
    let carried = 0;

    for (const row of settlements ?? []) {
      const gross = Number(row.gross_amount ?? 0);
      bySource[String(row.source)] = (bySource[String(row.source)] ?? 0) + gross;
      if (row.status === "pending") pendingGross += gross;
      withholding += Number(row.withholding_amount ?? 0);
      if (row.status === "paid") paidNet += Number(row.net_amount ?? 0);
      if (row.status === "carried_over") carried += Number(row.net_amount ?? 0);
    }

    const { count: blindInProgress } = await db.from("songs").select("id", { count: "exact", head: true }).eq("stage", 2);
    const { count: expertQueue } = await db.from("songs").select("id", { count: "exact", head: true }).eq("stage", 4);
    const { count: premium } = await db.from("songs").select("id", { count: "exact", head: true }).eq("final_grade", "PREMIUM").gte("updated_at", monthStartIso);
    const { count: selected } = await db.from("songs").select("id", { count: "exact", head: true }).eq("final_grade", "SELECTED").gte("updated_at", monthStartIso);

    const { data: planRows } = await db.from("users").select("plan");
    const subscriptions: Record<string, number> = {};
    for (const row of planRows ?? []) subscriptions[String(row.plan)] = (subscriptions[String(row.plan)] ?? 0) + 1;

    return json({
      month: monthStartIso.slice(0, 7),
      revenue: { bySource, totalKrw: Object.values(bySource).reduce((a, b) => a + b, 0) },
      settlements: { pendingGrossKrw: pendingGross, withholdingKrw: withholding, paidNetKrw: paidNet, carriedOverKrw: carried },
      review: { blindInProgress: blindInProgress ?? 0, expertQueue: expertQueue ?? 0, premiumThisMonth: premium ?? 0, selectedThisMonth: selected ?? 0 },
      subscriptions,
      alerts: [],
      generatedAt: new Date().toISOString(),
      demo: false,
    });
  } catch (err) {
    return serverFail("admin_summary_failed", (err as Error));
  }
}
