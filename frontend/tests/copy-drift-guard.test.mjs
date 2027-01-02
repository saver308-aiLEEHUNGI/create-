// 요금제·문구 드리프트 자동 차단 가드 (2027-01-02 하드닝)
//
// `src/lib/plans.ts`(FREE_BETA·PLANS)를 단일 출처로 삼아, frontend/src 의 화면·설문·번역·안내 파일에
// 모순되는 하드코딩 문구가 새로 들어오면 `npm test` 가 즉시 실패한다.
//
//   ① "무제한" 가드 — 관리자 한정 표기(`무제한 · 관리자` 등)나 unlimited 플래그 분기가 아닌
//      일반 회원/Pro 유료 한도 옆의 "무제한" 이 새로 생기면 실패 (정당한 표기는 아래 명시적 허용 목록)
//   ② 베타 종료일 가드 — 무료 오픈 베타 기간(2026-12-16 ~ 2027-02-28) 밖의 날짜(예: 구 종료일 2027-01-14)나
//      /pricing BETA_END·plans.ts 의 베타 기간이 어긋나면 실패
//   ③ 요금·한도 가드 — plans.ts·/pricing·설문·CS 안내의 가격·한도가 서로 다르거나 옛 요금(10,000/15,000/20,000원,
//      월 20곡/월 50곡)이 새로 들어오면 실패
//
// 실행: node --test tests/copy-drift-guard.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FREE_BETA, FREE_BETA_PLAN, PLANS } from "../src/lib/plans.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const SRC = path.join(ROOT, "src");

