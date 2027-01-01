import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { SURVEY_DEFER_COOKIE, SURVEY_DEFER_SECONDS, signSurveyDeferForUser } from "@/lib/survey-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/survey/defer — 설문 모달에서 '나중에'를 누른 회원에게 24시간 미루기를 기록한다.
 * 서명된 HttpOnly 쿠키(만료 시각 + 회원 ID HMAC)라 위조할 수 없고,
 * 그동안은 /api/survey/status 의 required 가 false, 서버 설문 가드도 막지 않는다.
 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.demo) return json({ ok: true, deferredUntil: null, demo: true });

  const exp = Math.floor(Date.now() / 1000) + SURVEY_DEFER_SECONDS;
  const token = signSurveyDeferForUser(session.user.id, exp);
  if (!token) return fail(503, "defer_unavailable", "잠시 후 다시 시도해 주세요.");

  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  const res = json({ ok: true, deferredUntil: new Date(exp * 1000).toISOString() });
  res.headers.append(
    "Set-Cookie",
    `${SURVEY_DEFER_COOKIE}=${token}; Path=/; Max-Age=${SURVEY_DEFER_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
  );
  return res;
}
