// ✏️ 악보 편집 저장 실측에서 나온 수정 + 쉬운 악보 고치기 시험
//   ① 기본 ‘멜로디’ 탭에서 고치면 같았던 4부 S·2부 S 소프라노에도 함께 반영된다(따로 고친 소프라노는 그대로)
//   ② 소프라노(S)를 고치면 같았던 1부 멜로디·2부 S 에도 반영된다
//   ③ 저장 응답(PUT)이 보컬·반주 스템(제자리 파일)을 빠뜨리지 않는다
//   ④ 편집기의 쉬운 고치기 화면(큰 버튼·3단계 안내·되돌리기)이 들어 있다
// 실행: node --test tests/score-easy-edit-sync.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeScore, setVoiceBar, patchPitch, syncSopranoTwins, sameNoteList } from "../src/lib/score/score-model.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const editor = read("../src/components/ScoreEditor.tsx");
const route = read("../src/app/api/score/[jobId]/route.ts");
const resultView = read("../src/components/ScoreResultView.tsx");

const bar = (events, chords = []) => ({ events, chords });
const SHARP = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const ev = (midi, pos, dur, lyric) => {
  const [step, alter] = SHARP[((midi % 12) + 12) % 12];
  return { rest: false, step, alter, octave: Math.floor(midi / 12) - 1, midi, pos, dur, lyric, tie: null };
};
const rest = (pos, dur) => ({ rest: true, dur, pos, lyric: null, tie: null });

/** 2마디 시험곡 — 4부 S·2부 S 는 멜로디와 같은 음(엔진 초안과 같은 상태), 코드는 조금 다르다 */
function draft() {
  const melody = [
    bar([rest(0, 8), ev(47, 8, 8, "어")], [{ beat: 0, symbol: "B" }]),
    bar([ev(49, 0, 16, "둠")], [{ beat: 0, symbol: "F#" }]),
  ];
  const make = (shift, chords0) => [
    bar([rest(0, 8), ev(47 + shift, 8, 8, "어")], chords0),
    bar([ev(49 + shift, 0, 16, "둠")], chords0),
  ];
  const raw = {
    v: 1,
    title: "시험곡",
    bpm: 100,
    beats: 4,
    key: "B",
    tonic: 11,
    minor: false,
    fifths: 5,
    bars: melody,
    satb: { S: make(0, []), A: make(12, []), T: make(-12, []), B: make(-24, []) },
    duet: { S: make(0, [{ beat: 0, symbol: "B" }]), A: make(12, [{ beat: 0, symbol: "B" }]) },
  };
  const n = normalizeScore(raw);
  assert.equal(n.ok, true, "시험곡이 정규화를 통과해야 한다");
  return n.score;
}

test("멜로디 탭에서 가사를 고치면 4부 S·2부 S 소프라노에도 함께 반영된다(코드·알토·테너·베이스는 그대로)", () => {
  const prev = draft();
  const edited = { events: prev.bars[0].events.map((e, i) => (i === 1 ? { ...e, lyric: "아" } : e)), chords: prev.bars[0].chords };
  const next = syncSopranoTwins(prev, setVoiceBar(prev, "melody", 0, edited), "melody");
  assert.equal(next.bars[0].events[1].lyric, "아");
  assert.equal(next.satb.S[0].events[1].lyric, "아");
  assert.equal(next.duet.S[0].events[1].lyric, "아");
  // 손대지 않은 것
  assert.equal(next.satb.A[0].events[1].lyric, "어");
  assert.equal(next.satb.T[0].events[1].lyric, "어");
  assert.equal(next.satb.B[0].events[1].lyric, "어");
  assert.equal(next.satb.S[1].events[0].lyric, "둠");
  // 코드는 각 성부의 것을 그대로 둔다
  assert.deepEqual(next.bars[0].chords, [{ beat: 0, symbol: "B" }]);
  assert.deepEqual(next.satb.S[0].chords, []);
  assert.deepEqual(next.duet.S[0].chords, [{ beat: 0, symbol: "B" }]);
});

test("멜로디 탭에서 반음 올리면(B2→C3) 4부 S·2부 S 도 같은 음이 된다", () => {
  const prev = draft();
  const shifted = patchPitch(prev.bars, 0, 1, (e) => ({ ...e, step: "C", alter: 0, octave: 3, midi: 48 }));
  const next = syncSopranoTwins(prev, { ...prev, bars: shifted }, "melody");
  assert.equal(next.bars[0].events[1].midi, 48);
  assert.equal(next.satb.S[0].events[1].step, "C");
  assert.equal(next.satb.S[0].events[1].octave, 3);
  assert.equal(next.satb.S[0].events[1].midi, 48);
  assert.equal(next.duet.S[0].events[1].midi, 48);
  assert.equal(next.satb.A[0].events[1].midi, 59, "알토는 그대로");
});

test("따로 고쳐 둔 소프라노(S≠멜로디)는 멜로디를 고쳐도 덮어쓰지 않는다", () => {
  const prev = draft();
  // 소프라노만 따로 한 옥타브 내려 둔 상태
  const sEdited = patchPitch(prev.satb.S, 0, 1, (e) => ({ ...e, octave: 1, midi: 35 }));
  const before = { ...prev, satb: { ...prev.satb, S: sEdited } };
  const edited = { events: before.bars[0].events.map((e, i) => (i === 1 ? { ...e, lyric: "아" } : e)), chords: before.bars[0].chords };
  const next = syncSopranoTwins(before, setVoiceBar(before, "melody", 0, edited), "melody");
  assert.equal(next.bars[0].events[1].lyric, "아");
  assert.equal(next.satb.S[0].events[1].lyric, "어", "따로 고친 소프라노는 유지");
  assert.equal(next.satb.S[0].events[1].midi, 35);
  // 2부 S 는 아직 멜로디와 같았으므로 함께 바뀐다
  assert.equal(next.duet.S[0].events[1].lyric, "아");
});

