import { isDemoMode, isEngineConfigured, isR2Configured } from "./env";
import { getServiceClient } from "./supabase";
import { presignGet } from "./r2";
import { analyzeSong } from "./audio-engine";
import { aiStageLabel } from "./scoring";
import { mapSongRow } from "./mappers";
import { runBlindAutoAssignment } from "./review-assignment-server";
import { isDemoFallbackDetail } from "./review-assignment";
import type { Song } from "./types";

/**
 * 업로드 이후 1단계(1차 AI 청음) 처리.
 * - GPU 워커가 설정돼 있으면 /analyze 로 실제 청음 점수를 받는다.
 * - 워커가 없으면 데모 모드에서만 결정적(deterministic) 샘플 점수를 만든다.
 */

export interface AnalysisOutcome {
  ok: boolean;
  score: number | null;
  detail: Record<string, unknown> | null;
  stageLabel: string | null;
  demo: boolean;
  error: string | null;
}

/** 곡 ID 해시 기반 70~93점 — 같은 곡은 항상 같은 데모 점수 */
export function demoAnalyzeScore(seed: string): { score: number; detail: Record<string, unknown> } {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 100000;
  const score = 70 + (h % 24);
  return {
    score,
    detail: {
      demo: true,
      loudness_lufs: -14.6,
      true_peak_dbtp: -1.4,
      crest_db: 11.2,
      stereo_width_pct: 108,
      harshness_2_6k: 0.41,
      sibilance_5_8k: 0.33,
      clipping_ratio: 0.0002,
      dc_offset: 0.0001,
      stems: { vocals: 0.38, drums: 0.27, bass: 0.21, other: 0.14 },
      engine: "demo-fallback",
    },
  };
}

/** 1차 AI 청음 실행 + songs 행 갱신 (stage 1 → 2 또는 재생성 권장 종결) */
export async function runFirstPassAnalysis(song: Song): Promise<AnalysisOutcome> {
  let score: number | null = null;
  let detail: Record<string, unknown> | null = null;
  let demo = false;
  let error: string | null = null;

  if (isEngineConfigured() && isR2Configured() && !isDemoMode()) {
    try {
      const url = await presignGet(song.wavKey, 1800);
      const result = await analyzeSong({ songId: song.id, url, durationSec: song.durationSec });
      if (result.ok && result.score !== null) {
        score = Math.round(result.score * 100) / 100;
        detail = result.detail;
      } else {
        error = result.error ?? "analyze 결과 없음";
      }
    } catch (err) {
      error = (err as Error).message;
    }
  } else if (isDemoMode()) {
    // 체험 모드에서만 임시 점수를 만든다. 체험 모드가 아닌데 엔진 설정이 빠졌으면 점수를 만들지 않는다(심사 배정 금지).
    demo = true;
    const mock = demoAnalyzeScore(song.id);
    score = mock.score;
    detail = mock.detail;
  } else {
    error = "engine_not_configured";
  }

  if (score === null) {
    return { ok: false, score: null, detail: null, stageLabel: null, demo, error: error ?? "분석 실패" };
  }
  // 점수는 0~100 만 인정한다 — 범위 밖이면 저장·배정을 멈춘다
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    return { ok: false, score: null, detail, stageLabel: null, demo, error: "bad_score_range" };
  }
  // demo-fallback(데모 점수)은 실제 청음이 아니다 — 2차 심사 배정·차순위 등록을 절대 호출하지 않는다
  const simulated = demo || isDemoFallbackDetail(detail);

  const label = aiStageLabel(score);
  const passed = score >= 70;
  const db = getServiceClient();
  const { error: saveErr } = await db
    .from("songs")
    .update({
      ai_score: score,
      ai_detail: detail,
      ai_stage_label: label,
      stage: passed ? 2 : 1,
      status: passed ? "in_review" : "completed",
      final_grade: passed ? "PENDING" : "NEEDS_REWORK",
      rejection_reason: passed ? null : "1차 AI 청음 70점 미만 — 스튜디오 보정 후 재업로드 권장",
      updated_at: new Date().toISOString(),
    })
    .eq("id", song.id);
  if (saveErr) {
    // 점수 저장 실패 → 배정 중단
    return { ok: false, score, detail, stageLabel: label, demo: simulated, error: `점수 저장 실패: ${saveErr.message}` };
  }

  const { error: eventErr } = await db.from("review_events").insert({
    song_id: song.id,
    stage: 1,
    event: passed ? "ai_passed" : "ai_needs_rework",
    payload: { score, label },
  });
  if (eventErr) {
    return { ok: false, score, detail, stageLabel: label, demo: simulated, error: `심사 기록 저장 실패: ${eventErr.message}` };
  }

  // 실제 1→2단계 승급은 여기서 일어난다(업로드 완료·스튜디오 제출·다시 분석 공통) → 평가단 자동 배정.
  // 데모 점수(demo-fallback)는 실제 청음이 아니므로 배정하지 않는다.
  if (passed && !simulated) {
    await runBlindAutoAssignment(db, { songIds: [song.id] }).catch((e) => {
      console.error("[song-service] blind auto-assign failed:", (e as Error).message);
    });
  }

  return { ok: true, score, detail, stageLabel: label, demo: simulated, error: null };
}

export async function fetchSongRow(songId: string): Promise<Song | null> {
  const db = getServiceClient();
  const { data, error } = await db.from("songs").select("*").eq("id", songId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapSongRow(data as Record<string, unknown>) : null;
}
