/* ================================================================== */
/*  ✍️ Suno 시적 가사 · 줄거리 생성기                                   */
/*  주제/줄거리 + 장르 + 분위기에 맞춰 시적 은유와 여운이 담긴          */
/*  완편 가사를 조합한다. (한국어 / English 완편 뱅크, 다시 쓰기 시     */
/*  조합 변경 · 日本語·Français·हिन्दी·中文·Español 은 구조 템플릿)      */
/* ================================================================== */

export type LyricLang = "ko" | "en" | "ja" | "fr" | "hi" | "zh" | "es";
/** 완편 가사 뱅크(20주제 × 16분위기)가 준비된 핵심 2개 언어 */
export type LyricBankLang = "ko" | "en";
/** 구조 템플릿으로 안내하는 5개 언어 */
export type LyricTemplateLang = Exclude<LyricLang, LyricBankLang>;

export const LYRIC_LANG_IDS: LyricLang[] = ["ko", "en", "ja", "fr", "hi", "zh", "es"];

export interface LyricLangMeta {
  id: LyricLang;
  /** 국기 이모지 */
  flag: string;
  /** 한국어 이름 (예: 일본어) */
  label: string;
  /** 원어 표기 (예: 日本語) */
  nativeLabel: string;
  /** UI 칩 표기 (국기 + 원어) */
  chipLabel: string;
  /** Suno Style Prompt 맨 앞에 붙는 영문 언어 태그 */
  sunoLanguageHint: string;
  /** Suno Style Prompt 에 함께 붙는 영문 보컬 언어 힌트 (ko/en 은 기존 문구 유지 위해 null) */
  vocalTag: string | null;
  /** 작사 팁 — 표현·운율 */
  poeticNote: string;
  /** 작사 팁 — 한 줄 음절·호흡 가이드 */
  syllableGuide: string;
}

/** 7개국어 메타데이터 — UI 칩 · Style Prompt 언어 태그 · AI 작사 지시 · 외부 요청문의 기준 */
export const LYRIC_LANGS: LyricLangMeta[] = [
  {
    id: "ko",
    flag: "🇰🇷",
    label: "한국어",
    nativeLabel: "한국어",
    chipLabel: "🇰🇷 한국어",
    sunoLanguageHint: "sung in Korean",
    vocalTag: null,
    syllableGuide: "한 줄 8~12음절, 숨 쉬기 좋은 짧은 문장, 받침이 겹치는 어려운 단어는 피하기",
    poeticNote: "시적 은유와 여운을 살리고 숫자·약어는 한글로 풀어 쓰기(예: 2026 → 이천이십육), 억지로 영어를 섞지 않기",
  },
  {
    id: "en",
    flag: "🇬🇧",
    label: "영어",
    nativeLabel: "English",
    chipLabel: "🇬🇧 English",
    sunoLanguageHint: "sung in English",
    vocalTag: null,
    syllableGuide: "한 줄 6~10음절, 숨 쉬기 좋은 짧고 자연스러운 영어 문장, 한국어 섞지 않기",
    poeticNote: "일상 어휘와 또렷한 이미지, 기억하기 쉬운 반복 후렴",
  },
  {
    id: "ja",
    flag: "🇯🇵",
    label: "일본어",
    nativeLabel: "日本語",
    chipLabel: "🇯🇵 日本語",
    sunoLanguageHint: "sung in Japanese",
    vocalTag: "Japanese vocals",
    syllableGuide: "한 줄 10~14모라(ひらがな 기준), 5·7·5 리듬감, 같은 모음 라임(母音韻)",
    poeticNote: "계절어·장면 중심의 간결한 여운, 常体(だ·だよ)가 노래에 자연스럽고 한국어·영어를 섞지 않기",
  },
  {
    id: "fr",
    flag: "🇫🇷",
    label: "프랑스어",
    nativeLabel: "Français",
    chipLabel: "🇫🇷 Français",
    sunoLanguageHint: "sung in French",
    vocalTag: "French vocals",
    syllableGuide: "한 줄 8~12음절, 연음(liaison)과 무성 e(elision)를 자연스럽게, 같은 소리 라임(rime)",
    poeticNote: "샹송·파리지앵 감성의 시적 은유와 반복 후렴, 한국어·영어를 섞지 않기",
  },
  {
    id: "hi",
    flag: "🇮🇳",
    label: "힌디어",
    nativeLabel: "हिन्दी",
    chipLabel: "🇮🇳 हिन्दी",
    sunoLanguageHint: "sung in Hindi",
    vocalTag: "Hindi vocals",
    syllableGuide: "한 줄 8~12음절(데바나가리), 장음·단음 구분, 자연스러운 호흡과 반복 운(rhyme)",
    poeticNote: "데바나가리(देवनागरी) 원문 그대로, 반복 후렴(मुखड़ा)과 8행 두 벌(अंतरा) 구조, 한국어·영어를 섞지 않기",
  },
  {
    id: "zh",
    flag: "🇨🇳",
    label: "중국어",
    nativeLabel: "中文",
    chipLabel: "🇨🇳 中文",
    sunoLanguageHint: "sung in Mandarin Chinese",
    vocalTag: "Mandarin Chinese vocals",
    syllableGuide: "한 줄 7~12자(음절), 성조(四声) 흐름, 압운(押韵)",
    poeticNote: "간체자(简体中文)로 쓰고 대구·반복 후렴을 살리기, 한국어·영어를 섞지 않기",
  },
  {
    id: "es",
    flag: "🇪🇸",
    label: "스페인어",
    nativeLabel: "Español",
    chipLabel: "🇪🇸 Español",
    sunoLanguageHint: "sung in Spanish",
    vocalTag: "Spanish vocals",
    syllableGuide: "한 줄 8~12음절(sinalefa 연음 포함), 자연스러운 강세와 운(rhyme)",
    poeticNote: "유음·운율을 살린 열정적이거나 서정적인 시적 표현, 한국어·영어를 섞지 않기",
  },
];

const LANG_META_BY_ID: Record<LyricLang, LyricLangMeta> = LYRIC_LANGS.reduce(
  (acc, m) => {
    acc[m.id] = m;
    return acc;
  },
  {} as Record<LyricLang, LyricLangMeta>,
);

export function lyricLangMeta(lang: LyricLang): LyricLangMeta {
  return LANG_META_BY_ID[lang] ?? LANG_META_BY_ID.ko;
}

export function isCoreLyricLang(lang: LyricLang): lang is LyricBankLang {
  return lang === "ko" || lang === "en";
}

/** Suno Style Prompt 언어 태그 — ko/en 은 기존 문구 그대로(lead 만), 새 5개국어는 보컬 언어 힌트까지 */
export function lyricLangStyleTags(lang: LyricLang): { lead: string; vocal: string | null } {
  const m = lyricLangMeta(lang);
  return { lead: m.sunoLanguageHint, vocal: m.vocalTag };
}

/** AI 작사(/api/lyrics)에 넣는 언어별 지시 — 가사·제목은 선택 언어 원어, Style/Exclude 는 영문 유지 */
export function lyricLangGuide(lang: LyricLang): string[] {
  const m = lyricLangMeta(lang);
  const vocalHint = m.vocalTag ? `, "${m.vocalTag}"` : "";
  return [
    `- 가사·제목(title): 반드시 ${m.nativeLabel} 원어로만 쓰고 한국어·영어를 섞지 않습니다. (사용자가 제목을 주면 그 제목은 그대로 유지)`,
    `- 한 줄 음절·호흡: ${m.syllableGuide}`,
    `- 표현·운율: ${m.poeticNote}`,
    `- style_prompt(영문): 맨 앞에 "${m.sunoLanguageHint}"${vocalHint} 를 넣어 이 언어로 노래하게 합니다. style_prompt 와 제외 태그는 언어와 관계없이 항상 영문입니다.`,
  ];
}

/** 글자 수 제한으로 자를 때 서러게이트 쌍·결합 문자(데바나가리 मात्रा·한자 등)를 반쪽 내지 않는다 */
export function sliceGraphemes(text: string, max: number): string {
  if (max <= 0) return "";
  const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
  let out = "";
  let count = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (count >= max) break;
    out += segment;
    count += 1;
  }
  return out;
}

/** 구조 템플릿의 안내·예시 줄이 하나라도 남아 있으면 아직 완성 가사가 아니다 (Suno·보관함·숏폼으로 보내지 않는다) */
export function hasTemplateGuide(result: LyricDraftResult | null, text: string): boolean {
  if (!result?.isTemplate) return false;
  const guideLines = [...result.fullText.split("\n\n")[0].split("\n"), ...result.sections.flatMap((s) => s.lines)];
  return guideLines.some((l) => l.trim().length > 0 && text.includes(l.trim()));
}

/** AI 가사가 요청한 언어로 왔는지 문자 종류로 확인한다 (구간 태그 제외) */
export function lyricTextMatchesLang(lyrics: string, lang: LyricLang): boolean {
  const body = lyrics.replace(/^\s*\[[^\]]*\]/gm, "");
  const count = (re: RegExp) => (body.match(re) ?? []).length;
  const letters = count(/\p{L}/gu);
  if (!letters) return false;
  const hangul = count(/[\uac00-\ud7a3]/g) / letters;
  const kana = count(/[\u3040-\u30ff]/g) / letters;
  const han = count(/\p{Script=Han}/gu) / letters;
  const deva = count(/\p{Script=Devanagari}/gu) / letters;
  const latin = count(/\p{Script=Latin}/gu) / letters;
  // 영어 후렴·랩이 섞인 곡은 정상이다. 영어는 글자 수가 많이 세어지므로 기준을 낮게 두고, 아예 다른 언어로 온 답변만 거른다.
  if (lang === "ko") return hangul >= 0.05;
  if (hangul >= 0.3) return false;
  if (lang === "ja") return kana >= 0.05;
  if (lang === "zh") return han >= 0.05 && kana < 0.05;
  if (lang === "hi") return deva >= 0.05;
  return latin >= 0.5;
}

export type LyricMoodId =
  | "heartbreak"
  | "love"
  | "hope"
  | "party"
  | "dreamy"
  | "epic"
  | "longing"
  | "comfort"
  | "nostalgia"
  | "gratitude"
  | "anger"
  | "loneliness"
  | "healing"
  | "reunion"
  | "rebellion"
  | "mystery";

/** 분위기·감정 16종 id (SunoPromptHelper 의 MOODS 와 1:1 동기화) */
export const LYRIC_MOOD_IDS: LyricMoodId[] = [
  "heartbreak",
  "love",
  "hope",
  "party",
  "dreamy",
  "epic",
  "longing",
  "comfort",
  "nostalgia",
  "gratitude",
  "anger",
  "loneliness",
  "healing",
  "reunion",
  "rebellion",
  "mystery",
];

export interface LyricGenre {
  id: string;
  name: string;
  sections: { tag: string; desc: string }[];
}

export interface LyricMood {
  id: LyricMoodId;
  emoji: string;
  label: string;
}

export interface LyricSection {
  tag: string;
  lines: string[];
  desc?: string;
  tip?: string;
}

export interface LyricDraftResult {
  lang: LyricLang;
  isInstrumental: boolean;
  /** true = 완성 가사가 아니라 선택 장르의 구조 템플릿(섹션 태그 + 작사 가이드) — ja/fr/hi/zh/es */
  isTemplate: boolean;
  matchedPreset: boolean;
  themeId: string;
  themeEmoji: string;
  themeLabel: string;
  fullText: string;
  tagsText: string;
  sections: LyricSection[];
  customKeywords: string[];
}

interface LyricBank {
  intro: string[][];
  verse1: string[][];
  pre: string[][];
  chorus: string[][];
  verse2: string[][];
  bridge: string[][];
  finalExtra: string[][];
  outro: string[][];
}

interface LyricThemeDef {
  id: string;
  emoji: string;
  label: string;
  story: string;
  keywords: string[];
  instrument: Record<LyricBankLang, string>;
  ko: LyricBank;
  en: LyricBank;
}

/* ------------------------------------------------------------------ */
/*  주제 · 줄거리 예시 20종 (한국어 / English 시적 가사 2~3세트씩)      */
/* ------------------------------------------------------------------ */

