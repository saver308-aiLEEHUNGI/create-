import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { env } from "@/lib/env";
import { isAdmin } from "@/lib/plans";
import { getServiceClient } from "@/lib/supabase";
import { SURVEY_PLANS, SURVEY_REASONS, summarizeSurveys } from "@/lib/survey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/survey/summary — 유료 전환 의향 자동 집계 (관리자·운영 전용).
 * 총 응답 수, 찬성/반대 수·비율(%), 이유별 건수, 최근 14일 추이, 최근 응답 코멘트.
 */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (!isAdmin(session.user.role, session.user.email, env.adminEmails)) {
    return fail(403, "admin_only", "관리자만 집계를 볼 수 있습니다.");
  }

  if (session.demo) {
    return json({
      total: 0,
      yesCount: 0,
      noCount: 0,
      yesPct: 0,
      noPct: 0,
      reasons: [
        ...SURVEY_REASONS.yes.map((r) => ({ ...r, side: "yes", count: 0, pct: 0 })),
        ...SURVEY_REASONS.no.map((r) => ({ ...r, side: "no", count: 0, pct: 0 })),
      ],
      plans: SURVEY_PLANS.map((p) => ({ code: p.code, label: p.label, count: 0, pct: 0 })),
      daily: [],
      recent: [],
      generatedAt: new Date().toISOString(),
      demo: true,
    });
  }

  try {
    const summary = await summarizeSurveys(getServiceClient());
    return json({ ...summary, demo: false });
  } catch (err) {
    return serverFail("survey_summary_failed", (err as Error));
  }
}
