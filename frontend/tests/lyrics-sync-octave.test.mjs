// 🎼 싱크 타임코드 자동 연동(lyrics-memory) + 완성 악보 옥타브 ±1 버튼/보정 팁/다시 만들기 시험
// 실행: node --test tests/lyrics-sync-octave.test.mjs  (Node 26 — .ts 직접 import)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  clearSongTimedLyrics,
  isTimedLyricsDismissed,
  loadSongLyrics,
  loadSongTimedLyrics,
  MAX_TIMED_LINES,
  normalizeTimedLyrics,
  saveSongLyrics,
  saveSongTimedLyrics,
  timedLyricsFingerprint,
  timedLyricsMatchLyrics,
} from "../src/lib/lyrics-memory.ts";
import { analyzeLowRegister, transposeOctave, normalizeScore } from "../src/lib/score/score-model.ts";
import { buildScoreSheets } from "../src/lib/score/score-sheet.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const resultView = read("../src/components/ScoreResultView.tsx");
const studio = read("../src/components/ScoreStudioView.tsx");
const panel = read("../src/components/ScorePanel.tsx");
const editor = read("../src/components/ScoreEditor.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const badge = read("../src/components/TimedSyncBadge.tsx");
const videoRoute = read("../src/app/api/video/route.ts");
const videoJobRoute = read("../src/app/api/video/[jobId]/route.ts");
const videoClient = read("../src/lib/video/client.ts");

function withFakeStorage(fn) {
  const map = new Map();
  const prev = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  };
  try {
    fn(map);
  } finally {
    globalThis.window = prev;
  }
}

const LINES = [
  { start: 12.3, end: 15.5, text: "첫 번째 가사 줄" },
  { start: 15.5, end: 20.0, text: "두 번째 가사 줄" },
  { start: 20, end: 24, text: "마지막 가사 줄" },
];
const LYRICS = "첫 번째 가사 줄\n두 번째 가사 줄\n마지막 가사 줄";

/* ───────────────────────── ① lyrics-memory — 싱크 타임코드 저장/조회 ───────────────────────── */

test("타임코드 저장·조회 — 출처(lyricsync)와 갱신 시각, 곡(trackId)마다 따로", () => {
  withFakeStorage(() => {
    assert.equal(loadSongTimedLyrics("song-a"), null);
    const saved = saveSongTimedLyrics("song-a", LINES, "lyricsync", { now: 1767200000000 });
    assert.equal(saved?.source, "lyricsync");
    assert.equal(saved?.updatedAt, 1767200000000);
    const a = loadSongTimedLyrics("song-a");
    assert.equal(a?.source, "lyricsync");
    assert.equal(a?.updatedAt, 1767200000000);
    assert.deepEqual(a?.timedLines.map((l) => l.start), [12.3, 15.5, 20]);
    assert.equal(a?.timedLines[0].text, "첫 번째 가사 줄");
    // 다른 곡과 섞이지 않는다
    assert.equal(loadSongTimedLyrics("song-b"), null);
    saveSongTimedLyrics("song-b", [{ start: 1, end: 2, text: "다른 곡 가사" }], "lyricsync");
    assert.equal(loadSongTimedLyrics("song-a")?.timedLines[2].text, "마지막 가사 줄");
    assert.equal(loadSongTimedLyrics("song-b")?.timedLines[0].text, "다른 곡 가사");
    // 곡 번호가 없거나 "new" 면 저장하지 않는다
    assert.equal(saveSongTimedLyrics("new", LINES, "lyricsync"), null);
    assert.equal(saveSongTimedLyrics("", LINES, "lyricsync"), null);
    assert.equal(loadSongTimedLyrics("new"), null);
  });
});

