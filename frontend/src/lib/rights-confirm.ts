/**
 * 🔐 권리·AI 활용 확인 (2027-01-04 음저협(KOMCA)·함저협(KOSCAP) AI 활용곡 등록 시행 대응)
 *
 *  · 기존 문항(곡 단위 신탁단체 확인)은 사람 단위 인별신탁 구조와 어긋나므로
 *    "음저협·함저협 신탁계약(회원) 여부 + 가사·작곡·편곡별 사람 기여 + 사용한 AI 도구·요금제·공식 다운로드 +
 *     직접 창작 내용 + 창작 과정 기록 보유" 로 바꾼다.
 *  · DB 스키마는 바꾸지 않는다(마이그레이션 없음).
 *      - rights_declarations 의 기존 컬럼(paid_ai_plan · contribution_scope · released_elsewhere ·
 *        content_id_registered · no_infringement · no_trust_contract · penalty_agreed_at · policy_version)에
 *        기존 형식으로 그대로 기록한다.
 *      - 단 no_trust_contract 는 NOT NULL + CHECK(참) 이라 회원·가입 예정·모름을 거짓(true)으로 저장할 수 없다.
 *        그래서 신탁계약자("none" 이 아닌 답)는 rights_declarations 행을 만들지 않고(곡의 rights_declaration_id = null),
 *        새 문항의 전체 답은 songs.contrib_detail.rightsDeclaration(JSONB)에 그대로 보존한다.
 *      - 회원 여부가 "none"(비회원)인 업로드만 rights_declarations 행을 만든다(이 경우 종전과 같은 뜻의 참).
 *  · 이 기록은 협회 등록이나 저작권 인정을 보장하지 않는다.
 */

export const RIGHTS_POLICY_VERSION = "2027-01-02";

export type Membership = "none" | "komca" | "koscap" | "pending" | "unknown";
export type LyricsContribution = "human" | "ai_edited" | "ai" | "none";
export type PartContribution = "human" | "ai_edited" | "ai";
export type AiPlan = "paid" | "free" | "none";
export type OfficialDownload = "yes" | "no" | "unknown";
export type ProcessRecord = "yes" | "partial" | "no";
export type LegacyContributionScope = "full_lyrics_melody" | "partial_edit" | "prompt_only";

export interface RightsAnswers {
  /** 음저협·함저협 신탁계약(회원) 여부 — ""는 아직 고르지 않음(업로드 전 필수 선택) */
  membership: Membership | "";
  lyrics: LyricsContribution;
  melody: PartContribution;
  arrangement: PartContribution;
  /** 사용한 AI 도구명 (예: Suno, Udio) */
  aiTool: string;
  aiPlan: AiPlan;
  /** 유료 한도 내 공식 다운로드(Download) 여부 */
  officialDownload: OfficialDownload;
  /** 직접 창작한 내용 간단 메모 */
  originalWork: string;
  /** 창작 과정 기록(작업 파일·수정 이력 등) 보유 여부 */
  processRecord: ProcessRecord;
  /** 타 플랫폼 기발매 여부 */
  releasedElsewhere: boolean;
  /** 유튜브 Content ID 등록 여부 */
  contentIdRegistered: boolean;
}

export interface RightsConsent {
  /** ① 타인의 가사·멜로디·목소리를 무단 도용하지 않았습니다. */
  noInfringement: boolean;
  /** ② 회원 여부에 맞는 확인(비회원: 신탁계약 없음 / 회원·모름: 확인 필요 안내를 읽고 알림·공개 중단 동의) */
  trustDeclared: boolean;
  /** ③ 이 기록은 협회 등록이나 저작권 인정을 보장하지 않음을 이해했습니다. */
  notGuaranteed: boolean;
  /** ④ 허위 서약 시 책임 동의 */
  penaltyAgreed: boolean;
}

export const MEMBERSHIP_OPTIONS: { value: Membership; label: string }[] = [
  { value: "none", label: "신탁계약 없음 (음저협·함저협 비회원)" },
  { value: "komca", label: "음저협(KOMCA) 회원 · 신탁계약자" },
  { value: "koscap", label: "함저협(KOSCAP) 회원 · 신탁계약자" },
  { value: "pending", label: "가입 진행 중 · 가입 예정" },
  { value: "unknown", label: "잘 모름" },
];

