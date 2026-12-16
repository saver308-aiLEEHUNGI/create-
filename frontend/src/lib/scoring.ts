import type { SongGrade } from "./types";

/**
 * 심사 점수 계산 — API·크론·DB 함수가 같은 가중치를 쓰도록 한 곳에 둔다.
 * (supabase/schema.sql 의 refresh_chart_score() 와 동일한 가중치: 20/35/15/30)
 */

export const CHART_WEIGHTS = { ai: 0.2, blind: 0.35, percentile: 0.15, expert: 0.3 } as const;

export interface ScoreInput {
  aiScore: number | null;
  blindScore: number | null;
  topPct: number | null;
  expertScore: number | null;
  playCount?: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** 상위 % → 점수 (상위 1% = 97, 상위 10% = 70, 상위 50% = 0) */
export function percentileScore(topPct: number | null): number {
  if (topPct === null || Number.isNaN(topPct)) return 50;
  if (topPct <= 1) return 97;
  if (topPct >= 50) return 0;
  return clamp(100 - topPct * 3, 0, 100);
}

export function computeChartScore(input: ScoreInput): number {
  const { aiScore, blindScore, topPct, expertScore } = input;
  const ai = aiScore ?? 0;
  const blind = blindScore ?? 0;
  const expert = expertScore ?? 0;
  const base =
    CHART_WEIGHTS.ai * ai +
    CHART_WEIGHTS.blind * blind +
    CHART_WEIGHTS.percentile * percentileScore(topPct) +
    CHART_WEIGHTS.expert * expert;
  // 재생 보너스: 로그 스케일 최대 5점 (재생수 조작으로 차트를 흔들지 못하게 상한을 둔다)
  const playBonus = input.playCount && input.playCount > 0 ? Math.min(5, Math.log10(input.playCount + 1) * 1.6) : 0;
  return round2(clamp(base + playBonus, 0, 100));
}

/** 최종 등급: 3차 전문가까지 끝난 곡 */
export function finalGrade(input: { aiScore: number | null; blindScore: number | null; expertScore: number | null; topPct: number | null }): SongGrade {
  const ai = input.aiScore ?? 0;
  const blind = input.blindScore ?? 0;
  const expert = input.expertScore ?? 0;
  const weighted = 0.2 * ai + 0.3 * blind + 0.5 * expert;
  if (weighted >= 88 && (input.topPct ?? 100) <= 3) return "PREMIUM";
  if (weighted >= 75) return "SELECTED";
  return "OPEN";
}

/** 상위 % (1위 = 1/total) */
export function ratioOrNull(betterRank: number, total: number): number | null {
  if (!total || total <= 0) return null;
  return Math.round((betterRank / total) * 10000) / 100;
}

/** 1차 AI 청음 점수 → 5단계 분류 라벨 */
export function aiStageLabel(score: number): string {
  if (score >= 90) return "우수 후보 (PREMIUM 후보)";
  if (score >= 80) return "통과 (SELECTED 후보)";
  if (score >= 70) return "보완 권장";
  return "재생성 권장";
}

/** 창작자 보상 포인트 */
export const REWARD_POINTS = { expertEntry: 500, premium: 1000, blindReview: 100 } as const;

/** 개인 정산 3.3% 원천징수 */
export function settlementAmounts(gross: number, rate = 0.033) {
  const withholding = Math.floor(gross * rate);
  return { gross, withholding, net: gross - withholding };
}
