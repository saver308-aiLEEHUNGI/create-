// 🎵 BPM 자동 채우기 3종 + 🎤 수노 보컬 스템 필수(맨 앞) + [📖 받는 법 (모바일 · PC)] — K-AI MUSIC /score (2027-01-02)
// 실행: node --test tests/bpm-vocal-stem.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  BPM_MAX,
  BPM_MIN,
  SUNO_HELPER_BPM,
  SUNO_HELPER_DRAFT_KEY,
  bpmFromHelperDraft,
  clampBpm,
  estimateBpmFromSamples,
  extractBpmFromText,
  isValidBpm,
  wavBytesToMono,
} from "../src/lib/score/bpm-auto.ts";
import {
  VOCAL_STEM_GATE_DONE_HINT,
  VOCAL_STEM_GATE_NOTICE,
  VOCAL_STEM_GUIDE_BUTTON,
  VOCAL_STEM_GUIDE_TABS,
  VOCAL_STEM_GUIDE_TITLE,
  VOCAL_STEM_LABEL,
  VOCAL_STEM_CREDIT_NOTE,
  VOCAL_STEM_MAX_BYTES,
  VOCAL_STEM_ROLE_NOTE,
  VOCAL_STEM_SKIP_LABEL,
  VOCAL_STEM_TIP,
} from "../src/lib/score/vocal-stem-guide.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const studio = read("../src/components/ScoreStudioView.tsx");
const panel = read("../src/components/ScorePanel.tsx");
const box = read("../src/components/VocalStemBox.tsx");
const guide = read("../src/components/VocalStemGuide.tsx");
const fields = read("../src/components/BpmAutoFields.tsx");
const hook = read("../src/components/useBpmAutoFill.ts");
const helper = read("../src/components/studio/SunoPromptHelper.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const css = read("../src/app/globals.css");
const audio = read("../src/lib/score/bpm-audio.ts");

/* ------------------------------------------------------------------ */
test("BPM 추출 — '~68 BPM' · '68bpm' · 'BPM: 68' · '빠르기 90' 꼴을 찾고 범위 밖은 버린다", () => {
  assert.equal(extractBpmFromText("한국 남성 팝 발라드, 68 BPM, emotional piano and warm strings"), 68);
  assert.equal(extractBpmFromText("~68 BPM"), 68);
  assert.equal(extractBpmFromText("68bpm"), 68);
  assert.equal(extractBpmFromText("BPM: 68"), 68);
  assert.equal(extractBpmFromText("BPM=72"), 72);
  assert.equal(extractBpmFromText("BPM 128, energetic"), 128);
  assert.equal(extractBpmFromText("빠르기: 90"), 90);
  assert.equal(extractBpmFromText("템포 84"), 84);
  assert.equal(extractBpmFromText("68 비피엠"), 68);
  assert.equal(extractBpmFromText("Tempo: 68"), 68);
  // 글에 여러 개면 앞에 나온 유효값
  assert.equal(extractBpmFromText("BPM: 68 / 72 BPM"), 68);
  // 클로드 1차 지적 — "80s" 연대 표기를 BPM 으로 잘못 뽑지 않는다
  assert.equal(extractBpmFromText("72 BPM 80s ballad"), 72);
  assert.equal(extractBpmFromText("72 BPM\n90s R&B"), 72);
  assert.equal(extractBpmFromText("120 BPM 80s synthwave"), 120);
  // 마침표가 붙은 "BPM: 68." 도 찾는다
  assert.equal(extractBpmFromText("BPM: 68."), 68);
  assert.equal(extractBpmFromText("BPM: 68.5"), null);
  // 범위 밖(40~240)·소수·BPM 없는 글은 null
  assert.equal(extractBpmFromText("300 BPM"), null);
  assert.equal(extractBpmFromText("1,000 BPM"), null);
  assert.equal(extractBpmFromText("68.5 BPM"), null);
  assert.equal(extractBpmFromText("no tempo here"), null);
  assert.equal(extractBpmFromText(""), null);
  // 경계값은 살린다
  assert.equal(extractBpmFromText("40 BPM"), 40);
  assert.equal(extractBpmFromText("240 BPM"), 240);
  assert.equal(extractBpmFromText("241 BPM"), null);
  assert.equal(isValidBpm(BPM_MIN), true);
  assert.equal(isValidBpm(BPM_MAX), true);
  assert.equal(clampBpm("68"), 68);
  assert.equal(clampBpm("39"), null);
  assert.equal(clampBpm(""), null);
});

test("도우미 초안 → BPM — 만든 내용이 있는 초안만 · 다른 회원(uid) 초안은 쓰지 않는다", () => {
  const draft = JSON.stringify({
    v: 1,
    uid: "u1",
    genreId: "ballad",
    tempo: "genre",
    story: "비 오는 밤 이별",
    draft: { story: "x", seed: 1, vocalId: "male" },
  });
  const h = bpmFromHelperDraft(draft, "u1");
  assert.equal(h.bpm, 72);
  assert.equal(h.label, "감성 발라드 · 장르 권장");
  assert.equal(bpmFromHelperDraft(JSON.stringify({ ...JSON.parse(draft), tempo: "slow" }), "u1").bpm, 60);
  assert.equal(bpmFromHelperDraft(JSON.stringify({ ...JSON.parse(draft), tempo: "fast" }), "u1").bpm, 100);
  // 직접 적힌 bpm 숫자가 있으면 그것이 우선
  assert.equal(bpmFromHelperDraft(JSON.stringify({ ...JSON.parse(draft), bpm: 69 }), "u1").bpm, 69);
  // 다른 회원 초안
  assert.equal(bpmFromHelperDraft(draft, "u2"), null);
  // 도우미를 열기만 하고 아무것도 안 만든 빈 초안
  assert.equal(bpmFromHelperDraft(JSON.stringify({ v: 1, uid: "u1", genreId: "kpop", tempo: "genre" }), "u1"), null);
  assert.equal(bpmFromHelperDraft("not json", "u1"), null);
  assert.equal(bpmFromHelperDraft(null, "u1"), null);
});

test("도우미 표 동기화 — SUNO_HELPER_BPM 13장르가 SunoPromptHelper.tsx 의 GENRES[].bpm 과 같고 초안 키도 같다", () => {
  assert.match(helper, new RegExp(`const HELPER_DRAFT_KEY = "${SUNO_HELPER_DRAFT_KEY}";`));
  const re = /id: "([a-z0-9_]+)",[\s\S]*?bpm: \{ genre: (\d+), slow: (\d+), mid: (\d+), fast: (\d+) \}/g;
  const found = {};
  let m;
  while ((m = re.exec(helper))) found[m[1]] = { genre: Number(m[2]), slow: Number(m[3]), mid: Number(m[4]), fast: Number(m[5]) };
  assert.deepEqual(found, SUNO_HELPER_BPM);
  assert.equal(Object.keys(found).length, 13);
});

/* ------------------------------------------------------------------ */
function clickTrack(bpm, seconds = 12, sr = 8000, accented = false) {
  const n = sr * seconds;
  const a = new Float32Array(n);
  const period = 60 / bpm;
  let i = 0;
  for (let t = 0.25; t < seconds; t += period) {
    const s = Math.floor(t * sr);
    const amp = accented ? (i++ % 2 === 0 ? 1 : 0.5) : 1;
    for (let k = 0; k < 80 && s + k < n; k++) a[s + k] = amp * Math.exp(-k / 20);
  }
  return a;
}

test("음원 예상 BPM — 합성 박자(68·90·120·150)를 ±1 안에 찾고 강약이 번갈아도 120을 지킨다", () => {
  for (const bpm of [68, 90, 120, 128, 150]) {
    const got = estimateBpmFromSamples(clickTrack(bpm), 8000);
    assert.ok(Math.abs(got - bpm) <= 1, `${bpm} → ${got}`);
  }
  assert.equal(estimateBpmFromSamples(clickTrack(120, 14, 8000, true), 8000), 120);
  assert.equal(estimateBpmFromSamples(new Float32Array(8000 * 8), 8000), null); // 무음
  assert.equal(estimateBpmFromSamples(new Float32Array(8000 * 2), 8000), null); // 너무 짧음
});

test("WAV 앞부분 → 모노 → 예상 BPM — PCM16 스테레오 WAV 를 직접 풀어 120 BPM 을 찾는다", () => {
  const sr = 8000;
  const clicks = clickTrack(120, 10, sr);
  const n = clicks.length;
  const buf = new ArrayBuffer(44 + n * 2 * 2);
  const dv = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); dv.setUint32(4, 36 + n * 4, true); ws(8, "WAVE"); ws(12, "fmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
  ws(36, "data"); dv.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, clicks[i]));
    const x = Math.round(v < 0 ? v * 0x8000 : v * 0x7fff);
    dv.setInt16(44 + i * 4, x, true);
    dv.setInt16(44 + i * 4 + 2, x, true);
  }
  const w = wavBytesToMono(new Uint8Array(buf));
  assert.ok(w && w.sampleRate === sr && w.samples.length === n);
  assert.equal(estimateBpmFromSamples(w.samples, w.sampleRate), 120);
  // WAV 가 아니면 null
  assert.equal(wavBytesToMono(new Uint8Array([1, 2, 3])), null);
});

