/**
 * K-AI MUSIC 도메인 타입.
 * DB 스키마(supabase/schema.sql)와 1:1로 맞춰 두었다. snake_case 컬럼을 API 경계에서
 * camelCase 로 변환해 내려주고, 이 파일의 타입이 그 계약이다.
 */

export type PlanTier = "free" | "general" | "silver" | "gold" | "store_basic" | "store_pro";

export type UserRole = "member" | "expert" | "store_owner" | "admin";

export type StudioMode = "simple" | "quick_pro" | "master_pro";

export type OutputMode = "natural" | "stream" | "loud" | "video" | "license";

/** 1: 1차 AI 청음 → 2: 2차 회원 블라인드 → 3: 상위 % 판정 → 4: 3차 전문가 → 5: 등급 확정 */
export type SongStage = 1 | 2 | 3 | 4 | 5;

export type SongGrade =
  | "PENDING"
  | "NEEDS_REWORK"
  | "OPEN"
  | "SELECTED"
  | "PREMIUM"
  | "BGM";

export type SongStatus =
  | "draft"
  | "uploaded"
  | "ai_processing"
  | "in_review"
  | "completed"
  | "rejected";

export type JobStatus = "queued" | "dispatched" | "running" | "succeeded" | "failed" | "canceled";

export type SettlementSource =
  | "bgm"
  | "license"
  | "buyout"
  | "cm_song"
  | "youtube"
  | "mastering"
  | "other";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  plan: PlanTier;
  role: UserRole;
  /** 관리자(role='admin' 또는 ADMIN_EMAILS) — 관리자 전용 메뉴 노출에 쓴다 */
  admin: boolean;
  points: number;
  pendingPoints: number;
  uploadsThisMonth: number;
  uploadLimit: number;
  retriesPerSong: number;
  trustDeclaredAt: string | null;
}

export interface ChartItem {
  songId: string;
  rank: number;
  title: string;
  artist: string;
  genre: string;
  grade: SongGrade;
  aiScore: number | null;
  blindScore: number | null;
  expertScore: number | null;
  chartScore: number;
  playCount: number;
  completeRate: number | null;
  youtubeUrl: string | null;
  durationSec: number | null;
  /**
   * 바로 듣기용 스트림 URL.
   * · 로그인 회원: R2 presigned URL(완곡, Range 탐색 가능)
   * · 비회원: /api/chart/preview/[songId] (서버가 60초 분량만 잘라 내려주는 미리듣기 스트림)
   * · 음원이 없거나 체험 데이터면 null
   */
  audioUrl: string | null;
  /** 차트에 오른 곡의 장르별 순위 · 해당 장르 전체 곡 수 */
  genreRank: number | null;
  genreTotal: number | null;
  /** 전체 차트 순위 · 전체 곡 수 */
  overallRank: number | null;
  overallTotal: number | null;
  /** 로그인한 본인 곡 여부 (다른 사용자에게는 항상 false) */
  isMine: boolean;
}

export interface ChartResponse {
  scope: "public" | "expert";
  period: "daily" | "weekly" | "monthly";
  genre: string;
  total: number;
  updatedAt: string;
  items: ChartItem[];
  demo: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  genre: string;
  durationSec: number | null;
  status: SongStatus;
  stage: SongStage;
  aiScore: number | null;
  /** 1차 AI 청음이 데모(임시) 점수(demo-fallback)면 true — 실제 청음이 아니며 심사 배정에서 제외된다 */
  aiDemo?: boolean;
  blindScore: number | null;
  blindCount: number;
  topPct: number | null;
  expertScore: number | null;
  expertCount: number;
  finalGrade: SongGrade | null;
  chartScore: number;
  playCount: number;
  completeRate: number | null;
  youtubeUrl: string | null;
  wavKey: string;
  pointsAwarded: number;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  /** 공정차트(일반)에 오른 곡의 장르별 순위 · 해당 장르 전체 곡 수. 차트 미등록/심사 중 곡은 null */
  genreRank: number | null;
  genreTotal: number | null;
  /** 공정차트(일반) 전체 순위 · 전체 곡 수. 차트 미등록/심사 중 곡은 null */
  overallRank: number | null;
  overallTotal: number | null;
}

export interface StageStatus {
  stage: SongStage;
  label: string;
  state: "done" | "now" | "wait";
  detail: string;
}

export interface BlindReview {
  id: string;
  songId: string;
  reviewerId: string;
  listenedSeconds: number;
  impression: number;
  melody: number;
  replay: number;
  storeFit: number;
  goodNote: string | null;
  fixNote: string | null;
  status: "assigned" | "submitted" | "skipped" | "expired";
  createdAt: string;
}

/** 블라인드 4항목 — 프로토타입과 동일한 순서/문구 */
export const BLIND_CRITERIA = [
  { key: "impression", label: "① 첫인상 · 몰입도", hint: "초반 30초 흡입력" },
  { key: "melody", label: "② 멜로디 · 중독성", hint: "후렴 기억력" },
  { key: "replay", label: "③ 재청취 · 추천 의향", hint: "다시 듣고 싶은가" },
  { key: "storeFit", label: "④ 매장 · 배경음악 적합성", hint: "카페·식당·매장에 어울리는가" },
] as const;

export const GENRES = ["발라드", "트로트", "K-POP", "CCM", "경음악·연주곡", "록", "힙합", "EDM", "그 외"] as const;

export interface StudioJob {
  id: string;
  songId: string | null;
  mode: StudioMode;
  status: JobStatus;
  progress: number;
  targetLufs: number;
  truePeakDbtp: number;
  resultKey: string | null;
  resultUrl: string | null;
  resultBytes: number | null;
  report: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  demo: boolean;
}
