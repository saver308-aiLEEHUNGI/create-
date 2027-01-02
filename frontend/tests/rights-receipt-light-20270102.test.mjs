// 2027-01-02 · 🚦 권리 신호등 + 🧾 동의 영수증(SHA-256) 회귀 방지 가드
//
//  🚦 computeRightsStatus(단일 출처 · 순수 함수)
//    · 초록(공개 가능) / 노랑(확인 필요 · 해야 할 일 한 줄) / 빨강(올릴 수 없음 · 막힌 이유 한 줄) 모든 분기
//    · 실제 차단 규칙(validateRightsAnswers · 서버 422 와 같은 함수)과 정합: 빨강 ⟺ validateRightsAnswers 가 안내를 돌려준다
//    · well 모름(unknown) · 유통사 · Content ID 확인 필요 · 회원·가입 예정·모름(공개 보류) · YouTube 주소↔답 모순은 노랑
//    · AI 무료 플랜 곡 · 필수 동의 미체크(타사 독점계약 포함) · 답 모순 · 미선택은 빨강
//
//  🧾 동의 영수증(SHA-256)
//    · 정규화 JSON(canonicalJson) 결정론 — 키 순서 무관
//    · receiptHash = SHA-256(파일 해시 + 정책 버전 + 문구 해시 + 동의 시각 + 사용자 ID + 핵심 응답) 결정론 · 변조 감지
//    · 문구 해시는 상수 문구(동의 문구 전문)를 그대로 해시 — 문구가 바뀌면 해시도 바뀐다
//    · 영수증이 없는 과거 곡은 만들지 않는다(null) — 화면은 "영수증 기능 도입 전 등록곡"으로 정직하게 표시
//
// 실행: node --import ./scripts/ts-register.mjs --test tests/rights-receipt-light-20270102.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LEGACY_RECEIPT_LABEL,
  MISSING_RECEIPT_LABEL,
  RIGHTS_RECEIPT_KIND,
  RIGHTS_RECEIPT_VERSION,
  buildRightsPayload,
  buildStoredRights,
  canonicalJson,
  computeRightsStatus,
  describeRightsReceiptCore,
  initialRightsAnswers,
  initialRightsConsent,
  isRightsReceipt,
  needsPlatformWarning,
  readRightsReceipt,
  rightsConsentText,
  validateRightsAnswers,
  youtubePlatformConflictError,
} from "../src/lib/rights-confirm.ts";
import { buildRightsReceipt, consentTextSha256For, sha256Hex, verifyRightsReceipt } from "../src/lib/rights-receipt.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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

