import { json, serverFail } from "@/lib/http";
import { isDemoMode, isR2Configured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { resolveSession } from "@/lib/auth";
import { chartPreviewUrl } from "@/lib/chart-audio";
import { DEMO_BGM_TRACKS } from "@/lib/demo-data";
import { PLANS } from "@/lib/plans";
import { BGM_LEGAL } from "@/lib/bgm-legal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 매장 BGM 플레이리스트.
 *
 * 2027-01-02 법무 차단선:
 *   · 2027-01-04(월)부터 음저협(KOMCA)이 '사람 창작 기여 인정 AI 활용곡' 신탁 등록을 시작 →
 *     '공연권료 0원'·'공연권료 면제' 보장성 문구를 내리고 안전 문구(BGM_LEGAL)로 교체.
 *   · 외부 창작자 곡의 매장 BGM 신규 공개·송출은 법무 검토 완료까지 중단 —
 *     관리자·운영자(직접 재생·점검)에게만 플레이리스트를 내려준다. 그 밖에는 legalHold=true + 빈 목록.
 * 편성 기준(운영자용): 3단계 심사 통과(SELECTED·PREMIUM) + Store-Safe + -14 LUFS 평준화.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const industry = url.searchParams.get("industry") ?? "cafe";
  const timeSlot = url.searchParams.get("timeSlot") ?? "peak";
  const genre = url.searchParams.get("genre") ?? "all";

  const plans = [PLANS.store_basic, PLANS.store_pro].map((p) => ({
    tier: p.tier,
    label: p.label,
    priceKrw: p.priceKrw,
    note: p.note,
  }));
  const filters = { industry, timeSlot, genre };
  const certification = { title: BGM_LEGAL.certificationTitle, note: BGM_LEGAL.certificationNote };
  const demo = isDemoMode();

  // 관리자·운영자만 플레이리스트 열람·재생(직접 곡 재생 체험은 깨지지 않게 유지)
  const session = await resolveSession(req).catch(() => null);
  const operator = Boolean(session && (session.user.admin || session.user.role === "admin"));

  if (demo) {
    const tracks = operator
      ? genre !== "all"
        ? DEMO_BGM_TRACKS.filter((t) => t.genre === genre)
        : DEMO_BGM_TRACKS
      : [];
    return json({
      tracks,
      plans,
      filters,
      certification,
      fullAccess: operator,
      legalHold: !operator,
      legalNotice: operator ? null : BGM_LEGAL.holdNotice,
      demo: true,
    });
  }

  // 일반 방문자·회원(비운영자) — 법무 검토 완료까지 매장 BGM 공개·송출 중단
  if (!operator) {
    return json({
      tracks: [],
      plans,
      filters,
      certification,
      fullAccess: false,
      legalHold: true,
      legalNotice: BGM_LEGAL.holdNotice,
      demo: false,
    });
  }

  try {
    const db = getServiceClient();

    let query = db
      .from("songs")
      .select("id,title,artist_name,genre,wav_key,duration_sec,final_grade")
      .eq("status", "completed")
      .not("published_at", "is", null)
      .in("final_grade", ["SELECTED", "PREMIUM"])
      .eq("store_eligible", true)
      .order("chart_score", { ascending: false })
      .limit(60);
    if (genre !== "all") query = query.eq("genre", genre);
    const { data, error } = await query;
    if (error) return serverFail("bgm_query_failed", error);

    const tracks = [];
    for (const row of data ?? []) {
      const songId = String(row.id);
      const audioUrl = isR2Configured()
        ? await presignGet(String(row.wav_key), 3600).catch(() => null)
        : chartPreviewUrl(songId);
      tracks.push({
        songId,
        title: String(row.title),
        artist: String(row.artist_name ?? ""),
        genre: String(row.genre),
        bpm: null,
        instrumental: String(row.genre).includes("연주"),
        minutes: row.duration_sec ? Math.round(Number(row.duration_sec) / 60) : null,
        audioUrl,
        previewOnly: false,
      });
    }
    return json({
      tracks,
      plans,
      filters,
      fullAccess: true,
      legalHold: false,
      legalNotice: null,
      certification,
      demo: false,
    });
  } catch (err) {
    return serverFail("bgm_failed", (err as Error));
  }
}