test("하위 호환 — 예전 가사 저장(kaim:lyrics:v1)은 그대로이고 타임코드는 다른 열쇠에 따로 저장된다", () => {
  withFakeStorage((map) => {
    saveSongLyrics("song-a", LYRICS, "idle");
    assert.equal(loadSongTimedLyrics("song-a"), null); // 타임코드 없는 예전 저장 그대로
    saveSongTimedLyrics("song-a", LINES, "lyricsync");
    assert.equal(loadSongLyrics("song-a")?.lyrics, LYRICS); // 가사는 손대지 않는다
    assert.ok(map.has("kaim:lyrics:v1:song-a"));
    assert.ok(map.has("kaim:timed:v1:song-a"));
    // 예전 모양의 가사 JSON 만 있어도 그대로 읽힌다
    map.set("kaim:lyrics:v1:song-old", JSON.stringify({ lyrics: "옛 가사", state: "idle", updatedAt: 123 }));
    assert.equal(loadSongLyrics("song-old")?.lyrics, "옛 가사");
    assert.equal(loadSongLyrics("song-old")?.updatedAt, 123);
  });
});

test("손상된 저장값은 조용히 무시한다 — 깨진 JSON · 배열 아님 · 잘못된 줄", () => {
  withFakeStorage((map) => {
    map.set("kaim:timed:v1:broken", "{not json");
    assert.equal(loadSongTimedLyrics("broken"), null);
    map.set("kaim:timed:v1:num", "123");
    assert.equal(loadSongTimedLyrics("num"), null);
    map.set("kaim:timed:v1:empty", JSON.stringify({ timedLines: [], source: "lyricsync", updatedAt: 1 }));
    assert.equal(loadSongTimedLyrics("empty"), null);
    map.set(
      "kaim:timed:v1:mixed",
      JSON.stringify({
        timedLines: [
          null,
          { start: "abc", text: "버림" },
          { start: -5, text: "음수 시각" },
          { start: 3, text: "   " },
          { start: 4.5, end: 2, text: "끝이 시작보다 앞" },
          { start: 9, text: "정상 줄" },
        ],
        source: "weird",
        updatedAt: "x",
      }),
    );
    const m = loadSongTimedLyrics("mixed");
    assert.equal(m?.timedLines.length, 2);
    assert.equal(m?.source, "file"); // 알 수 없는 출처는 file 로
    assert.equal(m?.updatedAt, 0);
    assert.equal(m?.timedLines[0].text, "끝이 시작보다 앞");
    assert.ok(m.timedLines[0].end > m.timedLines[0].start); // 끝이 없거나 앞서면 채운다
    assert.equal(m.timedLines[1].start, 9);
  });
});

test("normalizeTimedLyrics — 정렬·겹침 방지·끝 시각 채우기·줄 수 상한·t 키 허용", () => {
  const n = normalizeTimedLyrics([
    { start: 20, text: "셋째" },
    { t: 5, text: "첫째" },
    { start: 10, end: 30, text: "둘째" },
    { start: 10, text: "둘째와 같은 시작" },
  ]);
  assert.deepEqual(n.map((l) => l.text), ["첫째", "둘째", "둘째와 같은 시작", "셋째"]);
  assert.deepEqual(n.map((l) => l.start), [5, 10, 10, 20]);
  // 끝 시각은 다음 줄 시작을 넘지 않게 자르고, 같은 시작이면 시작보다 크게(0.05초) 둔다
  assert.ok(n.every((l) => typeof l.end === "number" && l.end > l.start));
  assert.deepEqual(n.map((l) => l.end), [10, 10.05, 20, 20.5]);
  for (let i = 0; i + 1 < n.length; i += 1) if (n[i + 1].start > n[i].start) assert.ok(n[i].end <= n[i + 1].start);
  assert.equal(n[3].end, 20.5); // 마지막 줄은 시작+0.5
  assert.equal(normalizeTimedLyrics("not array").length, 0);
  const many = Array.from({ length: 400 }, (_, i) => ({ start: i, text: `줄 ${i}` }));
  assert.equal(normalizeTimedLyrics(many).length, MAX_TIMED_LINES);
  assert.equal(MAX_TIMED_LINES, 200);
});

