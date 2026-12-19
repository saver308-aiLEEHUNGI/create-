import { fail, json } from "@/lib/http";
import { isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient, getUserFromRequest } from "@/lib/supabase";
import { mapChartRow } from "@/lib/mappers";
import { DEMO_CHART } from "@/lib/demo-data";
import { buildChartRankMap } from "@/lib/chart-rank";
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
 * 응답의 각 곡에는 장르별 순위(genreRank)·장르 전체 곡 수(genreTotal)와
 * 로그인한 본인 곡 여부(isMine)가 함께 들어간다. (사용자 ID 등 식별값은 내려주지 않는다)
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
    const { data, error } = await db.from(view).select("*").order("rank", { ascending: true }).limit(1000);
    if (error) return fail(500, "chart_query_failed", error.message);

    const rows = (data ?? []) as Record<string, unknown>[];
    const rankMap = buildChartRankMap(
      rows.map((row) => ({
        song_id: row.song_id ?? row.id,
        rank: row.rank,
        genre: row.genre,
      })),
    );

    let filtered = rows;
    if (genre !== "all" && (GENRES as readonly string[]).includes(genre)) {
      filtered = rows.filter((row) => String(row.genre ?? "그 외") === genre);
    }
    const visible = filtered.slice(0, limit);

    // 로그인한 본인 곡만 isMine=true — 곡 ID 집합만 대조하고 사용자 정보는 노출하지 않는다.
    const ownIds = new Set<string>();
    const authed = await getUserFromRequest(req).catch(() => null);
    if (authed) {
      const { data: mine } = await db.from("songs").select("id").eq("user_id", authed.id);
      for (const row of mine ?? []) {
        const id = String((row as { id?: unknown }).id ?? "");
        if (id) ownIds.add(id);
      }
    }

    const items: ChartItem[] = visible.map((row) => {
      const item = mapChartRow(row);
      const info = rankMap.get(item.songId);
      return {
        ...item,
        genreRank: info?.genreRank ?? null,
        genreTotal: info?.genreTotal ?? null,
        overallRank: info?.overallRank ?? item.rank,
        overallTotal: info?.overallTotal ?? rows.length,
        isMine: ownIds.has(item.songId),
      };
    });

    return json<ChartResponse>({ scope, period, genre, total: filtered.length, updatedAt, items, demo: false });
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
  const ranked = base.map((item, idx) => ({ ...item, rank: idx + 1 }));
  const rankMap = buildChartRankMap(ranked.map((r) => ({ song_id: r.songId, rank: r.rank, genre: r.genre })));
  const filtered = genre !== "all" ? ranked.filter((r) => r.genre === genre) : ranked;
  const items = filtered.slice(0, limit).map((item) => {
    const info = rankMap.get(item.songId);
    return {
      ...item,
      genreRank: info?.genreRank ?? null,
      genreTotal: info?.genreTotal ?? null,
      overallRank: info?.overallRank ?? item.rank,
      overallTotal: ranked.length,
    };
  });
  return { items, total: filtered.length };
}
