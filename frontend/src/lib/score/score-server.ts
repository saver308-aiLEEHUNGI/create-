/**
 * 악보 기능 서버 전용 도우미 — Supabase(service role), Cloudflare R2, Modal 서버 서명 통신.
 * 비밀값(SCORE_SECRET 등)은 서버 환경변수에서만 읽고 화면·로그에 내보내지 않는다.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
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

export const TYPE = { pdf: "application/pdf", xml: "application/vnd.recordare.musicxml+xml", midi: "audio/midi", mp3: "audio/mpeg" } as const;
export const FILES = {
  melody_pdf: ["멜로디 악보.pdf", "pdf"],
  melody_xml: ["멜로디 악보 (수정용).musicxml", "xml"],
  satb_pdf: ["혼성 4부.pdf", "pdf"],
  satb_xml: ["혼성 4부 (수정용).musicxml", "xml"],
  duet_pdf: ["2부 (S+A).pdf", "pdf"],
  duet_xml: ["2부 (S+A) (수정용).musicxml", "xml"],
  duet_midi: ["2부 (S+A) MIDI.mid", "midi"],
  duet_S_focus_mp3: ["2부 소프라노 파트 강조.mp3", "mp3"],
  duet_A_focus_mp3: ["2부 알토 파트 강조.mp3", "mp3"],
  duet_S_minus_mp3: ["2부 소프라노 빼고 MR.mp3", "mp3"],
  duet_A_minus_mp3: ["2부 알토 빼고 MR.mp3", "mp3"],
  chord_sheet_pdf: ["가사·코드 요약 악보.pdf", "pdf"],
  midi: ["멜로디 MIDI.mid", "midi"],
  verify_mp3: ["L-R 검산 음원 (L=악보·R=보컬).mp3", "mp3"],
  vocal_mp3: ["보컬 스템.mp3", "mp3"],
  inst_mp3: ["반주 스템.mp3", "mp3"],
  satb_S_focus_mp3: ["소프라노 파트 강조.mp3", "mp3"],
  satb_A_focus_mp3: ["알토 파트 강조.mp3", "mp3"],
  satb_T_focus_mp3: ["테너 파트 강조.mp3", "mp3"],
  satb_B_focus_mp3: ["베이스 파트 강조.mp3", "mp3"],
  satb_S_minus_mp3: ["소프라노 빼고 MR.mp3", "mp3"],
  satb_A_minus_mp3: ["알토 빼고 MR.mp3", "mp3"],
  satb_T_minus_mp3: ["테너 빼고 MR.mp3", "mp3"],
  satb_B_minus_mp3: ["베이스 빼고 MR.mp3", "mp3"],
} as const;
export type FileKey = keyof typeof FILES;
export const FILE_KEYS = Object.keys(FILES) as FileKey[];
/** 원본 음원에서 한 번만 만드는 파일(편집 저장 때 다시 그리는 폴더가 아니라 제자리 파일을 항상 가리킨다) */
export const STATIC_KEYS: FileKey[] = ["vocal_mp3", "inst_mp3"];
/** 혼성 4부 파트 연습 MP3 8종(내 파트 강조·빼고 MR) — 수정본 저장 때도 수정된 악보로 다시 만든다 */
export const SATB_PRACTICE_KEYS: FileKey[] = ["satb_S_focus_mp3", "satb_A_focus_mp3", "satb_T_focus_mp3", "satb_B_focus_mp3", "satb_S_minus_mp3", "satb_A_minus_mp3", "satb_T_minus_mp3", "satb_B_minus_mp3"];
/** 2부(S+A) 파트 연습 MP3 4종 */
export const DUET_PRACTICE_KEYS: FileKey[] = ["duet_S_focus_mp3", "duet_A_focus_mp3", "duet_S_minus_mp3", "duet_A_minus_mp3"];
/** 편집 저장(PUT) 때 다시 만드는 파일 — 파트 연습 MP3(12종/16종)도 수정본 기준으로 다시 그린다(최초 초안 음원에 머물지 않게) */
export const RENDER_KEYS: FileKey[] = ["melody_pdf", "melody_xml", "satb_pdf", "satb_xml", "duet_pdf", "duet_xml", "duet_midi", "chord_sheet_pdf", "midi", "verify_mp3", ...SATB_PRACTICE_KEYS, ...DUET_PRACTICE_KEYS];
/** 원본 초안은 scores/{job}/{k}, 수정본은 scores/{job}/{rev}/{k}. 수정본이 원본 파일을 덮어쓰지 않는다. */
export const fileKey = (job: string, k: FileKey, rev?: string | null) => (rev && !STATIC_KEYS.includes(k) ? `scores/${job}/${rev}/${k}` : `scores/${job}/${k}`);
/** 편집 저장 때 다시 그리는 파일 목록 — 원본 스템(vocal·inst)만 제자리 파일이고 나머지는 수정본 폴더(rev)에 새로 만든다.
 * 4부/2부 파트 연습 MP3도 수정본 악보로 다시 만들어 rev 폴더에 올린다. */
