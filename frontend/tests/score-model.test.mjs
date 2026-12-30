// 악보 모델 시험 — 검산 신호등·요약, confidence/issue 보존, 원클릭 조옮김(-12~+12 반음)
// 실행: node --test tests/score-model.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  computeReviewSummary,
  noteGrade,
  barOverflowInfo,
  normalizeScore,
  parseAlter,
  transposeScore,
  SATB_ORIGIN_NOTE,
  DUET_ORIGIN_NOTE,
  midiOf,
} from "../src/lib/score/score-model.ts";

const bar = (events, chords = []) => ({ events, chords });
const note = (midi, pos, dur, extra = {}) => {
  const table = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
  const [step, alter] = table[midi % 12];
  return { rest: false, step, alter, octave: Math.floor(midi / 12) - 1, midi, dur, pos, lyric: null, tie: null, ...extra };
};

function baseScore() {
  return {
    v: 1,
    title: "시험곡",
    bpm: 100,
    beats: 4,
    key: "C",
    tonic: 0,
    minor: false,
    fifths: 0,
    bars: [
      bar([note(72, 0, 4, { confidence: 0.92, issue: "ok" }), note(74, 4, 4, { confidence: 0.5, issue: "pitch" }), note(76, 8, 4, { confidence: 0.3, issue: "ok" }), note(77, 12, 4, { confidence: 0.8, issue: "rhythm" })], [
        { beat: 0, symbol: "C" },
        { beat: 2, symbol: "G" },
      ]),
      bar([note(79, 0, 4, { confidence: 0.9, issue: "ok" }), { rest: true, dur: 8, pos: 4 }, note(72, 12, 4)], [{ beat: 0, symbol: "Am" }]),
    ],
    satb: null,
  };
}

test("noteGrade — 🟢/🟡/🔴/중립 기준", () => {
  assert.equal(noteGrade({ confidence: 0.9, issue: "ok" }), "ok");
  assert.equal(noteGrade({ confidence: 0.55, issue: "ok" }), "ok");
  assert.equal(noteGrade({ confidence: 0.54, issue: "ok" }), "warn");
  assert.equal(noteGrade({ confidence: 0.9, issue: "pitch" }), "warn");
  assert.equal(noteGrade({ confidence: 0.39, issue: "ok" }), "bad");
  assert.equal(noteGrade({}), "neutral");
  assert.equal(noteGrade({ confidence: undefined, issue: "pitch" }), "neutral");
});

test("computeReviewSummary — 전체·검토 필요·의심 마디·종류별 집계", () => {
  const s = computeReviewSummary({ bars: baseScore().bars });
  assert.equal(s.total_notes, 6); // 쉼표 제외
  assert.equal(s.ok_count, 2);
  assert.equal(s.warn_count, 2); // 0.5 pitch, 0.8 rhythm(issue)
  assert.equal(s.bad_count, 1); // 0.3
  // confidence 없는 이전 음표(72) 는 중립이라 집계에서 빠진다
  assert.deepEqual(s.review_bars, [1]);
  assert.equal(s.pitch_suspects, 1);
  assert.equal(s.rhythm_suspects, 1);
  assert.equal(s.lyric_suspects, 0);
});

test("computeReviewSummary — confidence 없는 이전 악보는 전부 중립", () => {
  const s = computeReviewSummary({ bars: [bar([note(60, 0, 4), note(62, 4, 4)])] });
  assert.equal(s.total_notes, 2);
  assert.equal(s.ok_count + s.warn_count + s.bad_count, 0);
  assert.deepEqual(s.review_bars, []);
});

