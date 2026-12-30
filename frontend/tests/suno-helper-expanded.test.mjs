// K-AI MUSIC Suno용 가사·프롬프트 도우미 확장 (분위기 16종 · 주제 20종 · 노래 제목 칸 · 외부 Claude/ChatGPT 요청문 · 붙여넣기/비우기)
// 실행: node --test tests/suno-helper-expanded.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LYRIC_THEMES, LYRIC_MOOD_IDS, buildLyricResult } from "../src/components/studio/suno-lyrics.ts";
import {
  buildExternalSunoPrompt,
  normalizeExternalTitle,
  EXTERNAL_PROMPT_BUTTON_LABEL,
  EXTERNAL_PROMPT_TITLE_MAX,
} from "../src/components/studio/suno-external-prompt.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const helper = read("../src/components/studio/SunoPromptHelper.tsx");
const lyricsSrc = read("../src/components/studio/suno-lyrics.ts");
const route = read("../src/app/api/lyrics/route.ts");
const css = read("../src/app/globals.css");

const MOOD_IDS = [
  "heartbreak", "love", "hope", "party", "dreamy", "epic",
  "longing", "comfort", "nostalgia", "gratitude", "anger", "loneliness", "healing", "reunion", "rebellion", "mystery",
];
const SECTION_KEYS = ["intro", "verse1", "pre", "chorus", "verse2", "bridge", "finalExtra", "outro"];
const makeGenre = (id = "ballad") => ({ id, name: "감성 발라드 · K-발라드", sections: [] });
const makeMood = (id) => ({ id, emoji: "🎵", label: id });

test("분위기·감정 16종 — suno-lyrics(LYRIC_MOOD_IDS) 와 SunoPromptHelper(MOODS) 가 같은 16개 id 로 동기화", () => {
  assert.equal(LYRIC_MOOD_IDS.length, 16);
  assert.deepEqual([...LYRIC_MOOD_IDS].sort(), [...MOOD_IDS].sort());
  const moodsBlock = helper.slice(helper.indexOf("const MOODS: Option<MoodId>[] = ["), helper.indexOf("const VOCALS"));
  const idsInHelper = [...moodsBlock.matchAll(/id:\s*"([a-z]+)"/g)].map((m) => m[1]);
  assert.equal(idsInHelper.length, 16);
  assert.deepEqual([...idsInHelper].sort(), [...MOOD_IDS].sort());
  for (const id of MOOD_IDS) {
    // MOODS 항목마다 emoji · label · 영문 Suno 표현(en)이 모두 있다
    const m = moodsBlock.match(new RegExp(`id:\\s*"${id}",\\s*emoji:\\s*"[^"]+",\\s*label:\\s*"[^"]+",\\s*en:\\s*"[^"]+"`));
    assert.ok(m, `MOODS ${id} 항목(emoji·label·en) 누락`);
    // MOOD_POETIC 도 16종 모두 채워져 있다
    assert.ok(new RegExp(`\\n  ${id}: \\{\\n    ko:\\s*\\[`).test(lyricsSrc), `MOOD_POETIC ${id} 누락`);
    assert.ok(new RegExp(`\\n  ${id}: "`).test(lyricsSrc), `MOOD_DEFAULT_THEME ${id} 누락`);
  }
  assert.match(helper, /type MoodId = LyricMoodId;/);
  // 라벨 정확성 — 클로드 지적 오타(반향 → 반항) 회귀 방지
  assert.ok(moodsBlock.includes('id: "rebellion", emoji: "🤘", label: "반항 · 자유"'));
  assert.ok(!moodsBlock.includes("반향"));
  for (const [id, label] of [
    ["heartbreak", "애절 · 이별"], ["love", "설렘 · 사랑"], ["hope", "희망 · 응원"], ["party", "신남 · 파티"],
    ["dreamy", "몽환 · 아련"], ["epic", "웅장 · 비장"], ["longing", "그리움 · 회상"], ["comfort", "위로 · 치유"],
    ["nostalgia", "추억 · 노스탤지어"], ["gratitude", "감사 · 찬양"], ["anger", "분노 · 통쾌"], ["loneliness", "고독 · 쓸쓸함"],
    ["healing", "힐링 · 휴식"], ["reunion", "재회 · 약속"], ["rebellion", "반항 · 자유"], ["mystery", "미스터리 · 긴장"],
  ]) {
    assert.ok(moodsBlock.includes(`id: "${id}"`) && moodsBlock.includes(`label: "${label}"`), `MOODS ${id} 라벨 ${label} 불일치`);
  }
  // 16종 전체가 buildLyricResult 에서 예외 없이 빈 줄 없이 조합된다
  for (const id of MOOD_IDS) {
    for (const lang of ["ko", "en"]) {
      const r = buildLyricResult({ story: LYRIC_THEMES[0].story, lang, genre: makeGenre(), mood: makeMood(id), vocalId: "female", seed: 0 });
      assert.equal(r.sections.length, 8);
      for (const s of r.sections) {
        assert.ok(s.lines.length >= 2, `${id}/${lang} ${s.tag} 빈 구간`);
        assert.ok(s.lines.every((l) => l.trim().length > 0));
      }
      assert.equal(r.isInstrumental, false);
    }
  }
});

