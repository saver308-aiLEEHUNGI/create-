/**
 * GET /api/score/[jobId]/audio?kind=vocal|inst&ts=...&sig=...
 * 브라우저 Web Audio 검산 재생용 보컬/반주 스템 스트림(같은 주소). GET 상세에서 발급한 6시간 서명 토큰을 검증한다.
 * R2 의 제자리 파일 scores/{job}/{kind}_mp3 를 Range 요청까지 그대로 넘겨준다.
 */
import { NextResponse } from "next/server";
import { db, r2GetObject, verifyAudioToken } from "@/lib/score/score-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const k = sp.get("kind");
  const kind = k === "vocal" || k === "inst" ? (k as "vocal" | "inst") : null;
  if (!kind) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return NextResponse.json({ code: "not_found" }, { status: 404 });
  if (!verifyAudioToken(jobId, kind, sp.get("ts"), sp.get("sig"))) return NextResponse.json({ code: "forbidden" }, { status: 403 });

  const { data, error } = await db().from("score_jobs").select("id,status,files:result->files").eq("id", jobId).maybeSingle();
  if (error || !data) return NextResponse.json({ code: "not_found" }, { status: 404 });
  const row = data as unknown as { id: string; status: string; files: string[] | null };
  if (row.status !== "done" || !Array.isArray(row.files) || !row.files.includes(`${kind}_mp3`)) {
    return NextResponse.json({ code: "not_found" }, { status: 404 });
  }
  try {
    const out = await r2GetObject(`scores/${jobId}/${kind}_mp3`, req.headers.get("range") || null);
    const body = out.Body as unknown as { transformToWebStream?: () => ReadableStream; on?: unknown };
    const stream = body.transformToWebStream ? body.transformToWebStream() : (body as unknown as ReadableStream);
    const headers: Record<string, string> = {
      "content-type": out.ContentType || "audio/mpeg",
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=3600",
    };
    if (out.ContentLength != null) headers["content-length"] = String(out.ContentLength);
    if (out.ContentRange) headers["content-range"] = out.ContentRange;
    return new Response(stream, { status: out.ContentRange ? 206 : 200, headers });
  } catch (e) {
    console.error("[score/audio]", (e as Error).name, (e as Error).message);
    return NextResponse.json({ code: "not_found" }, { status: 404 });
  }
}