/* 모순 없는 표준 답 — 가사는 사람이 쓰고, 멜로디는 AI 결과를 직접 수정, 편곡은 AI 생성 · 유료 플랜 · 정식 다운로드 */
const FULL = {
  membership: "none",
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
const light = (over = {}, consent = { ...ALL_OK }, extra = {}) =>
  computeRightsStatus({ ...ans(over), consent, ...extra });

/* ------------------------------------------------------------------ */
/* 🚦 신호등 — 초록                                                   */
/* ------------------------------------------------------------------ */

test("🚦 초록 (공개 가능) — 유료 상업권리 + 타 사이트 미등록 + Content ID 미등록 + 필수 동의 완료", () => {
  const s = light();
  assert.equal(s.level, "green");
  assert.equal(s.label, "공개 가능");
  assert.equal(s.todo, null);
  assert.equal(s.code, "ok");
  assert.equal(s.notes.length, 0);
  assert.ok(s.summary.includes("문제가 없"), s.summary);
});

test("🚦 초록 — AI 미사용 본인 창작곡(상업적 이용 권리 '해당 없음')도 공개 가능", () => {
  const s = light({
    lyrics: "human",
    melody: "human",
    arrangement: "human",
    aiTool: "",
    aiPlan: "none",
    aiUsage: "none",
    officialDownload: "na",
    commercialRight: "na",
  });
  assert.equal(s.level, "green", JSON.stringify(s));
  assert.equal(s.label, "공개 가능");
});

test("🚦 초록 — YouTube에만 올린 곡(Content ID 미등록)은 공개 가능 · Content ID 미등록 확인 안내(주의 한 줄)", () => {
  const s = light({ platformRelease: "youtube" });
  assert.equal(s.level, "green", JSON.stringify(s));
  assert.ok(s.caution && s.caution.includes("YouTube"), String(s.caution));
});

test("🚦 초록 — 악보 전용(/score, Content ID 를 묻지 않아 null)도 공개 가능 · 악보 전용 요약", () => {
  const s = light({ contentIdRegistered: null }, { ...ALL_OK }, { purpose: "score" });
  assert.equal(s.level, "green", JSON.stringify(s));
  assert.ok(s.summary.includes("악보 전용"), s.summary);
  assert.equal(light({ contentIdRegistered: null }).level, "red", "심사용(review)에서 Content ID 미선택은 빨강이어야 합니다");
});

/* ------------------------------------------------------------------ */
/* 🚦 신호등 — 노랑 (확인 필요 · 해야 할 일 한 줄 · 업로드는 막지 않음)        */
/* ------------------------------------------------------------------ */

test("🚦 노랑 — '잘 모름'(타 사이트 unknown)·유통사·둘 다는 확인 필요 + 할 일 한 줄 (업로드는 가능)", () => {
  for (const [pr, expectCode, expectWord] of [
    ["unknown", "platform_unknown", "잘 모름"],
    ["distributor", "platform_distributor", "비독점"],
    ["both", "platform_distributor", "Content ID"],
  ]) {
    const s = light({ platformRelease: pr });
    assert.equal(s.level, "yellow", `${pr}: ${JSON.stringify(s)}`);
    assert.equal(s.label, "확인 필요");
    assert.equal(s.code, expectCode, pr);
    assert.ok(s.todo && s.todo.includes(expectWord), `${pr}: ${s.todo}`);
    assert.equal(validateRightsAnswers(ans({ platformRelease: pr }), ALL_OK), null, `${pr}: 노랑은 업로드를 막지 않아야 합니다`);
  }
});

test("🚦 노랑 — 회원·가입 예정·다른 단체·잘 모름(공개 보류)은 확인 필요 + 할 일 한 줄 (업로드는 가능)", () => {
  for (const m of ["komca", "koscap", "pending", "other_org"]) {
    const s = light({ membership: m });
    assert.equal(s.level, "yellow", `${m}: ${JSON.stringify(s)}`);
    assert.equal(s.code, "membership_member", m);
    assert.ok(s.todo && s.todo.includes("보류"), `${m}: ${s.todo}`);
    assert.equal(validateRightsAnswers(ans({ membership: m }), ALL_OK), null, `${m}: 노랑은 업로드를 막지 않아야 합니다`);
  }
  const u = light({ membership: "unknown" });
  assert.equal(u.level, "yellow");
  assert.equal(u.code, "membership_unknown");
  assert.ok(u.todo && u.todo.includes("비회원인지 확인"), u.todo);
  assert.equal(validateRightsAnswers(ans({ membership: "unknown" }), ALL_OK), null);
});

test("🚦 노랑 — YouTube Content ID 등록 곡 · AI 활용 방식 '기타·잘 모름'", () => {
  const c = light({ platformRelease: "youtube", contentIdRegistered: true });
  assert.equal(c.level, "yellow", JSON.stringify(c));
  assert.equal(c.code, "content_id_registered");
  assert.ok(c.todo && c.todo.includes("Content ID"), c.todo);

  const a = light({ aiUsage: "other_unknown" });
  assert.equal(a.level, "yellow", JSON.stringify(a));
  assert.equal(a.code, "ai_usage_unknown");
  assert.ok(a.todo && a.todo.includes("AI 활용 방식"), a.todo);
});

test("🚦 빨강 — YouTube 주소↔타 사이트 답 모순은 실제로 제출을 막으므로 빨강 + 고치는 방법 한 줄", () => {
  const YT = "https://www.youtube.com/watch?v=abc123";
  for (const pr of ["none", "distributor", "unknown"]) {
    const s = light({ platformRelease: pr }, { ...ALL_OK }, { youtubeUrl: YT });
    assert.equal(s.level, "red", `${pr}: ${JSON.stringify(s)}`);
    assert.equal(s.label, "올릴 수 없음");
    assert.equal(s.code, "youtube_conflict", pr);
    assert.ok(s.summary.includes("고쳐야 업로드됩니다"), s.summary);
    assert.equal(s.todo, youtubePlatformConflictError(YT, pr), "업로드 버튼이 보여 줄 안내와 같은 문장이어야 합니다");
    assert.ok(youtubePlatformConflictError(YT, pr), "서버·화면 차단 함수와 같은 규칙이어야 합니다");
  }
  for (const pr of ["youtube", "both"]) {
    assert.notEqual(light({ platformRelease: pr }, { ...ALL_OK }, { youtubeUrl: YT }).code, "youtube_conflict", pr);
  }
});

test("🚦 노랑 사유가 여러 개면 첫 사유를 todo 로, 나머지는 notes 로 함께 보여 준다", () => {
  const s = light({ membership: "komca", platformRelease: "unknown" });
  assert.equal(s.level, "yellow");
  assert.equal(s.code, "membership_member");
  assert.equal(s.notes.length, 1);
  assert.ok(s.notes[0].includes("잘 모름"), s.notes[0]);
});

/* ------------------------------------------------------------------ */
/* 🚦 신호등 — 빨강 (올릴 수 없음 · 막힌 이유 한 줄)                       */
/* ------------------------------------------------------------------ */

test("🚦 빨강 — 아직 고르지 않은 항목(빈 폼)은 업로드 버튼이 보여 줄 첫 안내와 같은 문장", () => {
  const s = computeRightsStatus({ ...initialRightsAnswers(), consent: initialRightsConsent() });
  assert.equal(s.level, "red");
  assert.equal(s.label, "올릴 수 없음");
  assert.equal(s.code, "answer_missing");
  assert.equal(s.todo, "음저협·함저협 신탁계약(회원) 여부를 선택해 주세요.");
  assert.equal(s.todo, validateRightsAnswers(initialRightsAnswers(), initialRightsConsent()));
});

test("🚦 빨강 — AI 무료 플랜으로 만든 곡은 올릴 수 없음 + 이유 한 줄", () => {
  for (const cr of ["paid_official", "na"]) {
    const s = light({ aiPlan: "free", commercialRight: cr });
    assert.equal(s.level, "red", `${cr}: ${JSON.stringify(s)}`);
    assert.equal(s.code, "ai_free_plan", cr);
    assert.ok(s.summary.includes("무료 플랜"), s.summary);
    assert.ok(s.todo && s.todo.includes("유료 구독 중에 새로 생성"), s.todo);
  }
});

test("🚦 빨강 — 필수 동의 미체크(타사 독점계약 포함)는 체크할 항목을 한 줄로 안내", () => {
  const s = light({}, { ...ALL_OK, exclusiveContractFree: false, liabilityAgreed: false });
  assert.equal(s.level, "red");
  assert.equal(s.code, "consent_missing");
  assert.ok(s.todo && s.todo.includes("체크 필요:") && s.todo.includes("타사 독점계약 없음") && s.todo.includes("책임 원칙 동의"), s.todo);
  assert.ok(s.notes.some((n) => n.includes("타사 독점계약 대상 곡은 올릴 수 없습니다")), JSON.stringify(s.notes));
  /* 하나라도 빠지면 빨강 · 모두 체크하면 빨강이 아니다 */
  for (const key of ["noInfringement", "trustDeclared", "exclusiveContractFree", "notGuaranteed", "penaltyAgreed", "platformConsent", "liabilityAgreed"]) {
    assert.equal(light({}, { ...ALL_OK, [key]: false }).level, "red", key);
  }
  assert.equal(light({}, { ...ALL_OK, platformWarningAck: false }).level, "green", "아니요(none)에는 제한 가능성 확인 체크가 필요 없습니다");
});

test("🚦 빨강 — 유통사·둘 다·잘 모름인데 제한 가능성 확인 체크가 없으면 올릴 수 없음", () => {
  for (const pr of ["distributor", "both", "unknown"]) {
    assert.equal(needsPlatformWarning(pr), true);
    const s = light({ platformRelease: pr }, { ...ALL_OK, platformWarningAck: false });
    assert.equal(s.level, "red", `${pr}: ${JSON.stringify(s)}`);
    assert.equal(s.code, "warning_ack_missing", pr);
    assert.ok(s.todo && s.todo.includes("확인 체크"), s.todo);
  }
});

test("🚦 빨강 — 답 모순(AI 미사용인데 AI 파트 · 유료인데 공식 다운로드 아님 · AI 사용인데 상업권리 '해당 없음')", () => {
  const c1 = light({ lyrics: "ai", melody: "ai", arrangement: "ai", aiPlan: "none", aiUsage: "none", officialDownload: "na", commercialRight: "na" });
  assert.equal(c1.level, "red");
  assert.equal(c1.code, "answer_conflict");
  const c2 = light({ officialDownload: "no" });
  assert.equal(c2.level, "red");
  assert.equal(c2.code, "answer_conflict");
  assert.ok(c2.todo && c2.todo.includes("정식 다운로드"), c2.todo);
  const c3 = light({ commercialRight: "na" });
  assert.equal(c3.level, "red");
  assert.equal(c3.code, "answer_conflict");
});

test("🚦 정합 — 빨강 ⟺ validateRightsAnswers 가 안내를 돌려준다 (모든 조합 표본)", () => {
  const memberships = ["none", "komca", "koscap", "pending", "other_org", "unknown"];
  const platforms = ["none", "youtube", "distributor", "both", "unknown"];
  const plans = [
    { aiPlan: "paid", aiUsage: "input_to_ai", officialDownload: "yes", commercialRight: "paid_official" },
    { aiPlan: "paid", aiUsage: "partial_generate", officialDownload: "yes", commercialRight: "paid_official" },
    { aiPlan: "paid", aiUsage: "other_unknown", officialDownload: "yes", commercialRight: "paid_official" },
    { aiPlan: "paid", aiUsage: "input_to_ai", officialDownload: "no", commercialRight: "paid_official" },
    { aiPlan: "paid", aiUsage: "input_to_ai", officialDownload: "yes", commercialRight: "na" },
    { aiPlan: "free", aiUsage: "input_to_ai", officialDownload: "yes", commercialRight: "paid_official" },
    { aiPlan: "none", aiUsage: "none", officialDownload: "na", commercialRight: "na" },
    { aiPlan: "none", aiUsage: "none", officialDownload: "na", commercialRight: "paid_official" },
  ];
  const consents = [
    ALL_OK,
    { ...ALL_OK, platformWarningAck: false },
    { ...ALL_OK, liabilityAgreed: false },
    { ...ALL_OK, exclusiveContractFree: false },
  ];
  const YT = "https://www.youtube.com/watch?v=abc123";
  let checked = 0;
  for (const membership of memberships) {
    for (const platformRelease of platforms) {
      for (const plan of plans) {
        for (const consent of consents) {
          for (const youtubeUrl of ["", YT]) {
            const a = ans({ membership, platformRelease, ...plan });
            const v = validateRightsAnswers(a, consent);
            const ytErr = youtubePlatformConflictError(youtubeUrl, platformRelease);
            const s = computeRightsStatus({ ...a, consent, youtubeUrl });
            assert.equal(s.level === "red", Boolean(v || ytErr), `${membership}/${platformRelease}/${JSON.stringify(plan)}/yt=${Boolean(youtubeUrl)}: ${JSON.stringify(s)} vs ${v}`);
            if (!v && ytErr) assert.equal(s.code, "youtube_conflict");
            if (s.level != "red") {
              assert.ok(s.todo === null || s.level === "yellow");
              assert.ok(consent === ALL_OK || !needsPlatformWarning(platformRelease), "확인 체크가 빠졌는데 노랑·초록이면 안 됩니다");
              assert.equal(Boolean(ytErr), false);
            }
            checked += 1;
          }
        }
      }
    }
  }
  assert.ok(checked >= 1900, `조합 수가 너무 적습니다: ${checked}`);
});

test("🚦 정합 — 초록은 언제나 업로드를 통과한다 · 노랑은 업로드를 막지 않는다 (표본)", () => {
  assert.equal(validateRightsAnswers(ans(), ALL_OK), null);
  assert.equal(light().level, "green");
  const yellows = [
    ans({ platformRelease: "unknown" }),
    ans({ platformRelease: "distributor" }),
    ans({ membership: "komca" }),
    ans({ membership: "unknown" }),
    ans({ platformRelease: "youtube", contentIdRegistered: true }),
    ans({ aiUsage: "other_unknown" }),
  ];
  for (const a of yellows) {
    assert.equal(validateRightsAnswers(a, ALL_OK), null, JSON.stringify(a));
    assert.equal(computeRightsStatus({ ...a, consent: ALL_OK }).level, "yellow", JSON.stringify(a));
  }
});

/* ------------------------------------------------------------------ */
/* 🧾 동의 영수증 — 해시 결정론 · 변조 감지                                  */
/* ------------------------------------------------------------------ */

const USER_ID = "92abd770-cc18-4e46-ab9d-61047261fa66";
const CONSENTED_AT = "2027-01-02T12:34:56.789Z";
/** 21초 16-bit 44.1kHz 모노 무음에 가까운 시험 WAV (실제 업로드가 아니라 해시 시험용) */
function makeTestWavBytes(seconds = 21, sr = 44100) {
  const dataBytes = sr * seconds * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < seconds * sr; i += 1) {
    buf.writeInt16LE(Math.round(1200 * Math.sin((2 * Math.PI * 440 * i) / sr)), 44 + i * 2);
  }
  return buf;
}

