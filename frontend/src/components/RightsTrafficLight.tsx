"use client";

import {
  RIGHTS_LIGHT_DISCLAIMER,
  computeRightsStatus,
  type RightsAnswers,
  type RightsConsent,
  type UploadPurpose,
} from "@/lib/rights-confirm";

/**
 * 🚦 권리 신호등 (2027-01-02)
 *  · 업로드 폼(내 방 · 악보 만들기 공용)의 저장/업로드 버튼 바로 위에 놓는다.
 *  · 답을 고를 때마다 computeRightsStatus(단일 출처 · 순수 함수)로 다시 계산한다.
 *    🟢 공개 가능 · 🟡 확인 필요(해야 할 일 한 줄) · 🔴 올릴 수 없음(막힌 이유 한 줄)
 *  · 화면 폭 390px 에서 넘치지 않게 배지와 요약은 줄바꿈으로 흐르게 한다.
 */
const STYLE: Record<
  "green" | "yellow" | "red",
  { box: string; badge: string; dot: string }
> = {
  green: {
    box: "border-emerald-500/70 bg-emerald-50 text-emerald-950 dark:border-emerald-400/60 dark:bg-emerald-950/40 dark:text-emerald-100",
    badge: "bg-emerald-600 text-white",
    dot: "🟢",
  },
  yellow: {
    box: "border-amber-400/90 bg-amber-50 text-amber-950 dark:border-amber-400/60 dark:bg-amber-950/40 dark:text-amber-100",
    badge: "bg-amber-300 text-amber-950 ring-1 ring-amber-600/50",
    dot: "🟡",
  },
  red: {
    box: "border-rose-400/90 bg-rose-50 text-rose-950 dark:border-rose-400/60 dark:bg-rose-950/40 dark:text-rose-100",
    badge: "bg-rose-600 text-white",
    dot: "🔴",
  },
};

export function RightsTrafficLight({
  answers,
  consent,
  purpose = "review",
  youtubeUrl = "",
}: {
  answers: RightsAnswers;
  consent: RightsConsent;
  purpose?: UploadPurpose;
  /** 내 방 업로드 폼에 적은 YouTube 주소 — 타 사이트 기등록 답과 어긋나면 노란불 */
  youtubeUrl?: string;
}) {
  const status = computeRightsStatus({ ...answers, consent, purpose, youtubeUrl });
  const st = STYLE[status.level];
  return (
    <div
      role="status"
      aria-live="polite"
      data-rights-light
      data-rights-light-level={status.level}
      data-rights-light-code={status.code}
      className={`flex flex-col gap-1 rounded-[12px] border-2 px-2.5 py-2 text-[0.78rem] leading-snug ${st.box}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          data-rights-light-badge
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[0.78rem] font-extrabold ${st.badge}`}
        >
          <span aria-hidden>{st.dot}</span> {status.label}
        </span>
        <span data-rights-light-summary className="min-w-0 flex-1 basis-[12rem] font-bold">
          {status.summary}
        </span>
      </div>
      {status.todo ? (
        <p data-rights-light-todo className="font-bold">
          <span aria-hidden>👉 </span>
          {status.todo}
        </p>
      ) : null}
      {status.notes.length > 0 ? (
        <ul data-rights-light-notes className="list-disc space-y-0.5 pl-4 text-[0.72rem] font-semibold">
          {status.notes.map((note, idx) => (
            <li key={idx}>{note}</li>
          ))}
        </ul>
      ) : null}
      {status.caution ? (
        <p data-rights-light-caution className="text-[0.7rem] font-semibold">
          ℹ️ {status.caution}
        </p>
      ) : null}
      <p className="text-[0.64rem] font-normal opacity-80">{RIGHTS_LIGHT_DISCLAIMER}</p>
    </div>
  );
}
