import { fail, json } from "@/lib/http";
import { isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { mapChartRow } from "@/lib/mappers";
import { DEMO_CHART } from "@/lib/demo-data";
import type { ChartItem, ChartResponse } from "@/lib/types";
import { GENRES } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SCOPES = new Set(["public", "expert"]);
const PERIODS = new Set(["daily", "weekly", "monthly"]);

/**
 * 공정차트.
 * - public: 전체 TOP 50 · 장르별 TOP 30 (일반 대중 차트) + 51~300위 확장
 * - expert: 통합 TOP 30 · 장르별 TOP 20 (3차 전문가 심사 통과곡)
 * 랭킹은 DB 뷰(v_chart_public / v_chart_expert)가 chart_score 로 계산한다.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "expert" ? "expert" : "public";
  const periodRaw = url.searchParams.get("period") ?? "weekly";
  const period = (PERIODS.has(periodRaw) ? periodRaw : "weekly") as ChartResponse["period"];
  const genre = url.searchParams.get("genre") ?? "all";
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 300);

  if (!SCOPES.has(scope)) return fail(400, "bad_scope", "scope 는 public 또는 expert 입니다.");

  const updatedAt = new Date().toISOString();

  if (isDemoMode() && !isSupabaseConfigured()) {
    const { items, total } = demoChart(scope, genre, limit);
    return json<ChartResponse>({ scope, period, genre, total, updatedAt, items, demo: true });
  }

  try {
    const db = getServiceClient();
    const view = scope === "expert" ? "v_chart_expert" : "v_chart_public";
    let query = db.from(view).select("*", { count: "exact" }).order("rank", { ascending: true }).limit(limit);
    if (genre !== "all" && (GENRES as readonly string[]).includes(genre)) {
      query = query.eq("genre", genre);
    }
    const { data, error, count } = await query;
    if (error) return fail(500, "chart_query_failed", error.message);
    const items = (data ?? []).map((row) => mapChartRow(row as Record<string, unknown>));
    return json<ChartResponse>({ scope, period, genre, total: count ?? items.length, updatedAt, items, demo: false });
  } catch (err) {
    if (isDemoMode()) {
      const { items, total } = demoChart(scope, genre, limit);
      return json<ChartResponse>({ scope, period, genre, total, updatedAt, items, demo: true });
    }
    return fail(500, "chart_failed", (err as Error).message);
  }
}

function demoChart(scope: "public" | "expert", genre: string, limit: number): { items: ChartItem[]; total: number } {
  let base = DEMO_CHART;
  if (scope === "expert") {
    base = base.filter((t) => t.grade === "PREMIUM" || (t.expertScore ?? 0) > 0);
  }
  if (genre !== "all") base = base.filter((t) => t.genre === genre);
  return { items: base.slice(0, limit).map((item, idx) => ({ ...item, rank: idx + 1 })), total: base.length };
}
