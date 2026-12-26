/**
 * POST /api/youtube/upload — 완성된 완곡 영상을 회원 본인 YouTube 채널에 업로드(비동기).
 *   1) OAuth 설정·연결 확인 → refresh_token 복호화 → access_token(1시간) 발급
 *   2) RPC youtube_upload_claim — 권한(요금제)·중복·회원 하루 3회·전역 하루 80곡 소프트 캡 원자 확인
 *   3) Modal ytsubmit 에 단명 access_token 만 서명 전달 → videos.insert(resumable · categoryId 10 ·
 *      privacyStatus=회원 선택값(기본 private) · selfDeclaredMadeForKids=false · containsSyntheticMedia=true)
 *   4) 결과는 Modal → /api/youtube/upload-callback 서명 콜백으로 youtube_uploads 에 기록
 * 토큰은 로그·응답에 남기지 않는다.
 */
import { NextResponse } from "next/server";
import { getUserId, UUID_RE } from "@/lib/video/video-adapter";
import { db, presignGetVideo, siteUrl, startYoutubeUpload } from "@/lib/video/video-server";
import { clipYoutubeDescription, defaultYoutubeDescription, defaultYoutubeTitle, parseTags } from "@/lib/video/video-lyrics";
import { decryptToken, refreshAccessToken, youtubeConfig } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEFAULT_TAGS = ["AI음악", "가사영상", "AIMusic", "KAI_MUSIC"];

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 30_000) return NextResponse.json({ code: "too_big_request" }, { status: 413 });
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    b = null;
  }
  if (!b || typeof b.jobId !== "string" || !UUID_RE.test(b.jobId)) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  if (b.consent !== true) return NextResponse.json({ code: "need_consent" }, { status: 409 });
  if (b.synthetic === false) return NextResponse.json({ code: "need_synthetic" }, { status: 409 });
  const privacy = b.privacyStatus === "unlisted" || b.privacyStatus === "public" ? b.privacyStatus : "private";

  const cfg = youtubeConfig();
  if (!cfg.configured) {
    return NextResponse.json(
      { code: "youtube_not_configured", missing: cfg.missing, expected_redirect_uri: cfg.expectedRedirectUri },
      { status: 503 },
    );
  }
  const s = db();
  const { data: conn, error: connErr } = await s
    .from("youtube_connections")
    .select("status,token_enc,token_iv,token_tag")
    .eq("user_id", user)
    .maybeSingle();
  if (connErr) return NextResponse.json({ code: "server" }, { status: 500 });
  if (!conn || conn.status === "revoked") return NextResponse.json({ code: "not_connected" }, { status: 409 });
  if (conn.status === "reauth_required") return NextResponse.json({ code: "reauth_required" }, { status: 409 });

  const refreshToken = decryptToken(conn as { token_enc: string; token_iv: string; token_tag: string }, user);
  if (!refreshToken) {
    await s.from("youtube_connections").update({ status: "reauth_required", updated_at: new Date().toISOString() }).eq("user_id", user);
    return NextResponse.json({ code: "reauth_required" }, { status: 409 });
  }
  const tok = await refreshAccessToken(refreshToken);
  if (!tok.ok || !tok.accessToken) {
    if (tok.error === "invalid_grant" || tok.error === "unauthorized_client") {
      await s.from("youtube_connections").update({ status: "reauth_required", updated_at: new Date().toISOString() }).eq("user_id", user);
      return NextResponse.json({ code: "reauth_required" }, { status: 409 });
    }
    console.error("[youtube/upload] token refresh", tok.error);
    return NextResponse.json({ code: "auth" }, { status: 502 });
  }

  const { data: job, error: jobErr } = await s
    .from("video_jobs")
    .select("id,title,artist,lyrics,status,result,user_id")
    .eq("id", b.jobId)
    .eq("user_id", user)
    .maybeSingle();
  if (jobErr) return NextResponse.json({ code: "server" }, { status: 500 });
  const j = job as unknown as { id: string; title: string; artist: string; lyrics: string; status: string; result: { mp4_key?: string; thumb_key?: string } | null } | null;
  if (!j || j.status !== "done" || !j.result?.mp4_key) return NextResponse.json({ code: "not_ready" }, { status: 409 });

  const title = (typeof b.title === "string" && b.title.trim() ? b.title.trim() : defaultYoutubeTitle(j.title, j.artist)).slice(0, 100);
  const description = clipYoutubeDescription(typeof b.description === "string" && b.description.trim() ? b.description.trim() : defaultYoutubeDescription(j.title, j.artist, j.lyrics));
  const tagsRaw = Array.isArray(b.tags) ? (b.tags as unknown[]).map(String).join(",") : typeof b.tags === "string" ? b.tags : "";
  const tags = parseTags(tagsRaw);
  const finalTags = tags.length ? tags : DEFAULT_TAGS;

  const { data: claim, error: claimErr } = await s.rpc("youtube_upload_claim", {
    p_user: user,
    p_job: b.jobId,
    p_privacy: privacy,
    p_title: title,
  });
  if (claimErr || !claim) {
    console.error("[youtube/upload] claim", claimErr?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const c = claim as { ok: boolean; code?: string; upload_id?: string };
  if (!c.ok || !c.upload_id) {
    const status = c.code === "youtube_not_allowed" ? 403 : c.code === "too_soon" || c.code === "too_many" || c.code === "youtube_quota" ? 429 : 409;
    return NextResponse.json({ code: c.code ?? "server" }, { status });
  }
  const uploadId = c.upload_id;

  try {
    await startYoutubeUpload({
      upload_id: uploadId,
      video_url: await presignGetVideo(j.result.mp4_key, 7200),
      ...(j.result.thumb_key ? { thumb_url: await presignGetVideo(j.result.thumb_key, 7200) } : {}),
      title,
      description,
      tags: finalTags,
      privacy_status: privacy,
      category_id: "10", // Music
      contains_synthetic_media: true, // AI 생성 음악 고지 — 항상 true
      made_for_kids: b.madeForKids === true, // 회원이 화면에서 직접 고른 값
      access_token: tok.accessToken,
      callback_url: `${siteUrl()}/api/youtube/upload-callback`,
    });
    await s.rpc("youtube_upload_mark", { p_upload: uploadId, p_status: "uploading" });
  } catch (e) {
    console.error("[youtube/upload] start", (e as Error).message);
    // 응답만 늦은 경우엔 이미 올라가고 있을 수 있다 — 실패로 닫으면 두 번 올리게 된다. 콜백 또는 30분 정리에 맡긴다.
    if ((e as Error).name === "TimeoutError") return NextResponse.json({ ok: true, upload_id: uploadId, privacy_status: privacy });
    await s.rpc("youtube_upload_finish", { p_upload: uploadId, p_ok: false, p_video_id: null, p_error: "server" });
    return NextResponse.json({ code: "server" }, { status: 502 });
  }
  return NextResponse.json({ ok: true, upload_id: uploadId, privacy_status: privacy });
}
