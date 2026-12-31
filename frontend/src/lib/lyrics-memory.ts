/**
 * 🎤 가사 1회 입력 재사용 — 곡(songId)마다 마지막으로 넣은 가사를 브라우저에 기억한다.
 *   /score(악보) · /room 곡 카드(악보·영상) 사이를 오가도 같은 곡이면 다시 붙여넣지 않아도 된다.
 *   곡이 바뀌면 그 곡의 저장 가사(없으면 빈 칸)를 불러온다 — 다른 곡 가사가 섞이지 않는다.
 *   ※ 서버 저장이 아니라 이 브라우저(localStorage) 기억이다. DB 스키마 변경 없음.
 */
import type { LyricsImportState } from "@/lib/score/lyrics-gate";

const PREFIX = "kaim:lyrics:v1:";
const MAX_LEN = 8000;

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