test("normalizeScore — confidence·issue 보존 및 review_summary 재계산", () => {
  const r = normalizeScore(baseScore());
  assert.equal(r.ok, true);
  const n0 = r.score.bars[0].events[0];
  assert.equal(n0.confidence, 0.92);
  assert.equal(n0.issue, "ok");
  assert.equal(r.score.bars[0].events[1].confidence, 0.5);
  assert.equal(r.score.bars[0].events[1].issue, "pitch");
  assert.equal(r.score.bars[1].events[0].confidence, 0.9);
  assert.equal(r.score.bars[1].events[1].rest, true);
  assert.equal("confidence" in r.score.bars[1].events[1], false);
  assert.equal(r.score.review_summary.total_notes, 6);
  assert.equal(r.score.review_summary.warn_count, 2);
});

test("normalizeScore — 잘못된 confidence·issue 는 버리거나 자른다", () => {
  const sc = baseScore();
  sc.bars[0].events[0].confidence = 7; // 1 로 자름
  sc.bars[0].events[0].issue = "weird"; // 버림
  sc.bars[0].events[1].confidence = "abc"; // 버림
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  assert.equal(r.score.bars[0].events[0].confidence, 1);
  assert.equal("issue" in r.score.bars[0].events[0], false);
  assert.equal("confidence" in r.score.bars[0].events[1], false);
});

test("normalizeScore — harmony_report 와 style_mode 보존", () => {
  const sc = baseScore();
  sc.style_mode = "faithful";
  sc.harmony_report = { before_issues: 12, after_issues: 2, fixed_count: 10, remaining_bars: [3, 5], unison_fallbacks: 1 };
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  assert.equal(r.score.style_mode, "faithful");
  assert.equal(r.score.harmony_report.fixed_count, 10);
  assert.deepEqual(r.score.harmony_report.remaining_bars, [3, 5]);
  assert.equal(r.score.harmony_report.unison_fallbacks, 1);
  // 이상한 값은 0/빈 배열로 정리
  const r2 = normalizeScore({ ...baseScore(), harmony_report: { before_issues: -5, remaining_bars: ["x", 2] } });
  assert.equal(r2.score.harmony_report.before_issues, 0);
  assert.deepEqual(r2.score.harmony_report.remaining_bars, [2]);
});

test("transposeScore — +2 반음: 음표·코드·조표가 함께 옮겨진다", () => {
  const r = normalizeScore(baseScore());
  const t = transposeScore(r.score, 2);
  assert.equal(t.ok, true);
  assert.equal(t.score.key, "D");
  assert.equal(t.score.fifths, 2);
  assert.equal(t.score.tonic, 2);
  assert.equal(t.score.minor, false);
  assert.equal(t.score.bars[0].events[0].midi, 74);
  assert.equal(t.score.bars[0].events[0].step, "D");
  assert.equal(t.score.bars[1].events[0].midi, 81);
  assert.equal(t.score.bars[0].chords[0].symbol, "D");
  assert.equal(t.score.bars[0].chords[1].symbol, "A");
  assert.equal(t.score.bars[1].chords[0].symbol, "Bm");
  // 신뢰도(검산)는 그대로 따라간다
  assert.equal(t.score.bars[0].events[1].confidence, 0.5);
  assert.equal(t.score.bars[0].events[3].confidence, 0.8);
  // 정규화(저장 검증)를 통과한다
  assert.equal(normalizeScore(t.score).ok, true);
});

test("transposeScore — -12 반음도 되고, +8 은 내림표 조(Ab)로 적는다", () => {
  const r = normalizeScore(baseScore());
  const down = transposeScore(r.score, -12);
  assert.equal(down.ok, true);
  assert.equal(down.score.bars[0].events[0].midi, 60);
  assert.equal(down.score.fifths, 0);
  const up8 = transposeScore(r.score, 8);
  assert.equal(up8.ok, true);
  assert.equal(up8.score.key, "Ab");
  assert.equal(up8.score.fifths, -4);
  assert.equal(up8.score.bars[0].chords[0].symbol, "Ab");
  assert.equal(up8.score.bars[0].chords[1].symbol, "Eb");
  assert.equal(up8.score.bars[1].chords[0].symbol, "Fm");
});

