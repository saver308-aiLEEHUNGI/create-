/**
 * 🎤 전체 가사 가져오기(필수) 게이트 판정 — 악보 생성기(ScorePanel)·완곡 영상(VideoPanel) 공용 순수 함수.
 * (클라이언트 전용 import 가 없는 파일이라 단위시험이 바로 불러 쓸 수 있다)
 */

/** 직접 넣은 가사를 '전체 가사 확인됨'으로 인정하는 최소 기준 (클로드 필수 3 — 한 글자로 열리지 않게) */
export const MANUAL_LYRICS_MIN_LINES = 2;
export const MANUAL_LYRICS_MIN_CHARS = 20;

export type LyricsImportState = "idle" | "done" | "no_vocal";
export type LyricsGateReason = "imported" | "no_vocal" | "manual" | "none";

export function lyricsGateStatus(
  lyrics: string,
  state: LyricsImportState,
): { done: boolean; reason: LyricsGateReason; lineCount: number; chars: number; manualOk: boolean } {
  const text = String(lyrics ?? "").trim();
  const lineCount = text ? text.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0;
  const chars = text.replace(/\s+/g, "").length;
  const manualOk = lineCount >= MANUAL_LYRICS_MIN_LINES && chars >= MANUAL_LYRICS_MIN_CHARS;
  if (state === "no_vocal") return { done: true, reason: "no_vocal", lineCount, chars, manualOk };
  if (state === "done" && chars > 0) return { done: true, reason: "imported", lineCount, chars, manualOk };
  if (manualOk) return { done: true, reason: "manual", lineCount, chars, manualOk };
  return { done: false, reason: "none", lineCount, chars, manualOk };
}