function makeReceipt(over = {}) {
  const wav = makeTestWavBytes();
  const audioSha256 = sha256Hex(new Uint8Array(wav));
  const payload = buildRightsPayload(ans(), ALL_OK);
  const stored = buildStoredRights(payload, "review", CONSENTED_AT);
  const consentTextSha256 = consentTextSha256For(stored);
  const receipt = buildRightsReceipt({
    stored: { ...stored, consentTextSha256 },
    userId: USER_ID,
    audioSha256,
    audioBytes: wav.length,
    ...over,
  });
  return { wav, audioSha256, stored, consentTextSha256, receipt };
}

test("🧾 SHA-256 기준값 — 'abc' 해시가 표준 시험값과 같다 (node:crypto createHash('sha256'))", () => {
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sha256Hex(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.match(sha256Hex(makeTestWavBytes()), /^[0-9a-f]{64}$/);
});

test("🧾 canonicalJson — 키 순서·공백과 무관하게 같은 문자열(정규화 JSON)", () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalJson({ x: { d: [1, { z: 1, a: 2 }], c: "가" } }), '{"x":{"c":"가","d":[1,{"a":2,"z":1}]}}');
  assert.equal(canonicalJson({ a: undefined, b: null }), '{"b":null}');
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: "1" }));
  assert.notEqual(canonicalJson({ a: 1 }), canonicalJson({ a: 2 }));
});

