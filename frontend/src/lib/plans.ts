import type { PlanTier, StudioMode, UserRole } from "./types";
import { STEM6_DISABLED_MESSAGE } from "./studio-params";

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
    note: "월 20곡 · 곡당 재처리 1회 · 간편 원클릭 마스터링(월 20곡 내) · 전문가용 화면 미리보기",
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
    note: "월 30곡 · 빠른 전문가 믹싱(2스템) · 간편 마스터링 실행 가능",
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
    note: "월 50곡 · 2스템(보컬·MR) 전문가 믹싱 · 재처리 3회 · 전문가 심사 우선 배정",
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
    note: "단일 매장 · 업종/시간대 플레이리스트 · 확인서는 법무 검토 후 확정",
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
    note: "다지점 · 지점별 채널 · 이용 안내 일괄 제공(법무 검토 후 확정)",
  },
};

/* ------------------------------------------------------------------ */
/* K-AI MUSIC 무료 오픈 베타 (2026-12-16 ~ 2027-02-28)                 */
/*  - 종료일은 /pricing(BETA_END=2027-02-28)·이용약관·CS 안내와 같다      */
/*  - 베타 기간에는 무료 회원도 월 5곡 + 간편·전문가 스튜디오 전 기능     */
/*  - 유료 플랜의 가격·한도는 이 설정과 무관하게 그대로                  */
/*  - 베타가 끝나면 자동으로 PLANS.free(월 2곡·맛보기)로 돌아간다        */
/* ------------------------------------------------------------------ */

