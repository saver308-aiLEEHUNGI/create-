// 💾 원하는 폴더·위치에 저장(save-file) + 완성된 악보 그 자리 미리보기(score-sheet) 시험
// 실행: node --test tests/save-file.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  canPickFolder,
  canShareFiles,
  isAbortError,
  kindOfName,
  safeFileName,
  saveAllToFolder,
  saveBlob,
  saveBlobs,
  saveFromUrl,
  startFolderFor,
} from "../src/lib/save-file.ts";
import { buildScoreSheets, barSvg, clefSvg, sheetImageName, sheetVoices, scoreSections } from "../src/lib/score/score-sheet.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const resultView = read("../src/components/ScoreResultView.tsx");
const studio = read("../src/components/ScoreStudioView.tsx");
const panel = read("../src/components/ScorePanel.tsx");
const editor = read("../src/components/ScoreEditor.tsx");
const saveFileSrc = read("../src/lib/save-file.ts");

/* ------------------------------------------------------------ 가짜 브라우저 환경 */
function makeEnv({ picker, dirPicker, share, canShare, fetchImpl } = {}) {
  const clicks = [];
  const writes = [];
  const win = {};
  if (picker) win.showSaveFilePicker = picker;
  if (dirPicker) win.showDirectoryPicker = dirPicker;
  const doc = {
    body: {
      appendChild: (el) => el,
    },
    createElement: (tag) => ({
      tag,
      style: {},
      click() {
        clicks.push({ href: this.href, download: this.download, target: this.target });
      },
      remove() {},
    }),
  };
  const nav = {};
  if (share) nav.share = share;
  if (canShare) nav.canShare = canShare;
  return { win, doc, nav, clicks, writes, fetchImpl };
}

async function withEnv(env, fn) {
  const prev = {
    window: Object.getOwnPropertyDescriptor(globalThis, "window"),
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    fetch: Object.getOwnPropertyDescriptor(globalThis, "fetch"),
  };
  const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  define("window", env.win);
  define("document", env.doc);
  define("navigator", env.nav);
  if (env.fetchImpl) define("fetch", env.fetchImpl);
  try {
    return await fn(env);
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
  }
}

function abortError() {
  const e = new Error("The user aborted a request.");
  e.name = "AbortError";
  return e;
}

function handleRecorder(writes, name = "picked") {
  return {
    name,
    async createWritable() {
      let buf = null;
      return {
        async write(data) {
          buf = data;
        },
        async close() {
          writes.push({ name, blob: buf });
        },
      };
    },
  };
}

const blob = (text = "PDF-data", type = "application/pdf") => new Blob([text], { type });

/* ------------------------------------------------------------ 순수 도우미 */
test("kindOfName · startFolderFor — 문서는 문서 폴더, 사진은 사진 폴더", () => {
  assert.equal(kindOfName("노래 - 멜로디 악보.pdf"), "document");
  assert.equal(kindOfName("노래 - 악보.png"), "image");
  assert.equal(kindOfName("노래 - MIDI.mid"), "document");
  assert.equal(kindOfName("검산.mp3"), "audio");
  assert.equal(startFolderFor("document"), "documents");
  assert.equal(startFolderFor("image"), "pictures");
  assert.equal(startFolderFor("audio"), "downloads");
  assert.equal(isAbortError(abortError()), true);
  assert.equal(isAbortError(new Error("x")), false);
  assert.equal(safeFileName('a/b:c*?"<>|.pdf'), "a b c .pdf");
});