test("🧾 동의 문구 해시 — 문구 전문을 그대로 해시 · 결정론 · 회원 여부/유통사 경고에 따라 달라진다", () => {
  const base = ans();
  const h1 = consentTextSha256For(base);
  const h2 = consentTextSha256For(base);
  assert.equal(h1, h2);
  assert.equal(h1, sha256Hex(rightsConsentText(base)));
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.ok(rightsConsentText(base).includes("2027-01-02.5"));
  assert.ok(rightsConsentText(base).includes("Suno 무료 플랜으로 만든 곡은 나중에 유료로 바꿔도 올릴 수 없습니다"));
  assert.ok(rightsConsentText(base).includes("고의 또는 과실로 생긴 손해는 회사가 책임집니다"));
  /* '잘 모름'·회원은 같은 분기(회원 안내·확인 문구)가 달라 해시도 다르다 */
  assert.notEqual(consentTextSha256For(ans({ membership: "unknown" })), h1);
  assert.notEqual(consentTextSha256For(ans({ membership: "komca" })), h1);
  assert.notEqual(consentTextSha256For(ans({ platformRelease: "distributor" })), h1);
  /* 'YouTube만'과 '아니요'는 보여 준 문구가 같으므로 해시도 같다 — 답 자체는 영수증 core 에 남는다 */
  assert.equal(consentTextSha256For(ans({ platformRelease: "youtube" })), h1);
});

