// 2027-01-02 법무 차단선 회귀 방지 가드 — 매장 BGM 보장성 문구 재유입 · 6스템 판매/제공 재유입 차단
//   · 2027-01-02.3 추가 — 약관규제법 제7조(면책조항의 금지) 관점에서 무효 소지가 큰 과도 면책 문구
//     ("일체 책임을 지지" · "민형사상 책임을 지지" · "어떠한 책임도 지지") 재유입 차단.
//     허용은 "회사의 고의 또는 중대한 과실이 없는 한 … 회원이 자신의 비용과 책임으로 해결합니다" 표준 문구뿐이다.
//
//  ① 매장 BGM — 2027-01-04 음저협(KOMCA) AI 활용곡 신탁 등록 시행 전 정리
//     · '공연권료 0원' · '공연권료 면제' · '공연권료가 부과되지 않습니다' · '협회 미신탁' · '미신탁 확인서' ·
//       '저작권료' · '로열티/royalty' · '걱정 없이' 같은 보장성 문구가 frontend/src 에 다시 들어오면 실패.
//     · 허용 문구는 정직한 부정형("공연권료 면제를 보장하지 않습니다")·법무 검토 안내·
//       권리 서약(미신탁 사실 확인)뿐 — 아래 허용 목록에 정확히 들어가는 줄만 통과한다.
//     · 외부 창작자 곡의 매장 BGM 공개·송출 중단(legalHold) — 운영자만 열람(isBgmOperator 동작 시험) · 신규 편입 스위치 OFF
//  ② 6스템(master_pro) — Demucs htdemucs_6s 가중치 상업 라이선스 없음 → 판매·신규 선택·요청 중단
//     · '6스템 마스터링' · '6스템 밸런서' · '6스템 풀 믹서' · '최고의 마스터링 스튜디오' · '6 스템/6-Stem/six stem' 등
//       판매·제공 문구 재유입 차단 (화면의 유일한 '6스템' 언급은 중단 안내 STEM6_DISABLED_MESSAGE 뿐)
//     · 화면(StudioView·ProPanels)에서 선택 옵션·MasterPanel 제거, API(process·upload) 400 차단,
//       요금제(plans·survey) 문구 정리 · 과거 master_pro 작업 조회(읽기 호환)는 유지
//
// 실행: node --import ./scripts/ts-register.mjs --test tests/legal-guard-20270102.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLANS, positionCards, studioEntitlement } from "../src/lib/plans.ts";
import { STUDIO_MODES, STEM6_DISABLED_MESSAGE } from "../src/lib/studio-params.ts";
import { BGM_LEGAL, BGM_ENROLLMENT_OPEN, isBgmOperator } from "../src/lib/bgm-legal.ts";
import { LIABILITY_AGREED_TEXT, PENALTY_TEXT } from "../src/lib/rights-confirm.ts";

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
    lines: stripComments(fs.readFileSync(full, "utf8")).split("\n"),
  }))
  .sort((a, b) => a.rel.localeCompare(b.rel));

/* ------------------------------------------------------------------ */
/* ① 매장 BGM — 보장성 문구 재유입 차단 (허용 목록 밖 '미신탁·공연권' 줄은 전부 위반) */
/* ------------------------------------------------------------------ */

// 금지 패턴 — 허용 문구를 줄에서 먼저 지운 '나머지 글자'에서 이 패턴이 하나라도 남으면 위반.
//  · '미신탁'·'공연권'·'로열티/royalty'·'걱정 없'·'부과되지'·'저작권료'·'0원 보장'·'음악 사용료 0원'·'copyright-free'·'면제'
//  (대표님 지정 금지어 '0원 보장' 포함 — r1 가드에서 빠졌던 규칙 복원)
const BGM_DENY =
  /미신탁|공연권|로열티|royalt|걱정\s*없|부과되지|저작권료|0\s*원[^\n.]{0,8}보장|copyright[-\s]?free|사용료[^\n.]{0,8}0\s*원|면제/i;
// 정직한 부정형·법무 검토 안내·권리 서약처럼 남겨도 되는 구절 (줄에서 이 구절만 지우고 나머지를 검사)
const BGM_ALLOWED_SEGMENTS = [
  /공연권료 면제를 보장하지 않습니다/,
  /신탁 여부 확인 후 정식 안내 예정/,
  /공연권 처리 방식은 법무 검토 완료 후 확정/,
  /공연권료를 내나요\?/,
  /공연권료: \{BGM_LEGAL\.holdDetail\}/,
  // 2027-01-02 FAQ⑤ 대체 문구 — 공연권료는 업종·면적·권리관계에 따라 달라진다는 사실 안내(보장 아님)
  /공연권료는 매장의 업종·면적과 실제로 트는 곡의 권리관계에 따라 달라집니다/,
  // CS AI 에 대한 금지 지시문(보장·단정 금지 그 자체)
  /매장 BGM 공연권료에 대해 "0원"·"면제"·"부과되지 않는다"·"걱정 없다"처럼 보장하거나 단정하지 마세요/,
];

