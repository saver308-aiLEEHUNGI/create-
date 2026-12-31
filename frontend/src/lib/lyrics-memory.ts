/**
 * 🎤 가사 1회 입력 재사용 — 곡(songId)마다 마지막으로 넣은 가사를 브라우저에 기억한다.
 *   /score(악보) · /room 곡 카드(악보·영상) 사이를 오가도 같은 곡이면 다시 붙여넣지 않아도 된다.
 *   곡이 바뀌면 그 곡의 저장 가사(없으면 빈 칸)를 불러온다 — 다른 곡 가사가 섞이지 않는다.
 *   ※ 서버 저장이 아니라 이 브라우저(localStorage) 기억이다. DB 스키마 변경 없음.
 *
 * 🎼 싱크 타임코드 기억(2027-01-01 추가) — 영상(/room VideoPanel)에서 가사 싱크를 맞추면 그 줄별 시각
 *   ([{ start, end, text }])을 같은 곡의 악보(/score · 내 방 악보 칸)가 자동으로 이어받는다(lyricsTimed).
 *   · 가사 원문(kaim:lyrics:v1:<곡>)과 다른 열쇠(kaim:timed:v1:<곡>)에 저장하므로 예전 저장 가사와 100% 호환된다.
 *   · 출처 source: "lyricsync"(영상에서 맞춘 싱크) | "file"(가사 파일 .lrc/.srt 에서 읽은 타임코드 — 이쪽이 우선)
 *   · 손상된 값·다른 곡·빈 줄은 조용히 무시한다. 해제하면 같은 타임코드는 다시 자동으로 붙지 않는다(해제 기억).
 *   † 이 파일은 단위시험(Node 타입 스트립)에서 바로 불러오므로 실행 시 import 없이 둔다(타입 import 만 허용).
 */
import type { LyricsImportState } from "@/lib/score/lyrics-gate";
import type { TimedLyricLine } from "@/lib/score/lyrics-file";

const PREFIX = "kaim:lyrics:v1:";
const MAX_LEN = 8000;

/* ─────────────── 싱크 타임코드(줄별 시각) 기억 ─────────────── */
const TIMED_PREFIX = "kaim:timed:v1:";
const TIMED_DISMISS_PREFIX = "kaim:timed-dismiss:v1:";
export const MAX_TIMED_LINES = 200;
const MAX_TIMED_TEXT = 300;
const MAX_TIMED_JSON = 200_000;
const MAX_TIMED_START = 3600; // 악보 서버(score/lyrics-file sanitizeTimedLines)와 같은 상한

export type TimedLyricsSource = "lyricsync" | "file";

export interface SavedTimedLyrics {
  timedLines: TimedLyricLine[];
  source: TimedLyricsSource;
  updatedAt: number;
}

export interface SavedLyrics {
  lyrics: string;
  state: LyricsImportState;
  updatedAt: number;
}

function keyOf(songId: string | null | undefined): string | null {
  const id = String(songId ?? "").trim();
  if (!id || id === "new") return null;
  return PREFIX + id;
}

