import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env, isR2Configured } from "./env";

/**
 * Cloudflare R2 (S3 호환) — 음원 원본/마스터 결과 보관.
 * 송출료 0원이 강점이라 매장 BGM 스트리밍도 R2 presigned URL 로 처리한다.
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

/** songs/{userId}/{yyyy}/{uuid}-{name}.wav */
export function buildSongKey(userId: string, filename: string): string {
  const now = new Date();
  const uuid = crypto.randomUUID();
  return `songs/${userId}/${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}/${uuid}-${safeName(filename)}`;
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
