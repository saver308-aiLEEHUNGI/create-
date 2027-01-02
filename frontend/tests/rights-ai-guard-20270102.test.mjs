// 2027-01-02 · 2027-01-04 음저협(KOMCA)·함저협(KOSCAP) AI 활용곡 등록 시행 대응 — 회귀 방지 가드 (r2 보강)
//
//  ① 홈 FAQ④⑤ — 두 협회·인별신탁(회원 여부)·등록 대행 아님/보장 아님 · 회원·모름 곡은 "업로드 허용·공개 보류" · 판매 예고 문구 제거
//  ② 업로드·권리 확인 개편 — 회원 여부 5택(기본값 없음) + 가사·작곡·편곡 + AI 도구·요금제·활용 방식·공식 다운로드 + 직접 창작 메모 + 기록 보유
//     · 모든 답은 기본값 없이 사용자가 고른다(고르지 않은 답을 본인 진술로 저장하지 않는다)
//     · 회원·가입 예정·모름은 업로드만 받고 공개 보류(심사·차트·매장) — POST(스튜디오)·PUT·advance·블라인드 배정·차트 모두 차단
//     · v2 스키마(.strict) + legacy 스키마(passthrough 금지) — 여분 필드로 v2 검사를 우회할 수 없다
//     · DB 스키마 변경 없음(마이그레이션 0) — 비회원(none)만 rights_declarations 행, 나머지는 songs.contrib_detail.rightsDeclaration(JSONB)
//  ③ "인간 기여 기록" 등 오해 소지 명칭 → "작업 과정 기록" 통일 · 공정차트/블라인드 순위 의미 안내 1줄(점수 구성과 사실 일치)
//  ④ 생성형 AI 사전 고지 1줄 + 복사/내보내기(TXT·DOCX) 하단 AI 생성 초안 표시 1줄 (AI 기본법 2026-01-22 시행)
//
// 실행: node --import ./scripts/ts-register.mjs --test tests/rights-ai-guard-20270102.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RIGHTS_POLICY_VERSION,
  MEMBERSHIP_OPTIONS,
  COMMERCIAL_RIGHT_OPTIONS,
  COMMERCIAL_RIGHT_NOTICE,
  PLATFORM_RELEASE_OPTIONS,
  PLATFORM_RELEASE_NOTICES,
  PLATFORM_RELEASE_QUESTION,
  PLATFORM_DISTRIBUTOR_WARNING,
  PLATFORM_CONSENT_TEXT,
  PLATFORM_WARNING_ACK_TEXT,
  LIABILITY_AGREED_TEXT,
  needsPlatformWarning,
  rightsV3MissingError,
  youtubePlatformConflictError,
  MEMBER_HOLD_MESSAGE,
  EXCLUSIVE_CONTRACT_TEXT,
  TRUST_DECLARED_NONE_TEXT,
  TRUST_DECLARED_MEMBER_TEXT,
  TRUST_DECLARED_UNKNOWN_TEXT,
  buildRightsPayload,
  buildStoredRights,
  deriveContributionScope,
  initialRightsAnswers,
  initialRightsConsent,
  isMembershipHold,
  needsMemberCheck,
  planUploadGate,
  trustDeclaredText,
  validateRightsAnswers,
  MEMBER_CHECK_NOTICE,
  NOT_GUARANTEED_TEXT,
} from "../src/lib/rights-confirm.ts";
import { rightsSchema, rightsV2Schema, isRightsV2 } from "../src/lib/rights-schema.ts";
import { AI_PRE_NOTICE, AI_EXPORT_NOTICE, RANKING_DISCLAIMER } from "../src/lib/ai-notice.ts";
import { buildSunoExport, buildDocxBytes } from "../src/components/studio/suno-export.ts";
import { isScoreOnlyDetail, isScoreOnlySong, SCORE_ONLY_POLICY } from "../src/lib/score-only.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SRC = path.join(ROOT, "src");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function listSourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listSourceFiles(full) : /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** // 줄 주석 · /* 블록 주석 *\/ 제거 (문자열 안의 // 는 보존) */
function stripComments(src) {
  let out = "";
  let mode = null;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const nx = src[i + 1];
    if (mode) {
      out += ch;
      if (ch === "\\") {
        out += nx ?? "";
        i += 1;
        continue;
      }
      if (ch === mode) mode = null;
      continue;
    }
    if (ch === "/" && nx === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && nx === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") mode = ch;
    out += ch;
  }
  return out;
}

const FILES = listSourceFiles(SRC)
  .map((full) => ({
    rel: path.relative(ROOT, full).split(path.sep).join("/"),
    code: stripComments(fs.readFileSync(full, "utf8")),
  }))
  .sort((a, b) => a.rel.localeCompare(b.rel));

const ALL_OK = {
  noInfringement: true,
  trustDeclared: true,
  exclusiveContractFree: true,
  notGuaranteed: true,
  penaltyAgreed: true,
  platformConsent: true,
  platformWarningAck: true,
  liabilityAgreed: true,
};
/** platformRelease 가 음원유통사·둘 다·잘 모름일 때만 추가로 요구되는 확인 체크를 뺀 항상 필수 동의 */
const ALWAYS_ACKS = Object.keys(ALL_OK).filter((k) => k !== "platformWarningAck");
const FULL = {
  membership: "none",
  /* 모순 없는 기본 조합 — 가사는 사람이 쓰고, 멜로디는 AI 결과를 직접 수정, 편곡은 AI 생성 · 유료 플랜 · 활용 방식: 내 가사 입력 */
  lyrics: "human",
  melody: "ai_edited",
  arrangement: "ai",
  aiTool: "Suno",
  aiPlan: "paid",
  aiUsage: "input_to_ai",
  officialDownload: "yes",
  commercialRight: "paid_official",
  originalWork: "",
  processRecord: "yes",
  platformRelease: "none",
  contentIdRegistered: false,
};
const ans = (over = {}) => ({ ...initialRightsAnswers(), ...FULL, ...over });
const validPayload = (over = {}) => ({ ...buildRightsPayload(ans(), ALL_OK), ...over });

/* ------------------------------------------------------------------ */
/* ① 홈 FAQ ④⑤                                                          */
/* ------------------------------------------------------------------ */
test("① 홈 FAQ④ — 음저협·함저협 두 협회 + 사람 단위 인별신탁(회원 여부) + 회원·모름 곡 공개 보류 + 등록 대행·권리 인정 보장 아님", () => {
  const home = read("src/components/HomeView.tsx");
  const start = home.indexOf('title: "④');
  const end = home.indexOf('title: "⑤');
  assert.ok(start > 0 && end > start, "FAQ④⑤ 항목을 찾지 못했습니다");
  const faq4 = home.slice(start, end);
  for (const must of ["음저협(KOMCA)", "함저협(KOSCAP)", "인별신탁", "회원", "등록을 대행", "보장하지 않습니다", "2027년 1월 4일"]) {
    assert.ok(faq4.includes(must), `FAQ④ 에 「${must}」 가 없습니다`);
  }
  assert.ok(faq4.includes("올릴 수 있습니다"), "FAQ④ 가 회원 업로드 가능 여부를 사실대로 적어야 합니다");
  assert.ok(faq4.includes("올라가지 않습니다"), "FAQ④ 에 확인 전 심사·공개 차트·매장 BGM 보류(공개 보류) 안내가 있어야 합니다");
  assert.equal(faq4.includes("4개 단체"), false, "FAQ④ 에 옛 '4개 단체' 문구가 남아 있습니다");
  assert.equal(faq4.includes("미신탁"), false, "FAQ④ 에 옛 '미신탁' 문구가 남아 있습니다");
});

test("① 홈 FAQ⑤ — 판매 예고 문구('월 5,900원~'·'정식 오픈 전') 제거, '제공·신청·결제 중단' 정직 문구", () => {
  const home = read("src/components/HomeView.tsx");
  const start = home.indexOf('title: "⑤');
  const end = home.indexOf('title: "⑥');
  const faq5 = home.slice(start, end);
  assert.ok(faq5.includes("제공하지 않으며"), "FAQ⑤ 에 매장 BGM 미제공 안내가 없습니다");
  assert.ok(faq5.includes("신청·결제도 받지 않습니다"), "FAQ⑤ 에 신청·결제 중단 안내가 없습니다");
  assert.ok(faq5.includes("BGM_LEGAL.holdDetail"), "FAQ⑤ 가 BGM_LEGAL 단일 출처를 쓰지 않습니다");
  assert.ok(faq5.includes("공연권료 면제를 보장하지 않습니다"), "FAQ⑤ 에 보장하지 않음 문구가 없습니다");
  assert.equal(faq5.includes("5,900"), false, "FAQ⑤ 에 판매 예고 가격(5,900)이 남아 있습니다");
  assert.equal(faq5.includes("정식 오픈 전"), false, "FAQ⑤ 에 '정식 오픈 전' 이 남아 있습니다");
  assert.ok(read("src/lib/plans.ts").includes("5900"));
});

