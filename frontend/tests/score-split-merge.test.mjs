// ✂️ K-AI MUSIC 악보 — 음표 쪼개기 · 합치기 · 같은 음 붙임줄 정리 시험
//   대표님 지시(2027-01-01): "한음정인데 이음줄로 나뉜 것을 4분음표로", "다른 음정 8분음표 두 개를 4분음표 하나로",
//   "그 두 음정도 틀리면 다른 음정으로 고칠 수 있게"(합친 뒤 자동 선택 → ▲▼), "원하는 자리에 음표 생성·없애기"(쉼표↔음표).
//   핵심 불변식: 쪼개기·합치기 모두 한 마디 총 길이(beats*4칸)를 바꾸지 않는다 · 되돌리기(historyRef) 1번 · 4부/2부 소프라노 동기화.
// 실행: node --test tests/score-split-merge.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  DUR_NAME,
  normalizeScore,
  getVoiceBars,
  withNormalizedBar,
  fixTies,
  syncSopranoTwins,
  sameNoteList,
  halfDurOf,
  splitEventAt,
  mergePairAt,
  sameTiePairs,
  sameTieLyricConflicts,
  mergeSameTiePairs,
} from "../src/lib/score/score-model.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const editor = read("../src/components/ScoreEditor.tsx");

const bar = (events, chords = []) => ({ events, chords });
const SHARP = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const ev = (midi, pos, dur, lyric = null, tie = null) => {
  const [step, alter] = SHARP[((midi % 12) + 12) % 12];
  return { rest: false, step, alter, octave: Math.floor(midi / 12) - 1, midi, pos, dur, lyric, tie };
};
const rest = (pos, dur) => ({ rest: true, dur, pos, lyric: null, tie: null });
const total = (b) => b.events.reduce((a, e) => a + e.dur, 0);
const notesOf = (b) => b.events.filter((e) => !e.rest);
const rawScore = (bars, extra = {}) => ({ v: 1, title: "쪼개기 시험", bpm: 100, beats: 4, key: "C", tonic: 0, minor: false, fifths: 0, bars, ...extra });
const norm = (raw) => {
  const n = normalizeScore(raw);
  assert.equal(n.ok, true, "시험 악보가 정규화를 통과해야 한다");
  return n.score;
};
/** 편집기 setBar(renormalize=true) 와 같은 순서: 한 마디 정규화 → (멜로디면) fixTies → 소프라노 twins 동기화 */
function applyEdit(score, bi, events, voice = "melody") {
  const b0 = getVoiceBars(score, voice)[bi];
  let n = withNormalizedBar(score, voice, bi, { events, chords: b0.chords });
  if (voice === "melody") n = { ...n, bars: fixTies(n.bars) };
  else if (n.satb) n = { ...n, satb: { ...n.satb, [voice]: fixTies(n.satb[voice]) } };
  return syncSopranoTwins(score, n, voice);
}

/* ------------------------------------------------------------ 길이 계산 */

test("halfDurOf — 짝수이고 반도 허용 길이(16·12·8·6·4·3·2·1)일 때만 반으로 나눈다", () => {
  assert.equal(halfDurOf(16), 8);
  assert.equal(halfDurOf(12), 6);
  assert.equal(halfDurOf(8), 4);
  assert.equal(halfDurOf(6), 3);
  assert.equal(halfDurOf(4), 2);
  assert.equal(halfDurOf(2), 1);
  assert.equal(halfDurOf(1), null, "16분음표는 더 못 나눈다");
  assert.equal(halfDurOf(3), null, "점8분음표(3칸)는 홀수");
  assert.equal(halfDurOf(5), null);
  assert.equal(halfDurOf(0), null);
  assert.equal(DUR_NAME[4], "4분음표");
  assert.equal(DUR_NAME[2], "8분음표");
});

/* ------------------------------------------------------------ ✂️ 쪼개기 */

