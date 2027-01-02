/**
 * 🔐 권리·AI 활용 확인 (2027-01-04 음저협(KOMCA)·함저협(KOSCAP) AI 활용곡 등록 시행 대응 · 2027-01-02.3 유료 상업권리·타 사이트 유의점 강화)
 *
 *  · 2027-01-02.3 추가 — 모든 업로드 경로(내 방 심사·악보 만들기 새 음원) 공통:
 *      ① 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인(commercialRight) — AI 도구를 쓴 경우 해당 도구의
 *         유료 요금제에서 정식 다운로드해 상업적 이용 권한이 있는 곡만(무료 플랜·타인 곡·무단 녹음 불가),
 *         AI 미사용 본인 창작곡은 '해당 없음(AI 미사용)' 선택 가능(모순은 rightsConsistencyError 가 막는다).
 *      ② 타 사이트(YouTube·음원유통사) 기등록 여부 5택(platformRelease) + 상세 유의점 고지 + 필수 확인(platformConsent)·
 *         음원유통사·둘 다·잘 모름 선택 시 제한 가능성 경고 + 확인 체크(platformWarningAck).
 *      ③ 책임·면책 원칙 동의(liabilityAgreed) — 약관규제법 제7조(면책조항의 금지)를 고려한 문구(법률 검토 전).
 *         "일체 책임을 지지"·"민형사상 책임을 지지" 같은 과도한 면책 표현은 금지(가드 시험).
 *         회사 조치의 사유 안내·회원 이의 제기·회원 책임 있는 사유 한정·회사의 고의 또는 과실 책임을 명시한다.
 *  · 매장 BGM 은 이 서약과 무관하게 계속 법무 검토 전까지 제공 중단(BGM_ENROLLMENT_OPEN=false) — 서약만 받고 재개하지 않는다.
 *
 *  · 기존 문항(곡 단위 신탁단체 확인)은 사람 단위 인별신탁 구조와 어긋나므로
 *    "음저협·함저협 신탁계약(회원) 여부 + 가사·작곡·편곡별 사람 기여 + 사용한 AI 도구·요금제·활용 방식·공식 다운로드 +
 *     직접 창작 내용 + 창작 과정 기록 보유" 로 바꾼다.
 *  · DB 스키마는 바꾸지 않는다(마이그레이션 없음).
 *      - rights_declarations 의 기존 컬럼(paid_ai_plan · contribution_scope · released_elsewhere ·
 *        content_id_registered · no_infringement · no_trust_contract · penalty_agreed_at · policy_version)에
 *        기존 형식으로 그대로 기록한다.
 *      - 단 no_trust_contract 는 NOT NULL + CHECK(참) 이라 회원·가입 예정·모름을 거짓(true)으로 저장할 수 없다.
 *        그래서 신탁계약자("none" 이 아닌 답)는 rights_declarations 행을 만들지 않고(곡의 rights_declaration_id = null),
 *        새 문항의 전체 답은 songs.contrib_detail.rightsDeclaration(JSONB)에 그대로 보존한다.
 *      - 회원 여부가 "none"(비회원)인 업로드만 rights_declarations 행을 만든다(이 경우 종전과 같은 뜻의 참).
 *  · 회원·가입 예정·모름으로 답한 곡은 "업로드는 받고 공개는 보류"한다(isMembershipHold) — 심사(블라인드·전문가)·
 *    공개 차트·매장 BGM에 올라가지 않는다. 답을 고쳐(확인) 보류가 풀리기 전까지는 advance 도 막는다.
 *  · 이 기록은 협회 등록이나 저작권 인정을 보장하지 않는다.
 */

export const RIGHTS_POLICY_VERSION = "2027-01-02.5";

export type Membership = "none" | "komca" | "koscap" | "pending" | "unknown" | "other_org";
export type CommercialRight = "paid_official" | "na";
export type PlatformRelease = "none" | "youtube" | "distributor" | "both" | "unknown";
export type LyricsContribution = "human" | "ai_edited" | "ai" | "none";
export type PartContribution = "human" | "ai_edited" | "ai";
export type AiPlan = "paid" | "free" | "none";
export type AiUsage = "none" | "prompt_full" | "input_to_ai" | "partial_generate" | "other_unknown";
export type OfficialDownload = "yes" | "no" | "unknown" | "na";
export type ProcessRecord = "yes" | "partial" | "no";
export type LegacyContributionScope = "full_lyrics_melody" | "partial_edit" | "prompt_only";
export type UploadPurpose = "review" | "score";