/* ------------------------------------------------------------ 저장 창(showSaveFilePicker) */
test("saveBlob — 문서는 startIn: documents, 사진은 startIn: pictures 로 저장 창을 열고 그대로 쓴다", async () => {
  const calls = [];
  const env = makeEnv({
    picker: async (opts) => {
      calls.push(opts);
      return handleRecorder(env.writes, opts.suggestedName);
    },
  });
  await withEnv(env, async () => {
    const r1 = await saveBlob(blob(), "내 곡 - 멜로디 악보.pdf", "document");
    assert.equal(r1.ok, true);
    assert.equal(r1.via, "picker");
    const r2 = await saveBlob(blob("png", "image/png"), "내 곡 - 악보.png", "image");
    assert.equal(r2.via, "picker");
  });
  assert.equal(calls[0].startIn, "documents");
  assert.equal(calls[1].startIn, "pictures");
  assert.deepEqual(calls[0].types[0].accept["application/pdf"], [".pdf"]);
  assert.deepEqual(calls[1].types[0].accept["image/png"], [".png"]);
  assert.equal(env.writes.length, 2);
});

test("저장 창에서 취소(AbortError)하면 조용히 끝낸다 — 오류도, 내려받기도 없다", async () => {
  const env = makeEnv({
    picker: async () => {
      throw abortError();
    },
  });
  await withEnv(env, async () => {
    const r = await saveBlob(blob(), "내 곡 - 멜로디 악보.pdf", "document");
    assert.deepEqual(r, { ok: false, reason: "aborted" });
    assert.equal(env.clicks.length, 0);
  });
});

test("저장 창을 못 쓰는 기기 — 일반 내려받기(<a download>)로 안전하게 대신한다", async () => {
  const env = makeEnv();
  await withEnv(env, async () => {
    const r = await saveBlob(blob(), "내 곡 - 멜로디 악보.pdf", "document");
    assert.equal(r.ok, true);
    assert.equal(r.via, "download");
    assert.equal(env.clicks.length, 1);
    assert.equal(env.clicks[0].download, "내 곡 - 멜로디 악보.pdf");
  });
});

test("휴대폰처럼 나눠 주기(share)가 되면 저장할 곳 고르기 창으로 보낸다 — 취소는 조용히", async () => {
  const shared = [];
  const env = makeEnv({
    share: async (d) => {
      shared.push(d);
    },
    canShare: () => true,
  });
  await withEnv(env, async () => {
    const r = await saveBlob(blob(), "내 곡 - 멜로디 악보.pdf", "document");
    assert.equal(r.via, "share");
  });
  assert.equal(shared.length, 1);
  assert.equal(shared[0].files[0].name, "내 곡 - 멜로디 악보.pdf");

  const envAbort = makeEnv({
    share: async () => {
      throw abortError();
    },
    canShare: () => true,
  });
  await withEnv(envAbort, async () => {
    const r = await saveBlob(blob(), "내 곡 - 멜로디 악보.pdf", "document");
    assert.equal(r.reason, "aborted");
    assert.equal(envAbort.clicks.length, 0);
  });
});

/* ------------------------------------------------------------ 주소에서 저장 (같은 주소 먼저 → 실패 시 직접 주소) */
test("saveFromUrl — 저장 창을 먼저 열고, 같은 사이트 주소(fetchUrl)로 받아 쓴다", async () => {
  const order = [];
  const fetched = [];
  const env = makeEnv({
    picker: async (opts) => {
      order.push("picker");
      return handleRecorder(env.writes, opts.suggestedName);
    },
    fetchImpl: async (url) => {
      order.push("fetch");
      fetched.push(url);
      return { ok: true, blob: async () => blob("stream-pdf") };
    },
  });
  await withEnv(env, async () => {
    const r = await saveFromUrl({ name: "내 곡 - 멜로디 악보.pdf", kind: "document", fetchUrl: "/api/score/x/file?key=melody_pdf", fallbackUrl: "https://r2.example/signed" });
    assert.equal(r.ok, true);
    assert.equal(r.via, "picker");
  });
  assert.deepEqual(order, ["picker", "fetch"]);
  assert.equal(fetched[0], "/api/score/x/file?key=melody_pdf");
  assert.equal(env.writes.length, 1);
});

