/**
 * GET /api/youtube/connect — 본인 YouTube 채널 연결 시작 (Google OAuth 2.0 · PKCE S256 · state)
 *   Authorization: Bearer 로 로그인한 회원만. 응답 JSON { configured, url?, missing? } 를 받아 화면이 Google 동의 화면으로 이동한다.
 *   state·code_verifier 는 DB(youtube_oauth_states, 10분 만료·1회용)와 HttpOnly 쿠키에 함께 저장해 콜백에서 대조한다.
 *   환경변수(YOUTUBE_CLIENT_ID 등)가 없으면 가짜 연결을 만들지 않고 configured:false 와 부족한 이름을 돌려준다.
 */
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getUserId, UUID_RE } from "@/lib/video/video-adapter";
import { db } from "@/lib/video/video-server";
import { YOUTUBE_SCOPE, buildGoogleAuthUrl, pkcePair, youtubeConfig } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const STATE_COOKIE = "yt_oauth_state";

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const cfg = youtubeConfig();
  const songIdRaw = new URL(req.url).searchParams.get("songId");
  const songId = songIdRaw && UUID_RE.test(songIdRaw) ? songIdRaw : null;

  if (!cfg.configured) {
    return NextResponse.json({
      configured: false,
      missing: cfg.missing,
      expected_redirect_uri: cfg.expectedRedirectUri,
      scope: YOUTUBE_SCOPE,
      message: "Google OAuth 설정이 아직 없어 YouTube 연결을 시작할 수 없습니다.",
    });
  }

  const state = randomBytes(32).toString("hex");
  const { verifier, challenge } = pkcePair();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  // 오래된 state 정리 후 1회용 state 저장
  const s = db();
  await s.from("youtube_oauth_states").delete().eq("user_id", user).lt("expires_at", new Date().toISOString());
  const { error } = await s.from("youtube_oauth_states").insert({
    state,
    user_id: user,
    code_verifier: verifier,
    song_id: songId,
    expires_at: expiresAt,
  });
  if (error) {
    console.error("[youtube/connect] state save", error.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const url = buildGoogleAuthUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, state, codeChallenge: challenge });
  const res = NextResponse.json({ configured: true, url, scope: YOUTUBE_SCOPE, redirect_uri: cfg.redirectUri });
  res.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/youtube",
    maxAge: 600,
  });
  return res;
}
