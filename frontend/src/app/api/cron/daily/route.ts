import { NextResponse } from "next/server";
import { env, isDemoMode, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { serverFail } from "@/lib/http";
import { deleteVideoObject } from "@/lib/video/video-server";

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
      return serverFail("release_failed", releaseErr);
    }

    // 2) 콜백이 끊긴 스튜디오 작업 실패 처리
    const cutoff = new Date(Date.now() - STALE_JOB_MINUTES * 60_000).toISOString();
    const now = new Date().toISOString();
    const { data: staleRows, error: sweepErr } = await db
      .from("studio_jobs")
      .update({ status: "failed", error: STALE_JOB_ERROR, finished_at: now })
      .in("status", ["queued", "dispatched", "running"])
      .lt("updated_at", cutoff)
      .select("id");
    if (sweepErr) {
      console.error("[cron/daily] stale job sweep failed:", sweepErr.message);
      return serverFail("sweep_failed", sweepErr);
    }

    // 3) 30분 넘게 끝나지 않은 완곡 가사 영상 작업 정리 — 실패 처리 + 횟수 반환(video_sweep_all)
    let videoSwept = 0;
    const vs = await db.rpc("video_sweep_all");
    if (vs.error) {
      console.error("[cron/daily] video_sweep_all failed:", vs.error.message);
    } else {
      videoSwept = Number(vs.data ?? 0);
    }

    // 4) R2 videos/ 30일 보관 만료분 정리 — expires_at 이 지난 완곡 영상 파일(MP4·썸네일) 삭제
    let videoFilesExpired = 0;
    try {
      const { data: expiredRows } = await db
        .from("video_jobs")
        .select("id,result")
        .eq("status", "done")
        .lt("expires_at", now)
        .not("result", "is", null)
        .limit(200);
      for (const row of (expiredRows ?? []) as Array<{ id: string; result: { mp4_key?: string; thumb_key?: string } | null }>) {
        const r = row.result ?? {};
        let touched = false;
        for (const key of [r.mp4_key, r.thumb_key]) {
          if (key && key.startsWith("videos/")) {
            try {
              await deleteVideoObject(key);
              touched = true;
            } catch (e) {
              console.error("[cron/daily] delete video object", (e as Error).name);
            }
          }
        }
        if (touched) {
          const nextResult = { ...r, mp4_key: null, thumb_key: null, expired: true };
          await db.from("video_jobs").update({ result: nextResult }).eq("id", row.id);
          videoFilesExpired += 1;
        }
      }
    } catch (e) {
      console.error("[cron/daily] video expiry sweep", (e as Error).name);
    }

    // 5) YouTube API 데이터 30일 보관 제한 — 30일 지난 업로드 기록(video_id·상태) 폐기 (Developer Policies III.E.4)
    let youtubeUploadsPurged = 0;
    try {
      const cutoff30 = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
      const { data: purged } = await db.from("youtube_uploads").delete().lt("created_at", cutoff30).select("id");
      youtubeUploadsPurged = purged?.length ?? 0;
    } catch (e) {
      console.error("[cron/daily] youtube purge", (e as Error).name);
    }

    return NextResponse.json({
      ok: true,
      releasedPoints: Number(moved ?? 0),
      staleJobsFailed: staleRows?.length ?? 0,
      videoSwept,
      videoFilesExpired,
      youtubeUploadsPurged,
      ranAt: now,
    });
  } catch (err) {
    console.error("[cron/daily] failed:", (err as Error).message);
    return serverFail("cron_failed", err);
  }
}
