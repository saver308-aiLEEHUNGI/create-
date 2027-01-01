// 고객 체험 감사(2027-01-01) 즉시 수정 — 파일 거절 안내 · 매장 BGM 첫 재생 · 스튜디오 이어 보기
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

test("파일 거절 — 고른 곡을 먼저 비우고(onPick(null)) 그 다음 안내(onReject)를 띄운다", () => {
  const s = read("../src/components/studio/StudioParts.tsx");
  const body = s.slice(s.indexOf("function tryPick"), s.indexOf("const sizeMb"));
  const order = [...body.matchAll(/onPick\(null\)|onReject\?\.\(/g)].map((m) => m[0]);
  assert.deepEqual(order, ["onPick(null)", "onReject?.(", "onPick(null)", "onReject?.("]);
});

test("매장 BGM — 플레이어를 먼저 그린 뒤 재생해 첫 번째 누름부터 소리가 난다", () => {
  assert.match(read("../src/components/BgmView.tsx"), /flushSync\(\(\) => setCurrent\(track\)\);\s+if \(track\.audioUrl && audioRef\.current\)/);
});

test("스튜디오 — 재접속하면 처리 중 작업에 다시 붙고, 완성한 곡을 다시 열 수 있다", () => {
  const s = read("../src/components/studio/StudioView.tsx");
  assert.match(s, /setJob\(\(cur\) => cur \?\? active\)/);
  assert.match(s, /data-studio-reopen/);
  assert.equal(s.includes("화면을 닫지 마세요"), false);
});

test("없는 '포인트 상점'으로 안내하지 않는다", () => {
  for (const p of ["../src/app/api/studio/process/route.ts", "../src/app/api/songs/upload/route.ts"]) assert.equal(read(p).includes("포인트 상점에서"), false);
  assert.equal(read("../src/app/api/studio/process/route.ts").includes("포인트 상점의"), false);
});
