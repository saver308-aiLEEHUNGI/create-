import type { NextResponse } from "next/server";
import type { Session } from "./auth";
import { env } from "./env";
import { fail } from "./http";
import { getServiceClient } from "./supabase";
import { getSurveyState } from "./survey";
import { isSurveyDeferredFor, signSurveyDefer } from "./survey-defer";

/**
 * 서버 측 설문 가드.
 * 2회 사용을 마친 회원이 설문에 응답하지 않았으면 업로드·실행을 403 survey_required 로 막는다.
 * (화면에서 모달을 띄우지 못한 경우에도 서버가 한 번 더 확인한다.)
 *
 * 예외
 *  · 관리자(role='admin' 또는 ADMIN_EMAILS)는 회원 의견 설문 대상이 아니다.
 *  · 회원이 모달에서 '나중에'를 누르면 24시간 동안 다시 막지 않는다(서명된 쿠키로 기록).
 */
export async function enforceSurveyGate(session: Session, req?: Request): Promise<NextResponse | null> {
  if (session.demo) return null;
  // 관리자(role='admin')는 회원 의견 설문 대상이 아니므로 게이트를 적용하지 않는다.
  if (session.user.role === "admin" || session.user.admin) return null;
  // '나중에'로 24시간 미룬 회원은 그동안 막지 않는다.
  if (req && isSurveyDeferred(req, session.user.id)) return null;
  try {
    const state = await getSurveyState(getServiceClient(), session.user.id);
    if (!state.required) return null;
    return fail(
      403,
      "survey_required",
      "짧은 의견을 먼저 들려주세요. 응답을 제출하면 바로 이어서 진행됩니다.",
      { usageCount: state.usageCount, threshold: state.threshold },
    );
  } catch (err) {
    // 조회 실패로 사용 자체를 막지는 않는다 (DB 장애 시 업로드 경로 유지).
    console.error("survey gate check failed:", err);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* 설문 '나중에' 서명 쿠키 — 순수 함수는 survey-defer.ts 에 있다       */
/* ------------------------------------------------------------------ */

export { SURVEY_DEFER_COOKIE, SURVEY_DEFER_SECONDS } from "./survey-defer";

function deferSecret(): string {
  return env.proofHmacSecret || env.cronSecret || env.supabaseServiceKey || "";
}

/** 쿠키 값: `{만료 unix초}.{HMAC-SHA256 앞 32자}` — 회원 ID 와 만료 시각을 함께 서명한다. */
export function signSurveyDeferForUser(userId: string, expSec: number): string {
  return signSurveyDefer(userId, expSec, deferSecret());
}

/** 이 회원이 지금 설문을 미뤄 둔 상태인가 (서명·회원·만료 확인). */
export function isSurveyDeferred(req: Request, userId: string, nowSec: number = Math.floor(Date.now() / 1000)): boolean {
  return isSurveyDeferredFor(req, userId, nowSec, deferSecret());
}
