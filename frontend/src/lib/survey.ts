import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 유료 전환 의향 설문 — 문구·이유·게이트 규칙을 한 곳에 모은다.
 *
 * 노출 규칙 (2026-12-18 사용자 확정)
 *  · AI 믹싱·마스터링을 2회 마친 회원이 3번째 업로드·실행을 할 때 딱 한 번 묻는다.
 *  · 응답을 제출해야 다음 업로드·실행으로 진행된다. (서버에서도 막는다)
 *  · 한 번 응답한 회원에게는 다시 묻지 않는다. (beta_surveys.user_id unique)
 */

export interface SurveyReasonDef {
  code: SurveyReasonCode;
  label: string;
}

export type SurveyReasonCode =
  | "quality"
  | "distribution"
  | "price_value"
  | "no_difference"
  | "free_alternative"
  | "rare_use_cost";

export const SURVEY_QUESTION =
  "더 나은 AI 믹싱·마스터링 서비스를 준비하기 위해 짧은 의견을 여쭙습니다. 향후 정식 유료 서비스로 전환된다면 계속 이용하실 의향이 있으신가요? 솔직한 답변이 큰 도움이 됩니다.";

/** 2회 사용 완료 후 3번째 사용부터 */
export const SURVEY_THRESHOLD = 2;

export const SURVEY_REASONS: { yes: SurveyReasonDef[]; no: SurveyReasonDef[] } = {
  yes: [
    { code: "quality", label: "믹싱·마스터링 결과물 음질이 만족스러워서" },
    { code: "distribution", label: "유통사 규격·음압 체크를 한 번에 해결할 수 있어서" },
    { code: "price_value", label: "월 1~2만 원대 적정 요금이면 시간 절약 가치가 있어서" },
  ],
  no: [
    { code: "no_difference", label: "원곡 대비 믹싱·마스터링 차이를 크게 못 느껴서" },
    { code: "free_alternative", label: "다른 무료·저가 툴로도 충분하다고 느껴서" },
    { code: "rare_use_cost", label: "가끔만 사용하거나 비용이 부담돼서" },
  ],
};

export const SURVEY_COMMENT_MAX = 200;

/** 유료 전환 의향 설문 — 선호 요금제 문항 (찬성 응답자에게만, 두 가지 중 단일 선택·필수) */
export type SurveyPlanCode = "starter" | "pro";

export interface SurveyPlanDef {
  code: SurveyPlanCode;
  label: string;
  price: string;
  qty: string;
  features: string;
}

export const SURVEY_PLAN_QUESTION = "유료로 전환되면 어떤 요금제를 이용하실 것 같나요?";

export const SURVEY_PLANS: SurveyPlanDef[] = [
  {
    code: "starter",
    label: "Starter",
    price: "월 ₩6,900 ($4.90)",
    qty: "월 30곡",
    features: "24bit · 2스템(보컬·MR) 믹싱 · 악보 확대",
  },
  {
    code: "pro",
    label: "Pro",
    price: "월 ₩12,900 ($9.90)",
    qty: "월 80곡", // /pricing 카드·CS 안내와 동일한 실제 한도(무제한 아님)
    features: "2스템(보컬·MR) 밸런서 · 전문가 우선 심사 · AI 작사·악보 확대",
  },
];

export function isSurveyPlan(code: string): code is SurveyPlanCode {
  return SURVEY_PLANS.some((p) => p.code === code);
}

export function planLabel(code: string | null | undefined): string {
  return SURVEY_PLANS.find((p) => p.code === code)?.label ?? "";
}

export function reasonDefs(willing: boolean): SurveyReasonDef[] {
  return willing ? SURVEY_REASONS.yes : SURVEY_REASONS.no;
}

export function isSurveyReason(willing: boolean, code: string): boolean {
  return reasonDefs(willing).some((r) => r.code === code);
}

export function reasonLabel(code: string): string {
  return [...SURVEY_REASONS.yes, ...SURVEY_REASONS.no].find((r) => r.code === code)?.label ?? code;
}

/* ------------------------------------------------------------------ */
/* 사용 횟수 · 응답 상태                                              */
/* ------------------------------------------------------------------ */

/**
 * 회원의 누적 사용 횟수.
 *  · 스튜디오 작업(큐 전달·처리·완료) 1건 = 1회
 *  · 스튜디오를 거치지 않고 직접 올린 곡(draft 제외) 1건 = 1회
 * 스튜디오 결과를 곡으로 접수한 경우(studio_job_id 있음)는 중복 계산하지 않는다.
 */