test("✂️ 4분음표 쪼개기 — 같은 높이 8분음표 2개, 가사는 앞 음에 남고 뒷음은 빈 가사 · 마디 합 16칸 그대로", () => {
  const score = norm(rawScore([bar([ev(60, 0, 4, "가"), rest(4, 12)])]));
  const before = score.bars[0];
  assert.deepEqual(before.events.map((e) => [e.dur, e.pos]), [[4, 0], [12, 4]]);
  const r = splitEventAt(before.events, 0);
  assert.equal(r.ok, true);
  assert.equal(r.front, 0);
  assert.equal(r.back, 1);
  const next = applyEdit(score, 0, r.events);
  const nb = next.bars[0];
  assert.equal(total(nb), 16, "한 마디 총 길이는 그대로");
  const notes = notesOf(nb);
  assert.equal(notes.length, 2);
  assert.deepEqual(notes.map((e) => e.dur), [2, 2]);
  assert.deepEqual(notes.map((e) => e.pos), [0, 2]);
  assert.deepEqual(notes.map((e) => e.midi), [60, 60]);
  assert.deepEqual(notes.map((e) => e.step), ["C", "C"]);
  assert.deepEqual(notes.map((e) => e.lyric), ["가", null], "가사는 앞 음에 남고 새 뒷음은 빈 가사");
  assert.ok(notes.every((e) => e.tie === null));
  assert.equal(notes[0].type, "eighth");
  assert.equal(nb.events.at(-1).rest, true);
  assert.equal(nb.events.at(-1).dur, 12);
  assert.equal(normalizeScore(next).ok, true, "저장 검증(normalizeScore)도 통과");
});

test("✂️ 2분음표(8칸)를 쪼개면 4분음표 2개 — 뒤에 있던 다른 음의 위치·가사는 그대로", () => {
  const score = norm(rawScore([bar([ev(62, 0, 8, "나"), ev(64, 8, 8, "다")])]));
  const r = splitEventAt(score.bars[0].events, 0);
  assert.equal(r.ok, true);
  const nb = applyEdit(score, 0, r.events).bars[0];
  assert.equal(total(nb), 16);
  const notes = notesOf(nb);
  assert.deepEqual(notes.map((e) => [e.midi, e.dur, e.pos, e.lyric]), [
    [62, 4, 0, "나"],
    [62, 4, 4, null],
    [64, 8, 8, "다"],
  ]);
});

test("✂️ 나눌 수 있는 길이(16·12·8·6·4·2)는 모두 반으로 나뉘고 합은 그대로 · 1·3은 거절", () => {
  for (const d of [16, 12, 8, 6, 4, 2]) {
    const score = norm(rawScore([bar([ev(60, 0, d, "아"), rest(d, 16 - d)])]));
    const r = splitEventAt(score.bars[0].events, 0);
    assert.equal(r.ok, true, `dur ${d} 은 나뉘어야 한다`);
    const nb = applyEdit(score, 0, r.events).bars[0];
    assert.equal(total(nb), 16, `dur ${d} 쪼갠 뒤에도 마디 합 16칸`);
    const notes = notesOf(nb);
    assert.equal(notes.length, 2);
    assert.deepEqual(notes.map((e) => e.dur), [d / 2, d / 2]);
    assert.deepEqual(notes.map((e) => e.lyric), ["아", null]);
  }
  for (const d of [1, 3]) {
    const score = norm(rawScore([bar([ev(60, 0, d, "아"), rest(d, 16 - d)])]));
    const r = splitEventAt(score.bars[0].events, 0);
    assert.deepEqual(r, { ok: false, code: "bad_dur" }, `dur ${d} 은 못 나눈다`);
  }
});

test("✂️ 쉼표·없는 음표는 쪼갤 수 없다(이유 코드) · 원래 배열은 건드리지 않는다(되돌리기 근거)", () => {
  const score = norm(rawScore([bar([ev(60, 0, 4, "가"), rest(4, 12)])]));
  const events = score.bars[0].events;
  const snap = JSON.parse(JSON.stringify(events));
  assert.deepEqual(splitEventAt(events, 1), { ok: false, code: "rest" });
  assert.deepEqual(splitEventAt(events, 99), { ok: false, code: "no_event" });
  const r = splitEventAt(events, 0);
  assert.equal(r.ok, true);
  assert.notEqual(r.events, events);
  assert.deepEqual(JSON.parse(JSON.stringify(events)), snap, "원본 events 는 그대로");
});

test("✂️ 붙임줄(start) 음을 쪼개면 앞 start·뒤 continue 로 두 붤이 이어져 소리가 그대로다", () => {
  const score = norm(rawScore([bar([ev(60, 0, 8, "어", "start"), ev(60, 8, 8, null, "stop")])]));
  assert.deepEqual(score.bars[0].events.map((e) => e.tie), ["start", "stop"]);
  const r = splitEventAt(score.bars[0].events, 0);
  assert.equal(r.ok, true);
  const nb = applyEdit(score, 0, r.events).bars[0];
  assert.equal(total(nb), 16);
  assert.deepEqual(nb.events.map((e) => [e.dur, e.tie]), [[4, "start"], [4, "continue"], [8, "stop"]]);
  assert.deepEqual(nb.events.map((e) => e.lyric), ["어", null, null]);
  // 붙임줄의 끝(stop)을 쪼개면 앞 continue·뒤 stop
  const r2 = splitEventAt(score.bars[0].events, 1);
  assert.equal(r2.ok, true);
  const nb2 = applyEdit(score, 0, r2.events).bars[0];
  assert.deepEqual(nb2.events.map((e) => [e.dur, e.tie]), [[8, "start"], [4, "continue"], [4, "stop"]]);
  assert.equal(normalizeScore(applyEdit(score, 0, r2.events)).ok, true);
});

