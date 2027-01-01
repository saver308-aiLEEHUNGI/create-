// K-AI MUSIC Suno용 가사·프롬프트 도우미 — 7개국어 확장 (ko·en·ja·fr·hi·zh·es)
// 실행: node --test tests/suno-7lang.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import {
  LYRIC_THEMES,
  LYRIC_MOOD_IDS,
  LYRIC_LANGS,
  LYRIC_LANG_IDS,
  lyricLangMeta,
  lyricLangStyleTags,
  lyricLangGuide,
  sliceGraphemes,
  isCoreLyricLang,
  hasTemplateGuide,
  lyricTextMatchesLang,
  buildLyricResult,
} from "../src/components/studio/suno-lyrics.ts";
import {
  buildExternalSunoPrompt,
  EXTERNAL_LANGS,
  externalLangLabel,
} from "../src/components/studio/suno-external-prompt.ts";
import { buildPrompt, STYLE_LANG_TAGS, TEMPO_EN } from "../src/components/studio/suno-style-prompt.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const helper = read("../src/components/studio/SunoPromptHelper.tsx");
const route = read("../src/app/api/lyrics/route.ts");
const css = read("../src/app/globals.css");

const ALL_LANGS = ["ko", "en", "ja", "fr", "hi", "zh", "es"];
const TEMPLATE_LANGS = ["ja", "fr", "hi", "zh", "es"];
const TAGS = [
  "[Intro: soft instrumental build]",
  "[Verse 1: intimate close-mic vocal]",
  "[Pre-Chorus: rising tension]",
  "[Chorus: layered harmonies, soaring vocal]",
  "[Verse 2: intimate close-mic vocal, added texture]",
  "[Bridge: stripped down]",
  "[Final Chorus: full intensity]",
  "[Outro: clean ending]",
];
const makeGenre = (id = "ballad") => ({ id, name: "감성 발라드 · K-발라드", sections: [] });
const makeMood = (id) => ({ id, emoji: "🎵", label: id });

