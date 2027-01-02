// 2027-01-02 법무 차단선 회귀 방지 가드 — 매장 BGM '공연권료 0원' 보장 문구 재유입 · 6스템 판매 재유입 차단
//
//  ① 매장 BGM — 2027-01-04 음저협(KOMCA) AI 활용곡 신탁 등록 시행 전 정리
//     · '공연권료 0원' · '공연권료 면제/무료' · '협회 미신탁' · '미신탁 확인서' 같은 보장성 문구가
//       frontend/src 에 다시 들어오면 실패 (단, "공연권료 면제를 보장하지 않습니다" 부정 문구는 허용)
//     · 외부 창작자 곡의 매장 BGM 공개·송출 중단(legalHold) — 운영자 외 빈 목록 · 신규 편입 스위치 OFF
//  ② 6스템(master_pro) — Demucs htdemucs_6s 가중치 상업 라이선스 없음 → 판매·신규 선택·요청 중단
//     · '6스템 마스터링' · '6스템 밸런서' · '6스템 풀 믹서' · '최고의 마스터링 스튜디오' 등 판매 문구 재유입 차단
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
import { BGM_LEGAL, BGM_ENROLLMENT_OPEN } from "../src/lib/bgm-legal.ts";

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
/* ① 매장 BGM — 보장성 문구 재유입 차단                                  */
/* ------------------------------------------------------------------ */

