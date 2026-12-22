import { NextResponse } from "next/server";
import { env, isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 매일 1회 실행되는 정리 크론 (Vercel Cron · 매일 09:00 KST = 00:00 UTC).
 *  1) release_matured_points() — 7일 검증이 끝난 보류 포인트를 확정한다.
 *  2) dispatched/running 상태로 45분 넘게 머문 스튜디오 작업을 실패로 정리한다 (콜백 유실 대비).
 *
 * 인증: CRON_SECRET 이 설정돼 있으면 Authorization: Bearer <CRON_SECRET> 만 허용.
 *       미설정이면 Vercel Cron 이 붙이는 x-vercel-cron 헤더/에이전트만 허용한다.
 */
const STALE_JOB_MINUTES = 45;
const STALE_JOB_ERROR = "GPU 워커 응답이 없어 처리 시간 초과로 실패 처리되었습니다. 다시 시도해 주세요.";

function authorized(req: Request): boolean {
  const secret = env.cronSecret;
  if (secret) {
    const auth = req.headers.get("authorization") ?? "";
    return auth === `Bearer ${secret}`;
  }
  const ua = (req.headers.get("user-agent") ?? "").toLowerCase();
  return req.headers.get("x-vercel-cron") !== null || ua.includes("vercel-cron");
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: { code: "unauthorized", message: "크론 호출 권한이 없습니다." } }, { status: 401 });
  }
  if (isDemoMode() || !isSupabaseConfigured()) {
    return NextResponse.json({ ok: true, demo: true, releasedPoints: 0, staleJobsFailed: 0 });
  }

  try {
    const db = getServiceClient();

    // 1) 7일 검증이 끝난 보류 포인트 확정
    const { data: moved, error: releaseErr } = await db.rpc("release_matured_points");
    if (releaseErr) {
      console.error("[cron/daily] release_matured_points failed:", releaseErr.message);
      return NextResponse.json({ error: { code: "release_failed", message: releaseErr.message } }, { status: 500 });
    }

    // 2) 콜백이 끊긴 스튜디오 작업 실패 처리
    const cutoff = new Date(Date.now() - STALE_JOB_MINUTES * 60_000).toISOString();
    const now = new Date().toISOString();
    const { data: staleRows, error: sweepErr } = await db
      .from("studio_jobs")
      .update({ status: "failed", error: STALE_JOB_ERROR, finished_at: now })
      .in("status", ["dispatched", "running"])
      .lt("updated_at", cutoff)
      .select("id");
    if (sweepErr) {
      console.error("[cron/daily] stale job sweep failed:", sweepErr.message);
      return NextResponse.json({ error: { code: "sweep_failed", message: sweepErr.message } }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      releasedPoints: Number(moved ?? 0),
      staleJobsFailed: staleRows?.length ?? 0,
      ranAt: now,
    });
  } catch (err) {
    console.error("[cron/daily] failed:", (err as Error).message);
    return NextResponse.json({ error: { code: "cron_failed", message: (err as Error).message } }, { status: 500 });
  }
}
