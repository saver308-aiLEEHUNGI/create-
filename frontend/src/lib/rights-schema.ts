/**
 * 🔐 권리·AI 활용 확인 요청 스키마 (2027-01-02 v2 · 2027-01-04 음저협·함저협 등록 시행 대응)
 *
 *  · v2 문항만 새 형식으로 받는다. 예전 화면(v1: 곡 단위 신탁단체 확인)이 보낸 본문은 legacy 스키마로만 통과해
 *    라우트에서 422 rights_update_required 로 거절한다.
 *  · legacy 스키마에는 .passthrough() 를 쓰지 않는다 — 여분 필드(membership 등)를 통과시키면 v2 검사를 우회할 수 있다.
 *  · v2 는 .strict() — 모르는 필드를 거절한다.
 *  · 악보 전용(/score)은 기발매·Content ID 를 묻지 않으므로 null 을 허용하고, 라우트가 심사용(review)에서는 null 을 거절한다.
 */
import { z } from "zod";

export const rightsV2Schema = z
  .object({
    /* 정책 버전 값의 일치는 라우트가 확인해 'rights_update_required'(새로고침 안내)로 돌려준다 — 여기서 literal 로 막으면 일반 validation_error 가 된다. */
    policyVersion: z.string().max(40).optional(),
    membership: z.enum(["none", "komca", "koscap", "pending", "unknown", "other_org"]),
    lyrics: z.enum(["human", "ai_edited", "ai", "none"]),
    melody: z.enum(["human", "ai_edited", "ai"]),
    arrangement: z.enum(["human", "ai_edited", "ai"]),
    aiTool: z.string().trim().max(120).optional().default(""),
    aiPlan: z.enum(["paid", "free", "none"]),
    aiUsage: z.enum(["none", "prompt_full", "input_to_ai", "partial_generate", "other_unknown"]),
    officialDownload: z.enum(["yes", "no", "unknown", "na"]),
    originalWork: z.string().trim().max(500).optional().default(""),
    processRecord: z.enum(["yes", "partial", "no"]),
    releasedElsewhere: z.boolean().nullable(),
    contentIdRegistered: z.boolean().nullable(),
    noInfringement: z.literal(true),
    trustDeclared: z.literal(true),
    exclusiveContractFree: z.literal(true),
    notGuaranteed: z.literal(true),
    penaltyAgreed: z.literal(true),
  })
  .strict();

export const rightsLegacySchema = z.object({
  paidAiPlan: z.boolean(),
  contributionScope: z.enum(["full_lyrics_melody", "partial_edit", "prompt_only"]),
  releasedElsewhere: z.boolean(),
  contentIdRegistered: z.boolean(),
  noInfringement: z.literal(true),
  noTrustContract: z.literal(true),
  penaltyAgreed: z.literal(true),
});

export const rightsSchema = z.union([rightsV2Schema, rightsLegacySchema]);

export type RightsV2Input = z.infer<typeof rightsV2Schema>;
export type RightsLegacyInput = z.infer<typeof rightsLegacySchema>;

/** 파싱 결과가 v2(새 문항)인지 — legacy 는 여분 필드를 버리므로 membership 키 자체가 없다. */
export function isRightsV2(r: RightsV2Input | RightsLegacyInput): r is RightsV2Input {
  return typeof r === "object" && r !== null && "membership" in r;
}
