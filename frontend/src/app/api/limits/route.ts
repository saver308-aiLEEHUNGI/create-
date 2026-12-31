/**
 * GET /api/limits — 비로그인 방문자에게 보여 줄 무료 한도(단일 출처에서 읽는다).
 *   · 악보: score_plans.free.monthly_limit (DB)
 *   · 영상: video_plans.free.monthly_limit (DB)
 *   · 스튜디오: plans.ts 의 planOf("free") (무료 오픈 베타 중에는 FREE_BETA.monthlyUploads)
 * 숫자를 화면에 하드코딩하지 않고 이 응답에서 읽는다. DB를 읽지 못하면 마지막으로 확인된
 * 기본값(score 5 · video 1)을 돌려주고 source:"fallback" 으로 정직하게 표시한다.
 */
import { NextResponse } from "next/server";
import { FREE_BETA, isFreeBetaActive, planOf, studioMonthlyLimit } from "@/lib/plans";
import { isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FALLBACK_SCORE = { plan: "free", label: "무료", monthlyLimit: 5 };
const FALLBACK_VIDEO = { plan: "free", label: "무료", monthlyLimit: 1, dailyLimit: 3 };
const FALLBACK_VIDEO_TIERS = [
  { plan: "free", label: "무료", monthlyLimit: 1 },
  { plan: "general", label: "일반", monthlyLimit: 5 },
  { plan: "silver", label: "실버", monthlyLimit: 10 },
  { plan: "gold", label: "골드", monthlyLimit: 15 },
];

export async function GET() {
  let score = FALLBACK_SCORE;
  let video: { plan: string; label: string; monthlyLimit: number; dailyLimit: number } = FALLBACK_VIDEO;
  let videoTiers = FALLBACK_VIDEO_TIERS;
  let source = "fallback";

  if (isSupabaseConfigured()) {
    try {
      const db = getServiceClient();
      const [sp, vp, vt] = await Promise.all([
        db.from("score_plans").select("plan,label,monthly_limit").eq("plan", "free").maybeSingle(),
        db.from("video_plans").select("plan,label,monthly_limit,daily_limit").eq("plan", "free").maybeSingle(),
        db.from("video_plans").select("plan,label,monthly_limit").in("plan", ["free", "general", "silver", "gold"]),
      ]);
      if (!sp.error && sp.data) {
        score = {
          plan: "free",
          label: String(sp.data.label ?? "무료"),
          monthlyLimit: Number(sp.data.monthly_limit ?? FALLBACK_SCORE.monthlyLimit),
        };
        source = "db";
      }
      if (!vp.error && vp.data) {
        video = {
          plan: "free",
          label: String(vp.data.label ?? "무료"),
          monthlyLimit: Number(vp.data.monthly_limit ?? FALLBACK_VIDEO.monthlyLimit),
          dailyLimit: Number(vp.data.daily_limit ?? FALLBACK_VIDEO.dailyLimit),
        };
        source = "db";
      }
      if (!vt.error && Array.isArray(vt.data) && vt.data.length > 0) {
        const order = ["free", "general", "silver", "gold"];
        const byPlan = new Map(vt.data.map((r: Record<string, unknown>) => [String(r.plan), r]));
        const rows = order
          .filter((k) => byPlan.has(k))
          .map((k) => {
            const r = byPlan.get(k)!;
            return { plan: k, label: String(r.label ?? k), monthlyLimit: Number(r.monthly_limit ?? 0) };
          });
        if (rows.length) videoTiers = rows;
      }
    } catch {
      /* 설정이 없는 미리보기 환경 — 기본값으로 내려 준다 */
    }
  }

  const freePlan = planOf("free");
  return NextResponse.json({
    beta: {
      active: isFreeBetaActive(),
      periodLabel: FREE_BETA.periodLabel,
      monthlyUploads: FREE_BETA.monthlyUploads,
    },
    score,
    video: { ...video, tiers: videoTiers },
    studio: {
      plan: "free",
      label: freePlan.label,
      freeMonthlyUploads: studioMonthlyLimit(freePlan),
    },
    source,
  });
}
