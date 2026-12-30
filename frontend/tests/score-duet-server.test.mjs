// 2부(S+A) 편성 — 서버 파일 키·재렌더 대상·라벨이 duet/satb 를 각각 올바로 고르는지 시험
// + 2026-12-30 리뷰 5번: 파트 연습 MP3(12종/16종)가 수정본(rev) 폴더에 다시 만들어지는지
// 실행: node --test tests/score-duet-server.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  DUET_PRACTICE_KEYS,
  FILES,
  FILE_KEYS,
  SATB_PRACTICE_KEYS,
  renderKeysFor,
  RENDER_KEYS,
  STATIC_KEYS,
  fileKey,
} from "../src/lib/score/score-server.ts";

const clientSrc = fs.readFileSync(new URL("../src/lib/score/client.ts", import.meta.url), "utf8");
const labelOf = (k) => clientSrc.match(new RegExp(`\\b${k}:\\s*"([^"]+)"`))?.[1] ?? "";

const SATB_PRACTICE = ["satb_S_focus_mp3", "satb_A_focus_mp3", "satb_T_focus_mp3", "satb_B_focus_mp3", "satb_S_minus_mp3", "satb_A_minus_mp3", "satb_T_minus_mp3", "satb_B_minus_mp3"];
const DUET_PRACTICE = ["duet_S_focus_mp3", "duet_A_focus_mp3", "duet_S_minus_mp3", "duet_A_minus_mp3"];

test("duet 파일 키 7종이 FILES·라벨에 있고 확장자별 Content-Type 이 맞다", () => {
  const keys = ["duet_pdf", "duet_xml", "duet_midi", "duet_S_focus_mp3", "duet_A_focus_mp3", "duet_S_minus_mp3", "duet_A_minus_mp3"];
  for (const k of keys) {
    assert.ok(FILE_KEYS.includes(k), k);
    assert.ok(FILES[k], k);
    const label = labelOf(k);
    assert.ok(label, k);
    assert.match(label, /2부/);
  }
  assert.equal(FILES.duet_pdf[1], "pdf");
  assert.equal(FILES.duet_xml[1], "xml");
  assert.equal(FILES.duet_midi[1], "midi");
  assert.equal(FILES.duet_S_focus_mp3[1], "mp3");
  // 2026-12-30 리뷰 5번: 파트 연습 MP3 도 이제 편집 저장 때 수정본(rev)으로 다시 만든다(STATIC 아님)
  for (const k of DUET_PRACTICE) {
    assert.ok(RENDER_KEYS.includes(k), k);
    assert.equal(STATIC_KEYS.includes(k), false, k);
  }
  for (const k of ["duet_pdf", "duet_xml", "duet_midi"]) assert.ok(RENDER_KEYS.includes(k), k);
  // 기존 satb 키는 그대로 — 연습 MP3 8종도 RENDER 로 옮겼다
  for (const k of ["satb_pdf", "satb_xml", "satb_S_focus_mp3", "satb_B_minus_mp3"]) assert.ok(FILE_KEYS.includes(k), k);
  for (const k of SATB_PRACTICE) {
    assert.ok(RENDER_KEYS.includes(k), k);
    assert.equal(STATIC_KEYS.includes(k), false, k);
  }
  // 원본 스템만 제자리 파일(STATIC)
  assert.deepEqual([...STATIC_KEYS].sort(), ["inst_mp3", "vocal_mp3"]);
  assert.deepEqual([...SATB_PRACTICE_KEYS].sort(), [...SATB_PRACTICE].sort());
  assert.deepEqual([...DUET_PRACTICE_KEYS].sort(), [...DUET_PRACTICE].sort());
});

test("renderKeysFor — duet 만/ satb 만/ 둘 다/ 아무것도 없음 (+파트 연습 MP3 포함)", () => {
  const base = ["melody_pdf", "melody_xml", "chord_sheet_pdf", "midi"];
  assert.deepEqual(renderKeysFor({ satb: null, duet: null }, false), base);
  assert.deepEqual(renderKeysFor({ satb: { S: [] }, duet: null }, false), [...base, "satb_pdf", "satb_xml", ...SATB_PRACTICE]);
  assert.deepEqual(renderKeysFor({ satb: null, duet: { S: [], A: [] } }, false), [...base, "duet_pdf", "duet_xml", "duet_midi", ...DUET_PRACTICE]);
  assert.deepEqual(renderKeysFor({ satb: { S: [] }, duet: { S: [], A: [] } }, true), [
    ...base,
    "satb_pdf", "satb_xml", ...SATB_PRACTICE,
    "duet_pdf", "duet_xml", "duet_midi", ...DUET_PRACTICE,
    "verify_mp3",
  ]);
});

test("fileKey — 수정본(rev)이 있으면 파트 연습 MP3 도 rev 폴더를 가리킨다 (초안 자리 아님)", () => {
  const rev = "11111111-2222-3333-4444-555555555555";
  for (const k of [...SATB_PRACTICE, ...DUET_PRACTICE]) {
    assert.equal(fileKey("job-1", k, rev), `scores/job-1/${rev}/${k}`);
    assert.equal(fileKey("job-1", k, null), `scores/job-1/${k}`);
  }
  // 원본 스템은 수정본이 있어도 제자리 파일
  assert.equal(fileKey("job-1", "vocal_mp3", rev), "scores/job-1/vocal_mp3");
  assert.equal(fileKey("job-1", "inst_mp3", rev), "scores/job-1/inst_mp3");
  // PDF·검산 음원 등도 rev 폴더
  assert.equal(fileKey("job-1", "verify_mp3", rev), `scores/job-1/${rev}/verify_mp3`);
});

test("서버 — 재렌더 확인에서 파트 연습 MP3 누락을 조용히 넘기지 않는다(필수로 검사)", () => {
  const server = fs.readFileSync(new URL("../src/lib/score/score-server.ts", import.meta.url), "utf8");
  // optional 은 요약 PDF·MIDI·검산 MP3 뿐 — 파트 연습 MP3 는 필수 목록에 남아 누락 시 저장 실패로 알린다
  assert.match(server, /const optional: string\[\] = \["chord_sheet_pdf", "midi", "verify_mp3"\];/);
  assert.match(server, /const missingReq = checks\.filter\(\(c\) => !\(c\.h\.exists && c\.h\.size\) && !optional\.includes\(c\.k\)\)/);
  // 수정본 폴더에 실제로 있는 파일만 링크하고 빠진 파일은 알린다
  assert.match(server, /export async function allFilesChecked/);
  assert.match(server, /missing/);
  const route = fs.readFileSync(new URL("../src/app/api/score/[jobId]/route.ts", import.meta.url), "utf8");
  assert.match(route, /allFilesChecked\(job\.id, resultFiles\(job\), job\.title, edit\?\.file_rev/);
  assert.match(route, /missingFiles/);
});

test("화면 — 파일은 수정본 기준임을 고지하고 빠진 파일을 명확히 표시한다", () => {
  const editor = fs.readFileSync(new URL("../src/components/ScoreEditor.tsx", import.meta.url), "utf8");
  assert.match(editor, /initial\.missingFiles/);
  assert.match(editor, /data-score-missing-files/);
  assert.match(editor, /최초 초안 음원으로 대신 보여 주지 않습니다/);
  assert.match(editor, /저장한 수정본 악보 기준으로 다시 만들어/);
  assert.equal(/파일은 처음 초안 기준/.test(editor), false);
});
