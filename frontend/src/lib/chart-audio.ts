/**
 * 공정차트 무료 재생기 정책 상수 — 서버 API 와 화면이 같은 기준을 쓰도록 한 곳에 둔다.
 *
 * · 비회원(비로그인): 곡당 60초 미리듣기만 서버 스트림(/api/chart/preview/[id])에서 잘라 제공한다.
 *   탐색 바도 60초를 넘지 못하며, 60초에 도달하면 자동 정지하고 다음 곡으로 넘어가지 않는다.
 *   (카페·매장에서 틀어 놓고 방치하는 영업용 무단 재생 방지)
 * · 로그인 회원: 완곡(presigned R2 URL)을 들을 수 있고, 실제로 30초 이상 청취하고 공개 차트에 오른
 *   곡일 때만 '유효 재생'으로 1일 1회 반영한다. 비회원 재생은 어뷰징 방지를 위해 절대 집계하지 않는다.
 */
export const GUEST_PREVIEW_SECONDS = 60;
export const MEMBER_MIN_COUNTED_LISTEN_SECONDS = 30;

/** 비회원 미리듣기 스트림 경로 — 60초 분량의 바이트만 잘라 내려준다. */
export const chartPreviewUrl = (songId: string): string => `/api/chart/preview/${encodeURIComponent(songId)}`;

/** v_chart_public 에 오르는 공개 곡 조건(뷰 정의와 동일) */
export function isChartVisibleSong(row: { status?: unknown; published_at?: unknown; final_grade?: unknown }): boolean {
  return (
    String(row.status ?? "") === "completed" &&
    Boolean(row.published_at) &&
    ["SELECTED", "PREMIUM", "BGM"].includes(String(row.final_grade ?? ""))
  );
}
