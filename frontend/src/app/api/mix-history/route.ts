import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { mixRunProofHash, signProofHash, songContribProofHash, verifyProofHash, isSignedProofHash } from "@/lib/proof-hash";
import { collectSoundDirectingFromJob, type DirectingItem } from "@/lib/sound-directing";
import type { StudioMode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력 API
 *
 *  GET /api/mix-history
 *    · runs  : 로그인 회원 본인의 public.aimm_runs 최근 50건 (AI MIXMASTER · K-AI MUSIC 스튜디오 공용)
 *    · songs : 본인 public.songs 의 마스터링 설정 이력(심사 업로드 곡) 최근 50건
 *    · 각 항목에 🔐 증빙 해시(proof_hash, SHA-256) 를 함께 반환한다.
 */

interface RunRow {
  id: string;
  user_id: string;
  job_id: string | null;
  kind: string;
  month: string;
  created_at: string;
  run_id: string | null;
  track_hash: string | null;
  charged: boolean | null;
  track_title: string | null;
  contrib_summary: string | null;
  contrib_detail: Record<string, unknown> | null;
  manual_count: number | null;
  proof_hash: string | null;
}

interface SongRow {
  id: string;
  user_id: string;
  title: string;
  genre: string | null;
  status: string | null;
  created_at: string;
  studio_job_id: string | null;
  contrib_summary: string | null;
  contrib_detail: Record<string, unknown> | null;
  manual_count: number | null;
}

interface StudioJobLite {
  id: string;
  mode: StudioMode;
  params: Record<string, unknown> | null;
  target_lufs: number | null;
  true_peak_dbtp: number | null;
}

export interface MixHistoryRun {
  id: string;
  createdAt: string;
  kind: string;
  source: "ai_mixmaster" | "kaim_studio" | "kaim_upload";
  trackTitle: string;
  genre: string | null;
  targetLufs: number | null;
  bypass: boolean;
  manualCount: number;
  contribSummary: string;
  contribDetail: Record<string, unknown>;
  charged: boolean;
  month: string;
  /** 🔐 SHA-256 증빙 해시 (서버 비밀키 HMAC 서명 v2: 포함) */
  proofHash: string;
  /** 저장된 해시와 현재 내용을 대조한 결과 — true 일치 · false 변조 의심 · null 확인 불가(타 서비스 기록) */
  proofVerified: boolean | null;
}

export interface MixHistorySong {
  id: string;
  title: string;
  genre: string | null;
  status: string | null;
  createdAt: string;
  studioJobId: string | null;
  mode: string | null;
  targetLufs: number | null;
  manualCount: number;
  contribSummary: string;
  contribDetail: Record<string, unknown>;
  /** 🔐 SHA-256 증빙 해시 (서버 비밀키 HMAC 서명 v2: 포함) */
  proofHash: string;
  proofVerified: boolean | null;
}

const RUN_COLUMNS =
  "id,user_id,job_id,kind,month,created_at,run_id,track_hash,charged,track_title,contrib_summary,contrib_detail,manual_count,proof_hash";
const SONG_COLUMNS =
  "id,user_id,title,genre,status,created_at,studio_job_id,contrib_summary,contrib_detail,manual_count";

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function summarizeFallback(row: Record<string, unknown>, manualCount: number): string {
  if (manualCount >= 2) return `직접 사운드 디렉팅 ${manualCount}항목`;
  if (manualCount === 1) return "기본 프리셋 · 미세 조정 1항목";
  if (row.summary && typeof row.summary === "string") return row.summary;
  return "원클릭 자동 마스터링 (기본 프리셋)";
}

function mapRun(row: RunRow): MixHistoryRun {
  const detail = (row.contrib_detail ?? {}) as Record<string, unknown>;
  const manualCount = Math.max(0, Math.round(num(row.manual_count) ?? num(detail.manualCount) ?? 0));
  const source =
    detail.source === "kaim_studio" || detail.source === "kaim_upload"
      ? (detail.source as "kaim_studio" | "kaim_upload")
      : row.run_id?.startsWith("kaim-upload:")
        ? "kaim_upload"
        : row.run_id?.startsWith("kaim-studio:")
          ? "kaim_studio"
          : "ai_mixmaster";
  const summary =
    row.contrib_summary ??
    (typeof detail.summary === "string" ? detail.summary : summarizeFallback(detail, manualCount));
  const bypass = Boolean(detail.bypass);
  // 저장된 해시와 “현재 내용으로 다시 계산한 해시”를 대조한다 — 내용이 바뀌면 불일치로 드러난다.
  const contentHash = mixRunProofHash({
    id: row.id,
    user_id: row.user_id,
    created_at: row.created_at,
    month: row.month,
    track_title: row.track_title,
    manual_count: manualCount,
    contrib_summary: summary,
    contrib_detail: detail,
  });
  const stored = row.proof_hash?.trim() || null;
  const kaiSource = source === "kaim_studio" || source === "kaim_upload";
  // AI MIXMASTER 가 남긴 행은 그 서비스의 자체 지문 형식이라 K-AI 해시로 재검증하지 않는다.
  const proofVerified = kaiSource ? verifyProofHash(stored, contentHash) : null;
  const signed = signProofHash(contentHash);
  const needsUpgrade = kaiSource && (!stored || (!isSignedProofHash(stored) && proofVerified === true));
  const proofHash = kaiSource ? (needsUpgrade ? signed : (stored ?? signed)) : (stored ?? contentHash);
  return {
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    source,
    trackTitle: row.track_title?.trim() || (typeof detail.title === "string" ? detail.title : "") || "제목 없는 작업",
    genre: (typeof detail.genre === "string" ? detail.genre : null) ?? null,
    targetLufs: num(detail.targetLufs) ?? num(detail.target_lufs),
    bypass,
    manualCount,
    contribSummary: summary,
    contribDetail: detail,
    charged: row.charged !== false,
    month: row.month,
    proofHash,
    proofVerified,
  };
}

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.", { loginAvailable: true });
  if (session.demo) return json({ ok: true, runs: [] as MixHistoryRun[], songs: [] as MixHistorySong[], demo: true });

  try {
    const db = getServiceClient();
    const userId = session.user.id;

    const [runsRes, songsRes] = await Promise.all([
      db
        .from("aimm_runs")
        .select(RUN_COLUMNS)
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50),
      db
        .from("songs")
        .select(SONG_COLUMNS)
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    if (runsRes.error) return fail(500, "mix_history_query_failed", runsRes.error.message);
    if (songsRes.error) return fail(500, "mix_history_query_failed", songsRes.error.message);

    const runRows = (runsRes.data ?? []) as RunRow[];
    const runs = runRows.map(mapRun);

    // K-AI 가 기록한 기존 행 중 해시가 없거나 구버전(서명 없음)인 행은 서명된 해시로 저장해 둔다(최선 노력)
    for (let i = 0; i < runRows.length; i += 1) {
      const run = runs[i];
      if (run.source !== "kaim_studio" && run.source !== "kaim_upload") continue;
      if (!runRows[i].proof_hash || (!isSignedProofHash(runRows[i].proof_hash) && run.proofVerified === true)) {
        await db.from("aimm_runs").update({ proof_hash: run.proofHash }).eq("id", runRows[i].id).then(
          () => undefined,
          () => undefined,
        );
      }
    }

    const allSongs = (songsRes.data ?? []) as SongRow[];
    const historySongs = allSongs.filter((s) => s.studio_job_id || s.contrib_summary).slice(0, 50);

    // 스튜디오 작업 연결(모드·파라미터) — 마이그레이션 이전 곡의 기여 요약 복원용
    const jobIds = historySongs
      .map((s) => s.studio_job_id)
      .filter((id): id is string => Boolean(id));
    const jobsById = new Map<string, StudioJobLite>();
    if (jobIds.length > 0) {
      const { data: jobsData } = await db
        .from("studio_jobs")
        .select("id,mode,params,target_lufs,true_peak_dbtp")
        .in("id", jobIds)
        .eq("user_id", userId);
      for (const j of (jobsData ?? []) as StudioJobLite[]) jobsById.set(String(j.id), j);
    }

    const songs: MixHistorySong[] = historySongs.map((s) => {
      const job = s.studio_job_id ? jobsById.get(s.studio_job_id) : undefined;
      let summary = s.contrib_summary;
      let detail = (s.contrib_detail ?? {}) as Record<string, unknown>;
      let manualCount = Math.max(0, Math.round(num(s.manual_count) ?? num(detail.manualCount) ?? 0));
      if (!summary) {
        if (job) {
          const computed = collectSoundDirectingFromJob(job.params, job.mode, s.title);
          summary = computed.summary;
          detail = { ...computed.detail, studioJobId: s.studio_job_id };
          manualCount = computed.manualCount;
        } else {
          summary = "원본 유지 (사운드 무가공)";
          detail = { source: "kaim_upload", mode: "upload", title: s.title, manualCount: 0, summary, items: [] as DirectingItem[] };
          manualCount = 0;
        }
      }
      const detailMode = typeof detail.mode === "string" ? detail.mode : null;
      const mode = detailMode ?? job?.mode ?? null;
      const targetLufs =
        num(detail.targetLufs) ?? (job && job.target_lufs !== null ? num(job.target_lufs) : null);
      const contentHash = songContribProofHash({
        id: s.id,
        user_id: s.user_id,
        created_at: s.created_at,
        title: s.title,
        genre: s.genre,
        studio_job_id: s.studio_job_id,
        manual_count: manualCount,
        contrib_summary: summary,
        contrib_detail: detail,
      });
      const proofHash = signProofHash(contentHash);
      return {
        id: s.id,
        title: s.title,
        genre: s.genre,
        status: s.status,
        createdAt: s.created_at,
        studioJobId: s.studio_job_id,
        mode,
        targetLufs,
        manualCount,
        contribSummary: summary,
        contribDetail: detail,
        proofHash,
        proofVerified: verifyProofHash(proofHash, contentHash),
      };
    });

    return json({ ok: true, runs, songs, demo: false });
  } catch (err) {
    return fail(500, "mix_history_query_failed", (err as Error).message);
  }
}
