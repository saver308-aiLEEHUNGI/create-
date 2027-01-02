// 청음 심사 — demo-fallback 임시 점수로 2차 블라인드 배정이 호출되지 않는지 (2026-12-30 리뷰 3번)
// 실행: node --test tests/demo-fallback-guard.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isAssignableAiScore, isDemoFallbackDetail, isDemoFallbackSongRow } from "../src/lib/review-assignment.ts";
import { mapSongRow } from "../src/lib/mappers.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const songService = read("../src/lib/song-service.ts");
const assignServer = read("../src/lib/review-assignment-server.ts");
const room = read("../src/components/RoomView.tsx");
const types = read("../src/lib/types.ts");

test("isDemoFallbackDetail — demo-fallback·demo 레코드를 데모 점수로 판별한다", () => {
  assert.equal(isDemoFallbackDetail({ engine: "demo-fallback", demo: true }), true);
  assert.equal(isDemoFallbackDetail({ engine: "demo-fallback" }), true);
  assert.equal(isDemoFallbackDetail({ demo: true }), true);
  assert.equal(isDemoFallbackDetail({ engine: "demo" }), true);
  assert.equal(isDemoFallbackDetail({ engine: "modal-gpu", score: 88 }), false);
  assert.equal(isDemoFallbackDetail({ loudness_lufs: -14 }), false);
  assert.equal(isDemoFallbackDetail(null), false);
  assert.equal(isDemoFallbackDetail(undefined), false);
  assert.equal(isDemoFallbackDetail("demo-fallback"), false);
  assert.equal(isDemoFallbackDetail([1, 2]), false);
  // JSON 문자열로 들어온 행도 판별
  assert.equal(isDemoFallbackSongRow({ ai_detail: JSON.stringify({ engine: "demo-fallback" }) }), true);
  assert.equal(isDemoFallbackSongRow({ ai_detail: { engine: "demo-fallback" } }), true);
  assert.equal(isDemoFallbackSongRow({ ai_detail: { engine: "modal-gpu" } }), false);
  assert.equal(isDemoFallbackSongRow({ ai_detail: null }), false);
  assert.equal(isDemoFallbackSongRow({}), false);
  assert.equal(isDemoFallbackSongRow({ ai_detail: "{broken" }), false);
});

test("isAssignableAiScore — 0~100 범위 밖 점수는 배정 대상에서 뺀다", () => {
  assert.equal(isAssignableAiScore(91), true);
  assert.equal(isAssignableAiScore(0), true);
  assert.equal(isAssignableAiScore(100), true);
  assert.equal(isAssignableAiScore(100.5), false); // 100 초과는 범위 밖
  assert.equal(isAssignableAiScore(101), false);
  assert.equal(isAssignableAiScore(-1), false);
  assert.equal(isAssignableAiScore("NaN"), false);
  assert.equal(isAssignableAiScore(null), true); // 점수 없는 기존 레코드는 기존처럼 허용
  assert.equal(isAssignableAiScore(undefined), true);
});

test("song-service — 데모 점수는 배정 함수를 부르지 않고, 엔진 미설정(비데모)이면 점수를 만들지 않는다", () => {
  // 체험 모드일 때만 demoAnalyzeScore 를 만든다 — 그 외 엔진 미설정은 engine_not_configured 로 끝
  assert.match(songService, /else if \(isDemoMode\(\)\) \{/);
  assert.match(songService, /error = "engine_not_configured"/);
  // 점수 범위 검사 + 저장 실패 시 반환(배정 중단)
  assert.match(songService, /if \(!Number\.isFinite\(score\) \|\| score < 0 \|\| score > 100\)/);
  assert.match(songService, /if \(saveErr\) \{/);
  assert.match(songService, /if \(eventErr\) \{/);
  // 배정 호출은 실제 점수이고 통과했을 때만
  assert.match(songService, /const simulated = demo \|\| isDemoFallbackDetail\(detail\);/);
  assert.match(songService, /if \(passed && !simulated\) \{\s*await runBlindAutoAssignment\(db, \{ songIds: \[song\.id\] \}\)/);
  // 데모 분기보다 배정 호출이 먼저 오지 않는다
  assert.ok(songService.indexOf("runBlindAutoAssignment(db") > songService.indexOf("if (saveErr)"));
});

test("review-assignment-server — 조회 단계에서 ai_detail·점수 범위로 데모 곡을 배정 대상에서 제외한다", () => {
  assert.match(assignServer, /\.select\("id,user_id,created_at,ai_score,ai_detail,contrib_detail"\)/);
  assert.match(assignServer, /!isDemoFallbackSongRow\(s\) && isAssignableAiScore\(s\.ai_score\)/);
  // 제외는 리뷰어 조회·계획 전에 일어난다
  assert.ok(assignServer.indexOf("isDemoFallbackSongRow(s)") < assignServer.indexOf("planBlindAssignments("));
});

test("화면 — 데모 점수면 (데모 점수 · 심사 배정 제외) 표시를 준비한다", () => {
  assert.match(types, /aiDemo\?: boolean;/);
  const mapped = mapSongRow({ id: "s1", ai_score: 91, ai_detail: { engine: "demo-fallback", demo: true }, status: "in_review", stage: 2 });
  assert.equal(mapped.aiDemo, true);
  const real = mapSongRow({ id: "s2", ai_score: 88, ai_detail: { engine: "modal-gpu" }, status: "in_review", stage: 2 });
  assert.equal(real.aiDemo, false);
  assert.match(room, /data-song-ai-score/);
  assert.match(room, /데모 점수 · 심사 배정 제외/);
  assert.match(room, /song\.aiDemo \?/);
});