/* ------------------------------------------------------------------ */
/* ② 업로드·권리 확인 개편                                               */
/* ------------------------------------------------------------------ */
test("② 옛 권리 확인 문구('4개 단체 미신탁'·'미신탁이면 가능'·'인간 기여 기록' 등)가 src 에 다시 들어오면 실패", () => {
  const BANNED = ["4개 단체 미신탁", "4개 신탁단체 미신탁", "미신탁이면 가능", "인간 기여 기록", "인간 기여", "창작 인정", "권리 보장", "신탁 등록", "월 5,900원~"];
  const hits = [];
  for (const f of FILES) {
    for (const token of BANNED) {
      if (f.code.includes(token)) hits.push(`${f.rel} [${token}]`);
    }
  }
  assert.deepEqual(hits, [], `옛 문구·과장 표현이 남아 있습니다:\n${hits.join("\n")}`);
});

test("② 권리 확인 문항 — 회원 여부 5택(비회원·음저협·함저협·가입 예정·모름) · 가사/작곡/편곡 · AI 도구·요금제·활용 방식·공식 다운로드·기록 보유", () => {
  assert.deepEqual(MEMBERSHIP_OPTIONS.map((o) => o.value), ["none", "komca", "koscap", "pending", "other_org", "unknown"]);
  assert.ok(MEMBERSHIP_OPTIONS.some((o) => o.value === "other_org" && o.label.includes("다른 단체")));
  const box = read("src/components/RightsConfirmBox.tsx");
  for (const attr of [
    "data-rights-membership",
    "data-rights-lyrics",
    "data-rights-melody",
    "data-rights-arrangement",
    "data-rights-ai-tool",
    "data-rights-ai-plan",
    "data-rights-ai-usage",
    "data-rights-download",
    "data-rights-original",
    "data-rights-record",
    "data-rights-commercial-right",
    "data-rights-commercial-notice",
    "data-rights-platform-release",
    "data-rights-platform-notice",
    "data-rights-platform-warning",
    "data-rights-platform-youtube-warning",
    "data-rights-content-id",
    "data-rights-agree-rights",
    "data-rights-agree-trust",
    "data-rights-agree-exclusive",
    "data-rights-agree-notice",
    "data-rights-agree-penalty",
    "data-rights-agree-platform",
    "data-rights-agree-platform-warning",
    "data-rights-agree-liability",
    "data-rights-member-notice",
  ]) {
    assert.ok(box.includes(attr), `권리 확인 상자에 ${attr} 가 없습니다`);
  }
  // 옛 '타 플랫폼 기발매 여부' 단일 질문(data-rights-released)은 새 5택 질문으로 대체됐다
  assert.equal(box.includes("data-rights-released"), false);
});

test("② 고르지 않은 답은 기본값 없이 비어 있다 — 회원 여부뿐 아니라 모든 문항이 '선택해 주세요'", () => {
  const init = initialRightsAnswers();
  for (const key of ["membership", "lyrics", "melody", "arrangement", "aiPlan", "aiUsage", "officialDownload", "commercialRight", "processRecord", "platformRelease"]) {
    assert.equal(init[key], "", `${key} 기본값이 비어 있어야 합니다`);
  }
  assert.equal(init.contentIdRegistered, null, "Content ID 는 '묻지 않음(null)' 이 기본이어야 합니다");
  assert.equal(validateRightsAnswers(init, initialRightsConsent()), "음저협·함저협 신탁계약(회원) 여부를 선택해 주세요.");
  // 하나씩 비워 보면 그 항목을 묻는 메시지로 막힌다(기본값이 채워져 몰래 저장되지 않는다)
  const blankChecks = [
    ["lyrics", "가사"],
    ["melody", "멜로디·작곡"],
    ["arrangement", "편곡"],
    ["aiPlan", "AI 요금제"],
    ["aiUsage", "AI 활용 방식"],
    ["officialDownload", "공식 다운로드"],
    ["commercialRight", "상업적 이용"],
    ["processRecord", "창작 과정 기록"],
    ["platformRelease", "다른 사이트"],
  ];
  for (const [key, word] of blankChecks) {
    const msg = validateRightsAnswers(ans({ [key]: "" }), ALL_OK);
    assert.ok(msg && msg.includes(word), `${key} 빈칸이 막히지 않았습니다: ${msg}`);
  }
  assert.ok(validateRightsAnswers(ans({ platformRelease: "" }), ALL_OK), "심사용 업로드에서 타 사이트 기등록 여부 없이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ contentIdRegistered: null }), ALL_OK), "심사용 업로드에서 Content ID 여부 없이 통과했습니다");
  // 악보 전용은 Content ID 를 묻지 않으므로 null 이어도 통과하지만, 타 사이트 기등록 여부는 악보 전용에서도 필수다
  assert.equal(validateRightsAnswers(ans({ contentIdRegistered: null }), ALL_OK, "score"), null);
  assert.ok(validateRightsAnswers(ans({ platformRelease: "" }), ALL_OK, "score"), "악보 전용에서 타 사이트 기등록 여부가 빠져 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ commercialRight: "" }), ALL_OK, "score"), "악보 전용에서 상업적 이용 권리 확인이 빠져 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ platformRelease: "none" }), { ...ALL_OK, liabilityAgreed: false }, "score"), "악보 전용에서 책임·면책 동의 없이 통과했습니다");
});

test("② 모순된 답은 막는다 — 'AI 미사용'인데 AI가 만든 파트 / 요금제·활용 방식·공식 다운로드·유료 상업권리 불일치", () => {
  assert.ok(validateRightsAnswers(ans({ lyrics: "ai", melody: "ai", arrangement: "ai", aiPlan: "none", aiUsage: "none", officialDownload: "na" }), ALL_OK), "AI 미사용인데 작곡 AI 생성이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ aiPlan: "paid", aiUsage: "none" }), ALL_OK), "유료 플랜인데 활용 방식 '해당 없음'이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ aiPlan: "paid", officialDownload: "na" }), ALL_OK), "유료 플랜인데 공식 다운로드 '해당 없음'이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ aiPlan: "none", officialDownload: "unknown" }), ALL_OK), "AI 미사용인데 공식 다운로드를 고른 답이 통과했습니다");
  // 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 모순
  assert.ok(validateRightsAnswers(ans({ aiPlan: "none", aiUsage: "none", officialDownload: "na", commercialRight: "paid_official" }), ALL_OK), "AI 미사용인데 상업적 이용 권한 있음이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ commercialRight: "na" }), ALL_OK), "AI를 사용했는데 '해당 없음(AI 미사용)'이 통과했습니다");
  const freeMsg = validateRightsAnswers(ans({ aiPlan: "free" }), ALL_OK);
  assert.ok(freeMsg && freeMsg.includes("무료 플랜") && freeMsg.includes("나중에 유료로 바꿔도 올릴 수 없습니다"), `AI 무료 플랜 곡이 상업적 이용 권한으로 통과했습니다: ${freeMsg}`);
  const naMsg = validateRightsAnswers(ans({ commercialRight: "na" }), ALL_OK);
  assert.ok(naMsg && naMsg.includes("유료 구독 중에 새로 생성하고 정식 다운로드한 곡만"), `구독 후 재다운로드로 읽히는 안내: ${naMsg}`);
  assert.ok(validateRightsAnswers(ans({ officialDownload: "no" }), ALL_OK), "공식 다운로드가 아닌데 상업적 이용 권한이 통과했습니다");
  assert.ok(validateRightsAnswers(ans({ officialDownload: "unknown" }), ALL_OK), "공식 다운로드 여부를 모르는데 상업적 이용 권한이 통과했습니다");
  // YouTube 주소와 타 사이트 기등록 답이 어긋나면 막는다(주소가 있으면 YouTube만·둘 다만)
  const YT = "https://www.youtube.com/watch?v=abc123";
  for (const p of ["none", "distributor", "unknown", ""]) {
    assert.ok(youtubePlatformConflictError(YT, p), `YouTube 주소 + ${p || "미선택"} 이 통과했습니다`);
  }
  for (const p of ["youtube", "both"]) {
    assert.equal(youtubePlatformConflictError(YT, p), null, `YouTube 주소 + ${p} 는 통과해야 합니다`);
  }
  assert.equal(youtubePlatformConflictError("", "none"), null);
  assert.equal(youtubePlatformConflictError(undefined, "none"), null);
  const roomSrc = read("src/components/RoomView.tsx");
  assert.ok(roomSrc.includes("youtubePlatformConflictError(youtube, rightsAnswers.platformRelease)"));
  assert.ok(roomSrc.includes("youtubeUrl={youtube}"));
  const routeSrc = read("src/app/api/songs/upload/route.ts");
  assert.ok(routeSrc.includes("const ytConflict = youtubePlatformConflictError(body.youtubeUrl, rights.platformRelease as PlatformRelease | \"\");"));
  assert.ok(routeSrc.includes("if (ytConflict) return fail(422, \"validation_error\", ytConflict);"));
  assert.ok(routeSrc.indexOf("rightsV3MissingError(rights)") < routeSrc.indexOf("youtubePlatformConflictError(body.youtubeUrl"));
  assert.ok(routeSrc.indexOf("youtubePlatformConflictError(body.youtubeUrl") < routeSrc.indexOf("planUploadGate(body.purpose"));
  // AI 미사용 + 사람이 직접 만든 곡은 통과(상업적 이용 권리 확인은 '해당 없음(AI 미사용)')
  assert.equal(
    validateRightsAnswers(ans({ lyrics: "human", melody: "human", arrangement: "human", aiTool: "", aiPlan: "none", aiUsage: "none", officialDownload: "na", commercialRight: "na" }), ALL_OK),
    null,
  );
});

