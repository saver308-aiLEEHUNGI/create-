/**
 * 🎤 전체 가사 가져오기(필수) 공용 문구 — FullLyricsImportBox · ScorePanel · VideoPanel · /video 허브가 같은 말을 쓰도록 한 곳에 모은다.
 * (클라이언트 전용 import 가 없는 순수 파일이라 서버 컴포넌트 VideoHubView 에서도 그대로 읽을 수 있다)
 *
 * 사용자가 정한 순서(2026-12-30 2차 — 실사용 피드백):
 *   1) 곡(음원)을 올린다.
 *   2) ① 전체 가사 가져오기(필수) — 기본(주 버튼)은 「본인 방법으로 가사 올리기」:
 *      📋 복사한 가사 붙여넣기 / 📄 가사 파일(.txt·.lrc·.srt) 불러오기 / 가사 붙여넣기 칸.
 *      수노 앱·메모장 등 어디서 복사한 가사든 OK. 2줄 이상 · 공백 제외 20자 이상이면 AI 받아쓰기 없이 즉시 확인됨 → 다음 단계 열림.
 *   3) ② 그 다음 싱크 맞추기 / 악보 만들기 — 붙여넣은 원본 가사를 그대로 보존한 채 타이밍(싱크)만 맞춘다.
 *   「↗ 수노 웹 열기 (선택 · 웹 로그인 사용자용)」는 아래쪽의 작은 보조 버튼이다.
 *   전화번호 로그인 등 다른 방법으로 가입한 사용자는 웹 링크가 구글/애플 로그인만 보여 줄 수 있으므로
 *   수노 앱(보관함)에서 가사를 복사해 붙여넣는다(대표님 계정 @saver7890 은 웹 로그인 방식과 달라 실제로 겪음).
 *   AI 받아쓰기는 원본 가사가 아예 없을 때만 누르는 작은 보조 버튼이다(절대 자동 실행하지 않는다).
 */

export const SUNO_WEB_URL = "https://suno.com/me";
export const SUNO_WEB_LABEL = "↗ 수노 웹 열기 (선택 · 웹 로그인 사용자용)";
export const SUNO_WEB_NOTE =
  "전화번호 로그인이나 다른 방법으로 가입하신 분은 웹 대신 수노 앱(보관함)에서 가사를 복사해 가사 칸에 붙여넣어 주세요.";

export const FULL_LYRICS_REQUIRED_NOTE =
  "전체 가사 가져오기는 필수 — 가사를 붙여넣거나 파일(.txt · .lrc · .srt)로 올려 주세요";
export const FULL_LYRICS_FIX_NOTE = "AI 받아쓰기는 원본 가사가 없을 때만 — 오타가 날 수 있으니 받아쓴 뒤 꼭 고쳐 주세요";
export const FULL_LYRICS_GATE_REASON = "전체 가사를 먼저 넣어야 다음 단계로 넘어갈 수 있습니다.";

/**
 * ① 단계 3줄 안내 — 상자와 /video 허브가 같은 문장을 쓴다.
 * <ol> 이 앞에 "1. 2. 3." 번호를 붙이므로 문장 안에 "1)" 를 또 쓰지 않는다(2026-12-30 "1. 1)" 겹침 수정).
 */
export const FULL_LYRICS_STEPS: string[] = [
  "가사 붙여넣기 또는 파일로 올리기 (수노 앱 · 메모장 · 어디서 복사한 가사든 OK)",
  "2줄 이상(공백 제외 20자 이상) 들어가면 바로 확인됨",
  "확인되면 다음 단계에서 이 가사로 싱크를 맞추거나 악보를 만듭니다",
];

export const FULL_LYRICS_PASTE_LABEL = "📋 복사한 가사 붙여넣기";
export const FULL_LYRICS_FILE_LABEL = "📄 가사 파일 불러오기 (.txt · .lrc · .srt)";
export const FULL_LYRICS_NO_VOCAL_LABEL = "🎹 연주곡 / 가사 없음";

export const FULL_LYRICS_AI_BUTTON = "🤖 원본 가사가 없을 때만: AI로 받아쓰기 (오타 주의 · 1~3분)";
export const FULL_LYRICS_AI_HINT =
  "원본 가사가 정말 없을 때만 누르세요 — AI가 곡을 듣고 받아쓴 글자는 틀릴 수 있고 보통 1~3분 걸립니다. 원본 가사를 붙여넣는 것이 가장 정확합니다. 🤖 이 기능은 생성형 AI를 사용합니다. AI가 만든 초안이니 사용 전 직접 확인·수정해 주세요.";

export const FULL_LYRICS_CONFIRMED_PREFIX = "✅ 전체 가사 확인됨";
export const FULL_LYRICS_CLIP_OK = "📋 복사한 가사를 붙여넣었습니다";
export const FULL_LYRICS_CLIP_EMPTY =
  "클립보드에 복사된 글이 없습니다. 가사를 복사한 뒤 다시 눌러 주세요.";
export const FULL_LYRICS_CLIP_BLOCKED =
  "브라우저가 클립보드 읽기를 막았습니다(휴대폰은 길게 눌러 「붙여넣기」). 아래 가사 칸을 눌러 직접 붙여넣어 주세요.";