/* ------------------------------------------------------------------ */
test("보컬 스템 안내 문구 — 모바일/PC 두 탭에 사용자가 짚은 단계가 모두 들어 있다", () => {
  assert.equal(VOCAL_STEM_GUIDE_BUTTON, "📖 받는 법 (모바일 · PC)");
  assert.ok(VOCAL_STEM_GUIDE_TITLE.includes("수노 보컬 스템 받는 법"));
  assert.equal(VOCAL_STEM_GUIDE_TABS.length, 2);
  const [mobile, pc] = VOCAL_STEM_GUIDE_TABS;
  assert.equal(mobile.id, "mobile");
  assert.equal(pc.id, "pc");
  const mob = JSON.stringify(mobile);
  const pct = JSON.stringify(pc);
  for (const key of [
    "크롬", // 앱에는 Get Stems 없음 → 크롬
    "새 시크릿 탭",
    "지원되는 링크 열기", // 삼성 기본 앱 연결 끄기
    "설정 → 애플리케이션 → Suno → 기본으로 설정",
    "최근 사용", // 구글 아닌 로그인(Microsoft 등)
    "Microsoft",
    "데스크톱 사이트",
    "Library(내 노래)",
    "줄기 가져오기(Get Stems)",
    "믹스에서 분리됨(Split from Mix)",
    "스템당 10크레딧",
    "20크레딧",
    "추출 전 화면의 숫자 확인",
    "50크레딧",
    "「보컬」 선택 → 「추출(Extract)」",
    "「다운로드」 → 「WAV」",
    "앱 버전에 따라 곡의 편집(Edit) 메뉴",
    "찬성",
    "프로",
    "아이폰",
  ]) {
    assert.ok(mob.includes(key), `모바일 탭에 빠짐: ${key}`);
  }
  for (const key of ["suno.com", "Library", "Get Stems", "Split from Mix", "Extract", "Download", "WAV", "스템당 10크레딧", "20크레딧", "최근 사용", "찬성", "프로"]) {
    assert.ok(pct.includes(key), `PC 탭에 빠짐: ${key}`);
  }
  assert.ok(VOCAL_STEM_TIP.includes("68 BPM"));
  assert.equal(VOCAL_STEM_MAX_BYTES, 80 * 1024 * 1024);
  assert.equal(VOCAL_STEM_LABEL, "🎤 수노 보컬 스템 올리기 (필수 · WAV/MP3 · 80MB 이하)");
  assert.ok(VOCAL_STEM_SKIP_LABEL.includes("보컬 스템 없이 진행") && VOCAL_STEM_SKIP_LABEL.includes("음정 정확도 낮아질 수 있음") && VOCAL_STEM_SKIP_LABEL.includes("연주곡"));
  assert.ok(VOCAL_STEM_GATE_NOTICE.includes("위 보컬 스템 상자의"));
  assert.ok(VOCAL_STEM_GATE_NOTICE.includes("보컬 스템 없이 진행"));
  assert.ok(VOCAL_STEM_GATE_DONE_HINT.includes("버튼이 열립니다"));
  // 원곡(코드·박자·반주) / 보컬 스템(음정·가사) 역할 한 줄
  assert.ok(VOCAL_STEM_ROLE_NOTE.includes("원곡") && VOCAL_STEM_ROLE_NOTE.includes("코드·박자·반주"));
  assert.ok(VOCAL_STEM_ROLE_NOTE.includes("보컬 스템") && VOCAL_STEM_ROLE_NOTE.includes("음정") && VOCAL_STEM_ROLE_NOTE.includes("가사"));
  assert.ok(VOCAL_STEM_CREDIT_NOTE.includes("스템당 10크레딧") && VOCAL_STEM_CREDIT_NOTE.includes("20크레딧"));
  // 안내 문구에 백틱(`)이 그대로 보이지 않는다 (클로드 1차 권장)
  const allText = JSON.stringify(VOCAL_STEM_GUIDE_TABS) + VOCAL_STEM_ROLE_NOTE + VOCAL_STEM_SKIP_LABEL + VOCAL_STEM_GATE_NOTICE + VOCAL_STEM_GATE_DONE_HINT + VOCAL_STEM_TIP;
  assert.ok(!allText.includes("`"), "안내 문구에 백틱이 남으면 화면에 그대로 보인다");
});

