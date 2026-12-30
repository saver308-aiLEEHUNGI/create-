/**
 * 데모(샘플) 데이터 — Supabase·R2·GPU 워커가 연결되기 전에도 화면과 API 계약을
 * 그대로 검증할 수 있게 한다. 응답에는 항상 demo: true 가 붙고, 배포 시
 * KAIM_DEMO_MODE=0 으로 끄면 실제 데이터만 나간다.
 */
import type { ChartItem, SessionUser, Song } from "./types";
import { computeChartScore } from "./scoring";
import { calcExpertMinListenSeconds, expertListenRuleLabel } from "./expert-listen";
import { buildChartRankMap } from "./chart-rank";

export const DEMO_USER: SessionUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "demo@k-aimusic.com",
  name: "체험 계정",
  plan: "gold",
  role: "admin",
  admin: true,
  points: 2400,
  pendingPoints: 600,
  uploadsThisMonth: 7,
  uploadLimit: 50,
  retriesPerSong: 3,
  trustDeclaredAt: "2026-12-01T00:00:00.000Z",
};

interface DemoSong {
  id: string;
  title: string;
  artist: string;
  genre: string;
  grade: "PREMIUM" | "SELECTED" | "BGM";
  ai: number;
  blind: number;
  expert: number;
  topPct: number;
  playCount: number;
  completeRate: number;
  durationSec: number;
  youtubeUrl: string | null;
}

