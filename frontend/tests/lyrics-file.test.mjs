// 가사 파일(.txt/.lrc/.srt) 읽기·파싱 시험 — UTF-8/CP949 안전 읽기, 타임코드 파싱, 정리
// 실행: node --test tests/lyrics-file.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeLyricsBuffer,
  parseLrc,
  parseSrt,
  parseLyricsFile,
  sanitizeTimedLines,
  lyricsFileKind,
  KEY_RE,
  STYLE_MODES,
  LYRICS_FILE_MAX_BYTES,
} from "../src/lib/score/lyrics-file.ts";

const enc = (s) => new TextEncoder().encode(s);
const bytes = (...xs) => new Uint8Array(xs).buffer;

test("확장자 판별", () => {
  assert.equal(lyricsFileKind("song.txt"), "txt");
  assert.equal(lyricsFileKind("song.LRC"), "lrc");
  assert.equal(lyricsFileKind("가사.srt"), "srt");
  assert.equal(lyricsFileKind("song.pdf"), null);
  assert.equal(LYRICS_FILE_MAX_BYTES, 512 * 1024);
});

test("UTF-8(BOM) 우선 읽기", () => {
  const body = enc("첫 줄\n둘째 줄");
  const buf = new Uint8Array(3 + body.length);
  buf.set([0xef, 0xbb, 0xbf], 0);
  buf.set(body, 3);
  const d = decodeLyricsBuffer(buf.buffer);
  assert.equal(d.encoding, "utf-8");
  assert.equal(d.text, "첫 줄\n둘째 줄");
});

test("깨진 UTF-8 은 CP949(EUC-KR)로 안전하게 읽는다", () => {
  // '가사' = EUC-KR 0xB0A1 0xBBE7 (UTF-8 로는 해석되지 않는 바이트)
  const d = decodeLyricsBuffer(bytes(0xb0, 0xa1, 0xbb, 0xe7));
  assert.equal(d.encoding, "euc-kr");
  assert.equal(d.text, "가사");
});

test("LRC — [offset]·여러 타임스탬프·end(다음 줄 시작)", () => {
  const lrc = "[offset:500]\n[00:01.50] 첫소절\n[00:03.25] 둘째 줄 [00:05.00] 넷째\n";
  const out = parseLrc(lrc);
  assert.deepEqual(out.map((x) => x.start), [1.0, 2.75, 4.5]);
  assert.equal(out[0].end, 2.75);
  assert.equal(out[0].text, "첫소절");
  assert.equal(out[2].text, "둘째 줄  넷째");
  assert.equal(out[2].end, undefined);
});

test("SRT — 번호 줄·여러 줄 자막", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,500\n첫 줄\n둘째 줄\n\n2\n00:00:03,000 --> 00:00:04,000\n다음 가사\n";
  const out = parseSrt(srt);
  assert.equal(out.length, 2);
  assert.equal(out[0].start, 1);
  assert.equal(out[0].end, 2.5);
  assert.equal(out[0].text, "첫 줄 둘째 줄");
  assert.equal(out[1].text, "다음 가사");
});

test("parseLyricsFile — 확장자와 내용으로 LRC/SRT/TXT 구분", () => {
  const lrc = parseLyricsFile("song.lrc", enc("[00:01.00] 가\n[00:02.50] 나").buffer);
  assert.equal(lrc.kind, "lrc");
  assert.equal(lrc.timed.length, 2);
  assert.equal(lrc.text, "가\n나");
  const srt = parseLyricsFile("song.srt", enc("1\n00:00:01,000 --> 00:00:02,000\n라\n\n2\n00:00:03,000 --> 00:00:04,000\n마").buffer);
  assert.equal(srt.kind, "srt");
  assert.equal(srt.text, "라\n마");
  const txt = parseLyricsFile("song.txt", enc("그냥 가사\n둘째 줄").buffer);
  assert.equal(txt.kind, "txt");
  assert.deepEqual(txt.timed, []);
  assert.equal(txt.text, "그냥 가사\n둘째 줄");
  // 확장자를 모르면 내용으로 추측
  const sniff = parseLyricsFile("lyrics", enc("[ar:누군가]\n[00:01.00] 가사").buffer);
  assert.equal(sniff.kind, "lrc");
  assert.equal(sniff.timed.length, 1);
});

test("sanitizeTimedLines — 잘못된 줄 버리고 정렬·자르기", () => {
  const out = sanitizeTimedLines([
    { start: 3, end: 4, text: "둘" },
    { start: "abc", text: "버림" },
    { start: -1, text: "버림2" },
    { start: 1.23456, text: "  하나  " },
    { start: 5, end: 2, text: "끝이 시작보다 작음" },
    null,
    "x",
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].text, "하나");
  assert.equal(out[0].start, 1.235);
  assert.equal("end" in out[0], false);
  assert.equal(out[1].start, 3);
  assert.equal(out[1].end, 4);
  assert.equal("end" in out[2], false);
  assert.deepEqual(sanitizeTimedLines("not-array"), []);
});

test("옵션 상수 — 창법 3모드·키 표기 검사", () => {
  assert.deepEqual([...STYLE_MODES], ["standard", "faithful", "simple"]);
  for (const k of ["C", "C#", "Db", "Cm", "F#m", "Bbm", "A"]) assert.equal(KEY_RE.test(k), true, k);
  for (const bad of ["", "H", "C##", "do", "C minor"]) assert.equal(KEY_RE.test(bad), false, bad);
});
