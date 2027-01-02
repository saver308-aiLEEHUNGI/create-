// /pricing 요금제 페이지 — 문구·가격·링크·헤더 내비게이션 계약 시험
// 실행: node --test tests/pricing-page.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const page = read("../src/app/pricing/page.tsx");
const shell = read("../src/components/AppShell.tsx");
const plans = read("../src/lib/plans.ts");

test("/pricing — 무료 오픈 베타 배너 (2027-02-28) + 베타 종료 후 요금제 적용 안내", () => {
  assert.match(page, /무료 오픈 베타 진행 중/);
  assert.match(page, /2027-02-28/);
  assert.match(page, /베타 기간 동안 핵심 기능을 무료로 체험해 보세요/);
  assert.match(page, /베타 종료 후 아래 요금제가 적용될 예정/);
  assert.match(page, /실제 결제는 베타 종료 시점 별도 안내 후 적용/);
});

test("/pricing — 개인 창작자 3단(Free·Starter·Pro) 가격·한도", () => {
  for (const s of ["Free", "Starter", "Pro", "0원", "월 6,900원", "월 12,900원", "부가세 포함"]) assert.ok(page.includes(s), s);
  assert.match(page, /믹싱·마스터링 월 2곡/);
  assert.match(page, /AI 작사 월 5회/);
  assert.match(page, /악보 생성 월 5곡 \(1부·2부·4부\)/);
  assert.match(page, /기본 차트 · 미리듣기/);
  assert.match(page, /믹싱·마스터링 월 30곡/);
  assert.match(page, /AI 작사 · 악보 확대/);
  assert.match(page, /고화질 다운로드/);
  assert.match(page, /믹싱·마스터링 월 80곡/);
  assert.match(page, /전문가 우선 심사/);
  assert.equal(page.includes("상업용 음원"), false, "상업용 음원·증빙은 법무 검토 중이라 요금제 카드에서 뺐다");
  assert.match(page, /고화질 다운로드 · AI 작사·악보 확대/);
  assert.equal((page.match(/베타 종료 후 오픈 예정/g) ?? []).length >= 4, true);
});

test("/pricing — 매장 BGM (B2B) 카드 + 결제 대신 안전한 링크", () => {
  assert.match(page, /매장 BGM 예정 요금 · 오픈 소식 문의/);
  assert.match(page, /store_basic/);
  assert.match(page, /store_pro/);
  assert.match(page, /PLANS\.store_basic\.priceKrw/);
  assert.match(page, /PLANS\.store_pro\.priceKrw/);
  // 매장 요금은 plans.ts 의 값(5,900 / 9,900)을 그대로 읽는다
  assert.match(plans, /store_basic:[\s\S]*?priceKrw: 5900/);
  assert.match(plans, /store_pro:[\s\S]*?priceKrw: 9900/);
  // 유료 결제 버튼 대신 무료 시작(/studio) · 문의(/cs) · 매장 BGM(/bgm) 링크
  assert.match(page, /href: "\/studio", label: "베타 무료로 시작하기"/);
  assert.match(page, /href: "\/cs", label: "문의하기"/);
  assert.match(page, /href="\/bgm"/);
  assert.equal(/<button[^>]*>\s*(결제|구독)\s*<\/button>/.test(page), false);
});

test("헤더·모바일·사이드바에 요금제(/pricing) 링크 추가", () => {
  assert.match(shell, /PRICING_NAV = \{ href: "\/pricing"/);
  assert.match(shell, /data-nav-pricing\b/);
  // 모바일 보조 메뉴의 💳 요금제 알약은 헤더 오른쪽 요금제 버튼과 겹쳐서 걷어냈다 — 모바일에서도 헤더 버튼(data-nav-pricing)이 늘 보인다
  assert.ok(!shell.includes("data-nav-pricing-pill"), "헤더 요금제 버튼과 겹치는 모바일 알약은 없어야 한다");
  assert.match(shell, /<Link[\s\S]{0,220}data-nav-pricing\b[\s\S]{0,200}>\s*💳 요금제/);
  assert.match(shell, /data-nav-pricing-side/);
  assert.match(shell, /prefix: "\/pricing", label: "💳 요금제"/);
  // 모바일 보조 메뉴(가로 스크롤 알약 줄)는 악보·매장 BGM·전문가 콘솔…을 그대로 담는다
  assert.match(shell, /data-nav-score-pill/);
});
