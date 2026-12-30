/* ================================================================== */
/*  💬 외부 Claude · ChatGPT 복사용 Suno 요청문 빌더                    */
/*  서버 AI 한도(API 키)를 쓰지 않고, 본인이 구독 중인 Claude/ChatGPT   */
/*  대화창에 그대로 붙여넣어 Suno용 제목·가사·스타일·제외 태그를 받    */
/*  도록 지금 고른 설정을 한 장의 요청문으로 정리한다.                 */
/* ================================================================== */

export const EXTERNAL_PROMPT_BUTTON_LABEL = "📋 Claude·ChatGPT용 요청문 복사";
export const EXTERNAL_PROMPT_TITLE_MAX = 80;

export interface ExternalSunoPromptInput {
  /** 장르 표시 이름 (예: 감성 발라드 · K-발라드) */
  genre: string;
  /** 분위기·감정 표시 (예: 💔 애절 · 이별) */
  mood: string;
  /** 보컬 표시 (예: 👩 여성 / 🎹 연주곡) */
  vocal: string;
  /** 템포 표시 (예: 장르 권장) */
  tempo: string;
  /** 장르·템포 기준 BPM */
  bpm: number;
  lang: "ko" | "en";
  /** 노래 제목 (선택 · 최대 80자 · 비우면 AI가 지어 준다) */
  title?: string;
  /** 주제·줄거리 (자유 입력 · 길어도 된다) */
  story?: string;
  /** 마스터링 친화 클린 믹스 여부 */
  cleanMix: boolean;
}

/** 노래 제목을 80자로 정리한다 (앞뒤 공백 제거 · 줄바꿈은 공백으로). */
export function normalizeExternalTitle(raw: string | undefined | null): string {
  return (raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, EXTERNAL_PROMPT_TITLE_MAX)
    .replace(/[\uD800-\uDBFF]$/, "");
}

