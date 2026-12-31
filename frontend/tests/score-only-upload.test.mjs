// /score 새 음원은 악보 전용 — 심사 접수 금지 · 올리기 전 한도 확인 · 스튜디오 게이지 = 서버 차단 기준
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PLANS, planOf, studioMonthlyLimit } from "../src/lib/plans.ts";
import { SCORE_ONLY_POLICY, isScoreOnlySong } from "../src/lib/score-only.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const upload = read("../src/app/api/songs/upload/route.ts");
const advance = read("../src/app/api/songs/[id]/advance/route.ts");
const view = read("../src/components/ScoreStudioView.tsx");
const fakeDb = (row, error = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }) }) });

test("악보 전용 표시를 DB 에서 읽고, 조회 실패는 오류로 막는다", async () => {
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: SCORE_ONLY_POLICY }), "a"), true);
  assert.equal(await isScoreOnlySong(fakeDb({ policy_version: "2026-12-14" }), "a"), false);
  assert.equal(await isScoreOnlySong(fakeDb(null), null), false);
  await assert.rejects(isScoreOnlySong(fakeDb(null, { message: "x" }), "a"));
});

test("악보 전용이면 1차 AI 청음보다 먼저 끝나고, 심사 진행도 막는다", () => {
  const put = upload.slice(upload.indexOf("export async function PUT"));
  assert.ok(put.indexOf("if (scoreOnly)") > 0 && put.indexOf("if (scoreOnly)") < put.indexOf("runFirstPassAnalysis(song)"));
  assert.ok(advance.indexOf("isScoreOnlySong(db") > 0 && advance.indexOf("isScoreOnlySong(db") < advance.indexOf("runFirstPassAnalysis(song)"));
  assert.match(view, /purpose: "score"/);
  const make = view.slice(view.indexOf("async function makeScore"));
  assert.ok(make.indexOf("pre.data.quota.left <= 0") < make.indexOf("/api/songs/upload\", {"));
});

test("스튜디오 게이지 — 베타 종료 후 무료는 맛보기 1회, 매장 요금제는 0회", () => {
  assert.equal(studioMonthlyLimit(planOf("free", new Date("2027-01-01T00:00:00+09:00"))), 5);
  assert.equal(studioMonthlyLimit(planOf("free", new Date("2027-03-01T00:00:00+09:00"))), 1);
  assert.equal(studioMonthlyLimit(PLANS.gold), 50);
  assert.equal(studioMonthlyLimit(PLANS.store_basic), 0);
});