/* ------------------------------------------------------------ 🔗 합치기 */

test("🔗 ◀ 앞 음으로 합치기 — 다른 높이 8분음표 두 개 → 4분음표 하나, 앞 음 높이·가사 유지 · 버린 가사 알림", () => {
  const score = norm(rawScore([bar([ev(59, 0, 2, "가"), ev(62, 2, 2, "나"), rest(4, 12)])]));
  const b = score.bars[0];
  const r = mergePairAt(b.events, 0, "a");
  assert.equal(r.ok, true);
  assert.equal(r.index, 0);
  assert.equal(r.droppedLyric, "나", "두 가사가 달라 뒤 가사가 지워졌다고 알린다");
  const next = applyEdit(score, 0, r.events);
  const nb = next.bars[0];
  assert.equal(total(nb), 16, "한 마디 총 길이는 그대로");
  const notes = notesOf(nb);
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].midi, notes[0].step, notes[0].dur, notes[0].lyric, notes[0].pos], [59, "B", 4, "가", 0]);
  assert.equal(notes[0].type, "quarter");
  assert.equal(notes[0].dots, 0);
  assert.equal(nb.events.at(-1).rest, true);
  assert.equal(nb.events.at(-1).dur, 12);
  assert.equal(normalizeScore(next).ok, true);
});

test("🔗 뒤 음으로 합치기 ▶ — 뒤 음 높이·가사로 4분음표 하나 · 앞 가사는 지워졌다고 알림", () => {
  const score = norm(rawScore([bar([ev(59, 0, 2, "가"), ev(62, 2, 2, "나"), rest(4, 12)])]));
  const r = mergePairAt(score.bars[0].events, 0, "b");
  assert.equal(r.ok, true);
  assert.equal(r.droppedLyric, "가");
  const nb = applyEdit(score, 0, r.events).bars[0];
  assert.equal(total(nb), 16);
  const notes = notesOf(nb);
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].midi, notes[0].step, notes[0].dur, notes[0].lyric, notes[0].pos], [62, "D", 4, "나", 0]);
  assert.equal(notes[0].type, "quarter");
});

test("🔗 한쪽 가사가 비어 있으면 다른 쪽 가사를 살린다 · 같은 가사면 알림 없음", () => {
  const score = norm(rawScore([bar([ev(59, 0, 2, null), ev(62, 2, 2, "나"), rest(4, 12)])]));
  const r = mergePairAt(score.bars[0].events, 0, "a");
  assert.equal(r.ok, true);
  assert.equal(r.events[0].lyric, "나", "앞 가사가 비었으면 뒤 가사를 살린다");
  assert.equal(r.droppedLyric, null);
  const same = norm(rawScore([bar([ev(59, 0, 2, "라"), ev(62, 2, 2, "라"), rest(4, 12)])]));
  const r2 = mergePairAt(same.bars[0].events, 0, "b");
  assert.equal(r2.ok, true);
  assert.equal(r2.events[0].lyric, "라");
  assert.equal(r2.droppedLyric, null);
});

test("🔗 같은 높이 붙임줄 두 음 → 한 음표, 붙임줄 표시 제거 · 저장 검증 통과", () => {
  const score = norm(rawScore([bar([ev(60, 0, 8, "어", "start"), ev(60, 8, 8, null, "stop")])]));
  assert.deepEqual(score.bars[0].events.map((e) => e.tie), ["start", "stop"]);
  const r = mergePairAt(score.bars[0].events, 0, "a");
  assert.equal(r.ok, true);
  const next = applyEdit(score, 0, r.events);
  const nb = next.bars[0];
  assert.equal(total(nb), 16);
  assert.equal(nb.events.length, 1);
  assert.deepEqual([nb.events[0].dur, nb.events[0].lyric, nb.events[0].tie, nb.events[0].type], [16, "어", null, "whole"]);
  assert.equal(normalizeScore(next).ok, true);
  // 가사가 뒤(stop) 쪽에만 있어도 합친 음에 남는다
  const tailLyric = norm(rawScore([bar([ev(60, 0, 8, null, "start"), ev(60, 8, 8, "어", "stop")])]));
  const r2 = mergePairAt(tailLyric.bars[0].events, 0, "a");
  assert.equal(r2.ok, true);
  assert.equal(r2.events[0].lyric, "어");
});