test("주제·줄거리 20종 — 고유 id 20개, 모든 주제가 ko/en 8구간 가사 뱅크 완비(빈 가사 0)", () => {
  assert.equal(LYRIC_THEMES.length, 20);
  const ids = LYRIC_THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, 20);
  // 기존 7종 유지
  for (const old of ["rain", "comfort", "youth", "hometown", "firstlove", "drive", "hope"]) assert.ok(ids.includes(old), `기존 주제 ${old} 누락`);
  // 신규 13종
  for (const added of ["parents", "commute", "school", "autumn", "sea", "friends", "faith", "pet", "dawnroom", "challenge", "wedding", "childhood", "restart"]) {
    assert.ok(ids.includes(added), `신규 주제 ${added} 누락`);
  }
  for (const t of LYRIC_THEMES) {
    assert.ok(t.emoji && t.label && t.story, `${t.id} 기본 정보 누락`);
    assert.ok(t.keywords.length >= 3, `${t.id} keywords 부족`);
    assert.ok(t.instrument.ko && t.instrument.en, `${t.id} instrument 누락`);
    for (const lang of ["ko", "en"]) {
      for (const key of SECTION_KEYS) {
        const pool = t[lang][key];
        assert.ok(Array.isArray(pool) && pool.length >= 2, `${t.id}.${lang}.${key} 세트 2개 미만`);
        for (const set of pool) {
          assert.ok(Array.isArray(set) && set.length >= 2, `${t.id}.${lang}.${key} 줄 2개 미만`);
          for (const line of set) assert.ok(typeof line === "string" && line.trim().length > 0, `${t.id}.${lang}.${key} 빈 줄`);
        }
      }
    }
  }
  // 주제별 story 를 넣으면 자기 자신의 주제로 매칭된다
  for (const t of LYRIC_THEMES) {
    const r = buildLyricResult({ story: t.story, lang: "ko", genre: makeGenre(), mood: makeMood("heartbreak"), vocalId: "female", seed: 0 });
    assert.equal(r.matchedPreset, true, `${t.id} story 미매칭`);
    assert.equal(r.themeId, t.id, `${t.id} story → ${r.themeId}`);
  }
  // 20주제 × 16분위기 × 2언어 전수 조합 — 예외 0 · 빈 가사 0 · Suno v6 태그 8종
  const tags = ["[Intro:", "[Verse 1:", "[Pre-Chorus:", "[Chorus:", "[Verse 2:", "[Bridge:", "[Final Chorus:", "[Outro:"];
  for (const t of LYRIC_THEMES) {
    for (const mood of LYRIC_MOOD_IDS) {
      for (const lang of ["ko", "en"]) {
        const r = buildLyricResult({ story: t.story, lang, genre: makeGenre(), mood: makeMood(mood), vocalId: "female", seed: 3 });
        for (const tag of tags) assert.ok(r.fullText.includes(tag), `${t.id}/${mood}/${lang} 태그 ${tag} 누락`);
        assert.equal(r.sections.length, 8);
        for (const sec of r.sections) assert.ok(sec.lines.length >= 2 && sec.lines.every((l) => l.trim().length > 0), `${t.id}/${mood}/${lang} ${sec.tag} 빈 줄`);
      }
    }
  }
  // 연주곡 모드도 20주제 모두 정상
  for (const t of LYRIC_THEMES) {
    const r = buildLyricResult({ story: t.story, lang: "ko", genre: makeGenre(), mood: makeMood("epic"), vocalId: "instrumental", seed: 0 });
    assert.equal(r.isInstrumental, true);
    assert.ok(r.fullText.includes("연주곡 구조 가이드"));
  }
});

