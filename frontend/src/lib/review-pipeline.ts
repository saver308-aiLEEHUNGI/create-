import type { Song, SongGrade, SongStage, StageStatus } from "./types";
import { finalGrade, REWARD_POINTS } from "./scoring";
import { BLIND_QUORUM, EXPERT_QUORUM } from "./review-assignment";

export { BLIND_QUORUM, EXPERT_QUORUM };

/**
 * 5단계 심사 파이프라인 — 상태 전이 규칙을 순수 함수로 분리해
 * API 라우트(/api/songs/[id]/advance)와 화면(내 방)이 같은 규칙을 쓴다.
 *
 * 1단계  AI 청음        : /analyze → ai_score (70점 미만이면 재생성 권장으로 종결)
 * 2단계  회원 블라인드  : 5인 × 90초 × 4항목 → blind_score
 * 3단계  3차 진출 판정  : 점수 있는 곡이 30곡 미만이면 블라인드 75점 이상,
 *                          30곡 이상이면 상위 10% 이내만 3차 진출, 아니면 OPEN 확정
 * 4단계  전문가 심사    : 3인 교차 → expert_score
 * 5단계  등급 확정      : PREMIUM / SELECTED → 차트·매장 배치, 포인트 지급
 */

export const STAGES: { stage: SongStage; label: string; short: string; detail: string }[] = [
  { stage: 1, label: "1차 AI 청음", short: "1차 AI 검사", detail: "GPU 청음 엔진이 음질·밸런스·구조를 분석 (즉시)" },
  { stage: 2, label: "2차 회원 블라인드", short: "2차 회원 블라인드", detail: "평가단 5인 · 최소 90초 청취 · 4항목 채점 · 배정 후 최대 3일(72시간) 내 완료" },
  { stage: 3, label: "3차 진출 판정", short: "3차 진출 판정", detail: "점수 곡 30곡 미만: 블라인드 75점 이상 / 30곡 이상: 상위 10% 이내 진출" },
  { stage: 4, label: "3차 전문가 심사", short: "3차 전문가 정밀", detail: "현업 작곡가 3인 교차 정밀 심사 · 배정 후 3일(72시간) 내 완료" },
  { stage: 5, label: "최종 등급 확정", short: "등급 확정", detail: "PREMIUM·SELECTED 확정 → 차트·매장 BGM 배치" },
];

/** 점수 있는 곡이 이 수 이상 모이면 상위 % 기준, 미만이면 절대 점수 기준을 쓴다 */
export const EXPERT_ENTRY_POOL_MIN = 30;
/** 상위 % 기준 3차 진출 컷 */
export const EXPERT_ENTRY_TOP_PCT = 10;
/** 점수 있는 곡이 30곡 미만일 때 3차 진출 절대 기준 (블라인드 0~100점) */
export const EXPERT_ENTRY_ABSOLUTE_SCORE = 75;

export function stageLabel(stage: SongStage): string {
  return STAGES.find((s) => s.stage === stage)?.label ?? `${stage}단계`;
}

export function stageStatuses(song: Pick<Song, "stage" | "aiScore" | "blindScore" | "blindCount" | "topPct" | "expertScore" | "expertCount" | "finalGrade" | "status">): StageStatus[] {
  const completed = song.status === "completed";
  return STAGES.map(({ stage, label, detail }) => {
    let state: StageStatus["state"] = "wait";
    let text = detail;

    if (stage === 1) {
      if (song.aiScore !== null) {
        state = "done";
        text = `AI ${song.aiScore}점`;
      } else {
        state = song.stage === 1 ? "now" : "wait";
      }
    } else if (stage === 2) {
      if (song.blindCount >= BLIND_QUORUM && song.blindScore !== null) {
        state = "done";
        text = `${song.blindCount}인 평균 ${song.blindScore}점`;
      } else if (song.stage === 2) {
        state = "now";
        text = `평가 ${song.blindCount}/${BLIND_QUORUM}인`;
      }
    } else if (stage === 3) {
      if (song.topPct !== null) {
        state = "done";
        text = `상위 ${song.topPct}%`;
      } else if (song.stage === 3) {
        state = "now";
      }
    } else if (stage === 4) {
      if (song.expertCount >= EXPERT_QUORUM && song.expertScore !== null) {
        state = "done";
        text = `전문가 3인 ${song.expertScore}점`;
      } else if (song.stage === 4) {
        state = "now";
        text = `심사 ${song.expertCount}/${EXPERT_QUORUM}인`;
      }
    } else {
      if (song.finalGrade && song.finalGrade !== "PENDING") {
        state = "done";
        text = gradeLabel(song.finalGrade);
      } else if (song.stage === 5 && !completed) {
        state = "now";
      }
    }
    return { stage, label, state, detail: text };
  });
}