test("🔗 높이가 다른 이음줄(8분음표 두 개) → 합치면 이음줄 표시가 사라진다", () => {
  // 원본 초안에 높이가 다른 붙임줄 표시가 남아 있어도 합치면 정리된다
  const raw = [ev(59, 0, 8, "가", "start"), ev(62, 8, 8, "나", "stop")];
  const r = mergePairAt(raw, 0, "a");
  assert.equal(r.ok, true);
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].dur, 16);
  assert.equal(r.events[0].tie, null);
  assert.equal(r.events[0].midi, 59);
  assert.equal(r.droppedLyric, "나");
  assert.deepEqual(raw.map((e) => e.tie), ["start", "stop"], "원본 배열은 그대로");
  // 실제 악보(정규화 뒤)에서도 두 8분음표가 음표 하나가 된다
  const score = norm(rawScore([bar([ev(59, 0, 8, "가"), ev(62, 8, 8, "나")])]));
  const r2 = mergePairAt(score.bars[0].events, 0, "a");
  assert.equal(r2.ok, true);
  const nb = applyEdit(score, 0, r2.events).bars[0];
  assert.deepEqual(nb.events.map((e) => [e.dur, e.midi, e.tie]), [[16, 59, null]]);
  assert.equal(normalizeScore(applyEdit(score, 0, r2.events)).ok, true);
});

test("🔗 4+4=8(2분)·4+2=6(점4분)·8+4=12(점2분)·2+1=3(점8분) 도 하나로 합쳐진다", () => {
  const cases = [
    [4, 4, 8, "half", 0],
    [4, 2, 6, "quarter", 1],
    [8, 4, 12, "half", 1],
    [2, 1, 3, "eighth", 1],
  ];
  for (const [a, b, sum, type, dots] of cases) {
    const score = norm(rawScore([bar([ev(60, 0, a, "가"), ev(64, a, b, "나"), rest(a + b, 16 - a - b)])]));
    const r = mergePairAt(score.bars[0].events, 0, "a");
    assert.equal(r.ok, true, `${a}+${b}`);
    const nb = applyEdit(score, 0, r.events).bars[0];
    assert.equal(total(nb), 16);
    const notes = notesOf(nb);
    assert.equal(notes.length, 1, `${a}+${b} → 한 음`);
    assert.deepEqual([notes[0].dur, notes[0].type, notes[0].dots], [sum, type, dots], `${a}+${b}`);
  }
});

test("🔗 합칠 수 없는 경우 — 쉼표·길이 합이 음표가 아닐 때·이웃 없음", () => {
  const score = norm(rawScore([bar([ev(60, 0, 4, "가"), ev(64, 4, 1, "나"), rest(5, 11)])]));
  const events = score.bars[0].events;
  assert.deepEqual([events[0].dur, events[1].dur, events[2].rest], [4, 1, true]);
  assert.deepEqual(mergePairAt(events, 0, "a"), { ok: false, code: "bad_sum" }, "4+1=5칸은 음표 길이가 아니다");
  assert.deepEqual(mergePairAt(events, 1, "b"), { ok: false, code: "rest" }, "뒤가 쉼표");
  assert.deepEqual(mergePairAt(events, 2, "a"), { ok: false, code: "rest" });
  assert.deepEqual(mergePairAt(events, 99, "a"), { ok: false, code: "no_pair" });
  assert.deepEqual(mergePairAt(events, -1, "a"), { ok: false, code: "no_pair" }, "마디 첫 음의 앞(편집기의 ◀ 앞 음으로)");
});

test("🔁 쪼갠 뒤 앞 음으로 다시 합치면 원래 음표 그대로(왕복) · 마디 합 불변", () => {
  const score = norm(rawScore([bar([ev(66, 0, 4, "미"), rest(4, 12)])]));
  const orig = score.bars[0].events[0];
  const s = splitEventAt(score.bars[0].events, 0);
  assert.equal(s.ok, true);
  const mid = applyEdit(score, 0, s.events).bars[0];
  assert.equal(total(mid), 16);
  const m = mergePairAt(mid.events, 0, "a");
  assert.equal(m.ok, true);
  assert.equal(m.droppedLyric, null);
  const back = applyEdit(score, 0, m.events).bars[0];
  assert.equal(total(back), 16);
  assert.deepEqual(back.events[0], orig, "쪼갰다가 합치면 처음 음표와 같다");
});

/* ------------------------------------------------------------ ♩ 같은 음 붙임줄 정리 */