test("예시 칩 접기/펼치기 — 16종·20종을 기본 8개만 보여 주고 [더보기]로 펼친다", () => {
  assert.match(helper, /const MOOD_PREVIEW_COUNT = 8;/);
  assert.match(helper, /const THEME_PREVIEW_COUNT = 8;/);
  assert.match(helper, /visibleMoods\.map/);
  assert.match(helper, /visibleThemes\.map/);
  assert.match(helper, /data-sph="mood-more"/);
  assert.match(helper, /data-sph="theme-more"/);
  assert.match(helper, /더보기 \(\$\{MOODS\.length\}종\)/);
  assert.match(helper, /더보기 \(\$\{LYRIC_THEMES\.length\}종\)/);
  assert.match(helper, /\{MOODS\.length\}종/);
  assert.match(helper, /\{LYRIC_THEMES\.length\}종 · 자유 입력·붙여넣기/);
  // 선택된 칩은 접힌 상태에서도 빠지지 않게 head 에 없으면 덧붙인다
  assert.match(helper, /const sel = MOODS\.find\(\(m\) => m\.id === moodId\);/);
  assert.match(helper, /const sel = activeThemeId \? LYRIC_THEMES\.find\(\(t\) => t\.id === activeThemeId\) : null;/);
});

test("노래 제목(선택) 입력칸 → /api/lyrics title 전달 계약 (최대 80자 · 트림 · 입력 제목 유지)", () => {
  assert.equal(EXTERNAL_PROMPT_TITLE_MAX, 80);
  // UI
  assert.match(helper, /data-sph="song-title"/);
  assert.match(helper, /placeholder="예: 비 오는 팽성역, 그 이름의 승리 — 비워두면 AI가 제목을 지어요"/);
  assert.match(helper, /maxLength=\{EXTERNAL_PROMPT_TITLE_MAX\}/);
  assert.match(helper, /노래 제목 <span className="text-muted">\(선택\)<\/span>/);
  // POST 본문에 title 전달
  assert.match(helper, /title: normalizeExternalTitle\(songTitle\),/);
  // 서버 스키마 · 프롬프트 · 응답
  assert.match(route, /title: z\.string\(\)\.trim\(\)\.max\(80, "노래 제목은 80자 이하로 입력해 주세요\."\)\.optional\(\)\.default\(""\),/);
  assert.match(route, /title\?: string;/);
  assert.match(route, /input\.title/);
  assert.match(route, /노래 제목\(사용자가 정함 · 그대로 유지\): \$\{title\}/);
  assert.match(route, /노래 제목을 함께 주면 그 제목을 그대로 유지하고/);
  assert.match(route, /title: body\.title,/);
  assert.match(route, /const finalTitle = body\.title \? body\.title\.replace\(\/\\s\+\/g, " "\)\.trim\(\)\.slice\(0, 80\) : result\.title;/);
  assert.match(route, /title: finalTitle,/);
  // 주제·줄거리 최대 길이도 2000자로 넉넉하게
  assert.match(route, /\.max\(2000, "주제·줄거리는 2000자 이하로 입력해 주세요\."\)/);
});

