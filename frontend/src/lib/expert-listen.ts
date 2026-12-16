/**
 * 전문가(3차 정밀 심사) 최소 청취 기준 — 2026-12-16 확정.
 *
 *  · 기본: 곡 길이의 80% 이상 실제 재생 청취
 *  · 2분(120초) 미만 곡: 100% 완곡
 *  · 5분(300초) 이상 긴 경음악·트랙: 곡 길이의 50% 또는 180초(3분) 중 큰 값
 *  · 음소거 구간 · 구간 점프(스킵) · 탭 이탈 시간은 청취 시간에서 제외
 *
 * 클라이언트(전문가 콘솔 타이머·진행률)와 서버(POST /api/expert/reviews 검증)가
 * 같은 규칙을 쓰도록 계산을 한 곳에 둔다.
 */

export const EXPERT_LISTEN_RATIO = 0.8;
export const EXPERT_SHORT_SONG_SEC = 120;
export const EXPERT_LONG_TRACK_SEC = 300;
export const EXPERT_LONG_TRACK_MIN_SEC = 180;
/** 곡 길이를 확인할 수 없을 때의 안전 하한 (일반 블라인드 90초와 동일) */
export const EXPERT_LISTEN_FALLBACK_SEC = 90;

/**
 * 곡 길이(초) → 최소 청취 시간(초).
 * 길이를 모르면 null (호출부가 fallback 여부를 판단한다).
 */
export function calcExpertMinListenSeconds(durationSec?: number | null): number | null {
  if (durationSec === null || durationSec === undefined) return null;
  const dur = Math.floor(Number(durationSec));
  if (!Number.isFinite(dur) || dur <= 0) return null;
  if (dur < EXPERT_SHORT_SONG_SEC) return dur; // 2분 미만: 100% 완곡
  if (dur >= EXPERT_LONG_TRACK_SEC) return Math.max(EXPERT_LONG_TRACK_MIN_SEC, Math.floor(dur * 0.5));
  return Math.ceil(dur * EXPERT_LISTEN_RATIO); // 기본 80%
}

/** 어느 규칙이 적용됐는지 사람이 읽는 문구 */
export function expertListenRuleLabel(durationSec?: number | null): string {
  const min = calcExpertMinListenSeconds(durationSec);
  if (min === null) return "곡 길이 미상 · 최소 90초";
  const dur = Math.floor(Number(durationSec));
  if (dur < EXPERT_SHORT_SONG_SEC) return "2분 미만 · 100% 완곡";
  if (dur >= EXPERT_LONG_TRACK_SEC) return "5분 이상 · 50% 또는 최소 3분";
  return "곡 길이 80%";
}

/** 화면 표시용: 곡 길이를 모르면 90초 하한 */
export function resolveExpertMinListenSeconds(durationSec?: number | null): number {
  return calcExpertMinListenSeconds(durationSec) ?? EXPERT_LISTEN_FALLBACK_SEC;
}

export function formatListenClock(sec: number): string {
  const t = Math.max(0, Math.floor(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

export const EXPERT_LISTEN_RULE_TEXT =
  "곡 길이의 80% 이상 실제 청취 (2분 미만 곡 100% 완곡 · 5분 이상 긴 곡은 50% 또는 최소 3분) · 음소거·구간 점프·탭 이탈 시간 제외";