const DEMO_TRACKS: DemoSong[] = [
  { id: "a1000000-0000-4000-8000-000000000001", title: "It's Okay Not to Be Happy", artist: "MUZITONG", genre: "K-POP", grade: "PREMIUM", ai: 89, blind: 91.2, expert: 92.5, topPct: 2.4, playCount: 1840, completeRate: 93.1, durationSec: 213, youtubeUrl: "https://www.youtube.com/watch?v=demo1" },
  { id: "a1000000-0000-4000-8000-000000000002", title: "가을이 너를 데려오면", artist: "MUZITONG", genre: "발라드", grade: "SELECTED", ai: 85, blind: 86.8, expert: 87.0, topPct: 6.8, playCount: 920, completeRate: 91.4, durationSec: 245, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000003", title: "저녁이 오면 불을 켜요", artist: "MUZITONG", genre: "경음악·연주곡", grade: "BGM", ai: 83, blind: 84.5, expert: 85.4, topPct: 9.1, playCount: 610, completeRate: 95.2, durationSec: 198, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000004", title: "새벽 두 시의 피아노", artist: "이안", genre: "경음악·연주곡", grade: "SELECTED", ai: 79, blind: 88.1, expert: 84.0, topPct: 4.4, playCount: 540, completeRate: 96.0, durationSec: 226, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000005", title: "하얀 눈길", artist: "크리에이터 K", genre: "발라드", grade: "SELECTED", ai: 81, blind: 83.0, expert: 82.6, topPct: 7.9, playCount: 480, completeRate: 88.5, durationSec: 231, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000006", title: "주님 지금 여기", artist: "MUZITONG", genre: "CCM", grade: "PREMIUM", ai: 88, blind: 90.4, expert: 93.0, topPct: 1.8, playCount: 1320, completeRate: 94.7, durationSec: 268, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000007", title: "보통의 하루", artist: "한소리", genre: "발라드", grade: "SELECTED", ai: 78, blind: 81.6, expert: 80.2, topPct: 11.3, playCount: 410, completeRate: 86.9, durationSec: 220, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000008", title: "라떼 한 잔의 오후", artist: "카페뮤직랩", genre: "경음악·연주곡", grade: "BGM", ai: 80, blind: 86.2, expert: 81.5, topPct: 8.2, playCount: 760, completeRate: 97.1, durationSec: 186, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000009", title: "그대라는 계절", artist: "서윤", genre: "발라드", grade: "SELECTED", ai: 82, blind: 84.0, expert: 85.8, topPct: 5.9, playCount: 350, completeRate: 90.2, durationSec: 252, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000010", title: "트로트 메들리 2026", artist: "박정우", genre: "트로트", grade: "SELECTED", ai: 77, blind: 80.1, expert: 79.0, topPct: 12.5, playCount: 290, completeRate: 84.0, durationSec: 240, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000011", title: "Neon Drive", artist: "SYNTH KID", genre: "EDM", grade: "SELECTED", ai: 84, blind: 82.7, expert: 83.4, topPct: 8.8, playCount: 660, completeRate: 87.3, durationSec: 205, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000012", title: "비 오는 골목", artist: "이안", genre: "경음악·연주곡", grade: "BGM", ai: 79, blind: 83.5, expert: 80.0, topPct: 10.6, playCount: 520, completeRate: 95.8, durationSec: 212, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000013", title: "너에게 가는 길", artist: "서윤", genre: "CCM", grade: "SELECTED", ai: 83, blind: 87.0, expert: 86.1, topPct: 4.9, playCount: 470, completeRate: 92.5, durationSec: 258, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000014", title: "여름의 끝", artist: "크리에이터 K", genre: "K-POP", grade: "SELECTED", ai: 85, blind: 85.5, expert: 84.7, topPct: 6.1, playCount: 780, completeRate: 89.6, durationSec: 196, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000015", title: "새벽 시장", artist: "한소리", genre: "트로트", grade: "SELECTED", ai: 76, blind: 79.4, expert: 78.2, topPct: 14.2, playCount: 240, completeRate: 82.7, durationSec: 232, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000016", title: "Lo-Fi 오후 세 시", artist: "카페뮤직랩", genre: "경음악·연주곡", grade: "BGM", ai: 81, blind: 85.0, expert: 82.9, topPct: 9.7, playCount: 690, completeRate: 96.4, durationSec: 174, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000017", title: "Diamond Light", artist: "SYNTH KID", genre: "EDM", grade: "SELECTED", ai: 83, blind: 81.2, expert: 82.0, topPct: 10.1, playCount: 430, completeRate: 85.1, durationSec: 218, youtubeUrl: null },
  { id: "a1000000-0000-4000-8000-000000000018", title: "할머니의 노래", artist: "박정우", genre: "트로트", grade: "SELECTED", ai: 80, blind: 84.8, expert: 83.8, topPct: 7.3, playCount: 380, completeRate: 88.0, durationSec: 247, youtubeUrl: null },
];

export const DEMO_CHART: ChartItem[] = (() => {
  const ranked = DEMO_TRACKS.map((t, idx) => ({
    songId: t.id,
    rank: idx + 1,
    title: t.title,
    artist: t.artist,
    genre: t.genre,
    grade: t.grade,
    aiScore: t.ai,
    blindScore: t.blind,
    expertScore: t.expert,
    chartScore: computeChartScore({ aiScore: t.ai, blindScore: t.blind, expertScore: t.expert, topPct: t.topPct, playCount: t.playCount }),
    playCount: t.playCount,
    completeRate: t.completeRate,
    youtubeUrl: t.youtubeUrl,
    durationSec: t.durationSec,
    audioUrl: null,
    genreRank: null,
    genreTotal: null,
    overallRank: null,
    overallTotal: null,
    isMine: false,
    // 데모 아티스트 키는 서버(차트 라우트)가 artistKeyForDemo(artist) 로 채운다.
    artistKey: "",
    createdAt: null,
  }))
    .sort((a, b) => b.chartScore - a.chartScore)
    .map((item, i) => ({ ...item, rank: i + 1 }));
  const rankMap = buildChartRankMap(ranked.map((r) => ({ song_id: r.songId, rank: r.rank, genre: r.genre })));
  return ranked.map((item) => {
    const info = rankMap.get(item.songId);
    return {
      ...item,
      genreRank: info?.genreRank ?? null,
      genreTotal: info?.genreTotal ?? null,
      overallRank: info?.overallRank ?? item.rank,
      overallTotal: ranked.length,
    };
  });
})();

/** 내 방 데모 곡 — 2차 블라인드 대기 곡이 하나 있게 구성 */
export const DEMO_MY_SONGS: Song[] = [
  {
    id: "b2000000-0000-4000-8000-000000000001",
    title: "먼 곳의 너",
    artist: "이헌기",
    genre: "발라드",
    durationSec: 236,
    status: "in_review",
    stage: 2,
    aiScore: 82,
    blindScore: null,
    blindCount: 3,
    topPct: null,
    expertScore: null,
    expertCount: 0,
    finalGrade: "PENDING",
    chartScore: 0,
    playCount: 0,
    completeRate: null,
    youtubeUrl: null,
    wavKey: "demo/songs/faraway-you.wav",
    pointsAwarded: 0,
    rejectionReason: null,
    createdAt: "2026-12-12T04:10:00.000Z",
    updatedAt: "2026-12-15T22:40:00.000Z",
    genreRank: null,
    genreTotal: null,
    overallRank: null,
    overallTotal: null,
  },
  {
    id: "b2000000-0000-4000-8000-000000000002",
    title: "It's Okay Not to Be Happy",
    artist: "이헌기",
    genre: "K-POP",
    durationSec: 213,
    status: "completed",
    stage: 5,
    aiScore: 89,
    blindScore: 91.2,
    blindCount: 5,
    topPct: 2.4,
    expertScore: 92.5,
    expertCount: 3,
    finalGrade: "PREMIUM",
    chartScore: 93.44,
    playCount: 1840,
    completeRate: 93.1,
    youtubeUrl: "https://www.youtube.com/watch?v=demo1",
    wavKey: "demo/songs/its-okay.wav",
    pointsAwarded: 1000,
    rejectionReason: null,
    createdAt: "2026-12-03T02:00:00.000Z",
    updatedAt: "2026-12-10T05:00:00.000Z",
    genreRank: null,
    genreTotal: null,
    overallRank: null,
    overallTotal: null,
  },
];

export const DEMO_BLIND_TRACK = {
  songId: "a1000000-0000-4000-8000-000000000009",
  title: "그대라는 계절",
  genre: "발라드",
  durationSec: 252,
  artistHidden: true as const,
  listenedRequiredSec: 90,
  audioUrl: null,
  monthStats: { submitted: 24, limit: 30, pointsPending: 600 },
};

export const DEMO_BGM_TRACKS = DEMO_TRACKS.filter((t) => t.grade === "BGM" || t.grade === "SELECTED").map((t) => ({
  songId: t.id,
  title: t.title,
  artist: t.artist,
  genre: t.genre,
  bpm: 70 + (t.playCount % 40),
  instrumental: t.genre.includes("연주"),
  minutes: Math.round(t.durationSec / 60),
  audioUrl: null,
}));

const expertQueueItem = (base: {
  songId: string;
  title: string;
  genre: string;
  blindScore: number;
  topPct: number;
  aiScore: number;
  durationSec: number;
  dueAt: string;
}) =>
  ({ ...base, minListenSeconds: calcExpertMinListenSeconds(base.durationSec), listenRule: expertListenRuleLabel(base.durationSec) });

// 체험용 배정 — 실제 서비스와 같이 72시간 기한 중 "2일 14시간 남음" 정도로 보이게 지금 기준으로 만든다
const demoExpertDueAt = new Date(Date.now() + (2 * 24 + 14) * 3_600_000 + 10 * 60_000).toISOString();

export const DEMO_EXPERT_QUEUE = [
  expertQueueItem({ songId: "a1000000-0000-4000-8000-000000000004", title: "새벽 두 시의 피아노", genre: "경음악·연주곡", blindScore: 88.1, topPct: 4.4, aiScore: 79, durationSec: 226, dueAt: demoExpertDueAt }),
  expertQueueItem({ songId: "a1000000-0000-4000-8000-000000000007", title: "보통의 하루", genre: "발라드", blindScore: 81.6, topPct: 11.3, aiScore: 78, durationSec: 220, dueAt: demoExpertDueAt }),
];

export const DEMO_ADMIN_SUMMARY = {
  month: "2026-12",
  revenue: {
    membershipKrw: 12800000,
    storeBgmKrw: 4720000,
    studioPointKrw: 860000,
    totalKrw: 18380000,
  },
  settlements: {
    pendingCount: 42,
    pendingGrossKrw: 6180000,
    withholdingKrw: 203940,
    paidNetKrw: 4210000,
    carriedOverKrw: 312000,
  },
  review: {
    blindInProgress: 118,
    expertQueue: 27,
    premiumThisMonth: 14,
    selectedThisMonth: 63,
  },
  subscriptions: { free: 1284, general: 842, silver: 316, gold: 128, storeBasic: 74, storePro: 21 },
  alerts: [
    { level: "warn", text: "심사비 매출 대비 15~20% Cap 접근: 이번 달 18.2%" },
    { level: "info", text: "최소 정산액(3만원) 미달 11건 → 익월 이월 처리 대기" },
  ],
};
