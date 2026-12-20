"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { useSession } from "@/components/SessionProvider";
import { apiFetch, ApiClientError, errorMessage } from "@/lib/client-api";
import { buildLyricResult, LYRIC_THEMES, type LyricLang } from "./suno-lyrics";

/* ================================================================== */
/*  🎹 Suno용 프롬프트 도우미                                           */
/*  장르별 히트형 표준 프롬프트(뼈대) 위에 가사에 맞는 분위기·보컬·      */
/*  템포를 얹어 Suno용 Style / Exclude / 가사 구조 템플릿을 즉시 조합    */
/* ================================================================== */

type MoodId = "heartbreak" | "love" | "hope" | "party" | "dreamy" | "epic";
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
  { id: "dreamy", emoji: "🌙", label: "몽환 · 밤", en: "dreamy, nocturnal, atmospheric, hazy and ethereal mood" },
  { id: "epic", emoji: "🎬", label: "웅장 · 시네마틱", en: "epic, cinematic, grand and dramatic, orchestral scale" },
];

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

type CopyKey = "style" | "exclude" | "structure" | "lyrics" | "lyricstags";

interface LyricsUsage {
  month: string;
  used: number;
  limit: number | null;
  unlimited: boolean;
  remaining: number | null;
  plan: "free" | "starter" | "pro" | "admin";
}

