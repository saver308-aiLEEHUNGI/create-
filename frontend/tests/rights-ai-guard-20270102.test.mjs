// 2027-01-02 · 2027-01-04 음저협(KOMCA)·함저협(KOSCAP) AI 활용곡 신탁(인별신탁) 등록 시행 대응 — 회귀 방지 가드
//
//  ① 홈 FAQ④⑤ — 두 협회·인별신탁(회원 여부)·등록 대행 아님/보장 아님 · 매장 BGM 판매 예고 문구 제거("월 5,900원~"·"정식 오픈 전")
//  ② 업로드·권리 확인 개편 — 곡 단위 "4개 단체 미신탁" → 회원 여부(비회원/음저협/함저협/가입 예정/모름) + 가사·작곡·편곡별 기여 +
//     AI 도구·요금제·공식 다운로드 + 직접 창작 내용 + 창작 과정 기록 보유. 회원·가입 예정·모름은 업로드를 막지 않고 정직한 안내를 보여 준다.
//     DB 스키마 변경 없이(마이그레이션 0) 기존 컬럼 + songs.contrib_detail.rightsDeclaration(JSONB)로 저장한다.
//  ③ "인간 기여 기록" 등 오해 소지 명칭 → "작업 과정 기록" 통일 · 공정차트/블라인드 순위 의미 안내 1줄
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
  buildRightsPayload,
  buildStoredRights,
  deriveContributionScope,
  initialRightsAnswers,
  initialRightsConsent,
  needsMemberCheck,
  validateRightsAnswers,
  MEMBER_CHECK_NOTICE,
  NOT_GUARANTEED_TEXT,
  TRUST_DECLARED_NONE_TEXT,
  TRUST_DECLARED_MEMBER_TEXT,
} from "../src/lib/rights-confirm.ts";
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

const codeOf = (rel) => stripComments(read(rel));

