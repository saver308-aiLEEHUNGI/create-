import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 공정차트 장르별 순위 계산.
 * 차트 뷰(v_chart_public / v_chart_expert)는 전체 순위(rank) 순으로 정렬돼 있으므로
 * 같은 순서 안에서 장르별 순위(genreRank)를 매기고, 장르별 전체 곡 수(genreTotal)를 센다.
 */
export interface ChartRankInfo {
  genreRank: number;
  genreTotal: number;
  overallRank: number;
  overallTotal: number;
}

export interface ChartRankRow {
  song_id?: unknown;
  id?: unknown;
  rank?: unknown;
  genre?: unknown;
}

export function buildChartRankMap(rows: ChartRankRow[]): Map<string, ChartRankInfo> {
  const ordered = rows
    .map((row) => ({
      songId: String(row.song_id ?? row.id ?? ""),
      rank: Number(row.rank ?? 0),
      genre: String(row.genre ?? "그 외"),
    }))
    .filter((row) => row.songId)
    .sort((a, b) => a.rank - b.rank);

  const totals = new Map<string, number>();
  for (const row of ordered) totals.set(row.genre, (totals.get(row.genre) ?? 0) + 1);

  const seen = new Map<string, number>();
  const map = new Map<string, ChartRankInfo>();
  for (const row of ordered) {
    const genreRank = (seen.get(row.genre) ?? 0) + 1;
    seen.set(row.genre, genreRank);
    map.set(row.songId, {
      genreRank,
      genreTotal: totals.get(row.genre) ?? 0,
      overallRank: row.rank,
      overallTotal: ordered.length,
    });
  }
  return map;
}

/** 차트 뷰 전체(최대 1000곡)를 읽어 장르별 순위표를 만든다. */
export async function fetchChartRankMap(
  db: SupabaseClient,
  scope: "public" | "expert" = "public",
): Promise<Map<string, ChartRankInfo>> {
  const view = scope === "expert" ? "v_chart_expert" : "v_chart_public";
  const { data, error } = await db.from(view).select("song_id, rank, genre").order("rank", { ascending: true }).limit(1000);
  if (error) throw new Error(error.message);
  return buildChartRankMap((data ?? []) as ChartRankRow[]);
}
