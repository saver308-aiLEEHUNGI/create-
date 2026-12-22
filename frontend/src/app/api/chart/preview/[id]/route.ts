import { fail, serverFail } from "@/lib/http";
import { isDemoMode, isR2Configured, isSupabaseConfigured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { getObjectStream, readObjectPrefix } from "@/lib/r2";
import { parseWavInfo } from "@/lib/wav-header";
import { GUEST_PREVIEW_SECONDS, isChartVisibleSong } from "@/lib/chart-audio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 비회원 60초 미리듣기 스트림.
 * 공개 차트(v_chart_public)에 오른 곡의 WAV 앞부분에서 정확히 60초 분량(byteRate × 60)만 잘라 스트리밍한다.
 * 응답의 전체 길이(Content-Range 의 total) 자체가 60초 분량으로 보고되므로, 브라우저가 탐색하거나
 * <audio> 를 직접 조작해도 60초 이후 구간은 애초에 내려오지 않는다.
 * (회원 완곡 감상은 /api/chart 가 내려주는 R2 presigned URL 을 쓴다.)
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return fail(400, "bad_song_id", "곡 ID 형식이 올바르지 않습니다.");
  if (isDemoMode() && !isSupabaseConfigured()) return fail(404, "preview_unavailable", "체험 모드에서는 미리듣기를 제공하지 않습니다.");
  if (!isR2Configured()) return fail(503, "r2_unavailable", "음원 스트리밍이 설정되지 않았습니다.");

  try {
    const db = getServiceClient();
    const { data: row, error } = await db
      .from("songs")
      .select("id,wav_key,status,published_at,final_grade")
      .eq("id", id)
      .maybeSingle();
    if (error) return serverFail("preview_query_failed", error);
    if (!row || !row.wav_key || !isChartVisibleSong(row as Record<string, unknown>)) {
      return fail(404, "not_found", "차트에 공개된 곡이 아닙니다.");
    }

    const key = String(row.wav_key);
    const prefix = await readObjectPrefix(key, 4096);
    const info = parseWavInfo(prefix);
    if (!info || info.byteRate <= 0) return fail(502, "unsupported_audio", "미리듣기를 지원하지 않는 음원 형식입니다.");

    // WAV 헤더(dataOffset) + 60초 분량 PCM 데이터까지만 내려준다. 헤더가 포함돼야 디코딩되고,
    // 전체 길이(total)가 60초 분량으로 보고되므로 브라우저는 60초 이후로 탐색할 수 없다.
    const limitDataBytes = info.byteRate * GUEST_PREVIEW_SECONDS;
    const rawDataBytes =
      info.dataSize > 0 && info.dataSize < 0x7fffffff ? Math.min(info.dataSize, limitDataBytes) : limitDataBytes;
    const frame = Math.max(1, info.blockAlign);
    const dataBytes = Math.max(frame, Math.floor(rawDataBytes / frame) * frame);
    const total = info.dataOffset + dataBytes;

    const rangeHeader = req.headers.get("range");
    let start = 0;
    let end = total - 1;
    let partial = false;
    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        partial = true;
        if (m[1] === "" && m[2] !== "") {
          // suffix range: 마지막 N 바이트
          start = Math.max(0, total - Number(m[2]));
        } else {
          start = m[1] === "" ? 0 : Number(m[1]);
          if (m[2] !== "") end = Math.min(Number(m[2]), total - 1);
        }
      }
    }
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (!Number.isFinite(end) || end < start) end = total - 1;

    if (start >= total) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}`, "Accept-Ranges": "bytes", "Cache-Control": "no-store" },
      });
    }
    end = Math.min(end, total - 1);
    const length = end - start + 1;

    const upstream = await getObjectStream(key, { start, end });

    const headers = new Headers({
      "Content-Type": "audio/wav",
      "Accept-Ranges": "bytes",
      "Content-Length": String(length),
      "Cache-Control": "private, no-store",
      "X-Preview-Limit-Seconds": String(GUEST_PREVIEW_SECONDS),
    });
    if (partial) headers.set("Content-Range", `bytes ${start}-${end}/${total}`);
    return new Response(upstream.body, { status: partial ? 206 : 200, headers });
  } catch (err) {
    console.error("[api/chart/preview] failed:", (err as Error).message);
    return fail(500, "preview_failed", "미리듣기 스트림을 열지 못했습니다.");
  }
}