/* ------------------------------------------------------------------ */
/* ① 홈 FAQ ④⑤                                                          */
/* ------------------------------------------------------------------ */
test("① 홈 FAQ④ — 음저협·함저협 두 협회 + 사람 단위 인별신탁(회원 여부) + 등록 대행·권리 인정 보장 아님", () => {
  const home = read("src/components/HomeView.tsx");
  const start = home.indexOf('title: "④');
  const end = home.indexOf('title: "⑤');
  assert.ok(start > 0 && end > start, "FAQ④⑤ 항목을 찾지 못했습니다");
  const faq4 = home.slice(start, end);
  for (const must of ["음저협(KOMCA)", "함저협(KOSCAP)", "인별신탁", "회원", "등록을 대행", "보장하지 않습니다", "2027년 1월 4일"]) {
    assert.ok(faq4.includes(must), `FAQ④ 에 「${must}」 가 없습니다`);
  }
  assert.equal(faq4.includes("4개 단체"), false, "FAQ④ 에 옛 '4개 단체' 문구가 남아 있습니다");
  assert.equal(faq4.includes("미신탁"), false, "FAQ④ 에 옛 '미신탁' 문구가 남아 있습니다");
  // 회원도 올릴 수 있다 — 실제 업로드 흐름(막지 않고 안내)과 같은 말이어야 한다
  assert.ok(faq4.includes("올릴 수 있습니다"), "FAQ④ 가 회원 업로드 가능 여부를 사실대로 적어야 합니다");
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
  // 가격 숫자는 /pricing·plans·CS 에만 남는다(단일 출처)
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

test("② 권리 확인 문항 — 회원 여부 5택(비회원·음저협·함저협·가입 예정·모름) · 가사/작곡/편곡 분리 · AI 도구·요금제·기록 보유", () => {
  assert.deepEqual(MEMBERSHIP_OPTIONS.map((o) => o.value), ["none", "komca", "koscap", "pending", "unknown"]);
  const box = read("src/components/RightsConfirmBox.tsx");
  for (const attr of [
    "data-rights-membership",
    "data-rights-lyrics",
    "data-rights-melody",
    "data-rights-arrangement",
    "data-rights-ai-tool",
    "data-rights-ai-plan",
    "data-rights-download",
    "data-rights-original",
    "data-rights-record",
    "data-rights-agree-rights",
    "data-rights-agree-trust",
    "data-rights-agree-notice",
    "data-rights-agree-penalty",
    "data-rights-member-notice",
  ]) {
    assert.ok(box.includes(attr), `권리 확인 상자에 ${attr} 가 없습니다`);
  }
  // 회원 여부는 기본값 없이 사용자가 직접 고른다(비회원을 미리 골라 두지 않는다)
  const init = initialRightsAnswers();
  assert.equal(init.membership, "", "회원 여부 기본값이 비어 있어야 합니다");
  assert.equal(validateRightsAnswers(init, initialRightsConsent()), "음저협·함저협 신탁계약(회원) 여부를 선택해 주세요.");
});

test("② 회원·가입 예정·모름은 업로드를 막지 않고 정직한 안내를 보여 준다", () => {
  const none = { ...initialRightsAnswers(), membership: "none" };
  const allOk = { noInfringement: true, trustDeclared: true, notGuaranteed: true, penaltyAgreed: true };
  for (const m of ["none", "komca", "koscap", "pending", "unknown"]) {
    assert.equal(validateRightsAnswers({ ...initialRightsAnswers(), membership: m }, allOk), null, `${m} 선택이 업로드를 막았습니다`);
  }
  assert.equal(needsMemberCheck("none"), false);
  for (const m of ["komca", "koscap", "pending", "unknown"]) assert.equal(needsMemberCheck(m), true, `${m} 안내 필요`);
  assert.ok(MEMBER_CHECK_NOTICE.includes("공개") && MEMBER_CHECK_NOTICE.includes("매장 BGM"));
  assert.ok(MEMBER_CHECK_NOTICE.includes("확인해 주세요"));
  assert.ok(MEMBER_CHECK_NOTICE.includes("보장하지 않습니다"));
  assert.ok(NOT_GUARANTEED_TEXT.includes("보장하지 않습니다"));
  assert.ok(TRUST_DECLARED_NONE_TEXT.includes("신탁계약"));
  assert.ok(TRUST_DECLARED_MEMBER_TEXT.includes("공개를 중단"));
  // 체크가 하나라도 빠지면 막는다 — 보내는 본문도 체크하지 않은 동의를 true 로 바꾸지 않는다
  assert.ok(validateRightsAnswers(none, { ...allOk, trustDeclared: false }));
  assert.ok(validateRightsAnswers(none, { ...allOk, notGuaranteed: false }));
  const unchecked = buildRightsPayload(none, { ...allOk, trustDeclared: false, notGuaranteed: false });
  assert.equal(unchecked.trustDeclared, false);
  assert.equal(unchecked.notGuaranteed, false);
});

test("② 파생값 — contribution_scope(기존 CHECK 3값) 와 noTrustContract 를 서버가 답에서 다시 계산한다", () => {
  assert.equal(deriveContributionScope({ lyrics: "human", melody: "human", arrangement: "human" }), "full_lyrics_melody");
  assert.equal(deriveContributionScope({ lyrics: "none", melody: "human", arrangement: "ai" }), "full_lyrics_melody");
  assert.equal(deriveContributionScope({ lyrics: "ai", melody: "ai", arrangement: "ai" }), "prompt_only");
  assert.equal(deriveContributionScope({ lyrics: "ai_edited", melody: "ai", arrangement: "ai" }), "partial_edit");
  assert.equal(deriveContributionScope({ lyrics: "human", melody: "ai", arrangement: "ai" }), "partial_edit");
  for (const m of ["none", "komca", "koscap", "pending", "unknown"]) {
    const ans = { ...initialRightsAnswers(), membership: m };
    const payload = buildRightsPayload(ans, { noInfringement: true, trustDeclared: true, notGuaranteed: true, penaltyAgreed: true });
    assert.equal(payload.membership, m);
    assert.equal(payload.policyVersion, RIGHTS_POLICY_VERSION);
    const stored = buildStoredRights(payload, "review", "2027-01-02T00:00:00.000Z");
    assert.equal(stored.noTrustContractDeclared, m === "none", `${m}: 비회원일 때만 noTrustContractDeclared=true`);
  }
});

test("② API(업로드) — v2 문항만 받고, 예전 문항은 rights_update_required 로 거절 · 비회원일 때만 rights_declarations 기록", () => {
  const route = read("src/app/api/songs/upload/route.ts");
  for (const must of [
    "membership: z.enum([\"none\", \"komca\", \"koscap\", \"pending\", \"unknown\"])",
    "lyrics: z.enum([\"human\", \"ai_edited\", \"ai\", \"none\"])",
    "melody: z.enum([\"human\", \"ai_edited\", \"ai\"])",
    "arrangement: z.enum([\"human\", \"ai_edited\", \"ai\"])",
    "trustDeclared: z.literal(true)",
    "notGuaranteed: z.literal(true)",
    "rights_update_required",
    "const noTrustContract = rights.membership === \"none\"",
    "if (noTrustContract) {",
    "rightsDeclaration: storedRights",
    "policy_version: isScoreOnlyUpload ? SCORE_ONLY_POLICY : RIGHTS_POLICY_VERSION",
  ]) {
    assert.ok(route.includes(must), `업로드 라우트에 「${must}」 가 없습니다`);
  }
  // 회원·가입 예정·모름은 no_trust_contract 를 거짓으로 저장할 수 없으므로(DB CHECK) rights_declarations 행을 만들지 않는다
  assert.equal(/no_trust_contract:\s*false/.test(route), false, "no_trust_contract=false 는 DB CHECK 로 저장할 수 없습니다");
  assert.ok(route.indexOf("if (noTrustContract) {") < route.indexOf(".from(\"rights_declarations\")"));
  // 서버가 파생값을 다시 계산한다 — 클라이언트가 보낸 contributionScope/noTrustContract 를 쓰지 않는다
  assert.equal(route.includes("body.rights.noTrustContract"), false);
});

test("② DB 스키마 변경 없음 — 마이그레이션 0 · 기존 27곡/기존 rights_declarations 행 형태 그대로", () => {
  // 2027-01-02 이후 새 SQL 마이그레이션이 없어야 한다(이 작업은 스키마를 바꾸지 않는다)
  const migDir = path.join(ROOT, "..", "supabase", "migrations");
  const names = fs.readdirSync(migDir).sort();
  const newMigrations = names.filter((n) => /^2027010[2-9]|^202701[1-9]|^2027[1-9]/.test(n));
  assert.deepEqual(newMigrations, [], `DB 스키마 마이그레이션이 새로 생겼습니다: ${newMigrations.join(", ")}`);
  const schema = fs.readFileSync(path.join(ROOT, "..", "supabase", "schema.sql"), "utf8");
  assert.ok(schema.includes("no_trust_contract boolean not null default true"));
  assert.ok(schema.includes("check (no_infringement and no_trust_contract)")); // 그대로 — 거짓 저장 불가
  // v2 답 저장소는 이미 있는 songs.contrib_detail(JSONB) — 2026-12-20 마이그레이션에서 추가된 기존 컬럼
  const directing = fs.readFileSync(path.join(migDir, "2026-12-20_sound_directing_history.sql"), "utf8");
  assert.ok(directing.includes("add column if not exists contrib_detail jsonb"));
});

test("② 악보 전용 판별 — 비회원(v1 policy) · 회원(v2 contrib_detail) 모두 악보 전용으로 잡힌다", async () => {
  assert.equal(isScoreOnlyDetail({ rightsDeclaration: { purpose: "score" } }), true);
  assert.equal(isScoreOnlyDetail({ rightsDeclaration: { purpose: "review" } }), false);
  assert.equal(isScoreOnlyDetail(null), false);
  const fakeDb = (row, error = null) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }) }),
  });
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: SCORE_ONLY_POLICY }), "a"), true);
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: RIGHTS_POLICY_VERSION }), "a"), false);
  // 회원·가입 예정·모름(v2)은 rights_declaration_id 가 null 이다 — contrib_detail 로 판별
  assert.equal(await isScoreOnlySong(fakeDb(null), null, { rightsDeclaration: { purpose: "score", membership: "komca" } }), true);
  assert.equal(await isScoreOnlySong(fakeDb(null), null, { rightsDeclaration: { purpose: "review", membership: "komca" } }), false);
  assert.equal(await isScoreOnlySong(fakeDb(null), null, undefined), false);
  // 두 호출부(PUT 완료 · advance)가 contrib_detail 을 넘긴다
  assert.ok(read("src/app/api/songs/upload/route.ts").includes("isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail)"));
  assert.ok(read("src/app/api/songs/[id]/advance/route.ts").includes("isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail)"));
});