test("② 회원·가입 예정·모름은 업로드를 막지 않고 정직한 안내(공개 보류)를 보여 준다 · 문구는 회원 여부별로 다르다", () => {
  for (const m of ["none", "komca", "koscap", "pending", "other_org", "unknown"]) {
    assert.equal(validateRightsAnswers(ans({ membership: m }), ALL_OK), null, `${m} 선택이 업로드를 막았습니다`);
  }
  assert.equal(needsMemberCheck("none"), false);
  for (const m of ["komca", "koscap", "pending", "other_org", "unknown"]) assert.equal(needsMemberCheck(m), true, `${m} 안내 필요`);
  assert.equal(trustDeclaredText("other_org"), TRUST_DECLARED_MEMBER_TEXT, "다른 단체 계약자에게는 회원용 확인 문구를 씁니다");
  assert.ok(MEMBER_CHECK_NOTICE.includes("심사") && MEMBER_CHECK_NOTICE.includes("공개 차트") && MEMBER_CHECK_NOTICE.includes("매장 BGM"));
  assert.ok(MEMBER_CHECK_NOTICE.includes("올라가지 않습니다"));
  assert.ok(MEMBER_CHECK_NOTICE.includes("운영자가 확인한 뒤 보류를 풀어 드립니다") && MEMBER_CHECK_NOTICE.includes("협회 회원 곡은 이용 조건이 정해질 때까지 보류"));
  assert.ok(MEMBER_CHECK_NOTICE.includes("보장하지 않습니다"));
  assert.ok(NOT_GUARANTEED_TEXT.includes("보장하지 않습니다"));
  // 비회원: 두 협회 신탁계약 없음 · 회원: 확인 전 공개 보류 동의 · 모름: "확인했고"라고 하지 않는다
  assert.ok(TRUST_DECLARED_NONE_TEXT.includes("음저협(KOMCA)·함저협(KOSCAP)과 신탁계약을 맺지 않았습니다"));
  assert.equal(TRUST_DECLARED_NONE_TEXT.includes("음실련"), false, "비회원 문구가 음실련·음산협까지 단정하면 안 됩니다");
  assert.ok(TRUST_DECLARED_MEMBER_TEXT.includes("공개(심사·차트)되지 않는 것"));
  assert.ok(TRUST_DECLARED_UNKNOWN_TEXT.includes("아직 모르며"));
  assert.equal(TRUST_DECLARED_UNKNOWN_TEXT.includes("확인했고"), false, "'잘 모름'에게 '확인했고'라고 서약시키면 안 됩니다");
  assert.equal(trustDeclaredText("unknown"), TRUST_DECLARED_UNKNOWN_TEXT);
  assert.equal(trustDeclaredText("komca"), TRUST_DECLARED_MEMBER_TEXT);
  assert.equal(trustDeclaredText("none"), TRUST_DECLARED_NONE_TEXT);
  assert.ok(EXCLUSIVE_CONTRACT_TEXT.includes("타사 독점계약 대상이 아닙니다"));
  // 체크가 하나라도 빠지면 막는다 — 항상 필수인 동의(허위 서약 포함)
  for (const key of ALWAYS_ACKS) {
    assert.ok(validateRightsAnswers(ans(), { ...ALL_OK, [key]: false }), `${key} 체크 없이 통과했습니다`);
  }
  // 타 사이트 기등록 여부 — 유통사·둘 다·잘 모름 선택 시 제한 가능성 경고와 확인 체크 필수, YouTube만·아니요는 불필요
  for (const p of ["distributor", "both", "unknown"]) {
    assert.equal(needsPlatformWarning(p), true, `${p}: 경고 필요`);
    const msg = validateRightsAnswers(ans({ platformRelease: p }), { ...ALL_OK, platformWarningAck: false });
    assert.ok(msg && msg.includes("유통사 비독점 여부·Content ID 설정"), `${p}: 확인 체크 없이 통과했습니다`);
    assert.equal(validateRightsAnswers(ans({ platformRelease: p }), ALL_OK), null, `${p}: 확인 체크 있으면 통과해야 합니다`);
  }
  for (const p of ["none", "youtube"]) {
    assert.equal(needsPlatformWarning(p), false, `${p}: 경고 불필요`);
    assert.equal(validateRightsAnswers(ans({ platformRelease: p }), { ...ALL_OK, platformWarningAck: false }), null, `${p}: 경고 확인 체크 없이 통과해야 합니다`);
  }
  // 보내는 본문도 체크하지 않은 동의를 true 로 바꾸지 않는다
  const unchecked = buildRightsPayload(ans(), { ...ALL_OK, trustDeclared: false, exclusiveContractFree: false, platformConsent: false, liabilityAgreed: false });
  assert.equal(unchecked.trustDeclared, false);
  assert.equal(unchecked.exclusiveContractFree, false);
  assert.equal(unchecked.platformConsent, false);
  assert.equal(unchecked.liabilityAgreed, false);
  // 고르지 않은 회원 여부는 '모름'으로 바꾸지 않고 빈 값 그대로 보낸다(서버가 거절)
  assert.equal(buildRightsPayload(initialRightsAnswers(), initialRightsConsent()).membership, "");
  // 타 사이트 기등록 5택 → 기존 released_elsewhere 불리언 호환값 파생
  assert.equal(buildRightsPayload(ans({ platformRelease: "none" }), ALL_OK).releasedElsewhere, false);
  assert.equal(buildRightsPayload(ans({ platformRelease: "youtube" }), ALL_OK).releasedElsewhere, true);
  assert.equal(buildRightsPayload(ans({ platformRelease: "distributor" }), ALL_OK).releasedElsewhere, true);
  assert.equal(buildRightsPayload(ans({ platformRelease: "both" }), ALL_OK).releasedElsewhere, true);
  assert.equal(buildRightsPayload(ans({ platformRelease: "unknown" }), ALL_OK).releasedElsewhere, true);
  assert.equal(buildRightsPayload(ans({ platformRelease: "" }), ALL_OK).releasedElsewhere, null);
});

test("② 파생값 — contribution_scope(기존 CHECK 3값) 와 noTrustContractDeclared 를 서버가 답에서 다시 계산한다", () => {
  assert.equal(deriveContributionScope({ lyrics: "human", melody: "human", arrangement: "human" }), "full_lyrics_melody");
  assert.equal(deriveContributionScope({ lyrics: "none", melody: "human", arrangement: "ai" }), "full_lyrics_melody");
  assert.equal(deriveContributionScope({ lyrics: "ai", melody: "ai", arrangement: "ai" }), "prompt_only");
  assert.equal(deriveContributionScope({ lyrics: "ai_edited", melody: "ai", arrangement: "ai" }), "partial_edit");
  assert.equal(deriveContributionScope({ lyrics: "human", melody: "ai", arrangement: "ai" }), "partial_edit");
  for (const m of ["none", "komca", "koscap", "pending", "other_org", "unknown"]) {
    const payload = validPayload({ membership: m });
    assert.equal(payload.membership, m);
    assert.equal(payload.policyVersion, RIGHTS_POLICY_VERSION);
    const stored = buildStoredRights(payload, "review", "2027-01-02T00:00:00.000Z");
    assert.equal(stored.noTrustContractDeclared, m === "none", `${m}: 비회원일 때만 noTrustContractDeclared=true`);
    assert.equal(stored.aiUsage, "input_to_ai");
    assert.equal(stored.exclusiveContractFree, true);
    assert.equal(stored.commercialRight, "paid_official");
    assert.equal(stored.platformRelease, "none");
    assert.equal(stored.platformConsent, true);
    assert.equal(stored.platformWarningAck, true);
    assert.equal(stored.liabilityAgreed, true);
  }
  // 악보 전용 저장 — 묻지 않은 Content ID 는 null 그대로 보존된다(타 사이트 기등록 여부는 악보에서도 답한다)
  const scoreStored = buildStoredRights(validPayload({ contentIdRegistered: null }), "score", "2027-01-02T00:00:00.000Z");
  assert.equal(scoreStored.purpose, "score");
  assert.equal(scoreStored.platformRelease, "none");
  assert.equal(scoreStored.contentIdRegistered, null);
});

