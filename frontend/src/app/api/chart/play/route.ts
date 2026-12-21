import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { MEMBER_MIN_COUNTED_LISTEN_SECONDS } from "@/lib/chart-audio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BodySchema = z.object({
  songId: z.string().uuid(),
  listenedSeconds: z.number().min(0).max(3600).default(0),
});

export interface ChartPlayResponse {
  ok: true;
  /** true 일 때만 차트 순위(play_count / chart_score)에 반영됐다. */
  counted: boolean;
  /** guest | demo | too_short | counted | already_counted_today | not_chart_song | no_member */
  reason: string | null;
  playCount: number | null;
}

/**
 * 공정차트 바로 듣기 — 유효 재생 기록.
 * 순위 어뷰징 방지를 위해 비회원 재생은 절대 집계하지 않는다.
 *  · 비로그인 요청            → { counted: false, reason: "guest" } (DB 쓰기 없음)
 *  · 로그인 회원이라도 30초 미만 청취 → counted: false, reason: "too_short"
 *  · 로그인 회원이 공개 차트 곡을 30초 이상 실제 청취 → 1일 1회만 play_count +1 및 chart_score 재계산
 *    (DB 함수 record_chart_play 가 원자적으로 처리한다)
 */
export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid_json", "요청 본문이 올바른 JSON 이 아닙니다.");
  }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return fail(422, "validation_error", "songId 와 listenedSeconds 를 확인해 주세요.", parsed.error.flatten());
  }
  const { songId, listenedSeconds } = parsed.data;

  const session = await resolveSession(req).catch(() => null);
  if (!session) {
    // 비회원 — 로그인 없이 차트 전곡을 들을 수는 있지만, 유효 재생에는 전혀 반영하지 않는다.
    return json<ChartPlayResponse>({ ok: true, counted: false, reason: "guest", playCount: null });
  }
  if (session.demo || isDemoMode() || !isSupabaseConfigured()) {
    return json<ChartPlayResponse>({ ok: true, counted: false, reason: "demo", playCount: null });
  }

  const listened = Math.round(listenedSeconds);
  if (listened < MEMBER_MIN_COUNTED_LISTEN_SECONDS) {
    return json<ChartPlayResponse>({ ok: true, counted: false, reason: "too_short", playCount: null });
  }

  try {
    const db = getServiceClient();
    const { data, error } = await db.rpc("record_chart_play", {
      p_song_id: songId,
      p_user_id: session.user.id,
      p_listened_seconds: listened,
    });
    if (error) {
      console.error("[api/chart/play] record_chart_play failed:", error.message);
      return fail(500, "play_record_failed", "재생 기록을 저장하지 못했습니다.");
    }
    const result = (data ?? {}) as { counted?: unknown; reason?: unknown; play_count?: unknown };
    return json<ChartPlayResponse>({
      ok: true,
      counted: Boolean(result.counted),
      reason: result.reason === undefined || result.reason === null ? null : String(result.reason),
      playCount: result.play_count === undefined || result.play_count === null ? null : Number(result.play_count),
    });
  } catch (err) {
    console.error("[api/chart/play] failed:", (err as Error).message);
    return fail(500, "play_record_failed", "재생 기록을 저장하지 못했습니다.");
  }
}
