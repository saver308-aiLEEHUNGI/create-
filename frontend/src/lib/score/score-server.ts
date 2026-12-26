/**
 * 악보 기능 서버 전용 도우미 — Supabase(service role), Cloudflare R2, Modal 서버 서명 통신.
 * 비밀값(SCORE_SECRET 등)은 서버 환경변수에서만 읽고 화면·로그에 내보내지 않는다.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ScoreJson } from "./score-model";

const env = (k: string): string => {
  const v = (process.env[k] ?? "").trim();
  if (!v) throw new Error(`환경변수 ${k} 없음`);
  return v;
};

let cached: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!cached) cached = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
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

export const TYPE = { pdf: "application/pdf", xml: "application/vnd.recordare.musicxml+xml" } as const;
export const FILES = {
  melody_pdf: ["멜로디 악보.pdf", "pdf"],
  melody_xml: ["멜로디 악보 (수정용).musicxml", "xml"],
  satb_pdf: ["혼성 4부.pdf", "pdf"],
  satb_xml: ["혼성 4부 (수정용).musicxml", "xml"],
} as const;
export type FileKey = keyof typeof FILES;
export const FILE_KEYS = Object.keys(FILES) as FileKey[];
/** 원본 초안은 scores/{job}/{k}, 수정본은 scores/{job}/{rev}/{k}. 수정본이 원본 파일을 덮어쓰지 않는다. */
export const fileKey = (job: string, k: FileKey, rev?: string | null) => (rev ? `scores/${job}/${rev}/${k}` : `scores/${job}/${k}`);

export const sign = (ts: string, body: string) => createHmac("sha256", env("SCORE_SECRET")).update(`${ts}.${body}`).digest("hex");

export function verify(ts: string | null, sig: string | null, body: string): boolean {
  if (!ts || !sig || !/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const a = Buffer.from(sign(ts, body));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function downloadUrl(job: string, k: FileKey, title: string, rev?: string | null) {
  const name = encodeURIComponent(`${title} - ${FILES[k][0]}`);
  return getSignedUrl(
    r2(),
    new GetObjectCommand({
      Bucket: env("R2_BUCKET"),
      Key: fileKey(job, k, rev),
      ResponseContentDisposition: `attachment; filename*=UTF-8''${name}`,
      ResponseCacheControl: "no-store",
    }),
    { expiresIn: 3600 },
  );
}

export async function allFiles(job: string, keys: string[], title: string, rev?: string | null): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const k of keys) {
    if ((FILE_KEYS as string[]).includes(k)) out[k] = await downloadUrl(job, k as FileKey, title, rev);
  }
  return out;
}

export async function objectExists(key: string): Promise<{ exists: boolean; size: number | null; type: string | null }> {
  try {
    const h = await r2().send(new HeadObjectCommand({ Bucket: env("R2_BUCKET"), Key: key }));
    return { exists: true, size: h.ContentLength ?? null, type: h.ContentType ?? null };
  } catch {
    return { exists: false, size: null, type: null };
  }
}

/** 더 이상 쓰지 않는 수정본 파일을 지운다. 실패해도 저장 결과에는 영향이 없다. */
export async function deleteRevision(job: string, rev: string): Promise<void> {
  await Promise.allSettled(FILE_KEYS.map((k) => r2().send(new DeleteObjectCommand({ Bucket: env("R2_BUCKET"), Key: fileKey(job, k, rev) }))));
}

export interface StartJobInput {
  id: string;
  audioKey: string;
  title: string;
  lyrics: string;
  options: { satb: boolean; feel?: string; bpm?: number };
}

/** 새 악보 작업을 Modal submit 엔드포인트로 넘긴다 (비동기: Modal 이 만들어 callback 으로 알려준다) */
export async function startJob(job: StartJobInput) {
  const s3 = r2();
  const Bucket = env("R2_BUCKET");
  const keys = FILE_KEYS.filter((k) => job.options.satb || k.startsWith("melody"));
  const upload_urls = Object.fromEntries(
    await Promise.all(
      keys.map(async (k) => [
        k,
        await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: fileKey(job.id, k), ContentType: TYPE[FILES[k][1]] }), { expiresIn: 3600 }),
      ]),
    ),
  );
  const body = JSON.stringify({
    job_id: job.id,
    title: job.title,
    lyrics: job.lyrics,
    options: job.options,
    upload_urls,
    audio_url: await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: job.audioKey }), { expiresIn: 3600 }),
    callback_url: `${env("SCORE_SITE_URL")}/api/score/callback`,
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await fetch(env("SCORE_ENGINE_URL"), {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-score-ts": ts, "x-score-sig": sign(ts, body) },
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`악보 서버 응답 ${r.status}`);
}

function renderUrl(): string {
  const explicit = (process.env.SCORE_RENDER_URL ?? "").trim();
  if (explicit) return explicit;
  return env("SCORE_ENGINE_URL").replace(/-submit(?=\.)/, "-render");
}

/**
 * 편집한 score_json 을 Modal render 엔드포인트(동기)로 보내 MusicXML·PDF 를 다시 만들어 R2 의 rev 폴더에 올린다.
 * (rev 가 null 이면 원본 자리. 예전 방식으로 덮어써진 원본을 복구할 때만 쓴다)
 * 결과 파일이 실제로 R2 에 있는지 HEAD 로 확인한다.
 */
export async function renderScore(jobId: string, score: ScoreJson, title: string, rev: string | null): Promise<{ ok: boolean; seconds?: number; files: FileKey[]; error?: string }> {
  const s3 = r2();
  const Bucket = env("R2_BUCKET");
  const keys = FILE_KEYS.filter((k) => (score.satb ? true : k.startsWith("melody")));
  const upload_urls = Object.fromEntries(
    await Promise.all(
      keys.map(async (k) => [
        k,
        await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: fileKey(jobId, k, rev), ContentType: TYPE[FILES[k][1]] }), { expiresIn: 900 }),
      ]),
    ),
  );
  const body = JSON.stringify({ job_id: jobId, title, score_json: score, upload_urls });
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await fetch(renderUrl(), {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-score-ts": ts, "x-score-sig": sign(ts, body) },
    signal: AbortSignal.timeout(45_000), // 함수 한도(60초)보다 먼저 끝나야 한다
  }).catch((e) => {
    console.error("[score/render] fetch", (e as Error).message);
    return null;
  });
  if (!r || !r.ok) return { ok: false, files: [], error: r ? `http_${r.status}` : "network" };
  const d = (await r.json().catch(() => null)) as { ok?: boolean; seconds?: number; files?: string[]; error?: string } | null;
  if (!d?.ok) return { ok: false, files: [], error: d?.error ?? "render_failed" };
  const uploaded = (d.files ?? []).filter((k): k is FileKey => (FILE_KEYS as string[]).includes(k));
  // 업로드 확인 — 요청한 키가 모두 R2 에 있는지
  const checks = await Promise.all(keys.map(async (k) => ({ k, h: await objectExists(fileKey(jobId, k, rev)) })));
  const missing = checks.filter((c) => !c.h.exists || !c.h.size).map((c) => c.k);
  if (missing.length) return { ok: false, files: [], error: "missing_upload" };
  return { ok: true, seconds: d.seconds, files: uploaded.length ? uploaded : keys };
}