export const LYRIC_THEMES: LyricThemeDef[] = [
  /* 1. 비 오는 밤 이별 */
  {
    id: "rain",
    emoji: "🌧️",
    label: "비 오는 밤 이별",
    story: "비 내리는 밤, 우산 없이 헤어진 두 사람의 마지막 인사",
    keywords: ["비 오", "비 내리", "빗소리", "빗방울", "우산", "이별", "헤어", "떠나", "밤", "rain", "goodbye", "farewell", "breakup"],
    instrument: { ko: "잔잔한 피아노와 첼로, 빗소리 앰비언스", en: "gentle piano, cello, and rain ambience" },
    ko: {
      intro: [
        ["창밖엔 또 비가 내리고", "그날의 기억이 번진다"],
        ["빗방울이 유리 위에 흩어져", "우리의 마지막 밤을 그린다"],
        ["유리창에 번지는 불빛", "빗소리가 밤을 적셔"],
      ],
      verse1: [
        [
          "우산 없이 걷던 그 밤길에서",
          "젖은 어깨로 너는 웃었지",
          "마지막 인사는 빗방울에 묻혀",
          "끝내 말하지 못했어",
        ],
        [
          "가로등 아래 보랏빛 그림자",
          "우리는 서로를 보지 못한 채",
          "우산 끝에 반짝이는 물방울",
          "이별보다 먼저 떨어졌어",
        ],
      ],
      pre: [
        ["돌아서는 네 뒷모습에", "빗소리만 길게 남아"],
        ["잡지 못한 손끝이", "빗속에 흩어져 가"],
        ["마지막 한마디도", "비에 젖어 흩어져"],
      ],
      chorus: [
        [
          "비 오는 밤 우리 이별했지",
          "삼키던 말이 비가 되어",
          "흘러 흘러 바다에 닿으면",
          "이 마음도 잠잠해질까",
        ],
        [
          "비야 그치지 마 이 밤을 적셔",
          "네가 떠난 자리 눈물이 고여",
          "우리가 함께 걷던 그 길 위에",
          "이별의 꽃이 피어나",
        ],
      ],
      verse2: [
        [
          "젖은 잎새 위로 흐르는 빗소리",
          "너의 목소리가 겹쳐 들려",
          "아무렇지 않은 척 웃어 보여도",
          "가슴 한쪽은 아직 장마야",
        ],
        [
          "우산을 접고 고개를 들면",
          "하늘은 회색빛으로 내려앉아",
          "네가 남기고 간 작은 온기마저",
          "빗물에 씻겨 사라져 가",
        ],
      ],
      bridge: [
        ["정작 아픈 건 이별이 아니라", "너의 이름을 부를 수 없는 밤"],
        ["시간이 지나면 잊혀진대도", "이 비가 그치지 않는 한 나는"],
        ["너의 우산은 아직", "내 방 한켠에 기대 있어"],
      ],
      finalExtra: [
        ["빗속에 번진 너의 이름", "가슴에 조용히 남아"],
        ["이 밤이 지나고 나면", "우린 다른 계절이 될까"],
        ["빗속을 걸어도", "너의 이름은 별처럼 남아"],
      ],
      outro: [
        ["비가 그치고 별이 뜨면", "너는 어디쯤일까"],
        ["젖은 발자국을 지우며", "나는 천천히 걸어간다"],
        ["창밖의 비가 멈추면", "첫 장을 넘겨야지"],
      ],
    },
    en: {
      intro: [
        ["Rain taps softly on the window", "And the night brings you back again"],
        ["Drops scatter across the glass", "Painting our last night in gray"],
        ["Streetlights blur across the glass", "The rain soaks through the night"],
      ],
      verse1: [
        [
          "On that night walk without an umbrella",
          "You smiled though your shoulders were soaked",
          "Our last goodbye dissolved in the rain",
          "Left unspoken, then scattered away",
        ],
        [
          "Under the streetlight, violet shadows",
          "We stood without looking at each other",
          "A single drop hung from your umbrella edge",
          "And fell before the farewell did",
        ],
      ],
      pre: [
        ["As you turned away", "Only the sound of rain followed me"],
        ["My fingers could not hold on", "And drifted away in the rain"],
        ["Even the last word", "Dissolves in the rain"],
      ],
      chorus: [
        [
          "On a rainy night we said goodbye",
          "Words unspoken fell like drops of rain",
          "If they flow and reach the sea",
          "Will this heart finally rest?",
        ],
        [
          "Rain, don't stop, soak this night for me",
          "Tears gather where you used to be",
          "On the road we walked together",
          "A flower of farewell blooms",
        ],
      ],
      verse2: [
        [
          "Rain drips down the wet leaves",
          "Your voice overlaps in every sound",
          "I pretend that I am okay and smile",
          "But one side of my heart is still a monsoon",
        ],
        [
          "I fold my umbrella and lift my head",
          "The sky sinks down in shades of gray",
          "Even the small warmth you left behind",
          "Is washed away by the rain",
        ],
      ],
      bridge: [
        ["What really hurts is not goodbye", "But a night I cannot call your name"],
        ["Even if they say time will erase it", "As long as this rain won't stop, I"],
        ["Your umbrella still leans", "In a corner of my room"],
      ],
      finalExtra: [
        ["Rain falls, you are gone, I am still here", "Waiting for the sky to clear"],
        ["When this night is over", "Will we become another season?"],
        ["Even walking through the rain", "Your name remains like a star"],
      ],
      outro: [
        ["When the rain stops and stars come out", "Where are you now?"],
        ["Erasing the wet footprints", "I walk on, slowly"],
        ["When the rain outside stops", "I will turn to the first page"],
      ],
    },
  },

  /* 2. 지친 하루의 위로 */
  {
    id: "comfort",
    emoji: "🫂",
    label: "지친 하루의 위로",
    story: "지친 하루 끝, 작은 위로 한 마디가 내일을 다시 살게 하는 이야기",
    keywords: ["지친", "지쳐", "위로", "하루", "수고", "힐링", "피곤", "괜찮", "comfort", "tired", "rest"],
    instrument: { ko: "따뜻한 피아노와 어쿠스틱 기타, 포근한 스트링 패드", en: "warm piano, acoustic guitar, and soft string pads" },
    ko: {
      intro: [
        ["하루의 끝 빛바랜 창가에", "작은 숨을 고른다"],
        ["저녁 노을이 조용히 내려앉아", "오늘의 너를 감싸 안아"],
        ["오늘 하루도 무사히", "네가 돌아왔으니"],
      ],
      verse1: [
        [
          "오늘도 구겨진 하루 속에서",
          "애쓴 만큼 지쳐 버린 너",
          "말없이 앉아 있는 것만으로도",
          "충분히 잘하고 있어",
        ],
        [
          "시린 바람에 흔들린 하루",
          "웃는 얼굴 뒤에 숨긴 눈물",
          "괜찮다는 말이 더 무거울 때",
          "내가 너를 안아 줄게",
        ],
      ],
      pre: [
        ["울고 싶은 날이면", "그냥 울어도 돼"],
        ["잠시 멈춰 서도", "늦지 않았어"],
        ["다 기대고 싶을 땐", "내 어깨를 빌려도 돼"],
      ],
      chorus: [
        [
          "괜찮아 오늘의 너는",
          "구름 뒤 달처럼 빛나고 있어",
          "한 걸음만 쉬어 가도",
          "별은 너를 위해 켜져 있어",
        ],
        [
          "수고했어 오늘 하루도",
          "넘어지고 다시 일어섰잖아",
          "어두운 밤이 길어도",
          "내일의 해는 다시 떠올라",
        ],
      ],
      verse2: [
        [
          "따뜻한 차 한 모금에",
          "얼어붙은 마음이 조금 녹아",
          "누군가의 작은 다정함이",
          "오늘을 바라보게 해",
        ],
        [
          "잘 살고 싶어 애쓰는 마음",
          "그 마음이 너를 빛나게 해",
          "지친 날에도 너는 밤하늘에",
          "작은 별 하나를 밝히고 있어",
        ],
      ],
      bridge: [
        ["네가 흘린 땀방울 하나하나", "꽃이 되어 피어나고 있어"],
        ["너를 응원하는 바람이 불어", "귓가에 조용히 속삭여"],
        ["별일 아닌 하루였어도", "너는 충분히 빛났어"],
      ],
      finalExtra: [
        ["오늘의 너에게 박수를 보내", "내일의 너도 빛날 거야"],
        ["고단한 하루 끝에", "내가 등불이 되어 줄게"],
        ["애쓴 너를 위해", "오늘 밤 별을 켤게"],
      ],
      outro: [
        ["잘 자, 오늘의 너", "내일은 더 환하게"],
        ["천천히 걸어도 좋아", "나는 여기 있을게"],
        ["불 꺼진 방에 앉아", "내일을 기대해 봐"],
      ],
    },
    en: {
      intro: [
        ["At the faded window at day's end", "I take a small breath"],
        ["The evening light softly settles", "And wraps around today's you"],
        ["Today too, safely", "You came home"],
      ],
      verse1: [
        [
          "Inside a crumpled, weary day",
          "You grew tired from all you gave",
          "Just sitting there in silence",
          "Is already more than enough",
        ],
        [
          "A day shaken by the cold wind",
          "Tears hidden behind a smiling face",
          "When saying I am okay feels heavier",
          "Let me hold you close",
        ],
      ],
      pre: [
        ["On days you want to cry", "It is okay to just let go"],
        ["Even if you stop for a while", "You are not late"],
        ["When you want to lean", "You can borrow my shoulder"],
      ],
      chorus: [
        [
          "It's okay, today's you",
          "Shines like the moon behind the clouds",
          "Even if you rest for just one step",
          "The stars are lit for you",
        ],
        [
          "You worked hard, today too",
          "You fell and stood up again",
          "Even when the dark night is long",
          "Tomorrow's sun will rise again",
        ],
      ],
      verse2: [
        [
          "One warm sip of tea",
          "Softens a frozen heart a little",
          "Somebody's small kindness",
          "Makes me want to face today",
        ],
        [
          "A heart that tries to live well",
          "That very heart makes you shine",
          "Even on weary days, in the night sky",
          "You are lighting a small star",
        ],
      ],
      bridge: [
        ["Every drop of sweat you shed", "Is blooming into a flower"],
        ["A wind of encouragement blows", "And whispers softly in your ear"],
        ["Even an ordinary day", "You shone enough"],
      ],
      finalExtra: [
        ["Give a round of applause for today's you", "Tomorrow's you will shine even more"],
        ["At the end of a tiring day", "I will be your lantern"],
        ["For all your effort", "I will light the stars tonight"],
      ],
      outro: [
        ["Good night, today's you", "Tomorrow will be brighter"],
        ["It is okay to walk slowly", "I will be here waiting"],
        ["Sit in the dim room", "And look forward to tomorrow"],
      ],
    },
  },

  /* 3. 청춘과 새로운 시작 */
  {
    id: "youth",
    emoji: "🌱",
    label: "청춘과 새로운 시작",
    story: "서툰 청춘, 두려움을 뒤로하고 첫발을 내딛는 새로운 시작",
    keywords: ["청춘", "새로운 시작", "새로운", "시작", "도전", "첫걸음", "첫발", "꿈", "열정", "스무 살", "youth", "start", "new beginning", "dream"],
    instrument: { ko: "경쾌한 드럼과 밝은 신스, 달리는 듯한 리듬", en: "bright drums and synths with a running pulse" },
    ko: {
      intro: [
        ["서툰 첫걸음 앞에서", "바람이 등을 밀어줘"],
        ["아직 먼 길 위에 서 있어", "가슴은 두근거려"],
        ["지도에 없던 길이라도", "발끝이 먼저 알아"],
      ],
      verse1: [
        [
          "빈 도화지 같은 새 아침에",
          "서툰 발걸음으로 길을 나서",
          "지도에도 없는 길이라 해도",
          "두렵지 않아 내가 걸어갈 테니",
        ],
        [
          "교복을 벗고 짐을 싸던 날",
          "눈물 젖은 뒤를 돌아보며",
          "약속했어 결코 멈추지 않기로",
          "빛나는 내일을 향해 달리기로",
        ],
      ],
      pre: [
        ["우리는 작은 날개를 달고", "하늘을 향해 날아갈 거야"],
        ["넘어져도 다시 일어나고", "다시 달리면 돼"],
        ["가슴이 뛰는 쪽으로", "그냥 걸어가면 돼"],
      ],
      chorus: [
        [
          "뜨거운 심장을 가슴에 품고",
          "우리는 지금 달려가고 있어",
          "두근거리는 설레는 이 길",
          "청춘은 바로 우리니까",
        ],
        [
          "날아올라 저 높은 하늘까지",
          "가벼운 마음으로 노래해",
          "눈부신 새벽이 오고 있어",
          "우리의 시작은 지금부터",
        ],
      ],
      verse2: [
        [
          "어른이라는 말이 무서워도",
          "첫걸음이 가장 어려운 걸 알아",
          "땀 흘려 밟은 이 거친 길이",
          "꽃길이 되어 돌아올 거야",
        ],
        [
          "스무 살의 밤은 짧고 별은 많아",
          "가방 속에 꿈을 가득 채워",
          "희미한 불빛 하나 믿으며",
          "우리는 어제와 작별했어",
        ],
      ],
      bridge: [
        ["후회투성이의 어제는 버리고", "찬란한 오늘을 노래하자"],
        ["누가 뭐라 해도 두렵지 않아", "우리가 함께라면"],
        ["우리의 계절은 이제 시작", "찬란한 봄처럼 터질 거야"],
      ],
      finalExtra: [
        ["두근두근 설레는 내일이", "우리를 기다리고 있어"],
        ["넘어질 땐 크게 웃고", "다시 달려가면 돼"],
        ["거침없이 달려가", "우리의 꿈은 멀지 않아"],
      ],
      outro: [
        ["새로운 시작은 지금이야", "우리는 빛나고 있어"],
        ["달려가자 저 별을 향해", "우리의 청춘은 영원히"],
        ["빛나는 오늘을 향해", "다시 손을 흔들며"],
      ],
    },
    en: {
      intro: [
        ["Before the clumsy first step", "The wind pushes at my back"],
        ["Standing at the start of a long road", "My heart is pounding loud"],
        ["Even a road not on the map", "My feet know it first"],
      ],
      verse1: [
        [
          "On a new morning like a blank page",
          "I step out on clumsy feet",
          "Even if this road is on no map",
          "I am not afraid, I will walk it myself",
        ],
        [
          "The day I took off my uniform and packed",
          "Looking back with tear-wet eyes",
          "I promised myself I would never stop",
          "I would run toward a shining tomorrow",
        ],
      ],
      pre: [
        ["We have grown small wings", "We are going to fly to the sky"],
        ["Even if we fall, we stand again", "We can just run again"],
        ["Just walk toward", "Whatever makes your heart beat"],
      ],
      chorus: [
        [
          "With a burning heart held in our chests",
          "We are running right now",
          "This fluttering, thrilling road",
          "Is youth, because it is us",
        ],
        [
          "Fly up to the high sky",
          "Sing with a light heart",
          "A dazzling dawn is coming",
          "Our beginning starts right now",
        ],
      ],
      verse2: [
        [
          "Even if the word adult scares me",
          "I know the first step is the hardest",
          "This rough road I walked with sweat",
          "Will come back as a path of flowers",
        ],
        [
          "Summer nights are short, stars are many",
          "My bag is full of nothing but dreams",
          "Trusting one faint light",
          "We said goodbye to yesterday",
        ],
      ],
      bridge: [
        ["Leave behind a yesterday full of regret", "Let us sing this radiant today"],
        ["Whatever they say, I am not afraid", "As long as we are together"],
        ["Our season is just beginning", "It will burst like a brilliant spring"],
      ],
      finalExtra: [
        ["A fluttering tomorrow", "Is waiting for us"],
        ["When we fall, laugh out loud", "And just run again"],
        ["Run without hesitation", "Our dreams are not far"],
      ],
      outro: [
        ["A new beginning is now", "We are shining"],
        ["Run toward that star", "Our youth is forever"],
        ["Toward this shining today", "Waving my hand again"],
      ],
    },
  },

  /* 4. 고향·어머니 그리움 */
  {
    id: "hometown",
    emoji: "🏡",
    label: "고향·어머니 그리움",
    story: "멀리 떠나온 고향, 어머니의 따뜻한 손길을 그리워하는 마음",
    keywords: ["고향", "어머니", "엄마", "그리움", "그리워", "고향집", "시골", "hometown", "mother", "mom", "longing"],
    instrument: { ko: "아코디언 혹은 대금 같은 전통 음색과 따뜻한 현악", en: "accordion or traditional flute textures with warm strings" },
    ko: {
      intro: [
        ["고향의 흙냄새를 맡으면", "어머니의 손이 생각나"],
        ["노을 진 고갯길 너머로", "고향집 굴뚝에 연기가 피어"],
        ["마음만은 벌써 고향길", "구름 따라 흘러가"],
      ],
      verse1: [
        [
          "멀리 떠나온 고향 언덕에",
          "해가 지고 달이 뜨면",
          "어머니의 따뜻한 손길이",
          "꿈결처럼 나를 부르셔",
        ],
        [
          "작은 마을 길목엔 그대로",
          "굴뚝 위로 피어오른 저녁 연기",
          "어머니의 등 뒤로 흐르던",
          "노을이 아직도 눈에 밟혀",
        ],
      ],
      pre: [
        ["타향의 밤은 길고 낯설어", "어머니 품이 그리워"],
        ["한 그릇 따뜻한 국물처럼", "그리움이 차오르면"],
        ["보고 싶은 얼굴이", "눈을 감으면 떠올라"],
      ],
      chorus: [
        [
          "어머니 그리운 내 고향",
          "마음이 가면 갈 수 있는 곳",
          "달빛 아래 잠든 그 마을",
          "내가 돌아가고 있어",
        ],
        [
          "고향의 하늘은 따뜻해",
          "어머니의 웃음이 그대로 있어",
          "힘들어 울고 싶은 날이면",
          "네 품을 찾아가고 싶어",
        ],
      ],
      verse2: [
        [
          "고무신 끌고 걷던 흙길 위에",
          "어머니의 매서운 꾸중도 사랑",
          "그때는 몰랐지 그 고마움을",
          "이제야 조금 알 것 같아",
        ],
        [
          "보따리 같던 어머니의 마음",
          "자식에게 다 내어 주고 남은",
          "주름진 손 마디에 서린 세월",
          "내가 얼마나 자랐길래",
        ],
      ],
      bridge: [
        ["어머니 그 한 내음이", "가슴에 와 닿아 눈물이 나"],
        ["노을 진 고갯길 저 너머로", "돌아가고 싶어 고향집으로"],
        ["어머니의 밥상 그 온기가", "아직도 내 속을 데워"],
      ],
      finalExtra: [
        ["어머니의 사랑은 언제나", "내 곁에 빛나고 있어"],
        ["한 번만 더 안아 보고 싶은", "그 품이 그리워"],
        ["흙냄새 가득한 길 끝에", "어머니가 서 계셔"],
      ],
      outro: [
        ["언젠가 돌아갈 그날엔", "어머니 품에 안길래"],
        ["문 앞에 서 계실 어머니", "그 얼굴 그리며 오늘도 산다"],
        ["기차가 고향에 닿는 날", "가장 먼저 안아 드릴게"],
      ],
    },
    en: {
      intro: [
        ["When I smell the soil of my hometown", "I remember my mother's hands"],
        ["Beyond the hill dyed in sunset", "Smoke rises from my old home's chimney"],
        ["My heart is already on the road home", "Drifting along with the clouds"],
      ],
      verse1: [
        [
          "On the hillside of my faraway hometown",
          "When the sun sets and the moon rises",
          "My mother's warm hands",
          "Call me like a dream",
        ],
        [
          "At the corner of the small village, just the same",
          "Evening smoke rises from the chimney",
          "The sunset that flowed behind my mother's back",
          "Still catches in my eyes",
        ],
      ],
      pre: [
        ["Nights away from home are long and strange", "I miss my mother's arms"],
        ["Like a warm bowl of soup", "Longing rises up inside"],
        ["The face I long for", "Appears when I close my eyes"],
      ],
      chorus: [
        [
          "My hometown, where my mother waits",
          "A place my heart can reach",
          "That village asleep under the moonlight",
          "I am on my way back",
        ],
        [
          "The sky of my hometown is warm",
          "My mother's smile is still there",
          "On days I want to cry from exhaustion",
          "I want to run into your arms",
        ],
      ],
      verse2: [
        [
          "On the dirt road where I wore out my shoes",
          "Even my mother's scolding was love",
          "I did not know back then, that gratitude",
          "Now I think I understand",
        ],
        [
          "My mother's heart, like a wrapped bundle",
          "Given all away to her child, what is left",
          "The years held in her wrinkled knuckles",
          "How much have I grown, I wonder",
        ],
      ],
      bridge: [
        ["That one scent of my mother", "Touches my heart and brings tears"],
        ["Beyond that sunset hill", "I want to go home, to my mother's house"],
        ["The warmth of my mother's table", "Still warms me from inside"],
      ],
      finalExtra: [
        ["My mother's love is always", "Shining by my side"],
        ["That embrace I want to feel one more time", "I miss it so"],
        ["At the end of the earth-scented road", "My mother stands waiting"],
      ],
      outro: [
        ["One day when I finally go back", "I will fall into my mother's arms"],
        ["My mother who will be waiting at the door", "I live today missing that face"],
        ["The day the train reaches home", "I will hold you first of all"],
      ],
    },
  },

  /* 5. 첫사랑의 설렘 */
  {
    id: "firstlove",
    emoji: "💌",
    label: "첫사랑의 설렘",
    story: "처음 느껴보는 떨림, 첫사랑의 설레는 순간들",
    keywords: ["첫사랑", "설렘", "설레", "고백", "짝사랑", "두근", "떨림", "first love", "crush", "confession"],
    instrument: { ko: "벨·글로켄슈필과 가벼운 어쿠스틱 기타, 반짝이는 멜로디", en: "bells, glockenspiel, light acoustic guitar, sparkling melody" },
    ko: {
      intro: [
        ["첫 번째 떨림이", "두근두근 다가와"],
        ["햇살이 창가에 내려앉고", "네 웃음이 번져 와"],
        ["교실 창가로 쏟아지는", "햇살처럼 네가 와"],
      ],
      verse1: [
        [
          "네 얼굴만 봐도 떨려 오는",
          "하얀 교실 창가 그 자리",
          "연필을 놓고 바라보면",
          "시간이 멈추는 것 같아",
        ],
        [
          "우연을 가장한 우리의 첫 만남",
          "네 이름을 적은 하얀 노트",
          "한 글자 한 글자 떨리는 손길",
          "그게 첫사랑의 시작이었어",
        ],
      ],
      pre: [
        ["네가 웃으면 하늘도 활짝", "내 세상까지 환해져"],
        ["조금만 용기를 내면", "고백할 수 있을 텐데"],
        ["심장 소리가 들릴까 봐", "두 손으로 감싸 보지만"],
      ],
      chorus: [
        [
          "너를 보면 가슴이 콩닥콩닥",
          "첫사랑을 알게 된 거야",
          "오색빛으로 물든 하루가",
          "벚꽃처럼 피어나고 있어",
        ],
        [
          "좋아해라는 세 글자가",
          "자꾸만 입가를 맴돌아",
          "네 앞에만 서면 바보가 돼",
          "이게 바로 첫사랑이야",
        ],
      ],
      verse2: [
        [
          "네 작은 관심에 맘은 벌써",
          "봄바람을 타고 날아가",
          "떨리는 마음 감출 수 없어",
          "고백할래 오늘 너에게",
        ],
        [
          "함께 걷던 꽃길 아래",
          "네 손을 잡고 싶었지",
          "용기 내어 내민 내 손을 잡으면",
          "우리의 봄이 시작돼",
        ],
      ],
      bridge: [
        ["도레미 솔솔솔 내 맘 노래", "너에게만 들려주고 싶어"],
        ["시간이 지나고 계절이 바뀌어도", "이 설렘 잊지 않고 싶어"],
        ["떨리는 이 마음 그대로", "네게 닿고 싶어"],
      ],
      finalExtra: [
        ["두근두근 내 마음 전해 줄래", "오직 너 하나뿐이야"],
        ["이 설렘이 영원하기를", "너와 나의 봄날처럼"],
        ["조금씩 가까워지는", "우리의 봄을 기대해"],
      ],
      outro: [
        ["첫사랑은 이렇게", "반짝반짝 빛나"],
        ["다시 봄이 오면", "우리 다시 만나요"],
        ["너의 웃음 한 조각", "내 하루에 남아"],
      ],
    },
    en: {
      intro: [
        ["The very first flutter", "Comes thumping, thumping closer"],
        ["Sunlight settles at the window", "And your smile spreads in"],
        ["Like sunlight pouring", "Through the classroom window, you arrive"],
      ],
      verse1: [
        [
          "My heart trembles just seeing your face",
          "At that spot by the white classroom window",
          "When I put down my pencil and look at you",
          "It feels like time stops",
        ],
        [
          "Our first meeting, disguised as chance",
          "A white notebook with your name written on it",
          "Letter by trembling letter",
          "That was the start of my first love",
        ],
      ],
      pre: [
        ["When you smile, the sky opens wide", "Even my world turns bright"],
        ["If I could just find a little courage", "I could tell you how I feel"],
        ["Afraid you might hear my heartbeat", "I cover it with both hands"],
      ],
      chorus: [
        [
          "When I see you my heart goes thump-thump",
          "I think I know what first love is",
          "My days are painted in bright colors",
          "Blooming like cherry blossoms",
        ],
        [
          "The three words I like you",
          "Circle round and round in my mouth",
          "I turn into a fool in front of you",
          "This must be first love",
        ],
      ],
      verse2: [
        [
          "At your smallest attention, my heart already",
          "Rides the spring breeze and flies away",
          "I cannot hide this trembling heart",
          "I will confess to you today",
        ],
        [
          "Under the cherry blossom road we walked",
          "I wanted to hold your hand",
          "If you take the hand I bravely offer",
          "Our spring will begin",
        ],
      ],
      bridge: [
        ["Do-re-mi sol-sol-sol, my heart sings", "I want to sing it only for you"],
        ["Even when time passes and seasons change", "I want to keep this flutter forever"],
        ["With this trembling heart as it is", "I want to reach you"],
      ],
      finalExtra: [
        ["Thump-thump, shall I tell you my heart?", "It is only ever you"],
        ["May this flutter last forever", "Like our spring days"],
        ["Our spring drawing closer", "I cannot wait for it"],
      ],
      outro: [
        ["First love is like this", "Sparkling, shining bright"],
        ["When spring comes again", "Let us meet again"],
        ["One small piece of your smile", "Stays in my day"],
      ],
    },
  },

  /* 6. 새벽 드라이브·자유 */
  {
    id: "drive",
    emoji: "🌃",
    label: "새벽 드라이브·자유",
    story: "도시를 벗어나 새벽 도로를 달리며 느끼는 해방과 자유",
    keywords: ["드라이브", "새벽", "자유", "도로", "달리", "달려", "바람", "해방", "drive", "freedom", "midnight", "night drive"],
    instrument: { ko: "신스 패드와 드라이빙 베이스, 야간 주행의 공간감", en: "synth pads and driving bass with a nocturnal night-drive space" },
    ko: {
      intro: [
        ["엔진 소리 낮게 울리고", "도시는 뒤로 멀어져"],
        ["창문 틈새로 스며드는 밤공기", "도로가 두 팔을 벌려"],
        ["시동을 걸어 도시를 등지면", "세상이 내 것이 돼"],
      ],
      verse1: [
        [
          "새벽 세 시 한강 위 다리에",
          "잠들지 않은 별들처럼",
          "쌓였던 마음은 창밖으로",
          "바람에 모두 던져 버려",
        ],
        [
          "도심을 벗어난 빈 차도 위",
          "도시 불빛이 멀어져 가",
          "라디오에서 흐르는 선율에",
          "내 마음도 함께 흐르네",
        ],
      ],
      pre: [
        ["정해진 길은 없어도 돼", "바람 가는 대로 달려가"],
        ["그 누구도 나를 모르는 밤", "이 자유가 좋아"],
        ["속도를 올려 바람을 가르면", "무거운 마음도 날아가"],
      ],
      chorus: [
        [
          "새벽 도로 위를 달려",
          "내 마음을 환하게 열어",
          "끝이 없는 이 길 위에서",
          "나는 자유를 만났어",
        ],
        [
          "바람아 불어라 더 세게",
          "도시의 불빛은 멀리멀리",
          "창문을 열고 소리쳐",
          "오늘 밤 나는 내가 된다",
        ],
      ],
      verse2: [
        [
          "깜빡이는 가로등이",
          "내 뒤로 빠르게 사라지면",
          "돌아갈 곳은 없지만",
          "두렵지 않아 이 순간",
        ],
        [
          "한 모금 마신 찬 커피처럼",
          "내 가슴이 맑아져 와",
          "눈부신 새벽 노을 위로",
          "새로운 길이 활짝 열려",
        ],
      ],
      bridge: [
        ["자유는 멀리 있는 게 아니야", "지금 이 바람 속에 있어"],
        ["거울에 비친 내 얼굴의 미소", "오랜만에 보는 것 같아"],
        ["이 길의 끝에 무엇이 있든", "지금은 달리고 싶어"],
      ],
      finalExtra: [
        ["해가 떠오르면", "여기는 어디든 좋아"],
        ["멈추지 말고 달려", "밤이 우리를 부르니까"],
        ["끝없이 뻗은 이 길 위에", "나의 자유를 새겨"],
      ],
      outro: [
        ["다시 길을 밟으며", "나는 앞으로 걸어가"],
        ["새벽이 오면", "그때 다시 떠나자"],
        ["라디오 볼륨을 높여", "새벽과 함께 달려"],
      ],
    },
    en: {
      intro: [
        ["The engine hums low", "The city falls away behind me"],
        ["Night air slips through the window", "The road opens its arms"],
        ["I start the engine and leave the city", "And the whole world becomes mine"],
      ],
      verse1: [
        [
          "On the bridge over the river at 3 a.m.",
          "Like the stars that refuse to sleep",
          "I throw all my heavy thoughts",
          "Out the window to the wind",
        ],
        [
          "On the empty highway out of the city",
          "The lights grow smaller far behind",
          "To the melody flowing from the radio",
          "My heart flows along",
        ],
      ],
      pre: [
        ["There doesn't have to be a set road", "Run wherever the wind goes"],
        ["A night when nobody knows me", "I love this freedom"],
        ["As I speed up through the wind", "My heavy heart flies away"],
      ],
      chorus: [
        [
          "Driving down the dawn road",
          "Opening my heart wide",
          "On this endless road",
          "I met my freedom",
        ],
        [
          "Wind, blow harder",
          "The city lights far, far away",
          "I open the window and shout",
          "Tonight I become myself",
        ],
      ],
      verse2: [
        [
          "The blinking streetlights",
          "Disappear quickly behind me",
          "I have nowhere to return",
          "But I am not afraid, not this moment",
        ],
        [
          "Like a sip of cold coffee",
          "My heart grows clear",
          "Above the dazzling dawn glow",
          "A new road opens",
        ],
      ],
      bridge: [
        ["Freedom isn't somewhere far away", "It is right here in this wind"],
        ["The smile in the mirror", "I haven't seen it in a long while"],
        ["Whatever waits at the end of this road", "Right now I just want to drive"],
      ],
      finalExtra: [
        ["When the sun rises", "Anywhere is fine"],
        ["Don't stop, keep driving", "The night is calling us"],
        ["On this road stretching endlessly", "I carve my freedom"],
      ],
      outro: [
        ["Stepping on the road again", "I walk on forward"],
        ["When dawn comes", "Let us leave again then"],
        ["Turn the radio up", "And drive into the dawn"],
      ],
    },
  },

  /* 7. 빛을 향한 희망·기도 */
  {
    id: "hope",
    emoji: "🕊️",
    label: "빛을 향한 희망·기도",
    story: "어둠 속에서도 작은 빛을 향해 기도하며 걸어가는 희망",
    keywords: ["희망", "기도", "빛", "신앙", "믿음", "주님", "하나님", "어둠", "hope", "prayer", "light", "faith"],
    instrument: { ko: "피아노·오르간의 상승하는 화음과 웅장한 스트링·합창", en: "rising piano and organ chords with grand strings and choir" },
    ko: {
      intro: [
        ["어둠이 짙어질수록", "별은 더 밝게 빛나"],
        ["멀리서 반짝이는 한 줄기", "빛이 나를 부르네"],
        ["어둠을 가르는 한 줄기", "빛이 나를 부르네"],
      ],
      verse1: [
        [
          "깊은 어둠 속에 서 있던 나",
          "숨소리마저 떨려 왔지만",
          "멀리서 반짝이는 한 줄기",
          "빛을 향해 손을 뻗었어",
        ],
        [
          "넘어지고 또 넘어져도",
          "내 안엔 꺼지지 않는 불빛",
          "기도하는 밤은 길어도",
          "새벽의 노을은 반드시 와",
        ],
      ],
      pre: [
        ["두 손을 모으고 눈을 감으면", "작은 빛이 보여"],
        ["어디로 가야 할지 몰라도", "빛이 길을 비춰"],
        ["지친 걸음이 멈춰도", "빛은 앞서 있어"],
      ],
      chorus: [
        [
          "빛을 향해 걸어갈게",
          "넘어져도 다시 일어서서",
          "어긋난 길도 나침반이 되어",
          "언젠가 만나게 될 빛",
        ],
        [
          "작은 등불처럼 밤을 지나",
          "별이 되어 나를 비춰 주니까",
          "내일이 다시 밝아 올 거야",
          "기도하며 오늘도 걸어가",
        ],
      ],
      verse2: [
        [
          "가끔 길을 잃고 헤매어도",
          "눈을 감으면 들려오는",
          "작은 목소리가 말해",
          "너의 계절은 아직 반짝여",
        ],
        [
          "폭풍이 몰아쳐 쓰러져도",
          "내 안의 등불은 꺼지지 않아",
          "내일의 희망이 나를 부르니",
          "다시 한 걸음 내디뎌",
        ],
      ],
      bridge: [
        ["절망의 밤이 아무리 길어도", "빛은 결코 사라지지 않아"],
        ["하늘 향해 기도해", "작은 빛이 나를 감싸"],
        ["가장 어두운 밤 끝에", "가장 밝은 새벽이 와"],
      ],
      finalExtra: [
        ["내 인생의 등불은", "영원히 꺼지지 않아"],
        ["넘어질 때마다 일어나는", "그 힘은 빛에서 와"],
        ["빛을 향한 이 걸음", "결코 멈추지 않아"],
      ],
      outro: [
        ["빛을 향해", "나는 오늘도 걸어"],
        ["고요한 밤이 지나면", "새로운 빛이 찾아와"],
        ["작은 빛 하나만 있어도", "길은 잃지 않아"],
      ],
    },
    en: {
      intro: [
        ["The darker the night grows", "The brighter the stars shine"],
        ["A small light in the distance", "Calls me by name"],
        ["A single ray cutting through the dark", "Is calling out to me"],
      ],
      verse1: [
        [
          "Standing in the deep dark",
          "Even my breath was trembling",
          "Far away, a single ray of light",
          "I reached out my hand toward it",
        ],
        [
          "Even if I fall and fall again",
          "There is an unquenchable light inside me",
          "The night of prayer is long",
          "But the dawn glow surely comes",
        ],
      ],
      pre: [
        ["When I fold my hands and close my eyes", "I see a small light"],
        ["Even if I don't know the way", "The light shines on the road"],
        ["Even when my weary steps stop", "The light goes ahead of me"],
      ],
      chorus: [
        [
          "I will walk toward the light",
          "Even if I fall, I will stand again",
          "Even a winding road becomes a compass",
          "The light I will meet someday",
        ],
        [
          "Like a small lantern through the night",
          "You become a star and shine on me",
          "Tomorrow will brighten again",
          "I walk on, praying",
        ],
      ],
      verse2: [
        [
          "Sometimes I lose my way and wander",
          "When I close my eyes I hear",
          "A small whisper telling me",
          "Your season still shines",
        ],
        [
          "Even if a storm knocks me down",
          "The lantern inside me won't go out",
          "Tomorrow's hope is calling me",
          "I take one more step",
        ],
      ],
      bridge: [
        ["No matter how long the night of despair", "The light will never disappear"],
        ["I pray toward the sky", "A small light wraps around me"],
        ["At the end of the darkest night", "The brightest dawn arrives"],
      ],
      finalExtra: [
        ["The lantern of my life", "Will never go out"],
        ["Every time I rise from a fall", "That strength comes from the light"],
        ["These steps toward the light", "I will never stop"],
      ],
      outro: [
        ["Toward the light", "I walk on today"],
        ["When the quiet night passes", "A new light comes"],
        ["Even with just one small light", "I won't lose the way"],
      ],
    },
  },

  /* 8. 부모님의 은혜 */
  {
    id: "parents",
    emoji: "🫶",
    label: "부모님의 은혜",
    story: "등 굽은 아버지의 뒷모습과 늘 기다리시는 부모님의 사랑에 감사하는 이야기",
    keywords: ["부모님", "아버지", "아빠", "부모", "키워 주", "부모은혜", "parents", "father", "dad", "sacrifice"],
    instrument: { ko: "따뜻한 피아노와 첼로, 잔잔한 어쿠스틱 기타", en: "warm piano, cello, and gentle acoustic guitar" },
    ko: {
      intro: [
        ["새벽보다 먼저 일어나시던", "그 손길이 떠올라요"],
        ["등 굽은 아버지의 뒷모습", "어느새 내 눈에 번져와"],
      ],
      verse1: [
        ["말없이 밥 한 끼 챙겨 주시던", "그 마음 이제야 알겠어"],
        ["주름진 두 손을 잡아 드리면", "울컥한 마음이 차올라"],
      ],
      pre: [
        ["그 옛날 내 등을 밀어 주던", "따뜻한 손길이 그리워"],
        ["고맙다는 말이 늦어져서", "가슴이 미어져 온다"],
      ],
      chorus: [
        ["아버지 어머니 사랑으로", "오늘의 내가 서 있어"],
        ["갈 수 없는 길을 걸어 주신", "그 은혜 평생 갚으며 살게"],
      ],
      verse2: [
        ["가난해도 늘 웃어 주시던", "그 얼굴 잊을 수 없어"],
        ["이제 내가 손잡아 드릴게", "천천히 걸으셔도 돼"],
      ],
      bridge: [
        ["언제나 돌아갈 곳이 있어", "그것만으로도 충분해"],
        ["세월이 아프게 새겨 놓은", "그 손등 꼭 잡고 싶어"],
      ],
      finalExtra: [
        ["부모님 은혜를 노래해", "오늘도 감사하며 살게"],
        ["사랑해요 그 한마디를", "오늘 꼭 전하고 싶어"],
      ],
      outro: [
        ["이 노래 부모님께 드려", "건강하시길 빌어 봐"],
        ["다음 생에도 우리 곁에", "있어 주세요 부탁해"],
      ],
    },
    en: {
      intro: [
        ["You woke before the dawn for me", "I still remember those hands"],
        ["The bent back of my father's shoulders", "Fades into my eyes again"],
      ],
      verse1: [
        ["You set a warm meal down without a word", "I understand that heart at last"],
        ["When I hold your wrinkled hands in mine", "A rush of tears wells up inside"],
      ],
      pre: [
        ["Those hands that pushed my back along", "I miss that warm touch so"],
        ["I'm sorry my thank-you came so late", "My heart is aching now"],
      ],
      chorus: [
        ["Father, mother, through your love", "Today is where I stand"],
        ["You walked the roads I could not walk", "I'll spend my life repaying that grace"],
      ],
      verse2: [
        ["Poor or not, you always smiled for me", "I can never forget that face"],
        ["Now let me hold your hand, I will", "It's okay to walk real slow"],
      ],
      bridge: [
        ["There is always a place to go back to", "That alone is enough for me"],
        ["The years carved deep and painful lines", "I want to hold those hands so tight"],
      ],
      finalExtra: [
        ["I sing the grace of my parents", "With thanks today again"],
        ["Those three words I love you", "I want to give them today"],
      ],
      outro: [
        ["This song I offer to my parents", "Wishing you health and peace"],
        ["In the next life too, stay by us", "Please stay with us, I pray"],
      ],
    },
  },

  /* 9. 퇴근길 도시의 밤 */
  {
    id: "commute",
    emoji: "🚇",
    label: "퇴근길·도시의 밤",
    story: "막차 지하철과 네온이 번지는 퇴근길, 오늘 하루를 내려놓고 집으로 향하는 이야기",
    keywords: ["퇴근", "막차", "지하철", "야근", "회사", "commute", "subway", "way home", "after work"],
    instrument: { ko: "잔잔한 일렉 피아노와 베이스, 네온 같은 신스 패드", en: "soft electric piano, warm bass, and neon-like synth pads" },
    ko: {
      intro: [
        ["저녁 여덟 시 지하철 계단", "무거운 하루를 내려놓아"],
        ["네온이 번지는 거리 위로", "오늘의 하루가 흘러가"],
      ],
      verse1: [
        ["구겨진 하루를 털어 내고", "계단을 천천히 내려와"],
        ["이어폰 속 노래에 기대어", "창밖의 불빛을 바라봐"],
      ],
      pre: [
        ["다들 어디로 가는 걸까", "나도 집으로 가는 거야"],
        ["오늘 하루도 참 애썼어", "이제는 조금 쉬어도 돼"],
      ],
      chorus: [
        ["퇴근길 도시의 불빛 아래", "오늘의 나를 안아 줘"],
        ["막차가 나를 데려가", "내일의 나는 괜찮을 거야"],
      ],
      verse2: [
        ["창문에 비친 지친 얼굴도", "오늘은 그냥 웃어 봐"],
        ["집 앞 편의점 불빛처럼", "작은 위로가 반겨 줘"],
      ],
      bridge: [
        ["수고했다고 말해 줄래", "가장 나다운 나에게"],
        ["내일 또 출근길이라도", "오늘은 충분히 빛났어"],
      ],
      finalExtra: [
        ["퇴근길 바람이 포근해", "집으로 가는 이 길이 좋아"],
        ["오늘의 나에게 박수를", "내일은 더 환하게 웃자"],
      ],
      outro: [
        ["문을 열고 불을 켜면", "우리 집이 나를 반겨"],
        ["잘 자라 오늘의 도시", "내일도 잘 부탁해요"],
      ],
    },
    en: {
      intro: [
        ["At eight in the evening, subway stairs", "I set my heavy day down"],
        ["Neon spreads across the street", "And today's hours drift away"],
      ],
      verse1: [
        ["I shake the crumpled day off me", "And step down the stairs real slow"],
        ["Leaning on the song inside my earphones", "I watch the lights outside the window"],
      ],
      pre: [
        ["Where is everyone going now", "I am going home too"],
        ["You worked so hard again today", "You can rest a little now"],
      ],
      chorus: [
        ["Under the city lights on my way home", "Hold today's me close tonight"],
        ["The last train carries me away", "Tomorrow's me will be okay"],
      ],
      verse2: [
        ["Even the tired face in the window", "Just smile at it tonight"],
        ["Like the lights of the shop by my house", "A small comfort welcomes me"],
      ],
      bridge: [
        ["Will someone tell me, well done", "To the me who is most myself"],
        ["Even if tomorrow means the commute again", "Tonight you shone enough"],
      ],
      finalExtra: [
        ["The wind on my way home is warm", "I love this road that leads me home"],
        ["A round of applause for today's me", "Let us smile brighter tomorrow"],
      ],
      outro: [
        ["When I open the door and turn on the light", "My home welcomes me"],
        ["Good night, city of tonight", "Please be kind again tomorrow"],
      ],
    },
  },

  /* 10. 학창시절·졸업 */
  {
    id: "school",
    emoji: "🎒",
    label: "학창시절·졸업",
    story: "칠판 가득 남은 낙서와 교복 입던 날들, 졸업 앨범 속 학창시절을 추억하는 이야기",
    keywords: ["학창", "졸업", "교복", "교실", "칠판", "운동장", "school", "graduation", "classroom"],
    instrument: { ko: "경쾌한 어쿠스틱 기타와 벨, 교실 창가 같은 밝은 멜로디", en: "bright acoustic guitar, bells, and sunny classroom melody" },
    ko: {
      intro: [
        ["교실 창가로 들어오는", "그때의 햇살이 눈부셔"],
        ["칠판 가득 남은 낙서가", "그 시절을 불러와요"],
      ],
      verse1: [
        ["교복을 입고 달리던 날", "운동장 잔디가 그리워"],
        ["종이 울리면 웃음이 번져", "우리는 그렇게 자랐지"],
      ],
      pre: [
        ["졸업 앨범을 펼쳐 보면", "그 얼굴들 그대로야"],
        ["시간이 흘러도 잊지 않아", "그 교실의 우리 약속"],
      ],
      chorus: [
        ["학창시절 그 햇살처럼", "우리는 참 반짝였어"],
        ["졸업하는 그날에도", "우리 웃으며 작별해"],
      ],
      verse2: [
        ["몰래 적은 책상 낙서와", "삐뚤빼뚤한 이름들"],
        ["체육 시간 매점 앞 줄", "그때는 다 행복했어"],
      ],
      bridge: [
        ["다시 돌아갈 수는 없어도", "이 마음은 그대로야"],
        ["빛바랜 사진 속 우리가", "오늘도 웃고 있잖아"],
      ],
      finalExtra: [
        ["그 시절 우리를 기억해", "꿈 없이 웃던 그날을"],
        ["졸업의 종이 울려도", "우리의 봄은 계속돼"],
      ],
      outro: [
        ["교실 문을 닫고 나서도", "이 노래는 남아 있어"],
        ["안녕 우리의 학창시절", "오래오래 빛나기를"],
      ],
    },
    en: {
      intro: [
        ["Sunlight pours through the classroom window", "Those days are dazzling bright"],
        ["Old doodles cover the blackboard", "They call that season back to me"],
      ],
      verse1: [
        ["The days I ran in my school uniform", "I miss the playground grass"],
        ["When the bell rang, laughter spread", "That is how we grew up"],
      ],
      pre: [
        ["When I open the old yearbook", "Those faces are just the same"],
        ["Though time goes by, I won't forget", "Our promise in that classroom"],
      ],
      chorus: [
        ["Like the sunlight of those school days", "We truly shone so bright"],
        ["Even on the day we graduate", "We'll smile and say goodbye"],
      ],
      verse2: [
        ["Doodles secretly left on the desk", "And our crooked little names"],
        ["The snack bar line at P.E. time", "Back then we were all so happy"],
      ],
      bridge: [
        ["Though we can never go back there", "This heart stays just the same"],
        ["We in the faded old photographs", "Are still smiling today"],
      ],
      finalExtra: [
        ["Remember us from those days", "The days we laughed without a dream"],
        ["Even when the graduation bell rings", "Our spring keeps going on"],
      ],
      outro: [
        ["Even after the classroom door closes", "This song will still remain"],
        ["Goodbye, our school days", "May they shine forever more"],
      ],
    },
  },

  /* 11. 계절·가을 바람 */
  {
    id: "autumn",
    emoji: "🍂",
    label: "계절·가을 바람",
    story: "낙엽 지는 길을 걸으며 스쳐 가는 가을 바람과 계절의 그리움을 담은 이야기",
    keywords: ["가을", "낙엽", "단풍", "autumn", "fall leaves", "maple"],
    instrument: { ko: "잔잔한 어쿠스틱 기타와 피아노, 가을 바람 같은 스트링", en: "gentle acoustic guitar, piano, and autumn-breeze strings" },
    ko: {
      intro: [
        ["낙엽이 한 잎씩 떨어져", "가을 길이 물들어 와"],
        ["바람이 스쳐 간 자리에", "잊었던 기억이 떠올라"],
      ],
      verse1: [
        ["가로수 길을 걸어가다", "그 사람이 또 생각나"],
        ["스카프를 고쳐 매고서", "고개를 살짝 들어 봐"],
      ],
      pre: [
        ["계절은 자꾸만 흘러가", "우리도 변해 가는데"],
        ["가을 냄새가 나면 말야", "네 얼굴이 그려져 와"],
      ],
      chorus: [
        ["가을 바람이 불어오면", "그날의 우리가 보여"],
        ["낙엽처럼 흩어진 마음", "아직 너를 그리워해"],
      ],
      verse2: [
        ["주황빛으로 물든 길 위로", "해가 짧아져만 가고"],
        ["따뜻한 차 한 잔 들고서", "창밖을 조용히 바라봐"],
      ],
      bridge: [
        ["계절이 바뀌어도 기억은", "그 자리에 남아 있어"],
        ["찬 바람이 불어와도", "이 마음은 참 따뜻해"],
      ],
      finalExtra: [
        ["가을아 천천히 가 줘", "이 마음을 담고 갈게"],
        ["낙엽 위를 걸어가며", "오늘도 너를 불러 봐"],
      ],
      outro: [
        ["첫눈이 오기 전까지", "이 가을을 안고 살게"],
        ["가을 바람아 잘 가요", "내년 가을 또 만나요"],
      ],
    },
    en: {
      intro: [
        ["Leaves fall one by one", "The autumn road is painted gold"],
        ["Where the wind has brushed past", "Forgotten memories rise again"],
      ],
      verse1: [
        ["Walking down the tree-lined street", "I think of that person again"],
        ["I fix the scarf around my neck", "And lift my head a little"],
      ],
      pre: [
        ["The seasons keep on slipping by", "And we keep changing too"],
        ["When I smell the autumn air", "Your face comes back to me"],
      ],
      chorus: [
        ["When the autumn wind comes blowing in", "I see us as we were that day"],
        ["A heart scattered like the leaves", "Still I miss you so"],
      ],
      verse2: [
        ["On the road painted in orange light", "The days grow short again"],
        ["Holding a warm cup of tea", "I quietly look outside"],
      ],
      bridge: [
        ["Though seasons change, the memory", "Stays right where it was"],
        ["Even when the cold wind blows", "This heart stays warm"],
      ],
      finalExtra: [
        ["Autumn, please go slowly now", "I'll carry this heart with me"],
        ["Walking over fallen leaves", "I call your name again today"],
      ],
      outro: [
        ["Until the first snow falls", "I'll hold this autumn close"],
        ["Goodbye, autumn wind", "See you again next year"],
      ],
    },
  },

  /* 12. 여행·바다로 떠나기 */
  {
    id: "sea",
    emoji: "🌊",
    label: "여행·바다로 떠나기",
    story: "짐을 가볍게 챙겨 바다로 떠나, 파도 소리와 넓은 하늘에 마음을 맡기는 여행",
    keywords: ["바다", "여행", "파도", "해변", "바닷가", "travel", "ocean", "sea", "beach", "trip"],
    instrument: { ko: "청량한 어쿠스틱 기타와 가벼운 드럼, 파도 같은 신스 패드", en: "bright acoustic guitar, light drums, and wave-like synth pads" },
    ko: {
      intro: [
        ["가벼운 가방 하나 메고", "바다로 떠나고 싶어"],
        ["창밖에 바다가 보이면", "벌써 마음이 설레요"],
      ],
      verse1: [
        ["기차역 플랫폼 바람을 맞으며", "설레는 마음으로 걸어가"],
        ["파란 하늘이 펼쳐지면", "모든 걱정이 날아가"],
      ],
      pre: [
        ["멀리 바다가 불러와", "우리 지금 당장 떠나요"],
        ["파도 소리 들려오면", "내 마음이 환해져요"],
      ],
      chorus: [
        ["바다로 떠나자 멀리멀리", "파도에 마음을 맡겨"],
        ["끝없는 하늘 아래에서", "나는 참 자유로워져"],
      ],
      verse2: [
        ["맨발로 모래를 밟으며", "한 걸음씩 천천히 걸어"],
        ["수평선 너머로 해가 져", "하늘이 붉게 물들어"],
      ],
      bridge: [
        ["모두 잊고 싶은 날이면", "여기 바다로 달려와"],
        ["파도가 쓸어 간 자리엔", "새로운 내가 서 있어"],
      ],
      finalExtra: [
        ["여행의 끝은 없어요", "우리는 계속 걸어가"],
        ["파도야 반가워 인사해", "오늘의 나는 행복해"],
      ],
      outro: [
        ["노을 진 바다를 등지고", "천천히 집으로 가며"],
        ["다음 여행을 꿈꾸며", "오늘도 힘차게 살아요"],
      ],
    },
    en: {
      intro: [
        ["With one light bag on my shoulder", "I want to leave for the sea"],
        ["When the ocean shows outside the window", "My heart flutters already"],
      ],
      verse1: [
        ["On the platform in the station wind", "I walk on with a fluttering heart"],
        ["When the blue sky opens wide", "All my worries fly away"],
      ],
      pre: [
        ["The faraway sea is calling us", "Let us leave right now"],
        ["When I hear the sound of waves", "My heart turns bright again"],
      ],
      chorus: [
        ["Let us go to the sea, far away", "Leave my heart to the waves"],
        ["Under the endless sky above", "I feel so free"],
      ],
      verse2: [
        ["Walking barefoot on the sand", "One step at a time, slowly"],
        ["The sun sets beyond the horizon", "The sky is painted red"],
      ],
      bridge: [
        ["On days you want to forget it all", "Run down to the sea"],
        ["Where the waves have washed away", "A brand new me is standing"],
      ],
      finalExtra: [
        ["A journey has no end", "We keep on walking on"],
        ["Waves, hello and welcome", "Today I am happy"],
      ],
      outro: [
        ["Turning from the sunset sea", "On the way back home"],
        ["Dreaming of the next trip", "I live on with all my heart"],
      ],
    },
  },

  /* 13. 재회·오랜 친구 */
  {
    id: "friends",
    emoji: "🤝",
    label: "재회·오랜 친구",
    story: "오랜만에 만난 친구들과 밤새 나누는 옛날 이야기, 변치 않은 우정의 약속",
    keywords: ["친구", "동창", "재회", "우정", "건배", "오랜 친구", "friend", "reunion", "old friend"],
    instrument: { ko: "따뜻한 어쿠스틱 기타와 아코디언, 잔잔한 라이브 드럼", en: "warm acoustic guitar, accordion, and soft live drums" },
    ko: {
      intro: [
        ["오랜만에 만난 얼굴들", "하나도 낯설지 않아"],
        ["십 년이 지나도 우리는", "그날의 우리 그대로"],
      ],
      verse1: [
        ["서로의 머리카락 보며", "너도 늙었네 웃어 봐"],
        ["기억을 하나씩 꺼내면", "밤새도록 말이 많아"],
      ],
      pre: [
        ["그때는 몰랐던 마음들을", "이제서야 알 것 같아"],
        ["지나온 세월이 아파도", "우리는 지금 여기 있어"],
      ],
      chorus: [
        ["오랜 친구야 반가워", "오늘 밤 우리 건배해"],
        ["변치 않을 우리 우정", "영원히 함께해 줘요"],
      ],
      verse2: [
        ["취한 목소리로 옛날엔", "그랬다며 웃음 짓지"],
        ["사진 속 우리 어색해도", "그게 참 좋았던 거야"],
      ],
      bridge: [
        ["각자의 길을 걸어가도", "가끔은 생각나는 거야"],
        ["힘들 때 언제든 불러 줘", "내가 달려갈 테니까"],
      ],
      finalExtra: [
        ["친구야 고맙고 사랑해", "말하지 않아도 알아"],
        ["다음에 또 만나기로", "우리 새끼 손가락 걸어"],
      ],
      outro: [
        ["헤어지는 게 아쉬워도", "환하게 웃으며 보내 줄게"],
        ["언제든 다시 만나자", "우리의 우정 영원히"],
      ],
    },
    en: {
      intro: [
        ["Faces I haven't seen in so long", "Not one of them feels strange"],
        ["Even after ten years pass", "We are who we were that day"],
      ],
      verse1: [
        ["Looking at each other's gray hair", "You got old too, we laugh"],
        ["Pulling out one memory at a time", "We talk all through the night"],
      ],
      pre: [
        ["The feelings we did not know back then", "Now I think I understand"],
        ["Though the years behind us hurt", "We are right here now"],
      ],
      chorus: [
        ["Old friend, how good to see you", "Let us raise a toast tonight"],
        ["Our friendship will never change", "Stay with me forever"],
      ],
      verse2: [
        ["In a tipsy voice, back then", "You smiled and said that is how it was"],
        ["Even if we look awkward in the photos", "That was truly wonderful"],
      ],
      bridge: [
        ["Though we walk our separate roads", "Sometimes I think of you"],
        ["Whenever it's hard, call me", "I will run to you"],
      ],
      finalExtra: [
        ["My friend, thank you and I love you", "You know without a word"],
        ["Let us meet again next time", "Link our little fingers now"],
      ],
      outro: [
        ["Even though parting is bittersweet", "I'll smile and let you go"],
        ["Let us meet again anytime", "Our friendship lasts forever"],
      ],
    },
  },

  /* 14. 신앙·은혜와 감사 */
  {
    id: "faith",
    emoji: "✝️",
    label: "신앙·은혜와 감사",
    story: "십자가 은혜에 감사하며, 어두운 밤에도 임재를 신뢰하는 찬양의 고백",
    keywords: ["은혜", "감사", "찬양", "예배", "십자가", "구원", "ccm", "worship", "grace", "praise", "blessed"],
    instrument: { ko: "잔잔한 피아노와 워십 기타, 따뜻한 스트링과 합창", en: "gentle piano, worship guitar, warm strings, and choir harmonies" },
    ko: {
      intro: [
        ["십자가 아래 무릎 꿇고", "당신의 은혜 고백해"],
        ["어두운 밤에도 나를 비추는", "한 줄기 빛을 바라봐"],
      ],
      verse1: [
        ["지치고 힘들었던 날에도", "나를 붙들어 주셨어"],
        ["세상이 나를 버려도", "주님은 나를 찾았네"],
      ],
      pre: [
        ["내 삶의 짐을 내려놓고", "주님께 가까이 가요"],
        ["두 손을 높이 들어 올려", "찬양을 올려 드려요"],
      ],
      chorus: [
        ["은혜 아니면 살 수 없어", "감사하며 노래해요"],
        ["십자가 사랑 영원해", "나를 이끌어 가세요"],
      ],
      verse2: [
        ["넘어질 때마다 일으켜", "손잡아 주신 그 사랑"],
        ["말로 다 할 수 없어도", "이 마음으로 고백해"],
      ],
      bridge: [
        ["광야를 지나도 두렵지 않아", "주님 곁에 있으니까"],
        ["주의 이름 높여 부르면", "참 평안이 내려와요"],
      ],
      finalExtra: [
        ["받은 은혜 감사해요", "찬양을 멈추지 않아"],
        ["이 노래 주님께 드려", "영원토록 찬양해요"],
      ],
      outro: [
        ["주님께 모든 영광을", "영원히 감사드려요"],
        ["아멘이라 찬양해요", "평안 가득 채워 주세요"],
      ],
    },
    en: {
      intro: [
        ["Kneeling down before the cross", "I confess Your grace today"],
        ["Even in the dark night, the light", "That shines on me I look to"],
      ],
      verse1: [
        ["Even on days I was tired and weak", "You held me in Your hand"],
        ["Even if the world turns from me", "You came and found me still"],
      ],
      pre: [
        ["I lay down the burdens of my life", "And come closer to You"],
        ["I lift my two hands high above", "And send my praise to You"],
      ],
      chorus: [
        ["Without Your grace I cannot live", "With thanks I sing to You"],
        ["The love of the cross is forever", "Lead me on, I pray"],
      ],
      verse2: [
        ["Every time I fell, You raised me up", "That love that held my hand"],
        ["Words cannot tell it all", "My heart confesses now"],
      ],
      bridge: [
        ["Through the wilderness I am not afraid", "You are right by my side"],
        ["When I lift Your holy name", "True peace comes over me"],
      ],
      finalExtra: [
        ["For the grace I have received", "I will never stop my praise"],
        ["I give this song to You, Lord", "I praise You forever more"],
      ],
      outro: [
        ["All glory to You, Lord", "I thank You forever more"],
        ["Amen, amen, I sing praise", "Fill me with Your peace"],
      ],
    },
  },

  /* 15. 반려동물·기다림 */
  {
    id: "pet",
    emoji: "🐾",
    label: "반려동물·기다림",
    story: "현관 앞에서 꼬리를 흔들며 기다리는 반려견과의 하루, 작은 발바닥이 주는 큰 사랑",
    keywords: ["반려", "강아지", "고양이", "반려견", "반려묘", "꼬리", "산책", "멍멍", "dog", "cat", "puppy", "pet"],
    instrument: { ko: "귀여운 우쿨렐레와 벨, 포근한 피아노", en: "sweet ukulele, bells, and cozy piano" },
    ko: {
      intro: [
        ["현관 앞에서 꼬리를 흔들며", "오늘도 나를 기다려"],
        ["작은 발바닥 소리가", "내 하루를 다 녹여요"],
      ],
      verse1: [
        ["문을 열면 달려오는 너", "반가워 꼬리를 흔들어"],
        ["말을 못 해도 난 알아", "내가 슬플 때면 와서"],
      ],
      pre: [
        ["하루 종일 집을 비워도", "넌 늘 그 자리에 있어"],
        ["작은 꼬리 흔드는 걸 보면", "모든 게 다 괜찮아져"],
      ],
      chorus: [
        ["작은 발바닥 나의 친구야", "오늘도 너무 고마워"],
        ["기다려 준 그 마음에", "내가 노래를 부를게"],
      ],
      verse2: [
        ["산책길 위에 그림자", "너와 나 발맞춰 걸어"],
        ["작은 혀끝으로 내 손등", "간지럽게 핥아 주지"],
      ],
      bridge: [
        ["네가 아파 보일 때면", "가슴이 철렁 내려앉아"],
        ["오래오래 곁에 있어", "내가 꼭 지켜 줄게요"],
      ],
      finalExtra: [
        ["반려라는 말보다는", "가족이라 불러 줄게"],
        ["작은 발이 남긴 온기", "오늘 밤도 안고 잘게"],
      ],
      outro: [
        ["잘 자라 나의 작은 친구", "우리 내일 또 산책 가요"],
        ["꼬리 흔드는 너라서", "넌 내 하루의 전부야"],
      ],
    },
    en: {
      intro: [
        ["At the door, wagging your tail", "You wait for me again today"],
        ["The sound of little paws", "Makes my whole day melt"],
      ],
      verse1: [
        ["When I open the door you run to me", "Hello, wag your tail"],
        ["You can't speak but I know", "When I'm sad you come to me"],
      ],
      pre: [
        ["Even when I leave the house all day", "You are always in that spot"],
        ["When I see that little tail wagging", "Everything turns out fine"],
      ],
      chorus: [
        ["Little paws, my dear friend", "Thank you so much today"],
        ["For the heart that waited for me", "I will sing you this song"],
      ],
      verse2: [
        ["On the walk, our two shadows", "Step in step together"],
        ["With the tip of your little tongue", "You lick my hand so gently"],
      ],
      bridge: [
        ["When you look like you're in pain", "My heart drops to the floor"],
        ["Stay with me for a long, long time", "I will surely protect you"],
      ],
      finalExtra: [
        ["More than the word pet", "I will call you family"],
        ["The warmth your little feet left", "I'll hold it close tonight"],
      ],
      outro: [
        ["Good night, my little friend", "Let us walk again tomorrow"],
        ["You with the wagging tail", "You are my whole day"],
      ],
    },
  },

  /* 16. 새벽·혼자 있는 방 */
  {
    id: "dawnroom",
    emoji: "🌌",
    label: "새벽·혼자 있는 방",
    story: "불 꺼진 방 안, 새벽의 적막 속에서 혼자 생각에 잠기는 조용한 이야기",
    keywords: ["혼자", "혼자 있는", "빈 방", "있는 방", "새벽", "불면", "이불", "적막", "dawn", "alone", "empty room", "insomnia"],
    instrument: { ko: "낮은 피아노와 공간감 있는 신스 패드, 먼 새소리", en: "low piano, spacious synth pads, and distant morning birds" },
    ko: {
      intro: [
        ["불을 끈 방에 혼자 앉아", "시계 소리만 들려와"],
        ["창밖은 아직 어두운데", "새벽이 천천히 다가와"],
      ],
      verse1: [
        ["휴대폰 불빛을 끄고서", "그냥 천장을 바라봐"],
        ["생각이 꼬리를 물고서", "잠은 어느새 달아나"],
      ],
      pre: [
        ["오늘의 말들을 되새기며", "혼자 조용히 웃어 봐"],
        ["아무도 모르는 이 밤이", "나의 편이 되어 줘요"],
      ],
      chorus: [
        ["새벽 혼자 있는 방 안에서", "오늘의 나를 안아 줘"],
        ["적막 위로 퍼지는 노래", "이 밤을 지켜 줄게요"],
      ],
      verse2: [
        ["벽에 걸린 옛 사진 속", "웃고 있는 내가 보여"],
        ["창문 틈으로 들어오는", "차가운 새벽 바람도"],
      ],
      bridge: [
        ["누군가에게는 잠들 시간", "내겐 깨어 있는 밤이야"],
        ["새벽이 오면 잠시라도", "살며시 눈을 붙여 볼게"],
      ],
      finalExtra: [
        ["고요한 이 밤이 지나면", "내일이 찾아와 줄 거야"],
        ["혼자가 아니란 걸 알아", "이 노래가 있는걸요"],
      ],
      outro: [
        ["창밖이 밝아 오기 전에", "조금만 눈을 감아 봐"],
        ["고요한 새벽아 안녕", "내일 밤에 또 만나요"],
      ],
    },
    en: {
      intro: [
        ["Sitting alone in the dark room", "I only hear the clock"],
        ["Outside the window is still dark", "The dawn comes slowly near"],
      ],
      verse1: [
        ["I turn off the glow of my phone", "And stare at the ceiling"],
        ["My thoughts chase round and round", "Sleep slips farther away"],
      ],
      pre: [
        ["I replay the words of today", "And smile to myself"],
        ["This night nobody knows", "Please be on my side now"],
      ],
      chorus: [
        ["Alone in this room at dawn", "Hold today's me close"],
        ["A song spreading over the silence", "Keep this night for me"],
      ],
      verse2: [
        ["In the old photo on the wall", "I see myself smiling"],
        ["Through the gap in the window", "The cold dawn wind comes in"],
      ],
      bridge: [
        ["For someone it is time to sleep", "For me it is a waking night"],
        ["When dawn comes, just for a while", "I'll try closing my eyes"],
      ],
      finalExtra: [
        ["When this quiet night passes", "Tomorrow will come find me"],
        ["I know I'm not alone", "This song is here with me"],
      ],
      outro: [
        ["Before the window lightens up", "Close my eyes a little now"],
        ["Quiet dawn, goodbye", "See you again tomorrow night"],
      ],
    },
  },

  /* 17. 청춘·도전과 꿈 */
  {
    id: "challenge",
    emoji: "🏆",
    label: "청춘·도전과 꿈",
    story: "땀 흘린 연습실과 무대 위에서 꿈을 향해 다시 일어서는 도전의 이야기",
    keywords: ["도전", "무대", "오디션", "연습", "노력", "꿈을 향", "challenge", "stage", "audition", "dream big"],
    instrument: { ko: "힘찬 드럼과 신나는 일렉기타, 상승하는 신스 브라스", en: "driving drums, energetic electric guitar, and rising synth brass" },
    ko: {
      intro: [
        ["연습실 불빛은 꺼지지 않아", "오늘도 땀방울 흘려"],
        ["무대 위 조명이 켜지면", "내 심장이 크게 뛰어"],
      ],
      verse1: [
        ["넘어진 곳에 다시 서서", "먼지를 털어 내고서"],
        ["눈물은 삼키고 웃으며", "한 번 더 크게 노래해"],
      ],
      pre: [
        ["누가 뭐라 해도 괜찮아", "나는 나를 믿을 거야"],
        ["지금은 작은 불빛도", "결국엔 별이 될 거야"],
      ],
      chorus: [
        ["꿈을 향해 달려가요", "넘어져도 다시 일어나"],
        ["뜨거운 이 가슴으로", "무대 위를 환히 밝혀요"],
      ],
      verse2: [
        ["새벽 연습실 거울 앞", "지친 나를 보고 웃어"],
        ["몇 번을 다시 넘어져도", "난 포기할 수 없잖아"],
      ],
      bridge: [
        ["무대 조명이 꺼진 뒤에도", "이 노래는 계속돼요"],
        ["포기하고 싶던 그 순간", "너의 박수가 들려와"],
      ],
      finalExtra: [
        ["한 번 더 힘껏 노래해", "오늘의 나를 꼭 믿어"],
        ["꿈은 아직 끝나지 않아", "우리의 무대는 여기야"],
      ],
      outro: [
        ["불을 끄고 문을 닫아도", "이 노래는 남아 있어"],
        ["다음 무대에서 만나", "꼭 웃으며 인사해요"],
      ],
    },
    en: {
      intro: [
        ["The practice room light never goes out", "I sweat it out again today"],
        ["When the stage lights turn on", "My heart beats loud and fast"],
      ],
      verse1: [
        ["Standing again where I had fallen", "Brushing off the dust"],
        ["Swallowing tears and smiling", "I sing one more time, louder now"],
      ],
      pre: [
        ["Whatever they say, it's alright", "I will believe in myself"],
        ["Even a small light right now", "Will become a star at last"],
      ],
      chorus: [
        ["Run toward the dream", "Even if I fall, I get up again"],
        ["With this burning heart of mine", "Light up the stage"],
      ],
      verse2: [
        ["Before the mirror in the dawn practice room", "I look at tired me and smile"],
        ["No matter how many times I fall", "I cannot give it up"],
      ],
      bridge: [
        ["Even after the stage lights go out", "The song keeps going on"],
        ["That moment I wanted to quit", "I hear your applause"],
      ],
      finalExtra: [
        ["Sing one more time with all my might", "Believe in today's me"],
        ["The dream is not over yet", "Our stage is right here"],
      ],
      outro: [
        ["Even with the lights off and doors closed", "This song will still remain"],
        ["See you on the next stage", "We'll smile and say hello"],
      ],
    },
  },

  /* 18. 결혼·평생의 약속 */
  {
    id: "wedding",
    emoji: "💍",
    label: "결혼·평생의 약속",
    story: "꽃길 위에서 손을 잡고, 평생을 함께하자는 약속을 건네는 결혼식 이야기",
    keywords: ["결혼", "웨딩", "신부", "신랑", "반지", "평생", "wedding", "bride", "groom", "marriage", "vow"],
    instrument: { ko: "맑은 피아노와 스트링, 반짝이는 하프와 벨", en: "bright piano, strings, shimmering harp, and bells" },
    ko: {
      intro: [
        ["흰 꽃이 가득한 길 위로", "우리 둘이서 걸어가"],
        ["오늘 이 순간을 위해", "얼마나 기다렸는지"],
      ],
      verse1: [
        ["떨리는 손을 꼭 잡고", "우리 눈을 마주 보며"],
        ["오늘부터 내 사람이야", "약속해 줄게 평생을"],
      ],
      pre: [
        ["울컥하는 마음을 안고", "한 걸음씩 나아가요"],
        ["이제 혼자가 아니야", "내 손을 꼭 잡아 줘요"],
      ],
      chorus: [
        ["평생을 함께하자는", "그 말이 나의 전부야"],
        ["오늘 우리의 이 약속", "영원히 변하지 않아"],
      ],
      verse2: [
        ["반지를 끼며 웃는 네 얼굴", "내가 더더욱 행복해"],
        ["함께 걷는 이 길 위에", "꽃길처럼 펼쳐져요"],
      ],
      bridge: [
        ["다투는 날이 있어도", "손을 절대 놓지 않을게"],
        ["세월이 지나고 늙어도", "너의 손을 꼭 잡을게"],
      ],
      finalExtra: [
        ["오늘 우리를 축복해", "박수 소리 가득해요"],
        ["사랑해요 내 사람아", "평생 곁에 있어 줄게"],
      ],
      outro: [
        ["마지막 꽃잎이 날려도", "우리는 영원히 함께"],
        ["다음 생에도 너와 나", "다시 함께 걷고 싶어"],
      ],
    },
    en: {
      intro: [
        ["On the path full of white flowers", "The two of us walk on"],
        ["For this very moment today", "How long we waited"],
      ],
      verse1: [
        ["Holding your trembling hand so tight", "Looking into each other's eyes"],
        ["From today you are my person", "I promise you a lifetime"],
      ],
      pre: [
        ["Holding this overwhelming heart", "We take one step at a time"],
        ["Now I am not alone", "Please hold my hand so tight"],
      ],
      chorus: [
        ["To spend my whole life together", "Those words are all of me"],
        ["This promise of ours today", "Will never ever change"],
      ],
      verse2: [
        ["Your smiling face as I slip on the ring", "I am even happier"],
        ["The road we walk together", "Opens up like a path of flowers"],
      ],
      bridge: [
        ["Even on days we may argue", "I will never let go of your hand"],
        ["Through the years and when we grow old", "I will hold your hand so tight"],
      ],
      finalExtra: [
        ["Bless us today, everyone", "Applause fills up the room"],
        ["I love you, my person", "I will stay by your side for life"],
      ],
      outro: [
        ["Even as the last petals fly", "We are together always"],
        ["In the next life too, you and I", "I want to walk together"],
      ],
    },
  },

  /* 19. 고향·어릴 적 골목 */
  {
    id: "childhood",
    emoji: "🏘️",
    label: "고향·어릴 적 골목",
    story: "해 질 녘 골목길에서 쫄래쫄래 뛰놀던 어릴 적 동네의 추억",
    keywords: ["어릴 적", "어린 시절", "골목", "동네", "옛날", "추억", "childhood", "alley", "old neighbor"],
    instrument: { ko: "동요 같은 피아노 멜로디와 어쿠스틱 기타, 먼 마을의 앰비언스", en: "playful piano melody, acoustic guitar, and distant village ambience" },
    ko: {
      intro: [
        ["해 질 녘 골목길 끝에서", "누군가 나를 불러요"],
        ["어릴 적 동네 골목길", "그 향기가 떠올라요"],
      ],
      verse1: [
        ["쫄래쫄래 뛰어놀던 길", "구슬치기 하던 마당"],
        ["해가 지면 불러 대도", "대답 없던 그 시절이"],
      ],
      pre: [
        ["엄마의 밥 짓는 냄새", "아직도 코끝에 남아"],
        ["그때로 돌아가고 싶어", "이 마음은 참 간절해"],
      ],
      chorus: [
        ["어릴 적 골목길 위에서", "우리 다시 만나 볼까요"],
        ["그리운 동네 친구들", "모두 잘 지내고 있니"],
      ],
      verse2: [
        ["물총 싸움 하던 여름", "그 땀 냄새가 그리워"],
        ["골목 끝 구멍가게에서", "사탕 하나가 세상 전부"],
      ],
      bridge: [
        ["동네를 벗어나 멀리 와도", "내 마음은 그대로야"],
        ["해 질 녘 놀이터 그네", "아직도 흔들리고 있어"],
      ],
      finalExtra: [
        ["어릴 적 그 골목길로", "내 마음이 달려가요"],
        ["추억아 안녕 잘 있니", "오늘도 너를 불러요"],
      ],
      outro: [
        ["커진 내가 돌아가도", "이 골목은 그대로야"],
        ["어릴 적 나에게 안녕", "잘 자라서 인사해요"],
      ],
    },
    en: {
      intro: [
        ["At the end of the alley at sunset", "Someone is calling me"],
        ["The old neighborhood alley", "That scent comes back to me"],
      ],
      verse1: [
        ["The road where I ran and skipped along", "The yard where we played marbles"],
        ["Even when the sun went down and called", "That time with no reply"],
      ],
      pre: [
        ["The smell of my mother's cooking rice", "Still stays in my nose"],
        ["I want to go back to that time", "This heart is longing so"],
      ],
      chorus: [
        ["On the alley of my childhood", "Shall we meet again someday"],
        ["Dear friends of that old town", "Are you all doing well"],
      ],
      verse2: [
        ["The summer of our water gun fights", "I miss that smell of sweat"],
        ["The little shop at the alley's end", "One candy was the whole world"],
      ],
      bridge: [
        ["Even far from that old town", "My heart stays just the same"],
        ["The swing at the sunset playground", "Is still swaying now"],
      ],
      finalExtra: [
        ["To that alley of my childhood", "My heart runs back again"],
        ["Memory, hello, how are you", "I call you again today"],
      ],
      outro: [
        ["Even grown up and coming back", "This alley is the same"],
        ["Hello to my childhood me", "You grew up well, I say"],
      ],
    },
  },

  /* 20. 다시 시작·새 출발 */
  {
    id: "restart",
    emoji: "🔁",
    label: "다시 시작·새 출발",
    story: "실패와 아픔을 뒤로하고, 두 번째 첫걸음을 내딛는 새 출발의 이야기",
    keywords: ["다시 시작", "새 출발", "재기", "두 번째", "극복", "이겨", "restart", "second chance", "start again", "try again"],
    instrument: { ko: "잔잔한 피아노로 시작해 점점 커지는 스트링과 드럼", en: "quiet piano building into soaring strings and drums" },
    ko: {
      intro: [
        ["주저앉았던 그 자리에서", "다시 한 번 일어나요"],
        ["넘어진 그 자국 위로", "새싹이 훌쩍 돋아나"],
      ],
      verse1: [
        ["실패란 이름의 벽 앞에", "한참 동안 울었어요"],
        ["터진 무릎 털고 일어나", "한 걸음 더 나아가요"],
      ],
      pre: [
        ["어제의 나는 넘어졌어", "오늘도 다시 일어나"],
        ["두 번째 기회가 왔어", "꼭 놓치지 않을 거야"],
      ],
      chorus: [
        ["다시 시작하는 거야", "다시 일어서는 거야"],
        ["새 출발 앞에 선 나는", "이제는 두렵지 않아"],
      ],
      verse2: [
        ["넘어진 횟수만큼 나는", "전보다 더 단단해졌어"],
        ["먼지 묻은 어제를 털고", "새 문을 활짝 열어요"],
      ],
      bridge: [
        ["처음엔 남들보다 느려도", "괜찮아 나만의 길이야"],
        ["차가운 바람이 불어도", "나는 멈추지 않아요"],
      ],
      finalExtra: [
        ["두 번째 첫걸음 떼는", "오늘의 내가 참 좋아"],
        ["새 출발 노래를 불러", "다시 힘껏 뛰어 볼 거야"],
      ],
      outro: [
        ["문을 열고 밖으로 나가", "새로운 아침이 왔어"],
        ["다시 시작하는 오늘이", "내일을 빛나게 해요"],
      ],
    },
    en: {
      intro: [
        ["From the place where I had fallen", "I stand up once again"],
        ["Above the marks where I once fell", "A little sprout comes up"],
      ],
      verse1: [
        ["Before the wall named failure", "I cried for such a long time"],
        ["I brush off my scraped knees and rise", "One more step forward now"],
      ],
      pre: [
        ["Yesterday's me fell down again", "Today I rise once more"],
        ["A second chance has come to me", "I won't let it slip by"],
      ],
      chorus: [
        ["This is a brand new start", "I am standing up again"],
        ["Standing here before the new start", "I am no longer afraid"],
      ],
      verse2: [
        ["As many times as I have fallen", "I have grown even stronger"],
        ["Dusting off the dusty yesterday", "I open a brand new door"],
      ],
      bridge: [
        ["Even if I'm slower than the rest", "It's okay, my own road"],
        ["Even when the cold wind blows", "I will not stop at all"],
      ],
      finalExtra: [
        ["Taking a second first step", "I love today's me so"],
        ["I sing a song of a new start", "I will run hard again"],
      ],
      outro: [
        ["I open the door and step outside", "A brand new morning is here"],
        ["Today that starts again", "Makes tomorrow shine so bright"],
      ],
    },
  },
];

