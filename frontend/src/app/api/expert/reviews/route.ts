import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { DEMO_EXPERT_QUEUE } from "@/lib/demo-data";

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
      .select("id,title,genre,blind_score,top_pct,ai_score,wav_key,artist_name")
      .eq("stage", 4)
      .order("top_pct", { ascending: true })
      .limit(40);
    if (error) return fail(500, "expert_queue_failed", error.message);

    const queue = [];
    for (const row of rows ?? []) {
      if (reviewed.has(String(row.id))) continue;
      const audioUrl = await presignGet(String(row.wav_key), 3600).catch(() => null);
      queue.push({
        songId: String(row.id),
        title: String(row.title),
        artist: String(row.artist_name ?? ""),
        genre: String(row.genre),
        blindScore: row.blind_score === null ? null : Number(row.blind_score),
        topPct: row.top_pct === null ? null : Number(row.top_pct),
        aiScore: row.ai_score === null ? null : Number(row.ai_score),
        audioUrl,
        dueAt: null,
      });
      if (queue.length >= 10) break;
    }

    return json({ queue, role: session.user.role, monthlyCap: 300, demo: false });
  } catch (err) {
    return fail(500, "expert_queue_failed", (err as Error).message);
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
});

/** 3차 전문가 심사 제출 → 곡 집계 갱신 */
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
    const weighted =
      body.scores.mix * 0.3 + body.scores.musicality * 0.3 + body.scores.originality * 0.2 + body.scores.market * 0.2;
    return json({ ok: true, expertScore: Math.round(weighted * 100) / 10, recommendation: body.recommendation, demo: true });
  }

  try {
    const db = getServiceClient();
    const { data: song } = await db.from("songs").select("id,user_id,stage").eq("id", body.songId).maybeSingle();
    if (!song) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (song.stage !== 4) return fail(409, "not_in_expert_stage", "3차 전문가 심사 단계의 곡이 아닙니다.");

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
        submitted_at: new Date().toISOString(),
      },
      { onConflict: "song_id,expert_id" },
    );
    if (error) return fail(500, "expert_review_failed", error.message);

    await db.rpc("recompute_song_scores", { p_song_id: body.songId });
    return json({ ok: true, demo: false });
  } catch (err) {
    return fail(500, "expert_review_failed", (err as Error).message);
  }
}
