import { fail, json, serverFail } from "@/lib/http";
import { isDemoMode, isR2Configured, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient, getUserFromRequest } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { chartPreviewUrl } from "@/lib/chart-audio";
import { mapChartRow } from "@/lib/mappers";
import { DEMO_CHART } from "@/lib/demo-data";
import { buildChartRankMap } from "@/lib/chart-rank";
import { artistKeyForDemo, artistKeyForUser } from "@/lib/artist-key";
import type { ChartItem, ChartResponse } from "@/lib/types";
import { GENRES } from "@/lib/types";
import { isMembershipHold } from "@/lib/rights-confirm";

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
 * 작성자 계정은 raw user_id 대신 서버 HMAC 불투명 키(artistKey)로만 가리킨다 —
 * 🎤 아이디를 누르면 /api/chart/artist?key=artistKey 로 그 계정의 공개 곡 전부를 불러온다.
 *
 * 바로 듣기(audioUrl): 공개 차트에 노출된 곡만 대상으로
 *  · 로그인 회원 → R2 presigned GET URL(완곡, Range 탐색 가능)
 *  · 비회원 → /api/chart/preview/[songId] (서버가 60초 분량만 잘라 주는 미리듣기 스트림)
 * wav_key 는 차트 뷰에 없으므로 응답 곡 ID 로 songs 테이블만 따로 조회한다.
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
    if (error) return serverFail("chart_query_failed", error);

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

    // 바로 듣기 URL — 차트에 보이는 곡만 wav_key·작성자(user_id)를 조회해 발급한다(비공개 곡 키는 절대 내보내지 않는다).
    // user_id 는 응답에 원문으로 넣지 않고 artistKey(HMAC 불투명 토큰)로만 변환해 내려준다.
    const audioUrls = new Map<string, string | null>();
    const visibleIds = visible
      .map((row) => String(row.song_id ?? row.id ?? ""))
      .filter((id) => id.length > 0);
    const ownerMap = new Map<string, { wavKey: string; ownerId: string }>();
    /* 2027-01-02 공개 보류 — 회원·가입 예정·모름으로 답해 확인 전인 곡은 차트에 내보내지 않는다(이중 차단). */
    const heldIds = new Set<string>();
    if (visibleIds.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < visibleIds.length; i += 100) chunks.push(visibleIds.slice(i, i + 100));
      const lookups = await Promise.all(chunks.map((ids) => db.from("songs").select("id,wav_key,user_id,contrib_detail").in("id", ids)));
      for (let ci = 0; ci < lookups.length; ci += 1) {
        const lookup = lookups[ci];
        if (lookup.error) {
          /* 보류 여부를 확인하지 못한 묶음은 숨긴다 — 확인 못 한 곡을 차트에 내보내지 않는다(안전한 쪽). */
          for (const id of chunks[ci]) heldIds.add(id);
          continue;
        }
        for (const row of lookup.data ?? []) {
          const r = row as { id?: unknown; wav_key?: unknown; user_id?: unknown; contrib_detail?: unknown };
          const id = String(r.id ?? "");
          if (!id) continue;
          if (isMembershipHold(r.contrib_detail)) heldIds.add(id);
          ownerMap.set(id, { wavKey: String(r.wav_key ?? ""), ownerId: String(r.user_id ?? "") });
        }
      }
    }
    const shownVisible = visible.filter((row) => !heldIds.has(String(row.song_id ?? row.id ?? "")));
    const shownIds = shownVisible.map((row) => String(row.song_id ?? row.id ?? "")).filter((id) => id.length > 0);
    if (shownIds.length > 0) {
      await Promise.all(
        shownIds.map(async (songId) => {
          const key = ownerMap.get(songId)?.wavKey ?? "";
          if (!key || !isR2Configured()) {
            audioUrls.set(songId, null);
            return;
          }
          if (authed) {
            // 로그인 회원 — 완곡 감상(1시간 유효 presigned URL).
            audioUrls.set(songId, await presignGet(key, 3600).catch(() => null));
          } else {
            // 비회원 — 서버가 60초에서 끊어 주는 미리듣기 스트림.
            audioUrls.set(songId, chartPreviewUrl(songId));
          }
        }),
      );
    }

    const artistKeyCache = new Map<string, string>();
    const artistKeyOf = (ownerId: string): string => {
      if (!ownerId) return "";
      const cached = artistKeyCache.get(ownerId);
      if (cached) return cached;
      const computed = artistKeyForUser(ownerId);
      artistKeyCache.set(ownerId, computed);
      return computed;
    };

    const items: ChartItem[] = shownVisible.map((row) => {
      const item = mapChartRow(row);
      const info = rankMap.get(item.songId);
      return {
        ...item,
        artistKey: artistKeyOf(ownerMap.get(item.songId)?.ownerId ?? ""),
        audioUrl: audioUrls.get(item.songId) ?? null,
        genreRank: info?.genreRank ?? null,
        genreTotal: info?.genreTotal ?? null,
        overallRank: info?.overallRank ?? item.rank,
        overallTotal: info?.overallTotal ?? rows.length,
        isMine: ownIds.has(item.songId),
      };
    });

    return json<ChartResponse>({ scope, period, genre, total: Math.max(0, filtered.length - (visible.length - shownVisible.length)), updatedAt, items, demo: false });
  } catch (err) {
    if (isDemoMode()) {
      const { items, total } = demoChart(scope, genre, limit);
      return json<ChartResponse>({ scope, period, genre, total, updatedAt, items, demo: true });
    }
    return serverFail("chart_failed", (err as Error));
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
      artistKey: artistKeyForDemo(item.artist),
      createdAt: null,
      audioUrl: null,
      genreRank: info?.genreRank ?? null,
      genreTotal: info?.genreTotal ?? null,
      overallRank: info?.overallRank ?? item.rank,
      overallTotal: ranked.length,
    };
  });
  return { items, total: filtered.length };
}