/* ------------------------------------------------------------------ */
/*  분위기별 시적 한 줄 (Pre-Chorus 에 끼워 넣어 감정을 맞춘다)          */
/* ------------------------------------------------------------------ */

const MOOD_POETIC: Record<LyricMoodId, Record<LyricBankLang, string[]>> = {
  heartbreak: {
    ko: ["가슴 깊은 곳에 시린 바람이 불어", "눈물 한 방울이 별처럼 번지고", "슬픔도 사랑이었음을 알게 돼"],
    en: ["A cold wind blows through the depths of my heart", "A single tear spreads out like a star", "I learn that even sorrow was love"],
  },
  love: {
    ko: ["설렘이 봄바람처럼 불어와", "네 이름 한 글자에 마음이 떨려", "사랑이란 말이 입가에 머물러"],
    en: ["A flutter blows in like a spring breeze", "My heart trembles at the letters of your name", "The word love lingers on my lips"],
  },
  hope: {
    ko: ["작은 불씨 하나가 별이 되어", "어둠이 길어도 빛은 오고 있어", "다시 일어설 용기가 차올라"],
    en: ["One small ember becomes a star", "Though the night is long, the light is coming", "Courage rises up to stand again"],
  },
  party: {
    ko: ["오늘 밤 리듬에 마음을 맡겨", "반짝이는 불빛이 우리를 불러", "지금 이 순간을 멈추지 마"],
    en: ["Tonight let your heart ride the rhythm", "Shimmering lights are calling us", "Don't stop this very moment"],
  },
  dreamy: {
    ko: ["안개처럼 번지는 밤하늘 아래", "꿈과 현실의 경계를 걷다가", "달빛이 내 맘을 조용히 감싸"],
    en: ["Under a night sky spreading like mist", "Walking the border of dream and reality", "Moonlight quietly wraps my heart"],
  },
  epic: {
    ko: ["거대한 물결이 우리를 부르네", "멀고 먼 길 위에 운명이 빛나", "하늘 끝까지 소리 높여 외쳐"],
    en: ["A mighty wave calls out to us", "On a long and distant road, destiny shines", "Shout out until the edge of the sky"],
  },
  longing: {
    ko: ["가슴 한켠에 그리움이 번져", "그 시절 어딘가에 네가 있어", "달빛 따라 그리움이 흘러와"],
    en: ["Longing spreads through a corner of my heart", "Somewhere in those days, you are still there", "Along the moonlight, longing flows to me"],
  },
  comfort: {
    ko: ["괜찮단 말에 마음이 녹아", "토닥이는 손길이 잠을 재워", "내일은 조금 더 맑아질 거야"],
    en: ["Those words it's okay melt my heart", "A pat on my back rocks me to sleep", "Tomorrow will be a little clearer"],
  },
  nostalgia: {
    ko: ["낡은 사진 속 햇살이 번져", "그때 우리가 참 좋았어", "추억이란 이름으로 안아 봐"],
    en: ["Old sunlight spreads across faded photos", "We were so good back then", "I hold it close under the name of memory"],
  },
  gratitude: {
    ko: ["감사하다는 말이 모자라", "받은 사랑을 노래합니다", "이 마음 가득한 은혜 감사해"],
    en: ["The words thank you are not enough", "I sing about the love I received", "My heart is full of grace and thanks"],
  },
  anger: {
    ko: ["차오르는 울분을 삼키지 마", "소리쳐 부숴 버려 이 밤을", "통쾌하게 웃어 버리는 거야"],
    en: ["Don't swallow the anger rising inside", "Shout and break this night apart", "Throw your head back and laugh it off"],
  },
  loneliness: {
    ko: ["켜지 않은 불빛 속에 앉아", "빈 방 가득 쓸쓸함이 차고", "아무도 없는 밤이 길어"],
    en: ["Sitting in the light I never turned on", "Loneliness fills this empty room", "The night without anyone is so long"],
  },
  healing: {
    ko: ["따뜻한 차 한 잔에 마음을 놓고", "창문 열어 신선한 바람 마셔", "천천히 숨 쉬며 나를 안아 봐"],
    en: ["Let my heart rest beside a warm cup of tea", "Open the window and breathe the fresh air", "Breathe slow and hold yourself close"],
  },
  reunion: {
    ko: ["다시 만난 너의 두 손을 잡고", "변한 것 없이 웃어 주는 너", "우리의 약속을 다시 새겨"],
    en: ["I hold your two hands, meeting you again", "You smile like nothing ever changed", "We write our promise once again"],
  },
  rebellion: {
    ko: ["정해진 길은 걷지 않아", "내 멋대로 달려갈 거야", "목소리 높여 자유를 외쳐"],
    en: ["I won't walk the road they set for me", "I'll run wherever my heart says", "Lift my voice and shout for freedom"],
  },
  mystery: {
    ko: ["어둠 속에 숨은 그림자 하나", "촛불이 흔들릴 때마다", "비밀은 조용히 다가와"],
    en: ["A shadow hiding in the dark", "Every time the candle flickers", "A secret quietly comes closer"],
  },
};