export async function countUsage(db: SupabaseClient, userId: string): Promise<number> {
  const [jobs, uploads] = await Promise.all([
    db
      .from("studio_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("status", ["dispatched", "running", "succeeded"]),
    db
      .from("songs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .neq("status", "draft")
      .is("studio_job_id", null),
  ]);
  if (jobs.error) throw new Error(`사용 횟수 조회 실패: ${jobs.error.message}`);
  if (uploads.error) throw new Error(`사용 횟수 조회 실패: ${uploads.error.message}`);
  return (jobs.count ?? 0) + (uploads.count ?? 0);
}

export interface SurveyState {
  usageCount: number;
  threshold: number;
  responded: boolean;
  required: boolean;
  /** 관리자(설문 대상 아님) — /api/survey/status 응답에만 채워진다 */
  exempt?: boolean;
  /** 모달에서 '나중에'로 24시간 미뤄 둔 상태 — /api/survey/status 응답에만 채워진다 */
  deferred?: boolean;
  answeredAt: string | null;
  willing: boolean | null;
  planChoice: SurveyPlanCode | null;
  comment: string | null;
  question: string;
  planQuestion: string;
  plans: SurveyPlanDef[];
  reasons: { yes: SurveyReasonDef[]; no: SurveyReasonDef[] };
}

export async function getSurveyState(db: SupabaseClient, userId: string): Promise<SurveyState> {
  const [usageCount, response] = await Promise.all([
    countUsage(db, userId),
    db.from("beta_surveys").select("willing,plan_choice,comment,created_at").eq("user_id", userId).maybeSingle(),
  ]);
  if (response.error) throw new Error(`설문 응답 조회 실패: ${response.error.message}`);

  const row = response.data as {
    willing: boolean;
    plan_choice: string | null;
    comment: string | null;
    created_at: string;
  } | null;
  const responded = Boolean(row);
  return {
    usageCount,
    threshold: SURVEY_THRESHOLD,
    responded,
    required: usageCount >= SURVEY_THRESHOLD && !responded,
    answeredAt: row?.created_at ?? null,
    willing: row ? Boolean(row.willing) : null,
    planChoice: row?.plan_choice && isSurveyPlan(row.plan_choice) ? row.plan_choice : null,
    comment: row?.comment ?? null,
    question: SURVEY_QUESTION,
    planQuestion: SURVEY_PLAN_QUESTION,
    plans: SURVEY_PLANS,
    reasons: SURVEY_REASONS,
  };
}

/* ------------------------------------------------------------------ */
/* 자동 집계                                                          */
/* ------------------------------------------------------------------ */

export interface SurveySummary {
  total: number;
  yesCount: number;
  noCount: number;
  /** 0~100, 소수 1자리 */
  yesPct: number;
  noPct: number;
  reasons: { code: string; label: string; side: "yes" | "no"; count: number; pct: number }[];
  /** 찬성 응답자 선호 요금제 — pct는 찬성 응답자 수 기준 */
  plans: { code: SurveyPlanCode; label: string; count: number; pct: number }[];
  /** 최근 14일 일별 응답 수 */
  daily: { date: string; yes: number; no: number }[];
  /** 최근 응답(익명) — 관리자 화면용 */
  recent: { at: string; willing: boolean; plan_choice: SurveyPlanCode | null; reasons: string[]; comment: string | null }[];
  generatedAt: string;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export async function summarizeSurveys(db: SupabaseClient, recentLimit = 12): Promise<SurveySummary> {
  const { data, error } = await db
    .from("beta_surveys")
    .select("willing,plan_choice,reasons,comment,created_at")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`설문 집계 실패: ${error.message}`);

  const rows = (data ?? []) as {
    willing: boolean;
    plan_choice: string | null;
    reasons: string[] | null;
    comment: string | null;
    created_at: string;
  }[];
  const total = rows.length;
  const yesCount = rows.filter((r) => r.willing).length;
  const noCount = total - yesCount;

  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const code of row.reasons ?? []) counts.set(code, (counts.get(code) ?? 0) + 1);
  }

  const reasons = [
    ...SURVEY_REASONS.yes.map((r) => ({ ...r, side: "yes" as const })),
    ...SURVEY_REASONS.no.map((r) => ({ ...r, side: "no" as const })),
  ].map((r) => {
    const count = counts.get(r.code) ?? 0;
    return {
      code: r.code,
      label: r.label,
      side: r.side,
      count,
      pct: total === 0 ? 0 : round1((count / total) * 100),
    };
  });

  // 찬성 응답자 선호 요금제 (찬성 응답자 수 기준 비율)
  const planCounts = new Map<string, number>();
  for (const row of rows) {
    if (!row.willing) continue;
    if (row.plan_choice && isSurveyPlan(row.plan_choice)) {
      planCounts.set(row.plan_choice, (planCounts.get(row.plan_choice) ?? 0) + 1);
    }
  }
  const plans = SURVEY_PLANS.map((p) => {
    const count = planCounts.get(p.code) ?? 0;
    return {
      code: p.code,
      label: p.label,
      count,
      pct: yesCount === 0 ? 0 : round1((count / yesCount) * 100),
    };
  });

  // 최근 14일(한국 시간 기준 날짜) 일별 응답 수
  const days: { date: string; yes: number; no: number }[] = [];
  const todayKst = new Date(Date.now() + 9 * 3600 * 1000);
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(todayKst.getTime() - i * 86_400_000);
    days.push({ date: d.toISOString().slice(0, 10), yes: 0, no: 0 });
  }
  for (const row of rows) {
    const kst = new Date(new Date(row.created_at).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const bucket = days.find((d) => d.date === kst);
    if (!bucket) continue;
    if (row.willing) bucket.yes += 1;
    else bucket.no += 1;
  }

  return {
    total,
    yesCount,
    noCount,
    yesPct: total === 0 ? 0 : round1((yesCount / total) * 100),
    noPct: total === 0 ? 0 : round1((noCount / total) * 100),
    reasons,
    plans,
    daily: days,
    recent: rows.slice(0, recentLimit).map((r) => ({
      at: r.created_at,
      willing: r.willing,
      plan_choice: r.plan_choice && isSurveyPlan(r.plan_choice) ? r.plan_choice : null,
      reasons: r.reasons ?? [],
      comment: r.comment ?? null,
    })),
    generatedAt: new Date().toISOString(),
  };
}
