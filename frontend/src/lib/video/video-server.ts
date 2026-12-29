/**
 * 완곡 가사 영상 서버 전용 도우미 — Supabase(service role), Cloudflare R2, Modal 서버 서명 통신.
 * 비밀값(VIDEO_SECRET 등)은 서버 환경변수에서만 읽고 화면·로그에 내보내지 않는다.
 * R2 저장 키 접두사는 videos/ 이며 수명주기(TTL) 30일 정책과 video_jobs.expires_at 을 함께 쓴다.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const read = (k: string): string => (process.env[k] ?? "").trim();
const env = (k: string): string => {
  const v = read(k);
  if (!v) throw new Error(`환경변수 ${k} 없음`);
  return v;
};

let cached: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!cached) {
    cached = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cached;
}

function r2(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: env("R2_ACCESS_KEY_ID"), secretAccessKey: env("R2_SECRET_ACCESS_KEY") },
  });
}

export const VIDEO_PREFIX = "videos/";
export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024; // 경로 ②③ 원본 영상 상한 500MB
export const MAX_COVER_UPLOAD_BYTES = 15 * 1024 * 1024; // 커버 이미지 상한 15MB
export const VIDEO_TTL_DAYS = 30; // R2 videos/ 30일 보관
export const YOUTUBE_DAILY_CAP = 80; // 전역 소프트 캡 — 기본 쿼터 100곡의 80%
export const UPLOAD_URL_EXPIRES = 900;

// 배경 80종 ID(8 카테고리 × 10종 · 예전 gradient1~4 포함) — 정본은 video-backgrounds.ts
import { VIDEO_BACKGROUND_IDS } from "@/lib/video/video-backgrounds";
export const GRADIENTS = VIDEO_BACKGROUND_IDS;
export const FONTS = ["pretendard", "myeongjo"] as const;

export const siteUrl = (): string =>
  (read("VIDEO_SITE_URL") || read("SCORE_SITE_URL") || read("NEXT_PUBLIC_SITE_URL") || "http://localhost:3000").replace(/\/$/, "");

// ------------------------------------------------------------------ HMAC 서명 ----
export const sign = (ts: string, body: string) => createHmac("sha256", env("VIDEO_SECRET")).update(`${ts}.${body}`).digest("hex");

export function verify(ts: string | null, sig: string | null, body: string): boolean {
  if (!ts || !sig || !/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const a = Buffer.from(sign(ts, body));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 원본 영상 업로드용 단명 토큰 — 발급한 회원·키만 제출할 수 있게 묶는다 */
export function uploadToken(key: string, userId: string, expSec = Math.floor(Date.now() / 1000) + 3600): string {
  const sig = createHmac("sha256", env("VIDEO_SECRET")).update(`upload|${userId}|${key}|${expSec}`).digest("hex");
  return `${expSec}.${sig}`;
}

export function verifyUploadToken(token: string, key: string, userId: string): boolean {
  const [expRaw, sig] = String(token ?? "").split(".");
  const exp = Number(expRaw);
  if (!exp || !sig || Date.now() / 1000 > exp) return false;
  const expect = createHmac("sha256", env("VIDEO_SECRET")).update(`upload|${userId}|${key}|${exp}`).digest("hex");
  const a = Buffer.from(expect);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ------------------------------------------------------------------ R2 키·URL ----
export function videoKeys(jobId: string) {
  return { mp4Key: `${VIDEO_PREFIX}${jobId}/video.mp4`, thumbKey: `${VIDEO_PREFIX}${jobId}/thumb.jpg` };
}

export function makeUploadKey(ext: string): string {
  return `${VIDEO_PREFIX}uploads/${randomUUID()}.${ext.toLowerCase()}`;
}

export async function presignPutVideo(key: string, contentType: string, expiresIn = UPLOAD_URL_EXPIRES): Promise<string> {
  return getSignedUrl(r2(), new PutObjectCommand({ Bucket: env("R2_BUCKET"), Key: key, ContentType: contentType }), { expiresIn });
}

/** 브라우저 업로드용 — 신고한 크기·형식을 서명에 묶는다. 다르게 올리면 R2 가 거절한다. */
export async function presignBrowserUpload(key: string, contentType: string, bytes: number, expiresIn = UPLOAD_URL_EXPIRES): Promise<string> {
  const cmd = new PutObjectCommand({ Bucket: env("R2_BUCKET"), Key: key, ContentType: contentType, ContentLength: bytes });
  return getSignedUrl(r2(), cmd, { expiresIn, signableHeaders: new Set(["content-type"]) });
}

export async function presignGetVideo(
  key: string,
  expiresIn = 3600,
  opts: { disposition?: string; contentType?: string; cacheControl?: string } = {},
): Promise<string> {
  const cmd = new GetObjectCommand({
    Bucket: env("R2_BUCKET"),
    Key: key,
    ...(opts.disposition ? { ResponseContentDisposition: opts.disposition } : {}),
    ...(opts.contentType ? { ResponseContentType: opts.contentType } : {}),
    ...(opts.cacheControl ? { ResponseCacheControl: opts.cacheControl } : {}),
  });
  return getSignedUrl(r2(), cmd, { expiresIn });
}

export async function headVideo(key: string): Promise<{ exists: boolean; size: number | null; type: string | null }> {
  try {
    const h = await r2().send(new HeadObjectCommand({ Bucket: env("R2_BUCKET"), Key: key }));
    return { exists: true, size: h.ContentLength ?? null, type: h.ContentType ?? null };
  } catch {
    return { exists: false, size: null, type: null };
  }
}

export async function deleteVideoObject(key: string): Promise<void> {
  await r2().send(new DeleteObjectCommand({ Bucket: env("R2_BUCKET"), Key: key }));
}

/** 내려받기용 파일명 — 한글 제목을 그대로 쓰되 헤더 삽입 문자는 지운다 */
export function downloadDisposition(title: string): string {
  const clean = (title || "K-AI MUSIC").replace(/[\r\n"\\]/g, " ").trim().slice(0, 80);
  return `attachment; filename*=UTF-8''${encodeURIComponent(`${clean} - K-AI MUSIC 완곡 가사 영상.mp4`)}`;
}

// ------------------------------------------------------------- Modal 서명 호출 ----
async function callModalSigned(url: string, payload: unknown, timeoutMs: number): Promise<void> {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await fetch(url, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-video-ts": ts, "x-video-sig": sign(ts, body) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`Modal 응답 ${r.status}`);
}

/** 렌더 접수(비동기) — Modal 이 다 만들면 /api/video/callback 으로 서명해 알려준다 */
export async function startVideoRender(payload: unknown): Promise<void> {
  await callModalSigned(env("VIDEO_ENGINE_URL"), payload, 25_000);
}

/** 경로 ③ 완성본 검증 접수(비동기) — 결과는 /api/video/callback 으로 */
export async function startVideoProbe(payload: unknown): Promise<void> {
  const url = read("VIDEO_PROBE_URL") || read("VIDEO_ENGINE_URL").replace(/-submit(?=\.)/, "-probesubmit");
  await callModalSigned(url, payload, 25_000);
}

/** 유튜브 업로드 접수(비동기) — 결과는 /api/youtube/upload-callback 으로 */
export async function startYoutubeUpload(payload: unknown): Promise<void> {
  await callModalSigned(env("VIDEO_UPLOAD_URL"), payload, 25_000);
}

export function isVideoConfigured(): boolean {
  return Boolean(read("VIDEO_SECRET") && read("VIDEO_ENGINE_URL"));
}