test("🧾 영수증 — 파일 해시·정책 버전·문구 해시·동의 시각·사용자 ID·핵심 응답을 하나로 묶은 결정론적 SHA-256", () => {
  const { receipt, audioSha256, consentTextSha256, stored } = makeReceipt();
  assert.ok(receipt, "영수증이 만들어지지 않았습니다");
  assert.equal(receipt.kind, RIGHTS_RECEIPT_KIND);
  assert.equal(receipt.v, RIGHTS_RECEIPT_VERSION);
  assert.equal(receipt.algorithm, "SHA-256");
  assert.equal(receipt.policyVersion, "2027-01-02.5");
  assert.equal(receipt.policyVersion, stored.policyVersion);
  assert.equal(receipt.audioSha256, audioSha256);
  assert.equal(receipt.consentTextSha256, consentTextSha256);
  assert.equal(receipt.consentedAt, CONSENTED_AT);
  assert.equal(receipt.userId, USER_ID);
  assert.equal(receipt.core.membership, "none");
  assert.equal(receipt.core.commercialRight, "paid_official");
  assert.equal(receipt.core.contentIdRegistered, false);
  assert.equal(receipt.receiptHash, sha256Hex(receipt.canonical));
  assert.equal(receipt.receiptHash, sha256Hex(canonicalJson(JSON.parse(JSON.stringify((({ receiptHash, canonical, ...rest }) => rest)(receipt))))));
  /* 같은 입력 → 언제나 같은 해시 */
  const again = makeReceipt().receipt;
  assert.equal(again.receiptHash, receipt.receiptHash);
  assert.equal(again.canonical, receipt.canonical);
  assert.equal(verifyRightsReceipt(receipt), true);
  /* 핵심 요소가 하나라도 달라지면 해시가 달라진다 */
  const audio2 = sha256Hex("다른 파일");
  const variants = {
    audio: buildRightsReceipt({ stored: { ...stored, consentTextSha256 }, userId: USER_ID, audioSha256: audio2, audioBytes: 1 }),
    policy: buildRightsReceipt({ stored: { ...stored, policyVersion: "2027-01-02.9", consentTextSha256 }, userId: USER_ID, audioSha256, audioBytes: 1 }),
    consentText: buildRightsReceipt({ stored: { ...stored, consentTextSha256: sha256Hex("다른 문구") }, userId: USER_ID, audioSha256, audioBytes: 1 }),
    time: buildRightsReceipt({ stored: { ...stored, submittedAt: "2027-01-02T12:34:56.790Z", consentTextSha256 }, userId: USER_ID, audioSha256, audioBytes: 1 }),
    user: buildRightsReceipt({ stored: { ...stored, consentTextSha256 }, userId: "다른-사용자", audioSha256, audioBytes: 1 }),
    core: buildRightsReceipt({ stored: { ...stored, membership: "komca", consentTextSha256 }, userId: USER_ID, audioSha256, audioBytes: 1 }),
  };
  for (const [name, r] of Object.entries(variants)) {
    assert.ok(r, `${name}: 영수증이 만들어지지 않았습니다`);
    assert.notEqual(r.receiptHash, receipt.receiptHash, `${name}: 바뀐 요소가 해시에 반영되지 않았습니다`);
  }
});

test("🧾 변조 감지 — 저장된 영수증의 어느 한 글자라도 바꾸면 verifyRightsReceipt 가 false", () => {
  const { receipt } = makeReceipt();
  assert.equal(verifyRightsReceipt(receipt), true);
  /* 필드를 바꾸고 해시·canonical 을 그대로 두면 잡힌다 */
  const tampered = [
    { ...receipt, audioSha256: sha256Hex("다른 파일") },
    { ...receipt, core: { ...receipt.core, commercialRight: "na" } },
    { ...receipt, core: { ...receipt.core, consents: { ...receipt.core.consents, liabilityAgreed: false } } },
    { ...receipt, consentedAt: "2027-01-02T00:00:00.000Z" },
    { ...receipt, userId: "다른-사용자" },
    { ...receipt, policyVersion: "2026-12-14" },
    { ...receipt, consentTextSha256: sha256Hex("다른 문구") },
    { ...receipt, receiptHash: sha256Hex("가짜 해시") },
    { ...receipt, canonical: receipt.canonical.replace('"commercialRight":"paid_official"', '"commercialRight":"na"') },
  ];
  for (const t of tampered) assert.equal(verifyRightsReceipt(t), false, JSON.stringify(t).slice(0, 120));
  assert.equal(verifyRightsReceipt(null), false);
  assert.equal(verifyRightsReceipt({}), false);
  /* 진짜로 다시 계산해 해시를 바꿔 끼우면 canonical 불일치로 잡힌다(필드 변조) */
  const forged = { ...receipt, audioSha256: sha256Hex("다른 파일") };
  forged.receiptHash = sha256Hex(forged.canonical);
  assert.equal(verifyRightsReceipt(forged), false);
});

test("🧾 과거 곡 — 권리 기록·문구 해시가 없으면 영수증을 지어내지 않는다(null) · '영수증 기능 도입 전 등록곡'", () => {
  const { stored, consentTextSha256, audioSha256 } = makeReceipt();
  assert.equal(buildRightsReceipt({ stored: { ...stored }, userId: USER_ID, audioSha256, audioBytes: 1 }), null, "문구 해시가 없으면 영수증을 만들면 안 됩니다");
  assert.equal(buildRightsReceipt({ stored: null, userId: USER_ID, audioSha256 }), null);
  assert.equal(buildRightsReceipt({ stored: { ...stored, consentTextSha256 }, userId: USER_ID, audioSha256: "not-a-hash" }), null);
  assert.equal(buildRightsReceipt({ stored: { ...stored, consentTextSha256, submittedAt: "" }, userId: USER_ID, audioSha256 }), null);
  assert.equal(buildRightsReceipt({ stored: { ...stored, consentTextSha256 }, userId: "", audioSha256 }), null);
  assert.equal(readRightsReceipt(undefined), null);
  assert.equal(readRightsReceipt({}), null);
  assert.equal(readRightsReceipt({ rightsDeclaration: { policyVersion: "2027-01-02.5" } }), null);
  assert.equal(isRightsReceipt({ kind: "kaim-rights-receipt", v: 1 }), false);
  assert.ok(LEGACY_RECEIPT_LABEL.includes("영수증 기능 도입 전 등록곡"));
  assert.ok(MISSING_RECEIPT_LABEL.includes("권리 확인 기록만 있고"));
});

