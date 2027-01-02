"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { LinkedAppLinks } from "@/components/LinkedAppLinks";
import { useSession } from "@/components/SessionProvider";
import { apiFetch, ApiClientError, errorMessage } from "@/lib/client-api";
import {
  buildLyricResult,
  LYRIC_THEMES,
  LYRIC_LANGS,
  lyricLangMeta,
  hasTemplateGuide,
  type LyricLang,
  type LyricDraftResult,
  type LyricMoodId,
} from "./suno-lyrics";
import { buildPrompt } from "./suno-style-prompt";
import {
  buildExternalSunoPrompt,
  EXTERNAL_PROMPT_BUTTON_LABEL,
  EXTERNAL_PROMPT_TITLE_MAX,
  normalizeExternalTitle,
} from "./suno-external-prompt";
import { buildSunoExport, buildTxtFile, buildDocxBytes, DOCX_MIME } from "./suno-export";
import { AI_EXPORT_NOTICE, AI_PRE_NOTICE } from "@/lib/ai-notice";

/* ================================================================== */
/*  🎹 Suno용 프롬프트 도우미                                           */
/*  장르별 히트형 표준 프롬프트(뼈대) 위에 가사에 맞는 분위기·보컬·      */
/*  템포를 얹어 Suno용 Style / Exclude / 가사 구조 템플릿을 즉시 조합    */
/* ================================================================== */

type MoodId = LyricMoodId;
type VocalId = "female" | "male" | "duet" | "power" | "husky" | "clear" | "instrumental";
type TempoId = "genre" | "slow" | "mid" | "fast";

interface Option<T extends string> {
  id: T;
  emoji: string;
  label: string;
  /** Suno Style Prompt 에 들어가는 영문 표현 */
  en: string;
  /** Exclude Styles 에 추가할 표현 (선택) */
  exclude?: string;
}

interface GenreDef {
  id: string;
  emoji: string;
  name: string;
  /** 장르 뼈대 — Suno Style Prompt 앞부분 (영문) */
  style: string;
  /** 장르별 피해야 할 태그 (영문) */
  exclude: string;
  defaultMood: MoodId;
  defaultVocal: VocalId;
  /** 권장(장르 시그니처) · 느리게 · 보통 · 빠르게 BPM */
  bpm: Record<TempoId, number>;
  sections: { tag: string; desc: string }[];
}

