// 2027-01-02 1단계 — 6스템 명칭 정직화 · 요금 문구와 서버 한도 일치 · 음질 검증 안내 회귀 시험
// 실행: node --test tests/stage1-stem-pricing.test.mjs (Node 20+ / .ts import 는 Node 22.6+ 타입 스트리핑)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FREE_BETA, PLANS, planOf } from "../src/lib/plans.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const params = read("../src/lib/studio-params.ts");
const room = read("../src/components/RoomView.tsx");
const plans = read("../src/lib/plans.ts");
const studio = read("../src/components/studio/StudioView.tsx");
const callback = read("../src/app/api/studio/process/callback/route.ts");
const proPanels = read("../src/components/studio/ProPanels.tsx");
const survey = read("../src/lib/survey.ts");
const processRoute = read("../src/app/api/studio/process/route.ts");
const quotaRoute = read("../src/app/api/studio/quota/route.ts");

test("6스템 명칭 — 실제 Demucs 출력에 맞게 보컬(리드·화음 포함)·기타 악기·신스·코러스 등으로 표기", () => {
  // 잘못된 표기 제거
  assert.equal(params.includes("리드 보컬"), false);
  assert.equal(params.includes("코러스·화음"), false);
  assert.equal(room.includes("리드 보컬"), false);
  assert.equal(room.includes("코러스·화음"), false);
  // 정직한 표기
  assert.ok(params.includes('vocals: "🎤 보컬(리드·화음 포함)"'));
  assert.ok(params.includes('chorus: "🎶 기타 악기·신스·코러스 등"'));
  assert.ok(room.includes('vocals: "보컬(리드·화음 포함)"'));
  assert.ok(room.includes('chorus: "기타 악기·신스·코러스 등"'));
  // 내부 키(vocals·chorus·drums·bass·guitar·keys)는 DB 호환을 위해 그대로
  assert.ok(params.includes('export const STEM_NAMES = ["vocals", "chorus", "drums", "bass", "guitar", "keys"] as const;'));
  // 2027-01-02 법무 차단선: 6스템 판매 패널(MasterPanel)은 제거되고, 과거 기록 표기(STEM_LABELS)만 읽기 호환으로 남는다
  assert.equal(proPanels.includes("보컬에는 리드와 화음이 섞일 수 있고"), false);
  assert.equal(proPanels.includes("6스템 AI 풀 믹서"), false);
  assert.ok(params.includes("기타 악기·신스·코러스 등"));
});

test("일반 회원 문구 — '간편 원클릭 마스터링 무제한'을 실제 서버 한도(월 20곡·곡당 재처리 1회)와 일치", () => {
  assert.equal(plans.includes("간편 원클릭 마스터링 무제한"), false);
  assert.match(plans, /general:\s*\{[\s\S]*?monthlyUploads: 20,\s*retriesPerSong: 1,/);
  assert.match(plans, /general:\s*\{[\s\S]*?note: "월 20곡 · 곡당 재처리 1회 · 간편 원클릭 마스터링\(월 20곡 내\) · 전문가용 화면 미리보기",/);
  const general = planOf("general", new Date("2027-03-01T00:00:00+09:00"));
  assert.equal(general.monthlyUploads, 20);
  assert.equal(general.retriesPerSong, 1);
  assert.equal(general.priceKrw, 10000); // 가격 숫자는 그대로
  assert.equal(general.note.toLowerCase().includes("무제한"), false);
});

test("설문 요금제 문항도 실제 한도와 통일 — Pro '무제한' → '월 80곡'(/pricing 카드와 동일)", () => {
  assert.equal(survey.includes('qty: "무제한"'), false);
  assert.ok(survey.includes('qty: "월 30곡"'));
  assert.ok(survey.includes('qty: "월 80곡"'));
  // 실제 6스템 믹서와 다른 '4스템 밸런서' 표현 제거
  assert.equal(survey.includes("4스템 밸런서"), false);
});

test("빠른 전문가 믹싱 — 작동하지 않던 드럼·베이스·기타 제거 버튼 제거 + 6스템 중단 안내", () => {
  assert.equal(proPanels.includes("드럼 제거"), false);
  assert.equal(proPanels.includes("베이스 제거"), false);
  assert.equal(proPanels.includes("기타·건반 줄이기"), false);
  assert.ok(proPanels.includes("🚫 보컬 제거 (MR)"));
  // 2027-01-02 법무 차단선 — 6스템 풀 믹서 안내를 내리고 2스템 안내로 교체
  assert.equal(proPanels.includes("‘최고의 마스터링 스튜디오’의 6스템 풀 믹서를 이용해 주세요."), false);
  assert.ok(proPanels.includes("data-quick-stem6-notice"));
  assert.ok(proPanels.includes("STEM6_DISABLED_MESSAGE"));
});

test("이용 횟수 복구 — 월 한도·곡당 재처리·무료 맛보기 모두 failed 작업을 세지 않는다", () => {
  // 무료 맛보기(베타 후) 1회 계산에도 실패 작업을 제외
  const trial = processRoute.slice(processRoute.indexOf("async function countTrialUsage"), processRoute.indexOf("async function countRetries("));
  assert.ok(trial.includes('.in("status", ["dispatched", "running", "succeeded"])'));
  // /api/studio/quota 도 같은 상태 기준
  assert.ok(quotaRoute.includes('.in("status", ["dispatched", "running", "succeeded"])'));
});

test("무료 오픈 베타 기간·가격 숫자는 그대로 (2026-12-16 ~ 2027-02-28)", () => {
  assert.equal(FREE_BETA.startIso, "2026-12-16T00:00:00+09:00");
  assert.equal(FREE_BETA.endIso, "2027-02-28T23:59:59+09:00");
  assert.equal(FREE_BETA.periodLabel, "2026-12-16 ~ 2027-02-28");
  assert.equal(FREE_BETA.monthlyUploads, 5);
  assert.equal(FREE_BETA.retriesPerSong, 1);
  assert.equal(PLANS.general.priceKrw, 10000);
  assert.equal(PLANS.silver.priceKrw, 15000);
  assert.equal(PLANS.gold.priceKrw, 20000);
  assert.equal(PLANS.store_basic.priceKrw, 5900);
  assert.equal(PLANS.store_pro.priceKrw, 9900);
});

test("음질 검증 실패 안내·경고 — StudioView 가 report.warnings 를 보여 주고 실패 시 이용 횟수 복구를 안내", () => {
  assert.ok(studio.includes("report?.warnings"));
  assert.ok(studio.includes("확인이 필요한 안내"));
  assert.ok(studio.includes("음질 검증"));
  assert.ok(studio.includes("자동 재처리"));
  assert.ok(studio.includes("실패한 작업은 이번 달 이용 횟수(곡 수)와 곡당 재처리 횟수에 차감되지 않아 자동으로 복구됩니다."));
});

test("콜백 — error_code 를 받고 failed 작업에 quota_refund(이용 횟수 복구) 를 남긴다", () => {
  assert.ok(callback.includes("error_code: z.string().max(64).nullish()"));
  assert.ok(callback.includes("parsed.data.error_code"));
  assert.ok(callback.includes("quota_refund"));
  assert.ok(callback.includes("parsed.data.status === \"failed\""));
  assert.ok(callback.includes("refunded: true"));
});
