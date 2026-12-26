/**
 * GET /api/youtube/status — 유튜브 연결 상태·설정 필요 여부·오늘 전역 사용량·최근 업로드 기록.
 * 토큰(암호문 포함)은 절대 내보내지 않는다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/video/video-adapter";
import { YOUTUBE_DAILY_CAP, db } from "@/lib/video/video-server";
import { kstDayStartIso, youtubeConfig } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const cfg = youtubeConfig();
  const s = db();
  const [conn, uploads, gToday] = await Promise.all([
    s.from("youtube_connections").select("status,connected_at,updated_at").eq("user_id", user).maybeSingle(),
    s
      .from("youtube_uploads")
      .select("id,job_id,video_id,privacy_status,title,status,error_code,created_at,finished_at")
      .eq("user_id", user)
      .order("created_at", { ascending: false })
      .limit(20),
    s
      .from("youtube_uploads")
      .select("id", { count: "exact", head: true })
      .gte("created_at", kstDayStartIso())
      .in("status", ["pending", "uploading", "done"]),
  ]);
  return NextResponse.json({
    configured: cfg.configured,
    missing: cfg.missing,
    expected_redirect_uri: cfg.expectedRedirectUri,
    redirect_uri: cfg.redirectUri || null,
    connected: conn.data?.status === "connected",
    status: conn.data?.status ?? null,
    connected_at: conn.data?.connected_at ?? null,
    daily_cap: YOUTUBE_DAILY_CAP,
    daily_used_today: gToday.count ?? 0,
    uploads: uploads.data ?? [],
  });
}
