/**
 * GET /api/score/[jobId]/file?key=melody_pdf&ts=...&sig=... [&inline=1]
 * 완성된 악보 파일을 같은 주소로 흘려 보낸다.
 *   - 브라우저가 파일을 직접 받아(원하는 폴더 저장 창 · 사진(이미지) 변환 · 나눠 주기)에 쓸 수 있고,
 *   - inline=1 이면 새 탭에서 PDF 를 바로 펼쳐 본다(다운로드가 아니라 보기).
 * 서버가 목록·상세 응답에서 발급한 서명 토큰(6시간)이 있어야 하며, 그 작업의 그 파일 하나만 연다.
 * 수정본(score_edits.file_rev)이 있으면 수정본 폴더의 파일을, 수정한 적이 없으면 처음 초안 파일을 준다.
 */
import { NextResponse } from "next/server";
import { db, fileKey, FILE_KEYS, FILES, r2GetObject, STATIC_KEYS, TYPE, verifyFileToken, type FileKey } from "@/lib/score/score-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  const key = sp.get("key") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(jobId) || !(FILE_KEYS as string[]).includes(key)) {
    return NextResponse.json({ code: "bad_request" }, { status: 400 });
  }
  if (!verifyFileToken(jobId, key, sp.get("ts"), sp.get("sig"))) {
    return NextResponse.json({ code: "forbidden" }, { status: 403 });
  }

  const { data, error } = await db().from("score_jobs").select("id,status,title,files:result->files").eq("id", jobId).maybeSingle();
  if (error || !data) return NextResponse.json({ code: "not_found" }, { status: 404 });
  const row = data as unknown as { id: string; status: string; title: string; files: string[] | null };
  if (row.status !== "done" || !Array.isArray(row.files) || !row.files.includes(key)) {
    return NextResponse.json({ code: "not_found" }, { status: 404 });
  }

  const k = key as FileKey;
  const { data: edit } = await db().from("score_edits").select("file_rev").eq("job_id", jobId).maybeSingle();
  const rev = (edit as { file_rev?: string | null } | null)?.file_rev ?? null;
  // 수정본이 있으면 수정본 폴더만 본다 — 초안 파일을 수정본인 것처럼 주지 않는다 (스템 음원은 언제나 제자리 파일)
  const candidates: string[] = [];
  if (rev && !STATIC_KEYS.includes(k)) candidates.push(fileKey(jobId, k, rev));
  else candidates.push(fileKey(jobId, k, null));

  const range = req.headers.get("range");
  let out: Awaited<ReturnType<typeof r2GetObject>> | null = null;
  for (const cand of candidates) {
    try {
      out = await r2GetObject(cand, range || null);
      break;
    } catch (e) {
      const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err?.name === "NoSuchKey" || err?.$metadata?.httpStatusCode === 404) continue;
      console.error("[score/file]", err?.name, (e as Error).message);
      break;
    }
  }
  if (!out) return NextResponse.json({ code: "not_found" }, { status: 404 });

  try {
    const body = out.Body as unknown as { transformToWebStream?: () => ReadableStream };
    const stream = body.transformToWebStream ? body.transformToWebStream() : (out.Body as unknown as ReadableStream);
    const ext = FILES[k][1];
    const inline = sp.get("inline") === "1" && ext === "pdf";
    const fname = `${row.title} - ${FILES[k][0]}`;
    const headers: Record<string, string> = {
      "content-type": TYPE[ext],
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(fname)}`,
      "accept-ranges": "bytes",
      // 같은 주소라도 수정본을 저장하면 내용이 바뀐다 — 예전 파일이 다시 나오지 않게 저장해 두지 않는다
      "cache-control": "private, no-store",
    };
    if (out.ContentLength != null) headers["content-length"] = String(out.ContentLength);
    if (out.ContentRange) headers["content-range"] = out.ContentRange;
    return new Response(stream, { status: out.ContentRange ? 206 : 200, headers });
  } catch (e) {
    console.error("[score/file] stream", (e as Error).name, (e as Error).message);
    return NextResponse.json({ code: "not_found" }, { status: 404 });
  }
}