test("외부 Claude·ChatGPT 복사용 요청문 — 고른 설정 전부 + 제목 유무 + Suno 규칙을 한 장으로 정리", () => {
  assert.equal(EXTERNAL_PROMPT_BUTTON_LABEL, "📋 Claude·ChatGPT용 요청문 복사");
  const withTitle = buildExternalSunoPrompt({
    genre: "감성 발라드 · K-발라드",
    mood: "💔 애절 · 이별",
    vocal: "👩 여성",
    tempo: "장르 권장",
    bpm: 72,
    lang: "ko",
    title: "  비 오는 팽성역  ",
    story: "비 오는 밤 헤어진 두 사람의 마지막 인사",
    cleanMix: true,
  });
  for (const must of [
    "감성 발라드 · K-발라드",
    "💔 애절 · 이별",
    "👩 여성",
    "장르 권장",
    "약 72 BPM",
    "한국어",
    "비 오는 팽성역",
    "비 오는 밤 헤어진 두 사람의 마지막 인사",
    "그대로 유지",
    "Suno Style Prompt",
    "Exclude Styles",
    "120~400자",
    "muddy mix",
    "[Chorus: layered harmonies, soaring vocal]",
  ]) {
    assert.ok(withTitle.includes(must), `요청문에 「${must}」 누락`);
  }
  assert.ok(!withTitle.includes("  비 오는 팽성역  "), "제목 앞뒤 공백은 정리된다");
  // 비우면 AI가 제목을 짓도록 안내
  const noTitle = buildExternalSunoPrompt({
    genre: "어쿠스틱 · 포크",
    mood: "🌅 희망 · 응원",
    vocal: "👨 남성",
    tempo: "느리게",
    bpm: 72,
    lang: "en",
    title: "   ",
    story: "",
    cleanMix: false,
  });
  assert.ok(noTitle.includes("제목을 함께 지어 주세요"));
  assert.ok(noTitle.includes("주제·줄거리를 먼저 정한 뒤"));
  assert.ok(noTitle.includes("English (영어)"));
  assert.ok(noTitle.includes("아니오 — 곡 분위기에 맞는 질감 위주로"));
  // 연주곡이면 가사 대신 연주 가이드
  const inst = buildExternalSunoPrompt({
    genre: "로파이 · 칠합",
    mood: "🌫️ 몽환 · 아련",
    vocal: "🎹 연주곡",
    tempo: "장르 권장",
    bpm: 82,
    lang: "ko",
    story: "빗소리와 로파이",
    cleanMix: true,
  });
  assert.ok(inst.includes("연주곡이므로 가사 대신"));
  assert.ok(inst.includes("노래(가창)는 넣지 마세요"));
  // 제목 정규화
  assert.equal(normalizeExternalTitle("  a\n b  "), "a b");
  assert.equal(normalizeExternalTitle("가".repeat(120)).length, 80);
  assert.equal(normalizeExternalTitle(undefined), "");
  // UI 배선
  assert.match(helper, /data-sph="copy-external-prompt"/);
  assert.match(helper, /data-sph="ext-fallback"/);
  assert.match(helper, /data-sph="toggle-external-prompt"/);
  assert.match(helper, /navigator\.clipboard/);
  assert.match(helper, /EXTERNAL_PROMPT_BUTTON_LABEL/);
  assert.match(helper, /buildExternalSunoPrompt\(/);
});

test("자유 입력·복붙 공간 — 넉넉한 제목·주제/줄거리 칸 + 📋 붙여넣기 · 🧹 비우기 + 친절한 placeholder", () => {
  // 버튼과 배선
  assert.match(helper, /data-sph="paste-story"/);
  assert.match(helper, /📋 붙여넣기/);
  assert.match(helper, /data-sph="clear-story"/);
  assert.match(helper, /🧹 비우기/);
  assert.match(helper, /navigator\.clipboard\.readText\(\)/);
  assert.match(helper, /data-sph="paste-hint"/);
  assert.match(helper, /data-sph="story-count"/);
  // 붙여넣기 실패 시 직접 붙여넣기 안내 + 입력칸 포커스
  assert.match(helper, /직접 붙여넣어 주세요/);
  assert.match(helper, /storyRef\.current\?\.focus\(\)/);
  // 스티어링 요청 placeholder 원문
  assert.match(
    helper,
    /예시 버튼을 고르지 않아도 돼요\. 본인이 직접 쓰거나 메모장·카톡에서 복사한 제목·주제·줄거리·장면을 여기에 편하게 붙여넣어 주세요 \(길어도 괜찮아요\)\./,
  );
  // 넉넉한 높이 (CSS)
  const storyCss = css.match(/\.sph-story \{[^}]+\}/)?.[0] ?? "";
  const h = Number(storyCss.match(/min-height:\s*(\d+)px/)?.[1] ?? 0);
  assert.ok(h >= 140, `.sph-story min-height ${h}px — 140px 이상이어야 함`);
  const titleCss = css.match(/\.sph-song-title \{[^}]+\}/)?.[0] ?? "";
  const th = Number(titleCss.match(/min-height:\s*(\d+)px/)?.[1] ?? 0);
  assert.ok(th >= 60, `.sph-song-title min-height ${th}px — 60px 이상이어야 함`);
  assert.ok(Number(titleCss.match(/padding:\s*(\d+)px/)?.[1] ?? 0) >= 12);
  // 주제·줄거리 칸은 '예시' 아래·'노래 제목' 아래에 있고 textarea(rows 6)로 넉넉하다
  assert.match(helper, /rows=\{6\}[\s\S]{0,300}data-sph="story-input"|data-sph="story-input"[\s\S]{0,300}rows=\{6\}/);
  assert.ok(helper.indexOf('data-sph="song-title"') < helper.indexOf('data-sph="story-input"'));
  assert.ok(helper.indexOf('data-sph="paste-story"') < helper.indexOf('data-sph="story-input"'));
});