test("♩ 같은 음 붙임줄 정리 — 4+4 쌍을 8칸 한 음으로, 그 마디 다른 음은 그대로", () => {
  const score = norm(rawScore([bar([ev(60, 0, 2, "라", "start"), ev(60, 2, 2, null, "stop"), ev(64, 4, 4, "다"), rest(8, 8)])]));
  const events = score.bars[0].events;
  assert.deepEqual(events.map((e) => [e.rest, e.dur, e.tie]), [[false, 2, "start"], [false, 2, "stop"], [false, 4, null], [true, 8, null]]);
  assert.deepEqual(sameTiePairs(events).map((p) => [p.index, p.dur]), [[0, 4]]);
  const r = mergeSameTiePairs(events);
  assert.equal(r.count, 1);
  assert.equal(r.firstIndex, 0);
  const nb = applyEdit(score, 0, r.events).bars[0];
  assert.equal(total(nb), 16);
  assert.deepEqual(nb.events.map((e) => [e.rest, e.dur, e.midi ?? null, e.lyric, e.tie]), [
    [false, 4, 60, "라", null],
    [false, 4, 64, "다", null],
    [true, 8, null, null, null],
  ]);
  assert.equal(normalizeScore(applyEdit(score, 0, r.events)).ok, true);
});

test("♩ 같은 음 붙임줄 정리 — 3/4 한 마디의 붙임줄 3음(4+4+4)을 12칸 한 음으로(점2분음표)", () => {
  const score = norm(rawScore([bar([ev(60, 0, 4, "라", "start"), ev(60, 4, 4, null, "continue"), ev(60, 8, 4, null, "stop")])], { beats: 3 }));
  const events = score.bars[0].events;
  assert.deepEqual(events.map((e) => [e.dur, e.tie]), [[4, "start"], [4, "continue"], [4, "stop"]]);
  assert.equal(sameTiePairs(events).length, 2);
  const r = mergeSameTiePairs(events);
  assert.equal(r.count, 2);
  assert.equal(r.firstIndex, 0);
  const next = applyEdit(score, 0, r.events);
  const nb = next.bars[0];
  assert.equal(total(nb), 12);
  assert.equal(nb.events.length, 1);
  assert.deepEqual([nb.events[0].dur, nb.events[0].midi, nb.events[0].lyric, nb.events[0].tie, nb.events[0].type, nb.events[0].dots], [12, 60, "라", null, "half", 1]);
  assert.equal(normalizeScore(next).ok, true);
});

test("♩ 가사가 서로 다른 같은 높이 붙임줄은 자동으로 합치지 않는다(가사를 말없이 지우지 않게) — ⚠️ 충돌로 알린다", () => {
  // 클로드 최종 검증 필수 1건: [C4 8분 '어' start, C4 8분 '둠' stop] 을 버튼 한 번에 합치면 '둠' 이 안내 없이 사라졌다
  const events = [ev(60, 0, 2, "어", "start"), ev(60, 2, 2, "둠", "stop")];
  assert.deepEqual(sameTiePairs(events), [], "가사가 둘 다 있고 다르면 붙임줄 정리 대상에서 빠진다");
  assert.deepEqual(sameTieLyricConflicts(events), [0], "몇 번째 음 자리인지 알려 준다");
  const r = mergeSameTiePairs(events);
  assert.equal(r.count, 0);
  assert.deepEqual(r.events.map((e) => [e.lyric, e.dur]), [["어", 2], ["둠", 2]], "가사가 그대로 남는다");
  assert.equal(r.firstIndex, null);
  // 그래도 사람이 직접 고르면(◀ 앞 음으로 합치기) 합쳐지고 지운 가사를 안내한다
  const man = mergePairAt(events, 0, "a");
  assert.equal(man.ok, true);
  assert.equal(man.droppedLyric, "둠");
  // 가사가 한쪽만 있거나 같은 가사면 종전처럼 자동으로 정리한다
  const oneSide = [ev(60, 0, 2, "어", "start"), ev(60, 2, 2, null, "stop")];
  assert.equal(sameTieLyricConflicts(oneSide).length, 0);
  assert.equal(mergeSameTiePairs(oneSide).count, 1);
  const sameLyric = [ev(60, 0, 2, "어", "start"), ev(60, 2, 2, "어", "stop")];
  assert.equal(sameTieLyricConflicts(sameLyric).length, 0);
  assert.equal(mergeSameTiePairs(sameLyric).count, 1);
  // 가사가 둘로 나뉜 3음 연속(가·빈가사·나): 앞의 두 음만 합치고 '나' 는 남긴다(그 뒤 두 음은 가사가 달라 더 안 합침)
  const three = [ev(60, 0, 4, "가", "start"), ev(60, 4, 4, null, "continue"), ev(60, 8, 4, "나", "stop")];
  const first = mergeSameTiePairs(three);
  assert.equal(first.count, 1, "가·빈가사 쌍만 합친다");
  assert.deepEqual(first.events.map((e) => [e.dur, e.lyric, e.tie]), [[8, "가", "start"], [4, "나", "stop"]]);
  assert.deepEqual(sameTieLyricConflicts(first.events), [0], "남은 두 음은 가사가 달라 ⚠️ 충돌로 알린다");
  // 그 합친 8칸과 '나' 도 사람이 직접 고르면(◀ 앞 음으로) 합칠 수 있고 지워지는 가사를 안내한다
  const man2 = mergePairAt(first.events, 0, "a");
  assert.equal(man2.ok, true);
  assert.equal(man2.droppedLyric, "나");
});