/* ------------------------------------------------------------------ */
/* 스캔 도우미 — 주석은 지운다 (주석 안의 설명·날짜는 문구가 아니다)        */
/* ------------------------------------------------------------------ */
function listSourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listSourceFiles(full) : /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** // 줄 주석 · /* 블록 주석 *\/ 제거. 문자열/템플릿 안의 // 는 건드리지 않는다. */
export function stripComments(src) {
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

function linesMatching(re) {
  const hits = [];
  for (const file of FILES) {
    file.lines.forEach((line, idx) => {
      if (re.test(line)) hits.push({ rel: file.rel, lineNo: idx + 1, text: line.trim() });
    });
  }
  return hits;
}

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/* ------------------------------------------------------------------ */
/* ① "무제한" 가드                                                      */
/* ------------------------------------------------------------------ */
// 정당한 "무제한" 표기 허용 목록 — 관리자(role='admin') 한정 라벨이거나 unlimited 플래그 분기만.
// (key = 파일 상대경로 :: 줄 전체(공백 정리) — 문구가 바뀌면 목록도 함께 검토한다)
const ALLOWED_UNLIMITED = [
  // 관리자(role='admin') 한정 라벨
  "src/app/api/songs/upload/route.ts :: planLabel: adminUnlimited ? `${plan.label} · 관리자(무제한)` : plan.label,",
  "src/components/AppShell.tsx :: {user.name} · {isAdminUser ? \"무제한 · 관리자\" : plan?.label}",
  "src/components/HomeView.tsx :: 🛡️ {user.name}님 · 무제한 · 관리자",
  "src/components/QuotaBar.tsx :: text = \"무제한 · 관리자\";",
  "src/components/RoomView.tsx :: {adminUnlimited ? `${user.uploadsThisMonth} / 관리자(무제한)` : `${user.uploadsThisMonth} / ${user.uploadLimit}`}",
  "src/components/VideoPanel.tsx :: 👑 관리자 · 완곡 영상 <b>무제한</b> · 워터마크 없음 · 유튜브 업로드 가능",
  "src/components/studio/SunoPromptHelper.tsx :: <b>Suno 스타일 프롬프트</b>를 함께 만들어 드려요. (Free 월 5회 · Starter 월 50회 · Pro 월 150회 · 관리자 무제한)",
  // unlimited 플래그가 참일 때만 그리는 동적 분기 (관리자 계정에서만 unlimited=true)
  "src/components/ScorePanel.tsx :: 🎼 악보 만들기 <span className=\"text-[0.66rem] font-semibold text-muted\">{quota ? `무료 · ${quota.unlimited ? \"무제한 · 관리자\" : `월 ${quota.limit ?? 5}곡`} · 사이트에서 직접 고쳐 저장` : \"무료 · 사이트에서 직접 고쳐 저장\"}</span>",
  "src/components/studio/SunoPromptHelper.tsx :: const remainingText = usage ? (usage.unlimited ? \"무제한\" : `${usage.remaining ?? 0}회`) : \"확인 중\";",
  "src/components/studio/SunoPromptHelper.tsx :: ? `이번 달 AI 작사 ${usage.used}회 · 무제한`",
];
const ALLOWED_UNLIMITED_SET = new Set(ALLOWED_UNLIMITED);

/** 같은 줄 또는 바로 위 2줄 안에 unlimited 플래그 분기(usage.unlimited ? …)가 있는 동적 문구인가 */
function isUnlimitedFlagBranch(file, lineIdx) {
  const windowLines = [file.lines[lineIdx], file.lines[lineIdx - 1] ?? "", file.lines[lineIdx - 2] ?? ""];
  return windowLines.some((l) => /\.unlimited\b|\bunlimited\s*\?/.test(l));
}

test("① '무제한' 가드 — 관리자 한정 라벨·unlimited 플래그 분기 밖의 '무제한' 은 즉시 실패", () => {
  const seen = [];
  for (const file of FILES) {
    file.lines.forEach((line, idx) => {
      if (!line.includes("무제한")) return;
      const key = `${file.rel} :: ${line.trim()}`;
      // 계획 문구의 정직한 부정("무제한 아님")은 무제한을 약속하는 문구가 아니므로 허용
      if (line.includes("무제한 아님")) return;
      if (ALLOWED_UNLIMITED_SET.has(key)) {
        seen.push(key);
        return;
      }
      if (isUnlimitedFlagBranch(file, idx)) return;
      assert.fail(
        `허용되지 않은 '무제한' 문구가 ${file.rel}:${idx + 1} 에 있습니다 — ` +
          `plans.ts 한도와 모순될 수 있습니다(관리자 한정은 '무제한 · 관리자'로 쓰고 ALLOWED_UNLIMITED 에 명시): ${line.trim()}`,
      );
    });
  }
  // 허용 목록 중 실제로 남아 있는 항목이 하나 이상 있어야 한다(전부 사라졌는데 목록만 남은 상태 방지)
  assert.ok(seen.length >= 8, `관리자 한정 '무제한' 표기가 줄었습니다(확인 필요): ${seen.length}건`);
});

test("① plans.ts 요금제 note 에는 '무제한' 이 없고, 한도 숫자와 문구가 일치한다", () => {
  const src = read("src/lib/plans.ts");
  const stripped = stripComments(src);
  assert.equal(stripped.includes("무제한"), false, "plans.ts 요금제 문구에 '무제한' 이 들어가면 안 된다");
  for (const [tier, plan] of Object.entries(PLANS)) {
    if (tier.startsWith("store_")) continue; // 매장 BGM 요금제는 업로드 곡 수 안내를 쓰지 않는다
    assert.ok(plan.note.includes(`월 ${plan.monthlyUploads}곡`), `${tier}.note 에 월 ${plan.monthlyUploads}곡 이 없습니다`);
    if (plan.retriesPerSong > 0 && plan.note.includes("재처리")) {
      assert.ok(
        plan.note.includes(`재처리 ${plan.retriesPerSong}회`),
        `${tier}.note 재처리 횟수( ${plan.retriesPerSong}회 )와 문구가 다릅니다`,
      );
    }
  }
  assert.equal(FREE_BETA_PLAN.note.toLowerCase().includes("무제한"), false);
  assert.ok(FREE_BETA_PLAN.note.includes(`월 ${FREE_BETA.monthlyUploads}곡`));
});

/* ------------------------------------------------------------------ */
/* 02 베타 종료일 가드                                                  */
/* ------------------------------------------------------------------ */
const BETA_START = "2026-12-16";
const BETA_END = "2027-02-28";
// 베타 기간을 얘기할 수 있는 날짜 창(2026-12-01 ~ 2027-06-30) — 이 창 안의 날짜는 단일 출처 값만 허용
const BETA_WINDOW_LO = "2026-12-01";
const BETA_WINDOW_HI = "2027-06-30";
// 베타 문구가 아닌 정책·데모 상수 (파일 전체 허용 — 베타 안내 문구가 아님)
const NON_BETA_DATE_FILES = new Set(["src/lib/demo-data.ts"]);
// 줄 단위로 허용하는 비(非)베타 날짜 토큰 (정책 버전 문자열 등)
const ALLOWED_NON_BETA_DATE_TOKENS = [
  "src/lib/score-only.ts :: score-only-2026-12-31",
  // 2027-01-02 권리·AI 활용 확인 v3 정책 버전 (베타 기간이 아닌 권리 확인 문항 버전 — 2027-01-02 유료 상업권리·타 사이트 유의점 강화)
  "src/lib/rights-confirm.ts :: export const RIGHTS_POLICY_VERSION = \"2027-01-02.3\";",
  // 2027-01-02 약관 개정 공지일·시행일 (베타 기간이 아닌 약관 개정 일정 — 약관 개정 전후 비교표·첫 화면 공지 링크)
  "src/app/terms/page.tsx :: 개정 전후 비교 (2027-01-02 공지)",
  "src/components/HomeView.tsx :: 📜 약관 개정 공지 (2027-01-02 공지 · 2027-02-01 시행)",
  // 2027-01-02 개인정보처리방침 변경 홈 공지 1줄 (업로드 권리 확인 항목 추가 — 처리방침 시행일과 같은 날)
  "src/components/HomeView.tsx :: 🔒 개인정보처리방침 변경(2027-01-02 시행): 업로드 권리 확인 항목 추가",
];

test("② plans.ts 베타 단일 출처 — 기간·종료일·월 곡 수가 기준값 그대로다", () => {
  assert.equal(FREE_BETA.startIso, "2026-12-16T00:00:00+09:00");
  assert.equal(FREE_BETA.endIso, "2027-02-28T23:59:59+09:00");
  assert.equal(FREE_BETA.periodLabel, "2026-12-16 ~ 2027-02-28");
  assert.equal(FREE_BETA.monthlyUploads, 5);
  // /pricing 의 BETA_END 상수와 plans.ts 종료일이 한 글자도 다르면 안 된다
  const pricing = stripComments(read("src/app/pricing/page.tsx"));
  const m = pricing.match(/const BETA_END = "(\d{4}-\d{2}-\d{2})";/);
  assert.ok(m, "/pricing BETA_END 상수를 찾지 못했습니다");
  assert.equal(m[1], BETA_END);
  assert.ok(FREE_BETA.periodLabel.endsWith(BETA_END));
});

test("② 베타 기간 밖의 날짜(구 종료일 2027-01-14 등)가 frontend/src 에 새로 들어오면 실패", () => {
  const violations = [];
  for (const file of FILES) {
    if (NON_BETA_DATE_FILES.has(file.rel)) continue;
    file.lines.forEach((line, idx) => {
      for (const token of line.match(/\b20\d{2}-\d{2}-\d{2}\b/g) ?? []) {
        if (token < BETA_WINDOW_LO || token > BETA_WINDOW_HI) continue; // 2023-06-01(API 버전) 등은 베타 날짜가 아니다
        if (token === BETA_START || token === BETA_END) continue; // 단일 출처 값
        const trimmed = line.trim();
        if (ALLOWED_NON_BETA_DATE_TOKENS.some((a) => a.startsWith(`${file.rel} :: `) && trimmed.includes(a.split(" :: ")[1]))) {
          continue;
        }
        violations.push(`${file.rel}:${idx + 1} → ${token} | ${trimmed.slice(0, 100)}`);
      }
    });
  }
  assert.deepEqual(
    violations,
    [],
    `무료 오픈 베타 기간(${FREE_BETA.periodLabel}) 외의 날짜가 남아 있습니다 — plans.ts FREE_BETA 를 단일 출처로 쓰세요:\n` +
      violations.join("\n"),
  );
});

test("② 베타 안내 문장의 '월 N곡' 은 plans.ts 의 베타 한도(월 5곡)와 같다", () => {
  const BETA_FILES = ["src/lib/cs.ts", "src/lib/cs-ai.ts", "src/app/terms/page.tsx", "src/app/pricing/page.tsx", "src/lib/plans.ts"];
  for (const rel of BETA_FILES) {
    const lines = stripComments(read(rel)).split("\n");
    lines.forEach((line, idx) => {
      for (const m of line.matchAll(/베타[^.]{0,90}?월\s*(\d+)\s*곡/g)) {
        const between = line.slice(m.index, m.index + m[0].length);
        // '베타가 끝나면/종료 후'의 월 N곡은 베타 이후 한도 안내다 — 이 시험의 대상이 아니다
        if (/끝나|종료|이후/.test(between)) continue;
        assert.equal(
          Number(m[1]),
          FREE_BETA.monthlyUploads,
          `${rel}:${idx + 1} 베타 안내의 월 ${m[1]}곡 이 FREE_BETA.monthlyUploads(${FREE_BETA.monthlyUploads})와 다릅니다: ${line.trim().slice(0, 120)}`,
        );
      }
    });
  }
});

/* ------------------------------------------------------------------ */
/* 03 요금·한도 가드                                                    */
/* ------------------------------------------------------------------ */
test("③ 옛 유료 요금(10,000/15,000/20,000원)과 옛 한도(월 20곡·월 50곡)가 plans.ts 밖에 하드코딩되면 실패", () => {
  const OLD = /(?:10,000원|15,000원|20,000원)|월\s*(?:20|50)곡/;
  const violations = [];
  for (const file of FILES) {
    if (file.rel === "src/lib/plans.ts") continue; // 단일 출처 본체
    file.lines.forEach((line, idx) => {
      if (OLD.test(line)) violations.push(`${file.rel}:${idx + 1} | ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(violations, [], `옛 요금·한도 문구가 plans.ts 밖에 있습니다:\n${violations.join("\n")}`);
});

test("③ /pricing 카드 ↔ plans.ts ↔ 설문 문항의 가격·한도 숫자가 서로 같다", () => {
  // plans.ts 단일 출처 — 무료 월 2곡, 매장 BGM 5,900/9,900원
  assert.equal(PLANS.free.monthlyUploads, 2);
  assert.equal(PLANS.store_basic.priceKrw, 5900);
  assert.equal(PLANS.store_pro.priceKrw, 9900);

  // /pricing 개인 창작자 3단(Free·Starter·Pro) 카드에서 실제 한도·가격을 읽는다
  const pricing = stripComments(read("src/app/pricing/page.tsx"));
  const card = (name) => {
    const start = pricing.indexOf(`name: "${name}"`);
    assert.ok(start >= 0, `/pricing 에 ${name} 카드가 없습니다`);
    return pricing.slice(start, start + 600);
  };
  const limitOf = (name) => {
    const m = card(name).match(/믹싱·마스터링 월 (\d+)곡/);
    assert.ok(m, `/pricing ${name} 카드에 '믹싱·마스터링 월 N곡' 이 없습니다`);
    return Number(m[1]);
  };
  const freeLimit = limitOf("Free");
  const starterLimit = limitOf("Starter");
  const proLimit = limitOf("Pro");
  assert.equal(freeLimit, PLANS.free.monthlyUploads, "/pricing Free 한도 ≠ plans.ts PLANS.free.monthlyUploads");
  assert.match(card("Free"), /price: "0원"/);
  assert.match(card("Starter"), /price: "월 6,900원"/);
  assert.match(card("Pro"), /price: "월 12,900원"/);

  // 설문 요금제 문항(survey.ts)도 /pricing 카드와 같은 한도·가격을 쓴다
  const survey = stripComments(read("src/lib/survey.ts"));
  const surveyBlock = survey.slice(survey.indexOf("export const SURVEY_PLANS"), survey.indexOf("export function isSurveyPlan"));
  const starterBlock = surveyBlock.slice(surveyBlock.indexOf('code: "starter"'), surveyBlock.indexOf('code: "pro"'));
  const proBlock = surveyBlock.slice(surveyBlock.indexOf('code: "pro"'));
  assert.ok(starterBlock.includes(`qty: "월 ${starterLimit}곡"`), `설문 Starter 한도가 /pricing(월 ${starterLimit}곡)과 다릅니다`);
  assert.ok(proBlock.includes(`qty: "월 ${proLimit}곡"`), `설문 Pro 한도가 /pricing(월 ${proLimit}곡)과 다릅니다`);
  assert.ok(starterBlock.includes("6,900"), "설문 Starter 가격이 /pricing(6,900원)과 다릅니다");
  assert.ok(proBlock.includes("12,900"), "설문 Pro 가격이 /pricing(12,900원)과 다릅니다");
  assert.equal(surveyBlock.includes("무제한"), false, "설문 요금제 문항에 '무제한' 이 남으면 안 됩니다");

  // CS 안내(cs.ts·cs-ai.ts)의 유료 요금제 문구도 같은 숫자를 쓴다
  for (const rel of ["src/lib/cs.ts", "src/lib/cs-ai.ts"]) {
    const text = stripComments(read(rel));
    assert.ok(text.includes(`월 ${starterLimit}곡`), `${rel} 에 Starter 월 ${starterLimit}곡 이 없습니다`);
    assert.ok(text.includes(`월 ${proLimit}곡`), `${rel} 에 Pro 월 ${proLimit}곡 이 없습니다`);
    assert.ok(text.includes("6,900원") && text.includes("12,900원"), `${rel} 에 유료 요금 6,900원·12,900원이 없습니다`);
  }
});
