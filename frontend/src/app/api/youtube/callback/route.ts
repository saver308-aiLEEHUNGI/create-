/**
 * GET /api/youtube/callback — Google OAuth 콜백.
 *   state 1회용 대조(쿠키 ↔ DB, 10분) → code 교환(PKCE code_verifier) → refresh_token AES-256-GCM 암호화 저장.
 *   code·토큰은 로그에 남기지 않는다. 실패하면 /room?video=1&yt_error=... 로 돌려보낸다.
 */
import { NextResponse } from "next/server";
import { db, siteUrl } from "@/lib/video/video-server";
import { YOUTUBE_SCOPE, encryptToken, exchangeAuthCode, youtubeConfig } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const STATE_COOKIE = "yt_oauth_state";

function readCookie(req: Request, name: string): string {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

function backUrl(songId: string | null, params: Record<string, string>): string {
  const q = new URLSearchParams({ video: "1" });
  if (songId) q.set("songId", songId);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  return `${siteUrl()}/room?${q.toString()}`;
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const state = u.searchParams.get("state") ?? "";
  const code = u.searchParams.get("code") ?? "";
  const oauthError = u.searchParams.get("error") ?? "";
  if (!state || !/^[0-9a-f]{16,128}$/i.test(state)) return NextResponse.json({ code: "bad_state" }, { status: 400 });

  const s = db();
  const { data: row, error } = await s
    .from("youtube_oauth_states")
    // 1회용 — 지우면서 읽는다(같은 state 로 동시에 두 번 들어와도 한 번만 통과)
    .delete()
    .eq("state", state)
    .select("state,user_id,code_verifier,song_id,expires_at")
    .maybeSingle();
  if (error || !row) return NextResponse.json({ code: "bad_state" }, { status: 400 });
  const songId = (row.song_id as string | null) ?? null;

  const cookieState = readCookie(req, STATE_COOKIE);
  if (!cookieState || cookieState !== state) return NextResponse.json({ code: "state_mismatch" }, { status: 400 });
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
    const res = NextResponse.redirect(backUrl(songId, { yt_error: "state_expired" }));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
    return res;
  }
  if (oauthError) {
    const res = NextResponse.redirect(backUrl(songId, { yt_error: oauthError.slice(0, 40) }));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
    return res;
  }
  if (!code) {
    const res = NextResponse.redirect(backUrl(songId, { yt_error: "no_code" }));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
    return res;
  }
  const cfg = youtubeConfig();
  if (!cfg.configured) return NextResponse.json({ code: "youtube_not_configured", missing: cfg.missing }, { status: 503 });

  const ex = await exchangeAuthCode({ code, codeVerifier: String(row.code_verifier) });
  if (!ex.ok || !ex.data) {
    const res = NextResponse.redirect(backUrl(songId, { yt_error: (ex.error ?? "token_exchange").slice(0, 40) }));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
    return res;
  }

  const userId = String(row.user_id);
  const now = new Date().toISOString();
  const refresh = ex.data.refresh_token;
  let saved = false;
  // 동의 화면에서 업로드 권한을 빼고 승인했으면 '연결됨'으로 표시하지 않는다
  const scopeOk = !ex.data.scope || ex.data.scope.split(" ").includes(YOUTUBE_SCOPE);
  if (!scopeOk) {
    const res = NextResponse.redirect(backUrl(songId, { yt_error: "scope_missing" }));
    res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
    return res;
  }
  if (refresh) {
    try {
      const enc = encryptToken(refresh, userId);
      const { error: upErr } = await s.from("youtube_connections").upsert(
        {
          user_id: userId,
          scope: ex.data.scope ?? YOUTUBE_SCOPE,
          token_enc: enc.enc,
          token_iv: enc.iv,
          token_tag: enc.tag,
          status: "connected",
          connected_at: now,
          updated_at: now,
        },
        { onConflict: "user_id" },
      );
      saved = !upErr;
      if (upErr) console.error("[youtube/callback] save", upErr.message);
    } catch (e) {
      console.error("[youtube/callback] encrypt", (e as Error).name);
    }
  } else {
    // refresh_token 이 응답에 없으면 기존 연결을 유지한다(동의 화면이 이미 승인된 경우 등)
    const { data: existing } = await s.from("youtube_connections").select("user_id").eq("user_id", userId).maybeSingle();
    if (existing) {
      await s.from("youtube_connections").update({ status: "connected", updated_at: now }).eq("user_id", userId);
      saved = true;
    }
  }
  const res = NextResponse.redirect(backUrl(songId, saved ? { yt: "connected" } : { yt_error: "no_refresh_token" }));
  res.cookies.set(STATE_COOKIE, "", { path: "/api/youtube", maxAge: 0 });
  return res;
}
