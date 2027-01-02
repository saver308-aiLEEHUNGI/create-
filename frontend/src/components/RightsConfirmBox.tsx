"use client";

import type { ChangeEvent } from "react";
import {
  AI_PLAN_OPTIONS,
  AI_USAGE_OPTIONS,
  ARRANGEMENT_OPTIONS,
  COMMERCIAL_RIGHT_NOTICE,
  COMMERCIAL_RIGHT_OPTIONS,
  DOWNLOAD_OPTIONS,
  EXCLUSIVE_CONTRACT_TEXT,
  LIABILITY_AGREED_TEXT,
  LYRICS_OPTIONS,
  MEMBERSHIP_OPTIONS,
  MELODY_OPTIONS,
  MEMBER_CHECK_NOTICE,
  NO_INFRINGEMENT_TEXT,
  NOT_GUARANTEED_TEXT,
  PENALTY_TEXT,
  PLATFORM_CONSENT_TEXT,
  PLATFORM_DISTRIBUTOR_WARNING,
  PLATFORM_RELEASE_NOTICES,
  PLATFORM_RELEASE_OPTIONS,
  PLATFORM_RELEASE_QUESTION,
  PLATFORM_WARNING_ACK_TEXT,
  RECORD_OPTIONS,
  needsMemberCheck,
  needsPlatformWarning,
  trustDeclaredText,
  youtubePlatformConflictError,
  type AiPlan,
  type AiUsage,
  type CommercialRight,
  type OfficialDownload,
  type PlatformRelease,
  type ProcessRecord,
  type RightsAnswers,
  type RightsConsent,
  type UploadPurpose,
} from "@/lib/rights-confirm";

/**
 * 🔐 권리·AI 활용 확인 상자 (2027-01-02 개편 · 2027-01-04 음저협·함저협 인별신탁 대응 · 2027-01-02.3 유료 상업권리·타 사이트 유의점 강화)
 *  · 내 방 심사 업로드(RoomView)와 악보 만들기 새 음원 업로드(ScoreStudioView)가 같은 상자를 쓴다.
 *  · 모든 답은 기본값 없이 사용자가 직접 고른다(고르지 않은 답이 본인 진술로 저장되지 않게).
 *  · 회원·가입 예정·모름을 고르면 "확인 전까지 심사·공개 차트·매장 BGM 보류" 안내가 바로 보인다(업로드는 받는다).
 *  · 모든 업로드 경로 공통: 유료 요금제·정식 다운로드 상업적 이용 권리 확인 · 타 사이트(YouTube·음원유통사) 기등록
 *    여부 5택 + 상세 유의점 안내(접힘 없음) + 음원유통사·둘 다·잘 모름 경고와 확인 체크 + 책임·면책 원칙 동의.
 */