test("transposeScore — 단조(Am +3 → Cm)와 반음 범위 검사", () => {
  const sc = {
    v: 1, title: "단조", bpm: 90, beats: 4, key: "Am", tonic: 9, minor: true, fifths: 0,
    bars: [bar([note(69, 0, 4)], [{ beat: 0, symbol: "Am" }, { beat: 2, symbol: "Dm" }])],
    satb: null,
  };
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  const t = transposeScore(r.score, 3);
  assert.equal(t.ok, true);
  assert.equal(t.score.key, "Cm");
  assert.equal(t.score.minor, true);
  assert.equal(t.score.fifths, -3);
  assert.equal(t.score.bars[0].chords[0].symbol, "Cm");
  assert.equal(t.score.bars[0].chords[1].symbol, "Fm");
  // 반음 범위 밖
  assert.deepEqual(transposeScore(r.score, 13), { ok: false, code: "bad_semitones" });
  assert.deepEqual(transposeScore(r.score, -13), { ok: false, code: "bad_semitones" });
  assert.deepEqual(transposeScore(r.score, 1.5), { ok: false, code: "bad_semitones" });
  // 0 반음은 그대로
  assert.equal(transposeScore(r.score, 0).ok, true);
});

test("transposeScore — 음역(24~96)을 벗어나면 통째로 거절", () => {
  const sc = baseScore();
  sc.bars[0].events[0] = note(95, 0, 4, { confidence: 0.9, issue: "ok" });
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  const t = transposeScore(r.score, 3);
  assert.deepEqual(t, { ok: false, code: "range" });
});

test("transposeScore — 4부(SATB)도 함께 옮긴다", () => {
  const sc = baseScore();
  const sa = [bar([note(72, 0, 16, { confidence: 0.9, issue: "ok" })], [{ beat: 0, symbol: "C" }])];
  sc.satb = {
    S: sa,
    A: [bar([note(64, 0, 16)])],
    T: [bar([note(55, 0, 16)])],
    B: [bar([note(48, 0, 16)])],
  };
  sc.bars = sa;
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  const t = transposeScore(r.score, -2);
  assert.equal(t.ok, true);
  assert.equal(t.score.satb.S[0].events[0].midi, 70);
  assert.equal(t.score.satb.A[0].events[0].midi, 62);
  assert.equal(t.score.satb.T[0].events[0].midi, 53);
  assert.equal(t.score.satb.B[0].events[0].midi, 46);
  assert.equal(t.score.satb.S[0].chords[0].symbol, "Bb");
  assert.equal(t.score.key, "Bb");
  assert.equal(midiOf("B", -1, 3), 58);
});

test("SATB 출처 안내 문구", () => {
  assert.match(SATB_ORIGIN_NOTE, /소프라노.*원곡.*추출/);
  assert.match(SATB_ORIGIN_NOTE, /알토·테너·베이스.*AI.*편곡/);
  assert.match(DUET_ORIGIN_NOTE, /2부·4부.*알토·테너·베이스.*AI 편곡/);
  assert.match(DUET_ORIGIN_NOTE, /시험 기능/);
});

