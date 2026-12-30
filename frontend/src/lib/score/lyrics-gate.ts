/**
 * 🎤 전체 가사 가져오기(필수) 게이트 판정 — 악보 생성기(ScorePanel)·완곡 영상(VideoPanel) 공용 순수 함수.
 * (클라이언트 전용 import 가 없는 파일이라 단위시험이 바로 불러 쓸 수 있다)
 */

/** 직접 넣은 가사를 '전체 가사 확인됨'으로 인정하는 최소 기준 (클로드 필수 3 — 한 글자로 열리지 않게) */
export const MANUAL_LYRICS_MIN_LINES = 2;
export const MANUAL_LYRICS_MIN_CHARS = 20;

export type LyricsImportState = "idle" | "done" | "no_vocal";
export type LyricsGateReason = "imported" | "no_vocal" | "manual" | "none";

/**
 * `[Verse 1]`·`[Chorus]`·`[00:12.30]` 같은 대괄호 태그는 가사 칸의 글은 그대로 두되 판정에서는 뺀다.
 * — 구간 태그만 4줄 붙여도 '확인됨'이 뜨던 허점(클로드 1차 필수 1)을 막고, LRC 타임코드도 글자 수에 세지 않는다.
 */
export function stripLyricTags(lyrics: string): string {
  return String(lyrics ?? "")
    .replace(/\[[^\]\n]*\]/g, "")
    .trim();
}

export function lyricsGateStatus(
  lyrics: string,
  state: LyricsImportState,
): { done: boolean; reason: LyricsGateReason; lineCount: number; chars: number; manualOk: boolean } {
  const text = stripLyricTags(lyrics);
  const lineCount = text ? text.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0;
  const chars = text.replace(/\s+/g, "").length;
  const manualOk = lineCount >= MANUAL_LYRICS_MIN_LINES && chars >= MANUAL_LYRICS_MIN_CHARS;
  if (state === "no_vocal") return { done: true, reason: "no_vocal", lineCount, chars, manualOk };
  if (state === "done" && chars > 0) return { done: true, reason: "imported", lineCount, chars, manualOk };
  if (manualOk) return { done: true, reason: "manual", lineCount, chars, manualOk };
  return { done: false, reason: "none", lineCount, chars, manualOk };
}