test("우선순위 — 가사 파일(file) 타임코드가 영상(lyricsync)보다 우선 · 해제한 타임코드는 다시 붙지 않는다", () => {
  withFakeStorage(() => {
    // 영상 싱크 먼저
    saveSongTimedLyrics("song-a", LINES, "lyricsync");
    assert.equal(loadSongTimedLyrics("song-a")?.source, "lyricsync");
    // 파일 타임코드는 덮어쓴다
    const file = LINES.map((l, i) => ({ start: i + 1, end: i + 2, text: l.text })); // 같은 가사, 다른 시각
    saveSongTimedLyrics("song-a", file, "file");
    assert.equal(loadSongTimedLyrics("song-a")?.source, "file");
    // 그 뒤 영상 싱크 자동 저장은 파일 타임코드를 덮어쓰지 않는다
    saveSongTimedLyrics("song-a", LINES, "lyricsync");
    assert.equal(loadSongTimedLyrics("song-a")?.source, "file");
    assert.equal(loadSongTimedLyrics("song-a")?.timedLines[0].start, 1);
    // 강제(force)면 덮어쓴다
    saveSongTimedLyrics("song-a", LINES, "lyricsync", { force: true });
    assert.equal(loadSongTimedLyrics("song-a")?.source, "lyricsync");

    // 가사가 바뀌어 더는 맞지 않는 옛 파일 타임코드는 새 영상 싱크를 막지 않는다
    saveSongTimedLyrics("song-c", [{ start: 1, end: 2, text: "예전에 넣었던 다른 가사" }], "file");
    assert.equal(saveSongTimedLyrics("song-c", LINES, "lyricsync")?.source, "lyricsync");

    // 해제 — 저장을 지우고, 같은 타임코드는 다시 자동 저장되지 않는다
    const fp = timedLyricsFingerprint(LINES);
    assert.equal(timedLyricsFingerprint(LINES), fp);
    clearSongTimedLyrics("song-a", LINES);
    assert.equal(loadSongTimedLyrics("song-a"), null);
    assert.equal(isTimedLyricsDismissed("song-a", LINES), true);
    assert.equal(saveSongTimedLyrics("song-a", LINES, "lyricsync"), null);
    assert.equal(loadSongTimedLyrics("song-a"), null);
    // 시각이 바뀐 새 싱크는 다시 저장된다
    const newer = LINES.map((l) => ({ ...l, start: l.start + 1, end: l.end + 1 }));
    const s = saveSongTimedLyrics("song-a", newer, "lyricsync");
    assert.ok(s);
    assert.equal(loadSongTimedLyrics("song-a")?.timedLines[0].start, 13.3);
    // 해제 기억은 다른 곡에 번지지 않는다
    assert.equal(isTimedLyricsDismissed("song-b", LINES), false);
    // 해제 기억 없이 지우면(가사 수정 등) 다시 저장될 수 있다
    clearSongTimedLyrics("song-b");
    assert.ok(saveSongTimedLyrics("song-b", LINES, "lyricsync"));
  });
});

test("timedLyricsMatchLyrics — 타임코드 표시·공백·문장부호 차이만 있으면 같은 가사로 본다", () => {
  assert.equal(timedLyricsMatchLyrics(LINES, LYRICS), true);
  assert.equal(timedLyricsMatchLyrics(LINES, "첫번째 가사줄, 두 번째 가사 줄! 마지막 가사 줄."), true);
  assert.equal(timedLyricsMatchLyrics(LINES, "[00:12.30] 첫 번째 가사 줄\n[00:15.50] 두 번째 가사 줄\n[00:20.00] 마지막 가사 줄"), true);
  assert.equal(timedLyricsMatchLyrics(LINES, "첫 번째 가사 줄\n두 번째 가사 줄"), false);
  assert.equal(timedLyricsMatchLyrics(LINES, "첫 번째 가사 줄\n두 번째 가사 줄\n다른 마지막 줄"), false);
  // 수노 가사의 [Verse 1] 구간 표시와 파일 정보 줄은 비교에서 뺀다
  assert.equal(timedLyricsMatchLyrics(LINES, "[ti:내 곡]\n[Verse 1]\n첫 번째 가사 줄\n두 번째 가사 줄\n[Chorus]\n마지막 가사 줄"), true);
  assert.equal(timedLyricsMatchLyrics([], LYRICS), false);
  assert.equal(timedLyricsMatchLyrics(LINES, ""), false);
});

