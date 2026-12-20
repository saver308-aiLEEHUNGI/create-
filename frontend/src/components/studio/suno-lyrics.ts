/* ================================================================== */
/*  ✍️ Suno 시적 가사 · 줄거리 생성기                                   */
/*  주제/줄거리 + 장르 + 분위기에 맞춰 시적 은유와 여운이 담긴          */
/*  완편 가사를 조합한다. (한국어 / English, 다시 쓰기 시 조합 변경)    */
/* ================================================================== */

export type LyricLang = "ko" | "en";
export type LyricMoodId = "heartbreak" | "love" | "hope" | "party" | "dreamy" | "epic";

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
  instrument: Record<LyricLang, string>;
  ko: LyricBank;
  en: LyricBank;
}

/* ------------------------------------------------------------------ */
/*  주제 · 줄거리 예시 7종 (한국어 / English 시적 가사 2~3세트씩)       */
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
];

/* ------------------------------------------------------------------ */
/*  분위기별 시적 한 줄 (Pre-Chorus 에 끼워 넣어 감정을 맞춘다)          */
/* ------------------------------------------------------------------ */

const MOOD_POETIC: Record<LyricMoodId, Record<LyricLang, string[]>> = {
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
};

/** 장르별 마지막 후렴 끝에 붙는 짧은 애드리브 (장르 색을 가사에 살짝 얹는다) */
const GENRE_ADLIB: Record<string, Record<LyricLang, string>> = {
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

const MOOD_ORDER: LyricMoodId[] = ["heartbreak", "love", "hope", "party", "dreamy", "epic"];

const MOOD_DEFAULT_THEME: Record<LyricMoodId, string> = {
  heartbreak: "rain",
  love: "firstlove",
  hope: "hope",
  party: "youth",
  dreamy: "drive",
  epic: "hope",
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

function resolveTheme(story: string, moodId: LyricMoodId): { theme: LyricThemeDef; matched: boolean } {
  const lower = story.toLowerCase();
  let best: LyricThemeDef | null = null;
  let bestScore = 0;
  for (const theme of LYRIC_THEMES) {
    let score = 0;
    for (const keyword of theme.keywords) {
      const k = keyword.toLowerCase();
      if (lower.includes(k)) score += k.length >= 2 ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = theme;
    }
  }
  if (best) return { theme: best, matched: true };
  const fallback = LYRIC_THEMES.find((t) => t.id === MOOD_DEFAULT_THEME[moodId]) ?? LYRIC_THEMES[0];
  return { theme: fallback, matched: false };
}

/* 자유 줄거리에서 뽑은 핵심 단어를 시적 구절 안에 녹인다 (한국어는 8~12음절 유지) */
function customLineFor(keyword: string, lang: LyricLang, role: "intro" | "verse" | "chorus" | "outro", seed: number): string {
  const kw = keyword;
  const hangul = isHangulWord(kw);
  if (lang === "ko") {
    if (role === "verse") {
      return pick(
        [
          `${kw}처럼 번지는 마음`,
          `‘${kw}’ 그 이름 품에 안고`,
          `‘${kw}’ 곁에 머문 긴 이 밤`,
          `오늘도 ${kw} 닮은 노래`,
        ],
        seed,
      );
    }
    if (role === "chorus") {
      return pick(
        [
          `${kw}처럼 밝아진 마음`,
          `‘${kw}’ 그 이름 별이 되어`,
          ...(kw.length <= 3 ? [`${kw}처럼 피어난 우리 사랑`] : []),
          hangul ? `이 마음 ${kw}${josa(kw, "으로/로")} 물들어` : `이 마음 ‘${kw}’로 물들어`,
        ],
        seed,
      );
    }
    if (role === "intro") {
      return pick(
        [
          `${kw}처럼 번지는 마음`,
          `‘${kw}’ 그 말을 안고 오늘도`,
          `‘${kw}’ 그 기억 곁에 머물러`,
        ],
        seed,
      );
    }
    return pick(
      [
        `‘${kw}’ 그 이름 안고 살게`,
        `‘${kw}’처럼 빛나는 내일로`,
        hangul && kw.length <= 3 ? `${kw}${josa(kw, "을/를")} 품에 안고 걸어가` : `‘${kw}’ 그 꿈을 안고 걸어가`,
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

function instrumentalTip(tag: string, theme: LyricThemeDef, mood: LyricMood, lang: LyricLang): string {
  const t = tag.toLowerCase();
  const inst = theme.instrument[lang];
  if (lang === "ko") {
    if (t.includes("intro")) return `${inst}로 문을 열고, ‘${mood.label}’의 공기를 깔아요.`;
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

  if (isInstrumental) {
    const sections: LyricSection[] = genre.sections.map((s) => ({
      tag: s.tag,
      lines: [],
      desc: s.desc,
      tip: instrumentalTip(s.tag, theme, mood, lang),
    }));
    const header = [
      "🎹 연주곡 구조 가이드 (가사 없음)",
      `장르: ${genre.name}`,
      `분위기: ${mood.emoji} ${mood.label}`,
      `주제: ${matched ? theme.label : storyText || theme.label}`,
      `핵심 이미지: ${theme.instrument[lang]}`,
      "",
    ].join("\n");
    const body = sections.map((s) => `${s.tag} — ${s.desc}\n  · ${s.tip}`).join("\n\n");
    return {
      lang,
      isInstrumental: true,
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
