/**
 * 🎛️ 곡(songId)의 가장 최근 스튜디오 완성본(믹싱·마스터링 결과)을 찾는다 — 서버 전용.
 * 본인 작업(user_id) · 성공(succeeded) · 본인 masters 폴더의 파일만 돌려준다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface StudioMaster {
  jobId: string;
  key: string;
  finishedAt: string | null;
  keyShift: number;
}

export async function latestStudioMaster(db: SupabaseClient, userId: string, songId: string): Promise<StudioMaster | null> {
  const { data, error } = await db
    .from("studio_jobs")
    .select("id,result_key,params,finished_at,created_at")
    .eq("user_id", userId)
    .eq("song_id", songId)
    .eq("status", "succeeded")
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const row = (data ?? [])[0] as { id: string; result_key: string | null; params: Record<string, unknown> | null; finished_at: string | null } | undefined;
  const key = String(row?.result_key ?? "");
  if (!row || !key.startsWith(`masters/${userId}/`)) return null;
  return { jobId: String(row.id), key, finishedAt: row.finished_at ?? null, keyShift: Number(row.params?.keyShift ?? 0) || 0 };
}