function bgmResidual(line) {
  let rest = line;
  for (const re of BGM_ALLOWED_SEGMENTS) rest = rest.replace(new RegExp(re.source, "g"), " ");
  return rest;
}

function bgmViolations(lines) {
  const out = [];
  for (const { rel, lines: ls } of lines) {
    ls.forEach((line, idx) => {
      const rest = bgmResidual(line);
      if (BGM_DENY.test(rest)) out.push(`${rel}:${idx + 1} | ${line.trim().slice(0, 140)}`);
    });
  }
  return out;
}

test("① '공연권료 0원'·'부과되지 않습니다'·'미신탁 AI 곡만 유통'·'저작권료'·'royalty'·'걱정 없이' 보장성 문구가 src 에 다시 들어오면 실패", () => {
  const violations = bgmViolations(FILES);
  assert.deepEqual(violations, [], `매장 BGM 보장성 문구가 남아 있습니다:\n${violations.join("\n")}`);
});

test("① 가드 자체 점검 — 삭제한 원문·우회 문구를 실제로 잡아낸다(가드가 비어 통과하지 않음)", () => {
  const TRAPS = [
    "…미신탁 AI 곡만 송출하므로 공연권료가 부과되지 않습니다",
    "4개 저작권 신탁단체 미신탁 AI 곡만 유통",
    '"저작권료 0원"',
    '"공연권료 걱정 없이"',
    '"royalty-free"',
    '"공연권료 전액 면제! (단, 수익은 보장하지 않습니다)"',
    '"공연권료 0원"',
    '"협회 미신탁 확인서"',
    '"공연권료 면제 보장"',
    '"로열티 없는 음악"',
    // r2 클로드가 지적한 구멍 — 허용 구절이 같은 줄에 있어도 나머지 금지어를 잡아야 한다
    '"미신탁이면 가능합니다. 매장 공연권료는 0원입니다."',
    '"0원 보장"',
    '"음악 사용료 0원"',
    '"copyright-free"',
    // 2027-01-02 개편으로 사라진 옛 권리 확인 문구(곡 단위 4개 단체 미신탁) 재유입 차단
    '<option value="yes">이미 발매 (미신탁이면 가능)</option>',
    '<span>음저협·함저협·음실련·음산협 4개 단체 미신탁 · 타사 독점계약이 없는 곡입니다.</span>',
    '<span>내가 권리를 가진 곡이며, 4개 신탁단체 미신탁 · 타인 저작물 도용 없음에 동의합니다</span>',
  ];
  for (const trap of TRAPS) {
    const hits = bgmViolations([{ rel: "trap.ts", lines: [trap] }]);
    assert.equal(hits.length, 1, `가드가 우회 문구를 놓쳤습니다: ${trap}`);
  }
  // 정직한 부정형·권리 서약은 통과해야 한다(오탐 방지)
  for (const ok of [
    'holdDetail: "현재 제공 중단 · 신탁 여부 확인 후 정식 안내 예정 (공연권료 면제를 보장하지 않습니다)"',
    'scopeText: "매장 내 배경음악 재생 예정 — 이용 범위와 공연권 처리 방식은 법무 검토 완료 후 확정"',
    '<li>공연권료: {BGM_LEGAL.holdDetail}</li>',
    'body: `매장 BGM은 현재 제공하지 않으며 신청·결제도 받지 않습니다. ${BGM_LEGAL.holdDetail} 공연권료는 매장의 업종·면적과 실제로 트는 곡의 권리관계에 따라 달라집니다. K-AI MUSIC은 공연권료 면제를 보장하지 않습니다.`',
    '"Guest 항목: YouTube ToS — not to violate others\' copyright or privacy rights."',
  ]) {
    assert.equal(bgmViolations([{ rel: "ok.ts", lines: [ok] }]).length, 0, `허용 문구를 잘못 막았습니다: ${ok}`);
  }
});