export function renderKeysFor(score: { satb?: unknown; duet?: unknown }, hasVerify: boolean): FileKey[] {
  const keys: FileKey[] = ["melody_pdf", "melody_xml", "chord_sheet_pdf", "midi"];
  if (score.satb) keys.push("satb_pdf", "satb_xml", ...SATB_PRACTICE_KEYS);
  if (score.duet) keys.push("duet_pdf", "duet_xml", "duet_midi", ...DUET_PRACTICE_KEYS);
  if (hasVerify) keys.push("verify_mp3");
  return keys;
}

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

/** 수정본(rev)이 있으면 실제로 그 폴더에 있는 파일만 링크하고, 빠진 파일은 missing 으로 따로 돌려준다.
 * (예전 수정본처럼 파트 연습 MP3가 rev 폴더에 없는 경우 — 초안 음원을 수정본인 척 보여 주지 않는다) */
export async function allFilesChecked(
  job: string,
  keys: string[],
  title: string,
  rev?: string | null,
): Promise<{ files: Record<string, string>; missing: string[] }> {
  const valid = keys.filter((k) => (FILE_KEYS as string[]).includes(k)) as FileKey[];
  if (!rev) return { files: await allFiles(job, valid, title, null), missing: [] };
  const checks = await Promise.all(valid.map(async (k) => ({ k, h: await objectExists(fileKey(job, k, rev)) })));
  const present = checks.filter((c) => c.h.exists && Boolean(c.h.size)).map((c) => c.k);
  const missing = checks.filter((c) => !(c.h.exists && Boolean(c.h.size))).map((c) => c.k);
  return { files: await allFiles(job, present, title, rev), missing };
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
  await Promise.allSettled(FILE_KEYS.filter((k) => RENDER_KEYS.includes(k)).map((k) => r2().send(new DeleteObjectCommand({ Bucket: env("R2_BUCKET"), Key: `scores/${job}/${rev}/${k}` }))));
}

/** R2 객체의 서명된 GET 주소(내부 전달용: Modal 이 보컬 스템·원곡을 내려받을 때) */
export async function signedGetUrl(key: string, expiresIn = 3600): Promise<string> {
  return getSignedUrl(r2(), new GetObjectCommand({ Bucket: env("R2_BUCKET"), Key: key }), { expiresIn });
}

/** 악보 원본 자리에 있는 보컬 스템(편집 재렌더 시 L/R 검산 음원을 다시 만들 때) */
export const staticKeyOf = (job: string, k: FileKey) => `scores/${job}/${k}`;

export interface StartJobOptions {
  satb: boolean;
  /** 2부(S+A: 소프라노+알토) 편성 — 기본 false */
  duet?: boolean;
  feel?: string;
  bpm?: number;
  meter?: string;
  key?: string;
  style_mode?: string;
  lyrics_timed?: Array<{ start: number; end?: number; text: string }>;
}

export interface StartJobInput {
  id: string;
  userId: string;
  audioKey: string;
  title: string;
  lyrics: string;
  options: StartJobOptions;
  /** 회원이 직접 올린 보컬 스템의 R2 key (score-stems/{user}/...) */
  vocalStemKey?: string | null;
}

const STEM_KEY_RE = (userId: string) => new RegExp(`^score-stems/${userId}/[0-9a-f-]{36}\\.(wav|mp3)$`, "i");
export const isOwnStemKey = (userId: string, key: string) => Boolean(userId) && STEM_KEY_RE(userId).test(key);
export const newStemKey = (userId: string, ext: "wav" | "mp3") => `score-stems/${userId}/${randomUUID()}.${ext}`;
export async function stemPutUrl(key: string, contentType: string, bytes: number) {
  // 브라우저 업로드용 — 신고한 크기·형식을 서명에 묶는다(다르면 R2 가 거절)
  const cmd = new PutObjectCommand({ Bucket: env("R2_BUCKET"), Key: key, ContentType: contentType, ContentLength: bytes });
  return getSignedUrl(r2(), cmd, { expiresIn: 900, signableHeaders: new Set(["content-type"]) });
}