test("VocalStemGuide 컴포넌트 — 탭 전환·닫기(Esc·바깥 클릭)·포커스 복귀가 있고 두 안내(tab)를 화면에 그린다", () => {
  assert.ok(guide.includes("role=\"dialog\"") && guide.includes("aria-modal=\"true\""));
  assert.ok(guide.includes("data-vsg-tab={t.id}") && guide.includes("role=\"tablist\"") && guide.includes("role=\"tabpanel\""));
  assert.ok(guide.includes("e.key === \"Escape\"") && guide.includes("e.target === e.currentTarget"));
  assert.ok(guide.includes("data-vsg-close") && guide.includes("닫기 ✕"));
  assert.ok(guide.includes("prevFocus.current?.focus?.()"));
  assert.ok(guide.includes("e.key === \"Tab\"") && guide.includes("cardRef") && guide.includes("e.preventDefault();"));
  assert.ok(guide.includes("VOCAL_STEM_GUIDE_TABS.map"));
  assert.ok(css.includes(".vsg-backdrop") && css.includes(".vsg-card") && css.includes(".vsg-tab.on"));
});

test("VocalStemBox — 필수 배지·역할 안내·받는 법 버튼이 바로 옆에 있고 80MB/WAV·MP3 를 검사한다", () => {
  assert.ok(box.includes("<VocalStemGuideButton />"));
  assert.ok(box.includes("VOCAL_STEM_ROLE_NOTE") && box.includes("data-vocal-stem-role"));
  assert.ok(box.includes("VOCAL_STEM_PICK") && box.includes("data-vocal-stem-file"));
  assert.ok(box.includes("80MB 이하") && box.includes("필수") && box.includes("data-vocal-stem-badge"));
  assert.ok(box.includes("ext !== \"wav\" && ext !== \"mp3\"") && box.includes("VOCAL_STEM_MAX_BYTES"));
  assert.ok(box.includes("\"/api/score/stem\"") && box.includes("uploadToPutUrl"));
  assert.ok(box.includes("data-vocal-stem-skip") && box.includes("onSkipChange(false)"));
  assert.ok(box.includes("className=\"sr-only\"") && !box.includes("className=\"hidden\""));
  assert.ok(box.includes("data-vocal-stem-cancel") && box.includes("xhrRef.current?.abort()"));
  assert.ok(!box.includes("useState"), "쓰지 않는 useState import 제거");
  assert.ok(box.includes("aliveRef.current") && box.includes("runRef") && box.includes("run === runRef.current") && box.includes("runRef.current++"));
  assert.ok(!box.includes("canceledRef"));
  assert.ok(box.includes("data-vocal-stem-done") && box.includes("data-vocal-stem-error"));
  assert.ok(css.includes(".vsg-stem-box") && css.includes(".vsg-required") && css.includes(".vsg-skip"));
});