test("클로드 1차 검증 반영 — GPT 모델 gpt-6-luna + max_completion_tokens/reasoning_effort·깨진 AI 답변 실패 처리·한도 반환·주제 매칭 오탐 방지", () => {
  // 필수 1: gpt-4o-mini 는 2027-01-14 종료 예정 → 공식 대체 모델 gpt-6-luna, 호출 파라미터도 이 모델 규격으로
  assert.match(route, /const MODEL_OPENAI = "gpt-6-luna";/);
  assert.ok(!route.includes('"gpt-4o-mini"'));
  assert.match(route, /2027-01-14 종료 예정/);
  assert.match(route, /max_completion_tokens: 2000,/);
  assert.match(route, /reasoning_effort: "none",/);
  const openAiCall = route.slice(route.indexOf("async function callOpenAi"), route.indexOf("async function callClaude"));
  assert.ok(!/\bmax_tokens:/.test(openAiCall), "gpt-6-luna 는 max_tokens 대신 max_completion_tokens 사용");
  assert.ok(!/\btemperature:/.test(openAiCall), "gpt-6-luna 는 temperature 대신 reasoning_effort='none'");
  assert.match(openAiCall, /response_format: \{ type: "json_object" \}/);

  // 필수 2: 깨진 답변(구간 태그 없음·거절문·중간 잘림)은 실패로 처리해 다른 공급자로 백업하고 한도를 돌려준다
  const parseBlock = route.slice(route.indexOf("function parseModelContent"), route.indexOf("interface ProviderCallResult"));
  assert.match(parseBlock, /if \(!\/\^\\\[\[\^\\\]\]\+\\\]\/m\.test\(lyrics\)\) return null;/);
  assert.ok(!parseBlock.includes("lyrics = cleaned;"), "원문 통째로 가사로 쓰던 옛 폴백 제거");
  assert.match(parseBlock, /replace\(\/\\r\?\\n\/g, "\\\\n"\)/, "문자열 안 생줄바꿈 이스케이프");
  assert.match(route, /\.delete\(\)\s*\n\s*\.eq\("id", claimId\)/, "실패 시 선점한 한도 슬롯 삭제 유지");

  // 이모지가 200번째 글자에 걸려도 서러게이트 쌍이 잘리지 않는다 (p_theme)
  assert.ok(route.includes('p_theme: Array.from(body.story.replace(/\\u0000/g, "")).slice(0, 200).join(""),'));

  // 필수 3: 연주곡 모드를 거쳐도 AI 가사·편집 가사·연주곡 중 새로 쓴 줄거리가 사라지지 않는다
  assert.match(helper, /function pickGenre\(next: GenreDef\) \{\s*\n\s*if \(aiBusy\) return;/);
  assert.match(helper, /setMoodId\(next\.defaultMood\);\s*\n\s*pickVocal\(next\.defaultVocal\);/);
  assert.match(helper, /function pickVocal\(nextId: VocalId\) \{\s*\n\s*if \(aiBusy\) return;/);
  assert.match(helper, /setDraft\(saved\.draft \?\? \(draft \? \{ \.\.\.draft, vocalId: nextId \} : null\)\);/);
  assert.ok(!/setStory\(saved\.story\)/.test(helper), "연주곡 중 새로 쓴 줄거리를 덮어쓰지 않는다");

  // 필수 4: 확인 없이 가사를 덮어쓰는 버튼 2곳에 확인 추가
  assert.match(helper, /if \(isProtected && !window\.confirm\("지금 가사\(AI 가사·직접 고친 가사\)가 사라집니다\. 예시 초안으로 바꿀까요\?"\)\) return;/);
  assert.match(helper, /if \(isProtected && !window\.confirm\("지금 가사가 새 AI 가사로 바뀝니다 \(AI 작사 1회 사용\)\. 계속할까요\?"\)\) return;/);

  // 주제 매칭 오탐 방지 — 짧은 키워드 1개만 걸린 자유 줄거리는 준비된 주제로 덮지 않는다 (영문은 단어 경계 비교)
  const oneWord = buildLyricResult({ story: "중고차 매장 사장님의 하루", lang: "ko", genre: makeGenre(), mood: makeMood("heartbreak"), vocalId: "female", seed: 0 });
  assert.equal(oneWord.matchedPreset, false, "「하루」 하나로 '지친 하루의 위로'가 되면 안 된다");
  assert.ok(oneWord.customKeywords.length >= 1);
  const train = buildLyricResult({ story: "train ride home", lang: "en", genre: makeGenre(), mood: makeMood("love"), vocalId: "female", seed: 0 });
  assert.notEqual(train.themeId, "rain", "train 안의 rain 이 '비 오는 밤 이별'로 오인되면 안 된다");
  assert.equal(train.matchedPreset, false);
  // 실제 예시 줄거리는 여전히 자기 주제로 매칭된다
  assert.equal(buildLyricResult({ story: "새벽 드라이브", lang: "ko", genre: makeGenre(), mood: makeMood("dreamy"), vocalId: "female", seed: 0 }).themeId, "drive");
  assert.equal(buildLyricResult({ story: "비 오는 밤 이별", lang: "ko", genre: makeGenre(), mood: makeMood("heartbreak"), vocalId: "female", seed: 0 }).themeId, "rain");
});

test("클로드 검증 부가 반영 — 외부 요청문 연주곡·영어 모순 제거, 제목 이모지 안전, 저장 제목·붙여넣기 잘림 안내·비우기 되돌리기", () => {
  // 연주곡 요청문 — '가창 금지' 와 close-mic vocal·sung in Korean 이 섞이지 않는다
  const inst = buildExternalSunoPrompt({
    genre: "로파이 · 칠합", mood: "🌫️ 몽환 · 아련", vocal: "🎹 연주곡", tempo: "장르 권장", bpm: 82,
    lang: "ko", title: "", story: "빗소리와 로파이", cleanMix: true,
  });
  assert.ok(inst.includes("2) 🎹 구간별 연주 가이드:"));
  assert.ok(inst.includes("instrumental, no vocals"));
  assert.ok(!inst.includes("close-mic vocal"), "연주곡인데 보컬 지시가 남으면 안 된다");
  assert.ok(!inst.includes("sung in Korean"), "연주곡인데 언어 지시가 남으면 안 된다");
  // 영어 가사는 영어 음절 규칙으로 안내
  const en = buildExternalSunoPrompt({
    genre: "어쿠스틱 · 포크", mood: "🌅 희망 · 응원", vocal: "👨 남성", tempo: "느리게", bpm: 72,
    lang: "en", title: "Morning Light", story: "a new morning", cleanMix: true,
  });
  assert.ok(en.includes("영어 가사는 한 줄 6~10음절"));
  assert.ok(en.includes("sung in English"));
  // 제목 80자 자를 때 이모지(서러게이트) 반쪽이 남지 않는다
  const t = normalizeExternalTitle("가".repeat(79) + "😀");
  assert.equal(t.length <= 80, true);
  assert.ok(!/[\uD800-\uDBFF]$/.test(t), "서러게이트 반쪽이 끝에 남으면 안 된다");
  // 저장 제목 — 노래 제목 칸을 비워 두지 않았으면 그 제목을 저장
  assert.match(helper, /const finalTitle = \(noteTitle\.trim\(\) \|\| normalizeExternalTitle\(songTitle\) \|\| aiLyrics\?\.title \|\| `\$\{genre\.name\} 가사`\)\.slice\(0, 120\);/);
  // 붙여넣기 2000자 잘림 안내 + 비우기 되돌리기
  assert.match(helper, /const STORY_MAX = 2000;/);
  assert.match(helper, /`📋 붙여넣었어요 — \$\{STORY_MAX\}자까지만 넣고 \$\{cut\}자는 잘렸어요\.`/);
  assert.match(helper, /data-sph="undo-clear-story"/);
  assert.match(helper, /↩️ 비운 글 되돌리기/);
  assert.match(helper, /setLastClearedStory\(story\);/);
});