export const FREE_BETA = {
  startIso: "2026-12-16T00:00:00+09:00",
  endIso: "2027-02-28T23:59:59+09:00",
  periodLabel: "2026-12-16 ~ 2027-02-28",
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

/** 스튜디오를 이번 달 실제로 몇 번 돌릴 수 있는지 — 화면 게이지와 안내가 서버 차단 기준과 같게 쓴다 */
export function studioMonthlyLimit(plan: PlanInfo): number {
  if (plan.simpleStudio === "none") return 0;
  // 베타 종료 후 무료 회원은 간편 마스터링 맛보기 1회뿐이다 (/api/studio/process countTrialUsage)
  if (plan.simpleStudio === "trial") return 1;
  return plan.monthlyUploads;
}

export interface StudioEntitlement {
  allowed: boolean;
  /** 일반회원의 전문가용 탭처럼 화면은 열리지만 실행/저장은 막는 상태 */
  previewOnly: boolean;
  reason: string | null;
}

export function studioEntitlement(tier: PlanTier, mode: StudioMode): StudioEntitlement {
  // 2027-01-02 법무 차단선 — 6스템(master_pro) 분리는 가중치 라이선스 검토 중이라 신규 실행을 막는다.
  // (과거 저장된 master_pro 작업 결과 조회는 이 함수를 거치지 않는다 — 읽기 호환 유지)
  if (mode === "master_pro") {
    return { allowed: false, previewOnly: false, reason: STEM6_DISABLED_MESSAGE };
  }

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

/** 포인트 상점 (설계서 v3.1) — 6스템(다중 스템) 상품은 2027-01-02 법무 차단선으로 제외 */
export const POINT_SHOP = [
  { id: "stem2_mix", label: "2스템 믹싱", cost: 300 },
  { id: "boost_24h", label: "24시간 상단 부스트", cost: 500 },
  { id: "shorts_video", label: "쇼츠 영상", cost: 400 },
  { id: "upload_slot", label: "업로드 +1곡", cost: 200 },
  { id: "remaster", label: "재마스터링", cost: 200 },
] as const;

/** 3.3% 원천징수 — 개인 정산 */
export const WITHHOLDING_RATE = 0.033;

/* ------------------------------------------------------------------ */
/* 무료 · 유료 포지션 비교표 (홈 · 비로그인 포함 누구나)                 */
/*  값은 위 PLANS / FREE_BETA 에서 그대로 읽는다.                        */
/* ------------------------------------------------------------------ */

const wonKrw = (n: number) => `${n.toLocaleString("en-US")}원`;

export interface PositionCard {
  id: "beta" | "free" | "general" | "silver" | "gold";
  label: string;
  period?: string;
  priceLabel: string;
  items: string[];
  tone: "beta" | "free" | "paid";
  current: boolean;
}

export const PRICING_POSITION_NOTICE =
  "현재는 유료 결제·구독 기능이 아직 없어 어떤 요금도 청구되지 않으며, 베타 종료 후에도 결제 기능이 도입되기 전까지 자동 유료 전환은 없습니다.";

/** 지금(무료 오픈 베타) → 무료(베타 종료 후) → 일반 → 실버 → 골드 5개 포지션 */
export function positionCards(): PositionCard[] {
  const betaEnd = FREE_BETA.periodLabel.split("~").pop()?.trim() ?? FREE_BETA.periodLabel;
  return [
    {
      id: "beta",
      label: "지금 · 무료 오픈 베타",
      period: `~${betaEnd}`,
      priceLabel: wonKrw(FREE_BETA_PLAN.priceKrw),
      items: [`월 ${FREE_BETA_PLAN.monthlyUploads}곡`, "전 기능 무료 개방 (현재 결제 기능 없음)"],
      tone: "beta",
      current: isFreeBetaActive(),
    },
    {
      id: "free",
      label: "무료 (베타 종료 후)",
      priceLabel: wonKrw(PLANS.free.priceKrw),
      items: [`월 ${PLANS.free.monthlyUploads}곡`, "5단계 진단", "간편 마스터링 맛보기", `재처리 ${PLANS.free.retriesPerSong}회`],
      tone: "free",
      current: false,
    },
    {
      id: "general",
      label: "일반 (준비 중)",
      priceLabel: `월 ${wonKrw(PLANS.general.priceKrw)}`,
      items: [`월 ${PLANS.general.monthlyUploads}곡`, `곡당 재처리 ${PLANS.general.retriesPerSong}회`],
      tone: "paid",
      current: false,
    },
    {
      id: "silver",
      label: "실버 (준비 중)",
      priceLabel: `월 ${wonKrw(PLANS.silver.priceKrw)}`,
      items: [`월 ${PLANS.silver.monthlyUploads}곡`, "전문가 스튜디오", `재처리 ${PLANS.silver.retriesPerSong}회`],
      tone: "paid",
      current: false,
    },
    {
      id: "gold",
      label: "골드 (준비 중)",
      priceLabel: `월 ${wonKrw(PLANS.gold.priceKrw)}`,
      items: [`월 ${PLANS.gold.monthlyUploads}곡`, "전문가 스튜디오", "2스템(보컬·MR)", `재처리 ${PLANS.gold.retriesPerSong}회`],
      tone: "paid",
      current: false,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* 매장 BGM 수익·정산 — 도입 예정 기준 (단일 출처)                        */
/*  HomeView(수익·정산 안내 · FAQ ⑥) · BgmView · lib/cs.ts · lib/cs-ai.ts */
/*  공용. 특정 사용 기간·보장 기간은 두지 않는다(문구에도 적지 않는다).     */
/* ------------------------------------------------------------------ */

const SP = {
  creatorPct: 55,
  performancePoolPct: 5,
  operationPct: 40,
  cashMinKrw: 10000,
  pointMinKrw: 1000,
  withholdingPct: 3.3,
  payoutDayLabel: "익월 10일",
} as const;

export const SETTLEMENT_POLICY = {
  ...SP,
  /** ① 수익 발생 시점 */
  accrualText:
    "3차 전문가 심사 통과(PREMIUM/SELECTED) 후 매장 유료 구독 매출이 실제로 발생하고, 내 곡이 유료 매장에서 실제 송출된 달부터 매월 집계합니다. 별도의 사용 보장 기간을 두지 않으며, 송출이 이어지는 동안 계속 집계됩니다.",
  /** ② 배분 비율 */
  shareText: `매장 BGM 순매출(결제액 − 부가가치세·PG 수수료·환불 등 직접비용)의 창작자 ${SP.creatorPct}% · 성과 풀 ${SP.performancePoolPct}% · 운영 ${SP.operationPct}%`,
  netSalesText:
    "순매출 기준: 실제 결제액에서 부가가치세·PG 결제수수료·환불 등 직접비용만 차감합니다(운영비 등 기타 비용은 임의 차감하지 않음).",
  /** ③ 최소 지급 기준액 & 지급 방식 (도입 예정) */
  cashText: `현금(계좌 입금): 누적 수익 ${SP.cashMinKrw.toLocaleString("en-US")}원 이상 시 ${SP.payoutDayLabel} 지급(개인 ${SP.withholdingPct}% 원천징수).`,
  pointText: `앱 내 포인트 전환(선택): 누적 수익 ${SP.pointMinKrw.toLocaleString("en-US")}원 이상부터 현금 대신 포인트로 전환 가능(향후 구독료·유료 기능에 사용).`,
  carryOverText: "기준액 미만은 소멸하지 않고 다음 달로 자동 이월.",
  /** ④ 현재 상태 정직 고지 */
  statusText:
    "현재 매장 BGM 유료 구독·정산·출금 기능은 준비 중이며, 실제 수익 집계와 지급은 유료 구독 도입 시점부터 시작됩니다. (위 최소 지급액·포인트 전환은 도입 예정 기준입니다.)",
} as const;
