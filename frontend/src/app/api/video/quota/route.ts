/**
 * GET /api/video/quota — 로그인 회원의 완곡 영상 이번 달 남은 횟수만 가볍게 돌려준다.
 * (/api/video GET 은 작업 목록·서명 URL 까지 만들어 무겁기 때문에 한도 표시 전용.)
 * 숫자는 서버 video_quota RPC(video_plans 표)가 단일 출처다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/video/video-adapter";
import { db } from "@/lib/video/video-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  try {
    const q = await db().rpc("video_quota", { p_user: user });
    if (q.error || !q.data) {
      console.error("[api/video/quota]", q.error?.message);
      return NextResponse.json({ code: "server" }, { status: 500 });
    }
    return NextResponse.json({ quota: q.data });
  } catch (err) {
    console.error("[api/video/quota]", (err as Error).message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
}
