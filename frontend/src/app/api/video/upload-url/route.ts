/**
 * POST /api/video/upload-url — 브라우저가 R2 로 직접 PUT(presigned) 하기 위한 단명 업로드 주소 발급.
 *   kind: 'bg_video' (경로 ② 배경 영상) · 'complete' (경로 ③ 완성본 MP4) · 'cover' (경로 ① 커버 이미지)
 * Vercel 4.5MB 본문 제한을 우회한다(영상 최대 500MB · 커버 15MB). 확장자·MIME 화이트리스트 검증.
 * 발급한 key 에는 uploadToken(회원·키 묶음 HMAC)이 붙어, 제출 때 다른 회원의 키를 쓸 수 없다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/video/video-adapter";
import {
  MAX_COVER_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  UPLOAD_URL_EXPIRES,
  makeUploadKey,
  presignPutVideo,
  uploadToken,
} from "@/lib/video/video-server";
import { mimeForCoverName, mimeForVideoName } from "@/lib/video/video-lyrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 4_000) return NextResponse.json({ code: "too_big_request" }, { status: 413 });
  let b: { kind?: string; filename?: string; size?: number } | null = null;
  try {
    b = JSON.parse(raw) as { kind?: string; filename?: string; size?: number };
  } catch {
    b = null;
  }
  if (!b || typeof b.filename !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const kind = b.kind === "bg_video" || b.kind === "complete" || b.kind === "cover" ? b.kind : null;
  if (!kind) return NextResponse.json({ code: "bad_kind" }, { status: 400 });

  let mime: string | null = null;
  if (kind === "cover") {
    mime = mimeForCoverName(b.filename);
    if (!mime) return NextResponse.json({ code: "bad_type", message: "커버 이미지는 JPG·PNG·WEBP 만 가능합니다." }, { status: 415 });
    if (typeof b.size === "number" && b.size > MAX_COVER_UPLOAD_BYTES) return NextResponse.json({ code: "too_big" }, { status: 413 });
  } else {
    mime = mimeForVideoName(b.filename);
    const ext = (b.filename.split(".").pop() ?? "").toLowerCase();
    if (!mime || (kind === "complete" && ext === "webm")) {
      return NextResponse.json(
        { code: "bad_type", message: kind === "complete" ? "완성본은 MP4·MOV 만 가능합니다." : "영상은 MP4·MOV·WEBM 만 가능합니다." },
        { status: 415 },
      );
    }
    if (typeof b.size === "number" && b.size > MAX_VIDEO_UPLOAD_BYTES) return NextResponse.json({ code: "too_big" }, { status: 413 });
  }

  const ext = (b.filename.split(".").pop() ?? "").toLowerCase().slice(0, 5);
  const key = makeUploadKey(ext);
  try {
    const url = await presignPutVideo(key, mime, UPLOAD_URL_EXPIRES);
    const token = uploadToken(key, user);
    return NextResponse.json({
      ok: true,
      key,
      url,
      token,
      contentType: mime,
      max_bytes: kind === "cover" ? MAX_COVER_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES,
      expires_in: UPLOAD_URL_EXPIRES,
    });
  } catch (e) {
    console.error("[api/video/upload-url]", (e as Error).message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
}
