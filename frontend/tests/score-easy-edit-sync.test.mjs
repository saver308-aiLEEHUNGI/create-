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
const server = read("../src/lib/score/score-server.ts");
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

/* ------------------------------------------------------------ 클로드 1차 검증(필수 3건) 뒤 추가 시험 */

test("마디를 넘는 붙임줄 음을 반음 올려도 4부 S 의 붙임줄이 유지된다", () => {
  const raw = {
    v: 1, title: "붙임줄 시험", bpm: 100, beats: 4, key: "B", tonic: 11, minor: false, fifths: 5,
    bars: [
      bar([rest(0, 8), { ...ev(47, 8, 8, "어"), tie: "start" }], [{ beat: 0, symbol: "B" }]),
      bar([{ ...ev(47, 0, 8, "둠"), tie: "stop" }, rest(8, 8)], [{ beat: 0, symbol: "F#" }]),
    ],
    satb: {
      S: [
        bar([rest(0, 8), { ...ev(47, 8, 8, "어"), tie: "start" }], []),
        bar([{ ...ev(47, 0, 8, "둠"), tie: "stop" }, rest(8, 8)], []),
      ],
      A: [bar([rest(0, 16)], []), bar([rest(0, 16)], [])],
      T: [bar([rest(0, 16)], []), bar([rest(0, 16)], [])],
      B: [bar([rest(0, 16)], []), bar([rest(0, 16)], [])],
    },
  };
  const n = normalizeScore(raw);
  assert.equal(n.ok, true);
  const prev = n.score;
  assert.equal(prev.satb.S[0].events[1].tie, "start");
  assert.equal(prev.satb.S[1].events[0].tie, "stop");
  const shifted = patchPitch(prev.bars, 0, 1, (e) => ({ ...e, step: "C", alter: 0, octave: 3, midi: 48 }));
  assert.equal(shifted[1].events[0].midi, 48, "붙임줄로 이어진 다음 마디 음도 함께 올라간다");
  const next = syncSopranoTwins(prev, { ...prev, bars: shifted }, "melody");
  assert.equal(next.satb.S[0].events[1].midi, 48);
  assert.equal(next.satb.S[1].events[0].midi, 48);
  assert.equal(next.satb.S[0].events[1].tie, "start", "붙임줄이 끊기지 않는다");
  assert.equal(next.satb.S[1].events[0].tie, "stop", "붙임줄이 끊기지 않는다");
  assert.equal(next.satb.A[0].events[0].rest, true);
});

test("가사 입력 중 공백이 있어도 소프라노가 멜로디와 함께 바뀐다 ('아' → '아 ' → '아 멘')", () => {
  let prev = draft();
  for (const txt of ["아", "아 ", "아 멘"]) {
    const next = { ...prev, bars: prev.bars.slice() };
    next.bars[0] = { events: prev.bars[0].events.map((e, i) => (i === 1 ? { ...e, lyric: txt } : e)), chords: prev.bars[0].chords };
    const out = syncSopranoTwins(prev, next, "melody");
    assert.equal(out.bars[0].events[1].lyric, txt);
    assert.equal(out.satb.S[0].events[1].lyric, txt, `입력 "${txt}" 중 소프라노도 같아야 한다`);
    assert.equal(out.duet.S[0].events[1].lyric, txt);
    prev = out;
  }
});

test("되돌리기가 옥타브 버튼 상태(octaveUsed)까지 함께 되돌린다 — 옥타브 +1 → 되돌리기 → 다시 +1 이 정확히 한 번만 올라간다", () => {
  assert.match(editor, /historyRef = useRef<\{ score: ScoreJson; octaveUsed: -1 \| 0 \| 1; selected: \{ bi: number; ei: number \} \| null \}\[\]>\(\[\]\)/);
  assert.match(editor, /historyRef\.current = \[\.\.\.historyRef\.current\.slice\(-24\), \{ score, octaveUsed, selected \}\]/);
  assert.match(editor, /setOctaveUsed\(last\.octaveUsed\)/);
  assert.match(editor, /const delta = target - octaveUsed;/);
});

test("저장 중에는 편집을 잠근다 — fieldset disabled + 함수 가드 + 안내 문구", () => {
  assert.match(editor, /const locked = saving \|\| reverting;/);
  assert.match(editor, /<fieldset disabled=\{locked\} className="m-0 min-w-0 border-0 p-0">/);
  assert.match(editor, /<fieldset disabled=\{locked\} className="m-0 min-w-0 border-0 px-1 pb-1">/);
  assert.match(editor, /data-score-locked-note/);
  assert.match(editor, /저장하는 동안에는 잠시 고칠 수 없어요/);
  assert.match(editor, /function undoLast\(\) \{\n    if \(locked\) return;/);
  assert.match(editor, /const setBar = \(bi: number, bar: ScoreBar, renormalize = true, undoKey = ""\): boolean => \{\n    if \(locked\) return false;/);
  assert.match(editor, /const editPitch = \(bi: number, ei: number, fn: \(ev: ScoreEvent\) => ScoreEvent\) => \{\n    if \(locked\) return;/);
  assert.match(editor, /const applyOctave = \(target: -1 \| 0 \| 1\) => \{\n    if \(locked \|\| !score\) return;/);
});

test("가사 한 번 입력은 되돌리기 1번으로 묶는다 — undoKeyRef 로 같은 칸 연속 타이핑을 합친다", () => {
  assert.match(editor, /undoKeyRef/);
  assert.match(editor, /if \(key && key === undoKeyRef\.current\) return;/);
  assert.match(editor, /`lyric:\$\{voice\}:\$\{selected\.bi\}:\$\{selected\.ei\}`/);
});

test("소프라노와 멜로디가 다르면(전역 옥타브 뒤 등) 안내를 띄운다 — twinsSynced", () => {
  assert.match(editor, /const twinsSynced = useMemo/);
  assert.match(editor, /data-easy-sync-note="same"/);
  assert.match(editor, /data-easy-sync-note="diff"/);
  assert.match(editor, /자동 반영되지 않아요/);
});

test("큰 악보 저장 — 실패한 렌더가 올린 파일을 정리하고, 웹 대기 45초(실측 렌더 21초) 유지", () => {
  assert.match(route, /await deleteRevision\(job\.id, rev\)\.catch\(\(\) => \{\}\);/);
  assert.match(server, /AbortSignal\.timeout\(45_000\)/);
});