/** 장르별 마지막 후렴 끝에 붙는 짧은 애드리브 (장르 색을 가사에 살짝 얹는다) */
const GENRE_ADLIB: Record<string, Record<LyricBankLang, string>> = {
  kpop: { ko: "(Oh-oh-oh, yeah)", en: "(Oh-oh-oh, yeah)" },
  ballad: { ko: "(Ooh-ooh)", en: "(Ooh-ooh)" },
  rockballad: { ko: "(Whoa-oh-oh)", en: "(Whoa-oh-oh)" },
  indie: { ko: "(La-la-la)", en: "(La-la-la)" },
  trot: { ko: "(얼씨구 좋다, 신명난다!)", en: "(Hey-ya, hey-ya!)" },
  hiphop: { ko: "(Yeah, uh)", en: "(Yeah, uh)" },
  band: { ko: "(Whoa-oh-oh!)", en: "(Whoa-oh-oh!)" },
  citypop: { ko: "(Ooh-ooh, woah)", en: "(Ooh-ooh, woah)" },
  edm: { ko: "(Hey! Hey!)", en: "(Hey! Hey!)" },
  folk: { ko: "(La-la-la)", en: "(La-la-la)" },
  ccm: { ko: "(Alleluia)", en: "(Alleluia)" },
  jazzost: { ko: "(Mmm...)", en: "(Mmm...)" },
  lofi: { ko: "(Mmm...)", en: "(Mmm...)" },
};

