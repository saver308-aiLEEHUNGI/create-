import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { mapSongRow } from "@/lib/mappers";
import { stageStatuses } from "@/lib/review-pipeline";
import { DEMO_MY_SONGS } from "@/lib/demo-data";
import { demoUploadToSong, demoSongsWithStage, readDemoStages, readDemoUploads } from "@/lib/demo-state";
import type { Song } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/songs — 내 방 목록 (5단계 진행 상태 포함) */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  if (session.demo || isDemoMode()) {
    const stages = readDemoStages(req);
    const uploaded = readDemoUploads(req).map((u) => demoUploadToSong(u, stages[u.id] ?? 2));
    const songs = [...uploaded, ...demoSongsWithStage(stages, DEMO_MY_SONGS)];
    return json({
      songs: songs.map((song) => ({ song, stages: stageStatuses(song) })),
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const { data, error } = await db
      .from("songs")
      .select("*")
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) return fail(500, "song_list_failed", error.message);

    const songs = (data ?? []).map((row) => mapSongRow(row as Record<string, unknown>));
    return json({ songs: songs.map((song: Song) => ({ song, stages: stageStatuses(song) })), demo: false });
  } catch (err) {
    return fail(500, "song_list_failed", (err as Error).message);
  }
}