/* ───────────────────────── ② 옥타브 ±1 · 저음 감지 ───────────────────────── */

function makeScore(octaves = [4]) {
  const evs = [];
  const notes = ["C", "D", "E", "F", "G", "A", "B", "C"];
  for (let i = 0; i < 8; i += 1) {
    const octave = Array.isArray(octaves) ? octaves[i % octaves.length] : octaves;
    evs.push({ rest: false, step: notes[i], alter: 0, octave, dur: 2, pos: i * 2, lyric: `가${i}`, tie: null });
  }
  return {
    v: 1,
    title: "옥타브 시험",
    bpm: 90,
    beats: 4,
    key: "C",
    fifths: 0,
    tonic: 0,
    minor: false,
    bars: [{ events: evs, chords: [{ beat: 0, symbol: "C" }] }],
    satb: { S: [{ events: evs.map((e) => ({ ...e, octave: 5 })), chords: [] }], A: [{ events: evs.map((e) => ({ ...e, octave: 4 })), chords: [] }], T: [{ events: evs.map((e) => ({ ...e, octave: 3 })), chords: [] }], B: [{ events: evs.map((e) => ({ ...e, octave: 2 })), chords: [] }] },
    duet: null,
  };
}

test("transposeOctave — 음이름·임시표·조·코드는 그대로, 옥타브·midi 만 ±12", () => {
  // 정규화한 진짜 악보(midi 포함)로 시험
  const base = normalizeScore(makeScore(4));
  assert.equal(base.ok, true);
  const s = base.score;
  const up = transposeOctave(s, 1);
  assert.equal(up.key, "C");
  assert.equal(up.fifths, 0);
  assert.deepEqual(up.bars[0].chords, s.bars[0].chords);
  assert.equal(up.bars[0].events[0].step, "C");
  assert.equal(up.bars[0].events[0].alter, 0);
  assert.equal(up.bars[0].events[0].octave, 5);
  assert.equal(up.bars[0].events[0].midi, s.bars[0].events[0].midi + 12);
  assert.equal(up.bars[0].events[0].midi, 72);
  assert.equal(up.bars[0].events[0].lyric, "가0");
  // 4부는 성부 음역에 맞춰져 있으므로 그대로 둔다
  assert.deepEqual(up.satb, s.satb);
  // 되돌리면 원래 그대로
  const back = transposeOctave(up, -1);
  assert.deepEqual(back.bars, s.bars);
  assert.deepEqual(back.satb, s.satb);
  // 0 은 그대로(같은 객체), 쉼표는 그대로
  assert.equal(transposeOctave(s, 0), s);
  const withRest = { ...s, bars: [{ events: [{ rest: true, dur: 16, pos: 0 }], chords: [] }] };
  assert.deepEqual(transposeOctave(withRest, 1).bars[0].events[0], withRest.bars[0].events[0]);
  // 옥타브 9 위로는 그 음만 그대로 둔다(0~9 밖 금지)
  const highBase = normalizeScore(makeScore(9));
  assert.equal(transposeOctave(highBase.score, 1).bars[0].events[0].octave, 9);
  // 정규화(normalizeScore)를 통과한다 — 편집기 저장 경로와 같은 검증
  const norm = normalizeScore(up);
  assert.equal(norm.ok, true);
  assert.equal(norm.score.bars[0].events[0].midi, s.bars[0].events[0].midi + 12);
});

