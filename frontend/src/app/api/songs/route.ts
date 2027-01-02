import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { mapSongRow } from "@/lib/mappers";
import { stageStatuses } from "@/lib/review-pipeline";
import { DEMO_CHART, DEMO_MY_SONGS } from "@/lib/demo-data";
import { demoUploadToSong, demoSongsWithStage, readDemoStages, readDemoUploads } from "@/lib/demo-state";
import { buildChartRankMap, fetchChartRankMap, type ChartRankInfo } from "@/lib/chart-rank";
import { readRightsReceipt, verifyRightsReceipt } from "@/lib/rights-receipt";
import type { Song } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 차트 순위 정보를 곡에 붙인다. 차트 미등록/심사 중 곡은 null. */
function applyChartRank(song: Song, info: ChartRankInfo | null | undefined): Song {
  return {
    ...song,
    genreRank: info?.genreRank ?? null,
    genreTotal: info?.genreTotal ?? null,
    overallRank: info?.overallRank ?? null,
    overallTotal: info?.overallTotal ?? null,
  };
}

/** 체험 모드: 샘플 차트에서 id 또는 제목·장르로 같은 곡의 순위를 찾는다. */
function demoRankResolver(): (song: Song) => ChartRankInfo | null {
  const map = buildChartRankMap(DEMO_CHART.map((c) => ({ song_id: c.songId, rank: c.rank, genre: c.genre })));
  return (song) => {
    const direct = map.get(song.id);
    if (direct) return direct;
    const same = DEMO_CHART.find((c) => c.title === song.title && c.genre === song.genre);
    return same ? map.get(same.songId) ?? null : null;
  };
}

/** GET /api/songs — 내 방 목록 (5단계 진행 상태 + 장르별 차트 순위 포함) */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  if (session.demo || isDemoMode()) {
    const stages = readDemoStages(req);
    const uploaded = readDemoUploads(req).map((u) => demoUploadToSong(u, stages[u.id] ?? 2));
    const songs = [...uploaded, ...demoSongsWithStage(stages, DEMO_MY_SONGS)];
    const rankOf = demoRankResolver();
    return json({
      songs: songs.map((song) => {
        const ranked = applyChartRank(song, rankOf(song));
        return { song: ranked, stages: stageStatuses(ranked) };
      }),
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const { data, error } = await db
      .from("songs")
      .select("*")
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) return serverFail("song_list_failed", error);

    // 일반 공정차트(v_chart_public) 기준 장르별 순위 — 실패해도 내 방 목록은 그대로 내려준다.
    let rankMap = new Map<string, ChartRankInfo>();
    try {
      rankMap = await fetchChartRankMap(db, "public");
    } catch (err) {
      console.warn("[api/songs] chart rank lookup failed:", (err as Error).message);
    }

    const songs = (data ?? []).map((row) => {
      const song = mapSongRow(row as Record<string, unknown>);
      /* 🧾 동의 영수증 — 내 방(본인 곡 목록)에만 내려준다. 과거 곡은 receipt 가 없어 그대로 null 이다(지어내지 않음). */
      const contrib = (row as { contrib_detail?: unknown }).contrib_detail;
      const receipt = readRightsReceipt(contrib);
      /* 저장된 영수증을 서버가 다시 계산해 확인한다(정규화 JSON + receipt_hash) — 내용이 바뀌었으면 false. */
      const receiptVerified = receipt ? verifyRightsReceipt(receipt) : null;
      /* receipt 칸에 값은 있는데 형식이 맞지 않으면 '없음'이 아니라 '손상'으로 표시한다 — 지어내거나 숨기지 않는다. */
      const rawReceipt = contrib && typeof contrib === "object" ? (contrib as { receipt?: unknown }).receipt : undefined;
      const receiptDamaged = rawReceipt !== undefined && rawReceipt !== null && receipt === null;
      const declared = Boolean(
        contrib && typeof contrib === "object" && (contrib as { rightsDeclaration?: unknown }).rightsDeclaration,
      );
      return {
        ...applyChartRank(song, rankMap.get(song.id)),
        rightsReceipt: receipt,
        rightsReceiptVerified: receiptVerified,
        rightsReceiptDamaged: receiptDamaged,
        rightsDeclared: declared,
      };
    });
    return json({ songs: songs.map((song: Song) => ({ song, stages: stageStatuses(song) })), demo: false });
  } catch (err) {
    return serverFail("song_list_failed", (err as Error));
  }
}
