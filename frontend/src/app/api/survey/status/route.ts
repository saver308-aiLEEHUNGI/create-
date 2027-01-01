import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { isSurveyDeferred } from "@/lib/survey-gate";
import {
  SURVEY_PLANS,
  SURVEY_PLAN_QUESTION,
  SURVEY_QUESTION,
  SURVEY_REASONS,
  SURVEY_THRESHOLD,
  getSurveyState,
  type SurveyState,
} from "@/lib/survey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/survey/status — 현재 회원의 누적 사용 횟수·설문 응답 여부.
 * required=true 이면 다음 업로드·실행 전에 설문에 응답해야 한다.
 */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.", { loginAvailable: true });

  // 체험 모드(DB 미연결)에서는 게이트를 걸지 않는다 — 화면 확인용.
  if (session.demo) {
    const demo: SurveyState = {
      usageCount: 0,
      threshold: SURVEY_THRESHOLD,
      responded: false,
      required: false,
      answeredAt: null,
      willing: null,
      planChoice: null,
      comment: null,
      question: SURVEY_QUESTION,
      planQuestion: SURVEY_PLAN_QUESTION,
      plans: SURVEY_PLANS,
      reasons: SURVEY_REASONS,
    };
    return json({ ...demo, demo: true });
  }

  try {
    const state = await getSurveyState(getServiceClient(), session.user.id);
    /* 관리자(role='admin' 또는 ADMIN_EMAILS)는 회원 의견 설문 대상이 아니다 — 모달을 띄우지 않는다.
       '나중에'로 24시간 미룬 회원도 그동안 다시 묻지 않는다(서버 가드도 같은 쿠키를 본다). */
    const adminExempt = session.user.role === "admin" || Boolean(session.user.admin);
    const deferred = !adminExempt && isSurveyDeferred(req, session.user.id);
    const required = adminExempt ? false : deferred ? false : state.required;
    return json({ ...state, required, exempt: adminExempt, deferred, demo: false });
  } catch (err) {
    return serverFail("survey_status_failed", (err as Error));
  }
}
