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
import {
  BLIND_DUE_HOURS,
  HOUR_MS,
  isDueExpired,
  isReviewerAvailable,
} from "@/lib/review-assignment";
import {
  expireOverdueBlindReviews,
  loadBlindReviewer,
  runBlindAutoAssignment,
  runExpertAutoAssignment,
} from "@/lib/review-assignment-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_LISTEN_SEC = 90;
/** 월 적립 상한 — 30곡 × 100P = 3,000P (화면 안내와 같은 값) */
const MONTHLY_REWARD_LIMIT = 30;

/** 평가단 신청 상태 (GET 응답의 reviewer) */
interface ReviewerResponse {
  optedIn: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  consecutiveExpiries: number;
  activeCount: number;
  maxActive: number;
  dueAt: string | null;
  remindedAt: string | null;
}

/* ------------------------------------------------------------------ */
/* GET /api/blind/reviews — 배정된 블라인드 곡 1건 + 신청 상태 + 이번 달 실적 */
/* ------------------------------------------------------------------ */

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const criteria = BLIND_CRITERIA.map((c) => ({ ...c }));
  const now = new Date();

  if (session.demo || isDemoMode()) {
    // 체험: 2일 14시간 정도 남은 배정으로 보여 준다
    const demoDueAt = new Date(now.getTime() + (2 * 24 + 14) * HOUR_MS + 10 * 60_000).toISOString();
    return json({
      track: { ...DEMO_BLIND_TRACK, dueAt: demoDueAt, remindedAt: null },
      criteria,
      minListenSec: MIN_LISTEN_SEC,
      rewardPoints: REWARD_POINTS.blindReview,
      stats: DEMO_BLIND_TRACK.monthStats,
      reviewer: {
        optedIn: true,
        isPaused: false,
        pauseReason: null,
        consecutiveExpiries: 0,
        activeCount: 1,
        maxActive: 3,
        dueAt: demoDueAt,
        remindedAt: null,
      } satisfies ReviewerResponse,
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

    // 72시간 기한: 기한이 지난 배정은 만료 처리하고, 연속 2회 만료된 평가단은 자동 휴식으로 전환한다.
    await expireOverdueBlindReviews(db, now);

    const { state } = await loadBlindReviewer(db, session.user.id);

    const loadMyActive = async () => {
      const { data, error } = await db
        .from("blind_reviews")
        .select("id,song_id,due_at,created_at,reminded_at,status")
        .eq("reviewer_id", session.user.id)
        .in("status", ["assigned", "in_progress"])
        .order("due_at", { ascending: true })
        .order("created_at", { ascending: true })
        .limit(50);
      if (error) throw new Error(`blind_reviews 조회 실패: ${error.message}`);
      return (data ?? []) as Array<{
        id: string;
        song_id: string;
        due_at: string | null;
        created_at: string;
        reminded_at: string | null;
        status: string;
      }>;
    };

    let mine = await loadMyActive();

    // 이미 2단계를 벗어난 곡(승급·종결)의 배정은 벌점 없이 닫고, 남은 배정을 그대로 보여 준다
    if (mine.length > 0) {
      const { data: openSongs, error: openErr } = await db
        .from("songs")
        .select("id")
        .in("id", mine.map((m) => m.song_id))
        .eq("stage", 2)
        .eq("status", "in_review");
      if (openErr) throw new Error(`songs 조회 실패: ${openErr.message}`);
      const open = new Set((openSongs ?? []).map((s) => String(s.id)));
      const closed = mine.filter((m) => !open.has(String(m.song_id)));
      if (closed.length > 0) {
        await db
          .from("blind_reviews")
          .update({ status: "expired", expired_at: now.toISOString() })
          .in("id", closed.map((m) => m.id))
          .in("status", ["assigned", "in_progress"]);
        mine = mine.filter((m) => open.has(String(m.song_id)));
      }
    }

    // 자동 배정 — 신청·활동 중이고 동시 배정 상한(기본 3곡) 미만이면 /blind 를 열 때 "내 몫"만 채운다.
    //   · 본인 곡 제외 · 중복 평가 제외 · 곡당 5인 정원 · 마지막 배정이 오래된 순 공정 순환
    if (isReviewerAvailable(state, mine.length)) {
      const assignedResult = await runBlindAutoAssignment(db, { now, reviewerIds: [session.user.id] });
      if (assignedResult.assigned > 0) mine = await loadMyActive();
    }

    const activeCount = mine.length;
    const picked = mine[0] ?? null;
    const dueAt = picked
      ? (picked.due_at ?? new Date(Date.parse(picked.created_at) + BLIND_DUE_HOURS * HOUR_MS).toISOString())
      : null;
    const remindedAt = picked?.reminded_at ?? null;

    const reviewer: ReviewerResponse = {
      optedIn: state.optedIn,
      isPaused: state.isPaused,
      pauseReason: state.pauseReason,
      consecutiveExpiries: state.consecutiveExpiries,
      activeCount,
      maxActive: state.maxActive,
      dueAt,
      remindedAt,
    };

    const baseStats = { submitted: submittedThisMonth ?? 0, limit: MONTHLY_REWARD_LIMIT, pointsPending: session.user.pendingPoints };
    const songId = picked ? String(picked.song_id) : null;

    if (!songId) {
      return json({ track: null, criteria, minListenSec: MIN_LISTEN_SEC, rewardPoints: REWARD_POINTS.blindReview, stats: baseStats, reviewer, demo: false });
    }

    const { data: song } = await db
      .from("songs")
      .select("id,title,genre,duration_sec,wav_key,stage,status")
      .eq("id", songId)
      .maybeSingle();

    // 위에서 확인한 직후 곡이 닫힌 드문 경우 — 다음 새로고침 때 정리된다
    if (!song) {
      return json({ track: null, criteria, minListenSec: MIN_LISTEN_SEC, rewardPoints: REWARD_POINTS.blindReview, stats: baseStats, reviewer, demo: false });
    }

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
        dueAt,
        remindedAt,
      },
      criteria,
      minListenSec: MIN_LISTEN_SEC,
      rewardPoints: REWARD_POINTS.blindReview,
      stats: baseStats,
      reviewer,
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
    const now = new Date();
    const nowIso = now.toISOString();

    const { data: song } = await db.from("songs").select("id,user_id,stage,status").eq("id", body.songId).maybeSingle();
    if (!song) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (String(song.user_id) === session.user.id) {
      return fail(403, "own_song", "본인 곡은 블라인드 평가할 수 없습니다.");
    }

    // 배정(assigned)된 내 평가 건만 수정할 수 있다 — upsert 로 없는 배정을 만들거나
    // 같은 곡을 다시 제출해 점수·포인트를 새로 쌓지 못하게 막는다.
    const { data: existing } = await db
      .from("blind_reviews")
      .select("id,status,due_at")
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
    if (existing.status === "expired") {
      return fail(409, "assignment_expired", "배정 기한(72시간)이 지나 만료된 곡입니다. 새로고침하면 새 곡이 배정됩니다.");
    }
    // 제출 시점에 기한(72시간)이 지났으면 만료 처리하고 거절한다
    if (existing.due_at && isDueExpired(String(existing.due_at), now)) {
      await expireOverdueBlindReviews(db, now, String(existing.id));
      return fail(409, "assignment_expired", "배정 기한(72시간)이 지나 만료되었습니다. 새로고침하면 새 곡이 배정됩니다.");
    }

    // 이미 5인 평가가 끝났거나 종결된 곡 — 확정된 점수를 바꾸지 않도록 받지 않는다 (벌점 없음)
    if (Number(song.stage) !== 2 || String(song.status) !== "in_review") {
      await db
        .from("blind_reviews")
        .update({ status: "expired", expired_at: nowIso })
        .eq("id", String(existing.id))
        .in("status", ["assigned", "in_progress"]);
      return fail(409, "song_closed", "이미 평가가 마감된 곡입니다. 불이익은 없으며, 새로고침하면 다른 곡이 표시됩니다.");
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
          submitted_at: nowIso,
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
    let monthlyCapped = false;
    if (!body.skipped) {
      // 정상 완료 → 평가단 연속 만료 횟수 초기화
      const { error: resetError } = await db
        .from("blind_reviewers")
        .update({ consecutive_expiries: 0 })
        .eq("user_id", session.user.id)
        .gt("consecutive_expiries", 0);
      if (resetError) console.error("[blind] reviewer reset failed:", resetError.message);

      // 월 적립 상한(3,000P) — 넘긴 평가는 점수에는 반영하되 포인트는 적립하지 않는다
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const { count: rewarded, error: rewardedError } = await db
        .from("point_ledger")
        .select("id", { count: "exact", head: true })
        .eq("user_id", session.user.id)
        .eq("reason", "blind_review")
        .gte("created_at", monthStart);
      if (rewardedError) console.warn("[blind] monthly reward count failed:", rewardedError.message);
      monthlyCapped = !rewardedError && (rewarded ?? 0) >= MONTHLY_REWARD_LIMIT;

      if (!monthlyCapped) {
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
      }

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

      // 승급 직후 전문가 자동 배정 트리거 — 4단계 곡이면 정원(3명)을 채운다 (다른 단계면 아무 일 없음)
      await runExpertAutoAssignment(db, { now: new Date(), songIds: [body.songId] }).catch((e) => {
        console.error("[blind] expert auto-assign after completion failed:", (e as Error).message);
      });
    } else {
      // 건너뛴 곡은 정원에서 빠지므로 빈자리를 다른 평가단에게 즉시 다시 채운다
      await runBlindAutoAssignment(db, { now: new Date(), songIds: [body.songId] }).catch((e) => {
        console.error("[blind] auto-assign after skip failed:", (e as Error).message);
      });
    }

    return json({
      ok: true,
      status: body.skipped ? "skipped" : "submitted",
      awardedPoints: awarded,
      maturesAt: awarded ? new Date(Date.now() + 7 * 864e5).toISOString() : null,
      message: body.skipped
        ? "건너뛰었습니다. 감점은 없습니다."
        : monthlyCapped
          ? `평가 완료! 이번 달 적립 상한(${(MONTHLY_REWARD_LIMIT * REWARD_POINTS.blindReview).toLocaleString()}P)을 채워 추가 포인트는 없습니다.`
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