function timedKeyOf(songId: string | null | undefined): string | null {
  const id = String(songId ?? "").trim();
  if (!id || id === "new") return null;
  return TIMED_PREFIX + id;
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 저장된 가사 — 없으면 null */
export function loadSongLyrics(songId: string | null | undefined): SavedLyrics | null {
  const key = keyOf(songId);
  const st = storage();
  if (!key || !st) return null;
  try {
    const raw = st.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLyrics>;
    const lyrics = typeof parsed.lyrics === "string" ? parsed.lyrics.slice(0, MAX_LEN) : "";
    const state: LyricsImportState = parsed.state === "done" || parsed.state === "no_vocal" ? parsed.state : "idle";
    if (!lyrics.trim() && state !== "no_vocal") return null;
    return { lyrics, state, updatedAt: Number(parsed.updatedAt) || 0 };
  } catch {
    return null;
  }
}

/** 가사 저장 — 빈 글은 지우기, 내용이 있으면 덮어쓴다 */
export function saveSongLyrics(songId: string | null | undefined, lyrics: string, state: LyricsImportState): void {
  const key = keyOf(songId);
  const st = storage();
  if (!key || !st) return;
  try {
    const text = String(lyrics ?? "").slice(0, MAX_LEN);
    if (!text.trim()) {
      if (state !== "no_vocal") st.removeItem(key);
      else st.setItem(key, JSON.stringify({ lyrics: "", state, updatedAt: Date.now() } satisfies SavedLyrics));
      return;
    }
    st.setItem(key, JSON.stringify({ lyrics: text, state, updatedAt: Date.now() } satisfies SavedLyrics));
  } catch {
    /* 저장 공간 부족·차단 브라우저는 조용히 무시(가사 입력 자체는 그대로 동작) */
  }
}

/* ─────────────────────────── 싱크 타임코드 ─────────────────────────── */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 들어온 값을 믿을 수 있는 `[{ start, end, text }]` 로 정리한다(손상된 줄은 버린다).
 *   · text: 글자가 있는 문자열만(공백 정리 · 300자 상한)
 *   · start: 0 이상 3600 이하의 유한한 수. `t`(영상 결과의 키)도 받아 준다
 *   · end: 시작보다 뒤면 쓰고, 없거나 앞서면 다음 줄 시작(또는 +0.5초)으로 채운다 — 줄 구간이 겹치지 않게 다음 시작을 넘지 않는다
 *   · 시작 시각 오름차순 정렬 · 최대 200줄
 */
export function normalizeTimedLyrics(input: unknown): TimedLyricLine[] {
  if (!Array.isArray(input)) return [];
  const out: TimedLyricLine[] = [];
  for (const raw of input.slice(0, 1000)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const text = typeof r.text === "string" ? r.text.replace(/\s+/g, " ").trim().slice(0, MAX_TIMED_TEXT) : "";
    if (!text) continue;
    const startRaw = typeof r.start === "number" ? r.start : typeof r.t === "number" ? r.t : NaN;
    if (!Number.isFinite(startRaw) || startRaw < 0 || startRaw > MAX_TIMED_START) continue;
    const start = round3(startRaw);
    const endRaw = typeof r.end === "number" ? r.end : NaN;
    const end = Number.isFinite(endRaw) && endRaw > start ? round3(Math.min(endRaw, MAX_TIMED_START + 300)) : undefined;
    out.push(end === undefined ? { start, text } : { start, end, text });
  }
  out.sort((a, b) => a.start - b.start);
  const lines = out.slice(0, MAX_TIMED_LINES);
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    const next = i + 1 < lines.length ? lines[i + 1].start : undefined;
    let end = cur.end;
    if (end === undefined || end <= cur.start) end = next !== undefined && next > cur.start ? next : round3(cur.start + 0.5);
    if (next !== undefined && end > next) end = next;
    if (end <= cur.start) end = round3(cur.start + 0.05);
    cur.end = round3(end);
  }
  return lines;
}