export interface RightsAnswers {
  /** 음저협·함저협 신탁계약(회원) 여부 — ""는 아직 고르지 않음(업로드 전 필수 선택) */
  membership: Membership | "";
  lyrics: LyricsContribution | "";
  melody: PartContribution | "";
  arrangement: PartContribution | "";
  /** 사용한 AI 도구명 (예: Suno, Udio) — 선택 메모 */
  aiTool: string;
  aiPlan: AiPlan | "";
  /** AI 활용 방식 — 협회 신고서의 '활용 방식' 항목에 맞춘 자기 신고 */
  aiUsage: AiUsage | "";
  /** 유료 한도 내 공식 다운로드(Download) 여부 */
  officialDownload: OfficialDownload | "";
  /** 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 — ""는 아직 고르지 않음 */
  commercialRight: CommercialRight | "";
  /** 직접 창작한 내용 간단 메모 — 선택 */
  originalWork: string;
  /** 창작 과정 기록(작업 파일·수정 이력 등) 보유 여부 */
  processRecord: ProcessRecord | "";
  /** 타 사이트(YouTube·음원유통사) 기등록 여부 5택 — ""는 아직 고르지 않음(모든 업로드 경로 공통) */
  platformRelease: PlatformRelease | "";
  /** 유튜브 Content ID 등록 여부 — 악보 전용(/score)에서는 묻지 않으므로 null */
  contentIdRegistered: boolean | null;
}

export interface RightsConsent {
  /** ① 타인의 가사·멜로디·목소리를 무단 도용하지 않았습니다. */
  noInfringement: boolean;
  /** ② 회원 여부에 맞는 확인(비회원: 두 협회와 신탁계약 없음 / 회원·가입 예정·모름: 확인 전 공개 보류 동의) */
  trustDeclared: boolean;
  /** ③ 이 곡은 타사 독점계약 대상이 아닙니다. (회원 여부와 무관하게 전원 공통) */
  exclusiveContractFree: boolean;
  /** ④ 이 기록은 협회 등록이나 저작권 인정을 보장하지 않음을 이해했습니다. */
  notGuaranteed: boolean;
  /** 5. 허위 서약 시 책임 동의 */
  penaltyAgreed: boolean;
  /** ⑥ 타 사이트 기등록 여부와 유의사항을 확인하고 사실대로 답했습니다. */
  platformConsent: boolean;
  /** ⑦ (음원유통사·둘 다·잘 모름 선택 시 필수) 확인 전까지 공개·매장 BGM 이용에 제한이 생길 수 있음을 확인합니다. */
  platformWarningAck: boolean;
  /** ⑧ 책임·면책 원칙 동의(약관규제법 제7조를 고려한 문구 — 법률 검토 전) */
  liabilityAgreed: boolean;
}

