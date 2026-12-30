// 무료 오픈 베타 종료일 통일(2027-02-28) + 옛 요금제 문구 정리 (2026-12-30 리뷰 6번)
// 실행: node --test tests/beta-date-consistency.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FREE_BETA, FREE_BETA_PLAN, PLANS, isFreeBetaActive, planOf } from "../src/lib/plans.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const pricing = read("../src/app/pricing/page.tsx");
const plans = read("../src/lib/plans.ts");
const terms = read("../src/app/terms/page.tsx");
const cs = read("../src/lib/cs.ts");
const csai = read("../src/lib/cs-ai.ts");

const BETA_END = "2027-02-28";

test("베타 종료일이 모든 안내처에서 2027-02-28 로 같다 (/pricing·plans·약관·CS·CS AI)", () => {
  assert.match(pricing, /const BETA_END = "2027-02-28";/);
  for (const [name, src] of [["pricing", pricing], ["plans", plans], ["terms", terms], ["cs", cs], ["cs-ai", csai]]) {
    assert.ok(src.includes(BETA_END), `${name} 에 ${BETA_END} 없음`);
    assert.equal(src.includes("2027-01-14"), false, `${name} 에 옛 종료일 2027-01-14 남음`);
  }
  assert.equal(FREE_BETA.endIso, "2027-02-28T23:59:59+09:00");
  assert.equal(FREE_BETA.periodLabel, "2026-12-16 ~ 2027-02-28");
  assert.equal(FREE_BETA.startIso, "2026-12-16T00:00:00+09:00");
  // /pricing BETA_END 와 plans.periodLabel 끝이 같다
  assert.ok(FREE_BETA.periodLabel.endsWith(BETA_END));
});

test("isFreeBetaActive — 2027-02-28 23:59:59 까지 무료 베타, 3월 1일부터 종료", () => {
  assert.equal(isFreeBetaActive(new Date("2026-12-16T00:00:00+09:00")), true);
  assert.equal(isFreeBetaActive(new Date("2027-01-14T23:59:59+09:00")), true); // 옛 종료일이어도 아직 베타
  assert.equal(isFreeBetaActive(new Date("2027-02-01T12:00:00+09:00")), true);
  assert.equal(isFreeBetaActive(new Date("2027-02-28T23:59:59+09:00")), true);
  assert.equal(isFreeBetaActive(new Date("2027-03-01T00:00:00+09:00")), false);
  assert.equal(isFreeBetaActive(new Date("2026-12-15T23:59:59+09:00")), false);
});

test("planOf('free') — 베타 중에는 월 5곡·전 기능, 베타 종료 후에는 월 2곡·맛보기로 돌아간다", () => {
  const during = planOf("free", new Date("2027-02-01T12:00:00+09:00"));
  assert.equal(during.monthlyUploads, 5);
  assert.equal(during.monthlyUploads, FREE_BETA.monthlyUploads);
  assert.equal(during.priceKrw, 0); // 베타 중에도 가격은 0원
  assert.equal(during.simpleStudio, "full");
  assert.equal(during.proStudio, "full");
  assert.match(during.note, /2027-02-28/);
  const after = planOf("free", new Date("2027-03-01T00:00:00+09:00"));
  assert.equal(after.monthlyUploads, PLANS.free.monthlyUploads);
  assert.equal(after.monthlyUploads, 2);
  assert.equal(after.simpleStudio, "trial");
  assert.equal(after.proStudio, "preview");
  // 유료 플랜 한도는 베타 설정과 무관하게 그대로
  assert.equal(planOf("general", new Date("2027-02-01T12:00:00+09:00")), PLANS.general);
  assert.equal(FREE_BETA_PLAN.tier, "free");
  assert.equal(FREE_BETA_PLAN.priceKrw, 0);
});

test("옛 요금 문구 정리 — 베타 FAQ·CS AI 사실·약관에서 일반/실버/골드 옛 요금이 사라지고 /pricing 현행 값과 맞다", () => {
  for (const [name, src] of [["cs", cs], ["cs-ai", csai], ["terms", terms]]) {
    assert.equal(/10,000원|15,000원|20,000원/.test(src), false, `${name} 에 옛 요금 숫자 남음`);
  }
  // cs.ts 첫 FAQ (베타 기간·한도) 문장에 옛 플랜 이름이 없고 현행 요금이 들어간다
  const faq = cs.slice(cs.indexOf("무료 오픈 베타 기간과 곡 수 한도"), cs.indexOf("브라우저 스튜디오와 GPU 서버"));
  assert.equal(/일반\(월|실버\(|골드\(/.test(faq), false);
  for (const s of ["Starter", "Pro", "월 6,900원", "월 12,900원", "월 30곡", "월 80곡", "Free", "매장 BGM", "5,900원", "9,900원", "2027-02-28"]) assert.ok(faq.includes(s), `cs FAQ: ${s}`);
  // cs-ai.ts KAIM_FACTS 요금제 줄
  const line = csai.split("\n").find((l) => l.includes("· 요금제:")) ?? "";
  assert.ok(line.includes("2027-02-28"));
  assert.equal(/일반 월|실버 월|골드 월|10,000원|15,000원|20,000원/.test(line), false);
  for (const s of ["Starter", "Pro", "월 6,900원", "월 12,900원", "월 30곡", "월 80곡"]) assert.ok(line.includes(s), `cs-ai: ${s}`);
  // 약관 제6조 ① 요금제 이름
  assert.equal(terms.includes("일반·실버·골드 회원"), false);
  assert.ok(terms.includes("Starter·Pro 요금제"));
  // /pricing 카드 숫자를 근거로 삼는다(지어낸 값 아님)
  for (const s of ["Free", "Starter", "Pro", "0원", "월 6,900원", "월 12,900원", "믹싱·마스터링 월 2곡", "믹싱·마스터링 월 30곡", "믹싱·마스터링 월 80곡", "AI 작사 월 5회", "악보 생성 월 5곡"]) {
    assert.ok(pricing.includes(s), `pricing: ${s}`);
  }
  // /pricing 카드 숫자를 근거로 삼는다(지어낸 값 아님)
  for (const s of ["Free", "Starter", "Pro", "0원", "월 6,900원", "월 12,900원", "믹싱·마스터링 월 2곡", "믹싱·마스터링 월 30곡", "믹싱·마스터링 월 80곡"]) {
    assert.ok(pricing.includes(s), `pricing: ${s}`);
  }
  // 매장 BGM 금액은 plans.ts 의 단일 출처(5,900 / 9,900)
  assert.equal(PLANS.store_basic.priceKrw, 5900);
  assert.equal(PLANS.store_pro.priceKrw, 9900);
  assert.ok(cs.includes("매장 BGM") && cs.includes("5,900원") && cs.includes("9,900원"));
});