/** 타임코드 지문 — 같은 줄·같은 시각이면 같은 값(해제 기억 비교용) */
export function timedLyricsFingerprint(lines: TimedLyricLine[]): string {
  const norm = normalizeTimedLyrics(lines);
  const s = norm.map((l) => `${l.start.toFixed(2)}~${(l.end ?? 0).toFixed(2)}:${l.text}`).join("|");
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${norm.length}:${h.toString(36)}`;
}

/** 비교용 글자 — 타임코드 표시·문장부호·공백·대소문자 차이를 없앤다(엔진의 가사 글자 비교와 같은 취지) */
function comparableLyricText(s: string): string {
  return String(s ?? "")
    .replace(/\[[^\]\n]*\]/g, " ") // 타임코드 · [Verse 1] 같은 구간 표시 · [ti:] 정보
    .replace(/<[^>]*>/g, " ")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

/** 타임코드의 가사 글자가 지금 가사 칸의 글과 (공백·문장부호 빼고) 같은가 — 다르면 옛 타임코드는 맞지 않는다 */
export function timedLyricsMatchLyrics(lines: TimedLyricLine[], lyrics: string): boolean {
  const a = comparableLyricText(normalizeTimedLyrics(lines).map((l) => l.text).join(""));
  const b = comparableLyricText(lyrics);
  return a.length > 0 && a === b;
}

/** 저장된 싱크 타임코드 — 없거나 손상됐으면 null */
export function loadSongTimedLyrics(songId: string | null | undefined): SavedTimedLyrics | null {
  const key = timedKeyOf(songId);
  const st = storage();
  if (!key || !st) return null;
  try {
    const raw = st.getItem(key);
    if (!raw || raw.length > MAX_TIMED_JSON) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return null;
    // 예전·다른 모양({timedLines, source} 또는 줄 배열만) 모두 받아 준다
    const obj = Array.isArray(parsed) ? { timedLines: parsed } : (parsed as Record<string, unknown>);
    const timedLines = normalizeTimedLyrics(obj.timedLines);
    if (!timedLines.length) return null;
    const source: TimedLyricsSource = obj.source === "lyricsync" ? "lyricsync" : "file";
    const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
    return { timedLines, source, updatedAt };
  } catch {
    return null;
  }
}

/** 이 타임코드를 사용자가 '해제'했는지 */
export function isTimedLyricsDismissed(songId: string | null | undefined, lines: TimedLyricLine[]): boolean {
  const key = timedKeyOf(songId);
  const st = storage();
  if (!key || !st) return false;
  const norm = normalizeTimedLyrics(lines);
  if (!norm.length) return false;
  try {
    const d = st.getItem(TIMED_DISMISS_PREFIX + key.slice(TIMED_PREFIX.length));
    return Boolean(d) && d === timedLyricsFingerprint(norm);
  } catch {
    return false;
  }
}

/**
 * 싱크 타임코드 저장.
 *   · source "file"(가사 파일에서 읽은 타임코드)은 언제나 덮어쓴다(파일 타임코드 우선).
 *   · source "lyricsync"(영상에서 맞춘 싱크)는 이미 저장된 파일 타임코드를 덮어쓰지 않고,
 *     사용자가 같은 타임코드를 '해제'했으면 다시 붙이지 않는다(force 로 강제 가능).
 *   · 유효한 줄이 하나도 없으면 저장하지 않는다(null).
 */
export function saveSongTimedLyrics(
  songId: string | null | undefined,
  lines: TimedLyricLine[],
  source: TimedLyricsSource,
  opts: { force?: boolean; now?: number } = {},
): SavedTimedLyrics | null {
  const key = timedKeyOf(songId);
  const st = storage();
  if (!key || !st) return null;
  const timedLines = normalizeTimedLyrics(lines);
  if (!timedLines.length) return null;
  try {
    if (!opts.force) {
      if (isTimedLyricsDismissed(songId, timedLines)) return null;
      const existing = loadSongTimedLyrics(songId);
      // 파일 타임코드가 우선 — 단, 가사가 바뀌어 더는 맞지 않는 옛 파일 타임코드는 새 싱크를 막지 않는다
      if (source === "lyricsync" && existing?.source === "file" && timedLyricsMatchLyrics(existing.timedLines, timedLines.map((l) => l.text).join("\n"))) return existing;
    }
    const saved: SavedTimedLyrics = {
      timedLines,
      source: source === "lyricsync" ? "lyricsync" : "file",
      updatedAt: typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now(),
    };
    const json = JSON.stringify(saved);
    if (json.length > MAX_TIMED_JSON) return null;
    st.setItem(key, json);
    if (opts.force) st.removeItem(TIMED_DISMISS_PREFIX + key.slice(TIMED_PREFIX.length));
    return saved;
  } catch {
    /* 저장 공간 부족·차단 브라우저는 조용히 무시 */
    return null;
  }
}

/**
 * 이 곡의 저장 타임코드 지우기(악보에서 '해제').
 * dismissLines 를 주면 그 타임코드는 다시 자동으로 붙지 않게 해제 기억을 남긴다.
 */
export function clearSongTimedLyrics(songId: string | null | undefined, dismissLines?: TimedLyricLine[]): void {
  const key = timedKeyOf(songId);
  const st = storage();
  if (!key || !st) return;
  try {
    st.removeItem(key);
    const dkey = TIMED_DISMISS_PREFIX + key.slice(TIMED_PREFIX.length);
    const norm = dismissLines ? normalizeTimedLyrics(dismissLines) : [];
    if (norm.length) st.setItem(dkey, timedLyricsFingerprint(norm));
    else st.removeItem(dkey);
  } catch {
    /* noop */
  }
}