/** 실시간 검산 재생용 같은 주소 스트림 토큰(서버가 서명) */
export function audioToken(jobId: string, kind: "vocal" | "inst", ttlSec = 6 * 3600): { ts: string; sig: string } {
  const ts = String(Math.floor(Date.now() / 1000) + ttlSec);
  return { ts, sig: sign(ts, `${jobId}:${kind}:audio`) };
}
export function verifyAudioToken(jobId: string, kind: string, ts: string | null, sig: string | null): boolean {
  if (!ts || !sig || !/^\d+$/.test(ts) || Number(ts) < Math.floor(Date.now() / 1000)) return false;
  const a = Buffer.from(sign(ts, `${jobId}:${kind}:audio`));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 악보 파일 저장·미리보기용 같은 주소 스트림 토큰 — 그 작업의 그 파일 하나만 6시간 동안 열어 준다 */
export function fileToken(jobId: string, key: string, ttlSec = 6 * 3600): { ts: string; sig: string } {
  const ts = String(Math.floor(Date.now() / 1000) + ttlSec);
  return { ts, sig: sign(ts, `${jobId}:${key}:file`) };
}
export function verifyFileToken(jobId: string, key: string, ts: string | null, sig: string | null): boolean {
  if (!ts || !sig || !/^\d+$/.test(ts) || Number(ts) < Math.floor(Date.now() / 1000)) return false;
  const a = Buffer.from(sign(ts, `${jobId}:${key}:file`));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 목록·상세 응답에 붙는 같은 주소 파일 주소들 — 브라우저가 파일을 직접 받아 저장 창·사진 변환에 쓴다 */
export function streamFilesFor(jobId: string, files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(files)) {
    const { ts, sig } = fileToken(jobId, k);
    out[k] = `/api/score/${jobId}/file?key=${encodeURIComponent(k)}&ts=${ts}&sig=${sig}`;
  }
  return out;
}

/** R2 객체 읽기(오디오 스트림 통로에서 사용, Range 요청 지원) */
export async function r2GetObject(key: string, range?: string | null) {
  return r2().send(new GetObjectCommand({ Bucket: env("R2_BUCKET"), Key: key, ...(range ? { Range: range } : {}) }));
}

/** 새 악보 작업을 Modal submit 엔드포인트로 넘긴다 (비동기: Modal 이 만들어 callback 으로 알려준다) */
export async function startJob(job: StartJobInput) {
  const s3 = r2();
  const Bucket = env("R2_BUCKET");
  const keys = FILE_KEYS.filter((k) => (k.startsWith("satb_") ? job.options.satb : k.startsWith("duet_") ? Boolean(job.options.duet) : true));
  const upload_urls = Object.fromEntries(
    await Promise.all(
      keys.map(async (k) => [
        k,
        await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: fileKey(job.id, k), ContentType: TYPE[FILES[k][1]] }), { expiresIn: 3600 }),
      ]),
    ),
  );
  const options: StartJobOptions & { vocal_stem_url?: string } = { ...job.options };
  if (job.vocalStemKey) {
    if (!isOwnStemKey(job.userId, job.vocalStemKey)) throw new Error("bad_stem_key");
    options.vocal_stem_url = await signedGetUrl(job.vocalStemKey, 3600);
  }
  const body = JSON.stringify({
    job_id: job.id,
    title: job.title,
    lyrics: job.lyrics,
    options,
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

/* ------------------------------------------------------------------ */
/* 전체 가사 가져오기(전곡 ASR) — Modal kaimusic-score `lyrics_import`     */
/* ------------------------------------------------------------------ */

function lyricsImportUrl(): string {
  const explicit = (process.env.SCORE_LYRICS_URL ?? "").trim();
  if (explicit) return explicit;
  return env("SCORE_ENGINE_URL").replace(/-submit(?=\.)/, "-lyrics-import");
}

async function signedJsonPost(url: string, payload: unknown, timeoutMs: number): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  try {
    const r = await fetch(url, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "x-score-ts": ts, "x-score-sig": sign(ts, body) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: r.status, body: j };
  } catch {
    return { status: 0, body: null };
  }
}

/** 가사 가져오기 작업 접수 — 곡 음원의 서명된 GET 주소를 넘기면 Modal 이 보컬 분리 + 받아쓰기를 시작하고 job_id 를 준다
 *  (같은 회원·같은 곡은 진행 중 작업을 돌려받고, 끝난 결과는 재사용하며, Modal 쪽에서 회원별 횟수를 제한한다) */
export async function startLyricsImport(audioUrl: string, trackId: string, userId: string): Promise<{ ok: boolean; job_id?: string; error?: string }> {
  const r = await signedJsonPost(lyricsImportUrl(), { op: "submit", audio_url: audioUrl, track: trackId, user: userId }, 28_000);
  if (r.body && typeof r.body.job_id === "string") return { ok: true, job_id: r.body.job_id };
  const err = typeof r.body?.error === "string" ? r.body.error : r.status === 429 ? "rate_limited" : "network";
  return { ok: false, error: err };
}

export interface LyricsImportPoll {
  ok: boolean;
  pending?: boolean;
  job_id?: string;
  error?: string;
  result?: { ok?: boolean; error?: string; message?: string; text?: string; lines?: Array<{ start?: number; end?: number; text?: string }>; method?: string; engine?: string; seconds?: number };
}

/** 가사 가져오기 진행/결과 조회 — 진행 중이면 { ok:true, pending:true } */
export async function lyricsImportResult(jobId: string, trackId: string, userId: string): Promise<LyricsImportPoll> {
  const r = await signedJsonPost(lyricsImportUrl(), { op: "result", job_id: jobId, track: trackId, user: userId }, 20_000);
  if (!r.body) return { ok: false, error: r.status === 429 ? "rate_limited" : "network" };
  return r.body as unknown as LyricsImportPoll;
}

/**
 * 편집한 score_json 을 Modal render 엔드포인트(동기)로 보내 MusicXML·PDF·요약 PDF·MIDI 를 다시 만들어 R2 의 rev 폴더에 올린다.
 * vocalUrl 과 timing(offset·u) 이 있으면 L/R 검산 음원(verify_mp3)도 다시 만든다.
 * (rev 가 null 이면 원본 자리. 예전 방식으로 덮어써진 원본을 복구할 때만 쓴다)
 */
export async function renderScore(
  jobId: string,
  score: ScoreJson,
  title: string,
  rev: string | null,
  opts?: { vocalUrl?: string; timing?: { offset: number; u: number } },
): Promise<{ ok: boolean; seconds?: number; files: FileKey[]; error?: string }> {
  const s3 = r2();
  const Bucket = env("R2_BUCKET");
  const hasVerify = Boolean(opts?.vocalUrl && opts?.timing);
  const keys = renderKeysFor(score, hasVerify);
  const upload_urls = Object.fromEntries(
    await Promise.all(
      keys.map(async (k) => [
        k,
        await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: fileKey(jobId, k, rev), ContentType: TYPE[FILES[k][1]] }), { expiresIn: 900 }),
      ]),
    ),
  );
  const body = JSON.stringify({
    job_id: jobId,
    title,
    score_json: score,
    upload_urls,
    ...(hasVerify ? { vocal_url: opts!.vocalUrl, timing: opts!.timing } : {}),
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const r = await fetch(renderUrl(), {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-score-ts": ts, "x-score-sig": sign(ts, body) },
    signal: AbortSignal.timeout(45_000), // 함수 한도(60초)보다 먼저 끝나야 한다 (렌더 21초 실측 — 함수가 60초에 잘려 저장됐는데 실패로 보이는 일이 없게 45초 유지)
  }).catch((e) => {
    console.error("[score/render] fetch", (e as Error).message);
    return null;
  });
  if (!r || !r.ok) return { ok: false, files: [], error: r ? `http_${r.status}` : "network" };
  const d = (await r.json().catch(() => null)) as { ok?: boolean; seconds?: number; files?: string[]; error?: string } | null;
  if (!d?.ok) return { ok: false, files: [], error: d?.error ?? "render_failed" };
  // 업로드 확인 — 필수 파일은 반드시 있어야 하고, 부가 파일(요약 PDF·MIDI·검산 MP3)은 없으면 목록에서 뺀다
  const optional: string[] = ["chord_sheet_pdf", "midi", "verify_mp3"];
  const checks = await Promise.all(keys.map(async (k) => ({ k, h: await objectExists(fileKey(jobId, k, rev)) })));
  const missingReq = checks.filter((c) => !(c.h.exists && c.h.size) && !optional.includes(c.k)).map((c) => c.k);
  if (missingReq.length) return { ok: false, files: [], error: "missing_upload" };
  const present = checks.filter((c) => c.h.exists && c.h.size).map((c) => c.k);
  return { ok: true, seconds: d.seconds, files: present.length ? present : keys };
}