export const LYRICS_OPTIONS: { value: LyricsContribution; label: string }[] = [
  { value: "human", label: "직접 작성" },
  { value: "ai_edited", label: "AI 초안을 직접 수정" },
  { value: "ai", label: "AI가 생성" },
  { value: "none", label: "가사 없음 (연주곡)" },
];

export const MELODY_OPTIONS: { value: PartContribution; label: string }[] = [
  { value: "human", label: "직접 작성" },
  { value: "ai_edited", label: "AI 결과를 직접 수정" },
  { value: "ai", label: "AI가 생성" },
];

export const ARRANGEMENT_OPTIONS: { value: PartContribution; label: string }[] = [
  { value: "human", label: "직접 작업" },
  { value: "ai_edited", label: "AI 결과를 직접 수정" },
  { value: "ai", label: "AI가 생성" },
];

export const AI_PLAN_OPTIONS: { value: AiPlan; label: string }[] = [
  { value: "paid", label: "유료 플랜 사용" },
  { value: "free", label: "무료 플랜 사용" },
  { value: "none", label: "AI 도구 사용 안 함" },
];

export const DOWNLOAD_OPTIONS: { value: OfficialDownload; label: string }[] = [
  { value: "yes", label: "유료 한도 내 공식 다운로드로 받음" },
  { value: "no", label: "공식 다운로드가 아님" },
  { value: "unknown", label: "잘 모름" },
];

export const RECORD_OPTIONS: { value: ProcessRecord; label: string }[] = [
  { value: "yes", label: "있음 (작업 파일·수정 이력 등)" },
  { value: "partial", label: "일부 있음" },
  { value: "no", label: "없음" },
];

/** 회원·가입 예정·모름일 때 보여 주는 정직한 안내 */
export const MEMBER_CHECK_NOTICE =
  "음저협·함저협 회원이거나 가입 예정·확인 필요 상태입니다. 업로드는 가능하지만, 공개(차트·악보)·매장 BGM 등록 전에 협회에 신탁·등록 여부를 먼저 확인해 주세요. K-AI MUSIC은 협회 등록을 대행하거나 보장하지 않습니다.";

/** 비회원("none") 확인 문구 */
export const TRUST_DECLARED_NONE_TEXT =
  "나와 공동 창작자는 음저협·함저협·음실련·음산협과 신탁계약·관리계약을 맺지 않았고, 이 곡은 타사 독점계약 대상이 아닙니다.";

/** 회원·가입 예정·모름 확인 문구 */
export const TRUST_DECLARED_MEMBER_TEXT =
  "협회 가입·신탁·등록 사실을 확인했고, 가입하거나 곡을 등록하게 되면 미리 알리며 회사가 공개를 중단할 수 있음에 동의합니다.";

export const NOT_GUARANTEED_TEXT = "이 기록은 협회 등록이나 저작권 인정을 보장하지 않습니다.";

export const NO_INFRINGEMENT_TEXT = "타인의 가사·멜로디·특정 가수 목소리를 무단 도용하지 않았습니다.";

export const PENALTY_TEXT =
  "[필수 서약] 사실과 다를 경우 곡 삭제·자격 정지·정산금/포인트 환수 및 민·형사상 책임이 본인에게 있음에 동의합니다.";

export function initialRightsAnswers(): RightsAnswers {
  return {
    membership: "",
    lyrics: "ai_edited",
    melody: "ai",
    arrangement: "ai",
    aiTool: "",
    aiPlan: "paid",
    officialDownload: "unknown",
    originalWork: "",
    processRecord: "no",
    releasedElsewhere: false,
    contentIdRegistered: false,
  };
}

export function initialRightsConsent(): RightsConsent {
  return { noInfringement: false, trustDeclared: false, notGuaranteed: false, penaltyAgreed: false };
}

/** 사람이 고른 회원 여부가 비회원("none")이 아니면 확인 필요 안내를 보여 준다 */
export function needsMemberCheck(membership: Membership | ""): boolean {
  return membership !== "" && membership !== "none";
}

/** 가사·멜로디·편곡 답을 기존 rights_declarations.contribution_scope(3값) 로 옮긴다 — DB CHECK 호환 */
export function deriveContributionScope(a: Pick<RightsAnswers, "lyrics" | "melody" | "arrangement">): LegacyContributionScope {
  const parts = [a.lyrics === "none" ? null : a.lyrics, a.melody, a.arrangement].filter(
    (p): p is PartContribution => p !== null,
  );
  if (a.melody === "human" && (a.lyrics === "human" || a.lyrics === "none")) return "full_lyrics_melody";
  if (parts.length > 0 && parts.every((p) => p === "ai")) return "prompt_only";
  return "partial_edit";
}

