/**
 * DELETE /api/youtube/disconnect — 유튜브 연결 해제.
 *   Google revoke API 를 즉시 호출하고(가능하면), youtube_connections · youtube_uploads · oauth_states 행을 삭제한다.
 *   (YouTube API Services 약관: 철회 즉시 revoke · 관련 데이터 7일 내 삭제 → 여기서는 즉시 삭제)
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/video/video-adapter";
import { db } from "@/lib/video/video-server";
import { decryptToken, revokeGoogleToken } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function DELETE(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const s = db();
  let revoked = false;
  const { data: conn } = await s
    .from("youtube_connections")
    .select("token_enc,token_iv,token_tag")
    .eq("user_id", user)
    .maybeSingle();
  if (conn) {
    const token = decryptToken(conn as { token_enc: string; token_iv: string; token_tag: string }, user);
    if (token) revoked = await revokeGoogleToken(token);
  }
  const [d1, d2, d3] = await Promise.all([
    s.from("youtube_connections").delete().eq("user_id", user),
    s.from("youtube_uploads").delete().eq("user_id", user),
    s.from("youtube_oauth_states").delete().eq("user_id", user),
  ]);
  if (d1.error || d2.error || d3.error) {
    console.error("[youtube/disconnect]", d1.error?.message, d2.error?.message, d3.error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, revoked, had_connection: Boolean(conn) });
}
