import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHash } from "node:crypto";
import { env, isR2Configured } from "./env";
import { attachmentDisposition, studioDownloadName } from "./download-name";

export { attachmentDisposition, studioDownloadName };

/**
 * Cloudflare R2 (S3 호환) — 음원 원본/마스터 결과 보관.
 * 송출 비용이 낮아 음원 스트리밍도 R2 presigned URL 로 처리한다.
 */

let client: S3Client | null = null;

function r2(): S3Client {
  if (!isR2Configured()) throw new Error("R2 is not configured (R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY).");
  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${env.r2AccountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: env.r2AccessKeyId,
        secretAccessKey: env.r2SecretAccessKey,
      },
    });
  }
  return client;
}

export const R2_URL_TTL: { upload: number; download: number } = { upload: 900, download: 3600 };

export async function presignPut(key: string, contentType = "audio/wav", expiresIn: number = R2_URL_TTL.upload): Promise<string> {
  const cmd = new PutObjectCommand({
    Bucket: env.r2Bucket,
    Key: key,
    ContentType: contentType,
  });
  return getSignedUrl(r2(), cmd, { expiresIn });
}

export async function presignGet(key: string, expiresIn: number = R2_URL_TTL.download): Promise<string> {
  const cmd = new GetObjectCommand({ Bucket: env.r2Bucket, Key: key });
  return getSignedUrl(r2(), cmd, { expiresIn });
}

/**
 * 내려받기 전용 presigned GET — response-content-disposition=attachment 를 서명에 묶는다.
 * 재생·A/B 듣기용 URL 은 presignGet 그대로 두어 <audio> 스트리밍에 영향이 없게 한다.
 */
export async function presignGetDownload(
  key: string,
  filename: string,
  asciiFallback: string,
  expiresIn: number = R2_URL_TTL.download,
): Promise<string> {
  const cmd = new GetObjectCommand({
    Bucket: env.r2Bucket,
    Key: key,
    ResponseContentDisposition: attachmentDisposition(filename, asciiFallback),
    ResponseContentType: "audio/wav",
  });
  return getSignedUrl(r2(), cmd, { expiresIn });
}

/** 파일 앞부분만 range GET — WAV 헤더 검사용 */
export async function readObjectPrefix(key: string, bytes = 4096): Promise<Uint8Array> {
  const res = await r2().send(
    new GetObjectCommand({
      Bucket: env.r2Bucket,
      Key: key,
      Range: `bytes=0-${bytes - 1}`,
    }),
  );
  const body = res.Body as { transformToByteArray?: () => Promise<Uint8Array> } | undefined;
  if (!body?.transformToByteArray) throw new Error("R2 응답 본문을 읽을 수 없습니다.");
  return body.transformToByteArray();
}

export interface R2ObjectStream {
  body: ReadableStream<Uint8Array>;
  contentLength: number | null;
  contentRange: string | null;
  contentType: string | null;
}

/** Range 지정 스트리밍 GET — 비회원 60초 미리듣기(/api/chart/preview/[id])에서 앞부분만 잘라 보낼 때 쓴다. */
export async function getObjectStream(key: string, range?: { start: number; end: number }): Promise<R2ObjectStream> {
  const res = await r2().send(
    new GetObjectCommand({
      Bucket: env.r2Bucket,
      Key: key,
      ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
    }),
  );
  const body = res.Body as { transformToWebStream?: () => ReadableStream<Uint8Array> } | undefined;
  if (!body?.transformToWebStream) throw new Error("R2 응답 본문을 스트리밍할 수 없습니다.");
  return {
    body: body.transformToWebStream(),
    contentLength: res.ContentLength ?? null,
    contentRange: res.ContentRange ?? null,
    contentType: res.ContentType ?? null,
  };
}

/**
 * 🧾 오브젝트 전체 바이트의 SHA-256 — 동의 영수증(음원 지문)용.
 *  · R2 에서 스트림으로 조금씩 읽어 해시하므로 150MB WAV 도 메모리를 적게 쓴다.
 *  · timeoutMs 안에 끝나지 않으면 AbortController 로 읽기를 중단하고 예외를 던진다
 *    (호출한 라우트는 로그만 남기고 영수증 없이 계속한다 — 해시 때문에 업로드가 멈추지 않는다).
 *  · 실제로 읽은 바이트 수(bytes)를 함께 돌려준다 — 저장한 크기(actualSize)와 다르면 영수증을 만들지 않는다.
 */
