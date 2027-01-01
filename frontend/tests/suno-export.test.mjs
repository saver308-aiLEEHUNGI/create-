// K-AI MUSIC 가사·프롬프트 도우미 개편 (2027-01-01) —
//   ① 맨 위 제작 순서 4단계  ② 순서대로 정리한 화면  ③ 내 파일로 저장·복사(TXT·DOCX·폴더)  ④ 내 수노(Suno) 열기
// 실행: node --test tests/suno-export.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildSunoExport,
  buildTxtFile,
  buildDocxBytes,
  safeFileBase,
  formatDateLabel,
  crc32,
  zipStore,
} from "../src/components/studio/suno-export.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const helper = read("../src/components/studio/SunoPromptHelper.tsx");
const studio = read("../src/components/studio/StudioView.tsx");
const css = read("../src/app/globals.css");

const SAMPLE = {
  title: "비 오는 팽성역",
  lyrics: "[Intro]\n비가 내리는 밤\n\n[Chorus]\n그대가 보고 싶어",
  stylePrompt: "sung in Korean, emotional Korean ballad, ~72 BPM, female lead vocal, soft piano",
  excludePrompt: "heavy metal, EDM drop, muddy mix",
  langLabel: "한국어",
  now: new Date(2027, 0, 1, 21, 5, 0),
};