test("① 안전 문구 단일 출처(BGM_LEGAL) — 보장하지 않음을 밝히고 화면·API·요금제·CS 가 같은 문구를 쓴다", () => {
  assert.ok(BGM_LEGAL.holdDetail.includes("현재 제공 중단"));
  assert.ok(BGM_LEGAL.holdDetail.includes("신탁 여부 확인 후 정식 안내 예정"));
  assert.ok(BGM_LEGAL.holdDetail.includes("공연권료 면제를 보장하지 않습니다"));
  assert.ok(BGM_LEGAL.holdNotice.includes("법무 검토 완료 후 오픈 예정"));
  assert.ok(BGM_LEGAL.holdNotice.includes("공연권료 면제를 보장하지 않습니다"));
  assert.ok(BGM_LEGAL.certificationNote.includes("공연권료 면제를 보장하지 않습니다"));
  // 매장 재생 자체가 저작권법상 '공연' — '공연 제외'·'방송·공연 제외' 표현 금지
  assert.equal(/공연\s*제외/.test(BGM_LEGAL.scopeText), false);
  assert.ok(BGM_LEGAL.scopeText.includes("법무 검토 완료 후 확정"));
  for (const rel of [
    "src/app/api/bgm/tracks/route.ts",
    "src/components/BgmView.tsx",
    "src/components/HomeView.tsx",
    "src/app/pricing/page.tsx",
    "src/lib/cs-ai.ts",
  ]) {
    assert.ok(read(rel).includes("BGM_LEGAL"), `${rel} 이 BGM_LEGAL 단일 출처를 쓰지 않습니다`);
  }
  // /pricing 매장 BGM 소개 — 판매 중지와 맞는 문구(신청·결제 받지 않음), '도입·결제 안내' 잔존 금지
  const pricingCode = stripComments(read("src/app/pricing/page.tsx"));
  assert.ok(pricingCode.includes("지금은 신청·결제를 받지 않습니다"));
  assert.equal(pricingCode.includes("도입·결제 방법은 문의로 안내"), false);
  // 상업용 음원·증빙 — 확인서가 법무 검토 중이라 요금제 카드·CS AI 에서 뺀다(가격 숫자는 그대로)
  assert.equal(pricingCode.includes("상업용 음원"), false);
  assert.ok(pricingCode.includes("매장 BGM 예정 요금 · 오픈 소식 문의"));
  assert.equal(read("src/lib/cs-ai.ts").includes("상업용 음원·증빙"), false);
  assert.ok(read("src/lib/cs-ai.ts").includes("고화질 다운로드·AI 작사·악보 확대"));
  // CS AI 규칙 — 공연권료 없음·면제 단정 금지 지시 포함
  assert.ok(read("src/lib/cs-ai.ts").includes("공연권료에 대해 \"0원\"·\"면제\"·\"부과되지 않는다\"·\"걱정 없다\"처럼 보장하거나 단정하지 마세요"));
});

test("① 운영자 판정(동작) — 비로그인·일반 회원은 막고 관리자만 플레이리스트를 연다", () => {
  assert.equal(isBgmOperator(null), false);
  assert.equal(isBgmOperator(undefined), false);
  assert.equal(isBgmOperator({}), false);
  assert.equal(isBgmOperator({ user: null }), false);
  assert.equal(isBgmOperator({ user: { admin: false, role: "member" } }), false);
  assert.equal(isBgmOperator({ user: { admin: false, role: "user" } }), false);
  assert.equal(isBgmOperator({ user: { admin: null, role: null } }), false);
  assert.equal(isBgmOperator({ user: { admin: true, role: "member" } }), true);
  assert.equal(isBgmOperator({ user: { admin: false, role: "admin" } }), true);
});

