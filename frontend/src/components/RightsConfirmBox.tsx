"use client";

import type { ChangeEvent } from "react";
import {
  AI_PLAN_OPTIONS,
  ARRANGEMENT_OPTIONS,
  DOWNLOAD_OPTIONS,
  LYRICS_OPTIONS,
  MEMBERSHIP_OPTIONS,
  MELODY_OPTIONS,
  MEMBER_CHECK_NOTICE,
  NO_INFRINGEMENT_TEXT,
  NOT_GUARANTEED_TEXT,
  PENALTY_TEXT,
  RECORD_OPTIONS,
  TRUST_DECLARED_MEMBER_TEXT,
  TRUST_DECLARED_NONE_TEXT,
  needsMemberCheck,
  type AiPlan,
  type OfficialDownload,
  type ProcessRecord,
  type RightsAnswers,
  type RightsConsent,
} from "@/lib/rights-confirm";

/**
 * 🔐 권리·AI 활용 확인 상자 (2027-01-02 개편 · 2027-01-04 음저협·함저협 인별신탁 대응)
 *  · 내 방 심사 업로드(RoomView)와 악보 만들기 새 음원 업로드(ScoreStudioView)가 같은 상자를 쓴다.
 *  · 회원 여부는 기본값 없이 사용자가 직접 골라야 한다(비회원을 미리 골라 두지 않는다).
 *  · 회원·가입 예정·모름을 고르면 "공개·매장 BGM 등록 전 확인 필요" 안내가 바로 보인다(업로드는 막지 않는다).
 */
export function RightsConfirmBox({
  answers,
  onChange,
  consent,
  onConsentChange,
  showReleaseFields = false,
  purpose = "review",
}: {
  answers: RightsAnswers;
  onChange: (next: RightsAnswers) => void;
  consent: RightsConsent;
  onConsentChange: (next: RightsConsent) => void;
  showReleaseFields?: boolean;
  purpose?: "review" | "score";
}) {
  const set = <K extends keyof RightsAnswers>(key: K, value: RightsAnswers[K]) => onChange({ ...answers, [key]: value });
  const selectValue = (e: ChangeEvent<HTMLSelectElement>) => e.target.value;
  const memberCheck = needsMemberCheck(answers.membership);

  return (
    <div className="step-box flex flex-col gap-2 text-[0.76rem]" data-rights-box data-rights-purpose={purpose}>
      <b>🔐 권리·AI 활용 확인 (필수)</b>

      <label className="flex flex-col gap-1">
        <span>
          음저협(KOMCA)·함저협(KOSCAP) 신탁계약(회원) 여부 <span className="text-danger">*</span>
        </span>
        <select
          className="field"
          value={answers.membership}
          data-rights-membership
          onChange={(e) => {
            onChange({ ...answers, membership: selectValue(e) as RightsAnswers["membership"] });
            /* 회원 여부가 바뀌면 확인 체크를 다시 받는다(비회원 확인 문구와 회원 확인 문구가 서로 다르다) */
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
          있어요. 대부분은 &lsquo;신탁계약 없음 (비회원)&rsquo;입니다.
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
          사용한 AI 도구명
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
          <select className="field" value={answers.aiPlan} data-rights-ai-plan onChange={(e) => set("aiPlan", selectValue(e) as AiPlan)}>
            {AI_PLAN_OPTIONS.map((o) => (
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
            onChange={(e) => set("officialDownload", selectValue(e) as OfficialDownload)}
          >
            {DOWNLOAD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          창작 과정 기록 보유
          <select
            className="field"
            value={answers.processRecord}
            data-rights-record
            onChange={(e) => set("processRecord", selectValue(e) as ProcessRecord)}
          >
            {RECORD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1">
        직접 창작한 내용 (선택 메모)
        <input
          className="field"
          value={answers.originalWork}
          data-rights-original
          maxLength={500}
          placeholder="예: 가사 전체 직접 작성, 후렴 멜로디 수정"
          onChange={(e) => set("originalWork", e.target.value)}
        />
      </label>

      {showReleaseFields ? (
        <div className="grid gap-1.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            타 플랫폼 기발매 여부
            <select
              className="field"
              value={answers.releasedElsewhere ? "yes" : "no"}
              data-rights-released
              onChange={(e) => set("releasedElsewhere", e.target.value === "yes")}
            >
              <option value="no">미발매 신곡</option>
              <option value="yes">이미 발매 (타 플랫폼 포함)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            유튜브 Content ID 등록
            <select
              className="field"
              value={answers.contentIdRegistered ? "yes" : "no"}
              data-rights-content-id
              onChange={(e) => set("contentIdRegistered", e.target.value === "yes")}
            >
              <option value="no">등록 안 됨</option>
              <option value="yes">등록됨 (매장 BGM만 가능)</option>
            </select>
          </label>
        </div>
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
        <span>{memberCheck ? TRUST_DECLARED_MEMBER_TEXT : TRUST_DECLARED_NONE_TEXT}</span>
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
    </div>
  );
}
