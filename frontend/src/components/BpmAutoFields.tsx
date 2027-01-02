"use client";
/**
 * 🎵 빠르기(BPM) 자동 채우기 입력 묶음 — 수노 프롬프트 붙여넣기 칸 + BPM 칸 + 안내.
 * /score(ScoreStudioView) · 내 방(ScorePanel) 공용. 상태는 useBpmAutoFill 훅이 들고 있다.
 */
import type { useBpmAutoFill } from "./useBpmAutoFill";
import { BPM_MAX, BPM_MIN } from "@/lib/score/bpm-auto";

type Auto = ReturnType<typeof useBpmAutoFill>;

export default function BpmAutoFields({
  auto,
  estimate,
  audioGuess,
  idPrefix = "score",
  compact = false,
}: {
  auto: Auto;
  /** 음원 예상 BPM 계산 상태(음원을 올리는 /score 에서만) */
  estimate?: "" | "working" | "done" | "none";
  /** 음원에서 찾은 예상 BPM(덮지 않았을 때도 안내 · 반값/두배 버튼 기준) */
  audioGuess?: number | null;
  idPrefix?: string;
  compact?: boolean;
}) {
  const { bpmStr, source, helperLabel, helperDraft, promptText, promptBpm } = auto;
  const promptApplied = promptBpm !== null && bpmStr === String(promptBpm) && source === "prompt";
  const half = audioGuess ? Math.round(audioGuess / 2) : null;
  const dbl = audioGuess ? audioGuess * 2 : null;

  return (
    <div className="bpm-box" data-score-bpm-section data-score-bpm-source={source || "none"}>
      <div className="bpm-head">
        <span className="bpm-title">
          🎵 빠르기(BPM) <span className="bpm-sub">— 아래 셋 중 하나로 저절로 채워집니다 (40~240 · 비우면 자동)</span>
        </span>
      </div>
      <label className="bpm-prompt-label" htmlFor={`${idPrefix}-prompt`}>
        <span className="bpm-prompt-title">
          📋 수노 프롬프트 · 곡 설명 붙여넣기 <span className="bpm-sub">(BPM 숫자를 찾아 BPM 칸에 채웁니다)</span>
        </span>
        <textarea
          id={`${idPrefix}-prompt`}
          className="field bpm-prompt"
          rows={compact ? 2 : 3}
          value={promptText}
          onChange={(e) => auto.onPromptChange(e.target.value)}
          placeholder="예: 한국 남성 팝 발라드, 68 BPM, emotional piano and warm strings… (수노 Style 칸이나 곡 설명을 그대로 붙여넣어도 돼요)"
          data-score-prompt
        />
      </label>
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
            data-score-bpm
          />
        </label>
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
      {promptText.trim() ? (
        promptBpm !== null ? (
          <p className="bpm-note bpm-note-ok" role="status" data-score-prompt-msg>
            ✅ 프롬프트에서 <b>{promptBpm} BPM</b>을 찾았어요
            {promptApplied ? " — BPM 칸에 넣었습니다." : " — 직접 넣은 값이 있어 그대로 두었어요."}
            {!promptApplied ? (
              <button type="button" className="btn-sub ml-1 px-2 py-0.5 text-[0.68rem]" onClick={() => auto.applyPromptBpm()} data-score-prompt-apply>
                {promptBpm} BPM 넣기
              </button>
            ) : null}
          </p>
        ) : (
          <p className="bpm-note" data-score-prompt-msg>
            BPM 숫자를 찾지 못했어요 — 예: 「~68 BPM」 · 「68bpm」 · 「BPM: 68」
          </p>
        )
      ) : null}
      {estimate === "working" ? (
        <p className="bpm-note" role="status" data-score-bpm-estimate>
          🎧 음원에서 예상 BPM을 재는 중…
        </p>
      ) : null}
      {estimate === "done" && audioGuess ? (
        <p className="bpm-note" role="status" data-score-bpm-estimate>
          🎧 음원에서 찾은 예상 BPM: <b>{audioGuess}</b>
          {source === "audio" ? "" : bpmStr ? " (이미 넣은 값이 있어 그대로 두었어요)" : " — BPM 칸에 넣었어요"}
          {source === "audio" && bpmStr !== String(audioGuess) ? (
            <button type="button" className="btn-sub ml-1 px-2 py-0.5 text-[0.68rem]" onClick={() => auto.applyAudioBpm(audioGuess)} data-score-bpm-restore>
              {audioGuess} BPM 넣기
            </button>
          ) : null}
          {half !== null && half >= BPM_MIN && half <= BPM_MAX ? (
            <button type="button" className="btn-sub ml-1 px-2 py-0.5 text-[0.68rem]" onClick={() => auto.applyAudioBpm(half)} data-score-bpm-half>
              반값 {half} BPM
            </button>
          ) : null}
          {dbl !== null && dbl >= BPM_MIN && dbl <= BPM_MAX ? (
            <button type="button" className="btn-sub ml-1 px-2 py-0.5 text-[0.68rem]" onClick={() => auto.applyAudioBpm(dbl)} data-score-bpm-double>
              두배 {dbl} BPM
            </button>
          ) : null}
        </p>
      ) : null}
      {estimate === "none" ? (
        <p className="bpm-note" data-score-bpm-estimate>
          음원에서 박자를 찾지 못했어요 — BPM 칸은 비워 두어도 자동으로 맞춥니다.
        </p>
      ) : null}
    </div>
  );
}