test("analyzeLowRegister — 낮은 음(덧줄 2개 이상)이 많은 악보를 감지, +1 옥타브로 올리면 해제", () => {
  // 실제 저음 곡처럼 G3(55) 이하가 많은 멜로디
  const low = makeScore([3, 3, 3, 3, 4, 4, 4, 4]);
  const info = analyzeLowRegister(low);
  assert.equal(info.total, 8);
  assert.ok(info.lowG3 >= 4);
  assert.equal(info.low, true);
  // +1 옥타브로 올리면 저음 안내가 사라진다
  assert.equal(analyzeLowRegister(transposeOctave(low, 1)).low, false);
  // 높은 음 멜로디는 강조하지 않는다
  assert.equal(analyzeLowRegister(makeScore(5)).low, false);
  // 음표가 너무 적으면(4개 미만) 강조하지 않는다
  const tiny = { ...makeScore(3), bars: [{ events: makeScore(3).bars[0].events.slice(0, 3), chords: [] }] };
  assert.equal(analyzeLowRegister(tiny).low, false);
  // 쉼표는 세지 않는다
  const rests = { ...makeScore(5), bars: [{ events: Array.from({ length: 8 }, (_, i) => ({ rest: true, dur: 2, pos: i * 2 })), chords: [] }] };
  assert.equal(analyzeLowRegister(rests).total, 0);
  assert.equal(analyzeLowRegister(rests).low, false);
});

test("buildScoreSheets — 음이 한 옥타브 위로 가면 오선 아래 덧줄이 사라진다(그림 실측)", () => {
  // G3(55) 한 음만 있는 한 마디 — 높은음자리표 오선 아래에 덧줄 2개(76·84)가 그려진다
  const g3 = {
    v: 1, title: "낮은 음 시험", bpm: 90, beats: 4, key: "C", fifths: 0, tonic: 0, minor: false,
    bars: [{ events: [{ rest: false, step: "G", alter: 0, octave: 3, dur: 16, pos: 0, lyric: "솔", tie: null }], chords: [] }],
  };
  const svgBefore = buildScoreSheets(g3, { barsPerRow: 1, maxHeight: 99999, voices: ["melody"] })[0].svg;
  assert.match(svgBefore, /y1="76" y2="76"/);
  assert.match(svgBefore, /y1="84" y2="84"/);
  const svgAfter = buildScoreSheets(transposeOctave(g3, 1), { barsPerRow: 1, maxHeight: 99999, voices: ["melody"] })[0].svg;
  assert.doesNotMatch(svgAfter, /y1="76" y2="76"/);
  assert.doesNotMatch(svgAfter, /y1="84" y2="84"/);
  // 반대로 원음에서 −1 옥타브로 내리면 덧줄이 생긴다
  const svgDown = buildScoreSheets(transposeOctave(g3, -1), { barsPerRow: 1, maxHeight: 99999, voices: ["melody"] })[0].svg;
  assert.match(svgDown, /y1="92" y2="92"/);
  // 제목에 옥타브 표시가 들어가면 그림 머리글에도 그대로 보인다
  const svgTitled = buildScoreSheets(transposeOctave(g3, 1), { barsPerRow: 1, maxHeight: 99999, voices: ["melody"], title: "내 곡 (옥타브 +1)" })[0].svg;
  assert.ok(svgTitled.includes("내 곡 (옥타브 +1)"));
});

/* ───────────────────────── ③ 화면 — 옥타브 버튼·보정 팁·다시 만들기·싱크 배지 ───────────────────────── */

