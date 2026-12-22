import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "./env";

/**
 * 🔐 공인용 위변조 방지 증빙 해시 (SHA-256 + 서버 비밀키 HMAC 서명)
 * - 기록의 핵심 내용을 키 순서까지 고정한 canonical 문자열로 만들어 해시한다(내용 해시).
 * - 저장할 때는 내용 해시를 서버 비밀키(PROOF_HMAC_SECRET, 없으면 WORKER_CALLBACK_SECRET)로
 *   HMAC-SHA256 서명해 `v2:<hex>` 로 보관한다. 비밀키 없이 저장 해시를 위조할 수 없다.
 * - 조회할 때는 저장된 해시와 "현재 내용으로 다시 계산한 해시"를 비교해 위변조를 잡는다.
 * - 서버 라우트(/api/lyrics-notes, /api/mix-history, /api/studio/process)에서만 사용한다.
 */

export const PROOF_SIGNATURE_PREFIX = "v2:";

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** 시간값을 해시용 표준 형식(UTC ISO, 밀리초)으로 정규화 — DB 가 돌려주는 +00:00 표기와도 동일하게 맞춘다 */
export function canonTs(value: unknown): string {
  const t = Date.parse(String(value ?? ""));
  return Number.isNaN(t) ? String(value ?? "") : new Date(t).toISOString();
}

/** 키 순서를 정렬한 안정적 JSON 문자열 (배열 순서는 유지) */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** 내용 해시(SHA-256 16진수)에 서버 비밀키 HMAC 서명을 붙여 저장용 증빙 해시를 만든다. */
export function signProofHash(contentHash: string): string {
  const secret = env.proofHmacSecret;
  if (!secret) return contentHash;
  const mac = createHmac("sha256", secret).update(contentHash, "utf8").digest("hex");
  return `${PROOF_SIGNATURE_PREFIX}${mac}`;
}

/**
 * 저장된 증빙 해시 검증.
 * - `v2:` 서명이면 현재 내용 해시로 HMAC 을 다시 계산해 일치 여부를 본다(true/false).
 * - 서명 없는 구버전 SHA-256 이면 현재 내용 해시와 직접 비교한다(true/false).
 * - 저장값이 없으면 null.
 */
export function verifyProofHash(stored: string | null | undefined, contentHash: string): boolean | null {
  if (!stored) return null;
  if (stored.startsWith(PROOF_SIGNATURE_PREFIX)) {
    const secret = env.proofHmacSecret;
    if (!secret) return null;
    const expected = createHmac("sha256", secret).update(contentHash, "utf8").digest("hex");
    const got = stored.slice(PROOF_SIGNATURE_PREFIX.length);
    if (got.length !== expected.length) return false;
    try {
      return timingSafeEqual(Buffer.from(got, "utf8"), Buffer.from(expected, "utf8"));
    } catch {
      return false;
    }
  }
  return stored === contentHash;
}

export function isSignedProofHash(stored: string | null | undefined): boolean {
  return Boolean(stored && stored.startsWith(PROOF_SIGNATURE_PREFIX));
}

export interface LyricsNoteHashInput {
  id: string;
  user_id: string;
  title: string;
  lyrics: string;
  style_prompt: string;
  exclude_styles: string;
  genre: string | null;
  mood: string | null;
  source: string;
  edit_ratio: number | null;
  created_at: string;
}

/** 내 가사 · 프롬프트 보관함 기록의 내용 해시 (K-AI MUSIC canonical) */
export function lyricsNoteProofHash(row: LyricsNoteHashInput): string {
  return sha256Hex(
    stableStringify({
      kind: "kaim_lyrics_note_v1",
      id: row.id,
      user_id: row.user_id,
      title: row.title,
      lyrics: row.lyrics ?? "",
      style_prompt: row.style_prompt ?? "",
      exclude_styles: row.exclude_styles ?? "",
      genre: row.genre ?? null,
      mood: row.mood ?? null,
      source: row.source ?? "template",
      edit_ratio: row.edit_ratio ?? 0,
      created_at: canonTs(row.created_at),
    }),
  );
}

/** AI MIXMASTER 가 공용 lyrics_notes 에 남긴 구버전 지문 형식(단위 구분자 0x1F) — 검증 호환용 */
export function aimLegacyLyricsNoteHash(row: { lyrics: string; edit_ratio: number | null; created_at: string }): string {
  const payload = [row.lyrics ?? "", row.edit_ratio ?? 0, canonTs(row.created_at)]
    .map((p) => (p === null || p === undefined ? "" : String(p)))
    .join("\u001f");
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export interface AimmoRunHashInput {
  id: string;
  user_id: string;
  created_at: string;
  month: string;
  track_title: string | null;
  manual_count: number | null;
  contrib_summary: string | null;
  contrib_detail: unknown;
}

/** 사운드 디렉팅(믹싱·마스터링 기여) 기록의 내용 해시 */
export function mixRunProofHash(row: AimmoRunHashInput): string {
  return sha256Hex(
    stableStringify({
      kind: "kaim_sound_directing_v1",
      id: row.id,
      user_id: row.user_id,
      created_at: canonTs(row.created_at),
      month: row.month,
      track_title: row.track_title ?? null,
      manual_count: row.manual_count ?? 0,
      contrib_summary: row.contrib_summary ?? null,
      contrib_detail: row.contrib_detail ?? null,
    }),
  );
}

export interface SongContribHashInput {
  id: string;
  user_id: string;
  created_at: string;
  title: string;
  genre: string | null;
  studio_job_id: string | null;
  manual_count: number | null;
  contrib_summary: string | null;
  contrib_detail: unknown;
}

/** 심사 업로드 곡의 마스터링 설정 이력 내용 해시 */
export function songContribProofHash(row: SongContribHashInput): string {
  return sha256Hex(
    stableStringify({
      kind: "kaim_song_directing_v1",
      id: row.id,
      user_id: row.user_id,
      created_at: canonTs(row.created_at),
      title: row.title,
      genre: row.genre ?? null,
      studio_job_id: row.studio_job_id ?? null,
      manual_count: row.manual_count ?? 0,
      contrib_summary: row.contrib_summary ?? null,
      contrib_detail: row.contrib_detail ?? null,
    }),
  );
}
