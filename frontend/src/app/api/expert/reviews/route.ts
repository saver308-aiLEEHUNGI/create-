import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { DEMO_EXPERT_QUEUE } from "@/lib/demo-data";
import {
  calcExpertMinListenSeconds,
  expertListenRuleLabel,
  formatListenClock,
} from "@/lib/expert-listen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 전문가 콘솔: 3차 심사 배정 목록 (role=expert 또는 admin) */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.user.role !== "expert" && session.user.role !== "admin") {
    return fail(403, "expert_only", "전문가 심사위원 계정만 접근할 수 있습니다.");
  }

  if (session.demo || isDemoMode()) {
    return json({ queue: DEMO_EXPERT_QUEUE, role: session.user.role, demo: true, monthlyCap: 300 });
  }

  try {
    const db = getServiceClient();

    const { data: mine } = await db.from("expert_reviews").select("song_id").eq("expert_id", session.user.id).limit(1000);
    const reviewed = new Set((mine ?? []).map((r) => String(r.song_id)));

    const { data: rows, error } = await db
      .from("songs")
      .select("id,title,genre,blind_score,top_pct,ai_score,wav_key,artist_name,duration_sec")
      .eq("stage", 4)
      .order("top_pct", { ascending: true })
      .limit(40);
    if (error) return serverFail("expert_queue_failed", error);

    const queue = [];
    for (const row of rows ?? []) {
      if (reviewed.has(String(row.id))) continue;
      const audioUrl = await presignGet(String(row.wav_key), 3600).catch(() => null);
      const durationSec = row.duration_sec === null ? null : Number(row.duration_sec);
      queue.push({
        songId: String(row.id),
        title: String(row.title),
        artist: String(row.artist_name ?? ""),
        genre: String(row.genre),
        blindScore: row.blind_score === null ? null : Number(row.blind_score),
        topPct: row.top_pct === null ? null : Number(row.top_pct),
        aiScore: row.ai_score === null ? null : Number(row.ai_score),
        durationSec,
        /** 곡 길이 80% 기준 최소 청취 시간(초) — 콘솔 타이머·진행률이 그대로 사용 */
        minListenSeconds: calcExpertMinListenSeconds(durationSec),
        listenRule: expertListenRuleLabel(durationSec),
        audioUrl,
        dueAt: null,
      });
      if (queue.length >= 10) break;
    }

    return json({ queue, role: session.user.role, monthlyCap: 300, demo: false });
  } catch (err) {
    return serverFail("expert_queue_failed", (err as Error));
  }
}

const reviewSchema = z.object({
  songId: z.string().uuid(),
  scores: z.object({
    mix: z.number().int().min(1).max(10),
    musicality: z.number().int().min(1).max(10),
    originality: z.number().int().min(1).max(10),
    market: z.number().int().min(1).max(10),
  }),
  recommendation: z.enum(["PREMIUM", "SELECTED", "REWORK"]),
  comment: z.string().trim().max(2000).optional(),
  /** 콘솔이 실제 재생으로 누적한 청취 시간(초) — 음소거·구간 점프·탭 이탈 제외 */
  listenedSeconds: z.number().min(0).max(3600).optional(),
  /** 콘솔이 읽은 곡 길이(초). DB `songs.duration_sec` 가 없을 때만 보조로 사용 */
  durationSec: z.number().positive().max(900).optional(),
});

/** 3차 전문가 심사 제출 → 최소 청취(곡 길이 80%) 검증 후 곡 집계 갱신 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.user.role !== "expert" && session.user.role !== "admin") {
    return fail(403, "expert_only", "전문가 심사위원 계정만 제출할 수 있습니다.");
  }

  const parsed = await readJson(req, reviewSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (session.demo || isDemoMode()) {
    // 체험 모드에서도 같은 규칙으로 검증한다 (곡 길이는 요청값 사용).
    const demoDuration = body.durationSec ?? null;
    const demoMin = calcExpertMinListenSeconds(demoDuration);
    const demoListened = Math.round(body.listenedSeconds ?? 0);
    if (demoMin !== null && demoListened < demoMin) {
      return fail(
        422,
        "listen_too_short",
        `최소 ${demoMin}초(${formatListenClock(demoMin)}) 이상 실제 청취해야 제출할 수 있습니다. (곡 길이 ${demoDuration}초 · ${expertListenRuleLabel(demoDuration)} · 현재 ${demoListened}초)`,
      );
    }
    const weighted =
      body.scores.mix * 0.3 + body.scores.musicality * 0.3 + body.scores.originality * 0.2 + body.scores.market * 0.2;
    return json({
      ok: true,
      expertScore: Math.round(weighted * 100) / 10,
      recommendation: body.recommendation,
      listenedSeconds: demoListened,
      minListenSeconds: demoMin,
      listenRule: expertListenRuleLabel(demoDuration),
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const { data: song } = await db.from("songs").select("id,user_id,stage,duration_sec").eq("id", body.songId).maybeSingle();
    if (!song) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (String(song.user_id) === session.user.id) return fail(403, "own_song", "본인 곡은 심사할 수 없습니다.");
    if (song.stage !== 4) return fail(409, "not_in_expert_stage", "3차 전문가 심사 단계의 곡이 아닙니다.");

    // 곡 길이: DB 값 우선, 없으면 콘솔이 보낸 값. 둘 다 없으면 검증 불가 → 제출 차단.
    const dbDuration = song.duration_sec === null || song.duration_sec === undefined ? null : Number(song.duration_sec);
    const durationSec = dbDuration ?? body.durationSec ?? null;
    const minListenSeconds = calcExpertMinListenSeconds(durationSec);
    if (minListenSeconds === null) {
      return fail(
        422,
        "duration_unknown",
        "곡 길이 정보가 없어 최소 청취 시간을 확인할 수 없습니다. 콘솔에서 곡을 재생한 뒤 다시 제출해 주세요.",
      );
    }
    const listenedSeconds = Math.round(body.listenedSeconds ?? 0);
    if (listenedSeconds < minListenSeconds) {
      return fail(
        422,
        "listen_too_short",
        `최소 ${minListenSeconds}초(${formatListenClock(minListenSeconds)}) 이상 실제 청취해야 제출할 수 있습니다. (곡 길이 ${Math.round(Number(durationSec ?? 0))}초 · ${expertListenRuleLabel(durationSec)} · 기록된 청취 ${listenedSeconds}초)`,
      );
    }

    const { error } = await db.from("expert_reviews").upsert(
      {
        song_id: body.songId,
        expert_id: session.user.id,
        mix_score: body.scores.mix,
        musicality_score: body.scores.musicality,
        originality_score: body.scores.originality,
        market_score: body.scores.market,
        recommendation: body.recommendation,
        comment: body.comment ?? null,
        status: "submitted",
        listened_seconds: listenedSeconds,
        duration_seconds: durationSec,
        min_listen_seconds: minListenSeconds,
        listen_completed_at: new Date().toISOString(),
        submitted_at: new Date().toISOString(),
      },
      { onConflict: "song_id,expert_id" },
    );
    if (error) return serverFail("expert_review_failed", error);

    const { error: recomputeError } = await db.rpc("recompute_song_scores", { p_song_id: body.songId });
    if (recomputeError) console.error("[expert] recompute_song_scores failed:", recomputeError.message);
    return json({
      ok: true,
      listenedSeconds,
      minListenSeconds,
      listenRule: expertListenRuleLabel(durationSec),
      ...(recomputeError ? { warning: "score_recompute_failed" } : {}),
      demo: false,
    });
  } catch (err) {
    return serverFail("expert_review_failed", (err as Error));
  }
}
