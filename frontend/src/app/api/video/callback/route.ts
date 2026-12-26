/**
 * /api/video/callback — Modal(kaimusic-video) 렌더·검증 서버가 결과를 알려주는 곳.
 * 로그인 쿠키/Bearer 는 없다. 대신 VIDEO_SECRET 으로 만든 HMAC 서명(x-video-ts, x-video-sig)을 검증한다.
 */
import { NextResponse } from "next/server";
import { db, verify } from "@/lib/video/video-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const body = await req.text();
  if (!verify(req.headers.get("x-video-ts"), req.headers.get("x-video-sig"), body)) return NextResponse.json({ ok: false }, { status: 401 });
  if (body.length > 4_000_000) return NextResponse.json({ ok: false }, { status: 413 });
  let d: { job_id?: string; ok?: boolean; result?: unknown; error?: string; type?: string };
  try {
    d = JSON.parse(body) as typeof d;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!d.job_id || !/^[0-9a-f-]{36}$/i.test(d.job_id)) return NextResponse.json({ ok: false }, { status: 400 });
  const { error } = await db().rpc("video_finish", {
    p_job: d.job_id,
    p_ok: d.ok === true,
    p_result: d.result ?? null,
    p_error: d.ok === true ? null : (d.error ?? "server"),
  });
  if (error) console.error("[api/video/callback]", error.message);
  return NextResponse.json({ ok: !error }, { status: error ? 500 : 200 });
}
