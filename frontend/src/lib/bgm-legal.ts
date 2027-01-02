/**
 * 매장 BGM 법무 차단선 (2027-01-02)
 *
 * · 2027-01-04(월)부터 음저협(KOMCA)·함저협(KOSCAP)이 '사람의 실질적 창작 기여가 있는 AI 활용곡'의 등록을 시작한다.
 *   → '공연권료 0원'·'공연권료 면제' 같은 보장성 문구를 내리고, 신탁 여부 확인 후 정식 안내한다.
 * · 외부 창작자 곡을 매장 BGM으로 신규 편입·공개·송출하는 경로는 법무 검토가 끝날 때까지 닫는다.
 *   (관리자·운영자의 직접 재생·점검은 그대로 유지)
 * · 화면(BgmView · HomeView · /pricing · CS 안내)과 API(/api/bgm/tracks · /api/songs/[id]/advance)가
 *   이 문구·스위치를 단일 출처로 쓴다.
 */

export const BGM_LEGAL = {
  /** /bgm 제목 옆 배지 */
  badge: "법무 검토 중",
  /** /bgm · 홈 · 요금제에 쓰는 안전 문구 (보장성 문구 대체) */
  holdDetail: "현재 제공 중단 · 신탁 여부 확인 후 정식 안내 예정 (공연권료 면제를 보장하지 않습니다)",
  /** 외부 창작자 곡 플레이리스트가 닫혀 있을 때의 안내 */
  holdNotice: "매장 BGM은 법무 검토 완료 후 오픈 예정입니다. (공연권료 면제를 보장하지 않습니다)",
  /** 상업 이용 확인서(법무 검토 중) */
  certificationTitle: "상업 이용 확인서 (법무 검토 중)",
  certificationNote: "현재 제공 중단 상태입니다. 신탁 여부 확인 후 정식 안내 예정이며, 공연권료 면제를 보장하지 않습니다.",
  /** 매장 BGM 송출 범위 안내 — 매장 재생 자체가 저작권법상 '공연'이므로 '공연 제외'라고 쓰지 않는다 */
  scopeText: "매장 내 배경음악 재생 예정 — 이용 범위와 공연권 처리 방식은 법무 검토 완료 후 확정",
} as const;

/**
 * 외부 창작자 곡의 매장 BGM 신규 편입(store_eligible) 스위치.
 * 법무 검토(음저협·함저협 AI 활용곡 등록 시행 · 무허가 신탁관리업 소지 · 대법원 2023다290386)가 끝날 때까지 false.
 */
export const BGM_ENROLLMENT_OPEN = false;

export interface BgmSessionLike {
  user?: { admin?: boolean | null; role?: string | null } | null;
}

/**
 * 매장 BGM 플레이리스트를 열람·재생할 수 있는 운영자(관리자)인지 판정한다.
 * 비로그인(null)·일반 회원은 false — 외부 창작자 곡 공개·송출은 법무 검토 완료까지 중단.
 */
export function isBgmOperator(session: BgmSessionLike | null | undefined): boolean {
  const u = session?.user;
  return Boolean(u && (u.admin === true || u.role === "admin"));
}