test("ScoreResultView — 옥타브 −1/원음/+1 버튼(44px 이상) · 보정 팁 · PDF 안내 · 다시 만들기", () => {
  // 버튼 그룹과 세 버튼
  assert.match(resultView, /data-score-octave-group/);
  assert.match(resultView, /data-score-octave=\{off\}/);
  assert.match(resultView, /\[-1, 0, 1\] as const/);
  assert.ok(resultView.includes("min-h-[44px] min-w-[60px]"));
  assert.ok(resultView.includes("−1 옥타브") && resultView.includes("원음") && resultView.includes("+1 옥타브"));
  // 미리보기·사진은 transposeOctave 로 실제 이동, 저장된 PDF 와 어긋나지 않게 안내 + 편집기 연결
  assert.match(resultView, /transposeOctave\(score, octaveOffset\)/);
  assert.match(resultView, /buildScorePngs\(displayScore, sheetTitle\)/);
  assert.match(resultView, /data-score-octave-pdf-note/);
  assert.ok(resultView.includes("화면과 사진 미리보기에만 적용돼요. 문서(PDF)는 아직 원음 그대로예요."));
  assert.match(resultView, /data-score-octave-apply-pdf/);
  assert.ok(resultView.includes("편집기에서") && resultView.includes("옥타브 반영해 PDF 저장"));
  assert.match(resultView, /onEditWithOctave\(octaveOffset \* 12\)/);
  // 옥타브를 바꿔 본 채로 문서(PDF)·폴더 저장을 누르면 원음 그대로임을 한 번 더 확인한다
  assert.match(resultView, /function confirmOriginalPdf\(\): boolean/);
  assert.match(resultView, /if \(!confirmOriginalPdf\(\)\) return;/);
  assert.ok(resultView.includes("문서(PDF)와 폴더 저장은 원음 그대로예요."));
  // 수정본을 저장해 악보가 바뀌면 옥타브 선택을 원음으로 되돌린다
  assert.match(resultView, /versionRef\.current !== version[\s\S]{0,80}setOctaveOffset\(0\)/);
  // 보정 팁 — 버튼 바로 아래, 저음 감지 시 강조(data-low=1)
  const tipIdx = resultView.indexOf("data-score-octave-tip");
  assert.ok(tipIdx > resultView.indexOf("data-score-octave-group"));
  assert.ok(resultView.includes("악보가 한 옥타브 낮게(오선 아래 덧줄 많게) 나오면 [+1]을 눌러 바로 올려 확인하고, 저장하거나 다시 만들어 맞추실 수 있어요."));
  assert.match(resultView, /data-low=\{lowHighlight \? "1" : "0"\}/);
  assert.match(resultView, /analyzeLowRegister\(displayScore\)/);
  assert.ok(resultView.includes("지금 악보는 낮은 음(덧줄 2개 이상)이"));
  // 다시 만들기 버튼
  assert.match(resultView, /data-score-remake/);
  assert.ok(resultView.includes("🔁 다시 만들기"));
  assert.ok(resultView.includes("같은 곡·가사·싱크 타임코드를 그대로 두고 다시 만들 수 있어요"));
  // 개발 용어 없음
  for (const bad of ["크롬", "엣지", "브라우저", "API", "공유 시트"]) assert.ok(!resultView.includes(bad), `ScoreResultView 에 ${bad} 없음`);
});

test("ScoreEditor — 옥타브 빠른 선택(누르면 바로 이동·원음 되돌리기) + initialTranspose 자동 적용", () => {
  assert.match(editor, /data-score-editor-octave/);
  assert.match(editor, /data-score-editor-octave-btn=\{off\}/);
  assert.ok(editor.includes("min-h-[40px] min-w-[48px]"));
  assert.match(editor, /transposeOctave\(score, delta\)/);
  assert.match(editor, /const applyOctave = \(target: -1 \| 0 \| 1\)/);
  assert.match(editor, /initialTranspose === 12\) applyOctave\(1\)/);
  assert.match(editor, /initialTranspose === -12\) applyOctave\(-1\)/);
  assert.match(editor, /setOctaveUsed\(0\)/);
  assert.ok(editor.includes("누르면 바로 악보가 한 옥타브 옮겨져요"));
});

test("연동 — 미리보기 옥타브 버튼 → 부모가 편집기를 ±12 로 열고, 다시 만들기는 만들기 칸으로 이동", () => {
  for (const src of [studio, panel]) {
    assert.match(src, /onEditWithOctave=\{j\.has_score \? \(sem\) => void openEditor\(j\.id, sem\) : undefined\}/);
    assert.match(src, /onRemake=\{scrollToMake\}/);
    assert.match(src, /function scrollToMake\(\)/);
    assert.match(src, /initialTranspose=\{editor\.transpose\}/);
    assert.match(src, /async function openEditor\(jobId: string, initialTranspose\?: number\)/);
  }
  assert.match(studio, /document\.querySelector\('\[data-score-step="3"\]'\)/);
  assert.match(panel, /document\.querySelector\("\[data-score-panel\]"\)/);
});

