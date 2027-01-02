/**
 * 🧾 동의 영수증(SHA-256) — 서버 전용 해시 모듈 (node:crypto)
 *
 *  서버가 실제 업로드 때 만드는 기록:
 *    · 음원 파일 바이트 전체의 SHA-256 (audioSha256)
 *    · 동의 당시 정책 버전(policyVersion) + 동의 문구 전문의 SHA-256 (consentTextSha256)
 *    · 동의 시각 (consentedAt, ISO UTC) · 회원 ID (userId) · 핵심 응답 (core)
 *    → 위 요소를 정규화 JSON(canonicalJson)으로 묶어 SHA-256 한 값(receiptHash)을 만든다.
 *
 *  저장 위치: songs.contrib_detail.receipt (기존 JSONB — 마이그레이션 0).
 *  · 이 파일은 node:crypto 를 쓰므로 서버(라우트·시험)에서만 import 한다.
 *    화면은 타입과 표시 도우미(rights-confirm.ts 의 RightsReceipt·canonicalJson·isRightsReceipt)만 쓴다.
 *  · 영수증이 없는 곡(과거 등록곡)은 지어내지 않는다 — 화면은 "영수증 기능 도입 전 등록곡"으로 표시한다.
 */
import crypto from "node:crypto";
import {
  RIGHTS_RECEIPT_ALGORITHM,
  RIGHTS_RECEIPT_KIND,
  RIGHTS_RECEIPT_VERSION,
  canonicalJson,
  isRightsReceipt,
  rightsConsentText,
  type RightsConsentTextInput,
  type RightsReceipt,
  type RightsReceiptCore,
  type StoredRightsDeclaration,
} from "./rights-confirm";

const HEX64 = /^[0-9a-f]{64}$/;

/** 화면·라우트에서 contrib_detail 의 영수증을 안전하게 꺼낼 때 쓴다(순수 구현은 rights-confirm.ts) */
export { readRightsReceipt } from "./rights-confirm";

/** 문자열(UTF-8) 또는 바이트의 SHA-256 (소문자 hex 64자) */
export function sha256Hex(data: string | Uint8Array): string {
  const h = crypto.createHash("sha256");
  if (typeof data === "string") h.update(data, "utf8");
  else h.update(data);
  return h.digest("hex");
}

/** 동의 문구 전문(rightsConsentText)의 SHA-256 — 동의 당시 문구를 가리킨다 */
export function consentTextSha256For(a: RightsConsentTextInput): string {
  return sha256Hex(rightsConsentText(a));
}

/** 저장된 권리 확인 기록(rightsDeclaration)에서 영수증의 핵심 응답을 뽑는다 */
export function receiptCoreFromStored(s: Partial<StoredRightsDeclaration>): RightsReceiptCore {
  return {
    membership: String(s.membership ?? ""),
    lyrics: String(s.lyrics ?? ""),
    melody: String(s.melody ?? ""),
    arrangement: String(s.arrangement ?? ""),
    aiTool: typeof s.aiTool === "string" ? s.aiTool : "",
    aiPlan: String(s.aiPlan ?? ""),
    aiUsage: String(s.aiUsage ?? ""),
    officialDownload: String(s.officialDownload ?? ""),
    commercialRight: String(s.commercialRight ?? ""),
    processRecord: String(s.processRecord ?? ""),
    platformRelease: String(s.platformRelease ?? ""),
    contentIdRegistered: typeof s.contentIdRegistered === "boolean" ? s.contentIdRegistered : null,
    consents: {
      noInfringement: s.noInfringement === true,
      trustDeclared: s.trustDeclared === true,
      exclusiveContractFree: s.exclusiveContractFree === true,
      notGuaranteed: s.notGuaranteed === true,
      penaltyAgreed: s.penaltyAgreed === true,
      platformConsent: s.platformConsent === true,
      platformWarningAck: s.platformWarningAck === true,
      liabilityAgreed: s.liabilityAgreed === true,
    },
  };
}

export interface RightsReceiptInput {
  /** POST 때 저장한 권리 확인 기록(rightsDeclaration) — 정책 버전·문구 해시·동의 시각·답이 들어 있다 */
  stored: (Partial<StoredRightsDeclaration> & { consentTextSha256?: string }) | null | undefined;
  userId: string;
  /** 실제 업로드된 음원 바이트 전체의 SHA-256 */
  audioSha256: string;
  audioBytes?: number | null;
}

/**
 * 🧾 동의 영수증 생성 — 같은 입력이면 언제나 같은 receiptHash 가 나온다(결정론).
 *  · 동의 문구 해시(consentTextSha256)가 없는 기록(이 기능 도입 전 업로드·옛 권리 기록)은 영수증을 만들지 않는다(null).
 *  · 음원 해시가 SHA-256 hex 64자가 아니면 만들지 않는다.
 */
export function buildRightsReceipt(input: RightsReceiptInput): RightsReceipt | null {
  const s = input.stored;
  if (!s || typeof s !== "object") return null;
  if (typeof s.policyVersion !== "string" || !s.policyVersion) return null;
  if (typeof s.consentTextSha256 !== "string" || !HEX64.test(s.consentTextSha256)) return null;
  if (typeof s.submittedAt !== "string" || !s.submittedAt) return null;
  if (typeof input.userId !== "string" || !input.userId) return null;
  if (typeof input.audioSha256 !== "string" || !HEX64.test(input.audioSha256)) return null;

  const base = {
    kind: RIGHTS_RECEIPT_KIND as typeof RIGHTS_RECEIPT_KIND,
    v: RIGHTS_RECEIPT_VERSION as typeof RIGHTS_RECEIPT_VERSION,
    algorithm: RIGHTS_RECEIPT_ALGORITHM as typeof RIGHTS_RECEIPT_ALGORITHM,
    policyVersion: s.policyVersion,
    consentTextSha256: s.consentTextSha256,
    audioSha256: input.audioSha256,
    audioBytes: typeof input.audioBytes === "number" && Number.isFinite(input.audioBytes) ? input.audioBytes : null,
    consentedAt: s.submittedAt,
    userId: input.userId,
    core: receiptCoreFromStored(s),
  };
  const canonical = canonicalJson(base);
  return { ...base, canonical, receiptHash: sha256Hex(canonical) };
}

/**
 * 저장된 영수증의 해시를 다시 계산해 변조 여부를 확인한다.
 *  · canonical 문자열을 그대로 다시 해시해 receiptHash 와 같은지
 *  · 영수증의 나머지 필드를 다시 정규화한 JSON 이 canonical 과 같은지(둘 중 하나라도 바뀌면 false)
 */
export function verifyRightsReceipt(receipt: RightsReceipt | null | undefined): boolean {
  if (!isRightsReceipt(receipt)) return false;
  const { receiptHash, canonical, ...rest } = receipt;
  if (canonicalJson(rest) !== canonical) return false;
  return sha256Hex(canonical) === receiptHash;
}
