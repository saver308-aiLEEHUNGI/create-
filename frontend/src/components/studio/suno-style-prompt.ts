/* ================================================================== */
/*  🎼 Suno Style / Exclude 프롬프트 조합기 (순수 함수)                   */
/*  장르 표준 뼈대 + 분위기 + 보컬 + 템포 + 클린 믹스 + 가사 언어(7개국어) */
/*  를 Suno v6 Style Prompt · Exclude Styles 로 조합한다.               */
/*  node --test 가 그대로 import 하므로 외부(런타임) 모듈을 가져오지 않는다. */
/* ================================================================== */

import type { LyricLang } from "./suno-lyrics";

export type StyleTempoId = "genre" | "slow" | "mid" | "fast";

export interface StylePromptGenre {
  id: string;
  /** 장르 뼈대 — Suno Style Prompt 앞부분 (영문) */
  style: string;
  /** 장르별 피해야 할 태그 (영문) */
  exclude: string;
  /** 권장(장르 시그니처) · 느리게 · 보통 · 빠르게 BPM */
  bpm: Record<StyleTempoId, number>;
  sections: { tag: string }[];
}

export interface StylePromptMood {
  /** 영문 분위기 표현 (쉼표 태그) */
  en: string;
}

export interface StylePromptVocal {
  id: string;
  /** 영문 보컬 표현 */
  en: string;
  exclude?: string;
}

export const TEMPO_EN: Record<StyleTempoId, string> = {
  genre: "at the genre's signature tempo",
  slow: "slow tempo, relaxed feel",
  mid: "mid-tempo groove",
  fast: "fast, driving tempo",
};

const CLEAN_STYLE =
  "dry close-mic vocal, crisp vocal separation, balanced low-end, clean balanced mix, controlled dynamics, mastering-friendly headroom";
const CLEAN_STYLE_INSTRUMENTAL = "clean balanced mix, balanced low-end, controlled dynamics, mastering-friendly headroom";
/** Suno v6 실전 가이드의 실질 유효 Exclude 태그 (5~7개) */
const CLEAN_EXCLUDE = ["muddy mix", "clipping", "distorted mix", "excessive reverb", "auto-tune", "fade out"];
/** 로파이·칠합은 따뜻한 질감을 살려야 하므로 ‘lo-fi noise’를 빼고 거친 클리핑·왜곡 저역·거슬리는 고역 히스를 피한다 */
const LOFI_CLEAN_STYLE =
  "warm analog tape saturation, dry close-mic vocal, crisp vocal separation, balanced low-end, clean master-ready mix, mastering-friendly headroom";

/**
 * 가사 언어별 Style Prompt 언어 태그.
 * · ko/en 은 기존 문구 그대로(리그레션 금지) — lead 만 붙인다.
 * · ja/fr/hi/zh/es 는 언어 보컬 힌트(vocal)까지 붙여 Suno 가 그 언어로 노래하게 돕는다.
 * (suno-lyrics.ts 의 LYRIC_LANGS · lyricLangStyleTags 와 같은 값인지는 테스트가 대조한다)
 */
export const STYLE_LANG_TAGS: Record<LyricLang, { lead: string; vocal: string | null }> = {
  ko: { lead: "sung in Korean", vocal: null },
  en: { lead: "sung in English", vocal: null },
  ja: { lead: "sung in Japanese", vocal: "Japanese vocals" },
  fr: { lead: "sung in French", vocal: "French vocals" },
  hi: { lead: "sung in Hindi", vocal: "Hindi vocals" },
  zh: { lead: "sung in Mandarin Chinese", vocal: "Mandarin Chinese vocals" },
  es: { lead: "sung in Spanish", vocal: "Spanish vocals" },
};

export function buildPrompt(
  genre: StylePromptGenre,
  mood: StylePromptMood,
  vocal: StylePromptVocal,
  tempo: StyleTempoId,
  cleanMix: boolean,
  lang: LyricLang,
) {
  const bpm = genre.bpm[tempo];
  const isInstrumental = vocal.id === "instrumental";
  const isLofi = genre.id === "lofi";
  const [genreHead, ...genreRest] = genre.style.split(",").map((s) => s.trim());
  const moodPhrases = mood.en
    .split(",")
    .slice(0, 3)
    .map((s) => s.trim());

  /* Suno v6 황금 순서: 언어 → 장르 → BPM → 보컬(성별·질감) → 핵심 악기 3~4 → 분위기·믹스 */
  const styleParts: string[] = [];
  if (!isInstrumental) {
    const langTags = STYLE_LANG_TAGS[lang] ?? STYLE_LANG_TAGS.ko;
    styleParts.push(langTags.lead);
    /* 5개국어 보컬 언어 힌트 — 연주곡일 때는 절대 붙이지 않는다 */
    if (langTags.vocal) styleParts.push(langTags.vocal);
  }
  styleParts.push(genreHead, `~${bpm} BPM`);
  styleParts.push(isInstrumental ? vocal.en : `${vocal.en}, front-and-center vocal, clear diction, close-mic`);
  styleParts.push(...genreRest.slice(0, 4));
  styleParts.push(...moodPhrases);
  if (tempo !== "genre") styleParts.push(TEMPO_EN[tempo]);
  if (cleanMix) {
    styleParts.push(isInstrumental ? CLEAN_STYLE_INSTRUMENTAL : isLofi ? LOFI_CLEAN_STYLE : CLEAN_STYLE);
  }
  const stylePrompt = styleParts.join(", ");

  const excludeList = [genre.exclude, "off-key vocals", "out of tune"];
  if (vocal.exclude) excludeList.push(vocal.exclude);
  if (cleanMix) excludeList.push(...CLEAN_EXCLUDE);
  // 중복 태그 제거
  const seen = new Set<string>();
  const excludePrompt = excludeList
    .flatMap((s) => s.split(","))
    .map((s) => s.trim())
    .filter((s) => {
      const k = s.toLowerCase();
      if (!s || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join(", ");

  const structureTemplate = genre.sections.map((s) => s.tag).join("\n");

  return { stylePrompt, excludePrompt, structureTemplate, bpm };
}