test("① '공연권료 0원'·'공연권료 면제/무료'·'협회 미신탁'·'미신탁 확인서' 보장성 문구가 src 에 다시 들어오면 실패", () => {
  const RULES = [
    { name: "공연권료 0원", re: /공연권료[^\n.]{0,20}0\s*원/ },
    { name: "공연권료 면제/무료", re: /공연권료[^\n.]{0,20}(면제|무료)/, allowNegation: true },
    { name: "협회 미신탁", re: /협회\s*미신탁/ },
    { name: "미신탁 확인서", re: /미신탁[^\n.]{0,12}확인서/ },
    { name: "0원 보장", re: /0\s*원[^\n.]{0,8}보장/ },
  ];
  const violations = [];
  for (const file of FILES) {
    file.lines.forEach((line, idx) => {
      for (const rule of RULES) {
        if (!rule.re.test(line)) continue;
        // "공연권료 면제를 보장하지 않습니다" 같은 정직한 부정 문구는 허용
        if (rule.allowNegation && line.includes("보장하지 않")) continue;
        violations.push(`${file.rel}:${idx + 1} [${rule.name}] ${line.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(violations, [], `매장 BGM 보장성 문구가 남아 있습니다:\n${violations.join("\n")}`);
});

test("① 안전 문구 단일 출처(BGM_LEGAL) — 보장하지 않음을 밝히고 화면·API·요금제·CS 가 같은 문구를 쓴다", () => {
  assert.ok(BGM_LEGAL.holdDetail.includes("신탁 여부 확인 후 정식 안내 예정"));
  assert.ok(BGM_LEGAL.holdDetail.includes("공연권료 면제를 보장하지 않습니다"));
  assert.ok(BGM_LEGAL.holdNotice.includes("법무 검토 완료 후 오픈 예정"));
  assert.ok(BGM_LEGAL.holdNotice.includes("공연권료 면제를 보장하지 않습니다"));
  assert.ok(BGM_LEGAL.certificationNote.includes("공연권료 면제를 보장하지 않습니다"));
  for (const rel of [
    "src/app/api/bgm/tracks/route.ts",
    "src/components/BgmView.tsx",
    "src/components/HomeView.tsx",
    "src/app/pricing/page.tsx",
    "src/lib/cs-ai.ts",
  ]) {
    assert.ok(read(rel).includes("BGM_LEGAL"), `${rel} 이 BGM_LEGAL 단일 출처를 쓰지 않습니다`);
  }
});

test("① 외부 창작자 곡 매장 BGM 공개·송출 중단 — 비운영자 legalHold(빈 목록) · 신규 편입 스위치 OFF", () => {
  assert.equal(BGM_ENROLLMENT_OPEN, false);
  const bgmRoute = read("src/app/api/bgm/tracks/route.ts");
  assert.ok(bgmRoute.includes("const operator"), "운영자 판별이 있어야 관리자 재생 체험이 유지된다");
  assert.ok(bgmRoute.includes("session.user.admin || session.user.role === \"admin\""));
  assert.ok(bgmRoute.includes("if (!operator)"));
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
  // /bgm 화면 — 법무 검토 안내·확인서 문구가 BGM_LEGAL 을 쓴다
  const bgm = read("src/components/BgmView.tsx");
  assert.ok(bgm.includes("data-bgm-legal-hold"));
  assert.ok(bgm.includes("BGM_LEGAL.holdDetail"));
  assert.ok(bgm.includes("BGM_LEGAL.certificationTitle"));
  assert.ok(bgm.includes("BGM_LEGAL.holdNotice"));
  assert.ok(bgm.includes("BGM_LEGAL.scopeText"));
  // /pricing — 매장 BGM 소개 문구에 0원 보장이 없다
  const pricing = read("src/app/pricing/page.tsx");
  assert.ok(pricing.includes("BGM_LEGAL.holdDetail"));
  assert.equal(stripComments(pricing).includes("공연권료 0원"), false);
  assert.equal(stripComments(pricing).includes("협회 미신탁 확인서 발급"), false);
  // 요금제 note 에도 '미신탁 확인서' 가 없다
  assert.equal(PLANS.store_basic.note.includes("미신탁"), false);
  assert.equal(PLANS.store_pro.note.includes("확인서 일괄 발급"), false);
  assert.equal(PLANS.store_basic.priceKrw, 5900);
  assert.equal(PLANS.store_pro.priceKrw, 9900);
});

/* ------------------------------------------------------------------ */
/* ② 6스템(master_pro) — 판매·선택·요청 중단                              */
/* ------------------------------------------------------------------ */

test("② 6스템 판매 문구('6스템 마스터링'·'6스템 밸런서'·'6스템 풀 믹서'·'최고의 마스터링 스튜디오'·htdemucs) 재유입 시 실패", () => {
  const BANNED = [
    "6스템 마스터링",
    "6스템 밸런서",
    "6스템 풀 믹서",
    "6스템 AI 풀 믹서",
    "6스템 믹서",
    "6스템 자동 분리",
    "6스템으로",
    "최고의 마스터링 스튜디오",
    "6-stem",
    "6stem",
    "htdemucs",
    "다중 스템",
  ];
  const violations = [];
  for (const file of FILES) {
    file.lines.forEach((line, idx) => {
      for (const token of BANNED) {
        if (line.includes(token)) violations.push(`${file.rel}:${idx + 1} [${token}] ${line.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(violations, [], `6스템 판매 문구가 다시 들어왔습니다:\n${violations.join("\n")}`);
});

test("② 화면 — 6스템 선택 옵션·MasterPanel 제거, 중단 안내(STEM6_DISABLED_MESSAGE) 표시, 과거 작업 조회는 호환", () => {
  assert.equal(STEM6_DISABLED_MESSAGE, "6스템 분리는 라이선스 검토 중이라 잠시 중단했어요. 보컬·MR 2스템 분리로 이용해 주세요.");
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
  assert.ok(PLANS.gold.note.includes("월 50곡") && PLANS.gold.note.includes("재처리 3회"));
  const gold = positionCards().find((c) => c.id === "gold");
  assert.ok(gold);
  assert.equal(gold.items.some((it) => it.includes("6스템")), false);
  const survey = read("src/lib/survey.ts");
  assert.equal(survey.includes("6스템"), false);
  assert.equal(survey.includes("세션 악기"), false);
  // 가격 숫자·베타 기간은 별도 결정 전까지 그대로
  assert.equal(PLANS.gold.priceKrw, 20000);
  assert.equal(PLANS.silver.priceKrw, 15000);
});
