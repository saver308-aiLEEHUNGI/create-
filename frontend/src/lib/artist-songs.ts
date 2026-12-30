import type { ArtistChartSummary, ArtistSortMode, ChartItem } from "./types";

/**
 * 아티스트(작성자) 전체 곡 목록 화면에서 함께 쓰는 순수 함수 모음.
 * 서버(artist 라우트)와 화면(ChartView)·시험(node --test)이 같은 기준을 쓴다.
 * node:crypto 같은 서버 전용 모듈을 가져오지 않는다(클라이언트에서 import 가능).
 */

/** 1줄 요약 — 총 재생수 합계 · 대표 장르(곡 수가 가장 많은 장르, 동률이면 점수 합이 큰 장르) · 장르 수 */
export function summarizeArtistItems(items: ChartItem[]): ArtistChartSummary {
  let playTotal = 0;
  const genres = new Map<string, { count: number; score: number }>();
  for (const item of items) {
    playTotal += Number.isFinite(item.playCount) ? item.playCount : 0;
    const genre = item.genre || "그 외";
    const cur = genres.get(genre) ?? { count: 0, score: 0 };
    cur.count += 1;
    cur.score += Number.isFinite(item.chartScore) ? item.chartScore : 0;
    genres.set(genre, cur);
  }
  let topGenre: string | null = null;
  let best: { count: number; score: number } | null = null;
  for (const [genre, stat] of genres) {
    if (!best || stat.count > best.count || (stat.count === best.count && stat.score > best.score)) {
      best = stat;
      topGenre = genre;
    }
  }
  return { playTotal, topGenre, genreCount: genres.size };
}

/** 정렬 — rank: 공정차트 전체 순위순(차트 밖 곡은 뒤) · recent: 최신 등록순(날짜 없으면 뒤) */
export function sortArtistItems(items: ChartItem[], mode: ArtistSortMode): ChartItem[] {
  const copy = [...items];
  if (mode === "recent") {
    copy.sort((a, b) => {
      const at = a.createdAt ? Date.parse(a.createdAt) : NaN;
      const bt = b.createdAt ? Date.parse(b.createdAt) : NaN;
      const av = Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
      const bv = Number.isNaN(bt) ? Number.NEGATIVE_INFINITY : bt;
      if (av !== bv) return bv - av;
      return (a.rank > 0 ? a.rank : Number.MAX_SAFE_INTEGER) - (b.rank > 0 ? b.rank : Number.MAX_SAFE_INTEGER);
    });
    return copy;
  }
  copy.sort((a, b) => {
    const ar = a.rank > 0 ? a.rank : Number.MAX_SAFE_INTEGER;
    const br = b.rank > 0 ? b.rank : Number.MAX_SAFE_INTEGER;
    return ar - br || b.chartScore - a.chartScore;
  });
  return copy;
}

/** 곡 순위 뱃지 문구 — 공정차트에 오른 곡은 "전체 n위", 아니면 "차트 밖" */
export function artistRankLabel(item: ChartItem): string {
  if (!(item.rank > 0)) return "차트 밖";
  return `전체 ${item.overallRank ?? item.rank}위`;
}

/** 장르별 순위 뱃지 문구 — "발라드 3위" (차트 밖 곡은 null) */
export function artistGenreRankLabel(item: ChartItem): string | null {
  if (!(item.rank > 0) || item.genreRank === null || item.genreRank === undefined) return null;
  return `${item.genre} ${item.genreRank}위`;
}

/** 등록일 표시 — UTC 문자열을 그대로 자르지 않고 한국시간(Asia/Seoul) 기준 YYYY-MM-DD 로 보여 준다 */
export function artistDateLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * 최신순 정렬이 의미 있으려면 등록일이 곡마다 달라야 한다.
 * (2026-12-19 일괄 등록된 운영 23곡처럼 createdAt 이 모두 같으면 최신순 버튼을 숨긴다)
 */
export function canSortArtistByDate(items: ChartItem[]): boolean {
  const times = new Set<number>();
  for (const item of items) {
    if (!item.createdAt) continue;
    const t = Date.parse(item.createdAt);
    if (!Number.isNaN(t)) times.add(t);
  }
  return times.size > 1;
}