test("♩ 같은 음 붙임줄 정리 — 높이가 다른 이음줄은 자동으로 합치지 않는다(사람이 ◀▶ 로 고른 것만)", () => {
  const events = [ev(59, 0, 8, "가", "start"), ev(62, 8, 8, "나", "stop")];
  assert.deepEqual(sameTiePairs(events), []);
  const r = mergeSameTiePairs(events);
  assert.equal(r.count, 0);
  assert.deepEqual(r.events, events);
  assert.equal(r.firstIndex, null);
  // 같은 높이 붙임줄과 섞여 있으면 같은 높이 쌍만 정리하고 다른 높이 이음줄 표시는 그대로 둔다
  const mixed = [ev(60, 0, 2, "라", "start"), ev(60, 2, 2, null, "stop"), ev(59, 4, 8, "가", "start"), ev(62, 12, 2, "나", "stop")];
  const r2 = mergeSameTiePairs(mixed);
  assert.equal(r2.count, 1);
  assert.deepEqual(r2.events.map((e) => [e.dur, e.midi]), [[4, 60], [8, 59], [2, 62]]);
  assert.equal(r2.events[1].tie, "start", "높이가 다른 이음줄 표시는 건드리지 않는다");
  assert.equal(r2.events[2].tie, "stop");
});

/* ------------------------------------------------------------ 4부·2부 소프라노 동기화 */

function showScore() {
  const melody = [
    bar([ev(60, 0, 4, "가"), ev(62, 4, 2, "나"), ev(64, 6, 2, "다"), rest(8, 8)]),
    bar([ev(65, 0, 16, "라")]),
  ];
  const mkRest = () => [bar([rest(0, 16)]), bar([rest(0, 16)])];
  const copy = () => melody.map((b) => bar(b.events.map((e) => ({ ...e })), []));
  return norm({
    ...rawScore(melody),
    satb: { S: copy(), A: mkRest(), T: mkRest(), B: mkRest() },
    duet: { S: melody.map((b) => bar(b.events.map((e) => ({ ...e })), [{ beat: 0, symbol: "C" }])), A: mkRest() },
  });
}

test("멜로디에서 8분음표 합치기 → 4부 S·2부 S 에도 함께 반영(알토·테너·베이스·코드는 그대로)", () => {
  const prev = showScore();
  // 1번 마디: [C4 4 '가', D4 2 '나', E4 2 '다', 쉼표 8] → 2번째·3번째(8분음표 두 개)를 뒤 음 높이(E4)로 합친다
  const r = mergePairAt(prev.bars[0].events, 1, "b");
  assert.equal(r.ok, true);
  assert.equal(r.index, 1);
  const next = applyEdit(prev, 0, r.events);
  const expect = [[false, 4, 60, "가"], [false, 4, 64, "다"], [true, 8, null, null]];
  for (const [name, arr] of [["melody", next.bars[0].events], ["satb.S", next.satb.S[0].events], ["duet.S", next.duet.S[0].events]]) {
    assert.deepEqual(arr.map((e) => [e.rest, e.dur, e.midi ?? null, e.lyric]), expect, name);
    assert.equal(arr.reduce((a, e) => a + e.dur, 0), 16, `${name} 마디 합 16칸`);
  }
  assert.deepEqual(next.duet.S[0].chords, [{ beat: 0, symbol: "C" }], "2부 S 코드는 그대로");
  assert.ok(next.satb.A[0].events.every((e) => e.rest), "알토는 그대로");
  assert.ok(next.satb.T[0].events.every((e) => e.rest), "테너는 그대로");
  assert.ok(next.satb.B[0].events.every((e) => e.rest), "베이스는 그대로");
  assert.equal(sameNoteList(next.bars[1].events, prev.bars[1].events), true, "손대지 않은 마디는 그대로");
  assert.equal(normalizeScore(next).ok, true);
});

