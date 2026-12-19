import type { Song } from "./types";

/**
 * 체험 모드의 심사 진행 상태.
 * 실제 DB 없이도 "다음 단계 진행"이 유지되도록 곡별 stage 를 httpOnly 가 아닌 쿠키에 보관한다.
 * (체험 모드에서만 쓰이며 KAIM_DEMO_MODE=0 이면 읽지도 쓰지도 않는다)
 */
export const DEMO_STAGE_COOKIE = "kaim_demo_stages";

export function readDemoStages(req: Request): Record<string, number> {
  const cookie = req.headers.get("cookie") ?? "";
  const raw = cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${DEMO_STAGE_COOKIE}=`));
  if (!raw) return {};
  try {
    let value = raw.slice(DEMO_STAGE_COOKIE.length + 1);
    if (value.includes("%")) {
      try {
        value = decodeURIComponent(value);
      } catch {
        /* 인코딩이 깨진 경우 원문으로 시도 */
      }
    }
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 1 && n <= 5) out[k] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeDemoStages(stages: Record<string, number>): string {
  const compact = Object.fromEntries(Object.entries(stages).slice(-20));
  return JSON.stringify(compact);
}

/** 데모 곡을 특정 단계에 맞춰 일관된 점수로 재구성 */
export function applyDemoStage(base: Song, stage: number): Song {
  const s = Math.min(5, Math.max(1, Math.round(stage)));
  const song: Song = {
    ...base,
    stage: s as Song["stage"],
    aiScore: 82,
    blindCount: s >= 3 ? 5 : s === 2 ? 3 : 0,
    blindScore: s >= 3 ? 88.4 : null,
    topPct: s >= 4 ? 6.2 : null,
    expertCount: s >= 5 ? 3 : 0,
    expertScore: s >= 5 ? 90.1 : null,
    finalGrade: s >= 5 ? "PREMIUM" : "PENDING",
    status: s >= 5 ? "completed" : "in_review",
    pointsAwarded: s >= 5 ? 1500 : s >= 4 ? 500 : 0,
    chartScore: s >= 5 ? 89.6 : 0,
    updatedAt: new Date().toISOString(),
  };
  return song;
}

/** 체험 모드 곡 목록 (쿠키의 단계 반영 + 새로 추가한 데모 곡 포함) */
export function demoSongsWithStage(stages: Record<string, number>, baseSongs: Song[]): Song[] {
  return baseSongs.map((song) => applyDemoStage(song, stages[song.id] ?? song.stage));
}

/* ------------------------------------------------------------------ */
/* 체험 모드 업로드 기록 — 새로 올린 곡이 내 방 목록에 보이도록          */
/* ------------------------------------------------------------------ */
export const DEMO_UPLOAD_COOKIE = "kaim_demo_uploads";

export interface DemoUpload {
  id: string;
  title: string;
  genre: string;
  aiScore: number;
  createdAt: string;
}

export function readDemoUploads(req: Request): DemoUpload[] {
  const cookie = req.headers.get("cookie") ?? "";
  const raw = cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${DEMO_UPLOAD_COOKIE}=`));
  if (!raw) return [];
  try {
    let value = raw.slice(DEMO_UPLOAD_COOKIE.length + 1);
    if (value.includes("%")) {
      try {
        value = decodeURIComponent(value);
      } catch {
        /* 원문 시도 */
      }
    }
    const parsed = JSON.parse(value) as DemoUpload[];
    return Array.isArray(parsed) ? parsed.filter((u) => u && typeof u.id === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function serializeDemoUploads(list: DemoUpload[]): string {
  return JSON.stringify(list.slice(0, 8));
}

export function demoUploadToSong(upload: DemoUpload, stage: number): Song {
  const base: Song = {
    id: upload.id,
    title: upload.title,
    artist: "이헌기",
    genre: upload.genre,
    durationSec: null,
    status: "in_review",
    stage: 2,
    aiScore: upload.aiScore,
    blindScore: null,
    blindCount: 0,
    topPct: null,
    expertScore: null,
    expertCount: 0,
    finalGrade: "PENDING",
    chartScore: 0,
    playCount: 0,
    completeRate: null,
    youtubeUrl: null,
    wavKey: `demo/songs/${upload.id}.wav`,
    pointsAwarded: 0,
    rejectionReason: null,
    createdAt: upload.createdAt,
    updatedAt: upload.createdAt,
    genreRank: null,
    genreTotal: null,
    overallRank: null,
    overallTotal: null,
  };
  return applyDemoStage(base, stage);
}