test("BPM 자동 채우기 훅 — 도우미 초안은 자동으로 넣지 않는다(새 음원만 applyHelperIfEmpty) · 직접 입력 보호 · 곡을 바꾸면 비운다 · 프롬프트 상태 없음(2027-01-02)", () => {
  assert.ok(hook.includes("SUNO_HELPER_DRAFT_KEY") && hook.includes("bpmFromHelperDraft(raw, userId ?? null)"));
  assert.ok(hook.includes("if (ownerRef.current === \"manual\") return false;"));
  // 도우미 초안: 읽기만 하고 자동 적용하지 않는다 — applyHelperIfEmpty(새 음원) · applyHelperBpm(버튼)
  assert.ok(!/useEffect\(\(\) => \{[\s\S]*applyBpm\(h\.bpm/.test(hook), "도우미 초안을 자동 적용하면 관련 없는 곡에 장르 권장 BPM 이 들어간다");
  assert.ok(hook.includes("function applyHelperIfEmpty()") && hook.includes("if (!helperDraft || ownerRef.current || sourceRef.current) return false;"));
  assert.ok(hook.includes("function applyHelperBpm()") && hook.includes("function resetForNewSong()"));
  assert.ok(hook.includes("function applyAudioBpm(n: number)"));
  // 수노 프롬프트 붙여넣기 칸 삭제 — 훅에도 프롬프트 추출 상태가 남지 않는다
  assert.ok(!hook.includes("extractBpmFromText") && !hook.includes("promptText") && !hook.includes("onPromptChange"));
  // ⚙️ 고급 설정 (선택) 1줄 접힘 — 기본 닫힘(details open 없음) · 헤더/도움말 문구 그대로
  assert.ok(fields.includes("<details") && fields.includes("data-score-advanced") && fields.includes("data-score-advanced-summary"));
  assert.ok(!fields.includes("<details open") && fields.includes("⚙️ 고급 설정 (선택) — 빠르기(BPM) 직접 입력"));
  assert.ok(fields.includes("대부분은 자동이 맞아요. 느린 곡이 2배로 잘못 잡힐 때만 직접 적어 주세요."));
  assert.ok(fields.includes("placeholder=\"자동\"") && fields.includes("40~240 · 비우면 자동") && fields.includes("onChange={(e) => auto.onBpmInput(e.target.value)}"));
  // 수노 프롬프트 · 곡 설명 붙여넣기 textarea 는 완전히 삭제
  assert.ok(!fields.includes("data-score-prompt") && !fields.includes("<textarea") && !fields.includes("📋 수노 프롬프트"));
  assert.ok(fields.includes("data-score-bpm-helper-note") && fields.includes("data-score-bpm-helper-apply"));
  assert.ok(fields.includes("data-score-bpm-estimate") && fields.includes("data-score-bpm-half") && fields.includes("data-score-bpm-double") && fields.includes("data-score-bpm-restore"));
  assert.ok(fields.includes("지금은 비워 두어 자동으로 맞춰요") && fields.includes("↩ 되돌리기"));
  assert.ok(css.includes(".vsg-stem-row label:focus-within"));
  assert.ok(css.includes(".bpm-box") && css.includes(".bpm-adv-summary") && css.includes(".bpm-chip") && css.includes(".bpm-note-ok"));
  assert.ok(!css.includes(".bpm-prompt"), "삭제한 프롬프트 칸 CSS 도 남기지 않는다");
});

test("/score — ③ 순서는 보컬 스템(접힘 밖) → 가사 → 맨 아래 ⚙️ 고급 설정(접힘) → 체크 → 악보 만들기", () => {
  const s3 = studio.slice(studio.indexOf('data-score-step="3"'), studio.indexOf("data-score-jobs"));
  const iStem = s3.indexOf("<VocalStemBox");
  const iLyrics = s3.indexOf("<FullLyricsImportBox");
  const iBpm = s3.indexOf("<BpmAutoFields");
  const iConsent = s3.indexOf("data-score-consent");
  const iMake = s3.indexOf("data-score-make");
  assert.ok(iStem > 0 && iLyrics > iStem && iBpm > iLyrics, "③ 안 순서: 보컬 스템 → 가사 → (맨 아래) BPM 고급 설정");
  assert.ok(iConsent > iBpm && iMake > iConsent, "고급 설정 다음에 권리 확인 체크 → 악보 만들기 버튼");
  assert.ok(!s3.slice(0, iStem).includes("<details"), "보컬 스템은 접힘(details) 안에 숨기지 않는다");
  assert.ok(!s3.slice(iStem, iLyrics).includes("<details"), "보컬 스템과 가사 사이에는 접힘·다른 칸이 끼지 않는다");
  assert.ok(studio.includes("보컬 스템 · 가사") && !studio.includes("가사 · 보컬 스템 · BPM"));
  assert.ok(studio.includes("<BpmAutoFields auto={bpmAuto} estimate={bpmEst} audioGuess={audioGuess}"));
  assert.ok(studio.includes("const bpmAuto = useBpmAutoFill(user?.id ?? null);"));
  assert.ok(studio.includes("estimateBpmFromFile(f)") && studio.includes("bpmAuto.applyAudioEstimate(bpm)"));
  assert.ok(audio.includes("ctx.decodeAudioData(") && audio.includes("window.AudioContext") && audio.includes("return null;"));
  assert.ok(studio.includes("void runBpmEstimate(f);"));
  // 제출 본문 — bpm · vocalStemKey
  assert.ok(studio.includes("...(bpmAuto.bpm !== null ? { bpm: bpmAuto.bpm } : {}),"));
  assert.ok(studio.includes("...(stem?.status === \"done\" ? { vocalStemKey: stem.key } : {}),"));
  // 게이트 — 스템을 올리거나 「보컬 스템 없이 진행」 체크면 열린다
  assert.ok(studio.includes("const stemGateOpen = stem?.status === \"done\" || stemSkip;"));
  assert.ok(studio.includes("disabled={busy || running || !lyricsGateDone || stem?.status === \"uploading\" || !stemGateOpen}"));
  assert.ok(studio.includes("data-stem-gate={stemGateOpen ? \"open\" : \"locked\"}"));
  assert.ok(studio.includes("data-score-stem-gate-reason"));
  assert.ok(studio.includes("VOCAL_STEM_GATE_NOTICE"));
  assert.ok(studio.includes("VOCAL_STEM_GATE_DONE_HINT"));
  // 프롬프트 붙여넣기 칸은 /score 에서도 완전히 사라졌다
  assert.ok(!studio.includes("data-score-prompt") && !studio.includes("BPM 숫자를 찾아"));
});

test("/score — 곡을 바꾸면 앞 곡의 보컬 스템·스킵 체크·BPM·프롬프트가 비워진다 (클로드 1차 필수 1)", () => {
  assert.ok(studio.includes("function resetSongInputs()") && studio.includes("estSeqRef.current++;") && studio.includes("setStem(null);") && studio.includes("setStemSkip(false);"));
  assert.ok(studio.includes("bpmAuto.resetForNewSong();"));
  // 새 음원을 고를 때: 앞 곡이 있으면(파일이 빠진 뒤라도 hadSongRef 로 기억) 먼저 비운다 (클로드 r2 필수)
  const pick = studio.slice(studio.indexOf("function pickFile(f: File | null)"), studio.indexOf("function pickFile(f: File | null)") + 1200);
  assert.ok(pick.includes("if (hadSongRef.current || songId || file || activeTrack) resetSongInputs();"));
  assert.ok(pick.includes("hadSongRef.current = true;"));
  assert.ok(pick.indexOf("resetSongInputs();") < pick.indexOf("void runBpmEstimate(f);"));
  // 새 음원일 때만 도우미 초안 자동 채움
  assert.ok(pick.includes("bpmAuto.applyHelperIfEmpty();"));
  // 내 방 곡을 고를 때도 비운다 (다른 곡이면 · 스템만 먼저 올린 첫 곡은 지키고)
  const pickS = studio.slice(studio.indexOf("function pickSong(id: string)"), studio.indexOf("function pickSong(id: string)") + 700);
  assert.ok(pickS.includes("if (id !== songId) {"));
  assert.ok(pickS.includes("if (hadSongRef.current || songId || file || activeTrack) resetSongInputs();"));
  assert.ok(pickS.includes("if (id) hadSongRef.current = true;"));
  // resetSongInputs 는 hadSongRef 를 끈다 — 파일이 빠진(null) 뒤 새 파일을 골라도 다시 비우게
  assert.ok(studio.includes("hadSongRef.current = false;") && studio.includes("const hadSongRef = useRef(false);"));
  assert.ok(studio.includes("<VocalStemBox key={songSeq}"));
});

test("ScorePanel(내 방) — 보컬 스템(맨 앞·접힘 밖) → 가사 → 맨 아래 ⚙️ 고급 설정 접힘 안에 BPM 같은 부품으로 쓴다", () => {
  const iNotice = panel.indexOf("<ScoreNotice />");
  const iBox = panel.indexOf("<VocalStemBox");
  const iLyrics = panel.indexOf("data-score-lyrics-section");
  const iDetails = panel.indexOf("data-score-more");
  const iConsent = panel.indexOf("내가 권리를 가진 곡입니다.");
  const iSubmit = panel.indexOf("data-score-submit");
  assert.ok(iBox > iNotice && iLyrics > iBox && iDetails > iLyrics && iConsent > iDetails && iSubmit > iConsent,
    "내 방 순서: 보컬 스템 → 가사 → (맨 아래) 고급 설정 → 권리 확인 → 악보 만들기");
  assert.equal(panel.split("<BpmAutoFields").length - 1, 1, "BPM 입력은 고급 설정 접힘 한 곳에만 있다");
  assert.ok(panel.includes("data-score-more data-score-bpm-section") && panel.includes("data-score-bpm-source={bpmAuto.source || \"none\"}"));
  assert.ok(panel.includes("{BPM_ADVANCED_SUMMARY} · 박자표 · 조성 · 수노 창법"));
  const more = panel.slice(iDetails, panel.indexOf("</details>", iDetails));
  assert.ok(!more.includes("<VocalStemBox") && !more.includes("보컬 스템 직접"), "옛 details 안 보컬 스템 칸은 없앴다");
  assert.ok(more.includes("<BpmAutoFields auto={bpmAuto} idPrefix=\"score-panel\" embedded />"), "BPM 입력은 고급 설정 접힘 안에 있다");
  assert.ok(more.includes("박자표 · 조성 · 수노 창법"));
  assert.ok(!panel.includes("data-score-prompt") && !panel.includes("BpmAutoFields auto={bpmAuto} idPrefix=\"score-panel\" compact"));
  assert.ok(panel.includes("...(stem?.status === \"done\" ? { vocalStemKey: stem.key } : {}),"));
  assert.ok(panel.includes("...(bpmAuto.bpmStr && bpmNum >= 40 && bpmNum <= 240 ? { bpm: bpmNum } : {}),"));
  assert.ok(panel.includes("VOCAL_STEM_GATE_NOTICE") && panel.includes("data-score-stem-gate-reason"));
  // 곡(trackId)이 바뀌면 스템·체크·BPM 을 비운다 + 도우미 초안은 자동 적용하지 않는다(버튼만)
  assert.ok(panel.includes("panelSongRef.current === trackId") && panel.includes("setStem(null);") && panel.includes("setStemSkip(false);"));
  assert.ok(panel.includes("bpmAuto.resetForNewSong();") && panel.includes("<VocalStemBox key={panelSongSeq}"));
  assert.ok(!panel.includes("applyHelperIfEmpty"));
  assert.ok(panel.includes("data-stem-gate={stemGateOpen ? \"open\" : \"locked\"}"));
  assert.ok(panel.includes("const bpmAuto = useBpmAutoFill(user?.id ?? null);"));
  // 안내문에 보컬 스템 필수·BPM 자동 채우기
  assert.ok(panel.includes("수노 보컬 스템은 필수입니다"));
  assert.ok(panel.includes("빠르기(BPM)는 저절로 채워집니다"));
});

test("영상(VideoPanel)은 보컬 스템 항목·가이드를 넣지 않는다 — 사용자 최종 확정 'A' (/score 만)", () => {
  assert.ok(!videoPanel.includes("VocalStemBox"));
  assert.ok(!videoPanel.includes("VocalStemGuide"));
  assert.ok(!videoPanel.includes("vocal-stem-guide"));
});