test("멜로디에서 4분음표 쪼개기 → 4부 S·2부 S 에도 두 음으로 반영 · 따로 고친 소프라노는 보존", () => {
  const prev = showScore();
  const r = splitEventAt(prev.bars[0].events, 0); // C4 4분음표 → 8분음표 2개
  assert.equal(r.ok, true);
  const next = applyEdit(prev, 0, r.events);
  for (const [name, arr] of [["melody", next.bars[0].events], ["satb.S", next.satb.S[0].events], ["duet.S", next.duet.S[0].events]]) {
    assert.deepEqual(arr.slice(0, 4).map((e) => [e.dur, e.midi, e.lyric]), [[2, 60, "가"], [2, 60, null], [2, 62, "나"], [2, 64, "다"]], name);
    assert.equal(arr.reduce((a, e) => a + e.dur, 0), 16, `${name} 마디 합 16칸`);
  }
  // 소프라노를 따로 고쳐 둔 경우(가사 '타')에는 멜로디를 쪼개도 소프라노를 덮어쓰지 않는다
  const edited = {
    ...prev,
    satb: { ...prev.satb, S: prev.satb.S.map((b, bi) => (bi === 0 ? { ...b, events: b.events.map((e, i) => (i === 0 ? { ...e, lyric: "타" } : e)) } : b)) },
  };
  const next2 = applyEdit(edited, 0, r.events);
  assert.equal(next2.bars[0].events[0].dur, 2);
  assert.equal(next2.bars[0].events[0].lyric, "가");
  assert.equal(next2.satb.S[0].events[0].dur, 4, "따로 고친 소프라노는 덮어쓰지 않는다");
  assert.equal(next2.satb.S[0].events[0].lyric, "타");
  assert.equal(next2.duet.S[0].events[0].dur, 2, "멜로디와 같았던 2부 S 는 함께 바뀐다");
});

test("소프라노(S) 탭에서 합치면 같았던 1부 멜로디·2부 S 도 하나로 바뀐다", () => {
  const prev = showScore();
  const r = mergePairAt(prev.satb.S[0].events, 1, "a");
  assert.equal(r.ok, true);
  const next = applyEdit(prev, 0, r.events, "S");
  for (const [name, arr] of [["melody", next.bars[0].events], ["satb.S", next.satb.S[0].events], ["duet.S", next.duet.S[0].events]]) {
    assert.deepEqual(arr.slice(0, 3).map((e) => [e.dur, e.midi ?? null, e.lyric || null]), [[4, 60, "가"], [4, 62, "나"], [8, null, null]], name);
  }
  assert.equal(next.bars[0].events.reduce((a, e) => a + e.dur, 0), 16);
});

/* ------------------------------------------------------------ 편집기 화면·연결(소스 검사) */

test("편집기 — ✂️ 쪼개기·🔗 합치기·♩ 붙임줄 정리 버튼이 쉬운 고치기 안에 큰 버튼으로 있다", () => {
  assert.match(editor, /data-easy-len/);
  assert.match(editor, /data-easy-split/);
  assert.match(editor, /✂️ 반으로 쪼개기/);
  assert.match(editor, /data-easy-merge-prev/);
  assert.match(editor, /data-easy-merge-next/);
  assert.match(editor, /◀ 앞 음으로 합치기/);
  assert.match(editor, /뒤 음으로 합치기 ▶/);
  assert.match(editor, /data-easy-tie-clean/);
  assert.match(editor, /♩ 같은 음 붙임줄 정리/);
  assert.match(editor, /data-easy-merge-why/);
  assert.match(editor, /data-easy-split-why/);
  // 큰 버튼(48~56px) — 쪼개기 52px, 합치기 56px, 붙임줄 정리 48px
  assert.match(editor, /className="mt-1\.5 min-h-\[52px\] w-full rounded-2xl[^"]*"\n\s+onClick=\{easySplit\}/);
  assert.match(editor, /className="min-h-\[56px\] rounded-2xl[^"]*"\n\s+onClick=\{\(\) => easyMerge\("prev"\)\}/);
  assert.match(editor, /className="min-h-\[56px\] rounded-2xl[^"]*"\n\s+onClick=\{\(\) => easyMerge\("next"\)\}/);
  assert.match(editor, /className="mt-1\.5 min-h-\[48px\] w-full rounded-2xl[^"]*"\n\s+onClick=\{easyCleanTies\}/);
  // 쉬운 고치기(data-score-easy) 안, 자세히 고치기(data-score-advanced) 보다 위
  const a = editor.indexOf("data-easy-len");
  assert.ok(a > editor.indexOf("data-score-easy"));
  assert.ok(a < editor.indexOf("data-score-advanced"));
});

