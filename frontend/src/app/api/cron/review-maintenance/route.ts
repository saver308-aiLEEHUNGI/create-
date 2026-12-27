import { NextResponse } from "next/server";
import { env, isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import {
  expireOverdueBlindReviews,
  expireOverdueExpertAssignments,
  markDueReminders,
  runBlindAutoAssignment,
  runExpertAutoAssignment,
} from "@/lib/review-assignment-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 블라인드·전문가 심사 유지보수 크론 (/api/cron/review-maintenance)
 *   1) 기한(72시간)이 지난 블라인드 배정을 expired 처리 + 연속 2회 만료 평가단 자동 휴식(auto_expired_2)
 *   2) 기한이 지난 전문가 배정을 expired 처리
 *   3) 빈자리 즉시 재배정 — 블라인드 정원 5명 / 전문가 정원 3명 (전문가가 없으면 대기)
 *   4) 24시간 내 마감 건 D-1 리마인드: reminded_at 마킹 + review_events 로그(인앱 "마감 임박" 표시)
 *
 * 인증: CRON_SECRET 이 설정돼 있으면 Authorization: Bearer <CRON_SECRET> 만 허용.
 *       미설정이면 Vercel Cron 이 붙이는 x-vercel-cron 헤더/에이전트만 허용한다 (daily 크론과 동일).
 *
 * Vercel Hobby 요금제는 크론이 하루 1회까지여서 vercel.json 에는 매일 1회로 등록한다.
 * 사용자가 /blind · /expert 를 열 때도 같은 만료·배정 로직이 가볍게 실행되므로,
 * 하루 1회 크론 + 화면 진입 시 점검의 이중 구조다.
 */
function authorized(req: Request): boolean {
  const secret = env.cronSecret;
  if (secret) {
    const auth = req.headers.get("authorization") ?? "";
    return auth === `Bearer ${secret}`;
  }
  const ua = (req.headers.get("user-agent") ?? "").toLowerCase();
  return req.headers.get("x-vercel-cron") !== null || ua.includes("vercel-cron");
}

function emptyResult(nowIso: string) {
  return {
    ok: true,
    blindExpired: 0,
    blindAutoPaused: 0,
    blindAssigned: 0,
    expertExpired: 0,
    expertAssigned: 0,
    expertWaiting: 0,
    remindedBlind: 0,
    remindedExpert: 0,
    errors: [] as string[],
    ranAt: nowIso,
  };
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: { code: "unauthorized", message: "크론 호출 권한이 없습니다." } }, { status: 401 });
  }
  const now = new Date();
  const nowIso = now.toISOString();
  if (isDemoMode() || !isSupabaseConfigured()) {
    return NextResponse.json({ ...emptyResult(nowIso), demo: true });
  }

  const db = getServiceClient();
  const out = emptyResult(nowIso);
  const fail = (step: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    out.errors.push(`${step}: ${msg}`);
    console.error(`[cron/review-maintenance] ${step} failed:`, msg);
  };

  // 1) 만료 처리 먼저 → 2) 빈자리 재배정 → 3) D-1 리마인드
  try {
    const r = await expireOverdueBlindReviews(db, now);
    out.blindExpired = r.expired;
    out.blindAutoPaused = r.autoPaused;
  } catch (e) {
    fail("blind_expire", e);
  }
  try {
    const r = await expireOverdueExpertAssignments(db, now);
    out.expertExpired = r.expired;
  } catch (e) {
    fail("expert_expire", e);
  }
  try {
    const r = await runBlindAutoAssignment(db, { now });
    out.blindAssigned = r.assigned;
  } catch (e) {
    fail("blind_assign", e);
  }
  try {
    const r = await runExpertAutoAssignment(db, { now });
    out.expertAssigned = r.assigned;
    out.expertWaiting = r.waiting.length;
  } catch (e) {
    fail("expert_assign", e);
  }
  try {
    const r = await markDueReminders(db, now);
    out.remindedBlind = r.blind;
    out.remindedExpert = r.expert;
  } catch (e) {
    fail("reminders", e);
  }

  out.ok = out.errors.length === 0;
  return NextResponse.json(out);
}