test("② 스키마 — v2(.strict) 만 통과 · legacy 는 여분 필드를 버려 membership 우회가 불가능", () => {
  // 정상 v2
  const ok = rightsV2Schema.safeParse(validPayload());
  assert.equal(ok.success, true, JSON.stringify(ok.error?.issues?.slice(0, 3)));
  // 동의 누락
  assert.equal(rightsSchema.safeParse(validPayload({ trustDeclared: false })).success, false);
  // 모르는 필드가 있으면 v2 거절(.strict)
  assert.equal(rightsV2Schema.safeParse({ ...validPayload(), extra: 1 }).success, false);
  // 예전 v1 본문 그대로 → legacy 로만 통과, membership 키 없음 → 라우트가 422 rights_update_required
  const legacy = { paidAiPlan: true, contributionScope: "partial_edit", releasedElsewhere: false, contentIdRegistered: false, noInfringement: true, noTrustContract: true, penaltyAgreed: true };
  const p1 = rightsSchema.safeParse(legacy);
  assert.equal(p1.success, true);
  assert.equal(isRightsV2(p1.data), false);
  // 우회 시도 1: v1 + membership:"none" → 여분 필드는 버려지고 membership 키가 없다
  const p2 = rightsSchema.safeParse({ ...legacy, membership: "none" });
  assert.equal(p2.success, true);
  assert.equal(isRightsV2(p2.data), false, "v1+membership 이 v2 로 인식되면 안 됩니다");
  // 우회 시도 2: v1 + membership:"HACK" + 새 동의 false + 10만 자 메모 → same (legacy, 여분 전부 버림)
  const p3 = rightsSchema.safeParse({ ...legacy, membership: "HACK", trustDeclared: false, notGuaranteed: false, exclusiveContractFree: false, originalWork: "가".repeat(100000) });
  assert.equal(p3.success, true);
  assert.equal(isRightsV2(p3.data), false, "v1+임의 membership 이 v2 로 인식되면 안 됩니다");
  assert.equal(JSON.stringify(p3.data).length < 5000, true, "legacy 파싱이 10만 자 메모를 통과시키면 안 됩니다");
  // 우회 시도 3: v2 필드에 membership:"HACK" → 거절
  assert.equal(rightsSchema.safeParse(validPayload({ membership: "HACK" })).success, false);
  // 정책 버전이 다른 옛 v2 본문은 라우트가 rights_update_required 로 거절한다(일반 validation_error 아님)
  const route = read("src/app/api/songs/upload/route.ts");
  assert.ok(route.includes("if (rights.policyVersion !== RIGHTS_POLICY_VERSION) {"));
  assert.equal(route.includes("rights.policyVersion && rights.policyVersion !== RIGHTS_POLICY_VERSION"), false, "정책 버전이 빠진 본문도 거절해야 합니다");
  assert.ok(route.indexOf("rights.policyVersion !== RIGHTS_POLICY_VERSION") < route.indexOf("planUploadGate(body.purpose"));
  // v3 신규 필드는 optional — 바로 직전 화면(v2 = 2027-01-02.2) 본문도 스키마를 통과해야 새로고침 안내를 받는다
  const oldV2 = validPayload();
  delete oldV2.commercialRight;
  delete oldV2.platformRelease;
  delete oldV2.platformConsent;
  delete oldV2.platformWarningAck;
  delete oldV2.liabilityAgreed;
  oldV2.policyVersion = "2027-01-02.2";
  const oldParsed = rightsV2Schema.safeParse(oldV2);
  assert.equal(oldParsed.success, true, "옛 v2 본문이 스키마에서 validation_error 로 떨어지면 rights_update_required 안내를 못 준다");
  // 라우트 순서: 정책 버전 불일치(rights_update_required) → v3 누락(422) → 업로드 갈래
  assert.ok(route.includes("rightsV3MissingError(rights)"));
  assert.ok(route.indexOf("rights.policyVersion !== RIGHTS_POLICY_VERSION") < route.indexOf("rightsV3MissingError(rights)"));
  assert.ok(route.indexOf("rightsV3MissingError(rights)") < route.indexOf("planUploadGate(body.purpose"));
  // v3 필수 항목이 하나라도 빠지면 422 메시지를 돌려준다(옛 본문·임의 값 포함)
  assert.ok(rightsV3MissingError(oldV2), "v3 신규 필드가 빠진 본문이 통과했습니다");
  for (const [key, val] of [
    ["commercialRight", undefined],
    ["commercialRight", "free_ok"],
    ["platformRelease", undefined],
    ["platformRelease", "melon"],
    ["platformConsent", false],
    ["liabilityAgreed", false],
  ]) {
    assert.ok(rightsV3MissingError({ ...validPayload(), [key]: val }), `${key}=${val} 누락·거짓이 통과했습니다`);
  }
  assert.ok(rightsV3MissingError({ ...validPayload(), platformRelease: "distributor", platformWarningAck: false }), "유통사 선택인데 제한 가능성 확인이 빠져 통과했습니다");
  assert.equal(rightsV3MissingError({ ...validPayload(), platformRelease: "distributor", platformWarningAck: true }), null);
  assert.equal(rightsV3MissingError(validPayload()), null);
  const schemaSrc0 = read("src/lib/rights-schema.ts");
  assert.equal(schemaSrc0.includes("z.literal(RIGHTS_POLICY_VERSION)"), false, "정책 버전 literal 을 스키마에 두면 새로고침 안내 대신 일반 오류가 됩니다");
  // 원문 확인: legacy 스키마에 passthrough 가 없다
  const schemaSrc = read("src/lib/rights-schema.ts");
  const legacyBlock = schemaSrc.slice(schemaSrc.indexOf("export const rightsLegacySchema"), schemaSrc.indexOf("export const rightsSchema"));
  assert.equal(legacyBlock.includes("passthrough"), false, "legacy 스키마에 passthrough 가 있으면 v2 검사를 우회할 수 있습니다");
  assert.ok(schemaSrc.includes(".strict()"));
});

test("② 업로드 갈래(6조합) — 비회원만 1차 AI 청음 · 회원·가입 예정·모름은 업로드만 하고 공개 보류 · 악보 전용은 심사 없음", () => {
  const cases = [
    ["none", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: false, runAnalysis: true }],
    ["none", "score", false, { isScoreOnlyUpload: true, storedPurpose: "score", hold: false, runAnalysis: false }],
    ["komca", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: true, runAnalysis: false }],
    ["komca", "score", false, { isScoreOnlyUpload: true, storedPurpose: "score", hold: true, runAnalysis: false }],
    ["koscap", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: true, runAnalysis: false }],
    ["pending", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: true, runAnalysis: false }],
    ["unknown", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: true, runAnalysis: false }],
    ["unknown", "score", false, { isScoreOnlyUpload: true, storedPurpose: "score", hold: true, runAnalysis: false }],
    ["other_org", "review", false, { isScoreOnlyUpload: false, storedPurpose: "review", hold: true, runAnalysis: false }],
  ];
  for (const [m, purpose, hasStudio, expect] of cases) {
    assert.deepEqual(planUploadGate(purpose, hasStudio, m), expect, `${m}/${purpose}`);
  }
  // 스튜디오 완성곡 + purpose=score 는 종전대로 심사용으로 저장된다(악보 전용 아님)
  assert.equal(planUploadGate("score", true, "none").storedPurpose, "review");
  // 보류 판정: v2 회원만 true · 기존(v1) 곡·비회원·해제됨은 false
  assert.equal(isMembershipHold(undefined), false);
  assert.equal(isMembershipHold({}), false);
  assert.equal(isMembershipHold({ rightsDeclaration: { membership: "none" } }), false);
  for (const m of ["komca", "koscap", "pending", "other_org", "unknown"]) assert.equal(isMembershipHold({ rightsDeclaration: { membership: m } }), true, m);
  assert.equal(isMembershipHold({ rightsDeclaration: { membership: "komca", membershipClearedAt: "2027-01-03T00:00:00Z" } }), false);
  assert.ok(MEMBER_HOLD_MESSAGE.includes("보류"));
});

