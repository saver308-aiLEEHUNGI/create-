// 완곡 가사 영상 핵심 로직 단위 시험 — Node 내장 test runner (타입 스트리핑으로 .ts 직접 import)
// 실행: node --test tests/video-lyrics.test.mjs  (Node 22.6+ / 이 환경 v26)
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseLrc,
  splitLyricLines,
  evenTimes,
  isLrcText,
  buildLyricSchedule,
  defaultYoutubeTitle,
  defaultYoutubeDescription,
  parseTags,
  mimeForVideoName,
  mimeForCoverName,
} from "../src/lib/video/video-lyrics.ts";

test("parseLrc — 한 줄 여러 타임스탬프 · 메타 태그 무시 · 정렬", () => {
  const lrc = [
    "[ti:테스트 곡]",
    "[ar:MUZITONG]",
    "[00:12.30] 첫 번째 가사 줄",
    "[00:05.25][00:20.00]후렴 줄",
    "[01:02.5] 마지막 줄",
    "[00:10.00]", // 빈 줄 무시
  ].join("\n");
  const p = parseLrc(lrc);
  assert.deepEqual(
    p.map((x) => x.t),
    [5.25, 12.3, 20.0, 62.5],
  );
  assert.equal(p[0].text, "후렴 줄");
  assert.equal(p[1].text, "첫 번째 가사 줄");
});

test("isLrcText / splitLyricLines", () => {
  assert.equal(isLrcText("[00:01.00] 가사"), true);
  assert.equal(isLrcText("그냥 가사"), false);
  assert.deepEqual(splitLyricLines("  한 줄 \n\n 두 줄\r\n세 줄 "), ["한 줄", "두 줄", "세 줄"]);
});

test("evenTimes — 첫 줄 0초 · 마지막 줄 duration 직전", () => {
  assert.deepEqual(evenTimes(4, 240), [0, 60, 120, 180]);
  assert.deepEqual(evenTimes(0, 200), []);
});

