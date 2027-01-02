/**
 * GET /api/studio/quota — 로그인 회원의 이번 달 스튜디오 처리 한도(남은 횟수).
 * 서버(/api/studio/process)가 쓰는 기준과 같다: planOf(user.plan).monthlyUploads 중
 * 이번 달(KST 1일 0시~) studio_jobs(dispatched·running·succeeded) 건수.
 * 관리자(role='admin' 또는 ADMIN_EMAILS)는 한도 없음(unlimited).
 */
import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { planOf, studioMonthlyLimit } from "@/lib/plans";
import { getServiceClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** KST 달력 월 시작(매월 1일 0시 KST) → UTC ISO */
function kstMonthStartIso(now: Date = new Date()): string {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - 9 * 3600 * 1000).toISOString();
}

/** 다음 달 1일 0시 KST */
function kstNextMonthStartIso(now: Date = new Date()): string {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() + 1, 1) - 9 * 3600 * 1000).toISOString();
}

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const plan = planOf(session.user.plan);
  const admin = Boolean(session.user.admin) || session.user.role === "admin";
  const resetsAt = kstNextMonthStartIso();

  if (admin) {
    return json({ plan: plan.tier, label: plan.label, limit: null, used: 0, left: null, unlimited: true, resets_at: resetsAt });
  }

  if (session.demo) {
    const demoLimit = studioMonthlyLimit(plan);
    return json({ plan: plan.tier, label: plan.label, limit: demoLimit, used: 0, left: demoLimit, unlimited: false, resets_at: resetsAt, demo: true });
  }

  try {
    const db = getServiceClient();
    // 맛보기(베타 종료 후 무료)도 실행 라우트와 똑같이 failed 작업은 세지 않는다(이용 횟수 복구).
    const base = db
      .from("studio_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", session.user.id)
      .in("status", ["dispatched", "running", "succeeded"])
      .gte("created_at", kstMonthStartIso());
    const { count, error } = await (plan.simpleStudio === "trial" ? base.eq("mode", "simple") : base);
    if (error) return serverFail("studio_quota_failed", error);
    const used = count ?? 0;
    const limit = studioMonthlyLimit(plan);
    return json({
      plan: plan.tier,
      label: plan.label,
      limit,
      used,
      left: Math.max(0, limit - used),
      unlimited: false,
      resets_at: resetsAt,
    });
  } catch (err) {
    return serverFail("studio_quota_failed", err);
  }
}