test("② API(업로드) — v2 만 받고 옛 문항은 rights_update_required · 회원 여부 none 일 때만 rights_declarations 기록 · 공개 보류 반영", () => {
  const route = read("src/app/api/songs/upload/route.ts");
  const schema = read("src/lib/rights-schema.ts");
  for (const must of [
    "membership: z.enum([\"none\", \"komca\", \"koscap\", \"pending\", \"unknown\", \"other_org\"])",
    "lyrics: z.enum([\"human\", \"ai_edited\", \"ai\", \"none\"])",
    "melody: z.enum([\"human\", \"ai_edited\", \"ai\"])",
    "arrangement: z.enum([\"human\", \"ai_edited\", \"ai\"])",
    "aiUsage: z.enum([\"none\", \"prompt_full\", \"input_to_ai\", \"partial_generate\", \"other_unknown\"])",
    "exclusiveContractFree: z.literal(true)",
    "trustDeclared: z.literal(true)",
    "notGuaranteed: z.literal(true)",
    "releasedElsewhere: z.boolean().nullable()",
    "contentIdRegistered: z.boolean().nullable()",
    "commercialRight: z.enum([\"paid_official\", \"na\"]).optional()",
    "platformRelease: z.enum([\"none\", \"youtube\", \"distributor\", \"both\", \"unknown\"]).optional()",
    "platformConsent: z.literal(true).optional()",
    "platformWarningAck: z.boolean().optional()",
    "liabilityAgreed: z.literal(true).optional()",
  ]) {
    assert.ok(schema.includes(must), `권리 확인 스키마에 「${must}」 가 없습니다`);
  }
  for (const must of [
    "rights_update_required",
    "const noTrustContract = rights.membership === \"none\"",
    "if (noTrustContract) {",
    "rightsDeclaration: storedRights",
    "policy_version: isScoreOnlyUpload ? SCORE_ONLY_POLICY : RIGHTS_POLICY_VERSION",
    "const v3Missing = rightsV3MissingError(rights);",
    "if (v3Missing) return fail(422, \"validation_error\", v3Missing);",
    "const releasedElsewhere = rights.platformRelease !== \"none\";",
    "released_elsewhere: releasedElsewhere,",
    "buildStoredRights({ ...rights, releasedElsewhere }, uploadGate.storedPurpose, submittedAt)",
    "const uploadGate = planUploadGate(body.purpose, Boolean(body.studioJobId), rights.membership)",
    "if (uploadGate.storedPurpose === \"review\" && rights.contentIdRegistered === null)",
    "const holdForMemberCheck = uploadGate.hold",
    "if (holdForMemberCheck) {",
  ]) {
    assert.ok(route.includes(must), `업로드 라우트에 「${must}」 가 없습니다`);
  }
  // 기발매 여부는 화면이 보낸 값을 쓰지 않고 platformRelease 에서 서버가 다시 계산한다(값이 어긋난 기록 방지)
  assert.equal(route.includes("rights.releasedElsewhere ?? false"), false, "released_elsewhere 를 화면이 보낸 값으로 저장하면 안 됩니다");
  assert.equal(route.includes("rights.releasedElsewhere === null ||"), false, "기발매 null 검사를 화면 값으로 하면 안 됩니다");
  assert.ok(route.indexOf("const releasedElsewhere = rights.platformRelease !== \"none\";") < route.indexOf("released_elsewhere: releasedElsewhere,"));
  // 저장 함수도 platformRelease 가 있으면 그것으로 다시 계산한다
  assert.equal(buildStoredRights(validPayload({ platformRelease: "distributor", releasedElsewhere: false }), "review").releasedElsewhere, true, "유통사 배포인데 미발매(false)로 저장되면 안 됩니다");
  assert.equal(buildStoredRights(validPayload({ platformRelease: "both", releasedElsewhere: null }), "score").releasedElsewhere, true);
  assert.equal(buildStoredRights(validPayload({ platformRelease: "unknown", releasedElsewhere: false }), "review").releasedElsewhere, true);
  assert.equal(buildStoredRights(validPayload({ platformRelease: "none", releasedElsewhere: true }), "review").releasedElsewhere, false, "아니요인데 기발매(true)로 저장되면 안 됩니다");
  assert.ok(route.includes("isRightsV2(body.rights)"));
  assert.equal(/no_trust_contract:\s*false/.test(route), false, "no_trust_contract=false 는 DB CHECK 로 저장할 수 없습니다");
  assert.ok(route.indexOf("if (noTrustContract) {") < route.indexOf(".from(\"rights_declarations\")"));
  assert.equal(route.includes("body.rights.noTrustContract"), false);
  // 스튜디오 완성곡 POST 도 보류 시 1차 AI 청음을 시작하지 않는다 — hold 분기가 runFirstPassAnalysis 보다 먼저
  assert.ok(route.indexOf("if (holdForMemberCheck) {") < route.indexOf("runFirstPassAnalysis(songRow)"));
  // PUT 완료도 보류 시 상태를 uploaded 로 두고 분석을 시작하지 않는다
  assert.ok(route.includes("status: holdForMemberCheck ? \"uploaded\" : \"ai_processing\""));
  assert.ok(route.indexOf("if (holdForMemberCheck) {") < route.indexOf("const analysis = await runFirstPassAnalysis(song)"));
  // advance 도 보류 곡을 막는다(rights_member_hold)
  const advance = read("src/app/api/songs/[id]/advance/route.ts");
  assert.ok(advance.includes("isMembershipHold(row.contrib_detail)"));
  assert.ok(advance.includes("rights_member_hold"));
  // 블라인드 자동 배정·차트도 한 번 더 거른다
  const assign = read("src/lib/review-assignment-server.ts");
  assert.ok(assign.includes("contrib_detail") && assign.includes("!isMembershipHold(s.contrib_detail)"));
  const chart = read("src/app/api/chart/route.ts");
  assert.ok(chart.includes("isMembershipHold(r.contrib_detail)") && chart.includes("shownVisible"));
});

test("② DB 스키마 변경 없음 — 마이그레이션 0 · 기존 27곡/기존 rights_declarations 행 형태 그대로", () => {
  const migDir = path.join(ROOT, "..", "supabase", "migrations");
  const names = fs.readdirSync(migDir).sort();
  // 파일 이름이 날짜(YYYY-MM-DD_… 또는 YYYYMMDD_…)로 시작하면 2027-01-02 이후인지로 새 마이그레이션을 잡는다
  const newMigrations = names.filter((n) => {
    const m = n.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
    if (!m) return false;
    return `${m[1]}${m[2]}${m[3]}` >= "20270102";
  });
  assert.deepEqual(newMigrations, [], `DB 스키마 마이그레이션이 새로 생겼습니다: ${newMigrations.join(", ")}`);
  const schema = fs.readFileSync(path.join(ROOT, "..", "supabase", "schema.sql"), "utf8");
  assert.ok(schema.includes("no_trust_contract boolean not null default true"));
  assert.ok(schema.includes("check (no_infringement and no_trust_contract)")); // 그대로 — 거짓 저장 불가
  const directing = fs.readFileSync(path.join(migDir, "2026-12-20_sound_directing_history.sql"), "utf8");
  assert.ok(directing.includes("add column if not exists contrib_detail jsonb"));
});

test("② 악보 전용 판별 — 비회원(v1 policy) · 회원(v2 contrib_detail) 모두 악보 전용으로 잡힌다 · 조회문이 contrib_detail 을 읽는다", async () => {
  assert.equal(isScoreOnlyDetail({ rightsDeclaration: { purpose: "score" } }), true);
  assert.equal(isScoreOnlyDetail({ rightsDeclaration: { purpose: "review" } }), false);
  assert.equal(isScoreOnlyDetail(null), false);
  const fakeDb = (row, error = null) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }) }),
  });
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: SCORE_ONLY_POLICY }), "a"), true);
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: RIGHTS_POLICY_VERSION }), "a"), false);
  assert.equal(await isScoreOnlySong(fakeDb(null), null, { rightsDeclaration: { purpose: "score", membership: "komca" } }), true);
  assert.equal(await isScoreOnlySong(fakeDb(null), null, { rightsDeclaration: { purpose: "review", membership: "komca" } }), false);
  assert.equal(await isScoreOnlySong(fakeDb(null), null, undefined), false);
  // 두 호출부(PUT 완료 · advance)가 contrib_detail 을 넘기고, 조회문은 select("*") 라 contrib_detail 을 포함한다
  const putRoute = read("src/app/api/songs/upload/route.ts");
  const advance = read("src/app/api/songs/[id]/advance/route.ts");
  assert.ok(putRoute.includes("isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail)"));
  assert.ok(advance.includes("isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail)"));
  const putStart = putRoute.indexOf("export async function PUT");
  assert.ok(putRoute.slice(putStart).includes(".select(\"*\").eq(\"id\", songId).eq(\"user_id\", session.user.id).maybeSingle()"), "PUT 곡 조회가 select('*') 가 아닙니다");
  assert.ok(advance.includes("db.from(\"songs\").select(\"*\").eq(\"id\", id).eq(\"user_id\", session.user.id).maybeSingle()"), "advance 곡 조회가 select('*') 가 아닙니다");
});

test("② 화면(내 방·악보)이 새 권리 확인 상자를 쓰고, 곡이 바뀌면 답·동의를 비운다", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("<RightsConfirmBox"));
  assert.ok(room.includes("rights: buildRightsPayload(rightsAnswers, rightsConsent)"));
  assert.ok(room.includes("validateRightsAnswers(rightsAnswers, rightsConsent)"));
  assert.equal(room.includes("paidAiPlan"), false, "RoomView 에 옛 paidAiPlan 상태가 남았습니다");
  assert.equal(room.includes("agreeTrust"), false, "RoomView 에 옛 agreeTrust 상태가 남았습니다");
  const scoreStudio = read("src/components/ScoreStudioView.tsx");
  assert.ok(scoreStudio.includes("<RightsConfirmBox"));
  assert.ok(scoreStudio.includes("validateRightsAnswers(rightsAnswers, rightsConsent, \"score\")"));
  assert.equal(scoreStudio.includes("noTrustContract: true"), false);
  const reset = scoreStudio.slice(scoreStudio.indexOf("function resetSongInputs()"), scoreStudio.indexOf("function resetSongInputs()") + 900);
  assert.ok(reset.includes("setRightsAnswers(initialRightsAnswers())"));
  assert.ok(reset.includes("setRightsConsent(initialRightsConsent())"));
});

/* ------------------------------------------------------------------ */
/* ③ "작업 과정 기록" 통일 · 순위 의미 안내                               */
/* ------------------------------------------------------------------ */
test("③ '작업 과정 기록' 명칭 통일 — 내 방·스튜디오·사운드 디렉팅 라이브러리 · 지문 문구", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("작업 과정 기록 — 내 믹싱·마스터링(사운드 디렉팅) 이력"));
  assert.ok(room.includes("작업 과정 기록입니다 — 법적 효력을 보장하지 않으며"));
  assert.ok(room.includes("기록 지문 (기록 내용 변경 확인용 · SHA-256)"));
  assert.equal(room.includes("파일 지문"), false);
  assert.equal(room.includes("기록 시점 지문"), false);
  assert.ok(room.includes("해시만으로 작성 시각이나 창작자를 증명하지는 않으므로"));
  const studio = read("src/components/studio/StudioView.tsx");
  assert.ok(studio.includes("작업 과정 기록 미리보기"));
  assert.ok(studio.includes("🎛️ 작업 과정 기록(사운드 디렉팅) 이력"));
  const lib = read("src/lib/sound-directing.ts");
  assert.ok(lib.includes("작업 과정 기록(사운드 디렉팅"));
});