test("① 외부 창작자 곡 매장 BGM 공개·송출 중단 — 비운영자 legalHold(빈 목록) · 신규 편입 스위치 OFF", () => {
  assert.equal(BGM_ENROLLMENT_OPEN, false);
  const bgmRoute = read("src/app/api/bgm/tracks/route.ts");
  assert.ok(bgmRoute.includes("const operator = isBgmOperator(session)"), "운영자 판별이 있어야 관리자 재생 체험이 유지된다");
  // 비운영자 분기는 실제로 빈 목록·legalHold 를 반환해야 한다(주석 처리·삭제로 차단이 꺼지면 실패)
  assert.match(
    bgmRoute,
    /if \(!operator\) \{\s*return json\(\{\s*tracks: \[\],[\s\S]{0,160}legalHold: true,[\s\S]{0,80}legalNotice: BGM_LEGAL\.holdNotice/,
    "비운영자 차단 분기(빈 tracks·legalHold)가 그대로 있어야 합니다",
  );
  // 차단이 DB 조회(getServiceClient)보다 먼저 — 비운영자는 곡 데이터를 만지지도 않는다
  assert.ok(bgmRoute.indexOf("if (!operator)") > 0 && bgmRoute.indexOf("if (!operator)") < bgmRoute.indexOf("getServiceClient()"));
  assert.ok(bgmRoute.includes("legalHold: true"));
  assert.ok(bgmRoute.includes("legalNotice: BGM_LEGAL.holdNotice"));
  assert.ok(bgmRoute.includes("tracks: [],"));
  assert.ok(bgmRoute.includes("BGM_LEGAL.certificationTitle"));
  assert.equal(stripComments(bgmRoute).includes("공연권료 0원"), false);
  assert.equal(stripComments(bgmRoute).includes("미신탁 확인서"), false);
  // 관리자·운영자 직접 곡 재생 체험은 유지(운영자에게는 store_eligible 곡을 내려준다)
  assert.ok(bgmRoute.includes("fullAccess: true"));
  assert.ok(bgmRoute.includes(".eq(\"store_eligible\", true)"));
  // 등급 확정 시 매장 BGM 신규 편입(store_eligible)도 법무 검토까지 중단
  const advance = read("src/app/api/songs/[id]/advance/route.ts");
  assert.ok(advance.includes("BGM_ENROLLMENT_OPEN"));
  assert.match(advance, /if \(BGM_ENROLLMENT_OPEN && \(transition\.grade === "SELECTED" \|\| transition\.grade === "PREMIUM" \|\| transition\.grade === "BGM"\)\) \{\s*patch\.store_eligible = true;/);
  // /bgm 화면 — 법무 검토 안내·확인서 문구가 BGM_LEGAL 을 쓰고, 운영자 문구는 legalHold===false 일 때만 보인다
  const bgm = read("src/components/BgmView.tsx");
  assert.ok(bgm.includes("data-bgm-legal-hold"));
  assert.ok(bgm.includes("BGM_LEGAL.holdDetail"));
  assert.ok(bgm.includes("BGM_LEGAL.certificationTitle"));
  assert.ok(bgm.includes("BGM_LEGAL.holdNotice"));
  assert.ok(bgm.includes("BGM_LEGAL.scopeText"));
  assert.ok(bgm.includes("data?.legalHold === false ? (data?.demo ? \"체험 데이터\" : \"운영자 점검\") : BGM_LEGAL.badge"));
  assert.ok(bgm.includes("data?.legalHold === false ? `운영자 점검용 — 장르로 골라 틀어 보세요."));
  // 요금제 note 에도 '미신탁 확인서' 가 없다
  assert.equal(PLANS.store_basic.note.includes("미신탁"), false);
  assert.equal(PLANS.store_pro.note.includes("확인서 일괄 발급"), false);
  assert.equal(PLANS.store_basic.priceKrw, 5900);
  assert.equal(PLANS.store_pro.priceKrw, 9900);
});

/* ------------------------------------------------------------------ */
/* ② 6스템(master_pro) — 판매·선택·요청 중단                              */
/* ------------------------------------------------------------------ */

// 6스템 표기 변형 가드 — 허용은 중단 안내 문장(STEM6_DISABLED_MESSAGE)뿐
const STEM6_VARIANT = /(?<!\d)6\s*[-_]?\s*스템|(?<!\d)6\s*[-_]?\s*stems?|six[\s-]*stems?|식스\s*[-]?\s*스템/i;
const STEM6_ALLOWED = [
  /STEM6_DISABLED_MESSAGE/,
  /6스템 분리는 라이선스 검토 중이라 잠시 제공하지 않습니다\. 보컬·반주 파일이 따로 있으면 2스템 믹싱을, 한 파일이면 간편 모드를 이용해 주세요\./,
];

test("② 6스템 판매·제공 문구('6스템 마스터링'·'6스템 밸런서'·'최고의 마스터링 스튜디오'·'6 스템'·'6-Stem'·'six stem'·htdemucs) 재유입 시 실패", () => {
  const BANNED_LITERAL = [
    "6스템 마스터링",
    "6스템 밸런서",
    "6스템 풀 믹서",
    "6스템 AI 풀 믹서",
    "6스템 믹서",
    "6스템 자동 분리",
    "6스템 분리 제공",
    "6스템으로",
    "최고의 마스터링 스튜디오",
    "6-stem",
    "6stem",
    "htdemucs",
    "다중 스템",
  ];
  // 표기 변형(6 스템 · 6_스템 · 6-Stem · 6 Stems · six stem · 식스스템)은 중단 안내 문장 안에서만 허용
  //  (한글 '스템' 뒤에는 \b 단어 경계가 성립하지 않아 \b 를 쓰지 않는다. 숫자 바로 뒤 '16스템' 같은 오탐은 lookbehind 로 막는다)
  const violations = [];
  for (const file of FILES) {
    file.lines.forEach((line, idx) => {
      for (const token of BANNED_LITERAL) {
        if (line.toLowerCase().includes(token.toLowerCase())) violations.push(`${file.rel}:${idx + 1} [${token}] ${line.trim().slice(0, 120)}`);
      }
      if (STEM6_VARIANT.test(line) && !STEM6_ALLOWED.some((re) => re.test(line))) {
        violations.push(`${file.rel}:${idx + 1} [6스템 변형] ${line.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(violations, [], `6스템 판매·제공 문구가 다시 들어왔습니다:\n${violations.join("\n")}`);
});

test("② 6스템 변형 가드 자체 점검 — '6 스템'·'6_스템'·'6스템 분리'·'골드: 6스템'은 잡고, '16스템'·중단 안내는 통과", () => {
  const hit = (line) => STEM6_VARIANT.test(line) && !STEM6_ALLOWED.some((re) => re.test(line));
  for (const trap of ["6 스템 마스터링", "6_스템 믹서", "6스템 분리", "골드: 6스템", "6-Stem", "6 Stems", "six stem", "식스스템"]) {
    assert.equal(hit(trap), true, `가드가 6스템 변형을 놓쳤습니다: ${trap}`);
  }
  // 숫자 오탐 방지(16스템) · 중단 안내 문장은 통과
  assert.equal(hit("16스템"), false, "'16스템'을 6스템으로 오탐하면 안 됩니다");
  assert.equal(hit(STEM6_DISABLED_MESSAGE), false, "중단 안내 문장은 통과해야 합니다");
});

test("② 화면 — 6스템 선택 옵션·MasterPanel 제거, 중단 안내(STEM6_DISABLED_MESSAGE) 표시, 과거 작업 조회는 호환", () => {
  assert.equal(
    STEM6_DISABLED_MESSAGE,
    "6스템 분리는 라이선스 검토 중이라 잠시 제공하지 않습니다. 보컬·반주 파일이 따로 있으면 2스템 믹싱을, 한 파일이면 간편 모드를 이용해 주세요.",
  );
  // 없는 기능(자동 2스템 분리)을 권하지 않는다 — 이미 나뉜 두 파일 업로드/간편 모드로 안내
  assert.ok(STEM6_DISABLED_MESSAGE.includes("보컬·반주 파일이 따로 있으면 2스템 믹싱"));
  assert.equal(STEM6_DISABLED_MESSAGE.includes("2스템 분리로 이용"), false);
  // 모드 목록에 master_pro 없음
  assert.deepEqual(STUDIO_MODES.map((m) => m.id), ["simple", "quick_pro"]);
  const params = read("src/lib/studio-params.ts");
  // 요청 스키마에는 남긴다(과거 저장 요청·읽기 호환 + 라우트가 명확한 400 안내로 차단)
  assert.ok(params.includes('mode: z.enum(["simple", "quick_pro", "master_pro"])'));

  const studio = read("src/components/studio/StudioView.tsx");
  assert.equal(studio.includes("proTier"), false, "전문가 모드 2단 탭(6스템 선택)이 남아 있습니다");
  assert.equal(studio.includes("MasterPanel"), false, "MasterPanel(6스템) 사용이 남아 있습니다");
  assert.equal(studio.includes("setMasterFile"), false);
  assert.ok(studio.includes("data-studio-stem6-notice"));
  assert.ok(studio.includes("STEM6_DISABLED_MESSAGE"));
  assert.ok(studio.includes('const mode: StudioMode = tab === "simple" ? "simple" : "quick_pro";'));

  const proPanels = read("src/components/studio/ProPanels.tsx");
  assert.equal(proPanels.includes("export function MasterPanel"), false, "MasterPanel 컴포넌트가 남아 있습니다");
  assert.ok(proPanels.includes("data-quick-stem6-notice"));
  assert.ok(proPanels.includes("STEM6_DISABLED_MESSAGE"));

  // 과거 master_pro 작업 이름·기록 표기(읽기 호환)는 그대로
  const room = read("src/components/RoomView.tsx");
  assert.ok(room.includes('master_pro: "마스터링 스튜디오"'));
  assert.ok(params.includes('export const STEM_NAMES = ["vocals", "chorus", "drums", "bass", "guitar", "keys"] as const;'));
});

test("② API — 신규 6스템(master_pro) 요청·업로드를 한국어 400(stem6_disabled)으로 차단, 요금제와 무관", () => {
  const processRoute = read("src/app/api/studio/process/route.ts");
  assert.ok(processRoute.includes('if (request.mode === "master_pro")'));
  assert.ok(processRoute.includes('return fail(400, "stem6_disabled", STEM6_DISABLED_MESSAGE);'));
  // 차단은 설문 게이트·권한 확인보다 먼저 — 어떤 회원이든 6스템은 빠르게 명확한 안내로 거절
  assert.ok(processRoute.indexOf('request.mode === "master_pro"') < processRoute.indexOf("enforceSurveyGate(session, req)"));
  // 차단은 DB·워커 호출보다 먼저 — master_pro 요청은 어떤 작업 행도 만들지 않는다
  assert.ok(processRoute.indexOf('request.mode === "master_pro"') < processRoute.indexOf("dispatchRender("));
  const uploadRoute = read("src/app/api/studio/upload/route.ts");
  assert.ok(uploadRoute.includes('if (parsed.data.mode === "master_pro")'));
  assert.ok(uploadRoute.includes('return fail(400, "stem6_disabled", STEM6_DISABLED_MESSAGE);'));
  // 과거 저장된 master_pro 작업 조회(GET)는 그대로 — mapJobRow 가 모든 mode 를 돌려준다
  assert.ok(processRoute.includes("mode: row.mode as StudioJob[\"mode\"]"));
  // 요금제 권한에서도 이중 차단
  for (const tier of ["free", "general", "silver", "gold"]) {
    const ent = studioEntitlement(tier, "master_pro");
    assert.equal(ent.allowed, false, `${tier} 회원에게 6스템이 허용되면 안 됩니다`);
    assert.equal(ent.reason, STEM6_DISABLED_MESSAGE);
  }
});

test("② 요금제·설문 문구 — 6스템 판매·약속 문구 제거(가격·베타 기간은 그대로)", () => {
  assert.equal(PLANS.silver.note.includes("최고의 마스터링 스튜디오"), false);
  assert.equal(PLANS.gold.note.includes("6스템"), false);
  assert.ok(PLANS.gold.note.includes("월 50곡") && PLANS.gold.note.includes("재처리 3회") && PLANS.gold.note.includes("전문가 심사 우선 배정"));
  const gold = positionCards().find((c) => c.id === "gold");
  assert.ok(gold);
  assert.equal(gold.items.some((it) => it.includes("6스템")), false);
  assert.ok(gold.items.includes("전문가 심사 우선 배정"));
  const survey = read("src/lib/survey.ts");
  assert.equal(survey.includes("6스템"), false);
  assert.equal(survey.includes("세션 악기"), false);
  assert.equal(survey.includes("상업용 음원·증빙"), false);
  // 가격 숫자·베타 기간은 별도 결정 전까지 그대로
  assert.equal(PLANS.gold.priceKrw, 20000);
  assert.equal(PLANS.silver.priceKrw, 15000);
});

/* ------------------------------------------------------------------ */
/* ③ 약관규제법 제7조 — 과도 면책 문구 재유입 차단                       */
/* ------------------------------------------------------------------ */

// 무효 소지가 큰 과도 면책 표현 — "고의 또는 중대한 과실이 없는 한" 같은 법정 한계를 벗어난 단정
const OVERBROAD_IMMUNITY =
  /일체의?\s*(?:민[·.]?형사상\s*)?책임(?:을|도)?\s*(?:일체\s*)?지지|민[·.]?형사상\s*책임(?:을|도)?\s*지지|어떠한\s*책임도\s*지지|어떤\s*책임도\s*지지|책임(?:을|도)\s*일체\s*지지|일체의?\s*책임(?:을|도)?\s*부담하지|모든\s*책임(?:에서|을|도)?\s*(?:면책|지지|없)|아무런\s*책임(?:이|도)?\s*(?:없|지지)|회사는\s*책임이?\s*없/;
// 한계(고의·중대한 과실) 없이 "책임을 지지/부담하지/면책/책임 없음"을 선언하는 문장 — 문장마다 같은 문장 안에 법정 한계가 없으면 위반
const UNCAVEATED_IMMUNITY_VERB = /책임(?:을|도)?\s*(?:지지|부담하지|면제)|면책(?:됩니다|된다|받습니다)|책임이?\s*없(?:습니다|다|음)/;
const IMMUNITY_CAVEAT = /고의\s*또는\s*(?:중대한\s*)?과실이?\s*없는\s*한|고의[·\s]*중과실이?\s*없는\s*한/;
// 현행 약관(2026-12-22 시행)에 동의한 회원이 본 원문 그대로 보존하는 과거 조항 2줄만 예외 —
// 같은 줄의 문구가 정확히 이 원문과 같을 때만 통과한다(상단 data-terms-current-fix 안내와 짝).
const HISTORICAL_CURRENT_CLAUSES = [
  "① 회사는 회원이 업로드한 음원의 내용·권리 및 그로 인한 분쟁에 대하여 책임을 지지 않습니다.",
  "② 회사는 AI 분석·심사 점수 및 스튜디오 결과물이 회원의 기대에 부합하지 않더라도 이에 대한 책임을 지지 아니하며, 현행 무료 베타 기간에는 서비스 결과물에 대한 별도의 보상·환불 의무가 없습니다.",
];

function overbroadImmunityViolations(lines) {
  const out = [];
  for (const { rel, lines: ls } of lines) {
    ls.forEach((line, idx) => {
      /* 현행 약관 원문 보존 예외는 terms/page.tsx 에서만 허용한다(다른 파일에 같은 문구를 다시 넣으면 잡힌다) */
      if (rel === "src/app/terms/page.tsx" && HISTORICAL_CURRENT_CLAUSES.some((c) => line.includes(c))) return;
      // 문장 단위로 나눠 검사한다 — 한 줄에 한계 문구가 한 번 있어도 뒤의 무제한 면책 문장은 따로 잡는다
      const sentences = line.split(/(?<=\.)\s+/);
      for (const sentence of sentences) {
        if (OVERBROAD_IMMUNITY.test(sentence)) {
          out.push(`${rel}:${idx + 1} | ${line.trim().slice(0, 140)}`);
          break;
        }
        if (UNCAVEATED_IMMUNITY_VERB.test(sentence) && !IMMUNITY_CAVEAT.test(sentence)) {
          out.push(`${rel}:${idx + 1} [한계 없음] | ${line.trim().slice(0, 140)}`);
          break;
        }
      }
    });
  }
  return out;
}

test("③ 과도 면책 문구('일체 책임을 지지'·'민형사상 책임을 지지'·'어떠한 책임도 지지'·한계 없는 '책임을 지지'/'책임이 없습니다')가 src 에 다시 들어오면 실패", () => {
  const violations = overbroadImmunityViolations(FILES);
  assert.deepEqual(violations, [], `약관규제법 제7조상 무효 소지가 큰 면책 문구가 있습니다:\n${violations.join("\n")}`);
  // 현행 약관 원문 2줄은 terms/page.tsx CURRENT_SECTIONS 에 딱 한 번씩만 남아 있고, 상단에 법정 한계 안내가 붙어 있다
  const terms = read("src/app/terms/page.tsx");
  for (const clause of HISTORICAL_CURRENT_CLAUSES) {
    assert.equal(terms.split(clause).length - 1, 1, `현행 약관 원문이 한 번만 보존돼야 합니다: ${clause.slice(0, 30)}`);
  }
  assert.ok(terms.includes("data-terms-current-fix"));
  assert.ok(terms.includes("제12조 ①·②는 2027년 1월 2일부터 회사(임직원·이행보조자 포함)의 고의·중대한 과실에는 적용하지 않습니다. 업로드 권리 확인 또는 영상 만들기 동의에서 따로 정한 책임 범위가 있으면 그 내용이 제12조보다 우선합니다."));
  assert.equal(terms.includes("약관규제법 제7조상 무효 소지"), false, "공개 약관 화면에 불리한 표현이 남아 있습니다");
});

test("③ 가드 자체 점검 — 과도 면책 변형·한계 없는 면책·문장 뒤에 숨은 면책은 잡고, 법정 한계를 밝힌 문구만 통과한다", () => {
  for (const trap of [
    '"회사는 어떤 책임도 지지 않습니다."',
    '"회사는 민형사상 책임을 지지 않습니다."',
    '"회사는 민·형사상 책임을 지지 않습니다."',
    '"회사는 일체 책임을 지지 않으며, 회원이 해결합니다."',
    '"회사는 일체의 책임을 지지 합니다."',
    '"책임을 일체 지지 않습니다."',
    '"회사는 일체의 책임을 부담하지 않습니다."',
    '"회사는 모든 책임에서 면책됩니다."',
    '"회사에게는 아무런 책임이 없습니다."',
    '"회사는 책임이 없습니다."',
    // 한계(고의·중대한 과실) 없이 책임을 지우는 문구 — 약관규제법 제7조 제1호·제2호 위험
    '① 회사는 회원이 업로드한 음원의 내용·권리 및 그로 인한 분쟁에 대하여 책임을 지지 않습니다.',
    '"회사는 손해배상 책임을 지지 아니합니다."',
    // 한 줄에 한계 문구가 한 번 있어도 뒤 문장의 무제한 면책은 따로 잡는다(문장 단위 검사)
    '"회사의 고의 또는 중대한 과실이 없는 한 회사는 책임을 지지 않습니다. 회사는 책임이 없습니다."',
  ]) {
    assert.equal(overbroadImmunityViolations([{ rel: "trap.ts", lines: [trap] }]).length, 1, `가드가 과도 면책 문구를 놓쳤습니다: ${trap}`);
  }
  // 법정 한계를 밝힌 문구·회원 쪽 서약 문구·현행 약관 원문(보존 예외)은 통과해야 한다
  for (const ok of [
    `"${LIABILITY_AGREED_TEXT}"`,
    '① 회사(임직원·이행보조자 포함)의 고의 또는 중대한 과실이 없는 한, 회사는 회원이 업로드한 음원의 내용·권리 및 그로 인한 분쟁에 대하여 책임을 지지 않습니다.',
    '② 회사(임직원·이행보조자 포함)의 고의 또는 중대한 과실이 없는 한, 회사는 AI 분석·심사 점수 및 스튜디오 결과물이 회원의 기대에 부합하지 않더라도 이에 대한 책임을 지지 아니하며, 현행 무료 베타 기간에는 서비스 결과물에 대한 별도의 보상·환불 의무가 없습니다.',
    '③ 무료로 제공되는 서비스와 관련하여 회사(임직원·이행보조자 포함)의 고의 또는 중대한 과실이 없는 한 회사는 손해배상 책임을 지지 않습니다.',
    '④ 제1항부터 제3항까지의 규정에도 불구하고, 업로드 권리 확인 또는 영상 만들기 동의에서 따로 정한 책임 범위가 있으면 그 내용이 우선합니다.',
    '"' + PENALTY_TEXT + '"',
  ]) {
    assert.equal(overbroadImmunityViolations([{ rel: "ok.ts", lines: [ok] }]).length, 0, `법정 한계를 밝힌 문구를 잘못 막았습니다: ${ok}`);
  }
  // 현행 약관 원문 2줄은 terms/page.tsx 에서만 예외로 통과한다
  for (const c of HISTORICAL_CURRENT_CLAUSES) {
    assert.equal(overbroadImmunityViolations([{ rel: "src/app/terms/page.tsx", lines: [`      "${c}",`] }]).length, 0, `현행 약관 원문을 잘못 막았습니다: ${c.slice(0, 30)}`);
  }
  // 실제 동의·서약 문구 — 사유 안내·이의 제기·회원 책임 한정·회사 고의·과실 책임
  for (const must of [
    "사유를 알리고",
    "회원은 이의를 제기할 수 있습니다",
    "회원의 책임 있는 사유로 생긴 제3자 분쟁·손해는 회원이 자신의 비용과 책임으로 해결합니다",
    "회사(임직원·이행보조자 포함)의 고의 또는 과실로 생긴 손해는 회사가 책임집니다",
  ]) {
    assert.ok(LIABILITY_AGREED_TEXT.includes(must), `책임 동의 문구에 「${must}」 가 없습니다`);
  }
  assert.ok(PENALTY_TEXT.includes("고의 또는 과실로 사실과 다르게 답한 경우"));
  assert.ok(PENALTY_TEXT.includes("회원은 이의를 제기하고 관련 법령에 따른 책임을 집니다"));
  assert.equal(PENALTY_TEXT.includes("민·형사상 책임이 본인에게 있음"), false, "한계 없는 서약 문구가 남아 있습니다");
  assert.ok(read("src/components/RightsConfirmBox.tsx").includes("LIABILITY_AGREED_TEXT"));
  assert.ok(read("src/components/RightsConfirmBox.tsx").includes("PENALTY_TEXT"));
  // 영상 동의 문구 — 회원의 책임 있는 사유로 한정 + 회사 고의·과실 책임
  const video = read("src/components/VideoPanel.tsx");
  assert.ok(video.includes("회원의 책임 있는 사유로 생긴"));
  assert.ok(video.includes("회사의 고의 또는 과실로 생긴 손해는 회사가 책임집니다"));
  assert.equal(video.includes("업로드로 생기는 책임"), false, "한계 없는 영상 동의 문구가 남아 있습니다");
  // 약관 — 개정 제12조에 법정 한계·임직원 포함·권리 확인 우선 문구, 현행 원문은 원래 문구 그대로
  const terms = read("src/app/terms/page.tsx");
  const amendedIdx = terms.indexOf("const AMENDED_SECTIONS");
  const currentIdx = terms.indexOf("const CURRENT_SECTIONS");
  const amendedBlock = terms.slice(amendedIdx, currentIdx);
  const currentBlock = terms.slice(currentIdx);
  assert.ok(amendedBlock.includes("회사(임직원·이행보조자 포함)의 고의 또는 중대한 과실이 없는 한, 회사는 회원이 업로드한 음원의 내용·권리"));
  // 제12조 항 번호 순서 ①→②→③→④ (클로드 4차 '바로 고칠 것' — ④가 ① 뒤에 끼어들지 않게)
  const art12 = amendedBlock.slice(amendedBlock.indexOf("제12조 (책임의 제한)"));
  const order = ["① ", "② ", "③ ", "④ "].map((n) => art12.indexOf(`"${n}`));
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), "제12조는 ①②③④ 순서여야 합니다");

  assert.ok(amendedBlock.includes("④ 제1항부터 제3항까지의 규정에도 불구하고, 업로드 권리 확인 또는 영상 만들기 동의에서 따로 정한 책임 범위가 있으면 그 내용이 우선합니다."));
  assert.equal(amendedBlock.includes("다만 업로드 권리 확인에서 따로 정한 책임 범위는"), false, "우선 문구는 ④로 옮겨야 합니다");
  assert.equal(amendedBlock.includes("회사의 고의 또는 중대한 과실이 없는 한, 회사(임직원"), false, "임직원·이행보조자는 고의·중대한 과실(예외) 쪽에 붙어야 합니다");
  assert.equal(amendedBlock.split("회사(임직원·이행보조자 포함)의 고의 또는 중대한 과실이 없는 한").length - 1, 3, "개정 제12조 ①~③ 모두 예외 쪽에 임직원·이행보조자를 명시해야 합니다");
  assert.ok(currentBlock.includes(HISTORICAL_CURRENT_CLAUSES[0]));
  assert.ok(currentBlock.includes(HISTORICAL_CURRENT_CLAUSES[1]));
});

test("④ 영상(POST /api/video) 동의 — 서버가 동의 없으면 곡 소유 확인·한도 조회 전에 422 consent_required 로 거절한다", () => {
  const route = read("src/app/api/video/route.ts");
  const consentCheck = 'if (b.consent !== true) return NextResponse.json({ code: "consent_required", message: "권리 확인 동의란에 체크해 주세요." }, { status: 422 });';
  assert.ok(route.includes(consentCheck), "영상 라우트에 consent 검사가 없습니다");
  const iConsent = route.indexOf("if (b.consent !== true) return NextResponse.json({ code: \"consent_required\"");
  const iBadReq = route.indexOf('if (!b || typeof b.songId !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });');
  const iOwned = route.indexOf("const song = await getOwnedSong(user, b.songId);");
  const iQuota = route.indexOf('const qPre = await db().rpc("video_quota"', iConsent);
  const iReserve = route.indexOf('rpc("video_reserve"', iConsent);
  assert.ok(iBadReq >= 0 && iConsent > iBadReq && iConsent < iOwned, "consent 검사는 본문 확인 뒤·곡 소유 확인 전에 있어야 합니다");
  assert.ok(iOwned < iQuota && iQuota < iReserve, "동의 검사가 한도·예약(RPC)보다 먼저여야 합니다");
  assert.equal(route.includes("p_consent: b.consent === true"), true, "RPC 에 넘기는 consent 값은 그대로 남는다");
  // 화면에도 consent_required 안내 문구가 있어야 한다
  const panel = read("src/components/VideoPanel.tsx");
  assert.ok(panel.includes('consent_required: "권리 확인 동의란에 체크해 주세요.",'));
  // 영상 동의 문구는 회원의 책임 있는 사유로 한정 + 회사 고의·과실 책임
  assert.ok(panel.includes("회원의 책임 있는 사유로 생긴"));
  assert.ok(panel.includes("회사의 고의 또는 과실로 생긴 손해는 회사가 책임집니다"));
});