export async function hashObjectSha256(key: string, opts: { timeoutMs?: number } = {}): Promise<{ sha256: string; bytes: number }> {
  const timeoutMs = opts.timeoutMs ?? 20000;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await r2().send(new GetObjectCommand({ Bucket: env.r2Bucket, Key: key }), { abortSignal: ac.signal });
    const body = res.Body as { transformToWebStream?: () => ReadableStream<Uint8Array> } | undefined;
    if (!body?.transformToWebStream) throw new Error("R2 응답 본문을 스트리밍할 수 없습니다.");
    const reader = body.transformToWebStream().getReader();
    const hash = createHash("sha256");
    let bytes = 0;
    for (;;) {
      if (ac.signal.aborted) throw new Error(`R2 해시 시간 초과(${timeoutMs}ms)`);
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        hash.update(value);
        bytes += value.byteLength;
      }
    }
    if (ac.signal.aborted) throw new Error(`R2 해시 시간 초과(${timeoutMs}ms)`);
    return { sha256: hash.digest("hex"), bytes };
  } finally {
    clearTimeout(timer);
  }
}

/** 오브젝트 실제 크기(바이트). 없으면 null */
export async function headObjectSize(key: string): Promise<number | null> {
  try {
    const res = await r2().send(new HeadObjectCommand({ Bucket: env.r2Bucket, Key: key }));
    return res.ContentLength === undefined || res.ContentLength === null ? null : Number(res.ContentLength);
  } catch {
    return null;
  }
}

/** R2 서버 안에서 오브젝트를 다른 키로 복사 (검사 후 최종 보관 경로로 옮길 때 사용) */
export async function copyObject(sourceKey: string, destKey: string): Promise<void> {
  const encodedSource = `${env.r2Bucket}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`;
  await r2().send(
    new CopyObjectCommand({
      Bucket: env.r2Bucket,
      Key: destKey,
      CopySource: encodedSource,
    }),
  );
}

export async function deleteObject(key: string): Promise<void> {
  await r2().send(new DeleteObjectCommand({ Bucket: env.r2Bucket, Key: key }));
}

export async function objectExists(key: string): Promise<boolean> {
  try {
    await r2().send(new GetObjectCommand({ Bucket: env.r2Bucket, Key: key, Range: "bytes=0-0" }));
    return true;
  } catch {
    return false;
  }
}

const safeName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w.\-가-힣]+/g, "-")
    .replace(/-+/g, "-")
    .slice(-80);

/**
 * 업로드 임시 키 — 사용자 ID·파일명을 넣지 않는 불투명 경로.
 * 차트·블라인드 재생 주소(presigned URL)에 올린 사람 ID나 파일명이 드러나지 않게 한다.
 */
export function buildUploadKey(): string {
  return `uploads/${crypto.randomUUID()}.wav`;
}

/** 검사·복사를 마친 심사 곡 최종 키 — 불투명 경로 (songs/{uuid}.wav) */
export function buildFinalSongKey(): string {
  return `songs/${crypto.randomUUID()}.wav`;
}

/** @deprecated 불투명 최종 키를 쓴다. 호환용으로 남겨 둔 별칭. */
export function buildSongKey(_userId: string, _filename: string): string {
  return buildFinalSongKey();
}

/** studio/{userId}/{mode}/{jobId}.wav */
export function buildStudioInputKey(userId: string, mode: string, filename: string): string {
  return `studio/${userId}/${mode}/${crypto.randomUUID()}-${safeName(filename)}`;
}

export function buildResultKey(userId: string, jobId: string, bitDepth: number, sampleRate: number): string {
  return `masters/${userId}/${jobId}-${bitDepth}bit-${sampleRate / 1000}k.wav`;
}

/** 공개 재생 URL (R2 커스텀 도메인이 연결된 경우) — 없으면 presigned 사용 */
export function publicUrl(key: string): string | null {
  return env.r2PublicBaseUrl ? `${env.r2PublicBaseUrl}/${key}` : null;
}