const MOOD_ORDER: LyricMoodId[] = LYRIC_MOOD_IDS;

const MOOD_DEFAULT_THEME: Record<LyricMoodId, string> = {
  heartbreak: "rain",
  love: "firstlove",
  hope: "hope",
  party: "youth",
  dreamy: "drive",
  epic: "hope",
  longing: "hometown",
  comfort: "comfort",
  nostalgia: "childhood",
  gratitude: "faith",
  anger: "restart",
  loneliness: "dawnroom",
  healing: "sea",
  reunion: "friends",
  rebellion: "drive",
  mystery: "dawnroom",
};

/* ------------------------------------------------------------------ */
/*  자유 줄거리 키워드 추출 · 한국어 조사 처리                          */
/* ------------------------------------------------------------------ */

const PARTICLE_SUFFIXES = ["처럼", "에서", "에게", "으로", "까지", "부터", "하고", "보다", "이랑", "은", "는", "이", "가", "을", "를", "의", "에", "와", "과", "도", "만", "로"];
const SINGLE_OK = new Set(["비", "밤", "별", "꿈", "빛", "꽃", "봄", "눈", "달", "손", "길", "집", "숲", "물", "불", "산", "강", "해", "별", "너"]);
const STOP_WORDS = new Set([
  "그리고", "그래서", "하지만", "그러면", "오늘", "내일", "어제", "우리", "나의", "너의", "그대", "마음", "이야기", "한다", "하는", "있는",
  "없는", "된다", "같은", "정말", "너무", "아주", "조금", "다시", "함께", "위한", "대한", "관한", "처럼", "때문", "그때", "여기", "거기",
  "저기", "이런", "그런", "저런", "무슨", "어떤", "누가", "무엇", "사람", "노래", "가사", "about", "the", "and", "for", "with", "that",
  "this", "from", "into", "song", "lyrics", "write", "make", "please",
]);
const VERBISH = /(하는|되는|있는|없는|하던|되던|했던|같은|싶은|보는|주는|받는|가는|오는|내리는|울고|웃고|걷고|달리|떠나|헤어|하지|해줘|하자|하네|한다|된다|있다|없다|싶다|같다|이다|아니다|좋다|보자|가자|오자|주자|했어|었어|았어|겠어)$/;