export function buildExternalSunoPrompt(input: ExternalSunoPromptInput): string {
  const title = normalizeExternalTitle(input.title);
  const story = (input.story ?? "").trim();
  const langLabel = input.lang === "en" ? "English (영어)" : "한국어";
  const isInstrumental = input.vocal.includes("연주곡") || input.vocal.toLowerCase().includes("instrumental");

  const lines: string[] = [
    "당신은 Suno AI(Suno v6)용 노래를 만드는 전문 작사가이자 Suno 프롬프트 엔지니어입니다.",
    "아래 곡 설정을 바탕으로, Suno에 그대로 붙여넣을 수 있는 [노래 제목 · 완편 가사 · 영문 Suno Style Prompt · 영문 Exclude Styles]를 만들어 주세요.",
    "",
    "[곡 설정]",
    `- 장르: ${input.genre || "(자유)"}`,
    `- 분위기·감정: ${input.mood || "(자유)"}`,
    `- 보컬: ${input.vocal || "(자유)"}`,
    `- 템포: ${input.tempo || "(장르 권장)"} (약 ${input.bpm} BPM)`,
    `- 가사 언어: ${langLabel}`,
    `- 클린 믹스: ${input.cleanMix ? "예 — 발음 또렷·깔끔한 믹싱 태그를 Style/Exclude에 반영" : "아니오 — 곡 분위기에 맞는 질감 위주로"}`,
  ];

  if (title) {
    lines.push(`- 노래 제목(내가 정함 · 그대로 유지): ${title}`);
  } else {
    lines.push("- 노래 제목: 비워 두었어요 — 설정과 줄거리에 어울리는 제목을 함께 지어 주세요");
  }

  lines.push("", "[주제·줄거리]");
  if (story) {
    lines.push(story);
  } else {
    lines.push("비워 두었어요 — 장르와 분위기에 어울리는 주제·줄거리를 먼저 정한 뒤 가사를 써 주세요.");
  }

  lines.push(
    "",
    "[꼭 지켜 주세요]",
    title
      ? `1. 제목: 내가 정한 제목 「${title}」을 그대로 유지하고, 제목의 핵심 이미지·감정을 가사·후렴 훅·Style Prompt에 자연스럽게 녹여 주세요.`
      : "1. 제목: 가사와 어울리는 기억하기 쉬운 제목을 한 줄(20자 이내)로 지어 주세요.",
    `2. 가사: ${isInstrumental ? "연주곡이므로 가사 대신 구간별 편성·악기·전개 가이드를 써 주세요." : `${langLabel}로 완편 가사를 새로 창작하고, 아래 Suno v6 구간 태그를 그대로 사용해 주세요.`}`,
    isInstrumental
      ? "   [Intro] / [Verse 1] / [Pre-Chorus] / [Chorus] / [Verse 2] / [Bridge] / [Final Chorus] / [Outro]"
      : "   [Intro: soft instrumental build] / [Verse 1: intimate close-mic vocal] / [Pre-Chorus: rising tension] / [Chorus: layered harmonies, soaring vocal] / [Verse 2: intimate close-mic vocal, added texture] / [Bridge: stripped down] / [Final Chorus: full intensity] / [Outro: clean ending]",
    isInstrumental
      ? "3. 보컬: 연주곡이니 노래(가창)는 넣지 마세요."
      : input.lang === "en"
      ? "3. 영어 가사는 한 줄 6~10음절, 숨 쉬기 좋은 짧고 자연스러운 문장으로 쓰고 한국어를 섞지 마세요."
      : "3. 한국어 가사는 한 줄 8~12음절, 숨 쉬기 좋은 짧은 문장으로 쓰고 받침이 겹치는 어려운 단어는 피하세요. 숫자·약어는 한글로 풀어 쓰고(예: 2026 → 이천이십육), 억지로 영어를 섞지 마세요.",
    isInstrumental
      ? "4. 후렴(Chorus) 구간은 기억하기 쉬운 악기 멜로디 훅을 반복하도록 안내해 주세요."
      : "4. 후렴(Chorus)은 기억하기 쉬운 한두 줄 훅을 반복해 주세요.",
    "5. 기존 노래의 가사·제목·유명 아티스트 이름을 베끼거나 인용하지 마세요. 세상에 하나뿐인 새 가사로 써 주세요.",
    `6. Style Prompt는 Suno ‘Style of Music’ 칸에 붙여넣는 영문(English) 쉼표 태그 한 줄로 120~400자로 씁니다. 맨 앞에 ${isInstrumental ? "장르 → ~BPM 숫자 → instrumental, no vocals" : `언어(${input.lang === "en" ? "sung in English" : "sung in Korean"}) → 장르 → ~BPM 숫자 → 보컬 성별·질감`} → 핵심 악기 3~4개 → 분위기 → 믹싱 질감 순서로 담아 주세요. 한국어·문장형 서술·구간 태그·가사는 넣지 마세요.`,
    input.cleanMix
      ? "7. Exclude Styles는 영문 쉼표 태그 한 줄로, 장르에 안 맞는 요소와 muddy mix, clipping, auto-tune, excessive reverb, fade out 등 5~7개를 넣어 주세요."
      : "7. Exclude Styles는 영문 쉼표 태그 한 줄로, 장르에 안 맞는 요소와 off-key vocals, out of tune 등을 넣어 주세요.",
    "8. 결과는 아래 형식 그대로, 설명이나 인사말 없이 출력해 주세요.",
    "",
    "[출력 형식]",
    "1) 🎵 노래 제목:",
    title ? `   ${title}` : "   (지은 제목)",
    isInstrumental ? "2) 🎹 구간별 연주 가이드:" : "2) ✍️ 가사 (Suno Lyrics 칸에 그대로 붙여넣기):",
    isInstrumental ? "   [Intro]" : "   [Intro: soft instrumental build]",
    "   ...",
    "3) 🎼 Suno Style Prompt (영문, 쉼표 태그 한 줄, 120~400자):",
    "   ...",
    "4) 🚫 Exclude Styles (영문, 쉼표 태그 한 줄):",
    "   ...",
  );

  return lines.join("\n");
}