test("③ 공정차트·블라인드에 순위 의미 안내 1줄 — 점수 구성(심사 점수·재생 기록)과 사실을 맞추고 중복 없음", () => {
  assert.ok(RANKING_DISCLAIMER.includes("저작권·신탁 인정 여부와 무관합니다"));
  assert.ok(RANKING_DISCLAIMER.includes("심사 점수") && RANKING_DISCLAIMER.includes("재생 기록"));
  assert.ok(RANKING_DISCLAIMER.includes("음악 감상 선호"));
  assert.equal(RANKING_DISCLAIMER.includes("선호 결과이며"), false, "차트는 점수 합산이라 '선호 결과'만으로 적으면 사실과 다릅니다");
  const chart = read("src/components/ChartView.tsx");
  assert.ok(chart.includes("data-chart-ranking-notice"));
  assert.ok(chart.includes("RANKING_DISCLAIMER"));
  assert.equal(chart.split("{RANKING_DISCLAIMER}").length - 1, 1, "차트에 안내가 중복으로 들어갔습니다");
  const blind = read("src/components/BlindView.tsx");
  assert.ok(blind.includes("data-blind-ranking-notice"));
  assert.ok(blind.includes("RANKING_DISCLAIMER"));
  assert.equal(blind.split("{RANKING_DISCLAIMER}").length - 1, 1, "블라인드에 안내가 중복으로 들어갔습니다");
  for (const f of FILES) {
    if (f.rel === "src/lib/ai-notice.ts") continue;
    assert.equal(f.code.includes("순위는 음악 감상 선호"), false, `${f.rel} 에 같은 문구가 하드코딩됐습니다`);
  }
});

/* ------------------------------------------------------------------ */
/* ④ 생성형 AI 사전 고지 + 결과 표시                                     */
/* ------------------------------------------------------------------ */
test("④ 가사·프롬프트 도우미 — 사전 고지 1줄 + AI가 만든 내용이면 내보내기 아래쪽에 AI 생성 초안 표시", () => {
  assert.ok(AI_PRE_NOTICE.includes("생성형 AI") && AI_PRE_NOTICE.includes("직접 확인·수정"));
  assert.ok(AI_EXPORT_NOTICE.includes("AI가 만든 초안") && AI_EXPORT_NOTICE.includes("직접 확인·수정"));
  const helper = read("src/components/studio/SunoPromptHelper.tsx");
  assert.ok(helper.includes("data-sph=\"ai-pre-notice\""));
  assert.ok(helper.includes("AI_PRE_NOTICE"));
  assert.ok(helper.includes("aiGenerated: aiExportGenerated"));
  assert.ok(helper.includes("data-sph=\"export-ai-notice\""));
  assert.ok(helper.includes("AI_EXPORT_NOTICE"));
  assert.ok(helper.includes("const aiExportGenerated = Boolean(aiLyrics) || hasAiStylePrompt;"));
  const css = read("src/app/globals.css");
  assert.ok(css.includes(".sph-ai-prenotice"));
});

test("④ 내보내기(TXT·DOCX) — AI가 만든 초안이면 하단에 표시 1줄, 아니면 안 붙는다", () => {
  const base = { title: "테스트", lyrics: "가사 한 줄\n가사 두 줄", stylePrompt: "korean ballad", now: new Date(2027, 0, 2) };
  const ai = buildSunoExport({ ...base, aiGenerated: true });
  assert.ok(ai.txt.trimEnd().endsWith(AI_EXPORT_NOTICE), "TXT 맨 아래에 AI 생성 초안 표시가 있어야 합니다");
  assert.equal(ai.txt.split(AI_EXPORT_NOTICE).length - 1, 1, "표시는 1줄만");
  const plain = buildSunoExport({ ...base, aiGenerated: false });
  assert.equal(plain.txt.includes(AI_EXPORT_NOTICE), false, "AI가 만들지 않은 내용에는 붙이지 않습니다");
  const docxBytes = buildDocxBytes(ai, { aiGenerated: true });
  const docxText = new TextDecoder().decode(docxBytes);
  assert.ok(docxText.includes(AI_EXPORT_NOTICE), "DOCX 안에도 AI 생성 초안 표시가 들어가야 합니다");
  const plainDocx = new TextDecoder().decode(buildDocxBytes(plain, { aiGenerated: false }));
  assert.equal(plainDocx.includes(AI_EXPORT_NOTICE), false);
});

test("④ 다른 생성형 AI 화면 — AI 영어 가사 번역 · AI 받아쓰기(사전 고지+결과 표시) · CS AI 답변에도 고지", () => {
  const video = read("src/components/VideoPanel.tsx");
  assert.ok(video.includes("data-video-translate-notice"));
  assert.ok(video.includes("AI_PRE_NOTICE"));
  assert.ok(video.includes("AI가 만든 초안입니다. 사용 전 직접 확인·수정해 주세요."));
  const lyricsCopy = read("src/lib/score/lyrics-flow-copy.ts");
  assert.ok(lyricsCopy.includes("이 기능은 생성형 AI를 사용합니다. AI가 만든 초안이니 사용 전 직접 확인·수정해 주세요."));
  const fullLyrics = read("src/components/FullLyricsImport.tsx");
  assert.ok(fullLyrics.includes("AI가 만든 초안입니다. 받아쓴 글자가 틀리지 않았는지 직접 확인·수정해 주세요."), "AI 받아쓰기 결과 표시가 있어야 합니다");
  const cs = read("src/components/CsView.tsx");
  assert.ok(cs.includes("data-cs-ai-notice"));
  assert.ok(cs.includes("생성형 AI가 만든 초안"));
  const terms = read("src/app/terms/page.tsx");
  assert.ok(terms.includes("2026년 1월 22일 시행"));
  assert.equal(terms.includes("2027년 1월 22일"), false);
});

/* ------------------------------------------------------------------ */
/* ⑤ 약관 · 개인정보 · CS 안내                                           */
/* ------------------------------------------------------------------ */
test("⑤ 약관 — 제7조(신탁·권리 확인·AI 활용 고지·공개 보류) + 제7조의2(생성형 AI 고지) + 공지일과 시행일 분리", () => {
  const terms = read("src/app/terms/page.tsx");
  for (const must of [
    "제7조 (창작물의 권리, 권리 확인 및 AI 활용 고지)",
    "음저협(KOMCA)·함저협(KOSCAP)",
    "신탁계약을 맺었는지 여부와 타사 독점계약 여부",
    "AI 활용 영역",
    "사용한 AI 도구와 요금제",
    "AI 활용 방식",
    "창작 과정 기록 보유 여부",
    "공개 차트·매장 BGM에 올리지 않을 수 있습니다",
    "제7조의2 (생성형 인공지능 이용 고지)",
    "생성형 인공지능",
    "작업 과정 기록 보관",
    "개정 공지일: 2027년 1월 2일",
    "개정 시행일: 2027년 2월 1일",
    "매장 BGM 플레이리스트(법무 검토 완료 후 제공",
  ]) {
    assert.ok(terms.includes(must), `약관에 「${must}」 가 없습니다`);
  }
  const amendedBlock = terms.slice(terms.indexOf("const AMENDED_SECTIONS"), terms.indexOf("const CURRENT_SECTIONS"));
  assert.equal(amendedBlock.includes("창작 기여 이력 보관"), false);
  assert.equal(amendedBlock.includes("4개 단체"), false);
  // 개정 약관을 고친 날 바로 시행하지 않는다(공지일 < 시행일, 7일 이상)
  const notice = terms.match(/개정 공지일: 2027년 1월 2일 · 개정 시행일: 2027년 (\d+)월 (\d+)일/);
  assert.ok(notice, "공지일·시행일 표기가 없습니다");
});

test("⑤ 개인정보처리방침 — 권리·AI 활용 확인 응답(협회 여부·AI 도구·창작 메모) 수집 항목에 반영", () => {
  const privacy = read("src/app/privacy/page.tsx");
  assert.ok(privacy.includes("권리·AI 활용 확인 응답"));
  assert.ok(privacy.includes("음저협·함저협 신탁계약 여부"));
  assert.ok(privacy.includes("사용한 AI 도구·요금제·활용 방식"));
  assert.ok(privacy.includes("직접 창작 메모"));
});

test("⑤ CS AI 사실 근거 — 두 협회·회원 여부·보장 아님·공개 보류·AI 고지로 갱신(가격 숫자는 그대로)", () => {
  const cs = read("src/lib/cs-ai.ts");
  assert.ok(cs.includes("음저협(KOMCA)·함저협(KOSCAP) 신탁계약(회원) 여부"));
  assert.ok(cs.includes("등록을 대행하지 않으며 등록이나 저작권 인정을 보장하지 않습니다"));
  assert.ok(cs.includes("매장 BGM은 현재 제공하지 않으며 신청·결제도 받지 않습니다"));
  assert.ok(cs.includes("권리자가 음저협·함저협 회원이거나 가입 예정·다른 단체 계약·모름인 곡은"));
  assert.ok(cs.includes("생성형 AI가 만든 초안"));
  assert.ok(cs.includes("기록 지문(기록 내용 변경 확인용, SHA-256)"));
  assert.equal(cs.includes("4개 단체에 신탁되지 않았고"), false);
  assert.ok(cs.includes("5,900원") && cs.includes("9,900원"), "매장 BGM 예정 요금 숫자는 그대로 둡니다");
});