interface AiLyricsState {
  title: string;
  text: string;
  key: string;
}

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
  const [lang, setLang] = useState<LyricLang>("ko");
  const [draft, setDraft] = useState<{ story: string; seed: number } | null>(null);
  const [storyHint, setStoryHint] = useState<string | null>(null);
  const [edited, setEdited] = useState<{ key: string; text: string } | null>(null);
  const [copied, setCopied] = useState<CopyKey | null>(null);
  /* ✨ AI 맞춤 작사 (로그인 회원 전용 · OpenAI gpt-4o-mini) */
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

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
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

  const lyricResult = useMemo(() => {
    /* AI 맞춤 작사 결과가 있으면 예시 가사 대신 AI 가사를 보여준다 */
    if (aiLyrics) return null;
    if (!draft) return null;
    return buildLyricResult({ story: draft.story, lang, genre, mood, vocalId: vocal.id, seed: draft.seed });
  }, [aiLyrics, draft, lang, genre, mood, vocal.id]);

  /* 편집용 가사 textarea 값 — 새로 생성(예시 칩·다시 쓰기·AI 작사·언어/장르/분위기 변경)되면 새 가사로 다시 채운다 */
  const lyricKey = lyricResult
    ? `${draft?.story ?? ""}|${draft?.seed ?? 0}|${lang}|${genre.id}|${mood.id}|${vocal.id}`
    : "";
  const activeKey = aiLyrics ? `ai:${aiLyrics.key}` : lyricKey;
  const hasLyricsBox = Boolean(aiLyrics || lyricResult);
  const baseLyricsText = aiLyrics ? aiLyrics.text : lyricResult ? lyricResult.fullText : "";
  const editedLyrics = hasLyricsBox ? (edited && edited.key === activeKey ? edited.text : baseLyricsText) : "";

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

  const storyLabel = aiLyrics
    ? `✨ ${aiLyrics.title || (story.trim().length > 40 ? `${story.trim().slice(0, 40)}…` : story.trim())}`
    : draft
      ? lyricResult && lyricResult.matchedPreset
        ? lyricResult.themeLabel
        : draft.story.length > 40
          ? `${draft.story.slice(0, 40)}…`
          : draft.story
      : "";

  function pickGenre(next: GenreDef) {
    setGenreId(next.id);
    setMoodId(next.defaultMood);
    setVocalId(next.defaultVocal);
    setTempo("genre");
  }

  function pickLyricTheme(theme: (typeof LYRIC_THEMES)[number]) {
    setStory(theme.story);
    setDraft({ story: theme.story, seed: 0 });
    setAiLyrics(null);
    setAiError(null);
    setSaveMsg(null);
    setSaveError(null);
    setStoryHint(null);
  }

  function generateLyricDraft() {
    const text = story.trim();
    if (!text) {
      setStoryHint("주제나 줄거리를 먼저 입력하거나 예시 주제를 눌러 주세요.");
      return;
    }
    setStoryHint(null);
    setAiLyrics(null);
    setAiError(null);
    setSaveMsg(null);
    setSaveError(null);
    setDraft({ story: text, seed: 0 });
  }

  function rewriteLyrics() {
    setDraft((d) => (d ? { ...d, seed: d.seed + 1 } : d));
  }

  /* ✨ AI 맞춤 작사 — POST /api/lyrics (로그인 회원 전용 · 월 한도 차감) */
  async function generateAiLyrics() {
    setAiError(null);
    if (!userId || demo) {
      setAiError("✨ AI 맞춤 작사는 로그인 회원 전용입니다. 로그인 후 이용해 주세요. (Free 월 2회 · Starter 월 30회 · Pro 월 80회)");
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
      const data = await apiFetch<{ ok: true; title: string; lyrics: string; usage: LyricsUsage }>("/api/lyrics", {
        method: "POST",
        body: JSON.stringify({
          genre: genre.name,
          moods: [mood.label],
          vocal: vocal.label,
          tempo: TEMPO_LABEL[tempo],
          story: text,
          lang,
          cleanMix,
        }),
      });
      setUsage(data.usage);
      setAiLyrics({ title: data.title, text: data.lyrics, key: `${Date.now()}` });
      setNoteTitle(data.title);
      setEdited(null);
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

  /* 🎵 가사 복사(선택: Suno 새 탭 열기) — 클릭 즉시 복사하고, 로그인 회원(데모 제외)이면
     별도 저장 클릭 없이 내 방 보관함에 자동 저장한다. 팝업 차단을 피하려고 window.open은
     클릭 즉시 동기로 실행한다. */
  function copyLyricsWithAutoSave(text: string, openSuno = false) {
    if (openSuno) window.open("https://suno.com/create", "_blank", "noopener,noreferrer");
    void handleCopy("lyrics", text);
    if (canUseAi) void saveNoteToRoom({ lyricsText: text, auto: true });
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
    const finalTitle = (noteTitle.trim() || aiLyrics?.title || `${genre.name} 가사`).slice(0, 120);
    const signature = `${finalTitle}|${lyricsText}|${result.stylePrompt}|${result.excludePrompt}`;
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
          stylePrompt: result.stylePrompt,
          excludeStyles: result.excludePrompt,
          genre: genre.name,
          mood: mood.label,
          source: aiLyrics ? "ai" : "template",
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
      hint: "Suno ‘Style of Music’ 칸에 붙여넣기",
      text: result.stylePrompt,
      render: <p className="sph-out-text">{result.stylePrompt}</p>,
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
        장르를 고르면 히트형 표준 프롬프트(뼈대)가 채워져요. <b className="text-ink">분위기·보컬·템포</b>를 고르고 <b className="text-ink">주제·줄거리</b>를
        입력하면 스타일 요약과 시적 완편 가사까지 바로 만들어 드려요.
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
          <b className="text-[0.84rem]">2️⃣ 가사에 맞는 분위기 · 감정</b>
          <span className="text-[0.68rem] text-muted">가사의 감정을 하나 골라 주세요</span>
        </div>
        <div className="sph-chips" role="group" aria-label="분위기·감정 선택">
          {MOODS.map((m) => {
            const on = m.id === mood.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={on}
                data-sph={`mood-${m.id}`}
                className={`sph-chip ${on ? "on" : ""}`}
                onClick={() => setMoodId(m.id)}
              >
                <span aria-hidden="true">{m.emoji}</span> {m.label}
              </button>
            );
          })}
        </div>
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
                onClick={() => setVocalId(v.id)}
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
            6️⃣ 주제 · 줄거리 <span className="text-muted">(예시 7종 · 자유 입력)</span>
          </b>
          <span className="text-[0.68rem] text-muted">예시를 누르면 스타일 요약과 완편 가사가 바로 만들어져요</span>
        </div>
        <div className="sph-chips" role="group" aria-label="주제·줄거리 예시">
          {LYRIC_THEMES.map((t) => {
            const on = !!lyricResult && lyricResult.matchedPreset && lyricResult.themeId === t.id;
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

        <div className="sph-story-row mt-2">
          <textarea
            className="sph-story"
            data-sph="story-input"
            value={story}
            rows={2}
            placeholder="주제·줄거리·키워드를 자유롭게 적어 보세요. 예) 비 오는 밤 이별 / 새벽 바다를 달리는 자유 / 어머니의 손길"
            aria-label="주제·줄거리 입력"
            onChange={(e) => {
              setStory(e.target.value);
              if (storyHint) setStoryHint(null);
            }}
          />
          <div className="sph-story-actions">
            <div className="sph-chips" role="group" aria-label="가사 언어 선택">
              <button
                type="button"
                aria-pressed={lang === "ko"}
                data-sph="lang-ko"
                className={`sph-chip ${lang === "ko" ? "on" : ""}`}
                onClick={() => setLang("ko")}
              >
                🇰🇷 한국어
              </button>
              <button
                type="button"
                aria-pressed={lang === "en"}
                data-sph="lang-en"
                className={`sph-chip ${lang === "en" ? "on" : ""}`}
                onClick={() => setLang("en")}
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

        {/* ✨ AI 맞춤 작사 — 로그인 회원 전용 (Free 월 2회 · Starter 월 30회 · Pro 월 80회 · 관리자 무제한) */}
        <div className="sph-ai-panel mt-2" data-sph="ai-panel">
          <div className="sph-ai-actions">
            <button
              type="button"
              className="sph-ai-gen"
              data-sph="ai-lyrics"
              disabled={aiBusy}
              onClick={() => {
                if (!canUseAi) {
                  setAiError(
                    "✨ AI 맞춤 작사는 로그인 회원 전용입니다. 로그인 후 이용해 주세요. (Free 월 2회 · Starter 월 30회 · Pro 월 80회)",
                  );
                  return;
                }
                void generateAiLyrics();
              }}
            >
              {aiBusy ? "✨ AI가 새 가사를 짓는 중…" : "✨ AI 맞춤 작사 (나만의 새 가사)"}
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
              🔐 AI 맞춤 작사는 <b>로그인 회원만</b> 이용할 수 있어요. 로그인하면 예시 가사와 겹치지 않는 <b>나만의 새 가사</b>를
              만들어 드려요. (Free 월 2회 · Starter 월 30회 · Pro 월 80회 · 관리자 무제한)
            </p>
          ) : null}
          {aiError ? (
            <p className="sph-hint-error" data-sph="ai-error" role="alert">
              {aiError}
            </p>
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
                      <span className="sph-badge sph-badge-ai">AI 창작</span>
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
                    onClick={() => (aiLyrics ? void generateAiLyrics() : rewriteLyrics())}
                  >
                    {aiLyrics && aiBusy ? "✨ AI가 다시 쓰는 중…" : "🎲 다른 표현으로 다시 쓰기"}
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
              <div className="sph-summary-title">🎼 스타일 프롬프트 요약</div>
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
            <p className="sph-save-guide" data-sph="save-guide">
              💾 곡 제목을 확인하고 <b>[💾 내 방에 저장]</b>을 누르면 보관함에 날짜별로 저장돼요 ·{" "}
              <b>복사 또는 Suno 열기 시에도 자동 저장됩니다</b> (로그인 회원)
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
                      ✨ AI가 새로 창작한 나만의 맞춤 가사입니다
                    </div>
                  ) : (
                    <div className="sph-example-warn" data-sph="example-warn" role="alert">
                      ⚠️ 예시 가사입니다 — 그대로 쓰면 다른 분과 겹칠 수 있으니 직접 고쳐 쓰거나 [✨ AI 맞춤 작사]로 나만의 새 가사를
                      만드세요
                    </div>
                  )}
                  <textarea
                    className="sph-lyric-editor"
                    data-sph="lyrics-text"
                    aria-label={aiLyrics ? "AI가 만든 맞춤 가사 (편집 가능)" : "생성된 시적 가사 (편집 가능)"}
                    value={editedLyrics}
                    spellCheck={false}
                    onChange={(event) => setEdited({ key: activeKey, text: event.target.value })}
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
                    <span
                      className={`sph-count ${
                        result.stylePrompt.length >= 250 && result.stylePrompt.length <= 450 ? "ok" : "over"
                      }`}
                      data-sph="style-count"
                    >
                      글자 수 {result.stylePrompt.length} / 1000 (권장 250~450자)
                    </span>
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
