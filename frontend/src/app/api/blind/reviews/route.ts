import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { BLIND_CRITERIA } from "@/lib/types";
import { DEMO_BLIND_TRACK } from "@/lib/demo-data";
import { REWARD_POINTS } from "@/lib/scoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_LISTEN_SEC = 90;

/* ------------------------------------------------------------------ */
/* GET /api/blind/reviews — 배정된 블라인드 곡 1건 + 이번 달 실적        */
/* ------------------------------------------------------------------ */

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const criteria = BLIND_CRITERIA.map((c) => ({ ...c }));

  if (session.demo || isDemoMode()) {
    return json({
      track: DEMO_BLIND_TRACK,
      criteria,
      minListenSec: MIN_LISTEN_SEC,
      rewardPoints: REWARD_POINTS.blindReview,
      stats: DEMO_BLIND_TRACK.monthStats,
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const { count: submittedThisMonth } = await db
      .from("blind_reviews")
      .select("id", { count: "exact", head: true })
      .eq("reviewer_id", session.user.id)
      .eq("status", "submitted")
      .gte("created_at", monthStart.toISOString());

    // 1) 내게 배정된 건
    const { data: assigned } = await db
      .from("blind_reviews")
      .select("id,song_id")
      .eq("reviewer_id", session.user.id)
      .eq("status", "assigned")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    let songId: string | null = assigned?.song_id ? String(assigned.song_id) : null;

    // 2) 없으면 2단계 곡 중 내가 아직 평가하지 않은 곡을 새로 배정
    if (!songId) {
      const { data: candidates } = await db
        .from("songs")
        .select("id,user_id")
        .eq("stage", 2)
        .eq("status", "in_review")
        .neq("user_id", session.user.id)
        .limit(30);

      const { data: mine } = await db
        .from("blind_reviews")
        .select("song_id")
        .eq("reviewer_id", session.user.id)
        .limit(500);
      const reviewed = new Set((mine ?? []).map((r) => String(r.song_id)));
      const pick = (candidates ?? []).find((c) => !reviewed.has(String(c.id)));
      if (pick) {
        await db.from("blind_reviews").insert({
          song_id: pick.id,
          reviewer_id: session.user.id,
          status: "assigned",
        });
        songId = String(pick.id);
      }
    }

    if (!songId) {
      return json({ track: null, criteria, minListenSec: MIN_LISTEN_SEC, rewardPoints: REWARD_POINTS.blindReview, stats: { submitted: submittedThisMonth ?? 0, limit: 30, pointsPending: session.user.pendingPoints }, demo: false });
    }

    const { data: song } = await db
      .from("songs")
      .select("id,title,genre,duration_sec,wav_key")
      .eq("id", songId)
      .single();
    if (!song) return fail(404, "song_not_found", "배정된 곡을 찾을 수 없습니다.");

    const audioUrl = await presignGet(String(song.wav_key), 3600).catch(() => null);

    return json({
      track: {
        songId: String(song.id),
        title: String(song.title),
        genre: String(song.genre),
        durationSec: song.duration_sec === null ? null : Number(song.duration_sec),
        artistHidden: true,
        listenedRequiredSec: MIN_LISTEN_SEC,
        audioUrl,
      },
      criteria,
      minListenSec: MIN_LISTEN_SEC,
      rewardPoints: REWARD_POINTS.blindReview,
      stats: { submitted: submittedThisMonth ?? 0, limit: 30, pointsPending: session.user.pendingPoints },
      demo: false,
    });
  } catch (err) {
    return fail(500, "blind_queue_failed", (err as Error).message);
  }
}

/* ------------------------------------------------------------------ */
/* POST /api/blind/reviews — 90초 청취 + 4항목 채점 제출                  */
/* ------------------------------------------------------------------ */

const submitSchema = z
  .object({
    songId: z.string().uuid(),
    skipped: z.boolean().default(false),
    listenedSeconds: z.number().min(0).max(3600).default(0),
    scores: z
      .object({
        impression: z.number().int().min(1).max(10),
        melody: z.number().int().min(1).max(10),
        replay: z.number().int().min(1).max(10),
        storeFit: z.number().int().min(1).max(10),
      })
      .optional(),
    goodNote: z.string().trim().max(500).optional(),
    fixNote: z.string().trim().max(500).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.skipped) return;
    if (val.listenedSeconds < MIN_LISTEN_SEC) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["listenedSeconds"], message: "최소 90초 청취 후 평가할 수 있습니다." });
    }
    if (!val.scores) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["scores"], message: "4항목 점수를 모두 입력해 주세요." });
    }
  });

export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, submitSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (session.demo || isDemoMode()) {
    return json({
      ok: true,
      status: body.skipped ? "skipped" : "submitted",
      awardedPoints: body.skipped ? 0 : REWARD_POINTS.blindReview,
      maturesAt: new Date(Date.now() + 7 * 864e5).toISOString(),
      message: body.skipped ? "건너뛰었습니다. 감점은 없습니다." : `평가 완료! +${REWARD_POINTS.blindReview}P 가 7일 검증 후 확정됩니다.`,
      demo: true,
    });
  }

  try {
    const db = getServiceClient();

    const { data: song } = await db.from("songs").select("id,user_id").eq("id", body.songId).maybeSingle();
    if (!song) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (String(song.user_id) === session.user.id) {
      return fail(403, "own_song", "본인 곡은 블라인드 평가할 수 없습니다.");
    }

    const patch = body.skipped
      ? { status: "skipped" as const, listened_seconds: body.listenedSeconds }
      : {
          status: "submitted" as const,
          listened_seconds: body.listenedSeconds,
          impression: body.scores!.impression,
          melody: body.scores!.melody,
          replay: body.scores!.replay,
          store_fit: body.scores!.storeFit,
          good_note: body.goodNote ?? null,
          fix_note: body.fixNote ?? null,
          submitted_at: new Date().toISOString(),
        };

    const { error: upsertError } = await db.from("blind_reviews").upsert(
      {
        song_id: body.songId,
        reviewer_id: session.user.id,
        ...patch,
      },
      { onConflict: "song_id,reviewer_id" },
    );
    if (upsertError) return fail(500, "review_save_failed", upsertError.message);

    let awarded = 0;
    if (!body.skipped) {
      const maturesAt = new Date(Date.now() + 7 * 864e5).toISOString();
      const { error: ledgerError } = await db.from("point_ledger").insert({
        user_id: session.user.id,
        delta: REWARD_POINTS.blindReview,
        reason: "blind_review",
        status: "pending",
        matures_at: maturesAt,
        ref_type: "song",
        ref_id: body.songId,
        note: "블라인드 평가 참여 (7일 검증 후 확정)",
      });
      if (!ledgerError) awarded = REWARD_POINTS.blindReview;

      // 곡의 블라인드 집계 갱신 (DB 함수: 5인 평균 → blind_score)
      await db.rpc("recompute_song_scores", { p_song_id: body.songId });
    }

    return json({
      ok: true,
      status: body.skipped ? "skipped" : "submitted",
      awardedPoints: awarded,
      maturesAt: awarded ? new Date(Date.now() + 7 * 864e5).toISOString() : null,
      message: body.skipped ? "건너뛰었습니다. 감점은 없습니다." : `평가 완료! +${awarded}P 가 7일 검증 후 확정됩니다.`,
      demo: false,
    });
  } catch (err) {
    return fail(500, "blind_submit_failed", (err as Error).message);
  }
}