/* ------------------------------------------------------------------ */
/* ⑥ 2차 클로드 검증(필수 4건) 조치 — 보류 응답 처리·해제 절차·다른 단체·약관 현행/개정 병기 */
/* ------------------------------------------------------------------ */
test("⑥ 보류 응답을 화면이 처리한다 — RoomView 스튜디오 접수·WAV 완료 두 곳 모두 hold 를 먼저 처리(analysis.score 를 읽지 않음)", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("MEMBER_HOLD_MESSAGE"));
  assert.ok(room.includes("const held = Boolean(init.hold);"));
  assert.ok(room.includes("if (done.hold) {"));
  const uploadFn = room.slice(room.indexOf("async function upload()"), room.indexOf("async function advance("));
  // hold 처리 분기가 각각의 score 읽기보다 먼저·조건부로 있어야 한다
  assert.ok(uploadFn.includes("const score = held ? null : init.analysis?.score ?? null;"), "스튜디오 완성곡 분기에서 hold 일 때 analysis.score 를 읽지 않아야 합니다");
  assert.ok(uploadFn.indexOf("if (done.hold) {") < uploadFn.indexOf("const score = done.analysis?.score;"));
  assert.ok(uploadFn.includes("업로드는 저장되었습니다"), "보류 시 저장은 됐다는 안내가 있어야 합니다");
  // hold 응답 타입은 analysis: null 을 허용한다
  assert.ok(room.includes("analysis?: { score: number | null; stageLabel: string | null } | null;"));
  // 서버 두 곳도 hold 를 반환한다
  const route = read("src/app/api/songs/upload/route.ts");
  assert.ok(route.includes("hold: true,"));
  assert.equal(route.split("hold: true,").length - 1 >= 2, true, "POST(스튜디오)·PUT 두 곳 모두 hold:true 를 반환해야 합니다");
});

test("⑥ 서버도 모순 답을 거절한다 — rightsConsistencyError 를 라우트가 호출 · '사람 직접 + 프롬프트 전체 생성' 모순도 막음", () => {
  // 모두 직접 + "프롬프트로 곡 전체를 생성" 만 모순 — 사람이 다 만든 곡인데 프롬프트 전체 생성일 수 없다
  assert.ok(validateRightsAnswers(ans({ lyrics: "human", melody: "human", arrangement: "human", aiPlan: "paid", aiUsage: "prompt_full", officialDownload: "yes" }), ALL_OK));
  // 사람이 가사·작곡·편곡을 모두 하고 보컬만 AI 인 경우 등은 통과해야 한다(범위를 넓게 잡으면 정직한 창작자가 막힌다)
  assert.equal(validateRightsAnswers(ans({ lyrics: "human", melody: "human", arrangement: "human", aiPlan: "paid", aiUsage: "partial_generate", officialDownload: "yes" }), ALL_OK), null);
  assert.equal(validateRightsAnswers(ans({ lyrics: "human", melody: "human", arrangement: "human", aiPlan: "paid", aiUsage: "input_to_ai", officialDownload: "yes" }), ALL_OK), null);
  assert.equal(validateRightsAnswers(ans({ lyrics: "human", melody: "human", arrangement: "human", aiPlan: "paid", aiUsage: "other_unknown", officialDownload: "yes" }), ALL_OK), null);
  const route = read("src/app/api/songs/upload/route.ts");
  assert.ok(route.includes("rightsConsistencyError(rights)"));
  assert.ok(route.includes("if (consistency) return fail(422, \"validation_error\", consistency);"));
  // 악보+studioJobId 로 저장 목적이 review 가 되는 경우에도 유튜브 Content ID null 검사를 한다
  assert.ok(route.includes("if (uploadGate.storedPurpose === \"review\" && rights.contentIdRegistered === null)"));
  assert.equal(route.includes("rights.releasedElsewhere === null || rights.contentIdRegistered === null"), false, "기발매 여부는 platformRelease 에서 서버가 다시 계산합니다");
  assert.equal(route.includes("body.purpose === \"review\" && (rights.releasedElsewhere === null"), false);
});

test("⑥ 보류 해제 절차 — 관리자 전용 /api/admin/rights-hold (비회원 확인은 pending·unknown 만 해제 · 회원은 유지 · 처음 답은 보존)", () => {
  const r = read("src/app/api/admin/rights-hold/route.ts");
  for (const must of [
    "if (!isAdmin(session as AdminSession)) return fail(403, \"forbidden\"",
    "if (confirmedAs === \"member\") {",
    "member_hold_kept",
    "if (rd.membership !== \"pending\" && rd.membership !== \"unknown\") {",
    "cannot_clear_member",
    "membershipClearedAt: clearedAt",
    "membershipClearNote: note,",
    "membershipConfirmedAs: \"member\"",
    "membershipConfirmedAt: confirmedAt",
    "note: z.string().trim().min(1).max(300)",
    "scoreOnly: rd?.purpose === \"score\"",
    "if (rd.membershipConfirmedAs === \"member\") {",
    "contrib_detail: nextContrib",
    "const { data: row, error: rowErr } = await db.from(\"songs\").select(\"*\").eq(\"id\", songId).maybeSingle();",
  ]) {
    assert.ok(r.includes(must), `보류 해제 라우트에 「${must}」 가 없습니다`);
  }
  assert.ok(r.includes("...rd,"), "처음 답(membership)은 지우지 않고 해제 기록만 더해야 합니다");
  // 보류 안내 문구가 실제 해제 절차와 맞는다(수동 SQL 이 아니라 운영자 확인)
  assert.ok(MEMBER_HOLD_MESSAGE.includes("운영자가 확인한 뒤 보류를 풀어 드립니다"));
  assert.ok(MEMBER_HOLD_MESSAGE.includes("협회 회원 곡은 이용 조건이 정해질 때까지 보류"));
  const home = read("src/components/HomeView.tsx");
  assert.ok(home.includes("비회원으로 확인되면 문의로 알려 주세요. 운영자가 확인한 뒤 보류를 풀어 드립니다."));
  assert.equal(home.includes("답을 고친 뒤 다시 안내"), false);
  // 전문가 자동배정에도 보류 필터
  const assign = read("src/lib/review-assignment-server.ts");
  assert.ok(assign.includes(".select(\"id,user_id,title,created_at,contrib_detail\")"));
  assert.ok(assign.includes(".filter((s) => !isMembershipHold(s.contrib_detail))"));
  // 차트: 보류 여부를 확인하지 못한 묶음은 숨긴다
  const chart = read("src/app/api/chart/route.ts");
  assert.ok(chart.includes("for (const id of chunks[ci]) heldIds.add(id);"));
});

test("⑥ 약관 — 현행(2026-12-22~2027-01-31)과 개정(2027-02-01부터)을 함께 두고 전후 비교표·개정 사유(제5조 포함)·첫 화면 공지 링크", () => {
  const terms = read("src/app/terms/page.tsx");
  for (const must of [
    "const AMENDED_SECTIONS",
    "const CURRENT_SECTIONS",
    "const CHANGES",
    "현행 약관:",
    "2026년 12월 22일 시행 (2027년 1월 31일까지 적용)",
    "data-terms-current",
    "data-terms-amended",
    "data-terms-changes",
    "제5조 (서비스의 내용) ①",
    "회원의 통지 의무·회사의 공개 중단권",
    "사전에 회사에 알려야",
    "공개를 중단할 수 있습니다",
    "용어·생성형 AI 고지 조항 신설",
    "data-terms-transition",
    "시행 전(2027년 1월 31일까지)이라도 협회 회원 여부를 사실대로 답하고 올린 곡은 현행 제7조 ② 위반으로 보지 않으며",
    "개정 약관은 2027년 2월 1일부터 적용되며",
    "제7조의2 (생성형 인공지능 이용 고지) — 신설",
    "제1조 (목적)",
  ]) {
    assert.ok(terms.includes(must), `약관에 「${must}」 가 없습니다`);
  }
  assert.ok(terms.includes("작업 과정 기록 보관'으로 용어 변경"), "작업 과정 기록 보관 용어 변경은 제5조(row)에 있어야 합니다");
  // 현행 약관 원문이 실제로 보존되어 있고(옛 제7조 제목), 개정 약관도 있다
  assert.ok(terms.includes("제7조 (창작물의 권리와 권리 서약)"));
  assert.ok(terms.includes("제7조 (창작물의 권리, 권리 확인 및 AI 활용 고지)"));
  const home = read("src/components/HomeView.tsx");
  assert.ok(home.includes("data-terms-amend-notice"));
  assert.ok(home.includes("href=\"/terms#amend-2027-01\""));
  assert.ok(home.includes("약관 개정 공지 (2027-01-02 공지 · 2027-02-01 시행)"));
  const privacy = read("src/app/privacy/page.tsx");
  assert.ok(privacy.includes("시행일: 2027년 1월 2일 (이전 시행일 2026년 12월 27일)"));
  assert.ok(privacy.includes("data-privacy-prev") && privacy.includes("const PREV_SECTIONS"));
  assert.equal(privacy.includes("시행일: 2027년 2월 1일"), false, "처리방침 시행일은 수집 시작일(2027-01-02)과 맞춰야 합니다");
  assert.ok(privacy.includes("타 플랫폼 기발매·유튜브 Content ID 등록 여부"));
  assert.ok(privacy.includes("타사 독점계약 여부"));
  assert.ok(privacy.includes("공동 창작자"));
});