export const MEMBERSHIP_OPTIONS: { value: Membership; label: string }[] = [
  { value: "none", label: "신탁계약 없음 (음저협·함저협 비회원)" },
  { value: "komca", label: "음저협(KOMCA) 회원 · 신탁계약자" },
  { value: "koscap", label: "함저협(KOSCAP) 회원 · 신탁계약자" },
  { value: "pending", label: "가입 진행 중 · 가입 예정" },
  { value: "other_org", label: "음실련·음산협 등 다른 단체와 계약 있음" },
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

export const AI_USAGE_OPTIONS: { value: AiUsage; label: string }[] = [
  { value: "none", label: "해당 없음 (AI 도구 미사용)" },
  { value: "prompt_full", label: "프롬프트로 곡 전체를 생성" },
  { value: "input_to_ai", label: "내가 쓴 가사·멜로디를 넣어 생성·변형" },
  { value: "partial_generate", label: "일부 구간(반주·보컬 등)만 AI로 생성" },
  { value: "other_unknown", label: "기타 · 잘 모름" },
];

export const DOWNLOAD_OPTIONS: { value: OfficialDownload; label: string }[] = [
  { value: "yes", label: "유료 한도 내 공식 다운로드로 받음" },
  { value: "no", label: "공식 다운로드가 아님" },
  { value: "unknown", label: "잘 모름" },
  { value: "na", label: "해당 없음 (AI 도구 미사용)" },
];

export const RECORD_OPTIONS: { value: ProcessRecord; label: string }[] = [
  { value: "yes", label: "있음 (작업 파일·수정 이력 등)" },
  { value: "partial", label: "일부 있음" },
  { value: "no", label: "없음" },
];

export const COMMERCIAL_RIGHT_OPTIONS: { value: CommercialRight; label: string }[] = [
  { value: "paid_official", label: "해당 있음 — 유료 요금제 구독 중 생성 · 정식 다운로드 · 상업적 이용 권한 있음" },
  { value: "na", label: "해당 없음 (AI 미사용 본인 창작곡)" },
];

export const PLATFORM_RELEASE_OPTIONS: { value: PlatformRelease; label: string }[] = [
  { value: "none", label: "아니요" },
  { value: "youtube", label: "YouTube만" },
  { value: "distributor", label: "음원유통사 배포 완료·예정" },
  { value: "both", label: "둘 다" },
  { value: "unknown", label: "잘 모름" },
];

/** 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 안내 */
export const COMMERCIAL_RIGHT_NOTICE =
  "AI 도구를 쓴 경우 유료 요금제 구독 중에 생성하고 정식 다운로드해 상업적 이용 권한이 있는 곡만 올릴 수 있습니다. Suno 무료 플랜으로 만든 곡은 나중에 유료로 바꿔도 올릴 수 없습니다. 타인 곡, 무단 녹음 곡도 올릴 수 없습니다. AI를 쓰지 않은 본인 창작곡은 '해당 없음(AI 미사용)'을 골라 주세요.";

export const PLATFORM_RELEASE_QUESTION =
  "이미 다른 사이트(YouTube, DistroKid·멜론·스포티파이 등 음원유통사)에 올렸거나 올릴 예정인가요?";

export const PLATFORM_RELEASE_NOTICES: { title: string; body: string }[] = [
  {
    title: "독점 계약 충돌",
    body: "음원유통사·레이블과 독점 계약을 맺었다면 다른 플랫폼 공개나 매장 BGM 이용이 계약 위반이 될 수 있습니다.",
  },
  {
    title: "YouTube Content ID 자동 차단·수익 청구",
    body: "Content ID에 등록된 곡은 다른 이용자 영상이나 매장 홍보 영상에서 소유권 주장·차단·수익 귀속 충돌이 발생할 수 있습니다.",
  },
  {
    title: "저작권·인접권 등록 확인",
    body: "유통사 등록 과정에서 자동으로 권리 관리 위임(신탁 등)·관리 계약이 묶이는 경우가 있으니 계약서를 꼭 확인해 주세요.",
  },
  {
    title: "허위·누락 시 조치",
    body: "사실과 다르거나 빠뜨린 것이 확인되면 업로드 보류·비공개·삭제 조치가 되며, 책임 범위는 아래 책임 원칙 동의에 따릅니다.",
  },
];

export const PLATFORM_DISTRIBUTOR_WARNING =
  "유통사 비독점 여부·Content ID 설정 확인 전까지 공개·매장 BGM 이용에 제한이 생길 수 있습니다. 유통사·레이블 계약서에서 독점 여부와 YouTube Content ID 등록 설정을 확인해 주세요.";

export const PLATFORM_CONSENT_TEXT =
  "타 사이트(YouTube·음원유통사 등) 기등록 여부에 대한 위 유의사항을 확인했으며, 답변을 사실대로 적었습니다.";

export const PLATFORM_WARNING_ACK_TEXT =
  "유통사 비독점 여부·Content ID 설정을 확인하기 전까지 공개·매장 BGM 이용에 제한이 생길 수 있음을 확인합니다.";

export const LIABILITY_AGREED_TEXT =
  "[필수 동의] 허위·부정확한 확인이나 권한 없는 업로드가 확인되면 회사는 사유를 알리고(긴급하면 조치 후 지체 없이) 서비스 이용 제한·공개 중단·삭제 조치를 할 수 있으며, 회원은 이의를 제기할 수 있습니다. 회원의 책임 있는 사유로 생긴 제3자 분쟁·손해는 회원이 자신의 비용과 책임으로 해결합니다. 다만 회사(임직원·이행보조자 포함)의 고의 또는 과실로 생긴 손해는 회사가 책임집니다.";

/** 음원유통사·둘 다·잘 모름을 고르면 제한 가능성 경고와 확인 체크를 요구한다 */
export function needsPlatformWarning(p: PlatformRelease | ""): boolean {
  return p === "distributor" || p === "both" || p === "unknown";
}

/** 회원·가입 예정·모름일 때 보여 주는 정직한 안내 — 업로드는 받고 공개(심사·차트·매장)는 보류 */
export const MEMBER_CHECK_NOTICE =
  "음저협·함저협 회원이거나 가입 예정·다른 단체 계약·확인 필요 상태입니다. 업로드는 가능하지만, 확인이 끝날 때까지 심사(블라인드·전문가)와 공개 차트·매장 BGM에 올라가지 않습니다. 비회원으로 확인되면 문의로 알려 주세요. 운영자가 확인한 뒤 보류를 풀어 드립니다. 협회 회원 곡은 이용 조건이 정해질 때까지 보류됩니다. K-AI MUSIC은 협회 등록을 대행하거나 보장하지 않습니다.";

/** 보류된 곡에 대한 공통 안내 (advance 차단 메시지) */
export const MEMBER_HOLD_MESSAGE =
  "권리 확인 결과 공개(심사·차트)가 보류된 곡입니다. 비회원으로 확인되면 문의로 알려 주세요. 운영자가 확인한 뒤 보류를 풀어 드립니다. 협회 회원 곡은 이용 조건이 정해질 때까지 보류됩니다.";

/** 비회원("none") 확인 문구 — 두 협회 신탁계약만 (타사 독점계약은 전원 공통 ③) */
export const TRUST_DECLARED_NONE_TEXT =
  "나와 공동 창작자는 음저협(KOMCA)·함저협(KOSCAP)과 신탁계약을 맺지 않았습니다.";

/** 회원·가입 예정 확인 문구 */
export const TRUST_DECLARED_MEMBER_TEXT =
  "신탁계약 상태를 사실대로 답했으며, 확인 전까지 곡이 공개(심사·차트)되지 않는 것과 변동 시 미리 알리는 것에 동의합니다.";

/** 잘 모름 확인 문구 */
export const TRUST_DECLARED_UNKNOWN_TEXT =
  "협회 신탁 여부를 아직 모르며, 운영자가 비회원임을 확인하기 전까지 곡이 공개(심사·차트)되지 않는 것에 동의합니다.";

export const EXCLUSIVE_CONTRACT_TEXT = "이 곡은 타사 독점계약 대상이 아닙니다.";
export const NOT_GUARANTEED_TEXT = "이 기록은 협회 등록이나 저작권 인정을 보장하지 않습니다.";
export const NO_INFRINGEMENT_TEXT = "타인의 가사·멜로디·특정 가수 목소리를 무단 도용하지 않았습니다.";
export const PENALTY_TEXT =
  "[필수 서약] 고의 또는 과실로 사실과 다르게 답한 경우, 회사는 사유를 알리고 곡 삭제·자격 정지와 해당 곡으로 부당하게 얻은 정산금·포인트의 환수를 할 수 있으며, 회원은 이의를 제기하고 관련 법령에 따른 책임을 집니다.";

/** 회원 여부에 맞는 ② 확인 문구 */
export function trustDeclaredText(membership: Membership | ""): string {
  if (membership === "none") return TRUST_DECLARED_NONE_TEXT;
  if (membership === "unknown") return TRUST_DECLARED_UNKNOWN_TEXT;
  return TRUST_DECLARED_MEMBER_TEXT;
}

export function initialRightsAnswers(): RightsAnswers {
  return {
    membership: "",
    lyrics: "",
    melody: "",
    arrangement: "",
    aiTool: "",
    aiPlan: "",
    aiUsage: "",
    officialDownload: "",
    commercialRight: "",
    originalWork: "",
    processRecord: "",
    platformRelease: "",
    contentIdRegistered: null,
  };
}

export function initialRightsConsent(): RightsConsent {
  return {
    noInfringement: false,
    trustDeclared: false,
    exclusiveContractFree: false,
    notGuaranteed: false,
    penaltyAgreed: false,
    platformConsent: false,
    platformWarningAck: false,
    liabilityAgreed: false,
  };
}

/** 사람이 고른 회원 여부가 비회원("none")이 아니면 확인 필요 안내와 공개 보류를 적용한다 */
export function needsMemberCheck(membership: Membership | ""): boolean {
  return membership !== "" && membership !== "none";
}

/** 가사·멜로디·편곡 답을 기존 rights_declarations.contribution_scope(3값) 로 옮긴다 — DB CHECK 호환 */
export function deriveContributionScope(
  a: Pick<RightsAnswers, "lyrics" | "melody" | "arrangement">,
): LegacyContributionScope {
  const parts = [a.lyrics === "none" ? null : a.lyrics, a.melody, a.arrangement].filter(
    (p): p is PartContribution => p === "human" || p === "ai_edited" || p === "ai",
  );
  if (a.melody === "human" && (a.lyrics === "human" || a.lyrics === "none")) return "full_lyrics_melody";
  if (parts.length > 0 && parts.every((p) => p === "ai")) return "prompt_only";
  return "partial_edit";
}

/** 화면·API 공용 검증 — 문제가 있으면 사용자에게 보여 줄 한국어 안내, 없으면 null */
export function validateRightsAnswers(a: RightsAnswers, c: RightsConsent, purpose: UploadPurpose = "review"): string | null {
  if (!a.membership) return "음저협·함저협 신탁계약(회원) 여부를 선택해 주세요.";
  if (!a.lyrics) return "가사의 사람 기여를 선택해 주세요.";
  if (!a.melody) return "멜로디·작곡의 사람 기여를 선택해 주세요.";
  if (!a.arrangement) return "편곡의 사람 기여를 선택해 주세요.";
  if (!a.aiPlan) return "AI 요금제(사용 여부)를 선택해 주세요.";
  if (!a.aiUsage) return "AI 활용 방식을 선택해 주세요.";
  if (!a.officialDownload) return "공식 다운로드 여부를 선택해 주세요.";
  if (!a.commercialRight) return "유료 요금제 · 정식 다운로드 상업적 이용 권리 확인을 선택해 주세요.";
  if (!a.processRecord) return "창작 과정 기록 보유 여부를 선택해 주세요.";
  if (!a.platformRelease) return "이미 다른 사이트(YouTube·음원유통사)에 올렸거나 올릴 예정인지 선택해 주세요.";
  if (purpose === "review") {
    if (a.contentIdRegistered === null) return "유튜브 Content ID 등록 여부를 선택해 주세요.";
  }
  const conflict = rightsConsistencyError(a);
  if (conflict) return conflict;
  if (
    !c.noInfringement ||
    !c.trustDeclared ||
    !c.exclusiveContractFree ||
    !c.notGuaranteed ||
    !c.penaltyAgreed ||
    !c.platformConsent ||
    !c.liabilityAgreed
  ) {
    return "권리·AI 활용 확인 필수 동의 항목(도용 없음 · 신탁 확인 · 독점계약 없음 · 보장 아님 · 허위 서약 · 타 사이트 유의점 · 책임 원칙)에 모두 동의해야 업로드할 수 있습니다.";
  }
  if (needsPlatformWarning(a.platformRelease) && !c.platformWarningAck) {
    return "유통사 비독점 여부·Content ID 설정 확인 전까지 공개·매장 BGM 이용에 제한이 생길 수 있음을 확인 체크해 주세요.";
  }
  return null;
}

/** 답 사이의 모순 검사(화면과 서버가 같은 규칙을 쓴다) — 문제가 있으면 안내, 없으면 null */
export function rightsConsistencyError(
  a: Pick<RightsAnswers, "lyrics" | "melody" | "arrangement" | "aiPlan" | "aiUsage" | "officialDownload"> & {
    commercialRight?: CommercialRight | "";
  },
): string | null {
  const anyAi =
    a.lyrics === "ai" ||
    a.lyrics === "ai_edited" ||
    a.melody === "ai" ||
    a.melody === "ai_edited" ||
    a.arrangement === "ai" ||
    a.arrangement === "ai_edited";
  if (a.aiPlan === "none" && anyAi) {
    return "AI 도구 사용 안 함을 골랐는데 AI가 만든 파트가 있습니다. 답을 다시 확인해 주세요.";
  }
  if (a.aiPlan !== "none" && a.aiUsage === "none") {
    return "AI 활용 방식이 'AI 도구 사용 안 함'으로 되어 있습니다. 답을 다시 확인해 주세요.";
  }
  /* 모두 사람이 직접 만들었을 때는 "프롬프트로 곡 전체를 생성"만 모순이다.
   * "내 가사·멜로디를 넣어 생성·변형"·"일부 구간(반주·보컬 등)만 AI로 생성"은 사람 기여가 큰 곡(예: 보컬만 AI)이라 허용한다. */
  if (!anyAi && a.aiPlan !== "none" && a.aiPlan !== "" && a.aiUsage === "prompt_full") {
    return "AI 활용 방식과 사람 기여 답이 서로 맞지 않습니다. 답을 다시 확인해 주세요.";
  }
  if (a.aiPlan === "none" && a.officialDownload !== "na") {
    return "AI 도구를 사용하지 않았다면 공식 다운로드 여부는 '해당 없음'입니다.";
  }
  if (a.aiPlan !== "none" && a.aiPlan !== "" && a.officialDownload === "na") {
    return "AI 도구를 사용했다면 공식 다운로드 여부를 골라 주세요.";
  }
  /* 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 — AI 미사용은 '해당 없음', AI 사용은 유료 요금제 정식 다운로드만 */
  const cr = a.commercialRight;
  if (a.aiPlan === "none" && cr === "paid_official") {
    return "AI 도구를 사용하지 않았다면 상업적 이용 권리 확인은 '해당 없음 (AI 미사용)'을 골라 주세요.";
  }
  if (a.aiPlan !== "none" && a.aiPlan !== "" && cr === "na") {
    return "AI 도구를 사용했다면 '해당 없음 (AI 미사용)'을 고를 수 없습니다. 유료 구독 중에 새로 생성하고 정식 다운로드한 곡만 올릴 수 있습니다.";
  }
  if (a.aiPlan === "free") {
    return "AI 무료 플랜으로 만든 곡은 나중에 유료로 바꿔도 올릴 수 없습니다. 유료 구독 중에 새로 생성하고 정식 다운로드한 곡만 올릴 수 있습니다.";
  }
  if (cr === "paid_official" && a.aiPlan === "paid" && a.officialDownload !== "yes") {
    return "유료 구독 중에 생성하고 정식 다운로드(공식 다운로드)한 곡만 상업적 이용 권한을 확인할 수 있습니다.";
  }
  return null;
}

/** YouTube 주소와 타 사이트 기등록 답이 어긋나는지 — 주소를 넣었으면 'YouTube만' 또는 '둘 다'여야 한다.
 *  화면(RoomView)과 서버(/api/songs/upload)가 같은 함수를 쓴다. */
export function youtubePlatformConflictError(youtubeUrl: string | undefined | null, platformRelease: PlatformRelease | ""): string | null {
  const url = (youtubeUrl ?? "").trim();
  if (!url) return null;
  if (platformRelease === "youtube" || platformRelease === "both") return null;
  return "YouTube 주소를 넣었다면 타 사이트 기등록 답을 'YouTube만' 또는 '둘 다'로 골라 주세요. 다른 사이트에 올리지 않았다면 YouTube 주소를 비워 주세요.";
}

/** 서버로 보내는 v2 권리 확인 본문 — 파생값(noTrustContract·contributionScope)은 서버가 다시 계산한다.
 *  고르지 않은 값("")은 그대로 보낸다 — 서버 zod 가 거절한다(화면 검증과 이중). */
export interface RightsPayloadV2 {
  policyVersion: string;
  membership: Membership | "";
  lyrics: LyricsContribution | "";
  melody: PartContribution | "";
  arrangement: PartContribution | "";
  aiTool: string;
  aiPlan: AiPlan | "";
  aiUsage: AiUsage | "";
  officialDownload: OfficialDownload | "";
  commercialRight: CommercialRight | "";
  originalWork: string;
  processRecord: ProcessRecord | "";
  /** 타 사이트 기등록 5택에서 파생한 값(아니요=false, 나머지=true, 미선택=null) — 기존 released_elsewhere 컬럼 호환용 */
  releasedElsewhere: boolean | null;
  contentIdRegistered: boolean | null;
  platformRelease: PlatformRelease | "";
  noInfringement: boolean;
  trustDeclared: boolean;
  exclusiveContractFree: boolean;
  notGuaranteed: boolean;
  penaltyAgreed: boolean;
  platformConsent: boolean;
  platformWarningAck: boolean;
  liabilityAgreed: boolean;
}

export function buildRightsPayload(a: RightsAnswers, c: RightsConsent): RightsPayloadV2 {
  return {
    policyVersion: RIGHTS_POLICY_VERSION,
    membership: a.membership,
    lyrics: a.lyrics,
    melody: a.melody,
    arrangement: a.arrangement,
    aiTool: a.aiTool.trim().slice(0, 120),
    aiPlan: a.aiPlan,
    aiUsage: a.aiUsage,
    officialDownload: a.officialDownload,
    commercialRight: a.commercialRight,
    originalWork: a.originalWork.trim().slice(0, 500),
    processRecord: a.processRecord,
    /* 새 5택 질문에서 파생 — '아니요'만 미발매(false), 나머지는 기발매(true), 고르지 않았으면 null(서버가 거절) */
    releasedElsewhere: a.platformRelease === "" ? null : a.platformRelease !== "none",
    contentIdRegistered: a.contentIdRegistered,
    platformRelease: a.platformRelease,
    /* 체크하지 않은 동의를 true 로 바꿔 보내지 않는다 — 그대로 보내면 API 의 z.literal(true) 가 거절한다 */
    noInfringement: c.noInfringement,
    trustDeclared: c.trustDeclared,
    exclusiveContractFree: c.exclusiveContractFree,
    notGuaranteed: c.notGuaranteed,
    penaltyAgreed: c.penaltyAgreed,
    platformConsent: c.platformConsent,
    platformWarningAck: c.platformWarningAck,
    liabilityAgreed: c.liabilityAgreed,
  };
}

/** v3(2027-01-02.3) 신규 필수 항목 — 스키마가 옛 화면(v2) 본문을 통과시킨 뒤 라우트가 422 로 막는다.
 *  (옛 화면에는 policyVersion 불일치 검사가 먼저 rights_update_required 를 돌려준다) */
export function rightsV3MissingError(r: {
  commercialRight?: string;
  platformRelease?: string;
  platformConsent?: boolean;
  platformWarningAck?: boolean;
  liabilityAgreed?: boolean;
}): string | null {
  if (r.commercialRight !== "paid_official" && r.commercialRight !== "na") {
    if (!r.commercialRight) return "유료 요금제 · 정식 다운로드 상업적 이용 권리 확인을 선택해 주세요.";
    return "유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 값이 올바르지 않습니다.";
  }
  if (!r.platformRelease) return "이미 다른 사이트(YouTube·음원유통사)에 올렸거나 올릴 예정인지 선택해 주세요.";
  if (!PLATFORM_RELEASE_OPTIONS.some((o) => o.value === r.platformRelease)) return "타 사이트 기등록 여부 값이 올바르지 않습니다.";
  if (r.platformConsent !== true) return "타 사이트 기등록 여부 유의사항 확인에 체크해 주세요.";
  if (needsPlatformWarning(r.platformRelease as PlatformRelease) && r.platformWarningAck !== true) {
    return "유통사 비독점 여부·Content ID 설정 확인 전까지 공개·매장 BGM 이용에 제한이 생길 수 있음을 확인 체크해 주세요.";
  }
  if (r.liabilityAgreed !== true) return "책임·면책 원칙 동의에 체크해 주세요.";
  return null;
}

/** 업로드 시 songs.contrib_detail.rightsDeclaration 으로 보존하는 기록(JSONB) — 서버가 채운다 */
export interface StoredRightsDeclaration {
  policyVersion: string;
  purpose: UploadPurpose;
  membership: Membership;
  noTrustContractDeclared: boolean;
  lyrics: LyricsContribution;
  melody: PartContribution;
  arrangement: PartContribution;
  contributionScope: LegacyContributionScope;
  aiTool: string;
  aiPlan: AiPlan;
  paidAiPlan: boolean;
  aiUsage: AiUsage;
  officialDownload: OfficialDownload;
  commercialRight: CommercialRight;
  originalWork: string;
  processRecord: ProcessRecord;
  releasedElsewhere: boolean | null;
  contentIdRegistered: boolean | null;
  platformRelease: PlatformRelease;
  noInfringement: boolean;
  trustDeclared: boolean;
  exclusiveContractFree: boolean;
  notGuaranteed: boolean;
  penaltyAgreed: boolean;
  platformConsent: boolean;
  platformWarningAck: boolean;
  liabilityAgreed: boolean;
  submittedAt: string;
}

export function buildStoredRights(
  r: Omit<RightsPayloadV2, "policyVersion" | "commercialRight" | "platformRelease" | "platformConsent" | "platformWarningAck" | "liabilityAgreed"> & {
    policyVersion?: string;
    commercialRight?: CommercialRight | "";
    platformRelease?: PlatformRelease | "";
    platformConsent?: boolean;
    platformWarningAck?: boolean;
    liabilityAgreed?: boolean;
  },
  purpose: UploadPurpose,
  submittedAt = new Date().toISOString(),
): StoredRightsDeclaration {
  return {
    policyVersion: RIGHTS_POLICY_VERSION,
    purpose,
    membership: r.membership as Membership,
    noTrustContractDeclared: r.membership === "none",
    lyrics: r.lyrics as LyricsContribution,
    melody: r.melody as PartContribution,
    arrangement: r.arrangement as PartContribution,
    contributionScope: deriveContributionScope(r),
    aiTool: r.aiTool,
    aiPlan: r.aiPlan as AiPlan,
    paidAiPlan: r.aiPlan === "paid",
    aiUsage: r.aiUsage as AiUsage,
    officialDownload: r.officialDownload as OfficialDownload,
    commercialRight: (r.commercialRight || "na") as CommercialRight,
    originalWork: r.originalWork,
    processRecord: r.processRecord as ProcessRecord,
    releasedElsewhere: r.platformRelease ? r.platformRelease !== "none" : r.releasedElsewhere,
    contentIdRegistered: r.contentIdRegistered,
    platformRelease: (r.platformRelease || "unknown") as PlatformRelease,
    noInfringement: r.noInfringement,
    trustDeclared: r.trustDeclared,
    exclusiveContractFree: r.exclusiveContractFree,
    notGuaranteed: r.notGuaranteed,
    penaltyAgreed: r.penaltyAgreed,
    platformConsent: r.platformConsent === true,
    platformWarningAck: r.platformWarningAck === true,
    liabilityAgreed: r.liabilityAgreed === true,
    submittedAt,
  };
}

/** 공개 보류 판정 — v2 로 업로드한 곡의 회원 여부가 비회원("none")이 아니고 아직 확인(해제)되지 않았으면 보류.
 *  기존(2027-01-02 이전) 곡은 rightsDeclaration 이 없으므로 보류되지 않는다. */
export function isMembershipHold(contribDetail: unknown): boolean {
  if (!contribDetail || typeof contribDetail !== "object") return false;
  const rd = (contribDetail as { rightsDeclaration?: unknown }).rightsDeclaration;
  if (!rd || typeof rd !== "object") return false;
  const r = rd as { membership?: unknown; membershipClearedAt?: unknown };
  return typeof r.membership === "string" && r.membership !== "none" && !r.membershipClearedAt;
}

/** 업로드 처리 갈래 — 악보 전용(scoreOnly)·공개 보류(hold)·1차 AI 청음 실행 여부를 한 곳에서 정한다.
 *  · 악보 전용(purpose=score, 스튜디오 작업 없음): 심사·배정 없음.
 *  · 회원·가입 예정·모름(hold): 업로드는 받되 1차 AI 청음·심사·차트·매장에 올리지 않는다.
 *  · 비회원(none) 심사용만 1차 AI 청음을 시작한다. */
export interface UploadGatePlan {
  isScoreOnlyUpload: boolean;
  storedPurpose: UploadPurpose;
  hold: boolean;
  runAnalysis: boolean;
}

export function planUploadGate(purpose: UploadPurpose, hasStudioJob: boolean, membership: Membership | ""): UploadGatePlan {
  const isScoreOnlyUpload = purpose === "score" && !hasStudioJob;
  const hold = membership !== "" && membership !== "none";
  return {
    isScoreOnlyUpload,
    storedPurpose: isScoreOnlyUpload ? "score" : "review",
    hold,
    runAnalysis: !isScoreOnlyUpload && !hold,
  };
}