test("🧾 contrib_detail 저장·읽기 — receipt 가 있으면 모양 검사 후 그대로 돌려준다 · 핵심 응답 요약", () => {
  const { receipt } = makeReceipt();
  const contrib = { mode: "simple", items: [], rightsDeclaration: { policyVersion: "2027-01-02.5" }, receipt };
  const got = readRightsReceipt(contrib);
  assert.ok(got);
  assert.equal(got.receiptHash, receipt.receiptHash);
  assert.equal(readRightsReceipt({ ...contrib, receipt: { ...receipt, receiptHash: "x" } }), null, "해시 형식이 틀리면 영수증으로 읽지 않습니다");
  const core = describeRightsReceiptCore(receipt.core);
  assert.equal(core.length, 7);
  const joined = core.join(" | ");
  for (const word of ["신탁계약 없음(비회원)", "Suno", "유료 플랜", "공식 다운로드", "상업적 이용 권한 확인", "타 사이트 미등록", "등록 안 됨"]) {
    assert.ok(joined.includes(word), `${word}: ${joined}`);
  }
});

/* ------------------------------------------------------------------ */
/* 소스 가드 — 서버가 실제 업로드 때 해시·영수증을 만들고 화면이 그대로 보여 준다 */
/* ------------------------------------------------------------------ */

test("🧾 서버 가드 — 업로드 라우트가 실제 음원 바이트 SHA-256 · 문구 해시 · 영수증을 만든다 (마이그레이션 0)", () => {
  const route = read("src/app/api/songs/upload/route.ts");
  for (const must of [
    "hashObjectSha256",
    "consentTextSha256For(storedRightsBase)",
    "buildRightsReceipt({ stored: storedRights, userId: session.user.id, audioSha256: hashed.sha256, audioBytes: actualSize })",
    "buildRightsReceipt({ stored: storedDeclaration, userId: session.user.id, audioSha256: hashed.sha256, audioBytes: actualSize })",
    'db.from("songs").update({ contrib_detail: nextContrib }).eq("id", songId)',
    "const nextContrib = { ...contrib, receipt };",
    "...(studioReceipt ? { receipt: studioReceipt } : {})",
    "rightsDeclaration: storedRights",
    "const storedRights = { ...storedRightsBase, consentTextSha256: consentTextSha256For(storedRightsBase) };",
    "await db.from(\"songs\").select(\"contrib_detail\").eq(\"id\", songId).maybeSingle()",
  ]) {
    assert.ok(route.includes(must), `업로드 라우트에 「${must}」 가 없습니다`);
  }
  /* ★ 순서: 복사 → 곡 저장 → 1차 AI 청음 → 해시 → 영수증 저장 (분석이 해시에 밀리지 않게 + 해시 실패·시간 초과에도 업로드·분석은 이미 완료) */
  const putStart = route.indexOf("export async function PUT");
  const put = route.slice(putStart);
  assert.ok(put.indexOf("validateWavAgainstPolicy(header") < put.indexOf("await copyObject(uploadKey, finalKey);"));
  assert.ok(put.indexOf("await copyObject(uploadKey, finalKey);") < put.indexOf('if (updateError) return serverFail("song_update_failed", updateError);'));
  const attachDef = put.indexOf("const attachReceipt = async (): Promise<void> => {");
  assert.ok(put.indexOf('if (updateError) return serverFail("song_update_failed", updateError);') < attachDef, "영수증 helper 는 곡 저장 뒤에 정의");
  /* helper 안: contrib_detail 재조회 → 해시 → receipt 만 더한 update */
  const attachBody = put.slice(attachDef, put.indexOf("    };", attachDef));
  assert.ok(attachBody.indexOf('select("contrib_detail")') < attachBody.indexOf("await hashObjectSha256(finalKey, { timeoutMs: 20000 })"));
  assert.ok(attachBody.indexOf("await hashObjectSha256(finalKey, { timeoutMs: 20000 })") < attachBody.indexOf('db.from("songs").update({ contrib_detail: nextContrib })'));
  assert.ok(attachBody.includes("if (hashed.bytes !== actualSize) {"));
  /* 본 흐름: 1차 AI 청음 → (실패 시에도) 영수증 → 최종 조회 */
  const afterAnalysis = put.slice(put.indexOf("const analysis = await runFirstPassAnalysis(song);"));
  const idxAttach = afterAnalysis.indexOf("await attachReceipt();");
  assert.ok(idxAttach > 0 && idxAttach < afterAnalysis.indexOf("const { data: finalRow }"), "영수증은 1차 AI 청음 뒤·응답 전에 붙여야 합니다");
  const afterFailUpdate = afterAnalysis.slice(afterAnalysis.indexOf('if (!analysis.ok) {'));
  assert.ok(afterFailUpdate.indexOf("await attachReceipt();") > 0 && afterFailUpdate.indexOf("await attachReceipt();") < afterFailUpdate.indexOf("return fail(502"), "분석 실패로 돌아가기 전에도 영수증을 시도");
  /* 악보 전용·공개 보류(분석 없이 끝나는 갈래)도 응답 전에 영수증 */
  const scoreBranch = put.slice(put.indexOf("if (scoreOnly) {"), put.indexOf("// 회원·가입 예정·모름으로 답한 곡은 공개 보류"));
  assert.ok(scoreBranch.indexOf("await attachReceipt();") > 0 && scoreBranch.indexOf("await attachReceipt();") < scoreBranch.indexOf("return json("));
  const holdBranch = put.slice(put.indexOf("if (holdForMemberCheck) {\n      await attachReceipt();"), put.indexOf("const analysis = await runFirstPassAnalysis(song);"));
  assert.ok(holdBranch.length > 0 && holdBranch.indexOf("await attachReceipt();") < holdBranch.indexOf("return json("));
  assert.equal(put.includes("hashObjectSha256(uploadKey"), false, "업로드 임시 키를 해시하면 복사 전 바꾸기치에 영수증이 속는다 — 최종 파일을 해시해야 합니다");
  /* 해시는 20초 제한 + 읽은 바이트 수 확인 — 다르면 영수증을 만들지 않는다 */
  assert.equal(route.split("hashObjectSha256(finalKey, { timeoutMs: 20000 })").length - 1, 2, "스튜디오·PUT 두 경로 모두 시간 제한을 둬야 합니다");
  assert.equal(put.split("hashObjectSha256(finalKey, { timeoutMs: 20000 })").length - 1, 1, "PUT 해시는 attachReceipt 한 곳에서만");
  assert.ok(route.includes("if (hashed.bytes === actualSize) {"));
  /* R2 해시 함수는 스트림으로 전체 바이트를 읽어 createHash('sha256') · AbortController 시간 제한 · 바이트 수 반환 */
  const r2 = read("src/lib/r2.ts");
  assert.ok(r2.includes('createHash("sha256")') && r2.includes("export async function hashObjectSha256(key: string, opts: { timeoutMs?: number } = {}): Promise<{ sha256: string; bytes: number }>"));
  assert.ok(r2.includes("transformToWebStream") && r2.includes("reader.read()"));
  assert.ok(r2.includes("new AbortController()") && r2.includes("setTimeout(() => ac.abort(), timeoutMs)"));
  /* 영수증 모듈은 node:crypto createHash('sha256') — 다른 해시·가짜 값이 아니다 */
  const receiptLib = read("src/lib/rights-receipt.ts");
  assert.ok(receiptLib.includes('crypto.createHash("sha256")'));
  assert.equal(/Math\.random|randomUUID|Date\.now/.test(receiptLib), false, "영수증 해시 입력에 무작위·현재 시각이 끼면 결정론이 깨집니다");
  /* DB 스키마 변경 0 — 새 마이그레이션 없음(저장은 기존 songs.contrib_detail JSONB) */
  const migDir = path.join(ROOT, "..", "supabase", "migrations");
  const newMigrations = fs.readdirSync(migDir).filter((n) => {
    const m = n.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
    return m ? `${m[1]}${m[2]}${m[3]}` >= "20270102" : false;
  });
  assert.deepEqual(newMigrations, [], `새 마이그레이션이 생겼습니다: ${newMigrations.join(", ")}`);
});

