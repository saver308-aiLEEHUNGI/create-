// 완곡 가사 영상 길이 한도 경계값 시험 — Node 내장 test runner (타입 스트리핑으로 .ts 직접 import)
// 실행: node --test tests/video-limits.test.mjs
// 2026-12-27: ①·② 상한 300초(5분) → 360초(6분) 상향.
import test from "node:test";
import assert from "node:assert/strict";
import {
  VIDEO_AUTO_MIN_SEC,
  VIDEO_AUTO_MAX_SEC,
  VIDEO_COMPLETE_MIN_SEC,
  VIDEO_COMPLETE_MONTHLY_EXEMPT,
  VIDEO_COMPLETE_QUOTA_NOTE,
  countsTowardMonthlyQuota,
  validateVideoDuration,
} from "../src/lib/video/video-limits.ts";

test("상수 — 180초(3분) ~ 360초(6분), 완성본 최소 5초", () => {
  assert.equal(VIDEO_AUTO_MIN_SEC, 180);
  assert.equal(VIDEO_AUTO_MAX_SEC, 360);
  assert.equal(VIDEO_COMPLETE_MIN_SEC, 5);
});

test("경로 ① 자동 생성 — 경계값 179/180/359/360/361", () => {
  assert.deepEqual(validateVideoDuration("auto", 179), { ok: false, code: "too_short" });
  assert.deepEqual(validateVideoDuration("auto", 180), { ok: true });
  assert.deepEqual(validateVideoDuration("auto", 300), { ok: true }); // 기존 5분도 그대로 통과
  assert.deepEqual(validateVideoDuration("auto", 359), { ok: true });
  assert.deepEqual(validateVideoDuration("auto", 360), { ok: true });
  assert.deepEqual(validateVideoDuration("auto", 361), { ok: false, code: "too_long" });
});

test("경로 ② 내 배경영상 + 음원·가사 — ①과 같은 180~360초", () => {
  assert.deepEqual(validateVideoDuration("bg_video", 179), { ok: false, code: "too_short" });
  assert.deepEqual(validateVideoDuration("bg_video", 180), { ok: true });
  assert.deepEqual(validateVideoDuration("bg_video", 360), { ok: true });
  assert.deepEqual(validateVideoDuration("bg_video", 361), { ok: false, code: "too_long" });
});

test("경로 ③ 완성본 그대로 — 길이 제한 없음", () => {
  assert.deepEqual(validateVideoDuration("complete", 10), { ok: true });
  assert.deepEqual(validateVideoDuration("complete", 361), { ok: true });
  assert.deepEqual(validateVideoDuration("complete", 3600), { ok: true });
});

test("소수 길이 — 360.00 통과 · 360.01 거절 · 179.99 거절(songs.duration_sec 는 소수 2자리)", () => {
  assert.deepEqual(validateVideoDuration("auto", 360.0), { ok: true });
  assert.deepEqual(validateVideoDuration("auto", 360.01), { ok: false, code: "too_long" });
  assert.deepEqual(validateVideoDuration("bg_video", 179.99), { ok: false, code: "too_short" });
});

test("숫자가 아닌 길이(NaN·0) — ①②는 too_short", () => {
  assert.deepEqual(validateVideoDuration("auto", Number.NaN), { ok: false, code: "too_short" });
  assert.deepEqual(validateVideoDuration("auto", 0), { ok: false, code: "too_short" });
});

// 2026-12-27 임시 정책 — 유튜브 업로드 오픈 전까지 경로 ③ 완성본 등록은 월 제작 횟수에서 제외.
test("③ 완성본 월 횟수 임시 제외 — 스위치와 경로별 차감 대상 판정", () => {
  assert.equal(VIDEO_COMPLETE_MONTHLY_EXEMPT, true);
  assert.equal(countsTowardMonthlyQuota("complete"), false); // ③ 제외
  assert.equal(countsTowardMonthlyQuota("auto"), true); // ① 그대로 1회
  assert.equal(countsTowardMonthlyQuota("bg_video"), true); // ② 그대로 1회
});

test("③ 완성본 제외 안내 문구 — 화면·AI 상담이 같은 문장을 쓴다", () => {
  assert.equal(VIDEO_COMPLETE_QUOTA_NOTE, "유튜브 업로드 오픈 전까지 ③ 완성본 등록은 월 횟수에서 제외됩니다");
  assert.ok(VIDEO_COMPLETE_QUOTA_NOTE.includes("③"));
});

test("③ 제외와 별개로 길이 한도는 그대로 — 길이 검사는 ③을 통과시킨다", () => {
  assert.deepEqual(validateVideoDuration("complete", 361), { ok: true });
  assert.equal(countsTowardMonthlyQuota("complete"), !VIDEO_COMPLETE_MONTHLY_EXEMPT);
});
