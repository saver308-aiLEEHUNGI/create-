/**
 * 🎤 수노 보컬 스템 — 화면 문구와 [📖 받는 법 (모바일 · PC)] 안내 (순수 모듈 · node --test 가 그대로 import).
 * K-AI MUSIC 악보(/score · 내 방 ScorePanel)와 영상(선택 안내)이 같은 컴포넌트(VocalStemGuide)를 쓴다.
 */

export const VOCAL_STEM_LABEL = "🎤 수노 보컬 스템 올리기 (필수 · WAV/MP3 · 80MB 이하)";
export const VOCAL_STEM_PICK = "🎤 보컬 스템 파일 고르기";
export const VOCAL_STEM_GUIDE_BUTTON = "📖 받는 법 (모바일 · PC)";
export const VOCAL_STEM_GUIDE_TITLE = "🎤 수노 보컬 스템 받는 법 (모바일 · PC)";
export const VOCAL_STEM_SKIP_LABEL = "보컬 스템 없이 진행 (음정 정확도 낮아질 수 있음 — 비구독·본인 녹음곡)";
export const VOCAL_STEM_GATE_NOTICE =
  "🎤 수노 보컬 스템을 아직 올리지 않았어요 — 올리면 음정 정확도가 올라갑니다. (수노 Pro가 아니거나 본인 녹음곡이면 아래 「보컬 스템 없이 진행」을 체크)";
export const VOCAL_STEM_GATE_DONE_HINT = "보컬 스템 파일을 올리거나 「보컬 스템 없이 진행」을 체크하면 버튼이 열립니다.";
/** 원곡과 보컬 스템의 역할 — 2027-01-02 사용자 지시("보컬 스템만 분석하는 게 음정 확인에 좋다") */
export const VOCAL_STEM_ROLE_NOTE =
  "🎼 원곡(곡 파일) = 코드·박자·반주를 읽고, 🎤 수노 보컬 스템 = 목소리만 분석해 음정과 가사 위치를 잡습니다 — 보컬 스템을 올리면 목소리를 다시 분리하지 않아 음정 확인과 가사 붙이기가 더 정확해집니다.";
export const VOCAL_STEM_OPTIONAL_TITLE = "🎤 (선택) 수노 보컬 스템 — 가사 싱크가 많이 어긋날 때만";
export const VOCAL_STEM_OPTIONAL_NOTE =
  "영상 싱크는 원곡에서 서버가 목소리를 직접 분리해 맞추므로 보통은 보컬 스템이 필요 없어요. 가사가 노래와 크게 어긋날 때만 받아 보세요.";
export const VOCAL_STEM_GUIDE_HINT = "Suno → Library → 곡 옆 … → Get Stems → Split from Mix → Vocal → Extract → Download → WAV";
export const VOCAL_STEM_TIP = "💡 수노 설명에 적힌 「68 BPM」 같은 숫자도 악보 화면의 BPM 붙여넣기 칸에 함께 넣으면 더 정확합니다.";
export const VOCAL_STEM_PRO_NOTE = "👑 「찬성」·「프로」 표시는 수노 Pro 유료 구독이라는 뜻이에요.";
export const VOCAL_STEM_KO_TRANSLATION_NOTE =
  "🈯 크롬이 자동으로 한글 번역하면: Library(내 노래) · 줄기 가져오기(Get Stems) · 믹스에서 분리됨(Split from Mix) · 보컬 · 추출(Extract) · 다운로드(Download) 로 보여요.";

export interface GuideStep {
  /** 단계 제목(굵게) */
  title: string;
  /** 설명 */
  body?: string;
  /** 하위 안내 목록 */
  bullets?: string[];
}

export interface GuideTab {
  id: "mobile" | "pc";
  label: string;
  steps: GuideStep[];
  notes: string[];
}

export const VOCAL_STEM_GUIDE_TABS: GuideTab[] = [
  {
    id: "mobile",
    label: "📱 모바일 (안드로이드)",
    steps: [
      {
        title: "수노 앱에는 「Get Stems」 버튼이 없어요 — 크롬(Chrome)으로 suno.com 접속",
        body: "수노 앱(`…`·리믹스 메뉴)에서는 보컬 스템을 뽑을 수 없습니다. 크롬을 열고 주소창에 suno.com 을 입력하세요.",
      },
      {
        title: "삼성 폰이 깔린 수노 앱으로 자동 연결될 때",
        bullets: [
          "크롬 오른쪽 위 `⋮` → `새 시크릿 탭`으로 열기",
          "그래도 넘어가면: `설정 → 애플리케이션 → Suno → 기본으로 설정 → 지원되는 링크 열기` 끄기",
        ],
      },
      {
        title: "로그인 — 구글 계정이 아닐 때(예: Microsoft)",
        body: "로그인 버튼 중 `최근 사용` 딱지가 붙은 것을 고르거나, 수노 앱 프로필 `⚙️`에서 가입한 이메일·방식을 확인하세요.",
      },
      {
        title: "크롬 오른쪽 위 `⋮` → `데스크톱 사이트` 체크",
      },
      {
        title: "`Library(내 노래)` → 곡 옆 `…` → `줄기 가져오기(Get Stems)`",
      },
      {
        title: "가운데 `믹스에서 분리됨(Split from Mix)` 선택 — 10크레딧",
        body: "`자동 분할`은 50크레딧이에요. `믹스에서 분리됨`을 고르면 10크레딧으로 아낍니다.",
      },
      {
        title: "`보컬` 선택 → `추출(Extract)`",
      },
      {
        title: "새로 생긴 보컬 트랙 옆 `…` → `다운로드` → `WAV`",
        body: "받은 WAV 파일을 악보 화면의 「🎤 보컬 스템 파일 고르기」로 올리세요.",
      },
    ],
    notes: [
      VOCAL_STEM_KO_TRANSLATION_NOTE,
      "아이폰: 사파리 대신 크롬에서 suno.com 을 열고 같은 순서로 누르세요.",
      VOCAL_STEM_PRO_NOTE,
    ],
  },
  {
    id: "pc",
    label: "💻 PC",
    steps: [
      {
        title: "`suno.com` 로그인",
        body: "구글 계정이 아니면 `최근 사용` 딱지가 붙은 로그인 버튼을 고르거나, 프로필 `⚙️`에서 가입 정보를 확인하세요.",
      },
      {
        title: "`Library` → 곡 옆 `…` → `Get Stems(줄기 가져오기)`",
      },
      {
        title: "`Split from Mix(믹스에서 분리됨 · 보컬 · 10크레딧)` 선택",
        body: "`자동 분할` 50크레딧 대신 10크레딧으로 아낍니다.",
      },
      {
        title: "`Extract` → 새로 생긴 보컬 트랙 `…` → `Download` → `WAV`",
      },
      {
        title: "받은 WAV 파일을 「🎤 보컬 스템 파일 고르기」로 올리기",
      },
    ],
    notes: [
      VOCAL_STEM_KO_TRANSLATION_NOTE,
      VOCAL_STEM_PRO_NOTE,
      VOCAL_STEM_TIP,
    ],
  },
];

/** 80MB 상한 */
export const VOCAL_STEM_MAX_BYTES = 80 * 1024 * 1024;
