import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import {
  applyBlindReviewerEvent,
  defaultBlindReviewerState,
  type BlindReviewerEvent,
} from "@/lib/review-assignment";
import { loadBlindReviewer, saveBlindReviewerState } from "@/lib/review-assignment-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/blind/reviewer — 블라인드 평가단 신청 / 잠시 쉬기 / 다시 활동.
 *   · opt_in : 평가단 신청 (자동 배정 대상에 포함, 연속 만료 횟수 초기화)
 *   · pause  : 잠시 쉬기 — 새 자동 배정에서 빠진다 (이미 배정된 곡은 그대로)
 *   · resume : 다시 활동 — 휴식 해제 + 연속 만료 횟수 초기화 (자동 휴식 auto_expired_2 복귀 포함)
 */

const schema = z.object({ action: z.enum(["opt_in", "pause", "resume"]) });

export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, schema);
  if (!parsed.ok) return parsed.response;
  const action = parsed.data.action;

  if (session.demo || isDemoMode()) {
    const next = applyBlindReviewerEvent(defaultBlindReviewerState(), { type: "opt_in" });
    const demoState = applyBlindReviewerEvent(
      next,
      action === "pause" ? { type: "pause" } : action === "resume" ? { type: "resume" } : { type: "opt_in" },
    );
    return json({
      ok: true,
      reviewer: {
        optedIn: demoState.optedIn,
        isPaused: demoState.isPaused,
        pauseReason: demoState.pauseReason,
        consecutiveExpiries: demoState.consecutiveExpiries,
        activeCount: demoState.isPaused ? 0 : 1,
        maxActive: demoState.maxActive,
      },
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const { row, state } = await loadBlindReviewer(db, session.user.id);

    if (action === "pause" && !state.optedIn) {
      return fail(409, "not_opted_in", "먼저 평가단 신청을 해 주세요.");
    }

    const event: BlindReviewerEvent =
      action === "opt_in" ? { type: "opt_in" } : action === "pause" ? { type: "pause" } : { type: "resume" };
    const next = applyBlindReviewerEvent(state, event);
    await saveBlindReviewerState(db, session.user.id, next, row);

    const { count: activeCount } = await db
      .from("blind_reviews")
      .select("id", { count: "exact", head: true })
      .eq("reviewer_id", session.user.id)
      .in("status", ["assigned", "in_progress"]);

    return json({
      ok: true,
      reviewer: {
        optedIn: next.optedIn,
        isPaused: next.isPaused,
        pauseReason: next.pauseReason,
        consecutiveExpiries: next.consecutiveExpiries,
        activeCount: activeCount ?? 0,
        maxActive: next.maxActive,
      },
      demo: false,
    });
  } catch (err) {
    return serverFail("blind_reviewer_failed", (err as Error));
  }
}