export function RightsConfirmBox({
  answers,
  onChange,
  consent,
  onConsentChange,
  showReleaseFields = false,
  purpose = "review",
  youtubeUrl = "",
}: {
  answers: RightsAnswers;
  onChange: (next: RightsAnswers) => void;
  consent: RightsConsent;
  onConsentChange: (next: RightsConsent) => void;
  showReleaseFields?: boolean;
  purpose?: UploadPurpose;
  /** 내 방 업로드 폼에 적은 YouTube 주소 — 타 사이트 기등록 답과 어긋나면 바로 경고한다 */
  youtubeUrl?: string;
}) {
  const set = <K extends keyof RightsAnswers>(key: K, value: RightsAnswers[K]) => onChange({ ...answers, [key]: value });
  const selectValue = (e: ChangeEvent<HTMLSelectElement>) => e.target.value;
  const memberCheck = needsMemberCheck(answers.membership);
  const platformWarning = needsPlatformWarning(answers.platformRelease);
  const ytConflict = youtubePlatformConflictError(youtubeUrl, answers.platformRelease);

  /** AI 요금제를 바꿀 때 서로 모순되는 답(활용 방식·공식 다운로드·상업적 이용 권리 확인)을 함께 맞춘다 */
  const changeAiPlan = (value: AiPlan | "") => {
    const next: RightsAnswers = { ...answers, aiPlan: value };
    if (value === "none") {
      next.aiUsage = "none";
      next.officialDownload = "na";
      next.commercialRight = "na";
    } else {
      if (answers.aiUsage === "none") next.aiUsage = "";
      if (answers.officialDownload === "na") next.officialDownload = "";
      if (answers.commercialRight === "na") next.commercialRight = "";
    }
    onChange(next);
  };

  return (
    <div className="step-box flex flex-col gap-2 text-[0.76rem]" data-rights-box data-rights-purpose={purpose}>
      <b>🔐 권리·AI 활용 확인 (필수)</b>

      <label className="flex flex-col gap-1">
        <span>
          나 또는 공동 창작자의 음저협(KOMCA)·함저협(KOSCAP) 신탁계약(회원) 여부 <span className="text-danger">*</span>
        </span>
        <select
          className="field"
          value={answers.membership}
          data-rights-membership
          onChange={(e) => {
            onChange({ ...answers, membership: selectValue(e) as RightsAnswers["membership"] });
            /* 회원 여부가 바뀌면 확인 체크를 다시 받는다(비회원·회원·모름 확인 문구가 서로 다르다) */
            onConsentChange({ ...consent, trustDeclared: false });
          }}
        >
          <option value="">선택해 주세요 (필수)</option>
          {MEMBERSHIP_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="text-[0.68rem] leading-snug text-muted">
          협회는 곡이 아니라 사람(창작자) 단위 인별신탁이 원칙이라, 회원이면 곡을 등록하지 않았어도 앞으로 만들 곡이 신탁 대상이 될 수
          있어요. 음실련·음산협 등 다른 단체와 계약이 있으면 &lsquo;다른 단체와 계약 있음&rsquo;을, 어느 단체와도 계약이 없으면
          &lsquo;신탁계약 없음 (비회원)&rsquo;을 골라 주세요(비회원이 아니면 확인 전까지 공개 보류).
        </span>
      </label>

      {memberCheck ? (
        <div
          role="note"
          data-rights-member-notice
          className="rounded-[10px] border border-amber-400/60 bg-amber-50 px-2.5 py-2 text-[0.72rem] leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          ⚠️ {MEMBER_CHECK_NOTICE}
        </div>
      ) : null}

      <div className="grid gap-1.5 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          가사
          <select className="field" value={answers.lyrics} data-rights-lyrics onChange={(e) => set("lyrics", selectValue(e) as RightsAnswers["lyrics"])}>
            <option value="">선택해 주세요</option>
            {LYRICS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          멜로디·작곡
          <select className="field" value={answers.melody} data-rights-melody onChange={(e) => set("melody", selectValue(e) as RightsAnswers["melody"])}>
            <option value="">선택해 주세요</option>
            {MELODY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          편곡
          <select
            className="field"
            value={answers.arrangement}
            data-rights-arrangement
            onChange={(e) => set("arrangement", selectValue(e) as RightsAnswers["arrangement"])}
          >
            <option value="">선택해 주세요</option>
            {ARRANGEMENT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-1.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          사용한 AI 도구명 <span className="font-normal text-muted">(선택)</span>
          <input
            className="field"
            value={answers.aiTool}
            data-rights-ai-tool
            maxLength={120}
            placeholder="예: Suno, Udio (없으면 비워 두세요)"
            onChange={(e) => set("aiTool", e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          AI 요금제
          <select className="field" value={answers.aiPlan} data-rights-ai-plan onChange={(e) => changeAiPlan(selectValue(e) as AiPlan | "")}>
            <option value="">선택해 주세요</option>
            {AI_PLAN_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          AI 활용 방식
          <select className="field" value={answers.aiUsage} data-rights-ai-usage onChange={(e) => set("aiUsage", selectValue(e) as AiUsage | "")}>
            <option value="">선택해 주세요</option>
            {AI_USAGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          공식 다운로드 여부
          <select
            className="field"
            value={answers.officialDownload}
            data-rights-download
            onChange={(e) => set("officialDownload", selectValue(e) as OfficialDownload | "")}
          >
            <option value="">선택해 주세요</option>
            {DOWNLOAD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-1.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          창작 과정 기록 보유
          <select
            className="field"
            value={answers.processRecord}
            data-rights-record
            onChange={(e) => set("processRecord", selectValue(e) as ProcessRecord | "")}
          >
            <option value="">선택해 주세요</option>
            {RECORD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          직접 창작한 내용 <span className="font-normal text-muted">(선택 메모)</span>
          <input
            className="field"
            value={answers.originalWork}
            data-rights-original
            maxLength={500}
            placeholder="예: 가사 전체 직접 작성, 후렴 멜로디 수정"
            onChange={(e) => set("originalWork", e.target.value)}
          />
        </label>
      </div>

      {/* ===== 🔐 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 (모든 업로드 경로 공통) ===== */}
      <div className="flex flex-col gap-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-2" data-rights-commercial-box>
        <label className="flex flex-col gap-1">
          <span>
            유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 <span className="text-danger">*</span>
          </span>
          <select
            className="field"
            value={answers.commercialRight}
            data-rights-commercial-right
            onChange={(e) => set("commercialRight", selectValue(e) as CommercialRight | "")}
          >
            <option value="">선택해 주세요 (필수)</option>
            {COMMERCIAL_RIGHT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[0.7rem] leading-snug text-muted" data-rights-commercial-notice>
          {COMMERCIAL_RIGHT_NOTICE}
        </p>
      </div>

      {/* ===== 🌐 타 사이트(YouTube·음원유통사) 기등록 여부 + 상세 유의점 + 필수 동의 (모든 업로드 경로 공통) ===== */}
      <div className="flex flex-col gap-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-2" data-rights-platform-box>
        <label className="flex flex-col gap-1">
          <span>
            {PLATFORM_RELEASE_QUESTION} <span className="text-danger">*</span>
          </span>
          <select
            className="field"
            value={answers.platformRelease}
            data-rights-platform-release
            onChange={(e) => {
              onChange({ ...answers, platformRelease: selectValue(e) as PlatformRelease | "" });
              /* 답을 바꾸면 제한 가능성 확인과 '사실대로 적었습니다' 확인을 다시 받는다 */
              onConsentChange({ ...consent, platformWarningAck: false, platformConsent: false });
            }}
          >
            <option value="">선택해 주세요 (필수)</option>
            {PLATFORM_RELEASE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {ytConflict ? (
          <div
            role="note"
            data-rights-platform-youtube-warning
            className="rounded-[10px] border border-amber-400/60 bg-amber-50 px-2.5 py-2 text-[0.72rem] leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            ⚠️ YouTube 주소를 입력했습니다 — 위 답을 &lsquo;YouTube만&rsquo; 또는 &lsquo;둘 다&rsquo;로 골라 주세요. 아니라면 YouTube 주소를 비워 주세요.
          </div>
        ) : null}
        <div
          role="note"
          data-rights-platform-notice
          className="rounded-lg border border-slate-300/70 bg-slate-50 px-2.5 py-2 text-[0.7rem] leading-relaxed text-slate-800 dark:bg-slate-900/40 dark:text-slate-200"
        >
          <b>⚠️ 다른 사이트에 올린 곡을 올리기 전에 꼭 확인하세요</b>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {PLATFORM_RELEASE_NOTICES.map((n) => (
              <li key={n.title}>
                <b>{n.title}</b> — {n.body}
              </li>
            ))}
          </ul>
        </div>
        {platformWarning ? (
          <div
            role="note"
            data-rights-platform-warning
            className="rounded-[10px] border border-amber-400/60 bg-amber-50 px-2.5 py-2 text-[0.72rem] leading-relaxed text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            ⚠️ {PLATFORM_DISTRIBUTOR_WARNING}
          </div>
        ) : null}
        {platformWarning ? (
          <label className="flex items-start gap-1.5">
            <input
              type="checkbox"
              checked={consent.platformWarningAck}
              data-rights-agree-platform-warning
              onChange={(e) => onConsentChange({ ...consent, platformWarningAck: e.target.checked })}
              className="mt-0.5"
            />
            <span>{PLATFORM_WARNING_ACK_TEXT}</span>
          </label>
        ) : null}
        <label className="flex items-start gap-1.5">
          <input
            type="checkbox"
            checked={consent.platformConsent}
            data-rights-agree-platform
            onChange={(e) => onConsentChange({ ...consent, platformConsent: e.target.checked })}
            className="mt-0.5"
          />
          <span>{PLATFORM_CONSENT_TEXT}</span>
        </label>
      </div>

      {showReleaseFields ? (
        <label className="flex flex-col gap-1 sm:max-w-[50%]">
          유튜브 Content ID 등록
          <select
            className="field"
            value={answers.contentIdRegistered === null ? "" : answers.contentIdRegistered ? "yes" : "no"}
            data-rights-content-id
            onChange={(e) => set("contentIdRegistered", e.target.value === "" ? null : e.target.value === "yes")}
          >
            <option value="">선택해 주세요</option>
            <option value="no">등록 안 됨</option>
            <option value="yes">등록됨</option>
          </select>
        </label>
      ) : null}

      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.noInfringement}
          data-rights-agree-rights
          onChange={(e) => onConsentChange({ ...consent, noInfringement: e.target.checked })}
          className="mt-0.5"
        />
        <span>{NO_INFRINGEMENT_TEXT}</span>
      </label>
      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.trustDeclared}
          data-rights-agree-trust
          onChange={(e) => onConsentChange({ ...consent, trustDeclared: e.target.checked })}
          className="mt-0.5"
        />
        <span>{trustDeclaredText(answers.membership)}</span>
      </label>
      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.exclusiveContractFree}
          data-rights-agree-exclusive
          onChange={(e) => onConsentChange({ ...consent, exclusiveContractFree: e.target.checked })}
          className="mt-0.5"
        />
        <span>{EXCLUSIVE_CONTRACT_TEXT}</span>
      </label>
      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.notGuaranteed}
          data-rights-agree-notice
          onChange={(e) => onConsentChange({ ...consent, notGuaranteed: e.target.checked })}
          className="mt-0.5"
        />
        <span>{NOT_GUARANTEED_TEXT}</span>
      </label>
      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.penaltyAgreed}
          data-rights-agree-penalty
          onChange={(e) => onConsentChange({ ...consent, penaltyAgreed: e.target.checked })}
          className="mt-0.5"
        />
        <span>{PENALTY_TEXT}</span>
      </label>
      <label className="flex items-start gap-1.5">
        <input
          type="checkbox"
          checked={consent.liabilityAgreed}
          data-rights-agree-liability
          onChange={(e) => onConsentChange({ ...consent, liabilityAgreed: e.target.checked })}
          className="mt-0.5"
        />
        <span>{LIABILITY_AGREED_TEXT}</span>
      </label>
    </div>
  );
}
