/**
 * POST /api/youtube/upload-callback — Modal(kaimusic-video · upload_youtube) 업로드 결과 콜백.
 * 로그인 없이 VIDEO_SECRET HMAC 서명(x-video-ts, x-video-sig)만 검증한다.
 * payload: { upload_id, ok, video_id?, error? } → RPC youtube_upload_finish
 */
import { NextResponse } from "next/server";
import { db, verify } from "@/lib/video/video-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const body = await req.text();
  if (!verify(req.headers.get("x-video-ts"), req.headers.get("x-video-sig"), body)) return NextResponse.json({ ok: false }, { status: 401 });
  if (body.length > 200_000) return NextResponse.json({ ok: false }, { status: 413 });
  let d: { upload_id?: string; ok?: boolean; video_id?: string; error?: string; privacy_status?: string };
  try {
    d = JSON.parse(body) as typeof d;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!d.upload_id || !/^[0-9a-f-]{36}$/i.test(d.upload_id)) return NextResponse.json({ ok: false }, { status: 400 });
  const { error } = await db().rpc("youtube_upload_finish", {
    p_upload: d.upload_id,
    p_ok: d.ok === true,
    p_video_id: typeof d.video_id === "string" ? d.video_id : null,
    p_error: d.ok === true ? null : (d.error ?? "server"),
    p_privacy: typeof d.privacy_status === "string" ? d.privacy_status : null, // 유튜브가 실제로 적용한 공개 범위
  });
  if (error) console.error("[youtube/upload-callback]", error.message);
  return NextResponse.json({ ok: !error }, { status: error ? 500 : 200 });
}
