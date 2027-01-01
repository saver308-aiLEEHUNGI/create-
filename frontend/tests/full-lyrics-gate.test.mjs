// 전체 가사 가져오기(필수) + 순서 게이트 + AI 받아쓰기 문맥 교정 (2026-12-30 사용자 추가 지시)
// 실행: node --test tests/full-lyrics-gate.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ASR_PROOF_SYSTEM,
  isAcceptableProofreadLine,
  jamoSimilarity,
  parseProofreadOutput,
  proofreadAsrLines,
} from "../src/lib/lyrics-proofread.ts";
import { lyricsGateStatus, stripLyricTags, MANUAL_LYRICS_MIN_CHARS, MANUAL_LYRICS_MIN_LINES } from "../src/lib/score/lyrics-gate.ts";
import { alignEnglishLines, isSectionTagLine, parseLrc, splitLyricLines } from "../src/lib/video/video-lyrics.ts";
import {
  FULL_LYRICS_AI_BUTTON,
  FULL_LYRICS_FILE_LABEL,
  FULL_LYRICS_PASTE_LABEL,
  FULL_LYRICS_REQUIRED_NOTE,
  FULL_LYRICS_STEPS,
  SUNO_WEB_LABEL,
  SUNO_WEB_NOTE,
  SUNO_WEB_URL,
} from "../src/lib/score/lyrics-flow-copy.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const scorePanel = read("../src/components/ScorePanel.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");
const gateBox = read("../src/components/FullLyricsImport.tsx");
const lyricsCopy = read("../src/lib/score/lyrics-flow-copy.ts");
const importLib = read("../src/lib/score/lyrics-import.ts");
const apiRoute = read("../src/app/api/score/lyrics/route.ts");
const apiRouteFile = read("../src/app/api/video/route.ts");
const scoreServer = read("../src/lib/score/score-server.ts");
const modalApp = read("../../kaimusic-score/engine/modal_app.py");
const videoEngine = read("../../kaimusic-video/engine/video_engine.py");

