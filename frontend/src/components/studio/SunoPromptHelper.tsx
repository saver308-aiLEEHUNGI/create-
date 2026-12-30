"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { LinkedAppLinks } from "@/components/LinkedAppLinks";
import { useSession } from "@/components/SessionProvider";
import { apiFetch, ApiClientError, errorMessage } from "@/lib/client-api";
import { buildLyricResult, LYRIC_THEMES, type LyricLang, type LyricDraftResult, type LyricMoodId } from "./suno-lyrics";
import {
  buildExternalSunoPrompt,
  EXTERNAL_PROMPT_BUTTON_LABEL,
  EXTERNAL_PROMPT_TITLE_MAX,
  normalizeExternalTitle,
} from "./suno-external-prompt";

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

const TEMPO_EN: Record<TempoId, string> = {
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

function buildPrompt(
  genre: GenreDef,
  mood: Option<MoodId>,
  vocal: Option<VocalId>,
  tempo: TempoId,
  cleanMix: boolean,
  lang: "ko" | "en",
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
  if (!isInstrumental) styleParts.push(lang === "en" ? "sung in English" : "sung in Korean");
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
const KEEP_LYRICS_NOTICE =
  "고친/AI 가사를 유지 중이에요. 예시 가사로 바꾸려면 [↩️ 예시로 되돌리기]를 누르세요.";

type CopyKey = "style" | "exclude" | "structure" | "lyrics" | "lyricstags" | "external";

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
  const isEdited = hasLyricsBox && editedText !== null && editedText !== baseLyricsText;
  /* 고친 가사 · AI 가사 보존 상태 — 장르·분위기·주제 칩을 눌러도 가사 칸을 덮어쓰지 않는다 */
  const isProtected = isAiLyrics || isEdited;
  /* ✨ AI 맞춤 프롬프트 — POST /api/lyrics 응답의 style_prompt 가 있으면 기본 템플릿 대신 스타일 프롬프트 칸에 즉시 반영한다.
     [↩️ 예시로 되돌리기]로 aiLyrics 가 해제되면 기본 템플릿(result.stylePrompt)으로 돌아간다. */
  const aiStylePrompt = aiLyrics?.stylePrompt?.trim() ?? "";
  const hasAiStylePrompt = aiStylePrompt.length > 0;
  const effectiveStylePrompt = hasAiStylePrompt ? aiStylePrompt : result.stylePrompt;

  const styleSummaryEn = useMemo(() => {
    const parts = genre.style.split(",").map((s) => s.trim());
    const head = parts[0];
    const rest = parts.slice(1, 3).join(", ");
    const m = mood.en
      .split(",")
      .slice(0, 2)
      .map((s) => s.trim())
      .join(", ");
    const isInstrumental = vocal.id === "instrumental";
    const v = isInstrumental ? vocal.en : `${vocal.en.split(",")[0].trim()}, front-and-center vocal, clear diction, close-mic`;
    const langTag = isInstrumental ? "" : lang === "en" ? "sung in English, " : "sung in Korean, ";
    const tempoPart = tempo !== "genre" ? `, ${TEMPO_EN[tempo]}` : "";
    return `${langTag}${head}, ~${result.bpm} BPM, ${v}, ${rest}, ${m}${tempoPart}`;
  }, [genre, mood, vocal, tempo, result.bpm, lang]);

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

  const storyLabel = aiLyrics
    ? `✨ ${aiLyrics.title || (story.trim().length > 40 ? `${story.trim().slice(0, 40)}…` : story.trim())}`
    : draft
      ? lyricResult && lyricResult.matchedPreset
        ? lyricResult.themeLabel
        : draft.story.length > 40
          ? `${draft.story.slice(0, 40)}…`
          : draft.story
      : "";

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
    if (canUseAi && autoSave) void saveNoteToRoom({ lyricsText: text, auto: true });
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
      title: "🎼 Suno Style Prompt (영문)",
      hint: hasAiStylePrompt
        ? `${aiLyrics?.providerUsed ? `${PROVIDER_LABEL[aiLyrics.providerUsed]}가 ` : "AI가 "}이 곡의 장르·분위기·줄거리에 맞춰 만든 맞춤 프롬프트예요 · [↩️ 예시로 되돌리기]를 누르면 기본 프롬프트로 돌아가요`
        : "Suno ‘Style of Music’ 칸에 붙여넣기",
      text: effectiveStylePrompt,
      render: <p className="sph-out-text">{effectiveStylePrompt}</p>,
    },
    {
      key: "exclude",
      title: "🚫 Exclude Styles (피해야 할 태그)",
      hint: "Suno ‘Exclude Styles’ 칸에 붙여넣기",
      text: result.excludePrompt,
      render: <p className="sph-out-text">{result.excludePrompt}</p>,
    },
    {
      key: "structure",
      title: "📝 가사 구조 태그 템플릿",
      hint: "Suno 가사(Lyrics) 칸에 넣고 구간마다 가사를 채우세요",
      text: result.structureTemplate,
      render: (
        <ul className="sph-struct-list">
          {genre.sections.map((s, i) => (
            <li key={`${s.tag}-${i}`}>
              <code>{s.tag}</code>
              <span>{s.desc}</span>
            </li>
          ))}
        </ul>
      ),
    },
  ];

  return (
    <Card className="sph">
      <div id="suno-prompt-helper" className="scroll-mt-24" />
      <SectionTitle
        title="🎹 Suno용 프롬프트 도우미"
        right={
          <button type="button" className="sph-close" onClick={onGoStep1}>
            ↓ 1단계 곡 올리기로
          </button>
        }
      />
      <p className="mt-1.5 text-[0.78rem] leading-relaxed text-muted">
        장르를 고르면 히트형 표준 프롬프트(뼈대)가 채워져요. <b className="text-ink">분위기·감정 16종</b>과 <b className="text-ink">주제·줄거리 예시 20종</b> 중에서 고르거나 직접 쓰고 붙여넣은 뒤{" "}
        <b className="text-ink">노래 제목(선택)</b>을 적으면 스타일 요약과 시적 완편 가사까지 바로 만들어 드려요. 로그인하면 <b className="text-ink">Claude · ChatGPT</b>로 가사뿐만 아니라 곡에 맞는{" "}
        <b className="text-ink">Suno 스타일 프롬프트</b>도 함께 만들 수 있고, 구독 중인 Claude·ChatGPT에 붙여넣을 요청문도 1탭으로 복사할 수 있어요.
      </p>

      {/* ① 장르 */}
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <b className="text-[0.84rem]">1️⃣ 장르 표준 뼈대 <span className="text-muted">(13종)</span></b>
          <span className="text-[0.68rem] text-muted">장르를 바꾸면 뼈대와 추천 분위기·보컬이 함께 바뀌어요</span>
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

      {/* ② 분위기/감정 */}
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <b className="text-[0.84rem]">
            2️⃣ 가사에 맞는 분위기 · 감정 <span className="text-muted">({MOODS.length}종)</span>
          </b>
          <span className="text-[0.68rem] text-muted">가사의 감정을 하나 골라 주세요</span>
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

      {/* ③ 보컬 */}
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <b className="text-[0.84rem]">3️⃣ 보컬 스타일</b>
          <span className="text-[0.68rem] text-muted">‘연주곡’을 고르면 보컬 태그가 빠지고 피해야 할 태그에 보컬이 들어가요</span>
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

      {/* ④ 템포 */}
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <b className="text-[0.84rem]">4️⃣ 템포</b>
          <span className="text-[0.68rem] text-muted">지금 {genre.name} · 약 {result.bpm} BPM</span>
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

      {/* ⑤ 클린 믹스 */}
      <label className="sph-clean mt-3">
        <input type="checkbox" checked={cleanMix} onChange={(e) => setCleanMix(e.target.checked)} data-sph="clean-mix" />
        <span>
          <b>🎚️ 마스터링 친화 클린 믹스</b>
          <small>
            켜면 Suno 결과물이 덜 뭉개지고 깨지지 않게 ‘clean mix·headroom’ 태그와 피해야 할 태그를 더해요. (권장 · 기본 ON)
          </small>
        </span>
      </label>

      {/* ⑥ 주제 · 줄거리 → 시적 가사 */}
      <div className="mt-3">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
          <b className="text-[0.84rem]">
            6️⃣ 주제 · 줄거리 <span className="text-muted">(예시 {LYRIC_THEMES.length}종 · 자유 입력·붙여넣기)</span>
          </b>
          <span className="text-[0.68rem] text-muted">예시를 누르면 스타일 요약과 완편 가사가 바로 만들어져요 · 얼마든지 고쳐 써도 돼요</span>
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
              setSongTitle(e.target.value.slice(0, EXTERNAL_PROMPT_TITLE_MAX));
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
          <div className="sph-story-actions">
            <div className="sph-chips" role="group" aria-label="가사 언어 선택">
              <button
                type="button"
                aria-pressed={lang === "ko"}
                data-sph="lang-ko"
                className={`sph-chip ${lang === "ko" ? "on" : ""}`}
                onClick={() => pickLang("ko")}
              >
                🇰🇷 한국어
              </button>
              <button
                type="button"
                aria-pressed={lang === "en"}
                data-sph="lang-en"
                className={`sph-chip ${lang === "en" ? "on" : ""}`}
                onClick={() => pickLang("en")}
              >
                🇬🇧 English
              </button>
            </div>
            <button type="button" className="sph-lyric-gen" data-sph="generate-lyrics" onClick={generateLyricDraft}>
              📝 시적 가사 초안
            </button>
          </div>
          {storyHint ? (
            <p className="sph-hint-error" data-sph="story-hint">
              {storyHint}
            </p>
          ) : null}
        </div>

        {/* ✨ AI 맞춤 작사 — 로그인 회원 전용 (Free 월 5회 · Starter 월 50회 · Pro 월 150회 · 관리자 무제한) */}
        <div className="sph-ai-panel mt-2" data-sph="ai-panel">
          <p className="sph-ai-dual-notice" data-sph="ai-dual-notice">
            ✨ <b>Claude · ChatGPT</b>로 <b>가사뿐만 아니라</b> 곡에 맞는 <b>Suno 스타일 프롬프트</b>도 함께 만들 수 있어요
          </p>
          <div className="sph-provider-row">
            <span className="sph-provider-label">🎛️ 작사·프롬프트 엔진 선택</span>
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

        {/* 💬 외부 Claude · ChatGPT 복사용 요청문 — 서버 AI 한도(횟수)를 쓰지 않는다 */}
        <div className="sph-ext-panel mt-2" data-sph="ext-panel">
          <p className="sph-ext-notice">
            💬 <b>구독 중인 Claude · ChatGPT</b>에 그대로 붙여넣어 받고 싶다면 — 지금 고른 장르·분위기·보컬·템포·언어·제목·주제·줄거리를 정리한{" "}
            <b>Suno 요청문</b>을 1탭에 복사해요. <span className="sph-ext-free">이 서버의 AI 작사 횟수는 쓰지 않아요</span>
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
                      <span className="sph-badge">{lang === "ko" ? "한국어" : "English"}</span>
                      {aiLyrics.title ? <span className="sph-ai-title">《{aiLyrics.title}》</span> : null}
                      <span className="sph-count" data-sph="lyrics-count">
                        글자 수 {editedLyrics.length} / 3000
                      </span>
                    </>
                  ) : lyricResult ? (
                    <>
                      📝 시적 가사 초안{" "}
                      <span className="sph-badge">
                        {lyricResult.themeEmoji} {lyricResult.matchedPreset ? lyricResult.themeLabel : "자유 줄거리"}
                      </span>
                      <span className="sph-badge">{lyricResult.lang === "ko" ? "한국어" : "English"}</span>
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
                    ? "Suno ‘Lyrics’ 칸에 붙여넣으세요 · 내가 원하는 대로 아래 칸에서 바로 고쳐도 돼요"
                    : lyricResult?.isInstrumental
                      ? "연주곡 모드에서는 가사 대신 연주곡 구조 가이드를 보여줘요"
                      : "Suno ‘Lyrics’ 칸에 붙여넣으세요 · 아래 칸에서 단어·문장을 바로 고쳐도 돼요"}
                </div>
              </div>
              <div className="sph-lyric-btns">
                {aiLyrics || (lyricResult && !lyricResult.isInstrumental) ? (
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
                <button
                  type="button"
                  className={`sph-copy ${copied === "lyrics" ? "copied" : ""}`}
                  data-sph="copy-lyrics"
                  onClick={() =>
                    copyLyricsWithAutoSave(lyricResult?.isInstrumental ? lyricResult.fullText : editedLyrics)
                  }
                  aria-label={lyricResult?.isInstrumental ? "연주곡 가이드 전체 복사" : "가사 전체 복사"}
                >
                  {copied === "lyrics"
                    ? "✅ 복사됨!"
                    : lyricResult?.isInstrumental
                      ? "📋 가이드 전체 복사"
                      : "📋 가사 전체 복사"}
                </button>
                <button
                  type="button"
                  className="sph-suno-open"
                  data-sph="copy-open-suno"
                  onClick={() =>
                    copyLyricsWithAutoSave(lyricResult?.isInstrumental ? lyricResult.fullText : editedLyrics, true)
                  }
                  aria-label="가사 복사 후 Suno 새 탭 열기"
                >
                  🎵 가사 복사 &amp; Suno 열기 ↗
                </button>
                {lyricResult?.isInstrumental ? null : (
                  <LinkedAppLinks
                    lyrics={hasLyricsBox ? editedLyrics : ""}
                    className="sph-copy sph-copy-linked"
                    testPrefix="sph"
                  />
                )}
                <button
                  type="button"
                  className={`sph-copy sph-copy-ghost ${copied === "lyricstags" ? "copied" : ""}`}
                  data-sph="copy-lyric-tags"
                  onClick={() =>
                    void handleCopy(
                      "lyricstags",
                      aiLyrics ? (editedLyrics.match(/^\[[^\]]+\]$/gm) ?? []).join("\n") : (lyricResult?.tagsText ?? ""),
                    )
                  }
                  aria-label="구조 태그만 복사"
                >
                  {copied === "lyricstags" ? "✅ 복사됨!" : "📋 구조 태그만 복사"}
                </button>
              </div>
            </div>

            {/* 스타일 프롬프트 요약 */}
            <div className="sph-style-summary" data-sph="style-summary">
              <div className="sph-summary-title">
                🎼 스타일 프롬프트 요약
                {hasAiStylePrompt ? (
                  <span className="sph-badge sph-badge-ai" data-sph="summary-ai-badge">
                    ✨ AI 맞춤 프롬프트 적용 중
                  </span>
                ) : null}
              </div>
              <div className="sph-summary-pills">
                <span>
                  {genre.emoji} {genre.name}
                </span>
                <span>
                  {mood.emoji} {mood.label}
                </span>
                <span>
                  {vocal.emoji} {vocal.label}
                </span>
                <span>
                  ⏱ ~{result.bpm} BPM · {TEMPO_LABEL[tempo]}
                </span>
                <span>{lang === "ko" ? "🇰🇷 한국어 가사" : "🇬🇧 English lyrics"}</span>
                <span>📖 {storyLabel}</span>
              </div>
              <p className="sph-summary-en" data-sph="style-summary-en">
                {styleSummaryEn}
              </p>
              {hasAiStylePrompt ? (
                <p className="sph-summary-ai-note" data-sph="style-ai-note">
                  ✨ 아래 <b>🎼 Suno Style Prompt</b> 칸에는 AI가 이 곡의 장르·분위기·줄거리에 맞춰 만든 맞춤 프롬프트가 적용돼 있어요.
                </p>
              ) : null}
            </div>

            {/* 💾 곡 제목 입력 + 내 방 보관함에 날짜별 저장 */}
            <div className="sph-save-row" data-sph="save-row">
              <label className="sph-title-label">
                <span>곡 제목</span>
                <input
                  className="sph-title-input"
                  data-sph="note-title"
                  value={noteTitle}
                  maxLength={120}
                  placeholder="곡 제목 (AI 작사 시 자동 입력 · 직접 수정 가능)"
                  onChange={(e) => {
                    setNoteTitle(e.target.value);
                    if (saveMsg) setSaveMsg(null);
                    if (saveError) setSaveError(null);
                  }}
                />
              </label>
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
            </div>
            <label className="sph-autosave" data-sph="autosave-row">
              <input
                type="checkbox"
                checked={autoSave}
                onChange={(e) => changeAutoSave(e.target.checked)}
                data-sph="autosave-toggle"
              />
              <span>
                <b>복사 · Suno 열기 시 자동 저장</b>
                <small>
                  {autoSave
                    ? "켜짐 — 복사만 해도 내 방에 자동 저장돼요"
                    : "꺼짐 — [💾 내 방에 저장]을 눌러야 저장돼요"}
                </small>
              </span>
            </label>
            <p className="sph-save-guide" data-sph="save-guide">
              💾 곡 제목을 확인하고 <b>[💾 내 방에 저장]</b>을 누르면 보관함에 날짜별로 저장돼요 ·{" "}
              <b>복사 또는 Suno 열기 시에도 자동 저장됩니다</b> (로그인 회원 · 아래 체크박스로 끄고 켤 수 있어요)
            </p>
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
                          🎼 아래 Suno Style Prompt 칸에 이 곡에 맞는 맞춤 스타일 프롬프트를 함께 만들었어요
                        </span>
                      ) : null}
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
                    aria-label={aiLyrics ? "AI가 만든 맞춤 가사 (편집 가능)" : "생성된 시적 가사 (편집 가능)"}
                    value={editedLyrics}
                    spellCheck={false}
                    onChange={(event) => handleLyricsTextChange(event.target.value)}
                  />
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {/* ============ 출력 3종 ============ */}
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
              <button
                type="button"
                className={`sph-copy ${copied === o.key ? "copied" : ""}`}
                data-sph={`copy-${o.key}`}
                onClick={() => void handleCopy(o.key, o.text)}
                aria-label={`${o.title} 복사`}
              >
                {copied === o.key ? "✅ 복사됨!" : "📋 복사"}
              </button>
            </div>
            <div className="sph-outbody">{o.render}</div>
          </section>
        ))}
      </div>

      <div className="sph-guide mt-3">
        <p>
          Suno에서 곡을 만든 뒤 WAV(또는 MP3)로 받아 아래 <b>1단계 곡 올리기</b>에 넣으면 K-AI MUSIC 스튜디오 마스터링과 차트
          등록까지 한 번에 진행됩니다.
        </p>
        {onGoStep1 ? (
          <button type="button" className="sph-gobtn" onClick={onGoStep1}>
            ↓ 1단계 곡 올리기로 이동
          </button>
        ) : null}
      </div>
    </Card>
  );
}