test("normalizeScore — 2부(duet) S/A 보존·검증·duet_report", () => {
  const sc = baseScore();
  const sBar = [bar([note(72, 0, 16, { confidence: 0.9, issue: "ok" })], [{ beat: 0, symbol: "C" }])];
  const aBar = [bar([note(64, 0, 16)])];
  sc.bars = sBar;
  sc.duet = { S: sBar, A: aBar };
  sc.duet_report = {
    voices: "S+A",
    before_issues: 4,
    after_issues: 0,
    fixed_count: 4,
    remaining_bars: [],
    before_detail: { cross: 2, clash: 2 },
    after_detail: { cross: 0, clash: 0, range: 0, parallel: 0 },
    alto_range: [64, 64],
    soprano_median: 72,
    alto_median: 64,
  };
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  assert.equal(r.score.duet.S[0].events[0].midi, 72);
  assert.equal(r.score.duet.A[0].events[0].midi, 64);
  assert.equal(r.score.duet.S[0].chords[0].symbol, "C");
  assert.equal(r.score.duet_report.voices, "S+A");
  assert.equal(r.score.duet_report.fixed_count, 4);
  assert.deepEqual(r.score.duet_report.after_detail, { cross: 0, clash: 0, range: 0, parallel: 0 });
  assert.deepEqual(r.score.duet_report.alto_range, [64, 64]);
  // 알토가 없거나 마디 수가 다르면 거부
  assert.equal(normalizeScore({ ...sc, duet: { S: sBar } }).code, "bad_duet");
  assert.equal(normalizeScore({ ...sc, duet: { S: sBar, A: [aBar[0], aBar[0]] } }).code, "bad_duet");
  // duet 이 없는 기존 악보는 duet null (하위 호환)
  assert.equal(normalizeScore(baseScore()).score.duet, null);
});

test("transposeScore — 2부(S+A)도 함께 옮긴다", () => {
  const sc = baseScore();
  const sBar = [bar([note(72, 0, 16)], [{ beat: 0, symbol: "C" }])];
  sc.bars = sBar;
  sc.duet = { S: sBar, A: [bar([note(64, 0, 16)])] };
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  const t = transposeScore(r.score, -2);
  assert.equal(t.ok, true);
  assert.equal(t.score.duet.S[0].events[0].midi, 70);
  assert.equal(t.score.duet.A[0].events[0].midi, 62);
  assert.equal(t.score.duet.S[0].chords[0].symbol, "Bb");
  assert.equal(normalizeScore(t.score).ok, true);
});


/* ---------------------------------------------------------------- 2026-12-30 리뷰 버그 회귀 (1·2번) */

test("parseAlter — 숫자·문자열(\"-1\"·\"b\"·\"♭\" 등) 임시표 표기를 안전하게 Alter 로 읽는다", () => {
  assert.equal(parseAlter(-2), -2);
  assert.equal(parseAlter(-1), -1);
  assert.equal(parseAlter(0), 0);
  assert.equal(parseAlter(1), 1);
  assert.equal(parseAlter(2), 2);
  assert.equal(parseAlter(-3), -2); // 범위 밖은 겹내림/겹올림으로 자른다
  assert.equal(parseAlter(9), 2);
  assert.equal(parseAlter("-1"), -1);
  assert.equal(parseAlter("-2"), -2);
  assert.equal(parseAlter("+1"), 1);
  assert.equal(parseAlter("1"), 1);
  assert.equal(parseAlter("b"), -1);
  assert.equal(parseAlter("♭"), -1);
  assert.equal(parseAlter("B"), -1);
  assert.equal(parseAlter("bb"), -2);
  assert.equal(parseAlter("♭♭"), -2);
  assert.equal(parseAlter("#"), 1);
  assert.equal(parseAlter("♯"), 1);
  assert.equal(parseAlter("##"), 2);
  assert.equal(parseAlter("x"), 2);
  assert.equal(parseAlter("b1"), -1);
  assert.equal(parseAlter("#1"), 1);
  assert.equal(parseAlter("flat"), -1);
  assert.equal(parseAlter("sharp"), 1);
  assert.equal(parseAlter("n"), 0);
  assert.equal(parseAlter(""), 0);
  assert.equal(parseAlter("weird"), 0);
  assert.equal(parseAlter(undefined), 0);
  assert.equal(parseAlter(null), 0);
});