test("saveFromUrl — 미리 받아 둔 blob이 있으면 네트워크 없이 바로 쓴다", async () => {
  const env = makeEnv({
    picker: async (opts) => handleRecorder(env.writes, opts.suggestedName),
    fetchImpl: async () => {
      throw new Error("fetch 하면 안 됨");
    },
  });
  await withEnv(env, async () => {
    const r = await saveFromUrl({ name: "내 곡 - 멜로디 악보.pdf", fetchUrl: "/x", blob: blob("prefetched") });
    assert.equal(r.ok, true);
    assert.equal(env.writes.length, 1);
  });
});

test("saveFromUrl — 파일을 못 받으면(CORS·네트워크) 직접 주소로 새 창/내려받기로 넘어가고 이유를 알린다", async () => {
  const env = makeEnv({
    picker: async (opts) => handleRecorder(env.writes, opts.suggestedName),
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await withEnv(env, async () => {
    const r = await saveFromUrl({ name: "내 곡 - 멜로디 악보.pdf", fetchUrl: "/x", fallbackUrl: "https://r2.example/signed" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "fetch_failed");
    assert.match(r.message, /새 창/);
  });
  assert.equal(env.clicks.length, 1);
  assert.equal(env.clicks[0].href, "https://r2.example/signed");
  assert.equal(env.clicks[0].target, "_blank");
});

test("saveFromUrl — 저장 창이 없으면 받아서 내려받기(또는 나눠 주기)로 저장한다", async () => {
  const env = makeEnv({ fetchImpl: async () => ({ ok: true, blob: async () => blob("data") }) });
  await withEnv(env, async () => {
    const r = await saveFromUrl({ name: "내 곡 - 멜로디 악보.pdf", fetchUrl: "/x" });
    assert.equal(r.ok, true);
    assert.equal(r.via, "download");
    assert.equal(env.clicks.length, 1);
  });
});

/* ------------------------------------------------------------ 폴더 한 번에 저장 (showDirectoryPicker) */
function fakeDir(env, failNames = []) {
  return {
    async getFileHandle(name) {
      return {
        async createWritable() {
          let buf = null;
          return {
            async write(d) {
              buf = d;
            },
            async close() {
              if (failNames.includes(name)) throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
              env.writes.push({ name, blob: buf });
            },
          };
        },
      };
    },
  };
}

test("saveAllToFolder — 폴더를 한 번 고르면 여러 파일을 그 폴더에 차례로 저장하고 진행률을 알린다", async () => {
  const calls = [];
  const progress = [];
  const env = makeEnv({
    dirPicker: async (opts) => {
      calls.push(opts);
      return fakeDir(env);
    },
    fetchImpl: async (url) => ({ ok: true, blob: async () => blob(String(url)) }),
  });
  await withEnv(env, async () => {
    const items = [
      { name: "곡 - 멜로디 악보.pdf", fetchUrl: "/f/1" },
      { name: "곡 - 멜로디 악보 (수정용).musicxml", fetchUrl: "/f/2" },
      { name: "곡 - 멜로디 MIDI.mid", fetchUrl: "/f/3" },
    ];
    const r = await saveAllToFolder(items, (done, total, name) => progress.push(`${done}/${total}:${name}`));
    assert.equal(r.ok, true);
    assert.equal(r.via, "directory");
    assert.deepEqual(r.saved, items.map((i) => i.name));
    assert.deepEqual(r.failed, []);
  });
  assert.equal(calls[0].mode, "readwrite");
  assert.equal(calls[0].startIn, "documents");
  assert.deepEqual(progress, ["1/3:곡 - 멜로디 악보.pdf", "2/3:곡 - 멜로디 악보 (수정용).musicxml", "3/3:곡 - 멜로디 MIDI.mid"]);
  assert.equal(env.writes.length, 3);
});

test("saveAllToFolder — 일부 파일이 실패해도 나머지를 계속 저장하고 실패한 파일 이름을 돌려준다", async () => {
  const env = makeEnv({
    dirPicker: async () => fakeDir(env, []),
    fetchImpl: async (url) => {
      if (url === "/f/2") throw new Error("network");
      return { ok: true, blob: async () => blob("ok") };
    },
  });
  await withEnv(env, async () => {
    const items = [
      { name: "a.pdf", fetchUrl: "/f/1" },
      { name: "b.musicxml", fetchUrl: "/f/2" },
      { name: "c.mid", fetchUrl: "/f/3" },
    ];
    const r = await saveAllToFolder(items);
    assert.equal(r.ok, false);
    assert.equal(r.via, "directory");
    assert.deepEqual(r.saved, ["a.pdf", "c.mid"]);
    assert.deepEqual(r.failed, [{ name: "b.musicxml", reason: "fetch_failed" }]);
  });
  assert.equal(env.writes.length, 2);
});

test("saveAllToFolder — 폴더 고르기에서 취소하면 aborted, 아예 없는 기기면 unsupported", async () => {
  const envAbort = makeEnv({
    dirPicker: async () => {
      throw abortError();
    },
  });
  await withEnv(envAbort, async () => {
    const r = await saveAllToFolder([{ name: "a.pdf", fetchUrl: "/f/1" }]);
    assert.equal(r.reason, "aborted");
    assert.equal(r.saved.length, 0);
  });
  const envNone = makeEnv();
  await withEnv(envNone, async () => {
    assert.equal(canPickFolder(), false);
    const r = await saveAllToFolder([{ name: "a.pdf", fetchUrl: "/f/1" }]);
    assert.equal(r.reason, "unsupported");
    assert.equal(r.via, "none");
    assert.equal(envNone.clicks.length, 0);
  });
});

test("saveBlobs — 사진 여러 장은 폴더 한 번에 저장, 폴더가 안 되면 내려받기로 대신한다", async () => {
  const env = makeEnv({ dirPicker: async () => fakeDir(env), fetchImpl: async () => ({ ok: true, blob: async () => blob("x") }) });
  await withEnv(env, async () => {
    const items = [
      { name: "곡 - 악보 1장.png", blob: blob("p1", "image/png") },
      { name: "곡 - 악보 2장.png", blob: blob("p2", "image/png") },
    ];
    const r = await saveBlobs(items, "image");
    assert.equal(r.ok, true);
    assert.equal(r.via, "directory");
  });
  assert.equal(env.writes.length, 2);

  const envNoDir = makeEnv();
  await withEnv(envNoDir, async () => {
    const items = [
      { name: "곡 - 악보 1장.png", blob: blob("p1", "image/png") },
      { name: "곡 - 악보 2장.png", blob: blob("p2", "image/png") },
    ];
    const r = await saveBlobs(items, "image");
    assert.equal(r.ok, true);
    assert.equal(r.via, "download");
  });
  assert.equal(envNoDir.clicks.length, 2);

  const files = [new File(["x"], "a.png", { type: "image/png" })];
  const envNoShare = makeEnv();
  await withEnv(envNoShare, async () => {
    assert.equal(canShareFiles(files), false);
  });
});

/* ------------------------------------------------------------ 악보 그림 미리보기·사진(PNG) */
const sampleScore = {
  v: 1,
  title: "작은 종을 울리며",
  bpm: 92,
  beats: 4,
  key: "C",
  fifths: 0,
  bars: Array.from({ length: 10 }, (_, i) => ({
    events: [
      { rest: false, step: "C", alter: 0, octave: 5, dur: 4, pos: 0, lyric: `가${i + 1}` },
      { rest: false, step: "D", alter: 1, octave: 5, dur: 4, pos: 4, lyric: "나" },
      { rest: true, dur: 8, pos: 8 },
    ],
    chords: [{ beat: 0, symbol: "C" }, { beat: 2, symbol: "G7" }],
  })),
  satb: null,
  duet: null,
};

test("buildScoreSheets — 제목·마디·가사·코드를 그린 SVG 를 만들고, 크게 보기(마디 수)에 따라 쪽이 달라진다", () => {
  const pages4 = buildScoreSheets(sampleScore, { barsPerRow: 4, maxHeight: 5000 });
  assert.equal(pages4.length, 1);
  const svg = pages4[0].svg;
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1000"/);
  assert.match(svg, /작은 종을 울리며/);
  assert.match(svg, /♩=92 · 4\/4박자 · 조 C · 10마디/);
  assert.match(svg, />C<\/text>/);
  assert.match(svg, />가1<\/text>/);
  assert.match(svg, /<ellipse /);
  assert.equal(pages4[0].width, 1000);
  assert.ok(pages4[0].height > 200 && pages4[0].height < 5000);

  const pages1 = buildScoreSheets(sampleScore, { barsPerRow: 1, maxHeight: 5000 });
  assert.ok(pages1[0].height > pages4[0].height, "한 줄에 1마디면 더 길고 크게 그린다");
  const multi = buildScoreSheets(sampleScore, { barsPerRow: 4, maxHeight: 420 });
  assert.ok(multi.length > 1, "한 장이 넘치면 여러 장으로 나눈다");
  assert.match(multi[0].svg, /\(1\/\d+장\)/);
});

test("scoreSections — 4부가 있으면 소프라노·알토·테너·베이스, 2부면 소프라노·알토를 함께 그린다", () => {
  const satb = {
    ...sampleScore,
    satb: { S: sampleScore.bars, A: sampleScore.bars, T: sampleScore.bars, B: sampleScore.bars },
  };
  const secs = scoreSections(satb);
  assert.equal(secs.length, 2);
  assert.deepEqual(secs[1].voices.map((v) => v.id), ["S", "A", "T", "B"]);
  assert.equal(secs[1].voices[3].clef, "bass");
  const svg = buildScoreSheets(satb, { barsPerRow: 4, maxHeight: 99999 })[0].svg;
  assert.match(svg, /4부 혼성 합창 \(SATB\)/);
  assert.match(svg, /소프라노/);
  assert.match(svg, /베이스/);

  const duet = { ...sampleScore, duet: { S: sampleScore.bars, A: sampleScore.bars } };
  assert.deepEqual(scoreSections(duet)[1].voices.map((v) => v.id), ["S", "A"]);
});

test("barSvg — 음표·임시표·쉼표·가사를 그리고 제목은 HTML 특수문자를 막는다", () => {
  const one = barSvg(sampleScore.bars[0], 0, 4, "treble");
  assert.match(one, /♯/);
  assert.match(one, /쉼/);
  assert.match(one, /<line /);
  const page = buildScoreSheets({ ...sampleScore, title: '<script>alert(1)</script>' }, { barsPerRow: 4, maxHeight: 5000 })[0].svg;
  assert.equal(page.includes("<script>"), false);
  assert.match(page, /&lt;script&gt;/);
});

test("sheetVoices · voices 옵션 — 성부를 골라 한 성부만 크게 미리 볼 수 있다", () => {
  assert.deepEqual(scoreSections(sampleScore).length, 1);
  assert.deepEqual(sheetVoices(sampleScore).map((v) => v.id), ["melody"]);
  const satb = { ...sampleScore, satb: { S: sampleScore.bars, A: sampleScore.bars, T: sampleScore.bars, B: sampleScore.bars } };
  assert.deepEqual(sheetVoices(satb).map((v) => v.id), ["melody", "S", "A", "T", "B"]);
  const onlyA = buildScoreSheets(satb, { barsPerRow: 2, maxHeight: 5000, voices: ["A"] });
  assert.equal(onlyA.length, 1);
  assert.equal(onlyA[0].svg.includes("4부 혼성 합창"), false);
  assert.equal(onlyA[0].svg.includes("소프라노"), false);
  const all = buildScoreSheets(satb, { barsPerRow: 2, maxHeight: 99999 });
  assert.ok(all[0].height > onlyA[0].height * 3, "전체 보기는 4부까지 그려 훨씬 길다");
});

test("sheetImageName — 한 장이면 '제목 - 악보.png', 여러 장이면 장 번호를 붙인다", () => {
  assert.equal(sheetImageName("내 곡", 0, 1), "내 곡 - 악보.png");
  assert.equal(sheetImageName("내 곡", 1, 3), "내 곡 - 악보 2장.png");
});

/* ------------------------------------------------------------ 화면 문구·연결 (쉬운 말만, 개발 용어 금지) */
test("저장 칸 — 📄 문서(PDF)로 저장 · 🖼️ 이미지(사진)로 저장 · 📁 저장할 폴더 고르기 + 쉽게 쓴 한 줄 안내", () => {
  assert.match(resultView, /📄 문서\(PDF\)로 저장/);
  assert.match(resultView, /🖼️ 이미지\(사진\)로 저장/);
  assert.match(resultView, /📁 저장할 폴더 고르기/);
  assert.match(resultView, /문서\(PDF\)나 사진\(이미지\) 폴더에 바로 저장할 수 있어요\./);
  // startIn: 문서 → documents, 사진 → pictures (save-file 안에서 파일 종류로 정한다)
  assert.match(saveFileSrc, /startIn: startFolderFor\(kind\)/);
  assert.match(saveFileSrc, /if \(kind === "image"\) return "pictures";/);
  assert.match(resultView, /kind: "document"/);
  assert.match(resultView, /saveBlob\(items\[0\]\.blob, items\[0\]\.name, "image"\)/);
  // 개발·브라우저 용어를 화면 문구로 쓰지 않는다
  for (const bad of ["크롬", "엣지", "브라우저", "공유 시트"]) {
    assert.equal(resultView.includes(bad), false, `화면 문구에 '${bad}' 가 남아 있으면 안 된다`);
  }
  const visibleStrings = resultView.match(/"[^"\n]*[\uAC00-\uD7A3][^"\n]*"/g) ?? [];
  for (const s of visibleStrings) {
    assert.equal(/\bAPI\b/.test(s), false, `화면 문구에 API 가 있으면 안 된다: ${s}`);
    assert.equal(/\bCORS\b/.test(s), false, `화면 문구에 CORS 가 있으면 안 된다: ${s}`);
  }
});

test("완성되면 그 자리에서 — 두 화면 모두 완성 카드에 미리보기·저장 칸을 바로 펼치고, 완료 순간 부드럽게 스크롤한다", () => {
  for (const src of [studio, panel]) {
    assert.match(src, /<ScoreResultView/);
    assert.match(src, /streamFiles=\{j\.streamFiles\}/);
    // 만드는 중(queued) → 완성(done) 전환 감지 + 헤더를 피해 부드럽게 스크롤
    assert.match(src, /prev\[j\.id\] === "queued"/);
    assert.match(src, /window\.scrollTo\(\{ top: Math\.max\(0, top\), behavior: "smooth" \}\)/);
    assert.match(src, /querySelector\("header"\)\?\.getBoundingClientRect\(\)\.height/);
  }
  // 미리보기는 접힌 details·버튼 뒤에 숨지 않고 완성 카드 안에 그대로 있다 (ScoreResultView 안: data-score-preview)
  assert.match(resultView, /data-score-preview/);
  assert.match(resultView, /data-score-preview-zoom/);
  assert.match(resultView, /data-score-preview-open/);
  assert.match(resultView, /data-score-preview-voice=/);
  assert.match(resultView, /PDF 새 탭에서 열기/);
  assert.ok(resultView.indexOf("data-score-preview") > 0 && resultView.indexOf("data-score-preview") < resultView.indexOf("data-score-save-bar"));
  // 파일 목록은 <a> 대신 저장 버튼으로 — 17종 파일 목록 그대로
  assert.match(resultView, /export function ScoreFileButton/);
  assert.match(studio, /<ScoreFileButton/);
  assert.match(panel, /<ScoreFileButton/);
  assert.match(editor, /<ScoreFileButton/);
  assert.equal(studio.includes('href={u} className="btn-sub'), false);
  assert.equal(panel.includes('href={u} className="btn-sub'), false);
  // 기존 편집 기능은 그대로
  assert.match(studio, /<ScoreEditor jobId=\{j\.id\} initial=\{editor\.detail\}/);
  assert.match(panel, /<ScoreEditor jobId=\{j\.id\} initial=\{editor\.detail\}/);
  assert.match(editor, /data-score-transpose-select/);
  assert.match(editor, /data-score-play/);
  assert.match(editor, /data-score-save/);
});

test("같은 주소 파일 통로 — 서명 토큰 검증 · inline 보기 · 수정본 우선", () => {
  const route = read("../src/app/api/score/[jobId]/file/route.ts");
  assert.match(route, /verifyFileToken\(jobId, key, sp\.get\("ts"\), sp\.get\("sig"\)\)/);
  assert.match(route, /inline \? "inline" : "attachment"/);
  assert.match(route, /sp\.get\("inline"\) === "1"/);
  assert.match(route, /fileKey\(jobId, k, rev\)/);
  assert.match(route, /fileKey\(jobId, k, null\)/);
  assert.match(route, /accept-ranges/);
  const server = read("../src/lib/score/score-server.ts");
  assert.match(server, /export function fileToken/);
  assert.match(server, /export function verifyFileToken/);
  assert.match(server, /export function streamFilesFor/);
  const listRoute = read("../src/app/api/score/route.ts");
  assert.match(listRoute, /streamFiles: streamFilesFor\(row\.id, files\)/);
  const detailRoute = read("../src/app/api/score/[jobId]/route.ts");
  assert.match(detailRoute, /streamFiles: streamFilesFor\(job\.id, files\)/);
});

test("음자리표·붙임줄 — 테너는 8 붙은 높은음자리표, 베이스는 낮은음자리표, 이어지는 음은 붙임줄로 그린다", () => {
  const satb = { ...sampleScore, satb: { S: sampleScore.bars, A: sampleScore.bars, T: sampleScore.bars, B: sampleScore.bars } };
  assert.deepEqual(sheetVoices(satb).map((v) => v.clef), ["treble", "treble", "treble", "treble8", "bass"]);
  const svg = buildScoreSheets(satb, { barsPerRow: 4, maxHeight: 99999 })[0].svg;
  for (const c of ["treble", "treble8", "bass"]) assert.ok(svg.includes(`data-clef="${c}"`), c);
  assert.match(clefSvg("treble8"), />8<\/text>/);
  // 테너 E3 은 8 붙은 높은음자리표의 맨 아래 줄(y=68)
  const e3 = { events: [{ rest: false, step: "E", alter: 0, octave: 3, dur: 16, pos: 0 }], chords: [] };
  assert.match(barSvg(e3, 0, 4, "treble8"), /cy="68\.0"/);
  const tied = { events: [{ rest: false, step: "F", alter: 1, octave: 4, dur: 16, pos: 0, tie: "stop" }], chords: [] };
  assert.match(barSvg(tied, 0, 4, "treble"), /data-tie="1"/);
  assert.equal(barSvg(tied, 0, 4, "treble").includes("♯"), false);
});

test("수정본 저장 뒤 — 예전 PDF 를 쓰지 않고, 파일 통로는 저장해 두지 않는다", () => {
  assert.match(resultView, /pdfBlobRef\.current\.url === effStream\[docKey\]/);
  assert.match(resultView, /setDetail\(null\)/);
  const route = read("../src/app/api/score/[jobId]/file/route.ts");
  assert.match(route, /"cache-control": "private, no-store"/);
  assert.doesNotMatch(route, /max-age/);
});

test("safeFileName — 아주 긴 제목이어도 확장자와 파일 종류 이름을 지킨다", () => {
  const t = "가".repeat(120);
  const pdf = safeFileName(`${t} - 멜로디 악보.pdf`);
  const mid = safeFileName(`${t} - 멜로디 MIDI.mid`);
  assert.ok(pdf.length <= 120 && pdf.endsWith(" - 멜로디 악보.pdf"));
  assert.ok(mid.endsWith(" - 멜로디 MIDI.mid"));
});