test("소프라노(S) 탭에서 고치면 같았던 1부 멜로디·2부 S 에도 반영된다", () => {
  const prev = draft();
  const sShift = patchPitch(prev.satb.S, 0, 1, (e) => ({ ...e, step: "D", alter: 0, octave: 3, midi: 50 }));
  const before = { ...prev, satb: { ...prev.satb, S: sShift } };
  const next = syncSopranoTwins(prev, before, "S");
  assert.equal(next.satb.S[0].events[1].midi, 50);
  assert.equal(next.bars[0].events[1].midi, 50);
  assert.equal(next.bars[0].events[1].step, "D");
  assert.equal(next.duet.S[0].events[1].midi, 50);
  assert.deepEqual(next.bars[0].chords, [{ beat: 0, symbol: "B" }]);
  assert.equal(next.satb.A[0].events[1].midi, 59);
});

test("쉼표로 바꾸면 세 곳(멜로디·4부 S·2부 S) 모두 쉼표가 된다", () => {
  const prev = draft();
  const edited = { events: prev.bars[0].events.map((e, i) => (i === 1 ? rest(8, 8) : e)), chords: prev.bars[0].chords };
  const next = syncSopranoTwins(prev, setVoiceBar(prev, "melody", 0, edited), "melody");
  assert.ok(next.bars[0].events.every((e) => e.rest), "멜로디 1번 마디에 음이 없어야 한다");
  assert.ok(next.satb.S[0].events.every((e) => e.rest), "4부 소프라노도 쉼표");
  assert.ok(next.duet.S[0].events.every((e) => e.rest), "2부 소프라노도 쉼표");
  assert.equal(next.satb.A[0].events.some((e) => !e.rest), true, "알토는 그대로");
  // 바뀐 게 없는 마디는 sameNoteList 가 참
  assert.equal(sameNoteList(prev.bars[1].events, next.bars[1].events), true);
});

test("setVoiceBar — 2부 듀엣 소프라노(DS)도 정규화해 넣는다", () => {
  const prev = draft();
  const edited = { events: prev.duet.S[0].events.map((e, i) => (i === 1 ? { ...e, lyric: "해" } : e)), chords: prev.duet.S[0].chords };
  const next = setVoiceBar(prev, "DS", 0, edited);
  assert.equal(next.duet.S[0].events[1].lyric, "해");
  assert.equal(next.bars[0].events[1].lyric, "어", "다른 성부는 그대로");
});

test("저장(PUT) 응답 — 보컬·반주 스템(제자리 파일)을 빠뜨리지 않고 파일 목록에 다시 넣는다", () => {
  assert.match(route, /STATIC_KEYS/);
  assert.match(route, /const staticKeys = resultFiles\(job\)\.filter\(\(k\) => \(STATIC_KEYS as string\[\]\)\.includes\(k\)\);/);
  assert.match(route, /allFiles\(job\.id, \[\.\.\.rendered\.files, \.\.\.staticKeys\], job\.title, rev\)/);
});

test("편집기 — 쉬운 악보 고치기 화면(3단계 안내·큰 버튼·이전/다음 마디·되돌리기·저장)", () => {
  assert.match(editor, /data-score-easy/);
  assert.match(editor, /✋ 쉬운 악보 고치기/);
  assert.match(editor, /① 고칠 음표를 누르기/);
  assert.match(editor, /③ \[💾 저장\] 누르기/);
  assert.match(editor, /data-easy-note=/);
  assert.match(editor, /data-easy-up/);
  assert.match(editor, /data-easy-down/);
  assert.match(editor, /▲ 반음 올리기/);
  assert.match(editor, /▼ 반음 내리기/);
  assert.match(editor, /data-easy-oct-up/);
  assert.match(editor, /data-easy-oct-down/);
  assert.match(editor, /data-easy-lyric/);
  assert.match(editor, /data-easy-prev/);
  assert.match(editor, /data-easy-next/);
  assert.match(editor, /data-easy-bar-select/);
  assert.match(editor, /data-easy-undo/);
  assert.match(editor, /data-easy-save/);
  assert.match(editor, /data-score-advanced/);
  // 44px 이상 큰 버튼(쉬운 고치기 핵심 버튼)
  for (const cls of ["min-h-[48px]", "min-h-[52px]", "min-h-[56px]", "min-h-[60px]", "min-h-[44px]", "min-h-[46px]"]) {
    assert.ok(editor.includes(cls), `큰 버튼 class ${cls}`);
  }
  // 되돌리기(history) 구현
  assert.match(editor, /historyRef/);
  assert.match(editor, /function undoLast\(\)/);
  assert.match(editor, /Ctrl\+Z/);
  assert.match(editor, /baselineRef/);
  // 쉬운 편집이 자세히 고치기보다 위에 있다
  assert.ok(editor.indexOf("data-score-easy") < editor.indexOf("data-score-advanced"));
  // 자세히 고치기(기존 기능)는 접었다 펼 수 있는 details 안으로
  assert.match(editor, /<details[^>]*data-score-advanced/);
  // 결과 화면 저장 버튼도 44px 이상
  assert.match(resultView, /min-h-\[48px\]/);
  assert.match(resultView, /data-score-save-doc/);
  assert.match(resultView, /min-h-\[46px\]/);
});