test("🧾 화면 가드 — 내 방에서 영수증을 보여 주고 · 과거 곡은 정직하게 표시 · 신호등은 버튼 바로 위", () => {
  const room = read("src/components/RoomView.tsx");
  const score = read("src/components/ScoreStudioView.tsx");
  const box = read("src/components/RightsReceiptBox.tsx");
  const lamp = read("src/components/RightsTrafficLight.tsx");
  assert.ok(room.includes("<RightsTrafficLight") && room.includes("youtubeUrl={youtube}"));
  assert.ok(score.includes("<RightsTrafficLight") && score.includes('purpose="score"'));
  assert.ok(room.indexOf("<RightsTrafficLight") < room.indexOf("📤 심사 업로드 시작"), "내 방: 신호등이 업로드 버튼보다 앞(위)에 있어야 합니다");
  assert.ok(score.indexOf("<RightsTrafficLight") < score.indexOf("data-score-make"), "악보: 신호등이 만들기 버튼보다 앞(위)에 있어야 합니다");
  assert.ok(room.includes("<RightsReceiptBox") && room.includes("receipt={song.rightsReceipt ?? null}"));
  assert.ok(room.includes("!data.demo ? (") );
  /* 신호등은 단일 출처 함수를 쓴다 — 화면에서 따로 판정하지 않는다 */
  assert.ok(lamp.includes("computeRightsStatus({ ...answers, consent, purpose, youtubeUrl })"));
  for (const attr of ["data-rights-light", "data-rights-light-badge", "data-rights-light-summary", "data-rights-light-todo", "data-rights-light-notes"]) {
    assert.ok(lamp.includes(attr), `신호등에 ${attr} 가 없습니다`);
  }
  /* 영수증 상자 — 정책 버전 · 시각 · 음원 SHA-256(앞 12자) · 문구 해시 · 영수증 해시 · 핵심 응답 · 복사/저장 */
  for (const must of [
    "정책 버전",
    "동의 시각",
    "음원 SHA-256 (앞 12자)",
    "receipt.audioSha256.slice(0, 12)",
    "동의 문구 SHA-256 (앞 12자)",
    "영수증 SHA-256 (receipt_hash)",
    "핵심 응답 요약",
    "describeRightsReceiptCore",
    'data-receipt-copy="audio"',
    'data-receipt-copy="receipt"',
    'data-receipt-copy="json"',
    'data-receipt-save="json"',
    'data-receipt-save="txt"',
    "LEGACY_RECEIPT_LABEL",
    "MISSING_RECEIPT_LABEL",
  ]) {
    assert.ok(box.includes(must), `영수증 상자에 「${must}」 가 없습니다`);
  }
  /* 배지 문구는 낮춰서 — '기록 해시 일치' (음원·권리까지 확인했다는 뜻으로 읽히는 '검증됨' 금지) + 한계 문장 */
  assert.ok(box.includes("✅ 기록 해시 일치"));
  assert.equal(box.includes("✅ 검증됨"), false, "'검증됨' 배지는 과장입니다 — '기록 해시 일치'로");
  assert.ok(box.includes("음원 파일을 다시 대조하거나 권리를 확인한 것은 아닙니다"));
  assert.ok(box.includes("운영자가 기록 전체를 다시 쓰면 이 검사로는 알 수 없습니다"));
  /* 영수증이 없으면 해시를 지어내지 않는다 — 그리기 전에 return(없음 표시) */
  const noneBranch = box.slice(box.indexOf("if (!receipt || !isRightsReceipt(receipt))"), box.indexOf("const flash"));
  assert.ok(noneBranch.indexOf("if (damaged || receipt)") > 0, "형식이 깨진 영수증(truthy 지만 모양이 틀림)도 '손상'으로 표시해야 합니다");
  assert.ok(noneBranch.includes("data-rights-receipt=\"none\"") && noneBranch.includes("LEGACY_RECEIPT_LABEL"));
  assert.equal(noneBranch.includes("receiptHash"), false);
  /* /api/songs 는 본인 곡 목록에만 receipt 를 붙인다 */
  const songsRoute = read("src/app/api/songs/route.ts");
  assert.ok(songsRoute.includes("readRightsReceipt(contrib)") && songsRoute.includes("rightsReceipt: receipt,") && songsRoute.includes("rightsReceiptVerified: receiptVerified,") && songsRoute.includes("rightsDeclared: declared,"));
  /* 저장된 영수증을 서버가 다시 계산해 확인(변조 감지)하고 그 결과를 화면에 내려 준다 */
  assert.ok(songsRoute.includes("verifyRightsReceipt(receipt)"));
  assert.ok(room.includes("verified={song.rightsReceiptVerified ?? null}"));
  for (const must of ["data-receipt-verified", "기록 해시 일치", "해시 불일치", "data-receipt-verified-badge"]) {
    assert.ok(box.includes(must), `영수증 상자에 「${must}」 가 없습니다`);
  }
  /* receipt 값은 있는데 형식이 깨진 경우 — '없음'이 아니라 '손상'으로 표시한다(서버가 damaged 를 내려 준다) */
  assert.ok(songsRoute.includes("const receiptDamaged = rawReceipt !== undefined && rawReceipt !== null && receipt === null;"));
  assert.ok(songsRoute.includes("rightsReceiptDamaged: receiptDamaged"));
  assert.ok(room.includes("damaged={Boolean(song.rightsReceiptDamaged)}"));
  assert.ok(box.includes('data-rights-receipt="damaged"') && box.includes("영수증 손상"));
  const damagedBranch = box.slice(box.indexOf("if (damaged || receipt) {"), box.indexOf('data-rights-receipt="none"'));
  assert.ok(damagedBranch.length > 0 && damagedBranch.indexOf("LEGACY_RECEIPT_LABEL") < 0, "손상 영수증이 '도입 전 등록곡'으로 보이면 안 됩니다");
});

