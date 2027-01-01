// 서버 설문 가드(403 survey_required)를 만나는 화면에는 반드시 설문 모달이 있어야 한다
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { attachmentDisposition, studioDownloadName } from "../src/lib/download-name.ts";
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

test("악보·내 방 업로드 — 설문으로 막히면 그 자리에서 모달을 띄운다", () => {
  for (const p of ["ScoreStudioView", "RoomView"]) {
    const s = read(`../src/components/${p}.tsx`);
    assert.match(s, /if \(!catchSurvey\((e|err)\)\)/);
    assert.match(s, /\{surveyModal\}/);
  }
});

test("다시 연 곡 — 새로 고른 다른 파일을 '원본'으로 틀지 않는다", () => {
  assert.match(read("../src/components/studio/StudioView.tsx"), /beforeUrl=\{job\.id === restoredId \? null : beforeUrl\}/);
});

test("저장 파일명 — 80번째 글자가 이모지여도 오류 없이 만들고 작은따옴표·괄호는 인코딩한다", () => {
  const n = studioDownloadName("가".repeat(79) + "🎵끝", "69fb64a2-b135");
  assert.ok(attachmentDisposition(n.name, n.ascii).includes(encodeURIComponent("🎵")));
  assert.match(attachmentDisposition("Don't (Live).wav", "a.wav"), /UTF-8''Don%27t%20%28Live%29\.wav$/);
});