function isHangulWord(word: string): boolean {
  return /^[가-힣]+$/.test(word);
}

function hasBatchim(word: string): boolean {
  if (!word) return false;
  const code = word.charCodeAt(word.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

function josa(word: string, pair: "을/를" | "이/가" | "은/는" | "과/와" | "으로/로"): string {
  const [withBatchim, without] = pair.split("/");
  if (pair === "으로/로") {
    if (!isHangulWord(word)) return "로";
    const code = word.charCodeAt(word.length - 1);
    const jong = (code - 0xac00) % 28;
    return jong !== 0 && jong !== 8 ? "으로" : "로";
  }
  return hasBatchim(word) ? withBatchim : without;
}

function extractKeywords(text: string): string[] {
  const rawTokens = text.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawTokens) {
    const lower = raw.toLowerCase();
    if (STOP_WORDS.has(lower)) continue;
    if (/^[a-z]+$/.test(lower)) {
      if (lower.length >= 3 && !seen.has(lower)) {
        out.push(lower);
        seen.add(lower);
      }
      continue;
    }
    if (!isHangulWord(raw)) continue;
    if (VERBISH.test(raw)) continue;
    let word = raw;
    for (const suffix of PARTICLE_SUFFIXES) {
      if (word.length > suffix.length && word.endsWith(suffix)) {
        word = word.slice(0, word.length - suffix.length);
        break;
      }
    }
    if ((word.length >= 2 || SINGLE_OK.has(word)) && !STOP_WORDS.has(word) && !seen.has(word)) {
      out.push(word);
      seen.add(word);
    }
    if (out.length >= 2) break;
  }
  return out.slice(0, 2);
}

/* ------------------------------------------------------------------ */
/*  생성 로직                                                          */
/* ------------------------------------------------------------------ */

function pick<T>(pool: T[], n: number): T {
  const len = pool.length;
  return pool[((n % len) + len) % len];
}

/* 키워드 하나가 줄거리 안에 들어 있는지 판단한다.
   - 영문 키워드는 단어 경계에서만 맞는다 (예: “train ride”가 rain 주제로 오인되지 않게)
   - 한글 키워드는 기존처럼 부분 일치 */
function lyricKeywordHit(lower: string, keyword: string): boolean {
  const k = keyword.toLowerCase();
  if (/^[a-z0-9][a-z0-9 .'-]*$/.test(k)) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(lower);
  }
  return lower.includes(k);
}

function resolveTheme(story: string, moodId: LyricMoodId): { theme: LyricThemeDef; matched: boolean } {
  const lower = story.toLowerCase();
  let best: LyricThemeDef | null = null;
  let bestScore = 0;
  /* 동점이면 더 긴 키워드로 맞은 주제를 고른다 (예: 「다시 시작」은 youth 의 「시작」보다 restart 의 「다시 시작」) */
  let bestHitLen = 0;
  for (const theme of LYRIC_THEMES) {
    let score = 0;
    let hitLen = 0;
    let hits = 0;
    for (const keyword of theme.keywords) {
      const k = keyword.toLowerCase();
      if (lyricKeywordHit(lower, k)) {
        hits += 1;
        score += k.length >= 2 ? 2 : 1;
        if (k.length > hitLen) hitLen = k.length;
      }
    }
    /* 짧은 키워드 하나만 우연히 걸린 줄거리(예: 「…사장님의 하루」→ 「하루」)는 준비된 주제로 덮지 않고
       자유 줄거리로 다뤄 핵심 단어를 시적 구절에 녹인다. — 키워드 2개 이상 또는 3자 이상 키워드 */
    const accepted = hits >= 2 || hitLen >= 3;
    if (accepted && (score > bestScore || (score === bestScore && hitLen > bestHitLen))) {
      bestScore = score;
      bestHitLen = hitLen;
      best = theme;
    }
  }
  if (best) return { theme: best, matched: true };
  const fallback = LYRIC_THEMES.find((t) => t.id === MOOD_DEFAULT_THEME[moodId]) ?? LYRIC_THEMES[0];
  return { theme: fallback, matched: false };
}

/* 자유 줄거리에서 뽑은 핵심 단어를 시적 구절 안에 녹인다 (한국어는 8~12음절 유지) */
function customLineFor(keyword: string, lang: LyricBankLang, role: "intro" | "verse" | "chorus" | "outro", seed: number): string {
  const kw = keyword;
  const hangul = isHangulWord(kw);
  if (lang === "ko") {
    if (role === "verse") {
      return pick(
        [
          `${kw}처럼 번지는 마음`,
          `가슴에 남는 ${kw}`,
          `${kw} 곁에 머문 긴 이 밤`,
          `오늘도 ${kw} 닮은 노래`,
        ],
        seed,
      );
    }
    if (role === "chorus") {
      return pick(
        [
          `${kw}처럼 밝아진 마음`,
          `가슴에 빛나는 ${kw}`,
          ...(kw.length <= 3 ? [`${kw}처럼 피어난 우리 사랑`] : []),
          hangul ? `이 마음 ${kw}${josa(kw, "으로/로")} 물들어` : `이 마음 속 ${kw}에 물들어`,
        ],
        seed,
      );
    }
    if (role === "intro") {
      return pick(
        [
          `${kw}처럼 번지는 마음`,
          `가슴에 ${kw} 안고 오늘도`,
          `곁에 머문 ${kw}의 기억`,
        ],
        seed,
      );
    }
    return pick(
      [
        `가슴에 ${kw} 안고 살게`,
        `${kw}처럼 빛나는 내일로`,
        hangul && kw.length <= 3 ? `${kw}${josa(kw, "을/를")} 품에 안고 걸어가` : `그 꿈 ${kw} 안고 걸어가`,
      ],
      seed,
    );
  }
  if (role === "verse") {
    return pick(
      [`With ${kw} blooming in my heart`, `${kw} stays with me through the night`, `I carry ${kw} in every line`],
      seed,
    );
  }
  if (role === "chorus") {
    return pick(
      [`Like ${kw}, this heart keeps blooming`, `${kw} shines in every word I sing`, `With ${kw} in every beat of my heart`],
      seed,
    );
  }
  if (role === "intro") {
    return pick(
      [`Carrying ${kw} like a light through the night`, `Holding the word ${kw} close to my heart`, `With ${kw} on my mind`],
      seed,
    );
  }
  return pick(
    [`I'll hold on to the name of ${kw}`, `With ${kw} in my heart, I keep walking`, `The thought of ${kw} leads me on`],
    seed,
  );
}

function instrumentalTip(tag: string, theme: LyricThemeDef, mood: LyricMood, lang: LyricBankLang): string {
  const t = tag.toLowerCase();
  const inst = theme.instrument[lang];
  if (lang === "ko") {
    if (t.includes("intro")) return `${inst}로 문을 열고, ${mood.label} 분위기의 공기를 깔아요.`;
    if (t.includes("pre-chorus")) return "악기를 한 겹씩 더해 텐션을 끌어올려요.";
    if (t.includes("post-chorus")) return "신스·악기 훅으로 리듬을 이어가요.";
    if (t.includes("final")) return "모든 악기와 화음을 풀가동해 최고조로 끌어올려요.";
    if (t.includes("chorus")) return `${inst}가 중심이 되어 멜로디를 활짝 펼쳐요.`;
    if (t.includes("bridge")) return "편성을 비우거나 반대로 키워 반전을 만들어요.";
    if (t.includes("outro")) return "잔향을 길게 남기며 여운 속에 마무리해요.";
    if (t.includes("verse")) return "메인 악기로 멜로디를 차분히 들려줘요.";
    return `${inst}의 분위기를 이어가요.`;
  }
  if (t.includes("intro")) return `Open with ${inst}, setting the air of "${mood.label}".`;
  if (t.includes("pre-chorus")) return "Layer instruments one by one to build the tension.";
  if (t.includes("post-chorus")) return "Carry the rhythm with a synth or instrumental hook.";
  if (t.includes("final")) return "Bring in everything for the peak final section.";
  if (t.includes("chorus")) return `Let ${inst} carry the melody wide open.`;
  if (t.includes("bridge")) return "Strip the arrangement back or lift it for a turnaround.";
  if (t.includes("outro")) return "Close with long reverb and a lingering tail.";
  if (t.includes("verse")) return "Present the melody calmly on the main instrument.";
  return `Continue the mood of ${inst}.`;
}

/* ------------------------------------------------------------------ */
/*  구조 템플릿 5개국어 (ja · fr · hi · zh · es)                        */
/*  완성 가사를 지어내지 않고, 선택 장르의 Suno v6 8구간 태그 + 그 언어의 */
/*  짧은 작사 가이드/예시만 보여 준다. (완성은 AI 버튼·외부 요청문으로)   */
/* ------------------------------------------------------------------ */

/** 완성 가사와 같은 순서 · 같은 Suno v6 콜론 연출 태그 8개 */
const TEMPLATE_SECTION_TAGS = [
  "[Intro: soft instrumental build]",
  "[Verse 1: intimate close-mic vocal]",
  "[Pre-Chorus: rising tension]",
  "[Chorus: layered harmonies, soaring vocal]",
  "[Verse 2: intimate close-mic vocal, added texture]",
  "[Bridge: stripped down]",
  "[Final Chorus: full intensity]",
  "[Outro: clean ending]",
];

interface LyricTemplatePack {
  headline: string;
  /** 8구간 순서(Intro · Verse 1 · Pre-Chorus · Chorus · Verse 2 · Bridge · Final Chorus · Outro)별 안내/예시 2줄 */
  sections: string[][];
}

const LYRIC_TEMPLATES: Record<LyricTemplateLang, LyricTemplatePack> = {
  ja: {
    headline: "🎼 日本語 歌詞 構成テンプレート — 完成した歌詞ではなく骨組みです",
    sections: [
      ["（静かなイントロ — 雨の音、遠い街の灯り）", "※ 場面の空気を 5〜7 モーラの短い言葉で描く"],
      ["（1番 — 具体的な場面と記憶を4行で）", "例：濡れた窓に　君の面影が浮かぶ"],
      ["（サビ前 — 感情を高める2行）", "例：言えなかった言葉が　喉の奥で震える"],
      ["（サビ — 曲名や核心の言葉を繰り返す4行）", "例：雨の夜に　もう一度　君に会いたい"],
      ["（2番 — 1番と違う場面・視点を4行で）", "例：傘を閉じて　空を見上げた朝"],
      ["（ブリッジ — 流れを変える転換の2行）", "例：時が過ぎても　消えない声がある"],
      ["（ラストサビ — 曲名を繰り返し、一番高い感情で）", "例：雨の夜に　もう一度　君を抱きしめたい"],
      ["（アウトロ — 余韻を残す2行）", "例：雨が上がり　星がまた灯る"],
    ],
  },
  fr: {
    headline: "🎼 Modèle de structure de paroles en français — une ossature, pas des paroles complètes",
    sections: [
      ["(Ouverture douce — la pluie sur la vitre, des lumières lointaines)", "※ Deux lignes de 8~12 syllabes, une image simple"],
      ["(Couplet 1 — une scène précise et un souvenir, 4 lignes)", "Ex. : Sous la pluie, ton ombre glisse sur le mur"],
      ["(Pré-refrain — la tension monte en deux lignes)", "Ex. : Les mots que je n'ai pas dits tremblent encore"],
      ["(Refrain — le titre et l'image clé répétés, 4 lignes)", "Ex. : Sous la pluie, reviens-moi une dernière fois"],
      ["(Couplet 2 — une autre scène, un autre regard, 4 lignes)", "Ex. : J'ai fermé mon parapluie en levant les yeux"],
      ["(Pont — un virage en deux lignes)", "Ex. : Même quand le temps passe, ta voix ne s'efface pas"],
      ["(Refrain final — répète le titre, l'émotion au sommet)", "Ex. : Sous la pluie, tiens-moi encore une dernière fois"],
      ["(Outro — laisse une trace, deux lignes)", "Ex. : La pluie s'arrête et les étoiles se rallument"],
    ],
  },
  hi: {
    headline: "🎼 हिन्दी गीत संरचना टेम्पलेट — यह पूरा गीत नहीं, केवल ढाँचा है",
    sections: [
      ["(धीमा प्रवेश — बारिश की आवाज़, दूर की रोशनी)", "※ 8~12 अक्षरों में दो पंक्तियाँ, एक सरल दृश्य"],
      ["(अंतरा 1 — एक ठोस दृश्य और याद, 4 पंक्तियाँ)", "उदा. : भीगी खिड़की पर तेरी परछाईं डोलती है"],
      ["(कोरस से पहले — भावना बढ़ाने वाली 2 पंक्तियाँ)", "उदा. : अनकही बातें गले में अटकी रहती हैं"],
      ["(मुखड़ा — शीर्षक और मुख्य पंक्ति दोहराएँ, 4 पंक्तियाँ)", "उदा. : बारिश की रात, लौट आओ एक बार"],
      ["(अंतरा 2 — दूसरा दृश्य और नया दृष्टिकोण, 4 पंक्तियाँ)", "उदा. : छाता बंद कर आसमान को निहारा"],
      ["(पुल — मोड़ लाने वाली 2 पंक्तियाँ)", "उदा. : समय बीत जाए फिर भी आवाज़ मिटती नहीं"],
      ["(अंतिम मुखड़ा — शीर्षक दोहराएँ, सबसे ऊँची भावना)", "उदा. : बारिश की रात, एक बार फिर थाम लो मुझे"],
      ["(अंत — याद छोड़ती 2 पंक्तियाँ)", "उदा. : बारिश थमी, तारे फिर जल उठे"],
    ],
  },
  zh: {
    headline: "🎼 中文歌词结构模板 — 只是骨架，不是完整歌词",
    sections: [
      ["（安静的开场——雨声、远处的灯火）", "※ 用 7~12 字写两行，先铺一个画面"],
      ["（主歌1——具体的场景与回忆，4行）", "例：雨打窗前　你的影子还在摇晃"],
      ["（副歌前——情绪抬起的两行）", "例：没说出口的话　还卡在喉咙里"],
      ["（副歌——标题和核心句重复，4行）", "例：雨夜里　再回到我身边一次"],
      ["（主歌2——换个场景、换个视角，4行）", "例：收起雨伞　抬头看见微亮的晨光"],
      ["（桥段——转折的两行）", "例：时间走远　你的声音还在耳边"],
      ["（最后副歌——重复标题，情绪最高点）", "例：雨夜里　再紧紧拥抱我一次"],
      ["（尾声——留下余味的两行）", "例：雨停了　星星又重新亮起"],
    ],
  },
  es: {
    headline: "🎼 Plantilla de estructura de letra en español — es un esqueleto, no la letra completa",
    sections: [
      ["(Entrada suave — la lluvia en el cristal, luces lejanas)", "※ Dos líneas de 8~12 sílabas, una imagen sencilla"],
      ["(Verso 1 — una escena concreta y un recuerdo, 4 líneas)", "Ej.: Bajo la lluvia tu sombra tiembla en la pared"],
      ["(Pre-coro — la emoción sube en dos líneas)", "Ej.: Las palabras que callé aún queman en la garganta"],
      ["(Coro — el título y la frase clave repetidos, 4 líneas)", "Ej.: En la noche de lluvia, vuelve junto a mí"],
      ["(Verso 2 — otra escena, otra mirada, 4 líneas)", "Ej.: Cerré el paraguas y miré hacia el cielo"],
      ["(Puente — un giro en dos líneas)", "Ej.: Aunque pase el tiempo, tu voz no se borra"],
      ["(Coro final — repite el título, la emoción más alta)", "Ej.: En la noche de lluvia, abrázame otra vez"],
      ["(Outro — deja un eco, dos líneas)", "Ej.: La lluvia cesa y las estrellas vuelven a brillar"],
    ],
  },
};

function buildTemplateResult(args: {
  storyText: string;
  lang: LyricTemplateLang;
  theme: LyricThemeDef;
  matched: boolean;
  customKeywords: string[];
}): LyricDraftResult {
  const { storyText, lang, theme, matched, customKeywords } = args;
  const pack = LYRIC_TEMPLATES[lang];
  const meta = lyricLangMeta(lang);
  const sections: LyricSection[] = TEMPLATE_SECTION_TAGS.map((tag, i) => ({
    tag,
    lines: [...pack.sections[i]],
  }));
  const themeLine = matched
    ? `${theme.emoji} ${theme.label}`
    : storyText
      ? sliceGraphemes(storyText.replace(/\s+/g, " "), 60)
      : `${theme.emoji} ${theme.label}`;
  const header = [
    pack.headline,
    `✨ [AI 맞춤 작사 + 스타일 프롬프트] 버튼이나 [Claude·ChatGPT용 요청문 복사]로 ${meta.nativeLabel} 완성 가사를 받아 보세요.`,
    `📏 ${meta.syllableGuide}`,
    `🎨 ${meta.poeticNote}`,
    `📖 주제: ${themeLine}`,
    "",
  ].join("\n");
  const body = sections.map((s) => `${s.tag}\n${s.lines.join("\n")}`).join("\n\n");
  return {
    lang,
    isInstrumental: false,
    isTemplate: true,
    matchedPreset: matched,
    themeId: theme.id,
    themeEmoji: theme.emoji,
    themeLabel: theme.label,
    fullText: `${header}\n${body}`,
    tagsText: TEMPLATE_SECTION_TAGS.join("\n"),
    sections,
    customKeywords,
  };
}

export function buildLyricResult(opts: {
  story: string;
  lang: LyricLang;
  genre: LyricGenre;
  mood: LyricMood;
  vocalId: string;
  seed: number;
}): LyricDraftResult {
  const { story, lang, genre, mood, vocalId, seed } = opts;
  const isInstrumental = vocalId === "instrumental";
  const storyText = story.trim();
  const { theme, matched } = resolveTheme(storyText, mood.id);
  const customKeywords = matched ? [] : extractKeywords(storyText);
  const moodIndex = MOOD_ORDER.indexOf(mood.id);
  const base = seed + (moodIndex >= 0 ? moodIndex : 0);
  /* 연주곡 가이드는 ko/en 문구가 준비돼 있고, 새 5개국어는 영문 가이드를 쓴다 */
  const bankLang: LyricBankLang = isCoreLyricLang(lang) ? lang : "en";

  if (isInstrumental) {
    const sections: LyricSection[] = genre.sections.map((s) => ({
      tag: s.tag,
      lines: [],
      desc: s.desc,
      tip: instrumentalTip(s.tag, theme, mood, bankLang),
    }));
    const header = [
      "🎹 연주곡 구조 가이드 (가사 없음)",
      `장르: ${genre.name}`,
      `분위기: ${mood.emoji} ${mood.label}`,
      `주제: ${matched ? theme.label : storyText || theme.label}`,
      `핵심 이미지: ${theme.instrument[bankLang]}`,
      "",
    ].join("\n");
    const body = sections.map((s) => `${s.tag} — ${s.desc}\n  · ${s.tip}`).join("\n\n");
    return {
      lang,
      isInstrumental: true,
      isTemplate: false,
      matchedPreset: matched,
      themeId: theme.id,
      themeEmoji: theme.emoji,
      themeLabel: theme.label,
      fullText: `${header}\n${body}`,
      tagsText: sections.map((s) => s.tag).join("\n"),
      sections,
      customKeywords,
    };
  }

  /* ja/fr/hi/zh/es — 완성 가사를 지어내지 않고 구조 템플릿을 돌려준다 */
  if (!isCoreLyricLang(lang)) {
    return buildTemplateResult({ storyText, lang, theme, matched, customKeywords });
  }

  const bank = theme[lang];
  const variant = (pool: string[][], salt: number) => [...pick(pool, base + salt)];

  let intro = variant(bank.intro, 0);
  let verse1 = variant(bank.verse1, 1);
  const preBase = pick(bank.pre, base + 2);
  const moodLine = pick(MOOD_POETIC[mood.id][lang], base + 1);
  const pre = preBase.length > 1 ? [preBase[0], moodLine, ...preBase.slice(1)] : [moodLine, ...preBase];
  let chorus = variant(bank.chorus, 0);
  const verse2 = variant(bank.verse2, 1);
  const bridge = variant(bank.bridge, 2);
  const finalExtra = variant(bank.finalExtra, 1);
  const adlib = GENRE_ADLIB[genre.id]?.[lang] ?? "";
  let outro = variant(bank.outro, 0);

  /* 자유 줄거리 핵심 단어를 Intro · Verse 1 · Chorus · Outro 시적 구절 안에 녹인다 */
  if (customKeywords.length > 0) {
    const verseKw = customKeywords[0];
    const chorusKw = customKeywords[1] ?? customKeywords[0];
    intro = [customLineFor(verseKw, lang, "intro", base), ...intro];
    verse1 = [verse1[0], customLineFor(verseKw, lang, "verse", base + 1), ...verse1.slice(1)];
    chorus = [chorus[0], customLineFor(chorusKw, lang, "chorus", base + 2), ...chorus.slice(1)];
    outro = [...outro, customLineFor(verseKw, lang, "outro", base + 1)];
  }

  const finalChorus = [...chorus, ...finalExtra, ...(adlib ? [adlib] : [])];

  /* Suno v6 검증 콜론 연출 태그 반영 */
  const sections: LyricSection[] = [
    { tag: "[Intro: soft instrumental build]", lines: intro },
    { tag: "[Verse 1: intimate close-mic vocal]", lines: verse1 },
    { tag: "[Pre-Chorus: rising tension]", lines: pre },
    { tag: "[Chorus: layered harmonies, soaring vocal]", lines: chorus },
    { tag: "[Verse 2: intimate close-mic vocal, added texture]", lines: verse2 },
    { tag: "[Bridge: stripped down]", lines: bridge },
    { tag: "[Final Chorus: full intensity]", lines: finalChorus },
    { tag: "[Outro: clean ending]", lines: outro },
  ];

  const fullText = sections.map((s) => `${s.tag}\n${s.lines.join("\n")}`).join("\n\n");
  const tagsText = sections.map((s) => s.tag).join("\n");

  return {
    lang,
    isInstrumental: false,
    isTemplate: false,
    matchedPreset: matched,
    themeId: theme.id,
    themeEmoji: theme.emoji,
    themeLabel: theme.label,
    fullText,
    tagsText,
    sections,
    customKeywords,
  };
}
