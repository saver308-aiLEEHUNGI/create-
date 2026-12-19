import type { NextResponse } from "next/server";
import type { Session } from "./auth";
import { fail } from "./http";
import { getServiceClient } from "./supabase";
import { getSurveyState } from "./survey";

/**
 * 서버 측 설문 가드.
 * 2회 사용을 마친 회원이 설문에 응답하지 않았으면 업로드·실행을 403 survey_required 로 막는다.
 * (화면에서 모달을 띄우지 못한 경우에도 서버가 한 번 더 확인한다.)
 */
export async function enforceSurveyGate(session: Session): Promise<NextResponse | null> {
  if (session.demo) return null;
  // 관리자(role='admin')는 회원 의견 설문 대상이 아니므로 게이트를 적용하지 않는다.
  if (session.user.role === "admin" || session.user.admin) return null;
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