test("싱크 타임코드 자동 연동 — /video 완료·수정 지점에서 저장, /score 가 불러와 lyricsTimed 로 넘긴다", () => {
  // 영상 쪽: 폼 타임코드(LRC·직접 입력)와 완성 영상의 sync_lines·auto_lyrics 에서 줄 시각을 만들어 저장
  assert.match(videoPanel, /saveSongTimedLyrics\(trackId, sharedTimed, "lyricsync"\)/);
  assert.match(videoPanel, /const formTimed = useMemo<TimedLyricLine\[\]>/);
  assert.match(videoPanel, /buildLyricSchedule\(\{ lyrics, mode: "lrc", duration: dur \}\)/);
  assert.match(videoPanel, /buildLyricSchedule\(\{ lyrics, times, mode: "manual", duration: dur \}\)/);
  assert.ok(videoPanel.includes('(src === "lrc" || src === "manual")'));
  assert.ok(!videoPanel.includes('src === "even"')); // 균등 분할 시각은 악보로 넘기지 않는다
  assert.match(videoPanel, /j\.sync_lines\.map\(/);
  assert.match(videoPanel, /data-video-timed-link/);
  assert.ok(videoPanel.includes("이 싱크") && videoPanel.includes("같은 곡 악보에 자동으로 이어져요"));
  // 서버 응답: 믿을 수 있는(적힌 시각 그대로 쓴) 완성 영상의 줄 시각만 싣는다
  assert.match(videoRoute, /sync_lines: syncLinesOf\(row\)/);
  assert.ok(videoRoute.includes('(src === "lrc" || src === "manual")') && !videoRoute.includes('src === "even"'));
  assert.match(videoJobRoute, /sync_lines:/);
  assert.match(videoClient, /sync_lines\?: Array<\{ t: number; end: number; text: string \}> \| null/);
  // 악보 쪽: 곡을 고르거나 패널을 열 때 저장된 싱크를 불러오고, 가사가 다르면 붙이지 않는다
  assert.match(studio, /const linked = loadSongTimedLyrics\(songId\)/);
  assert.match(studio, /if \(linked && timedLyricsMatchLyrics\(linked\.timedLines, saved\?\.lyrics \?\? ""\)\)/);
  assert.match(panel, /const linked = loadSongTimedLyrics\(trackId\)/);
  assert.match(panel, /if \(linked && timedLyricsMatchLyrics\(linked\.timedLines, saved\?\.lyrics \?\? initialLyrics \?\? ""\)\)/);
  // 파일 타임코드(.lrc/.srt)는 file 로 저장되어 우선순위를 지킨다
  assert.match(studio, /saveSongTimedLyrics\(currentTrackId, res\.timed, "file", \{ force: true \}\)/);
  assert.match(panel, /saveSongTimedLyrics\(trackId, res\.timed, "file", \{ force: true \}\)/);
  // 두 화면 모두 가사 칸 아래에 배지 + 해제, 타임코드가 없으면 영상 싱크 링크 한 줄
  assert.match(studio, /<TimedSyncBadge lines=\{timedLines\} source=\{timedSource\} trackId=\{currentTrackId\} onClear=\{clearTimed\} \/>/);
  assert.match(panel, /<TimedSyncBadge lines=\{timedLines\} source=\{timedSource\} trackId=\{trackId\} onClear=\{clearTimed\} \/>/);
  for (const src of [studio, panel]) {
    assert.match(src, /function clearTimed\(\)/);
    assert.match(src, /clearSongTimedLyrics\((currentTrackId|trackId), prev\)/);
    assert.match(src, /timedLines\.length \? \{ lyricsTimed: timedLines \} : \{\}/);
  }
  // 배지 문구
  assert.ok(badge.includes("영상에서 맞춘 가사 싱크") && badge.includes("줄 자동 연결됨"));
  assert.ok(badge.includes("해제"));
  assert.ok(badge.includes("줄별 시간을 직접 적으면 악보 가사 위치에 반영돼요"));
  assert.match(badge, /\/room\?video=1&songId=\$\{encodeURIComponent\(trackId\)\}#video-deeplink/);
  for (const bad of ["크롬", "엣지", "브라우저", "API", "공유 시트"]) assert.ok(!badge.includes(bad), `배지에 ${bad} 없음`);
});
