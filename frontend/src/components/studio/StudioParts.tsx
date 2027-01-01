"use client";

import { useRef, useState, type ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* 3단계 스텝 바 — ① 곡 올리기 → ② 마스터링 다듬기 → ③ 비교·저장        */
/* ------------------------------------------------------------------ */

export type StudioStep = 1 | 2 | 3;

/** 업로드 허용 오디오 — WAV 권장, MP3·FLAC·M4A·OGG 등은 업로드 전 24bit WAV로 자동 변환된다 */
export const AUDIO_ACCEPT = ".wav,.mp3,.flac,.m4a,.ogg,.aac,.opus,.weba,audio/*,audio/wav,audio/mpeg,audio/flac,audio/mp4,audio/ogg";
const AUDIO_EXT_RE = /\.(wav|mp3|flac|m4a|ogg|aac|opus|weba)$/i;

const STEP_LABELS: Record<StudioStep, { short: string; long: string }> = {
  1: { short: "곡 올리기", long: "곡 올리기·믹싱" },
  2: { short: "마스터링", long: "마스터링 다듬기" },
  3: { short: "비교·저장", long: "전/후 비교·저장" },
};

export function StepBar({ current, done1, done2 }: { current: StudioStep; done1: boolean; done2: boolean }) {
  const steps: StudioStep[] = [1, 2, 3];
  const doneOf = (s: StudioStep) => (s === 1 ? done1 : s === 2 ? done2 : false);
  return (
    <div className="stepper" role="list" aria-label="진행 단계">
      {steps.map((s) => {
        const state = s === current ? "active" : doneOf(s) ? "done" : "";
        return (
          <div key={s} role="listitem" className={`step-chip ${state}`} aria-current={s === current ? "step" : undefined}>
            <span className="num">{doneOf(s) && s !== current ? "✓" : s}</span>
            <span className="lbl">
              <span className="hidden sm:inline">{STEP_LABELS[s].long}</span>
              <span className="sm:hidden">{STEP_LABELS[s].short}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 스텝 카드 헤더                                                      */
/* ------------------------------------------------------------------ */

export function StepHead({
  no,
  title,
  sub,
  done,
  right,
}: {
  no: StudioStep;
  title: string;
  sub?: string;
  done?: boolean;
  right?: ReactNode;
}) {
  return (
    <div className="stepcard-head">
      <span className={`stepcard-num ${done ? "done" : ""}`}>{done ? "✓" : no}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="stepcard-title">{title}</div>
          {right}
        </div>
        {sub ? <div className="stepcard-sub">{sub}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 대형 드래그 & 드롭 업로드 존                                         */
/* ------------------------------------------------------------------ */

export function DropZone({
  file,
  onPick,
  onReject,
  disabled,
  title = "여기에 곡을 끌어다 놓거나 눌러서 올리기",
  sub = "PC에서 파일을 끌어다 놓아도 되고, 스마트폰에서는 눌러서 골라 주세요.",
  cta = "📁 내 곡 고르기",
  icon = "🎵",
  accept = AUDIO_ACCEPT,
  validateWav = true,
  compact = false,
}: {
  file: File | null;
  onPick: (f: File | null) => void;
  onReject?: (message: string) => void;
  disabled?: boolean;
  title?: string;
  sub?: string;
  cta?: string;
  icon?: string;
  accept?: string;
  validateWav?: boolean;
  /** 높이를 줄인 드롭존 (/score · 스튜디오 첫 화면) */
  compact?: boolean;
}) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function tryPick(f: File | null) {
    if (!f) return;
    if (validateWav) {
      const looksAudio = AUDIO_EXT_RE.test(f.name) || (!!f.type && f.type.startsWith("audio/"));
      if (!looksAudio) {
        /* 고른 곡을 먼저 비운 뒤 안내를 띄운다 — 순서가 바뀌면 화면 쪽 초기화가 안내를 지운다 */
        onPick(null);
        onReject?.(`'${f.name}' 은(는) 오디오 파일이 아니에요. WAV·MP3·FLAC·M4A·OGG 파일을 올려 주세요.`);
        return;
      }
      if (f.size > 150 * 1024 * 1024) {
        /* 고른 곡을 먼저 비운 뒤 안내를 띄운다 — 순서가 바뀌면 화면 쪽 초기화가 안내를 지운다 */
        onPick(null);
        onReject?.(`'${f.name}' 은(는) ${(f.size / 1024 / 1024).toFixed(0)}MB 로 150MB 제한을 넘습니다. 짧은 곡이나 44.1kHz로 다시 저장해 주세요.`);
        return;
      }
    }
    onPick(f);
  }

  const sizeMb = file ? (file.size / 1024 / 1024).toFixed(1) : null;
  const needsConvert = !!file && !/\.wav$/i.test(file.name);

  return (
    <div
      className={`dropzone ${compact ? "dropzone-sm" : ""} ${drag ? "is-drag" : ""} ${file ? "has-file" : ""} ${disabled ? "is-disabled" : ""}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-label={file ? `${file.name} — 다른 곡 고르기` : title}
      onClick={() => {
        if (!disabled) inputRef.current?.click();
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (disabled) return;
        tryPick(e.dataTransfer?.files?.[0] ?? null);
      }}
    >
      <span className="dropzone-ico" aria-hidden="true">
        {file ? "✓" : icon}
      </span>
      {file ? (
        <>
          <span className="dropzone-file">
            {file.name}{" "}
            <small>
              {sizeMb}MB · {needsConvert ? "WAV 자동 변환 후 업로드" : "준비 완료"}
            </small>
          </span>
          <span className="dropzone-sub">{disabled ? "지금은 교체할 수 없어요" : "다른 곡으로 바꾸려면 눌러 주세요"}</span>
          <span className="dropzone-cta">🔄 다른 곡 고르기</span>
        </>
      ) : (
        <>
          <span className="dropzone-title">{title}</span>
          <span className="dropzone-sub">{sub}</span>
          <span className="dropzone-cta">{cta}</span>
        </>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        disabled={disabled}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          tryPick(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 처리 중 3단계 진행 안내                                              */
/* ------------------------------------------------------------------ */

export function ProcessingSteps({ status, progress }: { status: string; progress: number }) {
  // queued/dispatched → 0단계(접수 대기), running → 진행률로 3단계 추정, succeeded → 모두 완료
  const active = (() => {
    if (status === "succeeded") return 3;
    if (status === "queued" || status === "dispatched") return 0;
    if (progress < 50) return 0;
    if (progress < 90) return 1;
    return 2;
  })();

  const phases = [
    { icon: "🎤", label: "① 보컬·악기 분리", desc: "곡을 보컬과 반주로 나눠요" },
    { icon: "🎚️", label: "② 음색·음압 보정", desc: "EQ·컴프·리미팅으로 맑고 고르게" },
    { icon: "💾", label: "③ 최종 WAV 생성", desc: "무손실 WAV로 마무리해요" },
  ];

  return (
    <div className="progress-panel">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[0.88rem]">
          {status === "queued" || status === "dispatched" ? "⏳ 작업 준비 중 — 곧 시작합니다" : "🎧 AI가 곡을 다듬고 있어요"}
        </b>
        <span className="font-mono text-[0.8rem] font-bold text-primary">{Math.round(progress)}%</span>
      </div>
      <div className="mt-2">
        <MeterLike value={progress} />
      </div>
      <div className="mt-3 flex flex-col gap-1.5">
        {phases.map((p, i) => {
          const state = active > i ? "done" : active === i ? "on" : "";
          const showSpin = state === "on" && !(status === "queued" || status === "dispatched");
          return (
            <div key={p.label} className={`prog-step ${state}`}>
              <span className="prog-dot">
                {state === "done" ? "✓" : showSpin ? <span className="spin-dot" /> : i + 1}
              </span>
              <div className="min-w-0">
                <div className="text-[0.8rem] font-extrabold leading-tight">
                  {p.icon} {p.label}
                </div>
                <div className="mt-0.5 text-[0.68rem] text-muted">{p.desc}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MeterLike({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="meter" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}