test("편집기 — 쪼개기·합치기는 모델 함수 → setBar(정규화·fixTies·소프라노 동기화·되돌리기)를 거친다", () => {
  assert.match(editor, /const r = splitEventAt\(bar\.events, ei\);/);
  assert.match(editor, /const r = mergePairAt\(bar\.events, pairStart, keep\);/);
  assert.match(editor, /const r = mergeSameTiePairs\(bar\.events\);/);
  // setBar(bi, …, true) → remember() 로 되돌리기 25단계에 들어가고, fixTies·syncSopranoTwins 가 뒤따른다
  // (setBar 는 넣었으면 true — 부른 쪽은 true 일 때만 선택·안내문을 바꾼다: 클로드 권장 반영)
  const hits = editor.match(/if \(!setBar\(bi, \{ events: r\.events, chords: bar\.chords \}, true\)\) return;/g) ?? [];
  assert.equal(hits.length, 3, "쪼갰기·합치기·붙임줄 정리 모두 setBar(renormalize=true) 성공일 때만 이어서 안내");
  assert.match(editor, /const setBar = \(bi: number, bar: ScoreBar, renormalize = true, undoKey = ""\): boolean => \{/);
  assert.match(editor, /const toggleRest = \(bi: number, ei: number\): boolean => \{/);
  // 되돌리기·저장 중 편집 잠금 가드
  assert.match(editor, /function easySplit\(\) \{\n    if \(locked \|\| !selected \|\| !selEv\) return;/);
  assert.match(editor, /function easyMerge\(side: "prev" \| "next"\) \{\n    if \(locked \|\| !selected \|\| !selEv\) return;/);
  assert.match(editor, /function easyCleanTies\(\) \{\n    if \(locked\) return;/);
  // 버튼은 가능할 때만 켜진다
  assert.match(editor, /disabled=\{!splitTry \|\| !splitTry\.ok\}/);
  assert.match(editor, /disabled=\{!mergePrevTry \|\| !mergePrevTry\.ok\}/);
  assert.match(editor, /disabled=\{!mergeNextTry \|\| !mergeNextTry\.ok\}/);
  // 붙임줄 정리 버튼은 같은 높이 붙임줄 쌍이 있을 때만 보인다
  assert.match(editor, /\{tieCleanInfo\.count > 0 \? \(/);
});

test("편집기 — 합치면 합친 음표를 자동 선택(바로 ▲▼), 쪼개면 앞 음 선택 유지 · 되돌리기로 자리가 사라지면 선택 해제", () => {
  assert.match(editor, /setSelected\(\{ bi, ei: r\.index \}\);\n\s+markFlash\(bi, r\.index\);/);
  assert.match(editor, /setSelected\(\{ bi, ei: r\.front \}\);\n\s+markFlash\(bi, r\.front\);/);
  // 되돌리기 뒤 골라 둔 자리: 되돌리기 기록에 그때 고른 음표를 함께 저장해 되돌린다
  assert.match(editor, /historyRef = useRef<\{ score: ScoreJson; octaveUsed: -1 \| 0 \| 1; selected: \{ bi: number; ei: number \} \| null \}\[\]>\(\[\]\)/);
  assert.match(editor, /historyRef\.current = \[\.\.\.historyRef\.current\.slice\(-24\), \{ score, octaveUsed, selected \}\]/);
  assert.match(editor, /const want = last\.selected;/);
  // 같은 높이 붙임줄이지만 가사가 둘로 나뉜 자리는 자동으로 합치지 않고 ⚠️ 로 알린다
  assert.match(editor, /const tieConflicts = sameTieLyricConflicts\(easyEvents\);/);
  assert.match(editor, /data-easy-tie-lyric-warn/);
  assert.match(editor, /붙임줄인데 가사가 둘로 나뉜 곳이 \{tieConflicts\.length\}곳 있어요/);
  // 쉼표로 바꾸면 선택 초기화(직전 클로드 권장 반영)
  assert.match(editor, /setSelected\(null\);\n\s+setMsg\(`\$\{easySafeBar \+ 1\}번 마디 \$\{ei \+ 1\}번째 음을 쉼표로 바꿨어요/);
  // 합친 뒤 안내 문구에 음정 고치기 안내가 들어간다
  assert.match(editor, /▲ 반음 올리기·▼ 반음 내리기로 음정을 바로 고치세요/);
  // 되돌린 뒤에도 되돌리기 버튼 표시(undoCount) 그대로
  assert.match(editor, /↩ 방금 한 수정 되돌리기/);
});
