import { fail, json } from "@/lib/http";
import { isDemoMode, isR2Configured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { resolveSession } from "@/lib/auth";
import { chartPreviewUrl } from "@/lib/chart-audio";
import { DEMO_BGM_TRACKS } from "@/lib/demo-data";
import { PLANS } from "@/lib/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 매장 BGM 플레이리스트.
 * 편성 기준: 3단계 심사 통과(SELECTED·PREMIUM) + 협회 미신탁 확인 + Store-Safe + -14 LUFS 평준화.
 * 업종(카페·식당·미용실·헬스·기타) / 시간대(오픈·피크·마감) / 연주·보컬 / 장르로 분류한다.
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

  if (isDemoMode()) {
    let tracks = DEMO_BGM_TRACKS;
    if (genre !== "all") tracks = tracks.filter((t) => t.genre === genre);
    return json({
      tracks,
      plans,
      filters: { industry, timeSlot, genre },
      certification: {
        title: "협회 미신탁(공연권료 0원) 상업 이용 확인서",
        note: "4개 저작권 신탁단체 미신탁 AI 곡만 송출하므로 공연권료가 부과되지 않습니다. (법률 검토 후 최종 문구 확정)",
      },
      demo: true,
    });
  }

  try {
    const db = getServiceClient();

    // 완곡 발급은 매장 BGM 구독자(store_basic·store_pro 또는 활성 store_subscriptions)와 관리자만.
    // 그 밖의 방문자·일반 회원에게는 60초 미리듣기 스트림만 내려준다.
    const session = await resolveSession(req).catch(() => null);
    let fullAccess = false;
    if (session && !session.demo) {
      if (
        session.user.admin ||
        session.user.role === "admin" ||
        session.user.plan === "store_basic" ||
        session.user.plan === "store_pro"
      ) {
        fullAccess = true;
      } else {
        const { data: sub } = await db
          .from("store_subscriptions")
          .select("id")
          .eq("owner_id", session.user.id)
          .eq("status", "active")
          .limit(1)
          .maybeSingle();
        fullAccess = Boolean(sub);
      }
    }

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
    if (error) return fail(500, "bgm_query_failed", error.message);

    const tracks = [];
    for (const row of data ?? []) {
      const songId = String(row.id);
      let audioUrl: string | null = null;
      if (fullAccess && isR2Configured()) {
        audioUrl = await presignGet(String(row.wav_key), 3600).catch(() => null);
      }
      // 비구독자·방문자: 60초 미리듣기(공개 차트 곡만). 그 밖에는 null.
      if (!audioUrl) audioUrl = chartPreviewUrl(songId);
      tracks.push({
        songId,
        title: String(row.title),
        artist: String(row.artist_name ?? ""),
        genre: String(row.genre),
        bpm: null,
        instrumental: String(row.genre).includes("연주"),
        minutes: row.duration_sec ? Math.round(Number(row.duration_sec) / 60) : null,
        audioUrl,
        previewOnly: !fullAccess,
      });
    }
    return json({
      tracks,
      plans,
      filters: { industry, timeSlot, genre },
      fullAccess,
      certification: {
        title: "협회 미신탁(공연권료 0원) 상업 이용 확인서",
        note: "4개 저작권 신탁단체 미신탁 AI 곡만 송출하므로 공연권료가 부과되지 않습니다.",
      },
      demo: false,
    });
  } catch (err) {
    return fail(500, "bgm_failed", (err as Error).message);
  }
}