test("buildLyricSchedule — 균등 배분 + 한·영 병행", () => {
  const r = buildLyricSchedule({
    lyrics: "첫 줄\n둘째 줄\n셋째 줄",
    lyricsEn: "First line\nSecond line",
    duration: 30,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.mode, "even");
  assert.equal(r.lines.length, 3);
  assert.equal(r.lines[0].t, 0);
  assert.equal(r.lines[0].end, 10);
  assert.equal(r.lines[1].text_en, "Second line");
  assert.equal(r.lines[2].text_en, ""); // 영어 줄이 부족하면 빈칸
  assert.equal(r.lines[2].end, 30);
});

test("buildLyricSchedule — LRC 모드", () => {
  const r = buildLyricSchedule({
    lyrics: "[00:10.00]첫 줄\n[00:20.00]둘째 줄",
    lyricsEn: "First\nSecond",
    duration: 30,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.mode, "lrc");
  assert.deepEqual(
    r.lines.map((l) => [l.t, l.end]),
    [[10, 20], [20, 30]],
  );
});

test("buildLyricSchedule — manual 시간 검증", () => {
  const ok = buildLyricSchedule({ lyrics: "가\n나\n다", times: [1.5, 5, 9.25], mode: "manual", duration: 20 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.mode, "manual");
    assert.equal(ok.lines[0].t, 1.5);
    assert.equal(ok.lines[2].t, 9.25);
    assert.equal(ok.lines[2].end, 20);
  }
  const rev = buildLyricSchedule({ lyrics: "가\n나", times: [5, 2], mode: "manual", duration: 20 });
  assert.deepEqual(rev, { ok: false, code: "bad_lyrics" });
  const out = buildLyricSchedule({ lyrics: "가\n나", times: [1, 25], mode: "manual", duration: 20 });
  assert.deepEqual(out, { ok: false, code: "bad_lyrics" });
  // 비어 있는 시간은 이웃 사이에 채운다
  const gap = buildLyricSchedule({ lyrics: "가\n나\n다", times: [0, null, 10], mode: "manual", duration: 30 });
  assert.equal(gap.ok, true);
  if (gap.ok) assert.equal(gap.lines[1].t, 5);
});

test("buildLyricSchedule — 빈 가사 허용 · 줄 수/길이 제한", () => {
  const empty = buildLyricSchedule({ lyrics: "   ", duration: 200 });
  assert.equal(empty.ok, true);
  if (empty.ok) assert.equal(empty.lines.length, 0);
});

test("buildLyricSchedule — 줄 수 경계(180초 = 최대 90줄)", () => {
  const n90 = buildLyricSchedule({ lyrics: Array.from({ length: 90 }, (_, i) => `줄${i}`).join("\n"), duration: 180 });
  assert.equal(n90.ok, true);
  const n121 = buildLyricSchedule({ lyrics: Array.from({ length: 121 }, (_, i) => `줄${i}`).join("\n"), duration: 300 });
  assert.deepEqual(n121, { ok: false, code: "too_many_lines" });
  const longLine = buildLyricSchedule({ lyrics: "가".repeat(161), duration: 200 });
  assert.deepEqual(longLine, { ok: false, code: "too_long" });
});

test("유튜브 제목·설명·태그", () => {
  assert.equal(defaultYoutubeTitle("가을이 너를 데려오면", "MUZITONG"), "가을이 너를 데려오면 — MUZITONG");
  assert.equal(defaultYoutubeTitle("A".repeat(120), "B").length, 100);
  const desc = defaultYoutubeDescription("노래", "MUZITONG", "첫 줄\n둘째 줄");
  assert.match(desc, /첫 줄\n둘째 줄/);
  assert.match(desc, /AI 생성 음악 포함 안내/);
  assert.match(desc, /#KAI_MUSIC/);
  assert.ok(desc.length <= 5000);
  assert.deepEqual(parseTags("#감성, 신곡\n감성, #AI음악"), ["감성", "신곡", "AI음악"]);
  assert.equal(parseTags(Array.from({ length: 40 }, (_, i) => `t${i}`).join(",")).length, 30);
});

test("확장자·MIME 화이트리스트", () => {
  assert.equal(mimeForVideoName("내 영상.MP4"), "video/mp4");
  assert.equal(mimeForVideoName("clip.mov"), "video/quicktime");
  assert.equal(mimeForVideoName("song.wav"), null);
  assert.equal(mimeForCoverName("cover.JPG"), "image/jpeg");
  assert.equal(mimeForCoverName("cover.exe"), null);
});

test("LRC 를 불러온 뒤 줄별 시간을 고쳐도 [00:10.00]·[ti:] 가 자막에 찍히지 않는다", () => {
  const r = buildLyricSchedule({ lyrics: "[ti:제목]\n[00:10.00]첫 줄\n[00:20.00]둘째 줄", mode: "manual", times: [11, 20], duration: 200 });
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.lines.map((l) => [l.t, l.text]), [[11, "첫 줄"], [20, "둘째 줄"]]);
});

test("영어 가사 가운데가 비어도 뒤 줄이 밀리지 않는다 · 연 구분 빈 줄은 무시", () => {
  const en = (lyricsEn) => {
    const r = buildLyricSchedule({ lyrics: "가\n라라라\n다", lyricsEn, duration: 200 });
    return r.ok ? r.lines.map((l) => l.text_en) : null;
  };
  assert.deepEqual(en("A\n\nC"), ["A", "", "C"]);
  assert.deepEqual(en("A\n\nB\nC"), ["A", "B", "C"]);
});

test("유튜브 설명 — 5,000바이트 이하 · 꺾쇠 제거 · 가수명이 없으면 다른 이름을 넣지 않는다", () => {
  const desc = defaultYoutubeDescription("노래<1>", "", Array.from({ length: 80 }, () => "가을이 너를 데려오면 나는 다시 그 길에 서고").join("\n"));
  assert.ok(Buffer.byteLength(desc) <= 5000);
  assert.doesNotMatch(desc, /[<>]/);
  assert.doesNotMatch(desc, /MUZITONG/);
});
