import { fail, json, serverFail } from "@/lib/http";
import { isDemoMode, isR2Configured, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient, getUserFromRequest } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { chartPreviewUrl } from "@/lib/chart-audio";
import { mapChartRow } from "@/lib/mappers";
import { DEMO_CHART } from "@/lib/demo-data";
import { buildChartRankMap } from "@/lib/chart-rank";
import {
  ARTIST_KEY_RE,
  artistKeyForDemo,
  resolveDemoArtistName,
  selectArtistSongIds,
  type SongOwnerInfo,
} from "@/lib/artist-key";
import { summarizeArtistItems } from "@/lib/artist-songs";
import type { ArtistChartResponse, ChartItem } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 1000;
const MAX_ROWS = 10000;

/**
 * 작성자(아티스트) 공개 곡 전부 — 순위표에서 🎤 아이디를 눌렀을 때 부른다.
 * · 대상은 v_chart_public 과 같은 '공개·차트 노출 가능 곡' 조건 뿐이다
 *   (status=completed · published_at 있음 · final_grade SELECTED/PREMIUM/BGM).
 *   비공개·심사 대기·거절·삭제 곡은 뷰에 없으므로 이 응답으로는 절대 내려가지 않는다.
 * · 현재 화면의 장르 필터·TOP 50/300·scope 와 무관하게 그 작성자(계정)의 공개 곡 전부를 돌려준다.
 * · 작성자는 raw user_id·이메일이 아니라 불투명 artistKey(HMAC)로만 구분한다 —
 *   같은 표시명(artist_name)을 쓰는 다른 계정의 곡과 섞이지 않는다.
 * · 바로 듣기 URL 정책은 /api/chart 와 동일: 로그인 회원 → R2 presigned GET(완곡),
 *   비회원 → /api/chart/preview/[songId] (서버가 60초만 잘라 주는 미리듣기).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = (url.searchParams.get("key") ?? "").trim();
  if (!ARTIST_KEY_RE.test(key)) return fail(400, "bad_artist_key", "아티스트 키 형식이 올바르지 않습니다.");

  const updatedAt = new Date().toISOString();

  if (isDemoMode() && !isSupabaseConfigured()) {
    const demo = demoArtist(key, updatedAt);
    if (!demo) return fail(404, "artist_not_found", "이 아티스트의 공개 곡을 찾을 수 없습니다.");
    return json<ArtistChartResponse>(demo);
  }

  try {
    const db = getServiceClient();

    // 공개 차트 뷰 전체를 순위순으로 읽는다(장르 필터 없음). 뷰의 where 조건이 곧 공개 가능 조건이다.
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      const { data, error } = await db
        .from("v_chart_public")
        .select("*")
        .order("rank", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return serverFail("artist_query_failed", error);
      const chunk = (data ?? []) as Record<string, unknown>[];
      rows.push(...chunk);
      if (chunk.length < PAGE) break;
    }

    // 뷰에는 user_id 가 없다 — 곡 ID 로 songs 테이블의 wav_key·user_id·created_at 만 서버에서 조회한다.
    const songIds = rows.map((row) => String(row.song_id ?? row.id ?? "")).filter((id) => id.length > 0);
    const owners = new Map<string, SongOwnerInfo>();
    const idChunks: string[][] = [];
    for (let i = 0; i < songIds.length; i += 100) idChunks.push(songIds.slice(i, i + 100));
    const lookups = await Promise.all(
      idChunks.map((ids) => db.from("songs").select("id,wav_key,user_id,created_at").in("id", ids)),
    );
    for (const lookup of lookups) {
      if (lookup.error) continue; // 일부 조회가 실패해도 나머지 곡으로 계속 진행한다.
      for (const row of lookup.data ?? []) {
        const r = row as { id?: unknown; wav_key?: unknown; user_id?: unknown; created_at?: unknown };
        const id = String(r.id ?? "");
        if (!id) continue;
        owners.set(id, {
          userId: String(r.user_id ?? ""),
          wavKey: r.wav_key ? String(r.wav_key) : null,
          createdAt: r.created_at ? String(r.created_at) : null,
        });
      }
    }

    // 같은 계정(user_id)의 공개 곡만 고른다 — 다른 계정의 동명(同名) 곡은 섞지 않는다.
    const { userId: matchedUserId, songIds: matchedSongIds } = selectArtistSongIds(rows, owners, key);
    if (!matchedUserId) return fail(404, "artist_not_found", "이 아티스트의 공개 곡을 찾을 수 없습니다.");
    const matchedSet = new Set(matchedSongIds);

    const rankMap = buildChartRankMap(
      rows.map((row) => ({ song_id: row.song_id ?? row.id, rank: row.rank, genre: row.genre })),
    );
    const artistRows = rows.filter((row) => matchedSet.has(String(row.song_id ?? row.id ?? "")));

    const authed = await getUserFromRequest(req).catch(() => null);
    const isMine = Boolean(authed && authed.id === matchedUserId);

    const audioUrls = new Map<string, string | null>();
    await Promise.all(
      artistRows.map(async (row) => {
        const songId = String(row.song_id ?? row.id ?? "");
        const wavKey = owners.get(songId)?.wavKey ?? "";
        if (!wavKey || !isR2Configured()) {
          audioUrls.set(songId, null);
          return;
        }
        if (authed) {
          audioUrls.set(songId, await presignGet(wavKey, 3600).catch(() => null));
        } else {
          audioUrls.set(songId, chartPreviewUrl(songId));
        }
      }),
    );

    const items: ChartItem[] = artistRows.map((row) => {
      const item = mapChartRow(row);
      const info = rankMap.get(item.songId);
      const owner = owners.get(item.songId);
      return {
        ...item,
        artistKey: key,
        createdAt: owner?.createdAt ?? null,
        audioUrl: audioUrls.get(item.songId) ?? null,
        genreRank: info?.genreRank ?? null,
        genreTotal: info?.genreTotal ?? null,
        overallRank: info?.overallRank ?? item.rank,
        overallTotal: info?.overallTotal ?? rows.length,
        isMine,
      };
    });

    // 대표 표시명 — 곡 수가 가장 많은 artist_name (동률이면 상위 순위 곡의 이름; artistRows 는 순위순)
    const nameCounts = new Map<string, number>();
    for (const item of items) nameCounts.set(item.artist, (nameCounts.get(item.artist) ?? 0) + 1);
    let artist = items[0]?.artist ?? "";
    let bestCount = 0;
    for (const [name, count] of nameCounts) {
      if (count > bestCount) {
        bestCount = count;
        artist = name;
      }
    }

    return json<ArtistChartResponse>({
      artist,
      artistKey: key,
      total: items.length,
      updatedAt,
      items,
      summary: summarizeArtistItems(items),
      demo: false,
    });
  } catch (err) {
    if (isDemoMode()) {
      const demo = demoArtist(key, updatedAt);
      if (demo) return json<ArtistChartResponse>(demo);
      return fail(404, "artist_not_found", "이 아티스트의 공개 곡을 찾을 수 없습니다.");
    }
    return serverFail("artist_failed", err as Error);
  }
}

/** 체험(데모) 모드 — DEMO_CHART 에서 표시명이 artistKey 와 맞는 아티스트의 곡 전부 */
function demoArtist(key: string, updatedAt: string): ArtistChartResponse | null {
  const name = resolveDemoArtistName(
    DEMO_CHART.map((t) => t.artist),
    key,
  );
  if (!name) return null;
  const items: ChartItem[] = DEMO_CHART.filter((t) => t.artist === name).map((t) => ({
    ...t,
    artistKey: artistKeyForDemo(t.artist),
    createdAt: null,
  }));
  return {
    artist: name,
    artistKey: key,
    total: items.length,
    updatedAt,
    items,
    summary: summarizeArtistItems(items),
    demo: true,
  };
}
