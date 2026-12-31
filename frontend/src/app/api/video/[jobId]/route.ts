/**
 * GET /api/video/[jobId] — 완곡 영상 작업 1건의 상태·다운로드 링크(강제 attachment 헤더).
 * 소유자만 볼 수 있다(남의 작업 403, 없으면 404). 진행률 폴링(3초)에서도 쓴다.
 */
import { NextResponse } from "next/server";
import { getUserId, UUID_RE } from "@/lib/video/video-adapter";
import { db, downloadDisposition, presignGetVideo } from "@/lib/video/video-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface Row {
  id: string;
  user_id: string;
  song_id: string;
  title: string;
  artist: string;
  path: string;
  options: Record<string, unknown> | null;
  sync: { mode?: string; lines?: unknown[] } | null;
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  result: {
    mp4_key?: string | null;
    thumb_key?: string | null;
    bytes?: number | null;
    width?: number | null;
    height?: number | null;
    duration_sec?: number | null;
    seconds?: number | null;
    probe?: boolean;
    /** 실제로 쓴 자동 싱크 방법 — lrc | manual | align | energy | even | asr | none */
    sync_source?: string | null;
  } | null;
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
}

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const { jobId } = await ctx.params;
  if (!UUID_RE.test(jobId)) return NextResponse.json({ code: "not_found" }, { status: 404 });
  const s = db();
  await s.rpc("video_sweep", { p_user: user });
  const { data, error } = await s
    .from("video_jobs")
    .select("id,user_id,song_id,title,artist,path,options,sync,status,error_code,charged,result,created_at,finished_at,expires_at")
    .eq("id", jobId)
    .maybeSingle();
  if (error) {
    console.error("[api/video/job] load", error.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ code: "not_found" }, { status: 404 });
  const row = data as unknown as Row;
  if (row.user_id !== user) return NextResponse.json({ code: "forbidden" }, { status: 403 });

  const res = row.result ?? null;
  const done = row.status === "done" && Boolean(res?.mp4_key);
  const download_url = done && res?.mp4_key
    ? await presignGetVideo(res.mp4_key, 3600, {
        disposition: downloadDisposition(row.title),
        contentType: "video/mp4",
        cacheControl: "no-store",
      }).catch(() => null)
    : null;
  const thumb_url = done && res?.thumb_key
    ? await presignGetVideo(res.thumb_key, 3600, { contentType: "image/jpeg" }).catch(() => null)
    : null;

  const { data: uploads } = await s
    .from("youtube_uploads")
    .select("id,job_id,video_id,privacy_status,title,status,error_code,created_at,finished_at")
    .eq("user_id", user)
    .eq("job_id", jobId)
    .order("created_at", { ascending: false });

  return NextResponse.json({
    job: {
      id: row.id,
      song_id: row.song_id,
      title: row.title,
      artist: row.artist,
      path: row.path,
      status: row.status,
      error_code: row.error_code,
      charged: row.charged,
      options: row.options ?? {},
      sync_mode: row.sync?.mode ?? null,
      lines: Array.isArray(row.sync?.lines) ? row.sync!.lines!.length : 0,
      // 적힌 시각을 그대로 쓴 영상(lrc·manual·even)만 줄 시각을 넘긴다 — align·energy 는 엔진이 안에서 다시 맞춰 저장된 값과 다르다
      sync_lines:
        done && (res?.sync_source === "lrc" || res?.sync_source === "manual" || res?.sync_source === "even") && Array.isArray(row.sync?.lines)
          ? row.sync!.lines!.slice(0, 120).map((l) => ({ t: Number((l as { t?: unknown }).t), end: Number((l as { end?: unknown }).end), text: String((l as { text?: unknown }).text ?? "") }))
          : null,
      created_at: row.created_at,
      finished_at: row.finished_at,
      expires_at: row.expires_at,
      result: done ? res : null,
      download_url,
      thumb_url,
      youtube_uploads: uploads ?? [],
    },
  });
}
