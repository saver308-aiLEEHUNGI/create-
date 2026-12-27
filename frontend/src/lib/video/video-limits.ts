/**
 * 완곡 가사 영상 길이 한도 — 서버(/api/video)·화면(/video·VideoPanel·RoomView)이 같은 값 하나를 쓴다.
 *   ① 자동 생성 · ② 내 배경영상 + 음원·가사 : 곡 길이 3분(180초) ~ 6분(360초)만 서버 렌더
 *   ③ 완성본 MP4 그대로 올리기             : 길이 제한 없음(500MB 이하 · 5초 미만만 제외)
 * 2026-12-27: ①·② 상한을 300초(5분) → 360초(6분)로 상향(보컬곡 업로드 규격 6분과 일치).
 */

export const VIDEO_AUTO_MIN_SEC = 180; // 3분
export const VIDEO_AUTO_MAX_SEC = 360; // 6분
export const VIDEO_COMPLETE_MIN_SEC = 5; // 경로 ③ 최소 길이(그 아래는 파일 확인 불가로 거절)

/**
 * [임시 정책 스위치 · 2026-12-27 사용자 승인] 경로 ③(완성본 MP4 그대로 등록)을 월 제작 횟수에서 뺄지.
 *   · true  : 유튜브 자동 업로드가 열리기 전까지 ③은 월 제작 횟수(monthly 쿼터)에서 제외 — 차감하지 않고, 월 한도가
 *             소진돼도 막지 않는다. 단 500MB 상한 · MP4/해상도/오디오 트랙 검사 · 하루 3곡(daily)·동시 1건 ·
 *             24시간 업로드 20개/5GB 안전 제한은 그대로 둔다.
 *   · false : 정책 원복 — ③도 ①②와 같이 월 1회를 쓰고 월 한도에서 막는다.
 * 되돌리기(유튜브 업로드 오픈 — YOUTUBE_CLIENT_ID·YOUTUBE_CLIENT_SECRET 설정 시):
 *   1) 이 값을 false 로 바꾼다.
 *   2) supabase/migrations/20261227_03_kaimusic_video_complete_free.sql 의 v_complete_exempt 를 false 로 바꿔 다시 실행한다.
 *   3) VIDEO_COMPLETE_QUOTA_NOTE 문구도 '③도 월 횟수 1회를 씁니다' 로 되돌린다.
 */
export const VIDEO_COMPLETE_MONTHLY_EXEMPT = true;

/** 경로 ③ 월 횟수 임시 제외 안내 — /video·VideoPanel·RoomView·cs-ai 가 같은 기준을 쓴다 */
export const VIDEO_COMPLETE_QUOTA_NOTE = "유튜브 업로드 오픈 전까지 ③ 완성본 등록은 월 횟수에서 제외됩니다";

/** 이 경로가 월 제작 횟수(monthly 쿼터) 1회를 차감·차단 대상으로 세는지 — ③은 임시 제외(false) */
export function countsTowardMonthlyQuota(path: VideoRoutePath): boolean {
  if (path === "complete") return !VIDEO_COMPLETE_MONTHLY_EXEMPT;
  return true;
}

/** 유튜브 기본 업로드 길이 한도(15분) — 전화번호 인증을 하지 않은 채널은 이보다 긴 영상을 올릴 수 없다 */
export const YOUTUBE_UNVERIFIED_MAX_SEC = 900;

/** 세로 숏폼 MV 생성기(shortform-mv-maker)의 길이 한도 — 안내용 상수 */
export const SHORTFORM_FREE_SEC = 15;
export const SHORTFORM_PASS_SEC = [30, 60] as const; // + '곡 전체'

export type VideoRoutePath = "auto" | "bg_video" | "complete";

export type VideoDurationCheck = { ok: true } | { ok: false; code: "too_short" | "too_long" };

/**
 * 영상 길이 검사 — ①②(자동 생성·내 배경영상)만 180~360초를 강제하고,
 * ③(완성본)은 길이 제한 없이 통과시킨다.
 *   · 179초 → too_short · 180초 통과 · 359초 통과 · 360초 통과 · 361초 → too_long
 */
export function validateVideoDuration(path: VideoRoutePath, durationSec: number): VideoDurationCheck {
  if (path === "complete") return { ok: true };
  const d = Number(durationSec);
  if (!(d >= VIDEO_AUTO_MIN_SEC)) return { ok: false, code: "too_short" };
  if (d > VIDEO_AUTO_MAX_SEC) return { ok: false, code: "too_long" };
  return { ok: true };
}

/** 화면 표시용 문구 — 3~6분(180~360초) */
export const VIDEO_AUTO_RANGE_LABEL = `3~6분(${VIDEO_AUTO_MIN_SEC}~${VIDEO_AUTO_MAX_SEC}초)`;
