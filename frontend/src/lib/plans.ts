import type { PlanTier, StudioMode, UserRole } from "./types";

export interface PlanInfo {
  tier: PlanTier;
  label: string;
  priceKrw: number;
  monthlyUploads: number;
  /** 곡 1개당 재처리(스튜디오 재실행) 허용 횟수 */
  retriesPerSong: number;
  simpleStudio: "full" | "trial" | "none";
  proStudio: "full" | "preview" | "none";
  /** 포인트 상점에서 추가 구매 가능한 업로드 슬롯 */
  extraUploadPointCost: number;
  note: string;
}

export const PLANS: Record<PlanTier, PlanInfo> = {
  free: {
    tier: "free",
    label: "무료 베이직",
    priceKrw: 0,
    monthlyUploads: 2,
    retriesPerSong: 0,
    simpleStudio: "trial",
    proStudio: "preview",
    extraUploadPointCost: 200,
    note: "월 2곡 업로드 · 5단계 진단 · 블라인드 평가 참여 · 간편 마스터링 1회 맛보기",
  },
  general: {
    tier: "general",
    label: "일반 회원",
    priceKrw: 10000,
    monthlyUploads: 20,
    retriesPerSong: 1,
    simpleStudio: "full",
    proStudio: "preview",
    extraUploadPointCost: 200,
    note: "월 20곡 · 간편 원클릭 마스터링 무제한 · 전문가용 화면 미리보기",
  },
  silver: {
    tier: "silver",
    label: "실버 회원",
    priceKrw: 15000,
    monthlyUploads: 30,
    retriesPerSong: 2,
    simpleStudio: "full",
    proStudio: "full",
    extraUploadPointCost: 200,
    note: "월 30곡 · 빠른 전문가 믹싱 · 최고의 마스터링 스튜디오 실행 가능",
  },
  gold: {
    tier: "gold",
    label: "골드 회원",
    priceKrw: 20000,
    monthlyUploads: 50,
    retriesPerSong: 3,
    simpleStudio: "full",
    proStudio: "full",
    extraUploadPointCost: 200,
    note: "월 50곡 · 6스템 마스터링 · 재처리 3회 · 전문가 심사 우선 배정",
  },
  store_basic: {
    tier: "store_basic",
    label: "매장 BGM (일반)",
    priceKrw: 5900,
    monthlyUploads: 2,
    retriesPerSong: 0,
    simpleStudio: "none",
    proStudio: "none",
    extraUploadPointCost: 200,
    note: "단일 매장 · 협회 미신탁 확인서 발급 · 업종/시간대 플레이리스트",
  },
  store_pro: {
    tier: "store_pro",
    label: "매장 BGM (대형/다지점)",
    priceKrw: 9900,
    monthlyUploads: 2,
    retriesPerSong: 0,
    simpleStudio: "none",
    proStudio: "none",
    extraUploadPointCost: 200,
    note: "다지점 · 지점별 채널 · 확인서 일괄 발급",
  },
};

/* ------------------------------------------------------------------ */
/* AI MIXMASTER 무료 오픈 베타 (2026-12-16 ~ 2027-02-15)                */
/*  - 베타 기간에는 무료 회원도 월 5곡 + 간편·전문가 스튜디오 전 기능     */
/*  - 유료 플랜(일반·실버·골드)의 가격·한도는 이 설정과 무관하게 그대로   */
/*  - 베타가 끝나면 자동으로 PLANS.free(월 2곡·맛보기)로 돌아간다        */
/* ------------------------------------------------------------------ */

export const FREE_BETA = {
  startIso: "2026-12-16T00:00:00+09:00",
  endIso: "2027-02-15T23:59:59+09:00",
  periodLabel: "2026-12-16 ~ 2027-02-15",
  monthlyUploads: 5,
  retriesPerSong: 1,
} as const;

export function isFreeBetaActive(at: Date = new Date()): boolean {
  const t = at.getTime();
  return t >= Date.parse(FREE_BETA.startIso) && t <= Date.parse(FREE_BETA.endIso);
}

/** 베타 기간에만 쓰이는 무료 회원 실효 플랜 (가격은 0원 유지, 전 기능 개방) */
export const FREE_BETA_PLAN: PlanInfo = {
  ...PLANS.free,
  label: "무료 오픈 베타",
  monthlyUploads: FREE_BETA.monthlyUploads,
  retriesPerSong: FREE_BETA.retriesPerSong,
  simpleStudio: "full",
  proStudio: "full",
  note: `월 ${FREE_BETA.monthlyUploads}곡 · 전 기능 개방(간편·전문가 스튜디오) · 재처리 ${FREE_BETA.retriesPerSong}회 · 5단계 진단 · 블라인드 평가 참여 · 무료 오픈 베타 ${FREE_BETA.periodLabel}`,
};

export function planOf(tier: string | null | undefined, at: Date = new Date()): PlanInfo {
  const plan = PLANS[(tier as PlanTier) ?? "free"] ?? PLANS.free;
  // 무료 회원은 베타 기간에만 전 기능 개방 플랜을 적용한다.
  if (plan.tier === "free" && isFreeBetaActive(at)) return FREE_BETA_PLAN;
  return plan;
}

export interface StudioEntitlement {
  allowed: boolean;
  /** 일반회원의 전문가용 탭처럼 화면은 열리지만 실행/저장은 막는 상태 */
  previewOnly: boolean;
  reason: string | null;
}

export function studioEntitlement(tier: PlanTier, mode: StudioMode): StudioEntitlement {
  const plan = planOf(tier);

  if (mode === "simple") {
    if (plan.simpleStudio === "none") {
      return { allowed: false, previewOnly: false, reason: "매장 BGM 요금제는 스튜디오를 사용하지 않습니다." };
    }
    if (plan.simpleStudio === "trial") {
      return { allowed: true, previewOnly: false, reason: "무료 베이직은 간편 마스터링 1회 맛보기만 제공됩니다." };
    }
    return { allowed: true, previewOnly: false, reason: null };
  }

  if (plan.proStudio === "none") {
    return { allowed: false, previewOnly: false, reason: "전문가용 스튜디오는 실버·골드 회원 전용입니다." };
  }
  if (plan.proStudio === "preview") {
    return {
      allowed: false,
      previewOnly: true,
      reason: "일반회원은 전문가용 화면을 미리보기로만 열람할 수 있습니다. 실행·저장은 실버 회원부터 가능합니다.",
    };
  }
  return { allowed: true, previewOnly: false, reason: null };
}

/** 관리자 권한: users.role = admin 이거나 ADMIN_EMAILS 목록에 포함 */
export function isAdmin(role: UserRole | undefined, email: string | undefined, adminEmails: string[]): boolean {
  if (role === "admin") return true;
  if (!email) return false;
  return adminEmails.map((e) => e.trim().toLowerCase()).includes(email.toLowerCase());
}

/** 포인트 상점 6종 (설계서 v3.1) */
export const POINT_SHOP = [
  { id: "stem2_mix", label: "2스템 믹싱", cost: 300 },
  { id: "stem_multi", label: "다중 스템 믹싱", cost: 600 },
  { id: "boost_24h", label: "24시간 상단 부스트", cost: 500 },
  { id: "shorts_video", label: "쇼츠 영상", cost: 400 },
  { id: "upload_slot", label: "업로드 +1곡", cost: 200 },
  { id: "remaster", label: "재마스터링", cost: 200 },
] as const;

/** 3.3% 원천징수 — 개인 정산 */
export const WITHHOLDING_RATE = 0.033;