export function gradeLabel(grade: SongGrade | null): string {
  switch (grade) {
    case "PREMIUM":
      return "PREMIUM (전문가·시장 적합성 확인)";
    case "SELECTED":
      return "SELECTED (AI·평가단 상위 후보)";
    case "OPEN":
      return "OPEN (기본검사 통과)";
    case "NEEDS_REWORK":
      return "재생성 권장";
    case "BGM":
      return "매장 BGM 인증";
    default:
      return "심사 중";
  }
}

export type Transition =
  | { kind: "blocked"; reason: string; need?: number }
  | { kind: "advanced"; stage: SongStage; message: string; awardPoints: number }
  | { kind: "finalized"; stage: SongStage; grade: SongGrade; message: string; awardPoints: number };

export interface TransitionContext {
  blindCount: number;
  blindScore: number | null;
  topPct: number | null;
  expertCount: number;
  expertScore: number | null;
  /** 블라인드 점수가 있는(집계된) 전체 곡 수 — 30곡 미만이면 절대 점수 기준 */
  scoredSongCount?: number;
}

export function evaluateAdvance(song: Song, ctx: TransitionContext): Transition {
  if (song.status === "completed") {
    return { kind: "blocked", reason: "이미 최종 등급이 확정된 곡입니다." };
  }

  switch (song.stage) {
    case 1: {
      if (song.aiScore === null) {
        return { kind: "blocked", reason: "1차 AI 청음 결과가 아직 없습니다. 잠시 후 다시 시도해 주세요." };
      }
      if (song.aiScore < 70) {
        return {
          kind: "finalized",
          stage: 1,
          grade: "NEEDS_REWORK",
          message: `1차 AI 청음 ${song.aiScore}점 — 재생성 권장. 스튜디오에서 음량·밸런스를 보정한 뒤 다시 업로드해 주세요.`,
          awardPoints: 0,
        };
      }
      return {
        kind: "advanced",
        stage: 2,
        message: `1차 AI 청음 ${song.aiScore}점 통과 → 2차 회원 블라인드(5인·90초)로 배정되었습니다.`,
        awardPoints: 0,
      };
    }
    case 2: {
      const count = Math.max(ctx.blindCount, song.blindCount);
      if (count < BLIND_QUORUM) {
        return { kind: "blocked", reason: `2차 블라인드 평가가 ${count}/${BLIND_QUORUM}인입니다. 5인이 모이면 자동 집계됩니다.`, need: BLIND_QUORUM - count };
      }
      if (ctx.blindScore === null) {
        return { kind: "blocked", reason: "블라인드 점수 집계에 실패했습니다. 잠시 후 다시 시도해 주세요." };
      }
      return {
        kind: "advanced",
        stage: 3,
        message: `2차 블라인드 ${ctx.blindScore}점 (${count}인) → 상위 % 판정으로 넘어갑니다.`,
        awardPoints: 0,
      };
    }
    case 3: {
      const blind = ctx.blindScore ?? song.blindScore;
      const scored = ctx.scoredSongCount ?? 0;

      // ① 점수 있는 곡이 30곡 미만: 상위 % 대신 절대 기준 (블라인드 75점 이상 진출)
      if (scored < EXPERT_ENTRY_POOL_MIN) {
        if (blind === null) {
          return { kind: "blocked", reason: "블라인드 점수 집계에 실패했습니다. 잠시 후 다시 시도해 주세요." };
        }
        if (blind < EXPERT_ENTRY_ABSOLUTE_SCORE) {
          return {
            kind: "finalized",
            stage: 3,
            grade: "OPEN",
            message: `2차 블라인드 ${blind}점 — 점수 있는 곡이 ${scored}곡(30곡 미만)일 때의 3차 진출 기준(블라인드 ${EXPERT_ENTRY_ABSOLUTE_SCORE}점 이상)에 들지 못해 OPEN 등급으로 확정되었습니다. OPEN 곡은 일반 차트·매장 BGM에는 노출되지 않습니다.`,
            awardPoints: 0,
          };
        }
        return {
          kind: "advanced",
          stage: 4,
          message: `2차 블라인드 ${blind}점(절대 기준 ${EXPERT_ENTRY_ABSOLUTE_SCORE}점 이상 · 점수 곡 ${scored}곡) → 3차 전문가 심사(3인)로 배정되었습니다. +${REWARD_POINTS.expertEntry}P 적립.`,
          awardPoints: REWARD_POINTS.expertEntry,
        };
      }

      // ② 점수 있는 곡이 30곡 이상: 기존 상위 10% 기준
      if (ctx.topPct === null) {
        return { kind: "blocked", reason: "상위 % 산출에 실패했습니다. 잠시 후 다시 시도해 주세요." };
      }
      if (ctx.topPct > EXPERT_ENTRY_TOP_PCT) {
        return {
          kind: "finalized",
          stage: 3,
          grade: "OPEN",
          message: `상위 ${ctx.topPct}% — 3차 전문가 진출 기준(상위 10%)에 들지 못해 OPEN 등급으로 확정되었습니다. OPEN 곡은 일반 차트·매장 BGM에는 노출되지 않습니다.`,
          awardPoints: 0,
        };
      }
      return {
        kind: "advanced",
        stage: 4,
        message: `상위 ${ctx.topPct}% → 3차 전문가 심사(3인)로 배정되었습니다. +${REWARD_POINTS.expertEntry}P 적립.`,
        awardPoints: REWARD_POINTS.expertEntry,
      };
    }
    case 4: {
      const count = Math.max(ctx.expertCount, song.expertCount);
      if (count < EXPERT_QUORUM) {
        return { kind: "blocked", reason: `전문가 심사가 ${count}/${EXPERT_QUORUM}인입니다. 3인이 끝나면 등급이 확정됩니다.`, need: EXPERT_QUORUM - count };
      }
      if (ctx.expertScore === null) {
        return { kind: "blocked", reason: "전문가 점수 집계에 실패했습니다." };
      }
      return {
        kind: "advanced",
        stage: 5,
        message: `3차 전문가 3인 ${ctx.expertScore}점 → 최종 등급을 확정합니다.`,
        awardPoints: 0,
      };
    }
    case 5: {
      const grade = finalGrade({
        aiScore: song.aiScore,
        blindScore: ctx.blindScore ?? song.blindScore,
        expertScore: ctx.expertScore ?? song.expertScore,
        topPct: ctx.topPct ?? song.topPct,
      });
      const award = grade === "PREMIUM" ? REWARD_POINTS.premium : 0;
      return {
        kind: "finalized",
        stage: 5,
        grade,
        message:
          grade === "PREMIUM"
            ? `PREMIUM 확정 — 전문가 차트·매장 BGM 최상위 배치. +${award}P 적립.`
            : grade === "SELECTED"
              ? "SELECTED 확정 — 일반 차트(TOP 50·장르 TOP 30)에 반영되었습니다."
              : "OPEN 확정 — 기본검사를 통과했습니다. OPEN 곡은 일반 차트·매장 BGM에는 노출되지 않으며, 스튜디오 보정 후 재도전할 수 있습니다.",
        awardPoints: award,
      };
    }
    default:
      return { kind: "blocked", reason: "알 수 없는 심사 단계입니다." };
  }
}