/* ------------------------------------------------------------------ */
/*  1. 언어 메타데이터 7개국어                                           */
/* ------------------------------------------------------------------ */
test("7개국어 메타데이터 — ko·en·ja·fr·hi·zh·es 7종이 순서대로 채워지고, 칩은 LYRIC_LANGS 를 그대로 그린다", () => {
  assert.deepEqual(LYRIC_LANG_IDS, ALL_LANGS);
  assert.equal(LYRIC_LANGS.length, 7);
  assert.deepEqual(LYRIC_LANGS.map((l) => l.id), ALL_LANGS);
  const flags = { ko: "🇰🇷", en: "🇬🇧", ja: "🇯🇵", fr: "🇫🇷", hi: "🇮🇳", zh: "🇨🇳", es: "🇪🇸" };
  const natives = { ko: "한국어", en: "English", ja: "日本語", fr: "Français", hi: "हिन्दी", zh: "中文", es: "Español" };
  const leads = {
    ko: "sung in Korean",
    en: "sung in English",
    ja: "sung in Japanese",
    fr: "sung in French",
    hi: "sung in Hindi",
    zh: "sung in Mandarin Chinese",
    es: "sung in Spanish",
  };
  const vocals = {
    ko: null,
    en: null,
    ja: "Japanese vocals",
    fr: "French vocals",
    hi: "Hindi vocals",
    zh: "Mandarin Chinese vocals",
    es: "Spanish vocals",
  };
  for (const id of ALL_LANGS) {
    const m = lyricLangMeta(id);
    assert.equal(m.id, id);
    assert.equal(m.flag, flags[id], `${id} 국기`);
    assert.equal(m.nativeLabel, natives[id], `${id} 원어 표기`);
    assert.equal(m.sunoLanguageHint, leads[id], `${id} Style 언어 태그`);
    assert.equal(m.vocalTag, vocals[id], `${id} 보컬 언어 힌트`);
    assert.ok(m.label && m.chipLabel === `${m.flag} ${m.nativeLabel}`, `${id} 칩 라벨`);
    assert.ok(m.syllableGuide.length >= 10, `${id} 음절 가이드`);
    assert.ok(m.poeticNote.length >= 10, `${id} 작사 팁`);
  }
  assert.equal(isCoreLyricLang("ko"), true);
  assert.equal(isCoreLyricLang("en"), true);
  for (const id of TEMPLATE_LANGS) assert.equal(isCoreLyricLang(id), false);
  assert.deepEqual(lyricLangStyleTags("ja"), { lead: "sung in Japanese", vocal: "Japanese vocals" });
  assert.deepEqual(lyricLangStyleTags("ko"), { lead: "sung in Korean", vocal: null });

  // UI — 2버튼(한국어|English)을 7개국어 칩 그룹으로 확장, aria-pressed · data-sph=lang-<id>
  assert.match(helper, /<div className="sph-chips sph-chips-lang" role="group" aria-label="가사 언어 선택 \(7개국어\)">/);
  assert.match(helper, /\{LYRIC_LANGS\.map\(\(l\) => \(/);
  assert.match(helper, /aria-pressed=\{lang === l\.id\}/);
  assert.match(helper, /data-sph=\{`lang-\$\{l\.id\}`\}/);
  assert.match(helper, /\{l\.chipLabel\}/);
  assert.ok(!helper.includes('data-sph="lang-ko"'), "옛 2버튼 하드코딩 제거");
  assert.ok(!helper.includes('data-sph="lang-en"'), "옛 2버튼 하드코딩 제거");
  // 칩 CSS — 줄바꿈 · 360px 넘침 방지(nowrap + flex-wrap)
  assert.match(css, /\.sph-chips-lang \{[^}]*flex: 1 1 100%;[^}]*min-width: 0;/);
  assert.match(css, /\.sph-chip-lang \{[^}]*white-space: nowrap;/);
  const chipsCss = css.match(/\.sph-chips \{[^}]+?\}/)?.[0] ?? "";
  assert.match(chipsCss, /flex-wrap: wrap;/);
});

/* ------------------------------------------------------------------ */
/*  2. 무료 시적 가사 초안 — 7개국어 × 20주제                            */
/* ------------------------------------------------------------------ */
test("7개국어 × 20주제 × 16분위기 전수 — 예외 0 · 빈 줄 0 · ko/en 은 완편(템플릿 아님) · ja/fr/hi/zh/es 는 정직한 구조 템플릿", () => {
  for (const lang of ALL_LANGS) {
    for (const theme of LYRIC_THEMES) {
      for (const moodId of LYRIC_MOOD_IDS) {
        const r = buildLyricResult({
          story: theme.story,
          lang,
          genre: makeGenre(),
          mood: makeMood(moodId),
          vocalId: "female",
          seed: 3,
        });
        assert.equal(r.lang, lang);
        assert.equal(r.isInstrumental, false);
        assert.equal(r.isTemplate, !isCoreLyricLang(lang), `${lang}/${theme.id}/${moodId} isTemplate`);
        assert.equal(r.sections.length, 8, `${lang}/${theme.id} 구간 8개`);
        for (let i = 0; i < 8; i++) {
          assert.equal(r.sections[i].tag, TAGS[i]);
          assert.ok(r.sections[i].lines.length >= 2, `${lang}/${theme.id}/${moodId} ${TAGS[i]} 줄`);
          assert.ok(r.sections[i].lines.every((l) => typeof l === "string" && l.trim().length > 0), `${lang} 빈 줄`);
        }
        assert.equal(r.tagsText, TAGS.join("\n"));
        for (const tag of TAGS) assert.ok(r.fullText.includes(tag), `${lang} 태그 ${tag} 누락`);
      }
    }
  }
  // ko/en 완편 가사는 기존 그대로 — 20주제 전부 주제와 무관한 다른 문장(템플릿 문구 없음)
  for (const lang of ["ko", "en"]) {
    for (const theme of LYRIC_THEMES) {
      const r = buildLyricResult({ story: theme.story, lang, genre: makeGenre(), mood: makeMood("heartbreak"), vocalId: "female", seed: 0 });
      assert.equal(r.isTemplate, false);
      assert.ok(!r.fullText.includes("구조 템플릿"));
      assert.ok(!r.fullText.includes("構成テンプレート"));
      assert.equal(r.matchedPreset, true);
      assert.equal(r.themeId, theme.id);
    }
  }
  // 연주곡은 7개국어 모두 기존 구조 가이드(템플릿 아님) — 새 5개국어도 에러 0
  for (const lang of ALL_LANGS) {
    for (const theme of LYRIC_THEMES) {
      const r = buildLyricResult({ story: theme.story, lang, genre: makeGenre(), mood: makeMood("epic"), vocalId: "instrumental", seed: 0 });
      assert.equal(r.isInstrumental, true);
      assert.equal(r.isTemplate, false);
      assert.ok(r.fullText.includes("연주곡 구조 가이드"));
    }
  }
});

test("ja/fr/hi/zh/es 템플릿 — 원어 스크립트(한자·가나·데바나가리·악센트) 유지 + '완성 가사'로 속이지 않는 정직한 배지·문구", () => {
  const markers = {
    ja: { headline: "構成テンプレート", script: /[\u3040-\u30ff\u4e00-\u9fff]/, section: "サビ" },
    fr: { headline: "Modèle de structure", script: /[éèêàçùôîœ]/, section: "Refrain" },
    hi: { headline: "संरचना टेम्पलेट", script: /[\u0900-\u097F]/, section: "मुखड़ा" },
    zh: { headline: "歌词结构模板", script: /[\u4e00-\u9fff]/, section: "副歌" },
    es: { headline: "Plantilla de estructura", script: /[áéíóúñ¿¡]/, section: "Coro" },
  };
  for (const lang of TEMPLATE_LANGS) {
    const meta = lyricLangMeta(lang);
    const r = buildLyricResult({
      story: "비 오는 밤 이별",
      lang,
      genre: makeGenre(),
      mood: makeMood("heartbreak"),
      vocalId: "female",
      seed: 0,
    });
    assert.equal(r.isTemplate, true);
    assert.ok(r.fullText.includes(markers[lang].headline), `${lang} 헤드라인`);
    assert.match(r.fullText, markers[lang].script, `${lang} 원어 문자 보존`);
    assert.ok(r.fullText.includes(markers[lang].section), `${lang} 구간 안내`);
    assert.ok(r.fullText.includes(meta.nativeLabel), `${lang} 원어 라벨`);
    assert.ok(r.fullText.includes("AI 맞춤 작사"), `${lang} 완성 경로 안내`);
    assert.ok(r.fullText.includes(meta.syllableGuide), `${lang} 음절 가이드`);
    assert.ok(r.fullText.includes(meta.poeticNote), `${lang} 작사 팁`);
    // 완성 가사처럼 보이는 8구간 완성 문장이 아니라 안내·예시 줄이다
    assert.ok(r.sections.every((s) => s.lines.length === 2));
  }
  // UI — 정직한 배지·안내(템플릿을 완성 가사처럼 표시하지 않는다)
  assert.ok(helper.includes("구조 템플릿 · AI 버튼으로 완성"));
  assert.match(helper, /data-sph="template-badge"/);
  assert.match(helper, /isTemplateOnly \? \(/);
  assert.match(helper, /data-sph="template-warn"/);
  assert.match(helper, /아직 완성 가사가 아니에요/);
  assert.match(helper, /완성 가사가 아니라 구조 템플릿이에요/);
  // 템플릿에서는 '다른 표현으로 다시 쓰기' 버튼을 숨긴다(눌러도 바뀌지 않는 버튼 방지)
  assert.match(helper, /aiLyrics \|\| \(lyricResult && !lyricResult\.isInstrumental && !lyricResult\.isTemplate\)/);
  // 배지는 실제 가사 언어를 표시
  assert.match(helper, /lyricLangMeta\(lyricResult\.lang\)\.nativeLabel/);
  assert.match(helper, /lyricLangMeta\(aiLyrics\.lang \?\? lang\)\.nativeLabel/);
  // 연주곡일 때는 템플릿 배지가 붙지 않는다(template-badge 는 isTemplate 조건 안)
  assert.match(helper, /isTemplateOnly \? \(\s*<span className="sph-badge sph-badge-template" data-sph="template-badge">/);
  assert.match(css, /\.sph-badge-template \{[^}]+\}/);
});

/* ------------------------------------------------------------------ */
/*  3. Suno Style Prompt 언어 보컬 태그 (연주곡 제외)                    */
/* ------------------------------------------------------------------ */
test("buildPrompt — 새 5개국어는 언어 보컬 힌트를 붙이고 ko/en 은 기존 문구 유지, 연주곡이면 언어·보컬 태그를 붙이지 않는다", () => {
  const genre = {
    id: "ballad",
    style: "emotional Korean ballad, soft piano and warm strings, expressive melody, gentle acoustic guitar",
    exclude: "heavy metal, aggressive rap, EDM drop",
    bpm: { genre: 72, slow: 60, mid: 84, fast: 100 },
    sections: [{ tag: "[Intro]" }, { tag: "[Verse 1]" }, { tag: "[Chorus]" }],
  };
  const mood = { en: "heartfelt, emotional, tender" };
  const female = { id: "female", en: "female lead vocal, clear emotional delivery" };
  const instrumental = { id: "instrumental", en: "instrumental, no vocals", exclude: "vocals, singing, choir, spoken word" };

  const expected = {
    ko: { lead: "sung in Korean", vocal: null },
    en: { lead: "sung in English", vocal: null },
    ja: { lead: "sung in Japanese", vocal: "Japanese vocals" },
    fr: { lead: "sung in French", vocal: "French vocals" },
    hi: { lead: "sung in Hindi", vocal: "Hindi vocals" },
    zh: { lead: "sung in Mandarin Chinese", vocal: "Mandarin Chinese vocals" },
    es: { lead: "sung in Spanish", vocal: "Spanish vocals" },
  };
  for (const lang of ALL_LANGS) {
    const r = buildPrompt(genre, mood, female, "genre", true, lang);
    assert.ok(r.stylePrompt.startsWith(`${expected[lang].lead}, `), `${lang} 맨 앞 언어 태그`);
    if (expected[lang].vocal) {
      assert.ok(r.stylePrompt.includes(`, ${expected[lang].vocal}, `), `${lang} 보컬 언어 힌트`);
      assert.ok(r.stylePrompt.indexOf(expected[lang].lead) < r.stylePrompt.indexOf(expected[lang].vocal), `${lang} 언어 → 보컬 순서`);
    } else {
      assert.ok(!/Korean vocals|English vocals/.test(r.stylePrompt), `${lang} 기존 문구 유지(보컬 언어 힌트 없음)`);
    }
    assert.ok(r.stylePrompt.includes("~72 BPM"), `${lang} BPM`);
    assert.equal(r.bpm, 72);
    assert.ok(r.excludePrompt.includes("muddy mix"));

    // 🎹 연주곡 — 보컬 언어 태그 절대 금지
    const inst = buildPrompt(genre, mood, instrumental, "genre", true, lang);
    assert.ok(inst.stylePrompt.includes("instrumental, no vocals"), `${lang} 연주곡`);
    assert.ok(!inst.stylePrompt.includes("sung in"), `${lang} 연주곡에 sung in 금지`);
    assert.ok(!/Japanese vocals|French vocals|Hindi vocals|Mandarin Chinese vocals|Spanish vocals|Korean vocals|English vocals/.test(inst.stylePrompt), `${lang} 연주곡에 보컬 언어 태그 금지`);
    assert.ok(inst.excludePrompt.includes("vocals, singing, choir, spoken word"));
  }
  // 새 5개국어는 서로 다른 보컬 태그를 쓴다
  const vocalTags = new Set(TEMPLATE_LANGS.map((l) => expected[l].vocal));
  assert.equal(vocalTags.size, 5);

  // STYLE_LANG_TAGS(suno-style-prompt) ↔ LYRIC_LANGS(suno-lyrics) 같은 값 — 이중 표 불일치 방지
  for (const lang of ALL_LANGS) {
    assert.deepEqual(STYLE_LANG_TAGS[lang], lyricLangStyleTags(lang), `${lang} 언어 태그 일치`);
    assert.equal(STYLE_LANG_TAGS[lang].lead, lyricLangMeta(lang).sunoLanguageHint);
    assert.equal(STYLE_LANG_TAGS[lang].vocal, lyricLangMeta(lang).vocalTag);
  }
  assert.equal(TEMPO_EN.genre, "at the genre's signature tempo");

  // 컴포넌트 배선 — buildPrompt 는 순수 모듈에서, 고른 가사 언어(lang)를 그대로 넘긴다
  // (2027-01-01 제작 순서 4단계 개편에서 중복이던 ‘스타일 프롬프트 요약’ 상자를 걷어내고,
  //  언어 보컬 태그는 buildPrompt 한 곳에서만 붙인다 — 위 buildPrompt 전수 시험이 그 값을 검증한다)
  assert.match(helper, /import \{ buildPrompt \} from "\.\/suno-style-prompt";/);
  assert.match(helper, /buildPrompt\(genre, mood, vocal, tempo, cleanMix, lang\)/);
  // 외부 요청문 · AI 요청에도 고른 가사 언어(lang)가 그대로 들어간다
  assert.match(helper, /buildExternalSunoPrompt\(\{[\s\S]{0,260}?lang,/);
  assert.match(helper, /lang,\n\s+cleanMix,\n\s+provider,/);
});

/* ------------------------------------------------------------------ */
/*  4. 외부 Claude·ChatGPT 복사용 요청문 7개국어                          */
/* ------------------------------------------------------------------ */
test("buildExternalSunoPrompt — 7개국어 각각 제목·가사는 선택 언어, Style/Exclude 는 영문, 언어별 음절·호흡 규칙 포함", () => {
  const base = {
    genre: "감성 발라드 · K-발라드",
    mood: "💔 애절 · 이별",
    vocal: "👩 여성",
    tempo: "장르 권장",
    bpm: 72,
    title: "  《비 오는 팽성역》  ",
    story: "비 오는 밤 헤어진 두 사람의 마지막 인사",
    cleanMix: true,
  };
  const checks = {
    ko: { label: "한국어", rule: "한국어 가사는 한 줄 8~12음절", style: "sung in Korean", vocalTag: null },
    en: { label: "English (영어)", rule: "영어 가사는 한 줄 6~10음절", style: "sung in English", vocalTag: null },
    ja: { label: "日本語 (일본어)", rule: "한 줄 10~14모라", style: "sung in Japanese", vocalTag: "Japanese vocals" },
    fr: { label: "Français (프랑스어)", rule: "연음(liaison)", style: "sung in French", vocalTag: "French vocals" },
    hi: { label: "हिन्दी (힌디어)", rule: "देवनागरी", style: "sung in Hindi", vocalTag: "Hindi vocals" },
    zh: { label: "中文 (중국어)", rule: "간체자", style: "sung in Mandarin Chinese", vocalTag: "Mandarin Chinese vocals" },
    es: { label: "Español (스페인어)", rule: "sinalefa", style: "sung in Spanish", vocalTag: "Spanish vocals" },
  };
  for (const lang of ALL_LANGS) {
    const c = checks[lang];
    const out = buildExternalSunoPrompt({ ...base, lang });
    assert.equal(externalLangLabel(lang), c.label, `${lang} 라벨`);
    assert.ok(out.includes(`- 가사 언어: ${c.label}`), `${lang} 언어 라인`);
    assert.ok(out.includes(c.rule), `${lang} 음절·호흡 규칙`);
    assert.ok(out.includes(`3. `) && out.includes(c.rule), `${lang} 규칙 번호`);
    assert.ok(out.includes(c.style), `${lang} Style 언어 태그`);
    assert.ok(out.includes("Style Prompt는 Suno ‘Style of Music’ 칸에 붙여넣는 영문(English)"), `${lang} Style 영문 유지`);
    assert.ok(out.includes("Exclude Styles는 영문 쉼표 태그"), `${lang} Exclude 영문 유지`);
    assert.ok(out.includes("비 오는 팽성역") && out.includes("그대로 유지"), `${lang} 제목 유지`);
    assert.ok(out.includes(base.story), `${lang} 줄거리`);
    assert.ok(out.includes(c.label) && out.includes("완편 가사를 새로 창작"), `${lang} 가사 언어 지시`);
    if (c.vocalTag) {
      assert.ok(out.includes(`언어(${c.style}, ${c.vocalTag})`), `${lang} 언어+보컬 힌트`);
    } else {
      assert.ok(out.includes(`언어(${c.style})`), `${lang} 기존 언어 표기`);
      assert.ok(!/Korean vocals|English vocals/.test(out), `${lang} ko/en 은 기존 문구 유지`);
    }
  }
  // 제목을 비우면 새 5개국어는 제목도 그 언어로 지으라고 안내
  const jaNoTitle = buildExternalSunoPrompt({ ...base, lang: "ja", title: "" });
  assert.ok(jaNoTitle.includes("제목을 日本語로 함께 지어 주세요"));
  assert.ok(jaNoTitle.includes("제목도 日本語로 지으세요"));
  assert.ok(!jaNoTitle.includes("제목도 한국어로"));
  // 연주곡 — 보컬 언어 태그·언어 지시가 남지 않는다
  for (const lang of ALL_LANGS) {
    const inst = buildExternalSunoPrompt({ ...base, lang, vocal: "🎹 연주곡" });
    assert.ok(inst.includes("연주곡이므로 가사 대신"));
    assert.ok(inst.includes("instrumental, no vocals"));
    assert.ok(!inst.includes("sung in"), `${lang} 연주곡에 sung in 금지`);
    assert.ok(!/Japanese vocals|French vocals|Hindi vocals|Mandarin Chinese vocals|Spanish vocals/.test(inst), `${lang} 연주곡 보컬 힌트 금지`);
    assert.ok(!inst.includes("close-mic vocal"));
  }
  // EXTERNAL_LANGS ↔ LYRIC_LANGS 값 일치 (이중 표 불일치 방지)
  for (const lang of ALL_LANGS) {
    const meta = lyricLangMeta(lang);
    assert.equal(EXTERNAL_LANGS[lang].nativeLabel, meta.nativeLabel, `${lang} 원어`);
    assert.equal(EXTERNAL_LANGS[lang].styleLead, meta.sunoLanguageHint, `${lang} 언어 태그`);
    assert.equal(EXTERNAL_LANGS[lang].vocalTag, meta.vocalTag, `${lang} 보컬 태그`);
    assert.ok(EXTERNAL_LANGS[lang].syllableRule.length >= 20, `${lang} 규칙`);
  }
});

/* ------------------------------------------------------------------ */
/*  5. /api/lyrics 7개국어 스키마 · 유니코드 보존                        */
/* ------------------------------------------------------------------ */
test("/api/lyrics — zod lang 7개국어 enum · 언어별 지시 프롬프트 · 유니코드를 망가뜨리지 않는 파싱", () => {
  // 스키마
  assert.match(route, /lang: z\.enum\(\["ko", "en", "ja", "fr", "hi", "zh", "es"\]\)\.optional\(\)\.default\("ko"\),/);
  assert.match(route, /import \{ lyricLangGuide, lyricLangMeta, sliceGraphemes, type LyricLang \} from "@\/components\/studio\/suno-lyrics";/);
  // 시스템 프롬프트 — 7개국어 언어 규칙 · Style 은 항상 영문
  for (const token of ["ko 한국어", "en English", "ja 日本語", "fr Français", "hi हिन्दी", "zh 简体中文", "es Español"]) {
    assert.ok(route.includes(token), `SYSTEM_PROMPT 언어 목록 ${token} 누락`);
  }
  assert.ok(route.includes("style_prompt 는 lang 과 관계없이 항상 영문으로 씁니다"));
  assert.ok(route.includes("Japanese vocals") && route.includes("French vocals") && route.includes("Hindi vocals"));
  assert.ok(route.includes("Mandarin Chinese vocals") && route.includes("Spanish vocals"));
  // 유저 프롬프트 — 선택 언어 표시 + [언어별 지시] 블록
  assert.match(route, /가사 언어: \$\{langMeta\.nativeLabel\} \(\$\{langMeta\.label\}\)/);
  assert.match(route, /"\[언어별 지시\]",\s*\n\s*\.\.\.lyricLangGuide\(input\.lang\),/);
  assert.match(route, /lang: LyricLang;/);
  // 정규화(NFKC 등)로 글자를 바꾸는 코드가 없다 — 데바나가리·한자·악센트 원문 유지
  assert.ok(!route.includes(".normalize("), "route.ts 가 normalize() 로 유니코드를 바꾸면 안 된다");
  assert.ok(!helper.includes(".normalize("), "SunoPromptHelper 가 normalize() 로 유니코드를 바꾸면 안 된다");

  // 언어별 지시 내용 — 7개국어 모두 원어 라벨·음절·Style 태그를 담고, ko/en 은 기존 문구 유지
  for (const lang of ALL_LANGS) {
    const meta = lyricLangMeta(lang);
    const guide = lyricLangGuide(lang).join("\n");
    assert.ok(guide.includes(meta.nativeLabel), `${lang} 지시에 원어 라벨`);
    assert.ok(guide.includes(meta.syllableGuide), `${lang} 지시에 음절 가이드`);
    assert.ok(guide.includes(meta.poeticNote), `${lang} 지시에 작사 팁`);
    assert.ok(guide.includes(`"${meta.sunoLanguageHint}"`), `${lang} 지시에 Style 언어 태그`);
    if (meta.vocalTag) assert.ok(guide.includes(`"${meta.vocalTag}"`), `${lang} 지시에 보컬 태그`);
    assert.ok(guide.includes("항상 영문"), `${lang} Style/Exclude 영문 유지 문구`);
  }

  // ── route.ts 의 실제 parseModelContent 함수를 꺼내 실행한다 (Next 의존 없이) ──
  const start = route.indexOf("function parseModelContent");
  assert.ok(start > 0, "route.ts 에 parseModelContent 가 있어야 한다");
  const end = route.indexOf("\n}\n", start) + 3;
  const fnSrc = route.slice(start, end);
  const js = ts.transpileModule(fnSrc, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    reportDiagnostics: false,
  }).outputText;
  const parseModelContent = new Function("sliceGraphemes", `${js}\nreturn parseModelContent;`)(sliceGraphemes);
  assert.equal(typeof parseModelContent, "function");

  const payloads = [
    {
      lang: "ja",
      title: "雨の夜に、もう一度",
      lines: ["[Intro: soft instrumental build]", "雨の音が窓を叩く", "君の面影が浮かぶ", "言えなかった言葉が　喉の奥で震える"],
    },
    {
      lang: "hi",
      title: "बारिश की रात",
      lines: ["[Intro: soft instrumental build]", "भीगी खिड़की पर तेरी परछाईं डोलती है", "अनकही बातें गले में अटकी रहती हैं", "बारिश की रात, लौट आओ एक बार"],
    },
    {
      lang: "zh",
      title: "雨夜里再回到我身边",
      lines: ["[Intro: soft instrumental build]", "雨打窗前　你的影子还在摇晃", "没说出口的话　还卡在喉咙里", "雨夜里　再回到我身边一次"],
    },
    {
      lang: "fr",
      title: "Sous la pluie, une dernière fois",
      lines: ["[Intro: soft instrumental build]", "Sous la pluie, ton ombre glisse sur le mur", "Les mots que je n'ai pas dits tremblent encore", "Été, cœur, ça recommence — une dernière fois"],
    },
    {
      lang: "es",
      title: "En la noche de lluvia",
      lines: ["[Intro: soft instrumental build]", "Bajo la lluvia tu sombra tiembla en la pared", "¿Por qué no dije nada? ¡Qué dolor!", "En la noche de lluvia, vuelve junto a mí"],
    },
  ];
  for (const p of payloads) {
    const lyrics = p.lines.join("\n");
    const content = JSON.stringify({
      title: p.title,
      lyrics,
      style_prompt: "slow K-ballad, ~72 BPM, Japanese vocals, warm piano, lush strings, clean balanced mix",
    });
    const parsed = parseModelContent(content);
    assert.ok(parsed, `${p.lang} 파싱 성공`);
    assert.equal(parsed.lyrics, lyrics, `${p.lang} 가사 줄바꿈·유니코드 원문 보존`);
    assert.equal(parsed.title, p.title, `${p.lang} 제목 유니코드 원문 보존`);
    assert.equal([...parsed.lyrics].length, [...lyrics].length);
    // 생줄바꿈(문자열 안 실제 개행)으로 와도 유니코드를 살려 파싱
    const raw = `{"title": "${p.title}", "lyrics": "${p.lines.join("\n")}", "style_prompt": "slow ballad, ~72 BPM, clean mix"}`;
    const parsedRaw = parseModelContent(raw);
    assert.ok(parsedRaw, `${p.lang} 생줄바꿈 파싱`);
    assert.equal(parsedRaw.lyrics, lyrics, `${p.lang} 생줄바꿈 가사 보존`);
    assert.equal(parsedRaw.title, p.title, `${p.lang} 생줄바꿈 제목 보존`);
  }

  // 제목이 60자(그래핌)를 넘으면 결합 문자(देवनागरी मात्रा)·이모지를 반쪽 내지 않고 자른다
  const longHi = "बारिश की रात ".repeat(12); // 60+ 그래핌
  const parsedLong = parseModelContent(JSON.stringify({ title: longHi, lyrics: "[Verse 1]\nभीगी खिड़की", style_prompt: "x" }));
  assert.ok(parsedLong);
  const gr = [...new Intl.Segmenter("und", { granularity: "grapheme" }).segment(parsedLong.title)].length;
  assert.ok(gr <= 60, `제목 60 그래핌 이하 (${gr})`);
  assert.ok(!/\p{M}$/u.test(parsedLong.title), "끝에 결합 문자(मात्रा)가 혼자 남지 않는다");
  assert.ok(longHi.startsWith(parsedLong.title), "자른 제목이 원문과 어긋나지 않는다");
  const emojiTitle = parseModelContent(JSON.stringify({ title: "😀".repeat(70), lyrics: "[Verse 1]\nhi", style_prompt: "x" }));
  assert.equal(emojiTitle.title.length, 60 * 2, "이모지 60개(서러게이트 쌍 온전)");
  assert.ok(!/[\uD800-\uDBFF]$/.test(emojiTitle.title), "서러게이트 반쪽 없음");

  // 제목이 비면 첫 가사 줄에서 만들되 유니코드를 그대로 유지
  const noTitle = parseModelContent(JSON.stringify({ title: "", lyrics: "[Verse 1]\n雨の音が窓を叩く\n君の面影", style_prompt: "x" }));
  assert.equal(noTitle.title, "雨の音が窓を叩く");
  // 제목을 배열/따옴표·낫표로 감싸 보내도 벗겨 내고 유니코드는 유지
  const quoted = parseModelContent(JSON.stringify({ title: "「雨の夜」", lyrics: "[Verse 1]\n雨", style_prompt: "x" }));
  assert.equal(quoted.title, "雨の夜");
  // 잘린 답변(구간 태그 없음)은 null → 백업 공급자로 넘어간다
  assert.equal(parseModelContent(JSON.stringify({ title: "x", lyrics: "구간 태그 없는 잘린 답변", style_prompt: "x" })), null);
  assert.equal(parseModelContent("설명만 있고 JSON 이 아님"), null);

  // sliceGraphemes 자체 — 결합 문자를 떼어 놓지 않는다
  const hiSegs = [...new Intl.Segmenter("und", { granularity: "grapheme" }).segment("हिन्दी")];
  assert.ok(hiSegs.length >= 2, "हिन्दी 는 여러 그래핌");
  assert.equal(sliceGraphemes("हिन्दी", 1), hiSegs[0].segment, "ह + ि 결합 문자을 떼지 않는다");
  assert.equal([...new Intl.Segmenter("und", { granularity: "grapheme" }).segment(sliceGraphemes("हिन्दी", 2))].length, 2);
  assert.equal(sliceGraphemes("😀😀😀", 2), "😀😀");
  assert.equal(sliceGraphemes("abc", 0), "");
});

test("구조 템플릿은 가사로 내보내지 않는다 · AI 가사 언어 확인", () => {
  for (const lang of TEMPLATE_LANGS) {
    const r = buildLyricResult({ story: "비 오는 밤 이별", lang, genre: makeGenre(), mood: makeMood("love"), vocalId: "female", seed: 0 });
    assert.equal(hasTemplateGuide(r, r.fullText), true, `${lang} 템플릿 원문`);
    assert.equal(hasTemplateGuide(r, `${r.fullText}\nedit`), true, `${lang} 조금 고친 템플릿`);
    assert.equal(hasTemplateGuide(r, `${TAGS[0]}\nfinished line`), false, `${lang} 완성 가사로 교체`);
  }
  const ok = { ko: "비 오는 밤 우리", en: "Rain falls tonight", ja: "濡れた窓に君が浮かぶ", fr: "Été, cœur, la pluie", hi: "बारिश की रात लौट आओ", zh: "雨夜里再回到我身边", es: "¿Por qué no dije nada?" };
  for (const [lang, line] of Object.entries(ok)) {
    assert.equal(lyricTextMatchesLang(`[Verse 1: soft]\n${line}`, lang), true, `${lang} 통과`);
    if (lang !== "ko") assert.equal(lyricTextMatchesLang("[Verse 1]\n비 오는 밤 우리 이별했지", lang), false, `${lang} 에 한국어 답변`);
  }
  // 영어 후렴이 섞인 곡은 통과하고, 통째로 다른 언어인 답변만 거른다
  const hook = "Oh baby dance with me tonight\nWe are shining in the light";
  const verse = { ko: "빈 도화지 같은 새 아침에\n서툰 발걸음으로 길을 나서", ja: "濡れた窓に君が浮かぶ\n言えなかった言葉が震える", zh: "雨打窗前你的影子\n没说出口的话还在", hi: "भीगी खिड़की पर तेरी परछाईं\nअनकही बातें गले में" };
  for (const [lang, v] of Object.entries(verse)) {
    assert.equal(lyricTextMatchesLang(`[Verse 1]\n${v}\n[Chorus]\n${hook}`, lang), true, `${lang} + 영어 후렴`);
    assert.equal(lyricTextMatchesLang(`[Chorus]\n${hook}`, lang), false, `${lang} 인데 전부 영어`);
  }
  assert.ok(route.includes("instrumental_no_lyrics"));
});
