import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { BLIND_CRITERIA } from "@/lib/types";
import { DEMO_BLIND_TRACK } from "@/lib/demo-data";
import { REWARD_POINTS } from "@/lib/scoring";
import { BLIND_QUORUM } from "@/lib/review-pipeline";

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

    // 24시간 넘게 평가하지 않은 배정은 만료시켜, 곡이 5인 정원에 묶이지 않게 한다
    await db
      .from("blind_reviews")
      .update({ status: "expired" })
      .eq("status", "assigned")
      .lt("created_at", new Date(Date.now() - 864e5).toISOString());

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
    //    · 평가가 적게 배정된 곡(0명 → 1명 → …)을 먼저, 같은 수면 오래된 곡(created_at asc)을 먼저 고른다
    //    · 이미 5인(배정·평가중·제출 포함)이 찬 곡은 제외한다
    //    · 5인이 모두 제출되면 제출 API 가 곡을 자동으로 3단계로 승급한다
    if (!songId) {
      const { data: candidates } = await db
        .from("songs")
        .select("id,user_id,created_at")
        .eq("stage", 2)
        .eq("status", "in_review")
        .neq("user_id", session.user.id)
        .order("created_at", { ascending: true })
        .limit(200);

      const { data: mine } = await db
        .from("blind_reviews")
        .select("song_id")
        .eq("reviewer_id", session.user.id)
        .limit(2000);
      const reviewed = new Set((mine ?? []).map((r) => String(r.song_id)));

      const candIds = (candidates ?? []).map((c) => String(c.id));
      const loadBySong = new Map<string, number>();
      if (candIds.length > 0) {
        const { data: activeReviews } = await db
          .from("blind_reviews")
          .select("song_id")
          .in("song_id", candIds)
          .in("status", ["assigned", "in_progress", "submitted"]);
        for (const r of activeReviews ?? []) {
          const sid = String((r as { song_id?: unknown }).song_id ?? "");
          if (sid) loadBySong.set(sid, (loadBySong.get(sid) ?? 0) + 1);
        }
      }

      const eligible = (candidates ?? [])
        .filter((c) => !reviewed.has(String(c.id)) && (loadBySong.get(String(c.id)) ?? 0) < BLIND_QUORUM)
        .sort((a, b) => {
          const diff = (loadBySong.get(String(a.id)) ?? 0) - (loadBySong.get(String(b.id)) ?? 0);
          if (diff !== 0) return diff;
          return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
        });
      const pick = eligible[0];
      if (pick) {
        const { error: assignErr } = await db.from("blind_reviews").insert({
          song_id: pick.id,
          reviewer_id: session.user.id,
          status: "assigned",
        });
        if (!assignErr) {
          songId = String(pick.id);
        } else if (assignErr.code === "23505") {
          // 동시 요청으로 이미 배정된 경우 — 그 배정 건을 사용한다
          const { data: again } = await db
            .from("blind_reviews")
            .select("song_id")
            .eq("song_id", pick.id)
            .eq("reviewer_id", session.user.id)
            .maybeSingle();
          if (again?.song_id) songId = String(again.song_id);
        }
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
    return serverFail("blind_queue_failed", (err as Error));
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

    // 배정(assigned)된 내 평가 건만 수정할 수 있다 — upsert 로 없는 배정을 만들거나
    // 같은 곡을 다시 제출해 점수·포인트를 새로 쌓지 못하게 막는다.
    const { data: existing } = await db
      .from("blind_reviews")
      .select("id,status")
      .eq("song_id", body.songId)
      .eq("reviewer_id", session.user.id)
      .maybeSingle();
    if (!existing) {
      return fail(403, "not_assigned", "배정된 곡만 평가하거나 건너뛸 수 있습니다.");
    }
    if (existing.status === "submitted") {
      return fail(409, "already_submitted", "이미 평가를 완료한 곡입니다.");
    }
    if (existing.status === "skipped") {
      return fail(409, "already_skipped", "이미 건너뛴 곡입니다.");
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

    const { data: updatedRows, error: updateError } = await db
      .from("blind_reviews")
      .update(patch)
      .eq("id", existing.id)
      .eq("reviewer_id", session.user.id)
      .in("status", ["assigned", "in_progress"])
      .select("id");
    if (updateError) return serverFail("review_save_failed", updateError);
    if (!updatedRows || updatedRows.length !== 1) {
      return fail(409, "already_processed", "이미 처리된 평가입니다. 화면을 새로고침해 주세요.");
    }

    let awarded = 0;
    let scoreRecomputeFailed = false;
    if (!body.skipped) {
      const maturesAt = new Date(Date.now() + 7 * 864e5).toISOString();
      // point_ledger_blind_once 유니크 인덱스(사용자·곡·blind_review)가 같은 곡의 중복 지급을 막는다.
      const { error: ledgerError } = await db
        .from("point_ledger")
        .insert({
          user_id: session.user.id,
          delta: REWARD_POINTS.blindReview,
          reason: "blind_review",
          status: "pending",
          matures_at: maturesAt,
          ref_type: "song",
          ref_id: body.songId,
          note: "블라인드 평가 참여 (7일 검증 후 확정)",
        })
        .select("id")
        .maybeSingle();
      if (!ledgerError) awarded = REWARD_POINTS.blindReview;
      else if (ledgerError.code !== "23505") console.warn("[blind] point_ledger insert failed:", ledgerError.message);

      // 곡의 블라인드 집계 갱신 (DB 함수: 5인 평균 → blind_score)
      // 실패해도 이미 저장된 평가·포인트는 되돌리지 않고, 원인을 로그·응답에 남긴다.
      const { error: recomputeError } = await db.rpc("recompute_song_scores", { p_song_id: body.songId });
      if (recomputeError) {
        scoreRecomputeFailed = true;
        console.error("[blind] recompute_song_scores failed:", recomputeError.message);
      }

      // 5인이 모두 제출하면 곡을 자동으로 3단계(3차 진출 판정)로 승급한다.
      const { count: submittedCount } = await db
        .from("blind_reviews")
        .select("id", { count: "exact", head: true })
        .eq("song_id", body.songId)
        .eq("status", "submitted");
      if ((submittedCount ?? 0) >= BLIND_QUORUM) {
        const { data: fresh } = await db
          .from("songs")
          .select("id,stage,blind_score,blind_count")
          .eq("id", body.songId)
          .maybeSingle();
        if (fresh && Number(fresh.stage) === 2) {
          await db
            .from("songs")
            .update({ stage: 3, blind_count: submittedCount })
            .eq("id", body.songId)
            .eq("stage", 2);
          await db.from("review_events").insert({
            song_id: body.songId,
            stage: 2,
            event: "blind_completed",
            payload: { submitted: submittedCount },
          });
        }
      }
    }

    return json({
      ok: true,
      status: body.skipped ? "skipped" : "submitted",
      awardedPoints: awarded,
      maturesAt: awarded ? new Date(Date.now() + 7 * 864e5).toISOString() : null,
      message: body.skipped
        ? "건너뛰었습니다. 감점은 없습니다."
        : scoreRecomputeFailed
          ? `평가 완료! +${awarded}P 가 7일 검증 후 확정됩니다. (곡 점수 집계 갱신은 지연되었습니다)`
          : `평가 완료! +${awarded}P 가 7일 검증 후 확정됩니다.`,
      ...(scoreRecomputeFailed ? { warning: "score_recompute_failed" } : {}),
      demo: false,
    });
  } catch (err) {
    return serverFail("blind_submit_failed", (err as Error));
  }
}