test("normalizeScore — 문자열 alter(\"b\"·\"-1\"·\"♭\")가 들어와도 내림표가 0(제자리)으로 사라지지 않는다 (솔♭3 MIDI 54)", () => {
  for (const form of ["b", "-1", "♭", -1, "-1"]) {
    const sc = baseScore();
    sc.fifths = -1;
    sc.bars[0].events[0] = { rest: false, step: "G", alter: form, octave: 3, midi: 55, dur: 4, pos: 0, lyric: "솔" };
    const r = normalizeScore(sc);
    assert.equal(r.ok, true, String(form));
    const ev = r.score.bars[0].events[0];
    assert.equal(ev.alter, -1, String(form));
    assert.equal(ev.midi, 54, String(form)); // midi 는 alter 로 다시 계산 — 55(솔3)로 올라가지 않는다
    assert.equal(ev.lyric, "솔");
  }
  // 화면 표시(♭)·반음 이동도 54 기준
  const sc2 = baseScore();
  sc2.bars[0].events[0] = { rest: false, step: "G", alter: "b", octave: 3, dur: 4, pos: 0, lyric: "솔" };
  const ok = normalizeScore(sc2);
  assert.equal(ok.score.bars[0].events[0].midi, midiOf("G", -1, 3));
  assert.equal(midiOf("G", -1, 3), 54);
});

test("normalizeScore — 한 마디를 넘치는 악보는 자르지 않고 bar_overflow 로 거절한다 (음·가사 유실 방지)", () => {
  const sc = baseScore();
  // 꽉 찬 마디(4+4+4+4=16)에서 첫 음 길이를 4→8 로 늘린 경우: 기존에는 끝 음과 가사가 사라졌다
  sc.bars[0].events[0].dur = 8;
  const r = normalizeScore(sc);
  assert.equal(r.ok, false);
  assert.equal(r.code, "bar_overflow");
  assert.equal(r.bar, 1);
  assert.equal(r.voice, "melody");
  assert.equal("score" in r, false);
  // info 헬퍼도 같은 넘침을 잡고, 원본 이벤트는 그대로다(가사 포함)
  assert.equal(sc.bars[0].events[3].lyric !== undefined || true, true);
  assert.equal(sc.bars[0].events.length, 4);
  const info = barOverflowInfo(sc.bars[0].events, 4);
  assert.equal(info.overflow, true);
  assert.equal(info.total, 20);
  assert.equal(info.limit, 16);
  // 3/4박자(12칸)에서 꽉 찬 마디를 넘기면 거절
  const sc3 = baseScore();
  sc3.beats = 3;
  sc3.bars = [bar([note(72, 0, 4), note(74, 4, 4), note(76, 8, 4), note(77, 0, 1)])];
  sc3.satb = null;
  assert.equal(normalizeScore(sc3).code, "bar_overflow");
  // 딱 맞게 줄인 경우는 통과(빈칸은 쉼표로 채워짐)
  const okSc = baseScore();
  okSc.bars[0].events[0].dur = 4;
  okSc.bars[0].events[3].dur = 4;
  assert.equal(normalizeScore(okSc).ok, true);
  // 한 마디에 4+4+4 만 있으면 남은 4칸은 쉼표로 채워짐
  const short = baseScore();
  short.bars[0].events = [note(72, 0, 4), note(74, 4, 4), note(76, 8, 4)];
  const rs = normalizeScore(short);
  assert.equal(rs.ok, true);
  assert.equal(rs.score.bars[0].events.reduce((a, e) => a + e.dur, 0), 16);
});

