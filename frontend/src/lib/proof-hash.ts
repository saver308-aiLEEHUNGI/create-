import { createHash } from "node:crypto";

/**
 * 🔐 공인용 위변조 방지 증빙 해시 (SHA-256)
 * - 기록의 핵심 내용을 키 순서까지 고정한 canonical 문자열로 만들어 해시한다.
 * - 같은 내용이면 언제나 같은 해시가 나오고, 한 글자라도 바뀌면 해시가 달라진다.
 * - 서버 라우트(/api/lyrics-notes, /api/mix-history, /api/studio/process)에서만 사용한다.
 */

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

/** 내 가사 · 프롬프트 보관함 기록의 증빙 해시 */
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

/** 사운드 디렉팅(믹싱·마스터링 기여) 기록의 증빙 해시 */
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

/** 심사 업로드 곡의 마스터링 설정 이력 증빙 해시 */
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