test("저장 세트 — 곡 제목 · 날짜 · 스타일 프롬프트 · 제외 스타일 · 가사 전체가 한 세트로 묶인다", () => {
  const set = buildSunoExport(SAMPLE);
  assert.equal(set.title, "비 오는 팽성역");
  assert.equal(set.dateLabel, "2027-01-01");
  assert.equal(set.displayTitle, "비 오는 팽성역");
  assert.equal(set.fileBase, "비 오는 팽성역");
  assert.deepEqual(
    set.sections.map((s) => s.key),
    ["title", "style", "exclude", "lyrics"],
  );
  // 각 절에 수노의 어느 칸에 붙여넣는지가 함께 적힌다
  assert.ok(set.sections.find((s) => s.key === "style").hint.includes("Styles"));
  assert.ok(set.sections.find((s) => s.key === "exclude").hint.includes("Exclude Styles"));
  assert.ok(set.sections.find((s) => s.key === "lyrics").hint.includes("Lyrics"));
  // 전체 복사 · TXT 본문에 다섯 가지가 모두 들어간다
  for (const must of [
    "비 오는 팽성역",
    "2027-01-01",
    "K-AI MUSIC 가사·프롬프트 도우미",
    "한국어",
    "[곡 제목]",
    "[스타일 프롬프트]",
    "sung in Korean, emotional Korean ballad, ~72 BPM, female lead vocal, soft piano",
    "[제외 스타일]",
    "heavy metal, EDM drop, muddy mix",
    "[가사]",
    "[Intro]\n비가 내리는 밤\n\n[Chorus]\n그대가 보고 싶어",
  ]) {
    assert.ok(set.txt.includes(must), `전체 텍스트에 「${must}」 누락`);
  }
  assert.ok(set.txt.endsWith("\n"));
  // 절 순서: 제목 → 스타일 → 제외 → 가사
  const order = ["[곡 제목]", "[스타일 프롬프트]", "[제외 스타일]", "[가사]"].map((k) => set.txt.indexOf(k));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("저장 세트 — 빈 항목 · 구조 템플릿 · 연주곡 · 제목 없음 처리", () => {
  // 제외 스타일이 비면 그 절을 뺀다
  const noExclude = buildSunoExport({ ...SAMPLE, excludePrompt: "   " });
  assert.deepEqual(
    noExclude.sections.map((s) => s.key),
    ["title", "style", "lyrics"],
  );
  assert.ok(!noExclude.txt.includes("[제외 스타일]"));
  // 제목이 비면 파일 이름은 날짜 기반, 본문 첫 줄은 ‘제목 없는 곡’
  const noTitle = buildSunoExport({ ...SAMPLE, title: "   " });
  assert.equal(noTitle.title, "");
  assert.equal(noTitle.displayTitle, "제목 없는 곡");
  assert.equal(noTitle.fileBase, "K-AI_MUSIC_가사_2027-01-01");
  assert.ok(!noTitle.sections.some((s) => s.key === "title"));
  assert.ok(noTitle.txt.startsWith("제목 없는 곡\n"));
  // 가사가 아직 없으면 [가사] 절 없이 안내 한 줄
  const noLyrics = buildSunoExport({ ...SAMPLE, lyrics: "  " });
  assert.ok(!noLyrics.sections.some((s) => s.key === "lyrics"));
  assert.ok(noLyrics.txt.includes("아직 가사가 없어요"));
  // 구조 템플릿(5개국어)은 완성 가사가 아니라고 파일 안에 적는다
  const tpl = buildSunoExport({ ...SAMPLE, template: true });
  assert.ok(tpl.txt.includes("아직 완성 가사가 아닌 구조 템플릿"));
  assert.ok(buildDocxBytes(tpl, { template: true }).length > 0);
  // 연주곡은 ‘연주 가이드’로 표기
  const inst = buildSunoExport({ ...SAMPLE, instrumental: true });
  assert.equal(inst.sections.find((s) => s.key === "lyrics").label, "연주 가이드");
  assert.ok(inst.txt.includes("연주곡"));
});

test("파일 이름 안전 처리 — 금지 문자 제거 · 빈 이름 대체 · 그래핌 단위 60자 컷", () => {
  assert.equal(safeFileBase("비 오는 팽성역 / 테스트:제목", "2027-01-01"), "비 오는 팽성역 테스트 제목");
  assert.equal(safeFileBase('a\\b/c:d*e?f"g<h>i|j', "2027-01-01"), "a b c d e f g h i j");
  assert.equal(safeFileBase("   ", "2027-01-01"), "K-AI_MUSIC_가사_2027-01-01");
  assert.equal(safeFileBase("...", "2027-01-01"), "K-AI_MUSIC_가사_2027-01-01");
  assert.equal(safeFileBase("a\nb", "2027-01-01"), "a b");
  const long = safeFileBase("가".repeat(80), "2027-01-01");
  assert.ok(long.length <= 60);
  // 이모지(서러게이트 쌍)가 경계에 걸려도 반쪽이 남지 않는다
  const emoji = safeFileBase("가".repeat(59) + "😀😀", "2027-01-01");
  assert.ok(!/[\uD800-\uDBFF]$/.test(emoji), "서러게이트 반쪽이 끝에 남으면 안 된다");
  assert.equal(formatDateLabel(new Date(2027, 10, 3)), "2027-11-03");
});

test("메모(TXT) — BOM 포함 UTF-8 · 윈도우 메모장에서도 한글 안 깨짐", () => {
  const set = buildSunoExport(SAMPLE);
  const txt = buildTxtFile(set);
  assert.equal(txt.charCodeAt(0), 0xfeff);
  assert.equal(txt.slice(1), set.txt);
  const bytes = new TextEncoder().encode(txt);
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

/* 최소 zip 판독기 — 저장(무압축) 항목 이름·내용·CRC 를 그대로 확인한다 */
function readStoreZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = {};
  let pos = 0;
  while (dv.getUint32(pos, true) === 0x04034b50) {
    const crc = dv.getUint32(pos + 14, true);
    const size = dv.getUint32(pos + 18, true);
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);
    const name = new TextDecoder().decode(bytes.slice(pos + 30, pos + 30 + nameLen));
    const data = bytes.slice(pos + 30 + nameLen + extraLen, pos + 30 + nameLen + extraLen + size);
    entries[name] = { crc, size, data, text: new TextDecoder().decode(data) };
    pos += 30 + nameLen + extraLen + size;
  }
  return entries;
}

test("문서(DOCX) — 최소 OOXML zip · Word/한글에서 여는 3개 부품 · 제목·스타일·제외·가사가 문단으로 들어간다", () => {
  const set = buildSunoExport(SAMPLE);
  const docx = buildDocxBytes(set, { langLabel: "한국어" });
  // zip 시그니처
  assert.deepEqual([...docx.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  // 끝에 EOCD
  const end = new DataView(docx.buffer, docx.byteOffset + docx.length - 22, 22);
  assert.equal(end.getUint32(0, true), 0x06054b50);
  assert.equal(end.getUint16(10, true), 3, "항목 3개");
  const entries = readStoreZip(docx);
  assert.deepEqual(Object.keys(entries), ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  for (const [name, e] of Object.entries(entries)) {
    assert.equal(crc32(e.data), e.crc, `${name} CRC 불일치`);
    assert.equal(e.size, e.data.length);
  }
  const doc = entries["word/document.xml"].text;
  assert.ok(doc.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'));
  assert.ok(doc.includes('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'));
  for (const must of ["비 오는 팽성역", "2027-01-01", "[스타일 프롬프트]", "[제외 스타일]", "[가사]", "[Chorus]", "그대가 보고 싶어"]) {
    assert.ok(doc.includes(must), `document.xml 에 「${must}」 누락`);
  }
  assert.ok(doc.includes("soft piano"));
  // XML 특수문자는 이스케이프된다
  const tricky = buildSunoExport({ ...SAMPLE, lyrics: "A & B <c> \"d\" 'e'" });
  const trickyDoc = readStoreZip(buildDocxBytes(tricky))["word/document.xml"].text;
  assert.ok(trickyDoc.includes("A &amp; B &lt;c&gt; &quot;d&quot; &apos;e&apos;"));
  assert.ok(!/<w:t[^>]*>[^<]*<c>/.test(trickyDoc));
  // Content_Types 에 문서 부품이 등록된다
  assert.ok(entries["[Content_Types].xml"].text.includes("/word/document.xml"));
  assert.ok(entries["_rels/.rels"].text.includes("word/document.xml"));
  // 표준 CRC 벡터
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  // zipStore 무압축 왕복
  const z = zipStore([{ name: "a.txt", data: new TextEncoder().encode("hi") }]);
  assert.equal(readStoreZip(z)["a.txt"].text, "hi");
});

test("도우미 화면 — 맨 위 제작 과정 4단계 소개 → 순서대로 ① ② ③ ④ 섹션", () => {
  // 4단계 순서 안내(맨 위)
  assert.match(helper, /const FLOW_STEPS: \{ n: number; title: string; desc: string \}\[\] = \[/);
  const flowBlock = helper.slice(helper.indexOf("const FLOW_STEPS"), helper.indexOf("/** 폴더 저장"));
  const nums = [...flowBlock.matchAll(/\{ n: (\d), title: "([^"]+)"/g)].map((m) => [Number(m[1]), m[2]]);
  assert.equal(nums.length, 4);
  assert.deepEqual(nums.map((x) => x[0]), [1, 2, 3, 4]);
  assert.match(nums[0][1], /곡 분위기·주제 고르기/);
  assert.match(nums[1][1], /가사·제목·스타일 프롬프트 만들기/);
  assert.match(nums[2][1], /내 파일로 저장 · 복사/);
  assert.match(nums[3][1], /내 수노\(Suno\)로 붙여넣기/);
  assert.match(helper, /data-sph="flow"/);
  assert.match(helper, /data-sph=\{`flow-\$\{s\.n\}`\}/);
  assert.match(helper, /가사·프롬프트는 이 4단계 순서로 위에서 아래로 한 번에 끝나요/);
  // 본문 순서: flow → ① → ② → ③ → ④ → 안내
  const marks = ['data-sph="flow"', 'id="sph-step-1"', 'id="sph-step-2"', 'id="sph-step-3"', 'id="sph-step-4"', 'data-sph="go-studio"'];
  const idx = marks.map((m) => helper.indexOf(m));
  assert.ok(idx.every((i) => i > 0), "단계 표식 누락");
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, "화면이 ①→②→③→④ 순서가 아니다");
  // ① 안에 장르·분위기·보컬·템포·주제·제목·가사 언어가 들어간다
  const step1 = helper.slice(helper.indexOf('id="sph-step-1"'), helper.indexOf('id="sph-step-2"'));
  for (const k of ['data-sph={`genre-', 'data-sph="mood-more"', 'data-sph={`vocal-', 'data-sph={`tempo-', 'data-sph="clean-mix"', 'data-sph="theme-more"', 'data-sph="song-title"', 'data-sph="story-input"', 'aria-label="가사 언어 선택 (7개국어)"']) {
    assert.ok(step1.includes(k), `①단계에 ${k} 누락`);
  }
  // ② 안에 만들기(무료 초안 · AI · 외부 요청문)와 가사·스타일 프롬프트 결과가 들어간다
  const step2 = helper.slice(helper.indexOf('id="sph-step-2"'), helper.indexOf('id="sph-step-3"'));
  for (const k of ['data-sph="generate-lyrics"', 'data-sph="ai-lyrics"', 'data-sph="copy-external-prompt"', 'data-sph="lyrics-box"', 'className="sph-outputs mt-3"', 'data-sph={`out-${o.key}`}']) {
    assert.ok(step2.includes(k), `②단계에 ${k} 누락`);
  }
});

test("③ 내 파일로 저장·복사 — 1탭 개별 복사 4종 + 전체 복사 + 메모(TXT)·문서(DOCX)·폴더", () => {
  const step3 = helper.slice(helper.indexOf('id="sph-step-3"'), helper.indexOf('id="sph-step-4"'));
  // 원클릭 개별 복사 — 제목 / 가사 / 스타일 프롬프트 / 제외 스타일 + 전체
  for (const k of ['data-sph="copy-title"', 'data-sph="copy-lyrics"', 'data-sph="copy-style"', 'data-sph="copy-exclude"', 'data-sph="copy-all"']) {
    assert.ok(step3.includes(k), `③단계에 ${k} 누락`);
  }
  assert.ok(step3.includes("📋 제목 복사"));
  assert.ok(step3.includes("📋 가사 복사"));
  assert.ok(step3.includes("📋 스타일 프롬프트 복사"));
  assert.ok(step3.includes("📋 전체 복사 (메모장·카톡 보관용 한 세트 — 수노에는 칸마다 따로 붙여넣기)"));
  assert.match(step3, /onClick=\{\(\) => void handleCopy\("title", savedTitle\)\}/);
  assert.match(step3, /onClick=\{\(\) => void handleCopy\("style", effectiveStylePrompt\)\}/);
  assert.match(step3, /onClick=\{\(\) => void handleCopy\("all", exportSet\.txt\)\}/);
  assert.match(step3, /onClick=\{\(\) => copyLyricsWithAutoSave\(/);
  // 파일 저장 — 개발 용어 없이 쉬운 말
  for (const k of ['data-sph="save-txt"', 'data-sph="save-docx"', 'data-sph="save-folder"']) {
    assert.ok(step3.includes(k), `③단계에 ${k} 누락`);
  }
  assert.ok(step3.includes("📄 메모(TXT)로 저장"));
  assert.ok(step3.includes("📝 문서(DOCX)로 저장"));
  assert.ok(step3.includes("📁 저장할 폴더 고르기"));
  // 배선
  assert.match(helper, /buildSunoExport, buildTxtFile, buildDocxBytes, DOCX_MIME/);
  assert.match(helper, /function handleSaveTxt\(\)/);
  assert.match(helper, /function handleSaveDocx\(\)/);
  assert.match(helper, /async function handleSaveFolder\(\)/);
  assert.match(helper, /showDirectoryPicker/);
  assert.match(helper, /dir\.getFileHandle\(f\.name, \{ create: true \}\)/);
  assert.match(helper, /const w = await fh\.createWritable\(\);\s*await w\.write\(f\.blob\);\s*await w\.close\(\);/);
  assert.match(helper, /a\.download = name;/);
  assert.match(helper, /URL\.createObjectURL\(blob\)/);
  // 폴더 고르기를 지원하지 않으면 즉시 다운로드로 대체
  assert.match(helper, /if \(typeof picker !== "function"\) \{\s*const fallbackName = `\$\{exportSet\.fileBase\}\.txt`;\s*setFileMsg\(null\);\s*downloadBlob\(fallbackName, makeTxtBlob\(\)\);/);
  assert.match(helper, /폴더 고르기를 지원하지 않아 📄 메모\(TXT\) ‘\$\{fallbackName\}’로 바로 받았어요/);
  // 같은 이름의 파일이 있으면 덮어쓰지 않고 ‘(2)’ 이름을 찾아 저장한다
  assert.match(helper, /async function pickFreeFileName\(dir: DirHandleLike, base: string, ext: string\)/);
  assert.match(helper, /const name = i === 1 \? `\$\{base\}\.\$\{ext\}` : `\$\{base\} \(\$\{i\}\)\.\$\{ext\}`;/);
  assert.match(helper, /const txtName = await pickFreeFileName\(dir, exportSet\.fileBase, "txt"\);/);
  assert.match(helper, /const docxName = await pickFreeFileName\(dir, exportSet\.fileBase, "docx"\);/);
  // 취소(AbortError)는 오류가 아니라 안내만
  assert.match(helper, /name === "AbortError"/);
  // 다시 누르면 이전 성공 문구가 남지 않게 먼저 지운다
  assert.match(helper, /function handleSaveTxt\(\) \{\s*\n\s*setFileError\(null\);\s*\n\s*setFileMsg\(null\);/);
  assert.match(helper, /async function handleSaveFolder\(\) \{\s*\n\s*setFileError\(null\);\s*\n\s*setFileMsg\(null\);/);
  // 화면이 약속한 내용과 저장 내용이 같다 — 가사가 없으면 ‘가사는 빠졌어요’라고 정직하게
  assert.match(helper, /const titlePart = savedTitle \? "곡 제목 · " : "";/);
  assert.match(helper, /: `\$\{titlePart\}스타일 프롬프트 · 제외 스타일 \(가사는 아직 없어요\)`;/);
  assert.match(helper, /const NO_LYRICS_NOTE =/);
  assert.match(helper, /data-sph="file-contents"/);
  assert.match(helper, /data-sph="save-title-note"/);
  assert.ok(!helper.includes("비워 두면 ‘{genre.name} 가사’로 저장돼요"));
  // 제목을 비우면 화면 제목도 ‘제목 없음’ — 파일 이름·문서 첫 줄과 어긋나지 않는다
  assert.match(helper, /\{savedTitle \|\| "제목 없음"\}/);
});

test("④ 내 수노(Suno) 열기 — 새 탭 안전 링크(noopener,noreferrer) + 2줄 복붙 안내 · 비밀번호는 받지 않는다", () => {
  const step4 = helper.slice(helper.indexOf('id="sph-step-4"'));
  const a = step4.indexOf('href="https://suno.com/create"');
  assert.ok(a > 0, "suno.com/create 링크 누락");
  const tagStart = step4.lastIndexOf("<a", a);
  const tag = step4.slice(tagStart, step4.indexOf(">", a));
  assert.ok(tag.includes('target="_blank"'));
  assert.ok(tag.includes('rel="noopener noreferrer"'));
  assert.ok(tag.includes('data-sph="open-suno"'));
  assert.ok(step4.includes("🎵 내 수노(Suno) 열기 (suno.com/create) ↗"));
  // 3줄 초간단 복붙 안내 — 1 본인 아이디로 로그인 → 2 Custom(Advanced)에서 칸 펼치기 → 3 제목·가사·스타일 붙여넣고 Create
  assert.match(step4, /<b>1<\/b>[^<]*열린 수노\(Suno\)에서 <b>본인 아이디로 로그인<\/b>/);
  assert.match(step4, /<b>2<\/b>[^<]*<b>Custom<\/b>\(최근 화면은 <b>Advanced<\/b>\)을 고르면 Title · Lyrics · Styles · Exclude Styles 칸이 펼쳐져요/);
  assert.match(step4, /<b>3<\/b>[^<]*③에서 복사·저장한 <b>제목<\/b> · <b>가사<\/b> · <b>스타일 프롬프트<\/b>/);
  assert.match(step4, /<b>Create<\/b>/);
  // 절대 수노 비밀번호를 받지 않는다 — 도우미 안에 비밀번호 입력칸이 없다
  assert.ok(!/type="password"/.test(helper), "도우미에 비밀번호 입력칸이 있으면 안 된다");
  assert.ok(!/suno.*(password|비밀번호).*(input|type=)/i.test(helper));
  assert.ok(step4.includes("K-AI MUSIC은 수노(Suno) 비밀번호를 받지 않아요"));
});

test("중복 버튼 정리 — 1단계 이동 버튼 하나 · 가사 상자 안 복사 버튼은 ③으로 모음 · 스타일 요약 상자 제거", () => {
  // 예전 맨 위 ‘↓ 1단계 곡 올리기로’(sph-close) 버튼 제거, 아래 안내의 한 버튼만 남긴다
  assert.ok(!helper.includes("sph-close"), "맨 위 중복 닫기 버튼이 남아 있다");
  assert.equal((helper.match(/onClick=\{onGoStep1\}/g) || []).length, 1, "스튜디오로 가는 버튼은 아래 안내 한 곳만");
  // 예전 가사 상자 안 복사 버튼(가사 전체 복사 · 가사 복사 & Suno 열기 · 구조 태그만 복사)은 ③으로 옮겼다
  assert.ok(!helper.includes('data-sph="copy-open-suno"'), "옛 Suno 열기 버튼이 남아 있다");
  assert.ok(!helper.includes('data-sph="copy-lyric-tags"'), "옛 구조 태그 복사 버튼이 남아 있다");
  assert.equal((helper.match(/data-sph="copy-lyrics"/g) || []).length, 1, "가사 복사 버튼은 ③ 한 곳만");
  // 중복이던 ‘스타일 프롬프트 요약’ 상자 제거
  assert.ok(!helper.includes('data-sph="style-summary"'));
  // 결과 상자의 작은 [📋 복사] 버튼도 걷어내고 ③의 1탭 복사로 일원화
  assert.ok(!/data-sph=\{`copy-\$\{o\.key\}`\}/.test(helper));
});

test("진입 화면 — 홈의 가사·프롬프트(/studio?sph=1)는 도우미만 깔끔하게 보여 주고, 위쪽 ‘스튜디오’ 메뉴로 바로 빠져나온다", () => {
  // sphOnly 는 주소의 sph=1 을 그대로 따라간다 (Next useSearchParams) — 위쪽 스튜디오 메뉴를 누르면 주소가 /studio 로 바뀌며 화면이 스튜디오로 바뀐다
  assert.match(studio, /import \{ useRouter, useSearchParams \} from "next\/navigation";/);
  assert.match(studio, /const router = useRouter\(\);/);
  assert.match(studio, /const searchParams = useSearchParams\(\);/);
  assert.match(studio, /const sphOnly = searchParams\.get\("sph"\) === "1";/);
  assert.ok(!studio.includes("setSphOnly"), "sphOnly 를 state 로 붙잡으면 같은 주소의 스튜디오 메뉴가 안 먹는다");
  assert.match(studio, /if \(sphOnly\) \{\s*\n\s*return \(\s*\n\s*<div className="flex flex-col gap-3" data-studio-sph-only>\s*\n\s*<SunoPromptHelper onGoStep1=\{\(\) => leaveSphOnly\(true\)\} \/>\s*\n\s*<\/div>\s*\n\s*\);\s*\n\s*\}/);
  const only = studio.slice(studio.indexOf("if (sphOnly) {"), studio.indexOf("return (\n    <div className=\"flex flex-col gap-3\">\n      {/* ============ 헤더"));
  // 이 화면에는 믹싱 스튜디오 헤더·업로드 카드가 없다 (제목·순서 안내는 도우미 안에 한 번만)
  assert.ok(!only.includes("AI 믹싱·마스터링 스튜디오"));
  assert.ok(!only.includes("<WorkflowSteps />"));
  assert.ok(!only.includes("data-sph=\"goto-studio\""));
  // ‘곡 올리러 가기’는 주소를 /studio 로 바꾼다 (router.replace) — sphOnly 가 풀리며 스튜디오가 열린다. 도우미는 접고, 스튜디오가 그려진 뒤 1단계로 내려간다
  assert.match(studio, /function leaveSphOnly\(scrollToStep1: boolean\) \{\s*\n\s*setPromptOpen\(false\);\s*\n\s*scrollStep1OnLeaveRef\.current = scrollToStep1;\s*\n\s*router\.replace\("\/studio", \{ scroll: false \}\);/);
  assert.match(studio, /if \(!sphOnly && scrollStep1OnLeaveRef\.current\) \{/);
  // 도우미만 보여 주는 화면에서는 맨 위부터 보이게 화면을 내리지 않는다
  assert.match(studio, /if \(wantsHelper\) \{\s*\n\s*\/\* 도우미만 보여 주는 화면[^\n]*\*\/\s*\n\s*setPromptOpen\(true\);\s*\n\s*return;\s*\n\s*\}/);
  // 화면 이름(AppShell)에 알려 주는 신호
  assert.match(studio, /useEffect\(\(\) => \{\s*\n\s*window\.dispatchEvent\(new Event\("kaim:location-label"\)\);\s*\n\s*\}, \[sphOnly\]\);/);
  // /studio 페이지는 useSearchParams 를 쓰므로 Suspense 로 감싼다
  const page = read("../src/app/studio/page.tsx");
  assert.match(page, /import \{ Suspense \} from "react";/);
  assert.match(page, /<Suspense\s*\n\s*fallback=\{/);
  assert.match(page, /화면을 불러오는 중…/);
  assert.match(page, /<StudioView \/>/);
  // 스튜디오 전체 화면은 그대로 남아 있다 (회귀 방지)
  assert.match(studio, /<WorkflowSteps \/>/);
  assert.match(studio, /<SongHub songId=\{hubSong\?\.id\} title=\{hubSong\?\.title\} active="studio"/);
  assert.match(studio, /<SunoPromptHelper onGoStep1=\{\(\) => step1Ref\.current\?\.scrollIntoView/);
  // 새 화면 CSS
  for (const cls of [".sph-flow", ".sph-flow-step", ".sph-step", ".sph-step-no", ".sph-copy-grid", ".sph-opbtn", ".sph-file-grid", ".sph-filebtn", ".sph-suno-big", ".sph-suno-guide", ".sph-restored", ".sph-details"]) {
    assert.ok(css.includes(`${cls} {`), `${cls} 스타일 누락`);
  }
});

test("구형 브라우저·특수 문자 방어 — Intl.Segmenter 없이도 파일 이름이 만들어지고, U+FFFE/U+FFFF 는 DOCX 에서 걷어낸다", () => {
  const SegOriginal = Intl.Segmenter;
  try {
    // @ts-ignore — 구형 브라우저 흉내
    Intl.Segmenter = undefined;
    assert.equal(safeFileBase("비 오는 팽성역 😀", "2027-01-01"), "비 오는 팽성역 😀");
  } finally {
    Intl.Segmenter = SegOriginal;
  }
  // XML 1.0 이 금지하는 문자(U+FFFE·U+FFFF)가 가사에 있어도 문서가 깨지지 않게 걷어낸다
  const set = buildSunoExport({ ...SAMPLE, lyrics: "비 오는 밤\uFFFF\uFFFE\n다음 줄" });
  const doc = readStoreZip(buildDocxBytes(set))["word/document.xml"].text;
  assert.ok(!doc.includes("\uFFFF"));
  assert.ok(!doc.includes("\uFFFE"));
  assert.ok(doc.includes("비 오는 밤"));
  assert.ok(doc.includes("다음 줄"));
});

test("쓰던 내용 이어하기 — 도우미를 옮겼다 돌아와도 제목·줄거리·가사가 사라지지 않는다(sessionStorage)", () => {
  assert.match(helper, /const HELPER_DRAFT_KEY = "kaim:suno-helper:draft:v1";/);
  // 되살리기 — 화면이 뜬 뒤 한 번만, 저장소에 내용이 있을 때만 안내를 띄운다
  assert.match(helper, /window\.sessionStorage\.getItem\(HELPER_DRAFT_KEY\)/);
  assert.match(helper, /setDraftRestored\(draftHasContent\(d\)\);/);
  assert.match(helper, /setDraftReady\(true\);/);
  // 초안 주인(uid) — 같은 탭을 다른 사람이 이어 쓸 때 남의 초안을 보여 주지 않는다
  assert.match(helper, /uid: userId \?\? "",/);
  assert.match(helper, /if \(userId && draftUidRef\.current && draftUidRef\.current !== userId\) \{\s*\n\s*clearDraftState\(\);/);
  // [새로 시작]은 한 번 더 묻는다
  assert.match(helper, /if \(hasContent && !window\.confirm\("지금 쓰던 제목·줄거리·가사를 모두 지우고 새로 시작할까요\? \(되돌릴 수 없어요\)"\)\) return;/);
  // 저장 — 되살리기가 상태에 앉은 뒤(draftReady)에만 쓴다: 빈 값으로 덮어쓰지 않게
  assert.match(helper, /const \[draftReady, setDraftReady\] = useState\(false\);/);
  assert.match(helper, /if \(!draftReady\) return;\s*\n\s*try \{\s*\n\s*const snap: HelperDraftSnapshot = \{/);
  assert.match(helper, /\}, \[draftReady, userId, genreId, moodId, vocalId, tempo, cleanMix, story, songTitle, lang, draft, editedText, frozenLyric, aiLyrics, noteTitle, provider\]\);/);
  assert.match(helper, /window\.sessionStorage\.setItem\(HELPER_DRAFT_KEY, JSON\.stringify\(snap\)\);/);
  // 안내 + 새로 시작
  assert.match(helper, /data-sph="draft-restored"/);
  assert.match(helper, /data-sph="draft-reset"/);
  assert.match(helper, /function resetDraft\(\)/);
  assert.match(helper, /window\.sessionStorage\.removeItem\(HELPER_DRAFT_KEY\)/);
  // 1단계 세부(보컬·템포·클린 믹스)는 접어 두고 고른 값을 한 줄로 보여 준다
  assert.match(helper, /<details className="sph-details" data-sph="step1-more">/);
  assert.match(helper, /data-sph="step1-more-summary"/);
  assert.match(helper, /클린 믹스 \{cleanMix \? "켜짐" : "꺼짐"\}/);
});