test("문구 — 「필수」 배지와 가사 붙여넣기·파일 기본 안내, 수노 웹은 선택 보조 — 상자와 세 화면(악보·완곡 영상·/video 허브)에 일관되게 들어 있다", () => {
  // 공용 문구(한 곳에 모은 순수 모듈) — 2026-12-30 2차 사용자 피드백: 기본은 본인 방법으로 가사 올리기, 수노 웹은 선택 보조
  assert.equal(SUNO_WEB_URL, "https://suno.com/me");
  assert.equal(SUNO_WEB_LABEL, "↗ 수노 웹 열기 (선택 · 웹 로그인 사용자용)");
  assert.equal(
    SUNO_WEB_NOTE,
    "전화번호 로그인이나 다른 방법으로 가입하신 분은 웹 대신 수노 앱(보관함)에서 가사를 복사해 가사 칸에 붙여넣어 주세요.",
  );
  assert.equal(FULL_LYRICS_REQUIRED_NOTE, "전체 가사 가져오기는 필수 — 가사를 붙여넣거나 파일(.txt · .lrc · .srt)로 올려 주세요");
  assert.ok(lyricsCopy.includes("AI 받아쓰기는 원본 가사가 없을 때만"));
  assert.equal(FULL_LYRICS_PASTE_LABEL, "📋 복사한 가사 붙여넣기");
  assert.equal(FULL_LYRICS_FILE_LABEL, "📄 가사 파일 불러오기 (.txt · .lrc · .srt)");
  assert.equal(FULL_LYRICS_AI_BUTTON, "🤖 원본 가사가 없을 때만: AI로 받아쓰기 (오타 주의 · 1~3분)");
  assert.ok(lyricsCopy.includes("연주곡 / 가사 없음"));
  // ① 단계 안내 — 중립 문구, 그리고 <ol> 번호와 겹치도록 문장 안에 "1)" 를 또 쓰지 않는다("1. 1)" 겹침 수정)
  assert.equal(FULL_LYRICS_STEPS.length, 3);
  for (const s of FULL_LYRICS_STEPS) assert.ok(!/^\s*\d+\)/.test(s), "단계 문장이 번호로 시작하면 <ol> 번호와 겹친다: " + s);
  for (const s of FULL_LYRICS_STEPS) assert.ok(!s.includes("②"), "<ol> 이 1. 2. 3. 번호를 붙이므로 단계 문장에 ② 를 또 쓰지 않는다(3. ② 겹침 방지): " + s);
  assert.match(FULL_LYRICS_STEPS[0], /^가사 붙여넣기 또는 파일로 올리기/);
  assert.ok(FULL_LYRICS_STEPS[0].includes("수노 앱"));
  assert.ok(FULL_LYRICS_STEPS[0].includes("어디서 복사한 가사든 OK"));
  assert.equal(FULL_LYRICS_STEPS[2], "확인되면 다음 단계에서 이 가사로 싱크를 맞추거나 악보를 만듭니다");
  // 수노 앱에서 '길게 눌러 복사'는 확인되지 않은 방법이라 안내에 넣지 않는다(클로드 권장 3)
  assert.ok(!lyricsCopy.includes("길게 눌러 복사"));
  // 상자·허브 모두 번호는 <ol> 이 붙인다(decimal) — 문장에 번호를 직접 적지 않는다
  assert.match(gateBox, /<ol[^>]*style=\{\{ listStyle: "decimal" \}\}[^>]*data-full-lyrics-steps>[\s\S]*?FULL_LYRICS_STEPS\.map/);
  assert.match(videoHub, /<ol[^>]*style=\{\{ listStyle: "decimal" \}\}[^>]*data-full-lyrics-steps>[\s\S]*?FULL_LYRICS_STEPS\.map/);
  // 옛 "수노 라이브러리" 강제 문구가 남아 있지 않다(기본은 붙여넣기·파일)
  for (const [name, src] of [["box", gateBox], ["copy", lyricsCopy], ["hub", videoHub], ["score", scorePanel], ["video", videoPanel]]) {
    assert.ok(!src.includes("수노 라이브러리"), name + " 에 옛 '수노 라이브러리' 문구가 남아 있다");
  }
  // 상자는 공용 문구를 그대로 쓴다(문구를 따로 베껴 쓰지 않는다)
  assert.match(gateBox, /from "@\/lib\/score\/lyrics-flow-copy"/);
  for (const k of ["FULL_LYRICS_REQUIRED_NOTE", "FULL_LYRICS_FIX_NOTE", "FULL_LYRICS_STEPS", "SUNO_WEB_URL", "SUNO_WEB_LABEL", "SUNO_WEB_NOTE", "FULL_LYRICS_PASTE_LABEL", "FULL_LYRICS_FILE_LABEL", "FULL_LYRICS_AI_BUTTON"]) {
    assert.ok(gateBox.includes(k), k);
  }
  assert.match(gateBox, />\s*필수\s*</);
  assert.match(gateBox, /data-full-lyrics-badge/);
  assert.match(gateBox, /data-full-lyrics-required-note/);
  assert.match(gateBox, /data-full-lyrics-fix-note/);
  // 두 화면(악보 생성기·완곡 영상)에 같은 상자를 쓰고, /video 허브도 같은 문구 모듈을 쓴다
  assert.match(scorePanel, /FullLyricsImportBox/);
  assert.match(videoPanel, /FullLyricsImportBox/);
  assert.match(videoHub, /from "@\/lib\/score\/lyrics-flow-copy"/);
  for (const k of ["FULL_LYRICS_REQUIRED_NOTE", "FULL_LYRICS_FIX_NOTE", "FULL_LYRICS_STEPS", "SUNO_WEB_URL", "SUNO_WEB_LABEL", "SUNO_WEB_NOTE", "FULL_LYRICS_PASTE_LABEL", "FULL_LYRICS_FILE_LABEL", "FULL_LYRICS_AI_BUTTON"]) {
    assert.ok(videoHub.includes(k), "hub " + k);
  }
  assert.match(videoHub, /data-full-lyrics-required="hub"/);
  assert.match(videoHub, /data-full-lyrics-badge/);
  assert.match(videoHub, /data-full-lyrics-suno-link/);
  assert.match(videoHub, /data-full-lyrics-suno-note/);
  // 허브 문구: 교정이 성공하면 교정본·실패하면 받아쓰기 원본 그대로라고 조건형으로 적는다(단정 금지)
  assert.ok(videoHub.includes("교정에 성공하면 교정본, 실패하면 받아쓰기 원본 그대로"));
});