test("🧾 공개 경로 가드 — 영수증·권리 기록은 본인 경로(/api/songs · /api/mix-history) 밖으로 나가지 않는다", () => {
  const apiRoot = path.join(ROOT, "src", "app", "api");
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".ts")) files.push({ rel: path.relative(ROOT, full).split(path.sep).join("/"), text: fs.readFileSync(full, "utf8") });
    }
  })(apiRoot);
  /* rightsReceipt 필드를 응답에 넣는 곳은 내 방 목록(/api/songs — 본인 곡만 select) 하나뿐이다 */
  const withReceiptField = files.filter((f) => f.text.includes("rightsReceipt")).map((f) => f.rel);
  assert.deepEqual(withReceiptField, ["src/app/api/songs/route.ts"], `rightsReceipt 가 다른 라우트로도 나갑니다: ${withReceiptField.join(", ")}`);
  /* mapSongRow(모든 곡 응답 매퍼)는 contrib_detail·receipt 를 옮기지 않는다 */
  const mappers = read("src/lib/mappers.ts");
  assert.equal(mappers.includes("contrib_detail"), false);
  assert.equal(mappers.includes("receipt"), false);
  assert.equal(mappers.includes("rightsDeclaration"), false);
  /* 공개 차트 라우트 — contrib_detail 은 보류 필터에만 쓰고 응답·매퍼에 싣지 않는다 */
  const chart = read("src/app/api/chart/route.ts");
  assert.ok(chart.includes("isMembershipHold(r.contrib_detail)"));
  assert.equal(chart.includes("rightsReceipt"), false);
  assert.equal(chart.includes("rightsDeclaration"), false);
  assert.equal(chart.includes("mapSongRow"), false, "차트는 mapChartRow 만 쓴다");
  /* 매장 BGM 트랙은 contrib_detail 을 읽지도 않는다 */
  const bgm = read("src/app/api/bgm/tracks/route.ts");
  assert.equal(bgm.includes("contrib_detail"), false);
  assert.equal(bgm.includes("receipt"), false);
  /* /api/mix-history 는 contrib_detail 을 내려주지만 반드시 본인(user_id = session.user.id) 것만 읽는다 */
  const mix = read("src/app/api/mix-history/route.ts");
  assert.ok(mix.includes('.eq("user_id", userId)'));
  /* 앞선 업로드 완료·심사 진행 응답도 mapSongRow(Song)만 — receipt 없음 */
  const advance = read("src/app/api/songs/[id]/advance/route.ts");
  assert.ok(advance.includes("mapSongRow("));
  assert.equal(advance.includes("rightsReceipt"), false);
  const upload = read("src/app/api/songs/upload/route.ts");
  assert.equal(upload.includes("rightsReceipt"), false, "업로드 응답에 receipt 객체를 직접 싣지 않는다(내 방 목록에서만)");
});