const GENRES: GenreDef[] = [
  {
    id: "kpop",
    emoji: "🎤",
    name: "K-POP · 댄스 팝",
    style:
      "K-pop dance pop, polished modern production, catchy synth hook, punchy electronic drums, groovy bassline, layered synths, tight rhythmic feel",
    exclude: "rock guitar solo, country, folk, acoustic ballad, lo-fi noise, marching band",
    defaultMood: "party",
    defaultVocal: "female",
    bpm: { genre: 118, slow: 92, mid: 106, fast: 128 },
    sections: [
      { tag: "[Intro]", desc: "짧은 신스·리듬 도입 (4~8마디)" },
      { tag: "[Verse 1]", desc: "담백하게 시작하는 1절" },
      { tag: "[Pre-Chorus]", desc: "빌드업 — 텐션과 음량 상승" },
      { tag: "[Chorus]", desc: "중독성 있는 훅, 풀 에너지" },
      { tag: "[Post-Chorus]", desc: "댄스 브레이크 훅 (악기·신스)" },
      { tag: "[Verse 2]", desc: "2절 — 랩 또는 변주" },
      { tag: "[Pre-Chorus]", desc: "두 번째 빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "톤 다운 반전 구간" },
      { tag: "[Final Chorus]", desc: "키업·화려한 마무리 후렴" },
      { tag: "[Outro]", desc: "여운을 남기며 페이드아웃" },
    ],
  },
  {
    id: "ballad",
    emoji: "🌙",
    name: "감성 발라드 · K-발라드",
    style:
      "emotional Korean ballad, soft piano and warm strings, expressive melody, gentle acoustic guitar, cinematic swell, intimate verses, soaring chorus",
    exclude: "heavy metal, aggressive rap, EDM drop, distorted guitars, screaming, marching drums",
    defaultMood: "heartbreak",
    defaultVocal: "female",
    bpm: { genre: 72, slow: 60, mid: 84, fast: 100 },
    sections: [
      { tag: "[Intro]", desc: "피아노 솔로 도입" },
      { tag: "[Verse 1]", desc: "조용하고 담담한 1절" },
      { tag: "[Pre-Chorus]", desc: "감정이 차오르는 고조" },
      { tag: "[Chorus]", desc: "터져 나오는 감정의 후렴" },
      { tag: "[Verse 2]", desc: "한 단계 깊어진 2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 고조" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "클라이맥스 — 고음 절정" },
      { tag: "[Final Chorus]", desc: "마지막 후렴, 감정 최고조" },
      { tag: "[Outro]", desc: "피아노로 조용히 여운" },
    ],
  },
  {
    id: "rockballad",
    emoji: "🎸",
    name: "록 발라드",
    style:
      "rock ballad, tender piano and acoustic guitar intro, emotional verse, explosive chorus with crunchy distorted guitars, live drum kit, big anthemic wall of sound, cinematic rock production",
    exclude: "EDM drop, hip-hop beat, trot, funk brass, country, lo-fi noise",
    defaultMood: "heartbreak",
    defaultVocal: "power",
    bpm: { genre: 76, slow: 64, mid: 86, fast: 104 },
    sections: [
      { tag: "[Intro]", desc: "서정적인 피아노·어쿠스틱 기타 도입" },
      { tag: "[Verse 1]", desc: "잔잔하고 애절한 1절" },
      { tag: "[Pre-Chorus]", desc: "기타·드럼이 차오르는 빌드업" },
      { tag: "[Chorus]", desc: "크런치 기타와 폭발적인 보컬의 후렴" },
      { tag: "[Verse 2]", desc: "2절 — 감정이 깊어지게" },
      { tag: "[Pre-Chorus]", desc: "두 번째 빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "애절한 기타 솔로·감정의 반전" },
      { tag: "[Final Chorus]", desc: "고음으로 부르는 마지막 후렴" },
      { tag: "[Outro]", desc: "피아노로 조용히 여운" },
    ],
  },
  {
    id: "indie",
    emoji: "🌿",
    name: "인디 · 인디록",
    style:
      "Korean indie rock, clean jangly electric guitar with spacious reverb, driving live drums, melodic bassline, airy lo-fi indie atmosphere, youthful band energy",
    exclude: "heavy metal, EDM drop, hip-hop beat, trot, orchestral fanfare, country",
    defaultMood: "hope",
    defaultVocal: "male",
    bpm: { genre: 132, slow: 100, mid: 118, fast: 150 },
    sections: [
      { tag: "[Intro]", desc: "클린 일렉기타 리프 도입" },
      { tag: "[Verse 1]", desc: "담백하고 개성 있는 1절" },
      { tag: "[Pre-Chorus]", desc: "공간감이 커지는 빌드업" },
      { tag: "[Chorus]", desc: "청량한 인디록 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "기타 인터플레이·반전 구간" },
      { tag: "[Final Chorus]", desc: "한층 커진 마지막 후렴" },
      { tag: "[Outro]", desc: "잔향 속 여운으로 마무리" },
    ],
  },
  {
    id: "trot",
    emoji: "🎺",
    name: "정통 · 세미 트로트",
    style:
      "Korean trot, authentic trot rhythm, bouncy shuffle beat, accordion and brass section, bright guitar strumming, expressive singing, festive atmosphere",
    exclude: "hip-hop beat, heavy metal, EDM drop, whisper vocals, lo-fi noise, grunge",
    defaultMood: "party",
    defaultVocal: "male",
    bpm: { genre: 126, slow: 100, mid: 116, fast: 134 },
    sections: [
      { tag: "[Intro]", desc: "아코디언·브라스 리듬 도입" },
      { tag: "[Verse 1]", desc: "흥겹게 시작하는 1절" },
      { tag: "[Pre-Chorus]", desc: "꺾기 멘트, 분위기 전환" },
      { tag: "[Chorus]", desc: "신나는 트로트 후렴" },
      { tag: "[Verse 2]", desc: "2절 — 한결 신명나게" },
      { tag: "[Pre-Chorus]", desc: "두 번째 꺾기" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "아코디언 반주 간주" },
      { tag: "[Final Chorus]", desc: "한 단계 올린 마지막 후렴" },
      { tag: "[Outro]", desc: "반주와 함께 신명나게 마무리" },
    ],
  },
  {
    id: "hiphop",
    emoji: "🎧",
    name: "힙합 · R&B",
    style:
      "hip-hop R&B, smooth neo-soul groove, deep 808 bass, crisp hi-hats, warm electric piano, laid-back swing rhythm, melodic hook",
    exclude: "country, folk, heavy metal, marching band, nursery rhyme, orchestral fanfare",
    defaultMood: "dreamy",
    defaultVocal: "male",
    bpm: { genre: 90, slow: 72, mid: 96, fast: 110 },
    sections: [
      { tag: "[Intro]", desc: "베이스라인·리듬 도입" },
      { tag: "[Verse 1]", desc: "플로우 중심의 1절" },
      { tag: "[Pre-Chorus]", desc: "멜로디 훅으로 전환" },
      { tag: "[Chorus]", desc: "중독성 있는 후렴" },
      { tag: "[Verse 2]", desc: "2절 — 랩 변주" },
      { tag: "[Pre-Chorus]", desc: "빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "R&B 멜로디 브릿지" },
      { tag: "[Outro]", desc: "여운을 남기는 아웃트로" },
    ],
  },
  {
    id: "band",
    emoji: "🤘",
    name: "밴드 · 모던 록",
    style:
      "modern rock band, driving electric guitar riffs, live drum kit, punchy bass, anthemic chorus, energetic live band sound, indie rock edge",
    exclude: "trot, EDM drop, synth pop only, hip-hop beat, country, brass fanfare",
    defaultMood: "hope",
    defaultVocal: "male",
    bpm: { genre: 140, slow: 104, mid: 124, fast: 156 },
    sections: [
      { tag: "[Intro]", desc: "일렉기타 리프 도입" },
      { tag: "[Verse 1]", desc: "드럼·베이스 중심의 1절" },
      { tag: "[Pre-Chorus]", desc: "텐션 상승" },
      { tag: "[Chorus]", desc: "힘찬 밴드 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "기타 솔로·반전 구간" },
      { tag: "[Final Chorus]", desc: "최고조의 마지막 후렴" },
      { tag: "[Outro]", desc: "악기 여운으로 마무리" },
    ],
  },
  {
    id: "citypop",
    emoji: "🌆",
    name: "시티팝 · 신스웨이브",
    style:
      "city pop, synthwave, retro 80s synth funk, groovy slap bass, bright analog synth pads, dreamy Rhodes electric piano, gated reverb drum machine, neon night drive atmosphere, shimmering arpeggios",
    exclude: "acoustic folk, country, heavy metal, marching band, accordion, distorted guitars",
    defaultMood: "dreamy",
    defaultVocal: "female",
    bpm: { genre: 112, slow: 96, mid: 108, fast: 124 },
    sections: [
      { tag: "[Intro]", desc: "신스 아르페지오·드럼 머신 도입" },
      { tag: "[Verse 1]", desc: "그루비한 1절" },
      { tag: "[Pre-Chorus]", desc: "신스 패드가 차오르는 빌드업" },
      { tag: "[Chorus]", desc: "반짝이는 시티팝 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 빌드업" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "신스 솔로·반전 구간" },
      { tag: "[Final Chorus]", desc: "네온처럼 빛나는 마지막 후렴" },
      { tag: "[Outro]", desc: "신스 여운으로 페이드아웃" },
    ],
  },
  {
    id: "edm",
    emoji: "🔊",
    name: "EDM · 하우스",
    style:
      "EDM house, four-on-the-floor kick drum, sidechain synth pads, uplifting piano stabs, energetic saw lead synth, snare roll build-up, euphoric festival drop, modern dance production",
    exclude: "acoustic folk, country, heavy metal, marching band, accordion, distorted guitars",
    defaultMood: "party",
    defaultVocal: "female",
    bpm: { genre: 126, slow: 112, mid: 122, fast: 132 },
    sections: [
      { tag: "[Intro]", desc: "킥·퍼커션 도입" },
      { tag: "[Verse 1]", desc: "리듬 위의 1절" },
      { tag: "[Pre-Chorus]", desc: "스네어 롤 빌드업" },
      { tag: "[Chorus]", desc: "유포릭 드롭 후렴" },
      { tag: "[Post-Chorus]", desc: "드롭 변주 (신스 훅)" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 빌드업" },
      { tag: "[Chorus]", desc: "드롭 반복" },
      { tag: "[Bridge]", desc: "브레이크다운" },
      { tag: "[Final Chorus]", desc: "최고조의 마지막 드롭" },
      { tag: "[Outro]", desc: "킥 여운으로 마무리" },
    ],
  },
  {
    id: "folk",
    emoji: "🪕",
    name: "어쿠스틱 · 포크",
    style:
      "acoustic folk, warm acoustic guitar fingerpicking, soft mandolin and harmonica, gentle brush drums, organic intimate room sound, sing-along melody, cozy campfire warmth",
    exclude: "EDM drop, heavy metal, hip-hop beat, distorted guitar, synth pop only, orchestral fanfare",
    defaultMood: "hope",
    defaultVocal: "male",
    bpm: { genre: 88, slow: 72, mid: 96, fast: 112 },
    sections: [
      { tag: "[Intro]", desc: "어쿠스틱 기타 핑거피킹 도입" },
      { tag: "[Verse 1]", desc: "담담하고 포근한 1절" },
      { tag: "[Pre-Chorus]", desc: "하모니카·화음이 차오르는 고조" },
      { tag: "[Chorus]", desc: "따뜻한 포크 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 고조" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "악기 인터루드·반전 구간" },
      { tag: "[Final Chorus]", desc: "다 함께 부르는 마지막 후렴" },
      { tag: "[Outro]", desc: "기타 여운으로 마무리" },
    ],
  },
  {
    id: "ccm",
    emoji: "✝️",
    name: "CCM · 워십",
    style:
      "worship CCM, uplifting praise and worship, warm piano and acoustic guitar, soft strings, building anthemic chorus, choir harmonies, sincere worshipful atmosphere, modern church band",
    exclude: "heavy metal, EDM drop, hip-hop beat, aggressive rap, distorted guitar, dark ambient",
    defaultMood: "hope",
    defaultVocal: "female",
    bpm: { genre: 74, slow: 64, mid: 82, fast: 100 },
    sections: [
      { tag: "[Intro]", desc: "피아노·어쿠스틱 기타 도입" },
      { tag: "[Verse 1]", desc: "고백하듯 담담한 1절" },
      { tag: "[Pre-Chorus]", desc: "마음이 열리는 고조" },
      { tag: "[Chorus]", desc: "함께 부르는 워십 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 고조" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "감사·간구의 브릿지" },
      { tag: "[Final Chorus]", desc: "합창으로 절정" },
      { tag: "[Outro]", desc: "잔잔한 피아노로 마무리" },
    ],
  },
  {
    id: "jazzost",
    emoji: "🎷",
    name: "재즈 · 드라마 OST",
    style:
      "jazz, Korean drama OST, moody late-night jazz lounge, warm upright bass, brushed drums, lush grand piano, tenor saxophone solo, cinematic orchestral strings swell, nostalgic soundtrack atmosphere",
    exclude: "EDM drop, heavy metal, hip-hop beat, trot, distorted guitar, lo-fi noise",
    defaultMood: "dreamy",
    defaultVocal: "husky",
    bpm: { genre: 84, slow: 68, mid: 92, fast: 110 },
    sections: [
      { tag: "[Intro]", desc: "피아노·업라이트 베이스 도입" },
      { tag: "[Verse 1]", desc: "나직하고 감성적인 1절" },
      { tag: "[Pre-Chorus]", desc: "스트링이 차오르는 고조" },
      { tag: "[Chorus]", desc: "드라마틱한 후렴" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 고조" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "색소폰 솔로·반전 구간" },
      { tag: "[Final Chorus]", desc: "오케스트라와 함께 절정" },
      { tag: "[Outro]", desc: "피아노 여운으로 마무리" },
    ],
  },
  {
    id: "lofi",
    emoji: "☕",
    name: "로파이 · 칠합",
    style:
      "lo-fi chillhop, warm rhodes electric piano, mellow boom-bap beat, cozy atmospheric pads, relaxed groove, soft vinyl crackle, mellow jazzy chords, laid-back dusty drums",
    exclude: "harsh clipping, distorted bass, jarring high-frequency hiss, heavy metal, aggressive rap, EDM drop",
    defaultMood: "dreamy",
    defaultVocal: "instrumental",
    bpm: { genre: 82, slow: 70, mid: 88, fast: 100 },
    sections: [
      { tag: "[Intro]", desc: "로즈 피아노·바이닐 도입" },
      { tag: "[Verse 1]", desc: "나직하고 편안한 1절" },
      { tag: "[Pre-Chorus]", desc: "패드가 감도는 부드러운 전환" },
      { tag: "[Chorus]", desc: "포근한 후렴 훅" },
      { tag: "[Verse 2]", desc: "2절" },
      { tag: "[Pre-Chorus]", desc: "두 번째 전환" },
      { tag: "[Chorus]", desc: "후렴 반복" },
      { tag: "[Bridge]", desc: "재즈 코드 인터루드" },
      { tag: "[Final Chorus]", desc: "한층 따뜻해진 마지막 후렴" },
      { tag: "[Outro]", desc: "빗소리·바이닐 노이즈로 페이드아웃" },
    ],
  },
];

const MOODS: Option<MoodId>[] = [
  { id: "heartbreak", emoji: "💔", label: "애절 · 이별", en: "heartfelt, sorrowful, aching emotional atmosphere, tender melancholic melody" },
  { id: "love", emoji: "💕", label: "설렘 · 사랑", en: "romantic, fluttering, sweet and warm, affectionate melody" },
  { id: "hope", emoji: "🌅", label: "희망 · 응원", en: "hopeful, uplifting, inspiring, encouraging bright feeling" },
  { id: "party", emoji: "🎉", label: "신남 · 파티", en: "upbeat, joyful, festive party energy, feel-good groove" },
  { id: "dreamy", emoji: "🌫️", label: "몽환 · 아련", en: "dreamy, nocturnal, atmospheric, hazy and ethereal mood" },
  { id: "epic", emoji: "🔥", label: "웅장 · 비장", en: "epic, cinematic, grand and dramatic, orchestral scale" },
  { id: "longing", emoji: "🌙", label: "그리움 · 회상", en: "longing, wistful, reminiscent atmosphere, tender aching melody" },
  { id: "comfort", emoji: "🤍", label: "위로 · 치유", en: "comforting, gentle, healing warmth, soothing tender melody" },
  { id: "nostalgia", emoji: "📷", label: "추억 · 노스탤지어", en: "nostalgic, bittersweet reminiscence, warm vintage atmosphere, sentimental melody" },
  { id: "gratitude", emoji: "🙏", label: "감사 · 찬양", en: "grateful, heartfelt thanksgiving, worshipful uplift, warm sincere melody" },
  { id: "anger", emoji: "⚡", label: "분노 · 통쾌", en: "fiery, defiant, cathartic anger, fierce punchy energy" },
  { id: "loneliness", emoji: "🥀", label: "고독 · 쓸쓸함", en: "solitary, lonely, wistful empty-night atmosphere, sparse melancholy melody" },
  { id: "healing", emoji: "🍵", label: "힐링 · 휴식", en: "calming, relaxing, peaceful healing mood, soft acoustic warmth" },
  { id: "reunion", emoji: "🤝", label: "재회 · 약속", en: "heartfelt reunion, hopeful warm embrace, emotional promise" },
  { id: "rebellion", emoji: "🤘", label: "반항 · 자유", en: "rebellious, defiant, free-spirited punk attitude, raw energetic edge" },
  { id: "mystery", emoji: "🕯️", label: "미스터리 · 긴장", en: "mysterious, suspenseful, dark intriguing tension, haunting atmosphere" },
];

/** 모바일에서 칩이 너무 길게 늘어지지 않도록 먼저 보여 줄 개수 (나머지는 [더보기]) */
const MOOD_PREVIEW_COUNT = 8;
const THEME_PREVIEW_COUNT = 8;
/** 주제·줄거리 최대 글자 수 (서버 스키마 max(2000) 와 동기화) */
const STORY_MAX = 2000;

const VOCALS: Option<VocalId>[] = [
  { id: "female", emoji: "👩", label: "여성", en: "female lead vocal, clear emotional delivery" },
  { id: "male", emoji: "👨", label: "남성", en: "male lead vocal, warm expressive delivery" },
  { id: "duet", emoji: "👫", label: "듀엣", en: "duet vocals, male and female harmony" },
  { id: "power", emoji: "💥", label: "파워", en: "powerful belting vocal, strong emotional high notes" },
  { id: "husky", emoji: "🔥", label: "허스키", en: "husky raspy soulful vocal, breathy texture" },
  { id: "clear", emoji: "✨", label: "청아", en: "clear, crystalline, pure and airy vocal" },
  { id: "instrumental", emoji: "🎹", label: "연주곡", en: "instrumental, no vocals", exclude: "vocals, singing, choir, spoken word" },
];

const TEMPO_LABEL: Record<TempoId, string> = {
  genre: "장르 권장",
  slow: "느리게",
  mid: "보통",
  fast: "빠르게",
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 폴백 시도 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 동기 execCommand('copy') → navigator.clipboard.writeText 순서로 즉시 복사한다.
 *  클릭 제스처 안에서 동기 복사를 먼저 끝내므로, 뒤이어 새 탭을 열어도 클립보드가 비지 않는다. */
function copyTextImmediate(text: string): boolean {
  let ok = false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
    document.body.removeChild(ta);
  } catch {
    ok = false;
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      void navigator.clipboard.writeText(text).catch(() => {
        /* execCommand 복사로 이미 처리됨 */
      });
    }
  } catch {
    /* 무시 */
  }
  return ok;
}

/** 초안 원문 대비 사용자가 고친 비율(0~100%). 정규화 Levenshtein 거리 / 최대 길이. */
export function computeEditRatio(original: string, edited: string): number {
  const a = original.replace(/\r\n/g, "\n").trim();
  const b = edited.replace(/\r\n/g, "\n").trim();
  if (!a || !b || a === b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  /* 공통 접두·접미는 계산에서 제거해 빠르게 */
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const s = a.slice(start, endA);
  const t = b.slice(start, endB);
  if (!s.length && !t.length) return 0;
  /* 긴 텍스트는 O(n*m) 비용을 줄이려 줄 단위로 먼저 비교하고, 너무 길면 길이 차 기반 근사 */
  if (s.length * t.length > 4_000_000) {
    return Math.min(100, Math.max(1, Math.round((Math.abs(s.length - t.length) / maxLen) * 100)));
  }
  const m = s.length;
  const n = t.length;
  let prev = new Uint32Array(n + 1);
  let cur = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    const ca = s.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === t.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = cur[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      cur[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  const dist = prev[n];
  return Math.max(0, Math.min(100, Math.round((dist / maxLen) * 100)));
}

const AUTOSAVE_STORAGE_KEY = "kaim:suno-helper:autosave";
/* ✍️ 쓰던 내용 자동 보관 — 도우미만 보다가 ‘곡 올리기’로 넘어가거나(화면 교체) 잠깐 닫아도 만든 제목·줄거리·가사가 사라지지 않게 이 탭(sessionStorage)에 남긴다 */
const HELPER_DRAFT_KEY = "kaim:suno-helper:draft:v1";

interface HelperDraftSnapshot {
  v: 1;
  /** 초안 주인(로그인 회원 id) — 같은 탭을 다른 사람이 이어 쓸 때 남의 초안을 보여 주지 않는다 */
  uid?: string;
  genreId?: string;
  moodId?: string;
  vocalId?: string;
  tempo?: string;
  cleanMix?: boolean;
  story?: string;
  songTitle?: string;
  lang?: string;
  draft?: { story: string; seed: number; vocalId: string } | null;
  editedText?: string | null;
  frozenLyric?: LyricDraftResult | null;
  aiLyrics?: AiLyricsState | null;
  noteTitle?: string;
  provider?: LyricsProvider;
}

function draftHasContent(d: HelperDraftSnapshot | null | undefined): boolean {
  if (!d) return false;
  return Boolean(
    (d.story && d.story.trim()) ||
      (d.songTitle && d.songTitle.trim()) ||
      (d.editedText && d.editedText.trim()) ||
      d.aiLyrics ||
      d.draft ||
      d.frozenLyric ||
      (d.noteTitle && d.noteTitle.trim()),
  );
}
const KEEP_LYRICS_NOTICE =
  "고친/AI 가사를 유지 중이에요. 예시 가사로 바꾸려면 [↩️ 예시로 되돌리기]를 누르세요.";

type CopyKey = "title" | "style" | "exclude" | "structure" | "lyrics" | "lyricstags" | "external" | "all";

/** 맨 위 제작 과정 4단계 — 누르면 그 단계로 이동한다 */
const FLOW_STEPS: { n: number; title: string; desc: string }[] = [
  { n: 1, title: "곡 분위기·주제 고르기", desc: "장르 · 분위기 · 보컬 · 템포 · 주제·줄거리 · 제목" },
  { n: 2, title: "가사·제목·스타일 프롬프트 만들기", desc: "무료 시적 가사 초안 또는 ✨ AI 맞춤 작사 · 마음껏 고쳐 쓰기" },
  { n: 3, title: "내 파일로 저장 · 복사", desc: "제목 · 가사 · 스타일을 메모(TXT)·문서(DOCX)·폴더로 저장하거나 1탭 복사" },
  { n: 4, title: "내 수노(Suno)로 붙여넣기", desc: "본인 아이디로 로그인 → 제목·가사·스타일 붙여넣고 Create!" },
];

/** 폴더 저장(File System Access API) — 지원 브라우저에서만 쓰는 최소 타입 */
type WritableLike = { write: (data: Blob) => Promise<void>; close: () => Promise<void> };
type FileHandleLike = { createWritable: () => Promise<WritableLike> };
type DirHandleLike = { name: string; getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandleLike> }; 

interface LyricsUsage {
  month: string;
  used: number;
  limit: number | null;
  unlimited: boolean;
  remaining: number | null;
  plan: "free" | "starter" | "pro" | "admin";
}

type LyricsProvider = "claude" | "openai";

interface AiLyricsState {
  title: string;
  text: string;
  key: string;
  /** AI가 곡의 장르·분위기·줄거리에 맞춰 함께 만든 영문 Suno 스타일 프롬프트 (없을 수 있음) */
  stylePrompt?: string;
  /** 실제로 가사를 쓴 엔진 (자동 백업 시 선택한 엔진과 다를 수 있음) */
  providerUsed?: LyricsProvider;
  modelUsed?: string;
  /** 선택한 엔진이 실패해 다른 엔진으로 자동 백업됐는지 */
  fallback?: boolean;
  requestedProvider?: LyricsProvider;
  /** 이 AI 가사를 만든 가사 언어 — 언어 칩을 바꿔도 배지가 실제 가사 언어를 정확히 보여 준다 */
  lang?: LyricLang;
}

const PROVIDER_LABEL: Record<LyricsProvider, string> = {
  claude: "클로드 (Claude)",
  openai: "GPT (OpenAI)",
};

export function SunoPromptHelper({ onGoStep1 }: { onGoStep1?: () => void }) {
  const { user, demo, openLogin } = useSession();
  const userId = user?.id ?? null;
  const canUseAi = Boolean(userId) && !demo;

  const [genreId, setGenreId] = useState<string>(GENRES[0].id);
  const [moodId, setMoodId] = useState<MoodId>(GENRES[0].defaultMood);
  const [vocalId, setVocalId] = useState<VocalId>(GENRES[0].defaultVocal);
  const [tempo, setTempo] = useState<TempoId>("genre");
  const [cleanMix, setCleanMix] = useState(true);
  const [story, setStory] = useState("");
  /* 노래 제목 (선택) — 입력하면 /api/lyrics 와 외부 요청문에 그대로 전달된다 */
  const [songTitle, setSongTitle] = useState("");
  /* 분위기 16종 · 주제 20종 칩 접기/펼치기 (모바일에서 화면을 너무 많이 차지하지 않게 기본 8개만) */
  const [moodExpanded, setMoodExpanded] = useState(false);
  const [themeExpanded, setThemeExpanded] = useState(false);
  /* 📋 붙여넣기 안내 · 외부 Claude/ChatGPT 요청문 상태 */
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  /* 🧹 비우기 직전 글을 잠시 보관해 [↩️ 되돌리기]할 수 있게 한다 */
  const [lastClearedStory, setLastClearedStory] = useState<string | null>(null);
  const [externalMsg, setExternalMsg] = useState<string | null>(null);
  const [externalFallbackOpen, setExternalFallbackOpen] = useState(false);
  const storyRef = useRef<HTMLTextAreaElement | null>(null);
  const [lang, setLang] = useState<LyricLang>("ko");
  /* vocalId 는 초안을 만든 시점의 보컬을 고정한다 — 보컬 칩은 Style/Exclude 만 바꾸고 가사는 건드리지 않는다 */
  const [draft, setDraft] = useState<{ story: string; seed: number; vocalId: VocalId } | null>(null);
  const [storyHint, setStoryHint] = useState<string | null>(null);
  /* 사용자가 직접 고친 가사 텍스트 (null = 고친 적 없음) */
  const [editedText, setEditedText] = useState<string | null>(null);
  /* 고친 가사를 보호하기 위해 그 순간의 예시 가사를 고정해 둔 스냅샷 */
  const [frozenLyric, setFrozenLyric] = useState<LyricDraftResult | null>(null);
  /* 고친/AI 가사를 유지 중이라는 안내 */
  const [keepNotice, setKeepNotice] = useState<string | null>(null);
  /* 복사 · Suno 열기 시 자동 저장 토글 (기본 ON · localStorage 저장) */
  const [autoSave, setAutoSave] = useState(true);
  const [copied, setCopied] = useState<CopyKey | null>(null);
  /* ✨ AI 맞춤 작사 (로그인 회원 전용 · Claude claude-haiku-4-5 / OpenAI gpt-4o-mini 선택 · 실패 시 자동 백업) */
  const [provider, setProvider] = useState<LyricsProvider>("claude");
  const [aiLyrics, setAiLyrics] = useState<AiLyricsState | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [usage, setUsage] = useState<LyricsUsage | null>(null);
  /* 💾 내 방 보관함 저장 (제목 입력·저장 상태) */
  const [noteTitle, setNoteTitle] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  /* 📄 내 파일로 저장(TXT·DOCX·폴더) 결과 안내 */
  const [fileMsg, setFileMsg] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  /* ↩️ 화면을 옮겼다 돌아왔을 때 이어서 불러온 초안이 있는지 */
  const [draftRestored, setDraftRestored] = useState(false);
  /* 되살리기가 끝나야(상태에 앉아야) 저장을 시작한다 — 되살리기 전 빈 값으로 덮어쓰지 않게 하는 깃발(상태) */
  const [draftReady, setDraftReady] = useState(false);
  const draftUidRef = useRef<string | null>(null);
  const prevUidRef = useRef<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* 💾 연속 중복 저장 방지 — 직전에 저장한 서명(title|lyrics|style|exclude) */
  const lastSavedKeyRef = useRef<string | null>(null);
  /* 🎹 연주곡 전환 시 보컬 모드의 가사·편집·AI 상태 임시 보관 (다시 보컬로 돌아오면 복원) */
  const savedVocalRef = useRef<{
    vocalId: VocalId;
    draft: { story: string; seed: number; vocalId: VocalId } | null;
    aiLyrics: AiLyricsState | null;
    editedText: string | null;
    frozenLyric: LyricDraftResult | null;
    keepNotice: string | null;
    noteTitle: string;
    story: string;
    storyHint: string | null;
    saveMsg: string | null;
    saveError: string | null;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  /* 자동 저장 토글 설정 불러오기 (기본 ON) */
  useEffect(() => {
    try {
      if (window.localStorage.getItem(AUTOSAVE_STORAGE_KEY) === "0") setAutoSave(false);
    } catch {
      /* localStorage 사용 불가 시 기본 ON 유지 */
    }
  }, []);

  /* ↩️ 이 탭에서 쓰던 도우미 내용 되살리기 — ‘곡 올리기’로 넘어갔다 돌아와도 제목·줄거리·가사가 그대로 (한 번만) */
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(HELPER_DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as HelperDraftSnapshot;
        if (d && d.v === 1) {
          if (typeof d.genreId === "string" && GENRES.some((g) => g.id === d.genreId)) setGenreId(d.genreId);
          if (typeof d.moodId === "string" && MOODS.some((m) => m.id === d.moodId)) setMoodId(d.moodId as MoodId);
          if (typeof d.vocalId === "string" && VOCALS.some((v) => v.id === d.vocalId)) setVocalId(d.vocalId as VocalId);
          if (typeof d.tempo === "string" && Object.prototype.hasOwnProperty.call(TEMPO_LABEL, d.tempo)) setTempo(d.tempo as TempoId);
          if (typeof d.cleanMix === "boolean") setCleanMix(d.cleanMix);
          if (typeof d.story === "string") setStory(d.story.slice(0, STORY_MAX));
          if (typeof d.songTitle === "string") setSongTitle(d.songTitle.slice(0, EXTERNAL_PROMPT_TITLE_MAX));
          if (typeof d.lang === "string" && LYRIC_LANGS.some((l) => l.id === d.lang)) setLang(d.lang as LyricLang);
          if (d.draft && typeof d.draft.story === "string") setDraft({ story: d.draft.story, seed: Number(d.draft.seed) || 0, vocalId: d.draft.vocalId as VocalId });
          if (typeof d.editedText === "string") setEditedText(d.editedText);
          if (d.frozenLyric && typeof d.frozenLyric === "object" && typeof (d.frozenLyric as LyricDraftResult).fullText === "string") setFrozenLyric(d.frozenLyric);
          if (d.aiLyrics && typeof d.aiLyrics === "object" && typeof d.aiLyrics.text === "string") setAiLyrics(d.aiLyrics);
          if (typeof d.noteTitle === "string") setNoteTitle(d.noteTitle);
          if (d.provider === "claude" || d.provider === "openai") setProvider(d.provider);
          draftUidRef.current = typeof d.uid === "string" && d.uid ? d.uid : null;
          setDraftRestored(draftHasContent(d));
        }
      }
    } catch {
      /* 저장소를 쓸 수 없으면 그냥 새로 시작 */
    }
    setDraftReady(true);
  }, []);

  /* ✍️ 바뀔 때마다 이 탭에 보관 — 되살리기가 상태에 앉은 뒤(draftReady)에만 쓴다 (빈 값으로 덮어쓰지 않게) */
  useEffect(() => {
    if (!draftReady) return;
    try {
      const snap: HelperDraftSnapshot = {
        v: 1,
        uid: userId ?? "",
        genreId,
        moodId,
        vocalId,
        tempo,
        cleanMix,
        story,
        songTitle,
        lang,
        draft,
        editedText,
        frozenLyric,
        aiLyrics,
        noteTitle,
        provider,
      };
      window.sessionStorage.setItem(HELPER_DRAFT_KEY, JSON.stringify(snap));
    } catch {
      /* 저장소를 쓸 수 없으면 이 화면에만 유지 */
    }
  }, [draftReady, userId, genreId, moodId, vocalId, tempo, cleanMix, story, songTitle, lang, draft, editedText, frozenLyric, aiLyrics, noteTitle, provider]);

  /* 이번 달 AI 작사 사용량 (GET /api/lyrics) */
  const loadUsage = useCallback(async () => {
    if (!userId || demo) {
      setUsage(null);
      return;
    }
    try {
      const data = await apiFetch<{ ok: true; usage: LyricsUsage }>("/api/lyrics");
      setUsage(data.usage);
    } catch {
      setUsage(null);
    }
  }, [userId, demo]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const genre = GENRES.find((g) => g.id === genreId) ?? GENRES[0];
  const mood = MOODS.find((m) => m.id === moodId) ?? MOODS[0];
  const vocal = VOCALS.find((v) => v.id === vocalId) ?? VOCALS[0];

  const result = useMemo(
    () => buildPrompt(genre, mood, vocal, tempo, cleanMix, lang),
    [genre, mood, vocal, tempo, cleanMix, lang],
  );

  const dynamicLyricResult = useMemo(() => {
    /* AI 맞춤 작사 결과가 있으면 예시 가사 대신 AI 가사를 보여준다 */
    if (aiLyrics) return null;
    if (!draft) return null;
    return buildLyricResult({ story: draft.story, lang, genre, mood, vocalId: draft.vocalId, seed: draft.seed });
  }, [aiLyrics, draft, lang, genre, mood]);

  /* 고친 가사가 있으면 편집 시작 시점의 예시 가사를 고정해 장르·분위기·언어 칩이 덮어쓰지 못하게 한다 */
  const lyricResult = aiLyrics ? null : frozenLyric ?? dynamicLyricResult;
  const hasLyricsBox = Boolean(aiLyrics || lyricResult);
  const baseLyricsText = aiLyrics ? aiLyrics.text : lyricResult ? lyricResult.fullText : "";
  const editedLyrics = hasLyricsBox ? (editedText ?? baseLyricsText) : "";
  const isAiLyrics = Boolean(aiLyrics);
  /* 구조 템플릿의 안내·예시 줄이 남아 있는 동안은 가사로 취급하지 않는다 (완성 가사를 붙여넣으면 자동으로 풀린다) */
  const isTemplateOnly = !aiLyrics && hasTemplateGuide(lyricResult, editedLyrics);
  const isEdited = hasLyricsBox && editedText !== null && editedText !== baseLyricsText;
  /* 고친 가사 · AI 가사 보존 상태 — 장르·분위기·주제 칩을 눌러도 가사 칸을 덮어쓰지 않는다 */
  const isProtected = isAiLyrics || isEdited;
  /* ✨ AI 맞춤 프롬프트 — POST /api/lyrics 응답의 style_prompt 가 있으면 기본 템플릿 대신 스타일 프롬프트 칸에 즉시 반영한다.
     [↩️ 예시로 되돌리기]로 aiLyrics 가 해제되면 기본 템플릿(result.stylePrompt)으로 돌아간다. */
  const aiStylePrompt = aiLyrics?.stylePrompt?.trim() ?? "";
  const hasAiStylePrompt = aiStylePrompt.length > 0;
  const effectiveStylePrompt = hasAiStylePrompt ? aiStylePrompt : result.stylePrompt;
  /* 🤖 AI 기본법 고지 — 생성형 AI(맞춤 작사·맞춤 프롬프트)가 만든 내용이 결과물·내보내기에 들어갔는지 */
  const aiExportGenerated = Boolean(aiLyrics) || hasAiStylePrompt;

  /* 현재 선택된(또는 표시 중인) 주제 칩 id — 접힌 상태에서도 선택된 칩은 놓치지 않게 보여 준다 */
  const activeThemeId = useMemo(() => {
    if (isProtected) {
      return draft ? (LYRIC_THEMES.find((t) => t.story === draft.story)?.id ?? null) : null;
    }
    if (lyricResult?.matchedPreset) return lyricResult.themeId;
    return draft ? (LYRIC_THEMES.find((t) => t.story === draft.story)?.id ?? null) : null;
  }, [isProtected, draft, lyricResult]);

  const visibleMoods = useMemo(() => {
    if (moodExpanded) return MOODS;
    const head = MOODS.slice(0, MOOD_PREVIEW_COUNT);
    const sel = MOODS.find((m) => m.id === moodId);
    return sel && !head.some((m) => m.id === sel.id) ? [...head, sel] : head;
  }, [moodExpanded, moodId]);

  const visibleThemes = useMemo(() => {
    if (themeExpanded) return LYRIC_THEMES;
    const head = LYRIC_THEMES.slice(0, THEME_PREVIEW_COUNT);
    const sel = activeThemeId ? LYRIC_THEMES.find((t) => t.id === activeThemeId) : null;
    return sel && !head.some((t) => t.id === sel.id) ? [...head, sel] : head;
  }, [themeExpanded, activeThemeId]);

  /* 💬 구독 중인 Claude·ChatGPT에 그대로 붙여넣을 Suno 요청문 (서버 AI 한도 미사용) */
  const externalPromptText = useMemo(
    () =>
      buildExternalSunoPrompt({
        genre: genre.name,
        mood: `${mood.emoji} ${mood.label}`,
        vocal: `${vocal.emoji} ${vocal.label}`,
        tempo: TEMPO_LABEL[tempo],
        bpm: result.bpm,
        lang,
        title: songTitle,
        story,
        cleanMix,
      }),
    [genre, mood, vocal, tempo, result.bpm, lang, songTitle, story, cleanMix],
  );

  /* 📄 저장·복사 세트 — 곡 제목 · 스타일 프롬프트 · 제외 스타일 · 가사 전체 · 날짜 */
  const savedTitle = (noteTitle.trim() || normalizeExternalTitle(songTitle) || aiLyrics?.title || "").slice(0, 120);
  const exportLangLabel = vocal.id === "instrumental" ? undefined : lyricLangMeta(aiLyrics?.lang ?? lyricResult?.lang ?? lang).nativeLabel;
  const exportSet = useMemo(
    () =>
      buildSunoExport({
        title: savedTitle,
        lyrics: hasLyricsBox ? (lyricResult?.isInstrumental ? lyricResult.fullText : editedLyrics) : "",
        stylePrompt: effectiveStylePrompt,
        excludePrompt: result.excludePrompt,
        langLabel: exportLangLabel,
        template: isTemplateOnly,
        instrumental: Boolean(lyricResult?.isInstrumental),
        aiGenerated: aiExportGenerated,
      }),
    [savedTitle, hasLyricsBox, lyricResult, editedLyrics, effectiveStylePrompt, result.excludePrompt, exportLangLabel, isTemplateOnly, aiExportGenerated],
  );

  function scrollToStep(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function downloadBlob(name: string, blob: Blob) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 20000);
    } catch {
      setFileError("파일을 저장하지 못했어요 — 브라우저의 다운로드 설정을 확인해 주세요.");
    }
  }

  function makeTxtBlob(): Blob {
    return new Blob([buildTxtFile(exportSet)], { type: "text/plain;charset=utf-8" });
  }

  function makeDocxBlob(): Blob {
    const bytes = buildDocxBytes(exportSet, {
      langLabel: exportLangLabel,
      template: isTemplateOnly,
      instrumental: Boolean(lyricResult?.isInstrumental),
      aiGenerated: aiExportGenerated,
    });
    return new Blob([bytes as unknown as BlobPart], { type: DOCX_MIME });
  }

  /* 저장 파일에 실제로 들어 있는 항목을 쉬운 말로 — 가사가 아직 없으면 ‘가사 전체’라고 약속하지 않는다 */
  const titlePart = savedTitle ? "곡 제목 · " : "";
  const exportContentsLabel = isTemplateOnly
    ? `${titlePart}구조 템플릿(완성 가사 아님) · 스타일 프롬프트 · 제외 스타일`
    : hasLyricsBox
      ? lyricResult?.isInstrumental
        ? `${titlePart}연주 가이드 · 스타일 프롬프트 · 제외 스타일`
        : `${titlePart}스타일 프롬프트 · 제외 스타일 · 가사 전체`
      : `${titlePart}스타일 프롬프트 · 제외 스타일 (가사는 아직 없어요)`;

  const NO_LYRICS_NOTE =
    hasLyricsBox || isTemplateOnly ? "" : " · 아직 가사가 없어 가사는 빠졌어요 — ②에서 가사를 만들면 함께 저장돼요";

  /* 📄 메모(TXT)로 저장 — 어디서나 열리는 가벼운 글 파일 (한글 깨짐 방지 BOM 포함) */
  function handleSaveTxt() {
    setFileError(null);
    setFileMsg(null);
    const name = `${exportSet.fileBase}.txt`;
    downloadBlob(name, makeTxtBlob());
    setFileMsg(`📄 메모(TXT) 내려받기를 시작했어요 — ‘${name}’ (${exportContentsLabel})${NO_LYRICS_NOTE}. 내려받은 파일이 안 보이면 카카오톡 같은 앱 대신 크롬·사파리에서 열어 주세요.`);
  }

  /* 📝 문서(DOCX)로 저장 — 워드·한글에서 열리는 문서 파일 */
  function handleSaveDocx() {
    setFileError(null);
    setFileMsg(null);
    const name = `${exportSet.fileBase}.docx`;
    downloadBlob(name, makeDocxBlob());
    setFileMsg(`📝 문서(DOCX) 내려받기를 시작했어요 — ‘${name}’ (${exportContentsLabel})${NO_LYRICS_NOTE} · 워드·한글에서 열어 편집·인쇄할 수 있어요.`);
  }

  /* 폴더에 같은 이름의 파일이 이미 있으면 덮어쓰지 않고 ‘이름 (2)’ 처럼 빈 이름을 찾는다 — 고쳐 둔 문서를 지키기 위해 */
  async function pickFreeFileName(dir: DirHandleLike, base: string, ext: string): Promise<string> {
    for (let i = 1; i <= 30; i++) {
      const name = i === 1 ? `${base}.${ext}` : `${base} (${i}).${ext}`;
      try {
        await dir.getFileHandle(name);
      } catch {
        return name; // 그 이름은 아직 없다
      }
    }
    return `${base} (${Date.now()}).${ext}`;
  }

  /* 📁 저장할 폴더 고르기 — TXT + DOCX 두 파일을 고른 폴더에 함께 저장. 미지원 브라우저는 즉시 다운로드 */
  async function handleSaveFolder() {
    setFileError(null);
    setFileMsg(null);
    const picker = (window as unknown as { showDirectoryPicker?: (opts?: { mode?: string }) => Promise<DirHandleLike> }).showDirectoryPicker;
    if (typeof picker !== "function") {
      const fallbackName = `${exportSet.fileBase}.txt`;
      setFileMsg(null);
      downloadBlob(fallbackName, makeTxtBlob());
      setFileMsg(`이 브라우저는 폴더 고르기를 지원하지 않아 📄 메모(TXT) ‘${fallbackName}’로 바로 받았어요 — 문서(DOCX)는 [📝 문서(DOCX)로 저장]을 눌러 주세요.`);
      return;
    }
    try {
      const dir = await picker.call(window, { mode: "readwrite" });
      const txtName = await pickFreeFileName(dir, exportSet.fileBase, "txt");
      const docxName = await pickFreeFileName(dir, exportSet.fileBase, "docx");
      const files: { name: string; blob: Blob }[] = [
        { name: txtName, blob: makeTxtBlob() },
        { name: docxName, blob: makeDocxBlob() },
      ];
      for (const f of files) {
        const fh = await dir.getFileHandle(f.name, { create: true });
        const w = await fh.createWritable();
        await w.write(f.blob);
        await w.close();
      }
      setFileMsg(`📁 ‘${dir.name}’ 폴더에 2개 파일을 저장했어요 — ${txtName} · ${docxName} (이미 같은 이름이 있으면 덮어쓰지 않고 ‘(2)’를 붙였어요)`);
    } catch (err) {
      if (err && typeof err === "object" && (err as { name?: string }).name === "AbortError") {
        setFileMsg("폴더 고르기를 취소했어요 — 다시 누르면 폴더를 고를 수 있어요.");
        return;
      }
      setFileError("폴더에 저장하지 못했어요 — [📄 메모(TXT)로 저장]이나 [📝 문서(DOCX)로 저장]으로 받아 주세요.");
    }
  }

  /* 🆕 새로 시작 — 한 번 더 묻고(실수로 지워지지 않게) 이어 불러온 초안과 지금 화면의 선택·가사를 모두 비운다 */
  function resetDraft() {
    const hasContent = Boolean(story.trim() || songTitle.trim() || hasLyricsBox || aiLyrics);
    if (hasContent && !window.confirm("지금 쓰던 제목·줄거리·가사를 모두 지우고 새로 시작할까요? (되돌릴 수 없어요)")) return;
    clearDraftState();
  }

  /* 확인 없이 비우기 — 로그아웃·다른 회원으로 바뀔 때 남의 초안을 남기지 않는다 */
  function clearDraftState() {
    setGenreId(GENRES[0].id);
    setMoodId(GENRES[0].defaultMood);
    setVocalId(GENRES[0].defaultVocal);
    setTempo("genre");
    setCleanMix(true);
    setStory("");
    setSongTitle("");
    setLang("ko");
    setDraft(null);
    setEditedText(null);
    setFrozenLyric(null);
    setAiLyrics(null);
    setNoteTitle("");
    setStoryHint(null);
    setKeepNotice(null);
    setAiError(null);
    setSaveMsg(null);
    setSaveError(null);
    setFileMsg(null);
    setFileError(null);
    setDraftRestored(false);
    draftUidRef.current = null;
    try {
      window.sessionStorage.removeItem(HELPER_DRAFT_KEY);
    } catch {
      /* 저장소를 쓸 수 없으면 화면만 비운다 */
    }
  }

  /* 로그아웃하거나 다른 회원으로 바뀌면 이 탭의 초안을 버린다 */
  useEffect(() => {
    const prev = prevUidRef.current;
    prevUidRef.current = userId;
    if (prev && !userId) {
      clearDraftState();
      return;
    }
    if (userId && draftUidRef.current && draftUidRef.current !== userId) {
      clearDraftState();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  function notifyKeepLyrics() {
    setKeepNotice(KEEP_LYRICS_NOTICE);
  }

  function changeAutoSave(next: boolean) {
    setAutoSave(next);
    try {
      window.localStorage.setItem(AUTOSAVE_STORAGE_KEY, next ? "1" : "0");
    } catch {
      /* localStorage 를 쓸 수 없으면 이번 세션에만 적용 */
    }
  }

  /* 장르·분위기·언어 칩 — 고친/AI 가사가 있으면 가사 칸은 유지하고 Style/Exclude 만 갱신한다 */
  function pickGenre(next: GenreDef) {
    if (aiBusy) return;
    if (isProtected) notifyKeepLyrics();
    setGenreId(next.id);
    setMoodId(next.defaultMood);
    pickVocal(next.defaultVocal);
    setTempo("genre");
  }

  function pickMood(nextId: MoodId) {
    if (isProtected) notifyKeepLyrics();
    setMoodId(nextId);
  }

  function pickLang(next: LyricLang) {
    if (isProtected) notifyKeepLyrics();
    setLang(next);
  }

  function pickLyricTheme(theme: (typeof LYRIC_THEMES)[number]) {
    setStory(theme.story);
    setDraft({ story: theme.story, seed: 0, vocalId: vocal.id });
    setAiError(null);
    setSaveMsg(null);
    setSaveError(null);
    setStoryHint(null);
    if (isProtected) {
      /* 고친 가사 · AI 가사가 표시 중이면 주제 칩을 눌러도 가사 칸은 그대로 둔다 */
      notifyKeepLyrics();
      return;
    }
    setAiLyrics(null);
    setEditedText(null);
    setFrozenLyric(null);
    setKeepNotice(null);
  }

  function generateLyricDraft() {
    const text = story.trim();
    if (!text) {
      setStoryHint("주제나 줄거리를 먼저 입력하거나 예시 주제를 눌러 주세요.");
      return;
    }
    if (isProtected && !window.confirm("지금 가사(AI 가사·직접 고친 가사)가 사라집니다. 예시 초안으로 바꿀까요?")) return;
    setStoryHint(null);
    setAiLyrics(null);
    setAiError(null);
    setSaveMsg(null);
    setSaveError(null);
    setEditedText(null);
    setFrozenLyric(null);
    setKeepNotice(null);
    setDraft({ story: text, seed: 0, vocalId: vocal.id });
  }

  function rewriteLyrics() {
    setEditedText(null);
    setFrozenLyric(null);
    setKeepNotice(null);
    setDraft((d) => (d ? { ...d, seed: d.seed + 1 } : d));
  }

  /* 🎲 다시 쓰기 — AI 모드에서는 1회 차감 전에, 예시 가사를 직접 고친 경우에는 편집분 소실 전에 확인을 받는다 */
  function handleRewriteClick() {
    if (aiLyrics) {
      const remainingText = usage ? (usage.unlimited ? "무제한" : `${usage.remaining ?? 0}회`) : "확인 중";
      const ok = window.confirm(`AI 작사 1회가 사용됩니다 (이번 달 남은 횟수: ${remainingText}). 새로 쓸까요?`);
      if (!ok) return;
      void generateAiLyrics();
      return;
    }
    if (isEdited) {
      const ok = window.confirm("직접 고친 가사가 사라집니다. 계속할까요?");
      if (!ok) return;
    }
    rewriteLyrics();
  }

  /* 🎹 보컬 칩 선택 — 연주곡으로 바꾸면 보컬 가사·편집·AI 상태를 savedVocalRef 에 임시 보관하고
     연주곡 구조 가이드로 전환한다. 다시 일반 보컬로 돌아오면 보관해 둔 원래 가사와 상태를 복원한다. */
  function pickVocal(nextId: VocalId) {
    if (aiBusy) return;
    if (nextId === vocalId) return;
    if (nextId === "instrumental") {
      savedVocalRef.current = {
        vocalId,
        draft,
        aiLyrics,
        editedText,
        frozenLyric,
        keepNotice,
        noteTitle,
        story,
        storyHint,
        saveMsg,
        saveError,
      };
      setVocalId("instrumental");
      setAiLyrics(null);
      setAiError(null);
      setEditedText(null);
      setFrozenLyric(null);
      setKeepNotice(null);
      setSaveMsg(null);
      setSaveError(null);
      setStoryHint(null);
      setDraft({ story: draft?.story ?? story, seed: draft?.seed ?? 0, vocalId: "instrumental" });
      return;
    }
    if (vocalId === "instrumental") {
      setVocalId(nextId);
      const saved = savedVocalRef.current;
      savedVocalRef.current = null;
      if (saved) {
        setDraft(saved.draft ?? (draft ? { ...draft, vocalId: nextId } : null));
        setAiLyrics(saved.aiLyrics);
        setEditedText(saved.editedText);
        setFrozenLyric(saved.frozenLyric);
        setKeepNotice(saved.keepNotice);
        setNoteTitle(saved.noteTitle);
        setStoryHint(saved.storyHint);
        setSaveMsg(saved.saveMsg);
        setSaveError(saved.saveError);
        setAiError(null);
      }
      return;
    }
    setVocalId(nextId);
  }

  /* ↩️ 예시로 되돌리기 — 편집/AI 상태를 해제하고 현재 설정의 예시 가사를 보여준다.
     AI 가사 · 직접 고친 가사가 사라지므로 확인을 받은 뒤에만 되돌린다. */
  function revertToExample() {
    if (isAiLyrics || isEdited) {
      const ok = window.confirm(
        isAiLyrics
          ? "AI 가사·맞춤 스타일 프롬프트와 직접 고친 가사가 사라집니다. 예시 가사와 기본 프롬프트로 되돌릴까요?"
          : "직접 고친 가사가 사라집니다. 예시 가사로 되돌릴까요?",
      );
      if (!ok) return;
    }
    setAiLyrics(null);
    setAiError(null);
    setEditedText(null);
    setFrozenLyric(null);
    setKeepNotice(null);
    setSaveMsg(null);
    setSaveError(null);
    setStoryHint(null);
    const nextStory = story.trim() || draft?.story || "";
    if (nextStory) {
      setDraft({ story: nextStory, seed: 0, vocalId: vocal.id });
    } else {
      setDraft(null);
    }
  }

  function handleLyricsTextChange(value: string) {
    if (!hasLyricsBox) return;
    if (value === baseLyricsText) {
      /* 원문 그대로 돌아오면 편집/AI 수정 상태를 푼다 */
      setEditedText(null);
      if (!aiLyrics) setFrozenLyric(null);
      return;
    }
    if (!aiLyrics && !frozenLyric && lyricResult) setFrozenLyric(lyricResult);
    setEditedText(value);
    if (saveMsg) setSaveMsg(null);
    if (saveError) setSaveError(null);
  }

  /* ✨ AI 맞춤 작사 — POST /api/lyrics (로그인 회원 전용 · 월 한도 차감) */
  async function generateAiLyrics() {
    setAiError(null);
    if (!userId || demo) {
      setAiError("✨ AI 맞춤 작사는 로그인 회원 전용입니다. 로그인 후 이용해 주세요. (Free 월 5회 · Starter 월 50회 · Pro 월 150회)");
      return;
    }
    if (vocal.id === "instrumental") {
      setStoryHint("연주곡 모드에서는 가사가 없게 돼요. 보컬을 고르면 AI 맞춤 작사를 쓸 수 있어요.");
      return;
    }
    const text = story.trim();
    if (!text) {
      setStoryHint("주제나 줄거리를 먼저 입력하거나 예시 주제를 눌러 주세요.");
      return;
    }
    setStoryHint(null);
    setAiBusy(true);
    try {
      const data = await apiFetch<{
        ok: true;
        title: string;
        lyrics: string;
        style_prompt?: string;
        usage: LyricsUsage;
        provider_used?: LyricsProvider;
        fallback?: boolean;
        model_used?: string;
        requested_provider?: LyricsProvider;
      }>("/api/lyrics", {
        method: "POST",
        body: JSON.stringify({
          genre: genre.name,
          moods: [mood.label],
          vocal: vocal.label,
          tempo: TEMPO_LABEL[tempo],
          bpm: result.bpm,
          story: text,
          lang,
          cleanMix,
          provider,
          title: normalizeExternalTitle(songTitle),
        }),
      });
      setUsage(data.usage);
      setAiLyrics({
        title: data.title,
        text: data.lyrics,
        stylePrompt: typeof data.style_prompt === "string" ? data.style_prompt.trim() : "",
        key: `${Date.now()}`,
        providerUsed: data.provider_used,
        modelUsed: data.model_used,
        fallback: Boolean(data.fallback),
        requestedProvider: data.requested_provider ?? provider,
        lang,
      });
      setNoteTitle(data.title);
      setEditedText(null);
      setFrozenLyric(null);
      setKeepNotice(null);
      setSaveMsg(null);
      setSaveError(null);
    } catch (err) {
      if (err instanceof ApiClientError) {
        const details = err.details as { usage?: LyricsUsage } | undefined;
        if (details?.usage) setUsage(details.usage);
        setAiError(err.status === 401 ? "로그인이 필요합니다. 로그인 후 다시 시도해 주세요." : err.message);
      } else {
        setAiError(errorMessage(err));
      }
    } finally {
      setAiBusy(false);
    }
  }

  async function handleCopy(key: CopyKey, text: string) {
    const ok = await copyText(text);
    if (!ok) {
      setCopied(null);
      return;
    }
    setCopied(key);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(null), 1800);
  }

  /* 📋 붙여넣기 — 클립보드의 글을 주제·줄거리 칸에 넣는다 (이미 글이 있으면 아래에 줄을 바꿔 덧붙임).
     브라우저가 클립보드 읽기를 막으면 직접 붙여넣도록 안내하고 입력칸에 포커스를 준다. */
  async function handlePasteStory() {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          const p = story.trim();
          const combined = p ? `${p}\n${text}` : text;
          const next = combined.slice(0, STORY_MAX);
          const cut = combined.length - next.length;
          setStory(next);
          setLastClearedStory(null);
          setStoryHint(null);
          setPasteHint(
            cut > 0
              ? `📋 붙여넣었어요 — ${STORY_MAX}자까지만 넣고 ${cut}자는 잘렸어요.`
              : "📋 붙여넣었어요 — 그대로 쓰거나 자유롭게 고쳐도 돼요.",
          );
          storyRef.current?.focus();
          return;
        }
        setPasteHint("클립보드가 비어 있어요. 아래 칸을 눌러 직접 붙여넣어 주세요 (Ctrl+V · 길게 눌러 붙여넣기).");
      } else {
        setPasteHint("이 브라우저는 자동 붙여넣기를 막아 두었어요 — 아래 칸을 눌러 직접 붙여넣어 주세요 (Ctrl+V · 길게 눌러 붙여넣기).");
      }
    } catch {
      setPasteHint("브라우저가 붙여넣기를 막아 두었어요 — 아래 칸을 누른 뒤 직접 붙여넣어 주세요 (Ctrl+V · 길게 눌러 붙여넣기).");
    }
    storyRef.current?.focus();
  }

  /* 🧹 비우기 — 주제·줄거리 입력칸을 초기화한다 (이미 만든 가사·AI 결과는 그대로 두고, 비운 글은 되돌릴 수 있다) */
  function handleClearStory() {
    if (!story.trim()) return;
    setLastClearedStory(story);
    setStory("");
    setStoryHint(null);
    setPasteHint(null);
    storyRef.current?.focus();
  }

  function handleUndoClearStory() {
    if (!lastClearedStory) return;
    setStory(lastClearedStory.slice(0, STORY_MAX));
    setLastClearedStory(null);
    setPasteHint("↩️ 비운 글을 되돌렸어요.");
    storyRef.current?.focus();
  }

  /* 💬 외부 Claude · ChatGPT용 요청문 복사 — 서버 한도를 쓰지 않는다. 클립보드가 막히면 텍스트를 펼쳐 직접 선택·복사하게 한다. */
  async function handleCopyExternalPrompt() {
    const ok = await copyText(externalPromptText);
    if (ok) {
      setCopied("external");
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1800);
      setExternalFallbackOpen(false);
      setExternalMsg("✅ 복사됐어요 — 구독 중인 Claude·ChatGPT 대화창에 그대로 붙여넣어 주세요. (이 서버의 AI 작사 횟수는 쓰지 않아요)");
      return;
    }
    setCopied(null);
    setExternalMsg("클립보드 복사가 막혀 있어요 — 아래에 펼쳐 드린 요청문을 눌러 전체 선택한 뒤 직접 복사해 주세요.");
    setExternalFallbackOpen(true);
  }

  /* 🎵 가사 복사(선택: Suno 새 탭 열기) — ① 복사를 먼저 완료(동기 execCommand + Clipboard API)
     한 뒤 ② Suno 새 탭을 열고 ③ 자동 저장이 켜져 있으면 내 방 보관함에 저장한다. */
  function copyLyricsWithAutoSave(text: string, openSuno = false) {
    const ok = copyTextImmediate(text);
    if (ok) {
      setCopied("lyrics");
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 1800);
    } else {
      setCopied(null);
    }
    if (openSuno) window.open("https://suno.com/create", "_blank", "noopener,noreferrer");
    if (canUseAi && autoSave && !isTemplateOnly) void saveNoteToRoom({ lyricsText: text, auto: true });
  }

  /* 💾 내 방(보관함)에 제목·가사·스타일 프롬프트·제외 태그를 날짜별로 저장
     - auto: 가사 복사·Suno 열기 시 자동 저장(성공 시 “복사 완료 · 내 방 보관함에 자동 저장됐어요” 표시)
     - 직전에 저장한 title|lyrics|style|exclude 와 같으면 중복 POST를 건너뛴다. */
  async function saveNoteToRoom(opts: { lyricsText?: string; auto?: boolean } = {}) {
    const auto = Boolean(opts.auto);
    const lyricsText = (opts.lyricsText ?? editedLyrics).trim();
    if (!userId || demo) {
      if (!auto) setSaveError("로그인 후 내 방 보관함에 저장할 수 있어요.");
      return;
    }
    if (!lyricsText) {
      if (!auto) setSaveError("저장할 가사를 먼저 만들어 주세요.");
      return;
    }
    if (isTemplateOnly) {
      if (!auto) setSaveError("아직 구조 템플릿이에요. AI로 완성하거나 완성 가사를 붙여넣은 뒤 저장해 주세요.");
      return;
    }
    const finalTitle = (noteTitle.trim() || normalizeExternalTitle(songTitle) || aiLyrics?.title || `${genre.name} 가사`).slice(0, 120);
    const signature = `${finalTitle}|${lyricsText}|${effectiveStylePrompt}|${result.excludePrompt}`;
    /* 연속 중복 저장 방지 — 요청 전에 서명을 먼저 기록해 빠른 연속 클릭에도 1건만 저장 */
    if (lastSavedKeyRef.current === signature) return;
    const prevSignature = lastSavedKeyRef.current;
    lastSavedKeyRef.current = signature;
    setSaveMsg(null);
    setSaveError(null);
    setSaveBusy(true);
    try {
      const res = await apiFetch<{ ok: true; note: { id: string; title: string; createdAt: string } }>("/api/lyrics-notes", {
        method: "POST",
        body: JSON.stringify({
          title: finalTitle,
          lyrics: lyricsText,
          stylePrompt: effectiveStylePrompt,
          excludeStyles: result.excludePrompt,
          genre: genre.name,
          mood: mood.label,
          source: aiLyrics ? "ai" : "template",
          editRatio: computeEditRatio(baseLyricsText, lyricsText),
        }),
      });
      const d = new Date(res.note.createdAt);
      const pad = (x: number) => String(x).padStart(2, "0");
      const when = Number.isNaN(d.getTime())
        ? ""
        : ` (${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())})`;
      setSaveMsg(
        auto
          ? `복사 완료 · 내 방 보관함에 자동 저장됐어요${when}`
          : `💾 내 방 보관함에 저장했어요${when} — [내 방]에서 다시 볼 수 있어요`,
      );
    } catch (err) {
      if (lastSavedKeyRef.current === signature) lastSavedKeyRef.current = prevSignature;
      setSaveError(err instanceof ApiClientError ? err.message : errorMessage(err));
    } finally {
      setSaveBusy(false);
    }
  }

  const outputs: {
    key: CopyKey;
    title: string;
    hint: string;
    text: string;
    render: ReactNode;
  }[] = [
    {
      key: "style",
      title: "🎼 스타일 프롬프트 (Suno Styles 칸에 붙여넣기)",
      hint: hasAiStylePrompt
        ? `${aiLyrics?.providerUsed ? `${PROVIDER_LABEL[aiLyrics.providerUsed]}가 ` : "AI가 "}이 곡의 장르·분위기·줄거리에 맞춰 만든 맞춤 프롬프트예요 · [↩️ 예시로 되돌리기]를 누르면 기본 프롬프트로 돌아가요`
        : "①에서 고른 장르·분위기·보컬·템포로 만든 영문 프롬프트예요 — 바꿀 때마다 바로 바뀌어요",
      text: effectiveStylePrompt,
      render: <p className="sph-out-text">{effectiveStylePrompt}</p>,
    },
    {
      key: "exclude",
      title: "🚫 제외 스타일 (Suno Exclude Styles 칸에 붙여넣기)",
      hint: "이런 소리는 빼 달라고 알려 주는 태그예요",
      text: result.excludePrompt,
      render: <p className="sph-out-text">{result.excludePrompt}</p>,
    },
    {
      key: "structure",
      title: "📝 가사 구조 태그 (참고)",
      hint: "수노 구간 태그 참고용 — 완성 가사에 이미 들어 있어요. 직접 채워 넣고 싶을 때만 펼쳐 보세요",
      text: result.structureTemplate,
      render: (
        <details className="sph-struct-details" data-sph="structure-details">
          <summary>이 장르의 구간 태그 {genre.sections.length}개 보기 (참고용)</summary>
          <ul className="sph-struct-list">
            {genre.sections.map((s, i) => (
              <li key={`${s.tag}-${i}`}>
                <code>{s.tag}</code>
                <span>{s.desc}</span>
              </li>
            ))}
          </ul>
        </details>
      ),
    },
  ];

  return (
    <Card className="sph">
      <div id="suno-prompt-helper" className="scroll-mt-24" />
      <SectionTitle title="🎹 Suno 가사·프롬프트 도우미" />

      {draftRestored ? (
        <div className="sph-restored" data-sph="draft-restored" role="status">
          <span>↩️ 아까 쓰던 내용을 그대로 이어서 불러왔어요 — ‘곡 올리기’로 옮겨도 만든 가사가 사라지지 않아요.</span>
          <button type="button" className="sph-tool-btn" data-sph="draft-reset" onClick={resetDraft}>
            🆕 새로 시작
          </button>
        </div>
      ) : null}

      {/* ============ 제작 순서 4단계 — 맨 위에서 한눈에 ============ */}
      <div className="sph-flow" data-sph="flow">
        <p className="sph-flow-lead">가사·프롬프트는 이 4단계 순서로 위에서 아래로 한 번에 끝나요 👇 <span>(누르면 그 단계로 이동)</span></p>
        <div className="sph-flow-grid" role="group" aria-label="가사·프롬프트 제작 순서 4단계">
          {FLOW_STEPS.map((s) => (
            <button
              key={s.n}
              type="button"
              className="sph-flow-step"
              data-sph={`flow-${s.n}`}
              onClick={() => scrollToStep(`sph-step-${s.n}`)}
            >
              <span className="sph-flow-no" aria-hidden="true">
                {s.n}
              </span>
              <span className="sph-flow-text">
                <b>{s.title}</b>
                <small>{s.desc}</small>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ================= ① 곡 분위기·주제 고르기 ================= */}
      <section id="sph-step-1" className="sph-step" data-sph="step-1">
        <div className="sph-step-head">
          <span className="sph-step-no">1</span>
          <div className="min-w-0">
            <h3 className="sph-step-title">곡 분위기 · 주제 고르기</h3>
            <p className="sph-step-sub">
              고르는 대로 아래 <b>스타일 프롬프트</b>가 바로 바뀌어요 — 나중에 언제든 바꿔도 돼요.
            </p>
          </div>
        </div>

        {/* 장르 */}
        <div className="sph-sub">
          <div className="sph-sub-head">
            <b>
              장르 <span className="text-muted">({GENRES.length}종)</span>
            </b>
            <small>장르를 바꾸면 뼈대와 추천 분위기·보컬이 함께 바뀌어요</small>
          </div>
          <div className="sph-genre-grid" role="group" aria-label="장르 선택">
            {GENRES.map((g) => {
              const on = g.id === genre.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  data-sph={`genre-${g.id}`}
                  className={`sph-genre ${on ? "on" : ""}`}
                  onClick={() => pickGenre(g)}
                >
                  <span className="sph-genre-ico" aria-hidden="true">
                    {g.emoji}
                  </span>
                  <span>{g.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 분위기/감정 */}
        <div className="sph-sub">
          <div className="sph-sub-head">
            <b>
              가사에 맞는 분위기 · 감정 <span className="text-muted">({MOODS.length}종)</span>
            </b>
            <small>가사의 감정을 하나 골라 주세요</small>
          </div>
          <div className="sph-chips" role="group" aria-label="분위기·감정 선택">
            {visibleMoods.map((m) => {
              const on = m.id === mood.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={on}
                  data-sph={`mood-${m.id}`}
                  className={`sph-chip ${on ? "on" : ""}`}
                  onClick={() => pickMood(m.id)}
                >
                  <span aria-hidden="true">{m.emoji}</span> {m.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="sph-more-btn"
            data-sph="mood-more"
            aria-expanded={moodExpanded}
            onClick={() => setMoodExpanded((v) => !v)}
          >
            {moodExpanded ? "접기 ▲" : `더보기 (${MOODS.length}종) ▼`}
          </button>
        </div>

        {/* 보컬 · 템포 · 클린 믹스 — 기본값으로도 충분하므로 접어 둔다 (고른 값은 한 줄 요약에 보인다) */}
        <details className="sph-details" data-sph="step1-more">
          <summary>
            🎙️ 보컬 · 템포 · 클린 믹스 — 더 세밀하게 고르기
            <small data-sph="step1-more-summary">
              지금 {vocal.emoji} {vocal.label} · {TEMPO_LABEL[tempo]} ~{result.bpm} BPM · 클린 믹스 {cleanMix ? "켜짐" : "꺼짐"}
            </small>
          </summary>
          <div className="sph-details-body">
        {/* 보컬 */}
        <div className="sph-sub">
          <div className="sph-sub-head">
            <b>보컬 스타일</b>
            <small>‘연주곡’을 고르면 보컬 태그가 빠지고 피해야 할 태그에 보컬이 들어가요</small>
          </div>
          <div className="sph-chips" role="group" aria-label="보컬 스타일 선택">
            {VOCALS.map((v) => {
              const on = v.id === vocal.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={on}
                  data-sph={`vocal-${v.id}`}
                  className={`sph-chip ${on ? "on" : ""}`}
                  onClick={() => pickVocal(v.id)}
                >
                  <span aria-hidden="true">{v.emoji}</span> {v.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 템포 */}
        <div className="sph-sub">
          <div className="sph-sub-head">
            <b>템포</b>
            <small>
              지금 {genre.name} · 약 {result.bpm} BPM
            </small>
          </div>
          <div className="sph-chips" role="group" aria-label="템포 선택">
            {(Object.keys(TEMPO_LABEL) as TempoId[]).map((t) => {
              const on = t === tempo;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  data-sph={`tempo-${t}`}
                  className={`sph-chip ${on ? "on" : ""}`}
                  onClick={() => setTempo(t)}
                >
                  {TEMPO_LABEL[t]} <small>~{genre.bpm[t]} BPM</small>
                </button>
              );
            })}
          </div>
        </div>

        {/* 클린 믹스 */}
        <label className="sph-clean mt-3">
          <input type="checkbox" checked={cleanMix} onChange={(e) => setCleanMix(e.target.checked)} data-sph="clean-mix" />
          <span>
            <b>🎚️ 마스터링 친화 클린 믹스</b>
            <small>켜면 수노 결과물이 덜 뭉개지게 ‘clean mix·headroom’ 태그를 더하고 깨짐 태그를 피해야 할 태그에 넣어요 (권장 · 기본 ON)</small>
          </span>
        </label>

          </div>
        </details>

        {/* 주제 · 줄거리 */}
        <div className="sph-sub">
          <div className="sph-sub-head">
            <b>
              주제 · 줄거리 <span className="text-muted">(예시 {LYRIC_THEMES.length}종 · 자유 입력·붙여넣기)</span>
            </b>
            <small>예시를 누르면 완편 가사(한국어·English)·구조 템플릿(5개국어)이 바로 보여요 · 얼마든지 고쳐 써도 돼요</small>
          </div>
          <div className="sph-chips" role="group" aria-label="주제·줄거리 예시">
            {visibleThemes.map((t) => {
              const on = activeThemeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  data-sph={`theme-${t.id}`}
                  className={`sph-chip ${on ? "on" : ""}`}
                  onClick={() => pickLyricTheme(t)}
                >
                  <span aria-hidden="true">{t.emoji}</span> {t.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="sph-more-btn"
            data-sph="theme-more"
            aria-expanded={themeExpanded}
            onClick={() => setThemeExpanded((v) => !v)}
          >
            {themeExpanded ? "접기 ▲" : `더보기 (${LYRIC_THEMES.length}종) ▼`}
          </button>

          {/* 🎵 노래 제목 (선택) — 넉넉한 크기의 입력칸 */}
          <div className="sph-title-field" data-sph="song-title-field">
            <div className="sph-field-head">
              <label className="sph-field-label" htmlFor="sph-song-title">
                🎵 노래 제목 <span className="text-muted">(선택)</span>
              </label>
              <span className="sph-field-count" data-sph="song-title-count">
                {songTitle.length} / {EXTERNAL_PROMPT_TITLE_MAX}
              </span>
            </div>
            <textarea
              id="sph-song-title"
              className="sph-song-title"
              data-sph="song-title"
              value={songTitle}
              rows={2}
              maxLength={EXTERNAL_PROMPT_TITLE_MAX}
              placeholder="예: 비 오는 팽성역, 그 이름의 승리 — 비워두면 AI가 제목을 지어요"
              aria-label="노래 제목 (선택)"
              onChange={(e) => {
                const next = e.target.value.slice(0, EXTERNAL_PROMPT_TITLE_MAX);
                setSongTitle(next);
                /* ①에서 직접 제목을 고치면 AI가 지어 둔 저장 제목(noteTitle)은 비워서 내가 쓴 제목이 이기게 한다 */
                if (noteTitle && noteTitle !== next.trim()) setNoteTitle("");
                if (externalMsg) setExternalMsg(null);
              }}
            />
          </div>

          {/* 🎼 주제 · 줄거리 — 넉넉한 자유 입력·붙여넣기 공간 */}
          <div className="sph-story-tools">
            <button type="button" className="sph-tool-btn" data-sph="paste-story" onClick={() => void handlePasteStory()}>
              📋 붙여넣기
            </button>
            <button
              type="button"
              className="sph-tool-btn"
              data-sph="clear-story"
              disabled={!story.trim()}
              onClick={handleClearStory}
            >
              🧹 비우기
            </button>
            <span className="sph-story-count" data-sph="story-count">
              {story.length} / {STORY_MAX}자
            </span>
            {!story.trim() && lastClearedStory ? (
              <button type="button" className="sph-tool-btn" data-sph="undo-clear-story" onClick={handleUndoClearStory}>
                ↩️ 비운 글 되돌리기
              </button>
            ) : null}
            {pasteHint ? (
              <span className="sph-tool-hint" data-sph="paste-hint" role="status">
                {pasteHint}
              </span>
            ) : null}
          </div>

          <div className="sph-story-row mt-2">
            <textarea
              ref={storyRef}
              className="sph-story"
              data-sph="story-input"
              value={story}
              rows={6}
              maxLength={STORY_MAX}
              placeholder="예시 버튼을 고르지 않아도 돼요. 본인이 직접 쓰거나 메모장·카톡에서 복사한 제목·주제·줄거리·장면을 여기에 편하게 붙여넣어 주세요 (길어도 괜찮아요)."
              aria-label="주제·줄거리 입력"
              onChange={(e) => {
                setStory(e.target.value);
                if (storyHint) setStoryHint(null);
                if (pasteHint) setPasteHint(null);
              }}
            />
          </div>

          <div className="sph-sub-head mt-3">
            <b>
              가사 언어 <span className="text-muted">(7개국어)</span>
            </b>
            <small>한국어·English는 바로 완성 가사 · 日本語·Français·हिन्दी·中文·Español은 구조 템플릿으로 시작해 ✨AI·요청문으로 완성해요</small>
          </div>
          <div className="sph-chips sph-chips-lang" role="group" aria-label="가사 언어 선택 (7개국어)">
            {LYRIC_LANGS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={lang === l.id}
                data-sph={`lang-${l.id}`}
                title={l.label}
                className={`sph-chip sph-chip-lang ${lang === l.id ? "on" : ""}`}
                onClick={() => pickLang(l.id)}
              >
                {l.chipLabel}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ================= ② 가사·제목·스타일 프롬프트 만들기 ================= */}
      <section id="sph-step-2" className="sph-step" data-sph="step-2">
        <div className="sph-step-head">
          <span className="sph-step-no">2</span>
          <div className="min-w-0">
            <h3 className="sph-step-title">가사 · 제목 · 스타일 프롬프트 만들기</h3>
            <p className="sph-step-sub">
              아래 <b>세 가지 방법 중 하나</b>면 돼요 — <b>가.</b> 무료 시적 가사 초안(바로) <b>나.</b> ✨ AI 맞춤 작사(로그인) <b>다.</b> 내 Claude·ChatGPT에 요청문 붙여넣기.
            </p>
          </div>
        </div>

        {/* ① 무료 시적 가사 초안 */}
        <div className="sph-make-row">
          <button type="button" className="sph-lyric-gen" data-sph="generate-lyrics" onClick={generateLyricDraft}>
            📝 시적 가사 초안 <small>무료 · 바로</small>
          </button>
          <span className="sph-make-hint">①에서 적은 주제·줄거리와 고른 장르·분위기로 가사를 바로 써 줘요 (로그인 필요 없음)</span>
        </div>
        {storyHint ? (
          <p className="sph-hint-error" data-sph="story-hint">
            {storyHint}
          </p>
        ) : null}

        {/* ② ✨ AI 맞춤 작사 — 로그인 회원 전용 (Free 월 5회 · Starter 월 50회 · Pro 월 150회 · 관리자 무제한) */}
        <div className="sph-ai-panel mt-2" data-sph="ai-panel">
          <div className="sph-provider-row">
            <span className="sph-provider-label">✨ AI 맞춤 작사 — 가사와 내 곡에 맞는 스타일 프롬프트를 함께</span>
            <div className="sph-provider-toggle" role="group" aria-label="AI 작사 엔진 선택">
              <button
                type="button"
                className={`sph-provider-btn ${provider === "claude" ? "on" : ""}`}
                aria-pressed={provider === "claude"}
                data-sph="provider-claude"
                disabled={aiBusy}
                onClick={() => setProvider("claude")}
              >
                ✨ 클로드 (Claude)
              </button>
              <button
                type="button"
                className={`sph-provider-btn ${provider === "openai" ? "on" : ""}`}
                aria-pressed={provider === "openai"}
                data-sph="provider-openai"
                disabled={aiBusy}
                onClick={() => setProvider("openai")}
              >
                ⚡ GPT (OpenAI)
              </button>
            </div>
            <span className="sph-provider-hint">고른 엔진이 오류면 다른 엔진으로 자동 백업</span>
          </div>
          <p className="sph-ai-prenotice" data-sph="ai-pre-notice" role="note">
            🤖 {AI_PRE_NOTICE}
          </p>
          <div className="sph-ai-actions">
            <button
              type="button"
              className="sph-ai-gen"
              data-sph="ai-lyrics"
              disabled={aiBusy}
              onClick={() => {
                if (!canUseAi) {
                  setAiError(
                    "✨ AI 맞춤 작사는 로그인 회원 전용입니다. 로그인 후 이용해 주세요. (Free 월 5회 · Starter 월 50회 · Pro 월 150회)",
                  );
                  return;
                }
                if (isProtected && !window.confirm("지금 가사가 새 AI 가사로 바뀝니다 (AI 작사 1회 사용). 계속할까요?")) return;
                void generateAiLyrics();
              }}
            >
              {aiBusy ? "✨ AI가 가사와 스타일 프롬프트를 짓는 중…" : "✨ AI 맞춤 작사 + 스타일 프롬프트"}
            </button>
            <span className="sph-ai-usage" data-sph="ai-usage">
              {canUseAi
                ? usage
                  ? usage.unlimited
                    ? `이번 달 AI 작사 ${usage.used}회 · 무제한`
                    : `이번 달 AI 작사 ${usage.used} / ${usage.limit}회`
                  : "이번 달 AI 작사"
                : "로그인 회원 전용"}
            </span>
            {!canUseAi ? (
              <button type="button" className="sph-ai-login" data-sph="ai-login" onClick={openLogin}>
                🔐 로그인
              </button>
            ) : null}
          </div>
          {!canUseAi ? (
            <p className="sph-ai-loginmsg" data-sph="ai-login-guide">
              🔐 AI 맞춤 작사는 <b>로그인 회원만</b> 이용할 수 있어요. 로그인하면 예시 가사와 겹치지 않는 <b>나만의 새 가사</b>와 곡에 맞는{" "}
              <b>Suno 스타일 프롬프트</b>를 함께 만들어 드려요. (Free 월 5회 · Starter 월 50회 · Pro 월 150회 · 관리자 무제한)
            </p>
          ) : null}
          {aiError ? (
            <p className="sph-hint-error" data-sph="ai-error" role="alert">
              {aiError}
            </p>
          ) : null}
        </div>

        {/* ③ 💬 외부 Claude · ChatGPT 복사용 요청문 — 서버 AI 한도(횟수)를 쓰지 않는다 */}
        <div className="sph-ext-panel mt-2" data-sph="ext-panel">
          <p className="sph-ext-notice">
            💬 <b>구독 중인 Claude · ChatGPT</b>에 붙여넣을 <b>요청문</b>을 1탭에 복사해요 — 지금 고른 장르·분위기·보컬·템포·언어·제목·주제·줄거리를
            정리했어요. <span className="sph-ext-free">이 앱의 AI 작사 횟수는 쓰지 않아요</span>
          </p>
          <div className="sph-ext-actions">
            <button
              type="button"
              className={`sph-ext-copy ${copied === "external" ? "copied" : ""}`}
              data-sph="copy-external-prompt"
              onClick={() => void handleCopyExternalPrompt()}
            >
              {copied === "external" ? "✅ 복사됨!" : EXTERNAL_PROMPT_BUTTON_LABEL}
            </button>
            <button
              type="button"
              className="sph-ext-toggle"
              data-sph="toggle-external-prompt"
              aria-expanded={externalFallbackOpen}
              onClick={() => setExternalFallbackOpen((v) => !v)}
            >
              {externalFallbackOpen ? "요청문 접기 ▲" : "👀 요청문 보기"}
            </button>
          </div>
          {externalMsg ? (
            <p className="sph-ext-msg" data-sph="ext-msg" role="status">
              {externalMsg}
            </p>
          ) : null}
          {externalFallbackOpen ? (
            <textarea
              className="sph-ext-fallback"
              data-sph="ext-fallback"
              aria-label="Claude·ChatGPT용 요청문 (전체 선택해 직접 복사)"
              readOnly
              value={externalPromptText}
              rows={10}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          ) : null}
        </div>

        {hasLyricsBox ? (
          <div className="sph-lyricbox mt-2" data-sph="lyrics-box">
            <div className="sph-outhead">
              <div className="min-w-0">
                <div className="sph-outtitle">
                  {aiLyrics ? (
                    <>
                      ✨ AI 맞춤 작사{" "}
                      <span className="sph-badge sph-badge-ai">AI 초안</span>
                      {aiLyrics.providerUsed ? (
                        <span
                          className={`sph-badge sph-badge-engine ${aiLyrics.providerUsed === "claude" ? "claude" : "gpt"}`}
                          data-sph="ai-engine-badge"
                        >
                          {aiLyrics.providerUsed === "claude" ? "✨ Claude 작성" : "⚡ GPT 작성"}
                        </span>
                      ) : null}
                      <span className="sph-badge" data-sph="ai-lang-badge">
                        {lyricLangMeta(aiLyrics.lang ?? lang).nativeLabel}
                      </span>
                      {aiLyrics.title ? <span className="sph-ai-title">《{aiLyrics.title}》</span> : null}
                      <span className="sph-count" data-sph="lyrics-count">
                        글자 수 {editedLyrics.length} / 3000
                      </span>
                    </>
                  ) : lyricResult ? (
                    <>
                      {isTemplateOnly ? "🧩 작사 구조 템플릿" : "📝 시적 가사 초안"}{" "}
                      <span className="sph-badge">
                        {lyricResult.themeEmoji} {lyricResult.matchedPreset ? lyricResult.themeLabel : "자유 줄거리"}
                      </span>
                      <span className="sph-badge" data-sph="lyric-lang-badge">
                        {lyricLangMeta(lyricResult.lang).nativeLabel}
                      </span>
                      {isTemplateOnly ? (
                        <span className="sph-badge sph-badge-template" data-sph="template-badge">
                          구조 템플릿 · AI 버튼으로 완성
                        </span>
                      ) : null}
                      {lyricResult.isInstrumental ? (
                        <span className="sph-badge">연주곡 구조 가이드</span>
                      ) : (
                        <span className="sph-count" data-sph="lyrics-count">
                          글자 수 {editedLyrics.length} / 3000
                        </span>
                      )}
                    </>
                  ) : null}
                </div>
                <div className="sph-outhint">
                  {aiLyrics
                    ? "완성 가사예요 — 아래 칸에서 원하는 대로 바로 고쳐도 돼요"
                    : lyricResult?.isInstrumental
                      ? "연주곡 모드에서는 가사 대신 연주곡 구조 가이드를 보여줘요"
                      : isTemplateOnly
                        ? "완성 가사가 아니라 구조 템플릿이에요 · [✨ AI 맞춤 작사]나 [📋 Claude·ChatGPT용 요청문 복사]로 완성한 뒤 Suno ‘Lyrics’ 칸에 붙여넣으세요"
                        : "완성 가사예요 — 아래 칸에서 단어·문장을 바로 고쳐도 돼요"}
                </div>
              </div>
              <div className="sph-lyric-btns">
                {aiLyrics || (lyricResult && !lyricResult.isInstrumental && !lyricResult.isTemplate) ? (
                  <button
                    type="button"
                    className="sph-rewrite"
                    data-sph="rewrite-lyrics"
                    disabled={aiBusy}
                    onClick={handleRewriteClick}
                  >
                    {aiLyrics && aiBusy ? "✨ AI가 다시 쓰는 중…" : "🎲 다른 표현으로 다시 쓰기"}
                  </button>
                ) : null}
                {isProtected ? (
                  <button
                    type="button"
                    className="sph-revert"
                    data-sph="revert-example"
                    onClick={revertToExample}
                    aria-label="예시 가사로 되돌리기"
                  >
                    ↩️ 예시로 되돌리기
                  </button>
                ) : null}
                {lyricResult?.isInstrumental || isTemplateOnly ? null : (
                  <LinkedAppLinks lyrics={hasLyricsBox ? editedLyrics : ""} className="sph-copy sph-copy-linked" testPrefix="sph" />
                )}
              </div>
            </div>

            <div className="sph-outbody sph-lyric-body">
              {keepNotice ? (
                <div className="sph-keep-notice" data-sph="keep-notice" role="status">
                  🛡️ {keepNotice}
                </div>
              ) : null}
              {lyricResult?.isInstrumental ? (
                <ul className="sph-struct-list sph-instrumental-list" data-sph="instrumental-guide">
                  {lyricResult.sections.map((s, i) => (
                    <li key={`${s.tag}-${i}`}>
                      <code>{s.tag}</code>
                      <div>
                        <b>{s.desc}</b>
                        <span>{s.tip}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <>
                  {aiLyrics ? (
                    <div className="sph-ai-created" data-sph="ai-badge" role="status">
                      ✨ AI가 만든 맞춤 가사 초안입니다 — 직접 다듬을수록 내 창작이 됩니다
                      {aiLyrics.providerUsed ? (
                        <span className="sph-engine-line" data-sph="ai-engine-info">
                          {aiLyrics.fallback
                            ? `🔁 ${PROVIDER_LABEL[aiLyrics.requestedProvider ?? "claude"]} 호출이 지연·실패해 ${PROVIDER_LABEL[aiLyrics.providerUsed]}로 자동 백업 작성했어요${aiLyrics.modelUsed ? ` · ${aiLyrics.modelUsed}` : ""}`
                            : `작성 엔진: ${PROVIDER_LABEL[aiLyrics.providerUsed]}${aiLyrics.modelUsed ? ` · ${aiLyrics.modelUsed}` : ""}`}
                        </span>
                      ) : null}
                      {hasAiStylePrompt ? (
                        <span className="sph-engine-line" data-sph="ai-style-info">
                          🎼 아래 스타일 프롬프트 칸에 이 곡에 맞는 맞춤 스타일 프롬프트를 함께 만들었어요
                        </span>
                      ) : null}
                    </div>
                  ) : isTemplateOnly && lyricResult ? (
                    <div className="sph-example-warn sph-template-warn" data-sph="template-warn" role="note">
                      🧩 {lyricLangMeta(lyricResult.lang).nativeLabel} <b>구조 템플릿</b>입니다 — 아직 완성 가사가 아니에요. [✨ AI 맞춤 작사 + 스타일 프롬프트]를 누르거나
                      [📋 Claude·ChatGPT용 요청문 복사]로 {lyricLangMeta(lyricResult.lang).nativeLabel} 완성 가사를 받아 보세요.
                    </div>
                  ) : (
                    <div className="sph-example-warn" data-sph="example-warn" role="alert">
                      ⚠️ 예시 가사입니다 — 그대로 쓰면 다른 분과 겹칠 수 있으니 직접 고쳐 쓰거나 [✨ AI 맞춤 작사]로 나만의 새 가사와
                      곡에 맞는 스타일 프롬프트를 함께 만드세요
                    </div>
                  )}
                  <textarea
                    className="sph-lyric-editor"
                    data-sph="lyrics-text"
                    lang={aiLyrics?.lang ?? lyricResult?.lang ?? lang}
                    aria-label={aiLyrics ? "AI가 만든 맞춤 가사 (편집 가능)" : "생성된 시적 가사 (편집 가능)"}
                    value={editedLyrics}
                    spellCheck={false}
                    onChange={(event) => handleLyricsTextChange(event.target.value)}
                  />
                </>
              )}
            </div>
          </div>
        ) : (
          <p className="sph-empty-note" data-sph="lyrics-empty">
            📝 아직 가사가 없어요 — 위 <b>[📝 시적 가사 초안]</b>이나 <b>[✨ AI 맞춤 작사]</b>를 누르면 바로 여기에 가사가 나타나고, 칸에서 마음껏 고쳐 쓸 수 있어요.
          </p>
        )}

        {/* 만들어진 결과 — 스타일 프롬프트 · 제외 스타일 · 가사 구조 태그 */}
        <div className="sph-outputs mt-3">
          {outputs.map((o) => (
            <section key={o.key} className="sph-outbox" data-sph={`out-${o.key}`}>
              <div className="sph-outhead">
                <div className="min-w-0">
                  <div className="sph-outtitle">
                    {o.title}
                    {o.key === "style" ? (
                      <>
                        {hasAiStylePrompt ? (
                          <>
                            <span className="sph-badge sph-badge-ai" data-sph="style-ai-badge">
                              ✨ AI 맞춤 프롬프트
                            </span>
                            {aiLyrics?.providerUsed ? (
                              <span
                                className={`sph-badge sph-badge-engine ${aiLyrics.providerUsed === "claude" ? "claude" : "gpt"}`}
                                data-sph="style-engine-badge"
                              >
                                {aiLyrics.providerUsed === "claude" ? "✨ Claude 작성" : "⚡ GPT 작성"}
                              </span>
                            ) : null}
                          </>
                        ) : null}
                        <span
                          className={`sph-count ${
                            hasAiStylePrompt
                              ? effectiveStylePrompt.length >= 120 && effectiveStylePrompt.length <= 400
                                ? "ok"
                                : "over"
                              : effectiveStylePrompt.length >= 250 && effectiveStylePrompt.length <= 450
                                ? "ok"
                                : "over"
                          }`}
                          data-sph="style-count"
                        >
                          글자 수 {effectiveStylePrompt.length} / 1000 (권장 {hasAiStylePrompt ? "120~400" : "250~450"}자)
                        </span>
                      </>
                    ) : null}
                  </div>
                  <div className="sph-outhint">{o.hint}</div>
                </div>
              </div>
              <div className="sph-outbody">{o.render}</div>
            </section>
          ))}
        </div>
      </section>

      {/* ================= ③ 내 파일로 저장 · 복사 ================= */}
      <section id="sph-step-3" className="sph-step sph-savepanel" data-sph="step-3">
        <div className="sph-step-head">
          <span className="sph-step-no">3</span>
          <div className="min-w-0">
            <h3 className="sph-step-title">내 파일로 저장 · 복사</h3>
            <p className="sph-step-sub">
              제목 · 가사 · 스타일 프롬프트를 <b>한 세트</b>로 내 컴퓨터·휴대폰에 저장해 두면, 수노에 붙여넣을 때 바로 꺼내 쓸 수 있어요.
            </p>
          </div>
        </div>

        {/* 저장될 곡 제목 */}
        <div className="sph-save-title" data-sph="save-title-row">
          <div className="min-w-0">
            <span className="sph-save-label">🎵 저장될 곡 제목</span>
            <b className="sph-save-titletext" data-sph="save-title">
              {savedTitle || "제목 없음"}
            </b>
            <small data-sph="save-title-note">
              {savedTitle
                ? `①의 [노래 제목]을 고치면 여기도 함께 바뀌어요 · 파일 이름은 ‘${exportSet.fileBase}’`
                : `제목을 비워 두었어요 — 파일 이름은 ‘${exportSet.fileBase}’, 문서 첫 줄은 ‘${exportSet.displayTitle}’로 저장돼요`}
            </small>
          </div>
          <button
            type="button"
            className="sph-tool-btn"
            data-sph="edit-title"
            onClick={() => {
              const el = document.getElementById("sph-song-title") as HTMLTextAreaElement | null;
              el?.scrollIntoView({ behavior: "smooth", block: "center" });
              window.setTimeout(() => el?.focus(), 350);
            }}
          >
            ✏️ 제목 고치기
          </button>
        </div>

        {/* 1탭 복사 */}
        <div className="sph-sub-head mt-3">
          <b>📋 1탭 복사</b>
          <small>누르면 바로 복사돼요 — 수노의 해당 칸에 붙여넣기</small>
        </div>
        <div className="sph-copy-grid" data-sph="copy-grid">
          <button
            type="button"
            className={`sph-opbtn ${copied === "title" ? "copied" : ""}`}
            data-sph="copy-title"
            disabled={!savedTitle}
            onClick={() => void handleCopy("title", savedTitle)}
          >
            {copied === "title" ? "✅ 제목 복사됨!" : "📋 제목 복사"}
          </button>
          <button
            type="button"
            className={`sph-opbtn ${copied === "lyrics" ? "copied" : ""}`}
            data-sph="copy-lyrics"
            disabled={!hasLyricsBox}
            onClick={() => copyLyricsWithAutoSave(lyricResult?.isInstrumental ? lyricResult.fullText : editedLyrics)}
          >
            {copied === "lyrics"
              ? "✅ 가사 복사됨!"
              : lyricResult?.isInstrumental
                ? "📋 연주 가이드 복사"
                : isTemplateOnly
                  ? "📋 구조 템플릿 복사"
                  : "📋 가사 복사"}
          </button>
          <button
            type="button"
            className={`sph-opbtn ${copied === "style" ? "copied" : ""}`}
            data-sph="copy-style"
            onClick={() => void handleCopy("style", effectiveStylePrompt)}
          >
            {copied === "style" ? "✅ 스타일 복사됨!" : "📋 스타일 프롬프트 복사"}
          </button>
          <button
            type="button"
            className={`sph-opbtn ${copied === "exclude" ? "copied" : ""}`}
            data-sph="copy-exclude"
            disabled={!result.excludePrompt}
            onClick={() => void handleCopy("exclude", result.excludePrompt)}
          >
            {copied === "exclude" ? "✅ 제외 스타일 복사됨!" : "📋 제외 스타일 복사"}
          </button>
          <button
            type="button"
            className={`sph-opbtn sph-opbtn-all ${copied === "all" ? "copied" : ""}`}
            data-sph="copy-all"
            onClick={() => void handleCopy("all", exportSet.txt)}
          >
            {copied === "all" ? "✅ 전체 복사됨!" : "📋 전체 복사 (메모장·카톡 보관용 한 세트 — 수노에는 칸마다 따로 붙여넣기)"}
          </button>
        </div>

        {/* 파일 저장 */}
        <div className="sph-sub-head mt-3">
          <b>💾 내 파일로 저장</b>
          <small data-sph="file-contents">들어갈 내용: {exportContentsLabel} · 날짜({exportSet.dateLabel})</small>
        </div>
        <div className="sph-file-grid" data-sph="file-grid">
          <button type="button" className="sph-filebtn" data-sph="save-txt" onClick={handleSaveTxt}>
            📄 메모(TXT)로 저장
            <small>어디서나 열려요 · 가볍고 빨라요</small>
          </button>
          <button type="button" className="sph-filebtn" data-sph="save-docx" onClick={handleSaveDocx}>
            📝 문서(DOCX)로 저장
            <small>워드·한글에서 열어 편집·인쇄</small>
          </button>
          <button type="button" className="sph-filebtn" data-sph="save-folder" onClick={() => void handleSaveFolder()}>
            📁 저장할 폴더 고르기
            <small>TXT + DOCX 두 파일을 고른 폴더에 함께</small>
          </button>
        </div>
        {fileMsg ? (
          <p className="sph-save-msg" data-sph="file-msg" role="status">
            {fileMsg}
          </p>
        ) : null}
        {fileError ? (
          <p className="sph-hint-error" data-sph="file-error" role="alert">
            {fileError}
          </p>
        ) : null}
        <p className="sph-save-guide" data-sph="file-guide">
          📁 폴더 고르기는 PC 크롬·엣지에서 돼요 — 휴대폰·다른 브라우저에서는 <b>[📄 메모(TXT)로 저장]</b>이나 <b>[📝 문서(DOCX)로 저장]</b>을 누르면 바로 내려받아요.
        </p>
        {aiExportGenerated ? (
          <p className="sph-save-msg" data-sph="export-ai-notice" role="note">
            {AI_EXPORT_NOTICE} (복사·내보내기 아래쪽에도 표시됩니다)
          </p>
        ) : null}

        {/* 🏠 내 방 보관함에도 보관 */}
        <div className="sph-room-save" data-sph="room-save">
          <b>
            🏠 내 방 보관함에도 보관하기 <span className="text-muted">(로그인 회원)</span>
          </b>
          <p>같은 제목·가사·프롬프트를 내 방 보관함에 날짜별로 남겨 두면 나중에 [내 방]에서 다시 꺼내 쓸 수 있어요.</p>
          <div className="sph-room-save-row">
            <button
              type="button"
              className="sph-save"
              data-sph="save-note"
              disabled={saveBusy}
              onClick={() => {
                if (!canUseAi) {
                  setSaveError("로그인 후 내 방 보관함에 저장할 수 있어요.");
                  return;
                }
                void saveNoteToRoom();
              }}
            >
              {saveBusy ? "💾 저장 중…" : "💾 내 방에 저장"}
            </button>
            <label className="sph-autosave" data-sph="autosave-row">
              <input
                type="checkbox"
                checked={autoSave}
                onChange={(e) => changeAutoSave(e.target.checked)}
                data-sph="autosave-toggle"
              />
              <span>
                <b>가사 복사 시 자동 저장</b>
                <small>{autoSave ? "켜짐 — [📋 가사 복사]를 누르면 내 방에도 저장돼요" : "꺼짐 — [💾 내 방에 저장]을 눌러야 저장돼요"}</small>
              </span>
            </label>
          </div>
          {saveMsg ? (
            <p className="sph-save-msg" data-sph="save-msg" role="status">
              {saveMsg}
            </p>
          ) : null}
          {saveError ? (
            <p className="sph-hint-error" data-sph="save-error" role="alert">
              {saveError}
            </p>
          ) : null}
        </div>
      </section>

      {/* ================= ④ 내 수노(Suno)로 붙여넣기 ================= */}
      <section id="sph-step-4" className="sph-step sph-suno-panel" data-sph="step-4">
        <div className="sph-step-head">
          <span className="sph-step-no">4</span>
          <div className="min-w-0">
            <h3 className="sph-step-title">내 수노(Suno)로 붙여넣기</h3>
            <p className="sph-step-sub">새 탭에서 수노(Suno)가 열려요 — <b>본인 아이디로</b> 직접 로그인하세요.</p>
          </div>
        </div>
        <a
          className="sph-suno-big"
          data-sph="open-suno"
          href="https://suno.com/create"
          target="_blank"
          rel="noopener noreferrer"
        >
          🎵 내 수노(Suno) 열기 (suno.com/create) ↗
        </a>
        <ol className="sph-suno-guide" data-sph="suno-guide">
          <li>
            <b>1</b> 열린 수노(Suno)에서 <b>본인 아이디로 로그인</b> — 이미 로그인돼 있으면 바로 Create 화면이 열려요.
          </li>
          <li>
            <b>2</b> Create 화면에서 <b>Custom</b>(최근 화면은 <b>Advanced</b>)을 고르면 Title · Lyrics · Styles · Exclude Styles 칸이 펼쳐져요.
          </li>
          <li>
            <b>3</b> ③에서 복사·저장한 <b>제목</b> · <b>가사</b> · <b>스타일 프롬프트</b>(와 제외 스타일)를 그 칸들에 붙여넣고{" "}
            <b>Create</b>를 누르면 끝!
          </li>
        </ol>
        <p className="sph-suno-safe" data-sph="suno-safe">
          🔒 K-AI MUSIC은 수노(Suno) 비밀번호를 받지 않아요 — 새 탭에서 본인 아이디로 직접 로그인하면 됩니다.
        </p>
      </section>

      <div className="sph-guide mt-3">
        <p>
          🎵 수노에서 노래가 완성되면 <b>WAV(또는 MP3)</b>로 받아 <b>스튜디오 1단계 곡 올리기</b>에 넣어 주세요 — K-AI MUSIC AI 믹싱·마스터링과 차트
          등록까지 이어집니다.
        </p>
        {onGoStep1 ? (
          <button type="button" className="sph-gobtn" data-sph="go-studio" onClick={onGoStep1}>
            ↓ 스튜디오 1단계 곡 올리기로
          </button>
        ) : null}
      </div>
    </Card>
  );
}