test("② 화면(내 방·악보)이 새 권리 확인 상자를 쓰고, 옛 체크박스·옛 값 전송이 사라졌다", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("<RightsConfirmBox"));
  assert.ok(room.includes("rights: buildRightsPayload(rightsAnswers, rightsConsent)"));
  assert.ok(room.includes("validateRightsAnswers(rightsAnswers, rightsConsent)"));
  assert.equal(room.includes("paidAiPlan"), false, "RoomView 에 옛 paidAiPlan 상태가 남았습니다");
  assert.equal(room.includes("agreeTrust"), false, "RoomView 에 옛 agreeTrust 상태가 남았습니다");
  const scoreStudio = read("src/components/ScoreStudioView.tsx");
  assert.ok(scoreStudio.includes("<RightsConfirmBox"));
  assert.equal(scoreStudio.includes("noTrustContract: true"), false);
});

/* ------------------------------------------------------------------ */
/* ③ "작업 과정 기록" 통일 · 순위 의미 안내                               */
/* ------------------------------------------------------------------ */
test("③ '작업 과정 기록' 명칭 통일 — 내 방·스튜디오·사운드 디렉팅 라이브러리", () => {
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes("작업 과정 기록 — 내 믹싱·마스터링(사운드 디렉팅) 이력"));
  assert.ok(room.includes("작업 과정 기록입니다 — 법적 효력을 보장하지 않으며"));
  const studio = read("src/components/studio/StudioView.tsx");
  assert.ok(studio.includes("작업 과정 기록 미리보기"));
  assert.ok(studio.includes("🎛️ 작업 과정 기록(사운드 디렉팅) 이력"));
  const lib = read("src/lib/sound-directing.ts");
  assert.ok(lib.includes("작업 과정 기록(사운드 디렉팅"));
});