/** 화면·API 공용 검증 — 문제가 있으면 사용자에게 보여 줄 한국어 안내, 없으면 null */
export function validateRightsAnswers(a: RightsAnswers, c: RightsConsent): string | null {
  if (!a.membership) return "음저협·함저협 신탁계약(회원) 여부를 선택해 주세요.";
  if (!c.noInfringement || !c.trustDeclared || !c.notGuaranteed || !c.penaltyAgreed) {
    return "권리·AI 활용 확인 체크 항목 4개에 모두 동의해야 업로드할 수 있습니다.";
  }
  return null;
}

/** 서버로 보내는 v2 권리 확인 본문 — 파생값(noTrustContract·contributionScope)은 서버가 다시 계산한다 */
export interface RightsPayloadV2 {
  policyVersion: string;
  membership: Membership;
  lyrics: LyricsContribution;
  melody: PartContribution;
  arrangement: PartContribution;
  aiTool: string;
  aiPlan: AiPlan;
  officialDownload: OfficialDownload;
  originalWork: string;
  processRecord: ProcessRecord;
  releasedElsewhere: boolean;
  contentIdRegistered: boolean;
  noInfringement: boolean;
  trustDeclared: boolean;
  notGuaranteed: boolean;
  penaltyAgreed: boolean;
}

export function buildRightsPayload(a: RightsAnswers, c: RightsConsent): RightsPayloadV2 {
  return {
    policyVersion: RIGHTS_POLICY_VERSION,
    membership: (a.membership || "unknown") as Membership,
    lyrics: a.lyrics,
    melody: a.melody,
    arrangement: a.arrangement,
    aiTool: a.aiTool.trim().slice(0, 120),
    aiPlan: a.aiPlan,
    officialDownload: a.officialDownload,
    originalWork: a.originalWork.trim().slice(0, 500),
    processRecord: a.processRecord,
    releasedElsewhere: a.releasedElsewhere,
    contentIdRegistered: a.contentIdRegistered,
    /* 체크하지 않은 동의를 true 로 바꿔 보내지 않는다 — 그대로 보내면 API 의 z.literal(true) 가 거절한다 */
    noInfringement: c.noInfringement,
    trustDeclared: c.trustDeclared,
    notGuaranteed: c.notGuaranteed,
    penaltyAgreed: c.penaltyAgreed,
  };
}

/** 업로드 시 songs.contrib_detail.rightsDeclaration 으로 보존하는 기록(JSONB) */
export interface StoredRightsDeclaration {
  policyVersion: string;
  purpose: "review" | "score";
  membership: Membership;
  noTrustContractDeclared: boolean;
  lyrics: LyricsContribution;
  melody: PartContribution;
  arrangement: PartContribution;
  contributionScope: LegacyContributionScope;
  aiTool: string;
  aiPlan: AiPlan;
  paidAiPlan: boolean;
  officialDownload: OfficialDownload;
  originalWork: string;
  processRecord: ProcessRecord;
  releasedElsewhere: boolean;
  contentIdRegistered: boolean;
  noInfringement: boolean;
  trustDeclared: boolean;
  notGuaranteed: boolean;
  penaltyAgreed: boolean;
  submittedAt: string;
}

export function buildStoredRights(
  r: Omit<RightsPayloadV2, "policyVersion"> & { policyVersion?: string },
  purpose: "review" | "score",
  submittedAt = new Date().toISOString(),
): StoredRightsDeclaration {
  return {
    policyVersion: RIGHTS_POLICY_VERSION,
    purpose,
    membership: r.membership,
    noTrustContractDeclared: r.membership === "none",
    lyrics: r.lyrics,
    melody: r.melody,
    arrangement: r.arrangement,
    contributionScope: deriveContributionScope(r),
    aiTool: r.aiTool,
    aiPlan: r.aiPlan,
    paidAiPlan: r.aiPlan === "paid",
    officialDownload: r.officialDownload,
    originalWork: r.originalWork,
    processRecord: r.processRecord,
    releasedElsewhere: r.releasedElsewhere,
    contentIdRegistered: r.contentIdRegistered,
    noInfringement: r.noInfringement,
    trustDeclared: r.trustDeclared,
    notGuaranteed: r.notGuaranteed,
    penaltyAgreed: r.penaltyAgreed,
    submittedAt,
  };
}
