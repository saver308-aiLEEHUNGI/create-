"use client";
/**
 * ⚙️ 고급 설정 (선택) — 빠르기(BPM) 직접 입력 (접힘 1줄 · 기본 닫힘).
 * /score(ScoreStudioView) · 내 방(ScorePanel) 공용. 상태는 useBpmAutoFill 훅이 들고 있다.
 *  · 평소에는 음원을 올리면 자동으로 잡힌 BPM 을 그대로 쓴다 (칸을 비워 두면 자동).
 *  · 느린 곡이 2배로 잘못 잡힐 때만 이 칸을 열어 숫자를 직접 넣거나 반값/두배/되돌리기 칩을 누른다.
 *  · 2027-01-02 사용자 요청으로 '수노 프롬프트 · 곡 설명 붙여넣기' 칸은 완전히 뺐다
 *    (있으면 "여기도 뭐 넣어야 하나?" 하고 헤매게 됨).
 */
import type { useBpmAutoFill } from "./useBpmAutoFill";
import { BPM_MAX, BPM_MIN } from "@/lib/score/bpm-auto";

type Auto = ReturnType<typeof useBpmAutoFill>;

/** 접힘 헤더 1줄 — /score · 내 방 공용 문구 */
export const BPM_ADVANCED_SUMMARY = "⚙️ 고급 설정 (선택) — 빠르기(BPM) 직접 입력";
/** 펼쳤을 때 맨 위 도움말 1줄 */
export const BPM_ADVANCED_HELP = "대부분은 자동이 맞아요. 느린 곡이 2배로 잘못 잡힐 때만 직접 적어 주세요.";

/** 접힘 상자 안 내용 — /score 에서는 details 안에, 내 방에서는 기존 '고급 설정' details 안에 들어간다 */
export function BpmAdvancedBody({
  auto,
  estimate,
  audioGuess,
  idPrefix = "score",
}: {
  auto: Auto;
  /** 음원 예상 BPM 계산 상태(음원을 올리는 /score 에서만) */
  estimate?: "" | "working" | "done" | "none";
  /** 음원에서 찾은 예상 BPM(덮지 않았을 때도 안내 · 반값/두배/되돌리기 버튼 기준) */
  audioGuess?: number | null;
  idPrefix?: string;
}) {
  const { bpmStr, source, helperLabel, helperDraft } = auto;
  const half = audioGuess ? Math.round(audioGuess / 2) : null;
  const dbl = audioGuess ? audioGuess * 2 : null;
  const guessStr = audioGuess ? String(audioGuess) : "";
  const isGuess = Boolean(audioGuess) && bpmStr === guessStr;

  return (
    <div className="bpm-adv-body" data-score-bpm-body data-score-bpm-source={source || "none"}>
      <p className="bpm-note" data-score-bpm-help>
        {BPM_ADVANCED_HELP}
      </p>
      <div className="bpm-row">
        <label className="bpm-input-label" htmlFor={`${idPrefix}-bpm`}>
          빠르기(BPM)
          <input
            id={`${idPrefix}-bpm`}
            className="score-ctl bpm-input"
            inputMode="numeric"
            placeholder="자동"
            value={bpmStr}
            onChange={(e) => auto.onBpmInput(e.target.value)}
            aria-label="빠르기 BPM"
            aria-describedby={`${idPrefix}-bpm-range`}
            data-score-bpm
          />
        </label>
        <span className="bpm-sub" id={`${idPrefix}-bpm-range`}>
          40~240 · 비우면 자동
        </span>
        {source === "helper" ? (
          <span className="bpm-note bpm-note-ok" role="status" data-score-bpm-helper-note>
            ✍️ 가사·프롬프트 도우미 최근 초안{helperLabel ? `(${helperLabel})` : ""}에서 {bpmStr} BPM을 가져왔어요 — 다르면 직접 고치세요
          </span>
        ) : null}
        {source === "manual" ? (
          <span className="bpm-note" data-score-bpm-manual-note>
            ✏️ 직접 입력한 값입니다
          </span>
        ) : null}
        {helperDraft && source !== "helper" ? (
          <span className="bpm-note">
            <button type="button" className="btn-sub px-2 py-0.5 text-[0.68rem]" onClick={() => auto.applyHelperBpm()} data-score-bpm-helper-apply>
              ✍️ 도우미 최근 초안{helperDraft.label ? `(${helperDraft.label})` : ""} {helperDraft.bpm} BPM 넣기
            </button>
          </span>
        ) : null}
      </div>
      {estimate === "working" ? (
        <p className="bpm-note" role="status" data-score-bpm-estimate>
          🎧 음원에서 예상 BPM을 재는 중…
        </p>
      ) : null}
      {estimate === "done" && audioGuess ? (
        <div className="bpm-est-wrap" data-score-bpm-estimate>
          <p className="bpm-note" role="status">
            🎧 음원에서 찾은 예상 BPM: <b>{audioGuess}</b>
            {isGuess ? " — BPM 칸에 넣었어요" : bpmStr ? " — 지금 칸에 있는 값과 달라요" : " — 지금은 비워 두어 자동으로 맞춰요"}
          </p>
          <div className="bpm-chips" role="group" aria-label="음원 예상 BPM 빠르게 바꾸기">
            {!isGuess ? (
              <button type="button" className="bpm-chip" onClick={() => auto.applyAudioBpm(audioGuess)} data-score-bpm-restore>
                ↩ 되돌리기 ({audioGuess} BPM)
              </button>
            ) : null}
            {half !== null && half >= BPM_MIN && half <= BPM_MAX ? (
              <button type="button" className="bpm-chip" onClick={() => auto.applyAudioBpm(half)} data-score-bpm-half>
                반값 {half} BPM
              </button>
            ) : null}
            {dbl !== null && dbl >= BPM_MIN && dbl <= BPM_MAX ? (
              <button type="button" className="bpm-chip" onClick={() => auto.applyAudioBpm(dbl)} data-score-bpm-double>
                두배 {dbl} BPM
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {estimate === "none" ? (
        <p className="bpm-note" data-score-bpm-estimate>
          음원에서 박자를 찾지 못했어요 — BPM 칸은 비워 두어도 자동으로 맞춥니다.
        </p>
      ) : null}
    </div>
  );
}

export default function BpmAutoFields({
  auto,
  estimate,
  audioGuess,
  idPrefix = "score",
  embedded = false,
}: {
  auto: Auto;
  /** 음원 예상 BPM 계산 상태(음원을 올리는 /score 에서만) */
  estimate?: "" | "working" | "done" | "none";
  /** 음원에서 찾은 예상 BPM(덮지 않았을 때도 안내 · 반값/두배/되돌리기 버튼 기준) */
  audioGuess?: number | null;
  idPrefix?: string;
  /** true 면 접힘 상자 없이 내용만 — ScorePanel 의 '고급 설정' 접힘 안에 넣을 때 */
  embedded?: boolean;
}) {
  if (embedded) {
    return <BpmAdvancedBody auto={auto} estimate={estimate} audioGuess={audioGuess} idPrefix={idPrefix} />;
  }
  return (
    <details className="bpm-box" data-score-bpm-section data-score-advanced data-score-bpm-source={auto.source || "none"}>
      <summary className="bpm-adv-summary" data-score-advanced-summary>
        {BPM_ADVANCED_SUMMARY}
      </summary>
      <BpmAdvancedBody auto={auto} estimate={estimate} audioGuess={audioGuess} idPrefix={idPrefix} />
    </details>
  );
}
