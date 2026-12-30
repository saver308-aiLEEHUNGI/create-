import type { ChartItem, Song, SongGrade, SongStage, SongStatus } from "./types";

type Row = Record<string, unknown>;

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));
const numOr = (v: unknown, fallback: number): number => {
  const n = num(v);
  return n === null || Number.isNaN(n) ? fallback : n;
};
const str = (v: unknown, fallback = ""): string => (v === null || v === undefined ? fallback : String(v));

/** 1차 청음 detail 이 데모(임시) 점수인지 — engine = "demo-fallback" 또는 demo = true */
function isDemoAiDetail(detail: unknown): boolean {
  let d = detail;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch {
      return false;
    }
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const o = d as Record<string, unknown>;
  return o.engine === "demo-fallback" || o.engine === "demo" || o.demo === true;
}

export function mapSongRow(row: Row): Song {
  return {
    id: str(row.id),
    title: str(row.title),
    artist: str(row.artist_name ?? row.artist),
    genre: str(row.genre, "그 외"),
    durationSec: num(row.duration_sec),
    status: (str(row.status, "uploaded") as SongStatus) ?? "uploaded",
    stage: (numOr(row.stage, 1) as SongStage) ?? 1,
    aiScore: num(row.ai_score),
    aiDemo: isDemoAiDetail(row.ai_detail),
    blindScore: num(row.blind_score),
    blindCount: numOr(row.blind_count, 0),
    topPct: num(row.top_pct),
    expertScore: num(row.expert_score),
    expertCount: numOr(row.expert_count, 0),
    finalGrade: (row.final_grade as SongGrade | null) ?? null,
    chartScore: numOr(row.chart_score, 0),
    playCount: numOr(row.play_count, 0),
    completeRate: num(row.complete_rate),
    youtubeUrl: row.youtube_url ? str(row.youtube_url) : null,
    wavKey: str(row.wav_key),
    pointsAwarded: numOr(row.points_awarded, 0),
    rejectionReason: row.rejection_reason ? str(row.rejection_reason) : null,
    createdAt: str(row.created_at, new Date().toISOString()),
    updatedAt: str(row.updated_at, new Date().toISOString()),
    genreRank: null,
    genreTotal: null,
    overallRank: null,
    overallTotal: null,
  };
}

export function mapChartRow(row: Row): ChartItem {
  return {
    songId: str(row.song_id ?? row.id),
    rank: numOr(row.rank, 0),
    title: str(row.title),
    artist: str(row.artist_name ?? row.artist),
    genre: str(row.genre, "그 외"),
    grade: (row.final_grade as SongGrade) ?? "OPEN",
    aiScore: num(row.ai_score),
    blindScore: num(row.blind_score),
    expertScore: num(row.expert_score),
    chartScore: numOr(row.chart_score, 0),
    playCount: numOr(row.play_count, 0),
    completeRate: num(row.complete_rate),
    youtubeUrl: row.youtube_url ? str(row.youtube_url) : null,
    durationSec: num(row.duration_sec),
    audioUrl: null,
    genreRank: null,
    genreTotal: null,
    overallRank: numOr(row.rank, 0),
    overallTotal: null,
    isMine: false,
    artistKey: "",
  };
}