test("새 흐름 — 기본은 복사한 가사 붙여넣기·가사 파일·가사 칸(주 버튼), 수노 웹은 아래쪽 선택 보조 버튼, AI 받아쓰기는 원본 없을 때만 보조 버튼", () => {
  // 수노 웹 열기 — 아래쪽 작은 보조 버튼(btn-sub), 새 창, https://suno.com/me, noopener noreferrer
  assert.match(gateBox, /<a\s+href=\{SUNO_WEB_URL\}\s+target="_blank"\s+rel="noopener noreferrer"\s+className="btn-sub[^\"]*"\s+data-full-lyrics-suno-link/);
  assert.match(gateBox, /data-full-lyrics-suno-link/);
  assert.match(gateBox, /data-full-lyrics-suno-note/);
  // 주 영역 순서 — 붙여넣기(btn)·파일 버튼 → 가사 칸(textarea) → … → 수노 웹 링크(아래쪽)
  const iMain = gateBox.indexOf("data-full-lyrics-main-actions");
  assert.ok(iMain > 0, "주 영역(data-full-lyrics-main-actions)이 있다");
  const rest = gateBox.slice(iMain);
  const rPaste = rest.indexOf("data-full-lyrics-paste");
  const rFile = rest.indexOf("FULL_LYRICS_FILE_LABEL");
  const rTextarea = rest.indexOf("data-full-lyrics-paste-input");
  const rSuno = rest.indexOf("data-full-lyrics-suno-link");
  assert.ok(rPaste > 0, "붙여넣기 버튼은 주 영역 안");
  assert.ok(rFile > rPaste && rFile < rTextarea, "가사 파일 버튼은 붙여넣기 버튼 다음·가사 칸보다 위");
  assert.ok(rTextarea > rFile, "가사 칸은 주 버튼 아래");
  assert.ok(rSuno > rTextarea, "수노 웹 링크는 가사 칸(주 영역)보다 아래쪽");
  // 붙여넣기 버튼이 주 버튼(.btn)이고 파일 버튼은 보조(.btn-sub)
  assert.match(gateBox, /className="btn px-2\.5 py-1 text-\[0\.74rem\]"[\s\S]{0,160}?data-full-lyrics-paste/);
  // 허브도 같은 순서 — 눌리지 않는 가짜 버튼 대신 실제 이동 버튼(내 방에서 가사 넣기 → /room?video=1)을 두고,
  // 붙여넣기·파일 안내 → 그 아래 수노 웹 링크 보조
  const hMain = videoHub.indexOf("data-full-lyrics-main-actions");
  assert.ok(hMain > 0, "허브 주 영역(data-full-lyrics-main-actions)이 있다");
  const hRest = videoHub.slice(hMain);
  const hLink = hRest.indexOf('<Link href={longformHref} className="btn '); // v5.9: ②에서 고른 곡을 그대로 들고 간다
  const hPaste = hRest.indexOf("FULL_LYRICS_PASTE_LABEL");
  const hFile = hRest.indexOf("FULL_LYRICS_FILE_LABEL");
  const hSuno = hRest.indexOf("data-full-lyrics-suno-link");
  assert.ok(hLink > 0 && hLink < hPaste && hPaste < hFile && hFile < hSuno, "허브: 실제 이동 버튼 → 붙여넣기·파일 안내 → 수노 링크 순서");
  assert.ok(hRest.includes("내 방에서 가사 넣기"), "허브 주 영역은 실제로 눌리는 이동 버튼이다");
  assert.ok(!/<span[^>]*>\{FULL_LYRICS_PASTE_LABEL\}<\/span>/.test(videoHub), "허브에 눌리지 않는 가짜 붙여넣기 버튼 표시가 남으면 안 된다");
  // 📋 복사한 가사 붙여넣기 — navigator.clipboard.readText(), 실패하면 안내 + 가사 칸 포커스
  assert.match(gateBox, /navigator\.clipboard\.readText\(\)/);
  assert.match(gateBox, /FULL_LYRICS_CLIP_BLOCKED/);
  assert.match(gateBox, /taRef\.current\?\.focus\(\)/);
  assert.match(gateBox, /onLyricsChange\(next, true\)/);
  assert.match(gateBox, /if \(lyrics\.trim\(\) && lyrics !== next && !window\.confirm\("가사 칸에 이미 가사가 있습니다/);
  assert.match(gateBox, /data-full-lyrics-paste/);
  assert.match(gateBox, /data-full-lyrics-paste-msg/);
  // 가사 붙여넣기 칸(textarea)과 .txt/.lrc/.srt 파일 버튼이 상자 안에 있다
  assert.match(gateBox, /<textarea[\s\S]*?onChange=\{\(e\) => \{[\s\S]*?onLyricsChange\(e\.target\.value, e\.target\.value\.trim\(\) === ""\)/);
  assert.match(gateBox, /accept="\.txt,\.lrc,\.srt,text\/plain/);
  assert.match(gateBox, /FULL_LYRICS_FILE_LABEL/);
  assert.match(gateBox, /data-full-lyrics-paste-input/);
  // 파일 버튼은 키보드로도 고를 수 있다 — input 은 sr-only(포커스 가능) + label 에 focus-within 표시(클로드 권장 4)
  assert.match(gateBox, /<label className="btn-sub relative cursor-pointer[^"]*focus-within:ring-2[^"]*">\s*\{FULL_LYRICS_FILE_LABEL\}\s*<input[\s\S]{0,240}?className="sr-only"/);
  assert.ok(!gateBox.includes('className="hidden"'), "파일 input 이 hidden 이면 키보드로 포커스할 수 없다");
  // 연주곡 / 가사 없음 작은 출구
  assert.match(gateBox, /data-full-lyrics-no-vocal/);
  assert.ok(gateBox.includes("FULL_LYRICS_NO_VOCAL_LABEL"));
  // 2줄 이상·20자 이상이면 AI 받아쓰기 없이 즉시 '전체 가사 확인됨'(manual) — 상태 문구
  assert.ok(gateBox.includes("✅ 전체 가사 확인됨"));
  assert.ok(gateBox.includes("AI 받아쓰기 없이 바로 확인됐습니다"));
  assert.match(gateBox, /const gate = lyricsGateStatus\(lyrics, state\);/);
  // ⚠️ AI 받아쓰기는 상자 맨 아래 점선 테두리의 작은 보조 버튼 하나뿐 — 기본 클릭·자동 실행 경로가 없다
  assert.match(gateBox, /data-full-lyrics-ai-fallback/);
  assert.match(gateBox, /data-full-lyrics-ai-import/);
  assert.ok(gateBox.includes("FULL_LYRICS_AI_BUTTON"));
  assert.ok(!gateBox.includes("data-full-lyrics-import"), "옛 큰 버튼(data-full-lyrics-import)이 남아 있으면 안 된다");
  assert.equal((gateBox.match(/runFullLyricsImport\(/g) || []).length, 1, "runFullLyricsImport 호출은 보조 버튼 핸들러 한 곳뿐");
  assert.equal((gateBox.match(/runAiFallback/g) || []).length, 2, "runAiFallback 은 정의 + 보조 버튼 onClick 에서만");
  assert.ok(gateBox.includes('onClick={() => void runAiFallback()}'));
  assert.ok(!gateBox.includes("useEffect"), "자동 실행(useEffect)이 없어야 한다");
  assert.match(gateBox, /border-t border-dashed[^\n]*data-full-lyrics-ai-fallback/);
  assert.match(gateBox, /rounded-md border border-dashed[\s\S]*?data-full-lyrics-ai-import/);
  // 두 부모 화면 모두 붙여넣기·파일 버튼을 상자에 연결한다
  assert.match(scorePanel, /textareaDataAttr="data-score-lyrics"/);
  assert.match(scorePanel, /fileDataAttr="data-score-lyrics-file"/);
  assert.match(scorePanel, /onLyricsChange=\{\(v, replaced\) => \{[\s\S]*?setLyrics\(v\);[\s\S]*?if \(replaced \|\| lyricsImportState === "no_vocal"\) setLyricsImportState\("idle"\);/);
  assert.match(scorePanel, /onLyricsFile=\{\(f\) => void onLyricsFileChange\(f\)\}/);
  assert.match(videoPanel, /textareaDataAttr="data-video-lyrics"/);
  assert.match(videoPanel, /fileDataAttr="data-video-lrc-file"/);
  assert.match(videoPanel, /onLyricsChange=\{\(v, replaced\) => \{[\s\S]*?setLyrics\(v\);[\s\S]*?if \(replaced \|\| lyricsImportState === "no_vocal"\) setLyricsImportState\("idle"\);/);
  assert.match(videoPanel, /onLyricsFile=\{\(f\) => void loadLyricsFile\(f\)\}/);
  // ② 그 다음 싱크 — 붙여넣은 원본 가사를 그대로 보존한 채 타이밍만 맞춘다
  assert.ok(videoPanel.includes("🎯 이 가사로 싱크 맞추기 (노래에 맞춤)"));
  assert.ok(videoPanel.includes("붙여넣은 원본 가사는 그대로 보존하고 타이밍(싱크)만 노래에 맞춥니다"));
  assert.match(videoPanel, /data-video-even/);
});

test("가사 게이트 판정 — 한 글자로는 열리지 않고, 직접 넣은 가사는 2줄·20자 이상부터 '확인됨'", () => {
  assert.equal(MANUAL_LYRICS_MIN_LINES, 2);
  assert.equal(MANUAL_LYRICS_MIN_CHARS, 20);
  assert.equal(lyricsGateStatus("", "idle").done, false);
  assert.equal(lyricsGateStatus("가", "idle").reason, "none");
  assert.equal(lyricsGateStatus("한 줄만 길게 써 봤는데 이건 한 줄이다 정말 긴 문장", "idle").done, false); // 1줄은 안 됨
  assert.equal(lyricsGateStatus("짧은\n가사", "idle").done, false); // 2줄이어도 20자 미만
  const manual = lyricsGateStatus("어둠이 깊어 앞이 보이지 않아요\n찬바람 불어올 때", "idle");
  assert.equal(manual.done, true);
  assert.equal(manual.reason, "manual");
  // AI 가져오기 완료 — 짧은 가사여도 가져왔으면 확인됨
  const imp = lyricsGateStatus("라라라", "done");
  assert.equal(imp.done, true);
  assert.equal(imp.reason, "imported");
  // 가져온 뒤 가사 칸을 다 지우면 다시 잠김
  assert.equal(lyricsGateStatus("", "done").done, false);
  // 보컬 없는 곡은 가사 없이도 통과
  const nv = lyricsGateStatus("", "no_vocal");
  assert.equal(nv.done, true);
  assert.equal(nv.reason, "no_vocal");
});

test("순서 게이트 — 가사가 채워지기 전에는 악보 만들기·영상 만들기 버튼이 잠기고 이유를 보여 준다", () => {
  // ScorePanel
  assert.match(scorePanel, /const \[lyricsImportState, setLyricsImportState\] = useState<LyricsImportState>\("idle"\);/);
  assert.match(scorePanel, /const lyricsGate = lyricsGateStatus\(lyrics, lyricsImportState\);/);
  assert.match(scorePanel, /const lyricsGateDone = lyricsGate\.done;/);
  assert.match(scorePanel, /disabled=\{busy \|\| running \|\| !ok1 \|\| !ok2 \|\| stem\?\.status === "uploading" \|\| !lyricsGateDone \|\| !stemGateOpen\}/);
  assert.match(scorePanel, /data-lyrics-gate=\{lyricsGateDone \? "open" : "locked"\}/);
  assert.match(scorePanel, /data-score-lyrics-gate-reason/);
  assert.match(scorePanel, /if \(!lyricsGateDone\) \{/);
  // VideoPanel — 완성본 MP4 등록(path=complete)은 가사를 쓰지 않으므로 열어 둔다
  assert.match(videoPanel, /const lyricsGate = lyricsGateStatus\(lyrics, lyricsImportState\);/);
  assert.match(videoPanel, /const lyricsGateExempt = path === "complete";/);
  assert.match(videoPanel, /const lyricsGateOpen = lyricsGate\.done \|\| lyricsGateExempt;/);
  assert.match(videoPanel, /\|\| lengthErr !== null \|\| !lyricsGateOpen;/);
  assert.match(videoPanel, /data-video-lyrics-gate=\{lyricsGateOpen \? "open" : "locked"\}/);
  assert.match(videoPanel, /data-video-lyrics-gate-reason/);
  assert.match(videoPanel, /if \(!lyricsGateOpen\) \{/);
  assert.match(videoPanel, /exempt=\{lyricsGateExempt\}/);
  // 가져오면 가사 칸을 전체 가사로 채우고 '가져옴' 상태로 → 게이트 열림
  assert.match(scorePanel, /onImported=\{\(text, lines\) => \{\s*setLyrics\(text\.slice\(0, 8000\)\);/);
  assert.match(videoPanel, /onImported=\{\(text\) => \{\s*setLyrics\(text\.slice\(0, 9000\)\);/);
  assert.match(scorePanel, /setLyricsImportState\("done"\)/);
  assert.match(videoPanel, /setLyricsImportState\("done"\)/);
  // 보컬 없는 곡이면 no_vocal 로 통과
  assert.match(scorePanel, /onNoVocal=\{\(\) => setLyricsImportState\("no_vocal"\)\}/);
  assert.match(videoPanel, /onNoVocal=\{\(\) => setLyricsImportState\("no_vocal"\)\}/);
  assert.match(gateBox, /r\.code === "no_vocal" \|\| r\.code === "no_lyrics"/);
  // 가져온 뒤 가사를 직접 고치면 옛 타임코드는 버린다(고친 글이 악보에 반영되게) — 타임코드 안내도 같이 지운다
  assert.match(scorePanel, /const dropTimed = timedLines\.length > 0 && !timedLyricsMatchLyrics\(timedLines, v\);/);
  assert.match(scorePanel, /if \(dropTimed\) \{\s*setTimedLines\(\[\]\);\s*setTimedSource\(null\);\s*setLyricsFileMsg\(""\);/);
  // 가져오는 동안 가사 칸이 바뀐 경우 덮어쓰지 않는다
  assert.ok(gateBox.includes("가져오는 동안 가사 칸이 바뀌어 덮어쓰지 않았습니다"));
  // 상자 상태 문구 구분(가져옴/직접/보컬없음/잠김)
  assert.ok(gateBox.includes("✅ 전체 가사 확인됨"));
  assert.ok(gateBox.includes("AI 받아쓰기 없이 바로 확인됐습니다"));
  assert.ok(gateBox.includes("✅ 보컬이 없는 곡(연주곡)으로 확인됨"));
  assert.ok(gateBox.includes("완성본 MP4 등록은 가사를 가져오지 않아도 진행됩니다"));
  // 곡마다 다른 trackId 로 상자를 그린다
  assert.match(scorePanel, /<FullLyricsImportBox\s+trackId=\{trackId\}/);
  assert.match(videoPanel, /<FullLyricsImportBox\s+trackId=\{trackId\}/);
});

test("2차 수정 — ① 수노 구간 태그 [Verse 1]·[Chorus] 는 자막과 가사 판정에서 빠진다(가사 칸 글은 그대로)", () => {
  assert.equal(isSectionTagLine("[Verse 1]"), true);
  assert.equal(isSectionTagLine("[Chorus]  "), true);
  assert.equal(isSectionTagLine("[Verse 1] [Chorus]"), true);
  assert.equal(isSectionTagLine("[Outro]"), true);
  assert.equal(isSectionTagLine("[Verse 1] 어둠이 깊어"), false); // 태그가 붙은 실제 가사 줄은 살린다
  // 줄 맨 앞 구간 태그만 떼어 낸다 — "[Chorus] 사랑해" → "사랑해"
  assert.deepEqual(splitLyricLines("[Chorus] 사랑해\n[Verse 1] 어둠이 깊어"), ["사랑해", "어둠이 깊어"]);
  assert.deepEqual(parseLrc("[00:01.00][Chorus] 사랑해"), [{ t: 1, text: "사랑해" }]);
  assert.equal(isSectionTagLine("(oh oh)"), false); // 둥근 괄호는 빼지 않는다
  assert.equal(isSectionTagLine("어둠이 깊어"), false);
  // 일반 가사 · LRC 둘 다 태그 줄을 뺀다
  assert.deepEqual(splitLyricLines("[Verse 1]\n어둠이 깊어 앞이 보이지 않아요\n[Chorus]\n찬바람 불어올 때 나를 붙드네\n[Outro]"), ["어둠이 깊어 앞이 보이지 않아요", "찬바람 불어올 때 나를 붙드네"]);
  assert.deepEqual(parseLrc("[00:01.00][Verse 1]\n[00:02.00]어둠이 깊어 앞이 보이지 않아요\n[00:05.00][Chorus]\n[00:06.00]찬바람 불어올 때"), [{ t: 2, text: "어둠이 깊어 앞이 보이지 않아요" }, { t: 6, text: "찬바람 불어올 때" }]);
  // 영어 병행 가사도 태그 줄을 세지 않는다
  assert.deepEqual(alignEnglishLines("[Verse 1]\nThe night is deep\n[Chorus]\nWhen the cold wind blows", 2), ["The night is deep", "When the cold wind blows"]);
  // 가사 판정 — 태그만 4줄은 안 되고, 태그 + 진짜 가사 2줄(20자 이상)은 확인됨
  assert.equal(stripLyricTags("[00:01.00]어둠이 깊어"), "어둠이 깊어");
  assert.equal(lyricsGateStatus("[Verse 1]\n[Chorus]\n[Outro]\n[Bridge]", "idle").done, false);
  assert.equal(lyricsGateStatus("[Verse 1]\n어둠이 깊어 앞이 보이지 않아요\n[Chorus]\n찬바람 불어올 때 나를 붙드네", "idle").done, true);
  assert.equal(lyricsGateStatus("[Verse 1]\n어둠이 깊어 앞이 보이지 않아요\n[Chorus]\n찬바람 불어올 때 나를 붙드네", "idle").lineCount, 2);
});

test("2차 수정 — ② 연주곡/가사 없음은 서버가 AI 받아쓰기를 자동 실행하지 않는다(화면→API→엔진에 no_vocal 전달)", () => {
  assert.match(videoPanel, /noVocal: lyricsImportState === "no_vocal",/);
  assert.match(videoPanel, /aria-pressed=\{syncMode === "even"\}/);
  assert.match(videoPanel, /🎯 이 가사로 싱크 맞추기 \(노래에 맞춤\)\{syncMode === "even" \? " — 켜짐" : ""\}/);
  assert.ok(videoPanel.includes("싱크 분석은 영상 만들기를 누른 뒤 서버에서 합니다"));
  assert.match(apiRouteFile, /const noVocalFlag = b\.noVocal === true && sched\.lines\.length === 0;/);
  assert.match(apiRouteFile, /\.\.\.\(noVocalFlag \? \{ no_vocal: true \} : \{\}\)/);
  assert.equal((apiRouteFile.match(/\.\.\.\(noVocalFlag \? \{ no_vocal: true \} : \{\}\)/g) || []).length, 2);
  // 연주곡일 때만 해시에 넣어 일반 영상의 기존 24시간 재사용 기준값은 바뀌지 않는다
  assert.ok(!apiRouteFile.includes("no_vocal: noVocalFlag,"));
  // 보컬 없음 취소 버튼도 옛 안내를 지우는 chooseNoVocal 를 쓴다(두 버튼 모두)
  assert.equal((gateBox.match(/onClick=\{chooseNoVocal\}/g) || []).length, 2);
  assert.ok(!gateBox.includes("onClick={onNoVocalCancel}"));
  assert.match(videoEngine, /if not lines and not lyrics and \(job\.get\("options"\) or \{\}\)\.get\("no_vocal"\):\s*return \[\], "none", None/);
  // 파일 오류는 따로 담아 빨간 안내로 넘긴다
  assert.match(videoPanel, /const \[lyricsFileErr, setLyricsFileErr\] = useState\(""\);/);
  assert.match(videoPanel, /fileErr=\{lyricsFileErr\}/);
  assert.match(gateBox, /aria-label="전체 가사"/);
});

test("동작 — POST 로 작업을 띄우고 2.5초마다 결과를 물어 전곡 가사를 받는다", () => {
  assert.match(importLib, /scoreFetch<\{ ok\?: boolean; job_id\?: string; code\?: string \}>\("\/api\/score\/lyrics"/);
  assert.match(importLib, /method: "POST"/);
  assert.match(importLib, /\/api\/score\/lyrics\?job=\$\{encodeURIComponent\(job\)\}&track=\$\{encodeURIComponent\(trackId\)\}/);
  assert.match(importLib, /pollMs = opts\?\.pollMs \?\? 2500/);
  assert.match(importLib, /if \(p\.data\.pending\) continue;/);
  assert.match(importLib, /rate_limited: "가사 가져오기 요청이 너무 많습니다/);
  // 서버 라우트: 내 곡 확인 → 음원 서명 주소 → Modal lyrics_import(op=submit, 회원·곡 id 포함) → job_id
  assert.match(apiRoute, /const audioKey = await getOwnedAudioKey\(user, trackId\);/);
  assert.match(apiRoute, /const audioUrl = await signedGetUrl\(audioKey, 3600\);/);
  assert.match(apiRoute, /const r = await startLyricsImport\(audioUrl, trackId, user\);/);
  assert.match(apiRoute, /if \(r\.error === "rate_limited"\) return NextResponse\.json\(\{ code: "rate_limited" \}, \{ status: 429 \}\);/);
  // 결과 조회: 남의 곡 job 을 물어볼 수 없게 소유 확인 후, pending 이면 pending, 끝나면 교정본/원본
  assert.match(apiRoute, /const owned = await getOwnedAudioKey\(user, track\);/);
  assert.match(apiRoute, /const r = await lyricsImportResult\(job, track, user\);/);
  assert.match(apiRoute, /if \(r\.pending\) return NextResponse\.json\(\{ ok: true, pending: true, job_id: job \}\);/);
  assert.match(apiRoute, /const pr = await proofreadAsrLines\(rawLines\.map\(\(l\) => l\.text\)\);/);
  assert.match(apiRoute, /proof: \{ applied: true, provider: pr\.provider, label: pr\.label, changed: pr\.changed \}/);
  assert.match(apiRoute, /proof: \{ applied: false, provider: null, label: pr\.label, changed: false \}/);
  // Modal 호출은 서명(SCORE_SECRET)으로 하고 엔드포인트는 SCORE_ENGINE_URL 의 -submit → -lyrics-import
  assert.match(scoreServer, /export async function startLyricsImport\(audioUrl: string, trackId: string, userId: string\)/);
  assert.match(scoreServer, /export async function lyricsImportResult\(jobId: string, trackId: string, userId: string\)/);
  assert.match(scoreServer, /env\("SCORE_ENGINE_URL"\)\.replace\(\/-submit\(\?=\\.\)\/, "-lyrics-import"\)/);
  assert.match(scoreServer, /\{ op: "submit", audio_url: audioUrl, track: trackId, user: userId \}/);
  assert.match(scoreServer, /\{ op: "result", job_id: jobId, track: trackId, user: userId \}/);
  assert.match(scoreServer, /"x-score-ts": ts, "x-score-sig": sign\(ts, body\)/);
});

test("횟수 제한·재사용·소유 확인 — 가사 가져오기 API 남용 방지(클로드 필수 4)", () => {
  assert.match(modalApp, /LYRICS_RATE = modal\.Dict\.from_name\("kaimusic-score-lyrics-rate"/);
  assert.match(modalApp, /LYRICS_PER_HOUR = 4/);
  assert.match(modalApp, /LYRICS_PER_DAY = 12/);
  assert.match(modalApp, /LYRICS_GLOBAL_DAY = 150/);
  assert.match(modalApp, /"error": "rate_limited"\}, status_code=429\)/);
  // 끝난 결과 재사용·진행 중 작업 재사용(연타 방지)
  assert.match(modalApp, /done_job = await LYRICS_RATE\.get\.aio\("done:" \+ tkey\)/);
  assert.match(modalApp, /active = await LYRICS_RATE\.get\.aio\("active:" \+ tkey\)/);
  assert.match(modalApp, /if _owned\(st\) and st\.get\("pending"\) and \(time\.time\(\) - float\(st\.get\("at"\) or 0\)\) < 1500: return \{"ok": True, "pending": True, "job_id": active\}/);
  // 25분 넘은 pending 은 죽은 작업으로 보고 새로 접수한다
  assert.match(modalApp, /"at": time\.time\(\)/);
  // 결과 조회에서 그 회원·그 곡의 작업인지 확인
  assert.match(modalApp, /if st\.get\("track"\) != track or st\.get\("owner"\) != user:/);
  assert.match(modalApp, /await LYRICS_JOBS\.put\.aio\(jid, \{"ok": True, "pending": True, "job_id": jid, "track": track, "owner": user, "at": time\.time\(\)\}\)/);
  // 작업이 끝나면 성공 시 done 표시, 항상 active 해제
  assert.match(modalApp, /if \(out\.get\("result"\) or \{\}\)\.get\("ok"\): LYRICS_RATE\.put\("done:" \+ tkey, job\["job_id"\]\)/);
  assert.match(modalApp, /LYRICS_RATE\.put\("active:" \+ tkey, ""\)/);
});

test("AI 받아쓰기 교정 — 오타·띄어쓰기를 문맥으로 고치되 지어내기·줄 수 변경은 거부", () => {
  assert.match(ASR_PROOF_SYSTEM, /잘못 받아쓴 글자·단어/);
  assert.match(ASR_PROOF_SYSTEM, /줄 수는 입력과 똑같이 유지/);
  assert.match(ASR_PROOF_SYSTEM, /\{"lines"/);
  assert.ok(isAcceptableProofreadLine("어둠이 아을 가리고", "어둠이 앞을 가리고"));
  assert.ok(isAcceptableProofreadLine("않 고 거친 파 도가", "않고 거친 파도가"));
  assert.ok(isAcceptableProofreadLine("딸랑 딸랑 작은 좀", "딸랑 딸랑 작은 종"));
  assert.equal(isAcceptableProofreadLine("어둠이 아을 가리고", ""), false);
  assert.equal(isAcceptableProofreadLine("짧은 줄", "완전히 다른 아주 긴 문장으로 바꿔 버린 경우입니다"), false); // 글자 수 폭증
  assert.equal(isAcceptableProofreadLine("가사 123 ABC", "가사 ABC"), false); // 숫자 토큰 사라짐
  assert.equal(isAcceptableProofreadLine("[Verse] hello", "hello"), false); // 구간 태그 사라짐
  // 자모 유사도: 지어낸 문장은 거절(클로드 권장)
  assert.equal(isAcceptableProofreadLine("어둠이 앞을 가리고", "치킨이 정말 맛있다"), false);
  assert.equal(jamoSimilarity("어둠이 앞을 가리고", "어둠이 앞을 가리고"), 1);
  assert.ok(jamoSimilarity("딸랑 딸랑 작은 좀", "딸랑 딸랑 작은 종") > 0.7);
  assert.ok(jamoSimilarity("어둠이 앞을 가리고", "치킨이 정말 맛있다") < 0.4);
});

test("parseProofreadOutput — 줄 수가 다르면 null, 일부 줄만 불량이면 그 줄만 원문으로 둔다", () => {
  const exp = ["어둠이 아을 가리고", "찬바람 불러울때"];
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }), exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.deepEqual(parseProofreadOutput('```json\n{"lines":["어둠이 앞을 가리고","찬바람 불어올 때"]}\n```', exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["한 줄만"] }), exp), null); // 줄 수 불일치
  assert.equal(parseProofreadOutput("not json at all", exp), null);
  // 한 줄이 빈 줄/불량이면 그 줄만 원문 유지
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", ""] }), exp), ["어둠이 앞을 가리고", "찬바람 불러울때"]);
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "전혀 다른 긴 문장으로 새로 지어낸 가사입니다 정말"] }), exp), ["어둠이 앞을 가리고", "찬바람 불러울때"]);
  // 모든 줄이 지어낸 문장이면 전체 거절(null)
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["치킨이 정말 맛있다", "오늘 날씨 참 좋구나"] }), exp), null);
});

test("proofreadAsrLines — Claude 실패/탈락 시 OpenAI 로 넘어가고, 둘 다 실패면 미교정으로 표시한다", async () => {
  const lines = ["어둠이 아을 가리고", "찬바람 불러울때"];
  // Claude ok
  const ok = await proofreadAsrLines(lines, async (_s, _u, provider) => (provider === "claude" ? JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }) : null));
  assert.equal(ok.ok, true);
  assert.equal(ok.provider, "claude");
  assert.equal(ok.changed, true);
  assert.deepEqual(ok.lines, ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.match(ok.label, /Claude/);
  // Claude 응답이 검증 탈락(줄 수 다름) → OpenAI 로 폴백
  const fb = await proofreadAsrLines(lines, async (_s, _u, provider) =>
    provider === "claude" ? JSON.stringify({ lines: ["한 줄"] }) : JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }),
  );
  assert.equal(fb.ok, true);
  assert.equal(fb.provider, "openai");
  assert.match(fb.label, /GPT/);
  // 둘 다 실패 → 원본 그대로 + applied=false 로 표시할 수 있는 결과
  const bad = await proofreadAsrLines(lines, async () => null);
  assert.equal(bad.ok, false);
  assert.equal(bad.provider, null);
  assert.deepEqual(bad.lines, lines);
  assert.match(bad.label, /원본 받아쓰기/);
  assert.equal(bad.changed, false);
  // 입력과 같은 교정문이면 changed=false
  const same = await proofreadAsrLines(["가나다"], async () => JSON.stringify({ lines: ["가나다"] }));
  assert.equal(same.ok, true);
  assert.equal(same.changed, false);
});