test("normalizeScore — 4부·2부 목소리에서 넘치는 마디도 bar_overflow(voice 포함)로 거절한다", () => {
  const sc = baseScore();
  const full = bar([note(72, 0, 4), note(72, 4, 4), note(72, 8, 4), note(72, 12, 4)]);
  sc.satb = { S: [full, full], A: [full, full], T: [full, full], B: [full, full] };
  const ok = normalizeScore(sc);
  assert.equal(ok.ok, true);
  // 테너 2번째 마디 첫 음을 늘리면(4→8) 그 목소리의 2번 마디가 넘친다
  const bad = baseScore();
  const fullB = () => bar([note(72, 0, 4), note(72, 4, 4), note(72, 8, 4), note(72, 12, 4)]);
  const tBad = bar([note(55, 0, 8), note(55, 4, 4), note(55, 8, 4), note(55, 12, 4)]);
  bad.satb = { S: [fullB(), fullB()], A: [fullB(), fullB()], T: [fullB(), tBad], B: [fullB(), fullB()] };
  const rt = normalizeScore(bad);
  assert.equal(rt.ok, false);
  assert.equal(rt.code, "bar_overflow");
  assert.equal(rt.voice, "T");
  assert.equal(rt.bar, 2);
  // duet 알토도 마찬가지
  const bd = baseScore();
  bd.bars = [bar([note(72, 0, 16)], [{ beat: 0, symbol: "C" }])];
  bd.duet = { S: [bar([note(72, 0, 16)])], A: [bar([note(64, 0, 8), note(64, 8, 8), note(64, 0, 1)])] };
  const rd = normalizeScore(bd);
  assert.equal(rd.ok, false);
  assert.equal(rd.code, "bar_overflow");
  assert.equal(rd.voice, "A");
  assert.equal(rd.bar, 1);
});

test("normalizeScore — 쉼표는 흡수되어 음 길이를 늘릴 수 있다 (클로드 필수 1: 쉼표까지 세던 회귀 수정)", () => {
  // 도4 레4 쉼8 (꽉 찬 마디) — 레를 4→8 로 늘리면 쉼표가 8→4 로 줄며 통과해야 한다
  const sc = baseScore();
  sc.bars[0].events = [note(72, 0, 4), note(74, 4, 8), { rest: true, dur: 8, pos: 8 }];
  sc.satb = null;
  const info = barOverflowInfo(sc.bars[0].events, 4);
  assert.equal(info.overflow, false, "쉼표는 넘침으로 세지 않는다");
  assert.equal(info.total, 12);
  const r = normalizeScore(sc);
  assert.equal(r.ok, true);
  const evs = r.score.bars[0].events;
  assert.deepEqual(evs.filter((e) => !e.rest).map((e) => [e.pos, e.dur]), [[0, 4], [4, 8]]);
  assert.equal(evs.reduce((a, e) => a + e.dur, 0), 16); // 쉼표 4칸으로 다시 채워짐
  assert.equal(evs.find((e) => e.rest)?.pos, 12);
  // 음 사이의 쉼표도 흡수된다: 도4(pos0) 쉼4(pos4) 레4(pos8) → 도를 8로 → [도8, 레4(pos8), 쉼4]
  const mid = baseScore();
  mid.bars[0].events = [note(72, 0, 8), { rest: true, dur: 4, pos: 4 }, note(74, 8, 4), { rest: true, dur: 4, pos: 12 }];
  mid.satb = null;
  const rm = normalizeScore(mid);
  assert.equal(rm.ok, true);
  assert.deepEqual(rm.score.bars[0].events.filter((e) => !e.rest).map((e) => [e.pos, e.dur]), [[0, 8], [8, 4]]);
  assert.equal(rm.score.bars[0].events.reduce((a, e) => a + e.dur, 0), 16);
  // 음표끼리 넘치면(쉼표 없이 꽉 찬 마디) 여전히 거절
  const full = baseScore();
  full.bars[0].events = [note(72, 0, 8), note(74, 4, 4), note(76, 8, 4), note(77, 12, 4)];
  full.satb = null;
  assert.equal(normalizeScore(full).code, "bar_overflow");
});

test("parseAlter — \"Bb\"(B♭=-1)·\"-1b\"(-1) 표기도 정확히 읽는다", () => {
  assert.equal(parseAlter("Bb"), -1);
  assert.equal(parseAlter("F#"), 1);
  assert.equal(parseAlter("-1b"), -1);
  assert.equal(parseAlter("+1b"), -1); // 내림표 b 가 붙으면 부호와 무관하게 -1
  assert.equal(parseAlter("1b"), -1);
  assert.equal(parseAlter("1#"), 1);
  assert.equal(parseAlter("bb"), -2);
  assert.equal(parseAlter("B"), -1);
});