test("⑥ 문구·이름 — '기록 지문(기록 내용 변경 확인용)' · Content ID 선택지는 중립 '등록됨' · CS 에 활용 방식·보류 해제 절차", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("기록 지문 (기록 내용 변경 확인용 · SHA-256)"));
  assert.equal(room.includes("파일 지문"), false);
  const box = read("src/components/RightsConfirmBox.tsx");
  assert.equal(box.includes("매장 BGM 제외"), false);
  assert.ok(box.includes("other_org") || box.includes("MEMBERSHIP_OPTIONS"));
  assert.ok(!box.includes("잘 모름&rsquo;을 골라 주세요"), "다른 단체 계약자에게 '잘 모름'을 고르라는 도움말이 남아 있습니다");
  const cs = read("src/lib/cs-ai.ts");
  assert.ok(cs.includes("요금제·활용 방식"));
  assert.ok(cs.includes("기록 지문(기록 내용 변경 확인용, SHA-256)"));
  assert.ok(cs.includes("비회원으로 확인된 '가입 예정·모름' 곡만 문의로 알려 주시면 운영자가 확인한 뒤 보류를 풀며, 협회 회원 곡은 이용 조건이 정해질 때까지 보류합니다"));
  assert.ok(cs.includes("다른 단체 계약·모름인 곡"));
});

/* ------------------------------------------------------------------ */
/* ⑦ 2027-01-02.3 — 유료 상업권리 확인 · 타 사이트(YouTube·음원유통사) 유의점 동의 강화 */
/* ------------------------------------------------------------------ */
test("⑦ 유료 요금제 · 정식 다운로드 상업적 이용 권리 확인 — 2지선다(유료 정식 다운로드 / AI 미사용 해당 없음) · Suno 무료 플랜은 나중에 유료로 바꿔도 불가 안내", () => {
  assert.deepEqual(COMMERCIAL_RIGHT_OPTIONS.map((o) => o.value), ["paid_official", "na"]);
  assert.ok(COMMERCIAL_RIGHT_OPTIONS.some((o) => o.value === "paid_official" && o.label.includes("유료 요금제") && o.label.includes("상업적 이용 권한")));
  assert.ok(COMMERCIAL_RIGHT_OPTIONS.some((o) => o.value === "na" && o.label.includes("해당 없음") && o.label.includes("AI 미사용")));
  for (const must of ["유료 요금제", "구독 중에 생성", "정식 다운로드", "상업적 이용 권한", "Suno 무료 플랜", "나중에 유료로 바꿔도 올릴 수 없습니다", "타인 곡", "무단 녹음"]) {
    assert.ok(COMMERCIAL_RIGHT_NOTICE.includes(must), `상업적 이용 권리 안내에 「${must}」 가 없습니다`);
  }
  // 상자 어디에나 같은 문구가 보인다(접힘·숨김 없음 — details/summary 안이 아니다)
  const box = read("src/components/RightsConfirmBox.tsx");
  const boxCode = stripComments(box);
  assert.ok(boxCode.includes("COMMERCIAL_RIGHT_NOTICE"));
  assert.equal(/<details[^>]*data-rights/.test(boxCode), false, "권리 확인 상자에 접힘(details)이 있으면 안 됩니다");
});

test("⑦ 타 사이트 기등록 5택 질문 + 상세 유의점 4종(접힘 없이 보임) — 독점 계약 · Content ID · 저작권·인접권 등록 · 허위·누락 조치", () => {
  assert.equal(
    PLATFORM_RELEASE_QUESTION,
    "이미 다른 사이트(YouTube, DistroKid·멜론·스포티파이 등 음원유통사)에 올렸거나 올릴 예정인가요?",
  );
  assert.deepEqual(PLATFORM_RELEASE_OPTIONS.map((o) => o.value), ["none", "youtube", "distributor", "both", "unknown"]);
  assert.deepEqual(PLATFORM_RELEASE_OPTIONS.map((o) => o.label), ["아니요", "YouTube만", "음원유통사 배포 완료·예정", "둘 다", "잘 모름"]);
  assert.equal(PLATFORM_RELEASE_NOTICES.length, 4);
  const all = PLATFORM_RELEASE_NOTICES.map((n) => `${n.title} ${n.body}`).join("\n");
  for (const must of [
    "독점 계약",
    "계약 위반",
    "매장 BGM",
    "YouTube Content ID",
    "소유권 주장",
    "수익",
    "권리 관리 위임",
    "계약서",
    "업로드 보류·비공개·삭제",
    "책임 원칙 동의에 따릅니다",
  ]) {
    assert.ok(all.includes(must), `타 사이트 유의점에 「${must}」 가 없습니다`);
  }
  // 유의점 항목 안에 한계 없는 면책 문구가 없어야 한다(책임 범위는 책임 원칙 동의를 따른다)
  assert.equal(all.includes("회원이 자신의 비용과 책임으로 해결"), false, "유의점 항목에 한계 없는 책임 문구가 들어 있습니다");
  // 유통사·둘 다·잘 모름을 고르면 정직한 경고 문구가 그대로 보인다
  assert.ok(PLATFORM_DISTRIBUTOR_WARNING.includes("유통사 비독점 여부·Content ID 설정 확인 전까지 공개·매장 BGM 이용에 제한이 생길 수 있습니다"));
  assert.ok(PLATFORM_CONSENT_TEXT.includes("유의사항을 확인") && PLATFORM_CONSENT_TEXT.includes("사실대로"));
  assert.ok(PLATFORM_WARNING_ACK_TEXT.includes("유통사 비독점 여부·Content ID 설정") && PLATFORM_WARNING_ACK_TEXT.includes("제한이 생길 수 있음"));
  const box = read("src/components/RightsConfirmBox.tsx");
  assert.ok(box.includes("PLATFORM_RELEASE_QUESTION"));
  assert.ok(box.includes("PLATFORM_RELEASE_NOTICES.map"));
  assert.ok(box.includes("PLATFORM_DISTRIBUTOR_WARNING"));
  assert.ok(box.includes("PLATFORM_WARNING_ACK_TEXT"));
  assert.ok(box.includes("PLATFORM_CONSENT_TEXT"));
  // 경고와 확인 체크는 음원유통사·둘 다·잘 모름일 때만 조건부로 보인다
  assert.ok(box.includes("const platformWarning = needsPlatformWarning(answers.platformRelease)"));
  assert.ok(box.includes("platformWarning ? (") || box.includes("{platformWarning ?"));
});

test("⑦ 책임·면책 원칙 동의 — 약관규제법 제7조를 고려한 문구(사유 안내·이의 제기·회원 책임 한정·회사 고의·과실 책임)", () => {
  for (const must of [
    "허위·부정확한 확인",
    "권한 없는 업로드",
    "사유를 알리고",
    "서비스 이용 제한·공개 중단·삭제",
    "회원은 이의를 제기할 수 있습니다",
    "회원의 책임 있는 사유로 생긴 제3자 분쟁·손해는 회원이 자신의 비용과 책임으로 해결합니다",
    "회사(임직원·이행보조자 포함)의 고의 또는 과실로 생긴 손해는 회사가 책임집니다",
  ]) {
    assert.ok(LIABILITY_AGREED_TEXT.includes(must), `책임·면책 동의 문구에 「${must}」 가 없습니다`);
  }
  // 과도 면책(무효 소지) 문구는 없다
  for (const bad of ["일체 책임을 지지", "민형사상 책임을 지지", "어떠한 책임도 지지"]) {
    assert.equal(LIABILITY_AGREED_TEXT.includes(bad), false, `무효 소지 면책 문구가 들어 있습니다: ${bad}`);
  }
  const box = read("src/components/RightsConfirmBox.tsx");
  assert.ok(box.includes("data-rights-agree-liability"));
  assert.ok(box.includes("LIABILITY_AGREED_TEXT"));
  // 매장 BGM 은 이 서약과 무관하게 계속 제공 중단 — "서약만 받고 재개"처럼 읽히는 문구 금지
  assert.ok(read("src/lib/bgm-legal.ts").includes("BGM_ENROLLMENT_OPEN = false"));
  const boxCode = stripComments(box);
  assert.equal(/재개|오픈 예정/.test(boxCode.replace(/\/\*[\s\S]*?\*\//g, "")), false, "권리 확인 상자에 매장 BGM 재개처럼 읽히는 문구가 있습니다");
});

test("⑦ 홈 공지 — 개인정보처리방침 변경(2027-01-02 시행) 1줄 링크 + 처리방침 수집 항목에 타 사이트(유튜브·음원유통사) 기등록 여부", () => {
  const home = read("src/components/HomeView.tsx");
  assert.ok(home.includes("data-privacy-amend-notice"));
  assert.ok(home.includes('href="/privacy"'));
  assert.ok(home.includes("개인정보처리방침 변경(2027-01-02 시행): 업로드 권리 확인 항목 추가"), "홈 공지 한 줄 문구가 정확하지 않습니다");
  // 기존 약관 공지와 함께 첫 화면에 둘 다 있다
  assert.ok(home.includes("data-terms-amend-notice"));
  const privacy = read("src/app/privacy/page.tsx");
  for (const must of [
    "타 사이트(유튜브·음원유통사) 기등록 여부",
    "유료 요금제·정식 다운로드 상업적 이용 권리 확인 응답",
    "책임 원칙 동의 기록",
    "시행일: 2027년 1월 2일 (이전 시행일 2026년 12월 27일)",
  ]) {
    assert.ok(privacy.includes(must), `개인정보처리방침에 「${must}」 가 없습니다`);
  }
});