test("③ 공정차트·블라인드에 순위 의미 안내 1줄 — 중복 없이 정확한 문구", () => {
  assert.equal(RANKING_DISCLAIMER, "순위는 음악 감상 선호 결과이며 저작권·신탁 인정 여부와 무관합니다.");
  const chart = read("src/components/ChartView.tsx");
  assert.ok(chart.includes("data-chart-ranking-notice"));
  assert.ok(chart.includes("RANKING_DISCLAIMER"));
  assert.equal(chart.split("{RANKING_DISCLAIMER}").length - 1, 1, "차트에 안내가 중복으로 들어갔습니다");
  const blind = read("src/components/BlindView.tsx");
  assert.ok(blind.includes("data-blind-ranking-notice"));
  assert.ok(blind.includes("RANKING_DISCLAIMER"));
  assert.equal(blind.split("{RANKING_DISCLAIMER}").length - 1, 1, "블라인드에 안내가 중복으로 들어갔습니다");
  // 예전 안내 문구가 이미 같은 뜻으로 있지 않다(중복 정리 불필요 확인)
  for (const f of FILES) {
    if (f.rel === "src/lib/ai-notice.ts") continue; // 단일 출처 본체
    assert.equal(f.code.includes("순위는 음악 감상 선호 결과"), false, `${f.rel} 에 같은 문구가 하드코딩됐습니다`);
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

test("④ 다른 생성형 AI 화면 — AI 영어 가사 번역 · AI 받아쓰기 · CS AI 답변에도 고지", () => {
  const video = read("src/components/VideoPanel.tsx");
  assert.ok(video.includes("data-video-translate-notice"));
  assert.ok(video.includes("AI_PRE_NOTICE"));
  assert.ok(video.includes("AI가 만든 초안입니다. 사용 전 직접 확인·수정해 주세요."));
  const lyricsCopy = read("src/lib/score/lyrics-flow-copy.ts");
  assert.ok(lyricsCopy.includes("이 기능은 생성형 AI를 사용합니다. AI가 만든 초안이니 사용 전 직접 확인·수정해 주세요."));
  const cs = read("src/components/CsView.tsx");
  assert.ok(cs.includes("data-cs-ai-notice"));
  assert.ok(cs.includes("생성형 AI가 만든 초안"));
  // AI 기본법 시행일은 2026-01-22 — 2027-01-22 로 잘못 쓰지 않는다
  const terms = read("src/app/terms/page.tsx");
  assert.ok(terms.includes("2026년 1월 22일 시행"));
  assert.equal(terms.includes("2027년 1월 22일"), false);
});

/* ------------------------------------------------------------------ */
/* ⑤ 약관 · CS 안내                                                      */
/* ------------------------------------------------------------------ */
test("⑤ 약관 — 제7조(신탁·권리 확인·AI 활용 고지) + 제7조의2(생성형 AI 고지) + '작업 과정 기록' 명칭", () => {
  const terms = read("src/app/terms/page.tsx");
  for (const must of [
    "제7조 (창작물의 권리, 권리 확인 및 AI 활용 고지)",
    "음저협(KOMCA)·함저협(KOSCAP)",
    "신탁계약을 맺었는지 여부",
    "AI 활용 영역",
    "사용한 AI 도구와 요금제",
    "창작 과정 기록 보유 여부",
    "제7조의2 (생성형 인공지능 이용 고지)",
    "생성형 인공지능",
    "작업 과정 기록 보관",
  ]) {
    assert.ok(terms.includes(must), `약관에 「${must}」 가 없습니다`);
  }
  assert.equal(terms.includes("창작 기여 이력 보관"), false);
  assert.equal(terms.includes("4개 단체"), false);
});

test("⑤ CS AI 사실 근거 — 두 협회·회원 여부·보장 아님·AI 고지로 갱신(가격 숫자는 그대로)", () => {
  const cs = read("src/lib/cs-ai.ts");
  assert.ok(cs.includes("음저협(KOMCA)·함저협(KOSCAP) 신탁계약(회원) 여부"));
  assert.ok(cs.includes("등록을 대행하지 않으며 등록이나 저작권 인정을 보장하지 않습니다"));
  assert.ok(cs.includes("매장 BGM은 현재 제공하지 않으며 신청·결제도 받지 않습니다"));
  assert.ok(cs.includes("생성형 AI가 만든 초안"));
  assert.equal(cs.includes("4개 단체에 신탁되지 않았고"), false);
  assert.ok(cs.includes("5,900원") && cs.includes("9,900원"), "매장 BGM 예정 요금 숫자는 그대로 둡니다");
});
