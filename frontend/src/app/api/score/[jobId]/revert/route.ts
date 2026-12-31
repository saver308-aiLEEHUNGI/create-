/**
 * POST /api/score/[jobId]/revert — 저장한 수정본을 버리고 처음 초안으로 되돌린다.
 * 원본 파일이 따로 남아 있으므로 score_edits 행만 지우면 된다(다시 그리지 않아 비용 0원).
 * 예전 방식으로 원본 파일이 덮어써진 행(base_dirty)만 원본을 한 번 다시 그린다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/score/score-adapter";
import { allFiles, db, deleteRevision, renderScore, signedGetUrl, staticKeyOf, streamFilesFor } from "@/lib/score/score-server";
import { draftOf, loadOwnedJob, resultFiles } from "@/lib/score/score-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const { jobId } = await ctx.params;
  const found = await loadOwnedJob(user, jobId);
  if ("response" in found) return found.response;
  const { job } = found;
  if (job.status !== "done") return NextResponse.json({ code: "not_done" }, { status: 409 });
  const draft = draftOf(job);
  if (!draft) return NextResponse.json({ code: "not_done" }, { status: 409 });

  const s = db();
  const { data: edit, error } = await s.from("score_edits").select("job_id,file_rev,base_dirty").eq("job_id", job.id).eq("user_id", user).maybeSingle();
  if (error) {
    console.error("[api/score/revert] load", error.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  if (!edit) {
    const files = await allFiles(job.id, resultFiles(job), job.title);
    return NextResponse.json({ ok: true, score: draft, edited: null, files, streamFiles: streamFilesFor(job.id, files) });
  }

  if (edit.base_dirty) {
    const { data: c } = await s.rpc("score_render_claim", { p_user: user, p_job: job.id });
    const claim = c as { ok: boolean; code?: string; render_id?: string } | null;
    if (!claim?.ok) return NextResponse.json({ code: claim?.code ?? "server" }, { status: claim ? 429 : 500 });
    const renderOpts: { vocalUrl?: string; timing?: { offset: number; u: number } } = {};
    if (resultFiles(job).includes("vocal_mp3") && job.result?.verify) {
      renderOpts.vocalUrl = await signedGetUrl(staticKeyOf(job.id, "vocal_mp3"), 900);
      renderOpts.timing = { offset: job.result.verify.offset, u: job.result.verify.u };
    }
    const rendered = await renderScore(job.id, draft, job.title, null, renderOpts);
    await s.rpc("score_render_end", { p_render: claim.render_id, p_ok: rendered.ok });
    if (!rendered.ok) {
      console.error("[api/score/revert] render", rendered.error);
      return NextResponse.json({ code: "render_failed" }, { status: 502 });
    }
  }
  const { error: delErr } = await s.from("score_edits").delete().eq("job_id", job.id).eq("user_id", user);
  if (delErr) {
    console.error("[api/score/revert] delete", delErr.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  if (edit.file_rev) await deleteRevision(job.id, String(edit.file_rev));
  const files = await allFiles(job.id, resultFiles(job), job.title);
  return NextResponse.json({ ok: true, score: draft, edited: null, files, streamFiles: streamFilesFor(job.id, files) });
}
