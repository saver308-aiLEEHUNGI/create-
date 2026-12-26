/**
 * POST /api/score/[jobId]/revert — 저장한 수정본을 버리고 처음 초안으로 되돌린다.
 * 초안(score_jobs.result.score_json)으로 PDF·MusicXML 을 다시 만들고 score_edits 행을 지운다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/score/score-adapter";
import { allFiles, db, renderScore } from "@/lib/score/score-server";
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
  const { data: edit, error } = await s.from("score_edits").select("job_id").eq("job_id", job.id).eq("user_id", user).maybeSingle();
  if (error) {
    console.error("[api/score/revert] load", error.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  if (!edit) return NextResponse.json({ ok: true, score: draft, edited: null, files: await allFiles(job.id, resultFiles(job), job.title) });

  const rendered = await renderScore(job.id, draft, job.title);
  if (!rendered.ok) {
    console.error("[api/score/revert] render", rendered.error);
    return NextResponse.json({ code: "render_failed" }, { status: 502 });
  }
  const { error: delErr } = await s.from("score_edits").delete().eq("job_id", job.id).eq("user_id", user);
  if (delErr) {
    console.error("[api/score/revert] delete", delErr.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, score: draft, edited: null, files: await allFiles(job.id, rendered.files, job.title), render_seconds: rendered.seconds ?? null });
}
