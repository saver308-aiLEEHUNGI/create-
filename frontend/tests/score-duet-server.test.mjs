// 2부(S+A) 편성 — 서버 파일 키·재렌더 대상·라벨이 duet/satb 를 각각 올바로 고르는지 시험
// 실행: node --test tests/score-duet-server.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FILES, FILE_KEYS, renderKeysFor, RENDER_KEYS, STATIC_KEYS } from "../src/lib/score/score-server.ts";

const clientSrc = fs.readFileSync(new URL("../src/lib/score/client.ts", import.meta.url), "utf8");
const labelOf = (k) => clientSrc.match(new RegExp(`\\b${k}:\\s*"([^"]+)"`))?.[1] ?? "";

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
  // 연습 음원은 원본 자리 고정(STATIC), PDF·XML·MIDI 는 편집 저장 때 다시 그림(RENDER)
  for (const k of ["duet_S_focus_mp3", "duet_A_focus_mp3", "duet_S_minus_mp3", "duet_A_minus_mp3"]) assert.ok(STATIC_KEYS.includes(k), k);
  for (const k of ["duet_pdf", "duet_xml", "duet_midi"]) assert.ok(RENDER_KEYS.includes(k), k);
  // 기존 satb 키는 그대로
  for (const k of ["satb_pdf", "satb_xml", "satb_S_focus_mp3", "satb_B_minus_mp3"]) assert.ok(FILE_KEYS.includes(k), k);
});

test("renderKeysFor — duet 만/ satb 만/ 둘 다/ 아무것도 없음", () => {
  const base = ["melody_pdf", "melody_xml", "chord_sheet_pdf", "midi"];
  assert.deepEqual(renderKeysFor({ satb: null, duet: null }, false), base);
  assert.deepEqual(renderKeysFor({ satb: { S: [] }, duet: null }, false), [...base, "satb_pdf", "satb_xml"]);
  assert.deepEqual(renderKeysFor({ satb: null, duet: { S: [], A: [] } }, false), [...base, "duet_pdf", "duet_xml", "duet_midi"]);
  assert.deepEqual(renderKeysFor({ satb: { S: [] }, duet: { S: [], A: [] } }, true), [...base, "satb_pdf", "satb_xml", "duet_pdf", "duet_xml", "duet_midi", "verify_mp3"]);
});
