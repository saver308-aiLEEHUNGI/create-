// 완곡 가사 영상 길이 한도 경계값 시험 — Node 내장 test runner (타입 스트리핑으로 .ts 직접 import)
// 실행: node --test tests/video-limits.test.mjs
// 2026-12-27: ①·② 상한 300초(5분) → 360초(6분) 상향.
import test from "node:test";
import assert from "node:assert/strict";
import {
  VIDEO_AUTO_MIN_SEC,
  VIDEO_AUTO_MAX_SEC,
  VIDEO_COMPLETE_MIN_SEC,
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
