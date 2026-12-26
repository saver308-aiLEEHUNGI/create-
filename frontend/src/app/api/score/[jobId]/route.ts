/**
 * /api/score/[jobId] — 완성된 악보 1건의 편집본 조회(GET)와 편집 저장(PUT).
 *   GET : 원본 초안(draft), 지금 화면에 보여 줄 악보(편집본이 있으면 편집본), 파일 링크
 *   PUT : 회원이 고친 score_json 을 검증·정규화 → Modal render 로 PDF·MusicXML 다시 만들기 → score_edits 저장
 * 편집·저장은 횟수를 차감하지 않는다(새 job 을 만들지 않는다). 원본 초안(score_jobs.result)은 건드리지 않는다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/score/score-adapter";
import { allFiles, db, renderScore } from "@/lib/score/score-server";
import { draftOf, loadOwnedJob, resultFiles } from "@/lib/score/score-jobs";
import { normalizeScore, type ScoreJson } from "@/lib/score/score-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const { jobId } = await ctx.params;
  const found = await loadOwnedJob(user, jobId);
  if ("response" in found) return found.response;
  const { job } = found;

  const s = db();
  const { data: edit, error } = await s
    .from("score_edits")
    .select("score_json,revised,updated_at")
    .eq("job_id", job.id)
    .eq("user_id", user)
    .maybeSingle();
  if (error) {
    console.error("[api/score/job] edit load", error.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const draft = draftOf(job);
  const edited = edit ? { revised: Number(edit.revised) || 1, updated_at: String(edit.updated_at) } : null;
  const score = edit ? (edit.score_json as ScoreJson) : draft;
  const files = job.status === "done" ? await allFiles(job.id, resultFiles(job), job.title) : {};
  return NextResponse.json({
    job: { id: job.id, track_key: job.track_key, title: job.title, status: job.status, created_at: job.created_at, finished_at: job.finished_at },
    draft,
    score,
    edited,
    files,
    warnings: job.result?.warnings ?? [],
  });
}

export async function PUT(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const { jobId } = await ctx.params;
  const found = await loadOwnedJob(user, jobId);
  if ("response" in found) return found.response;
  const { job } = found;
  if (job.status !== "done") return NextResponse.json({ code: "not_done" }, { status: 409 });
  const draft = draftOf(job);
  if (!draft) return NextResponse.json({ code: "not_done" }, { status: 409 });

  const raw = await req.text().catch(() => "");
  if (raw.length > 1_600_000) return NextResponse.json({ code: "too_big_score" }, { status: 413 });
  let body: { score?: unknown } | null = null;
  try {
    body = JSON.parse(raw) as { score?: unknown };
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const norm = normalizeScore(body.score);
  if (!norm.ok) return NextResponse.json({ code: norm.code }, { status: 422 });
  const score = norm.score;

  // 초안의 뼈대는 바꿀 수 없다 — 마디 수, 4부 유무
  if (score.bars.length !== draft.bars.length) return NextResponse.json({ code: "bar_count" }, { status: 422 });
  if (Boolean(draft.satb) !== Boolean(score.satb)) return NextResponse.json({ code: "satb_mismatch" }, { status: 422 });
  score.title = job.title;

  const rendered = await renderScore(job.id, score, job.title);
  if (!rendered.ok) {
    console.error("[api/score/job] render failed", rendered.error);
    return NextResponse.json({ code: "render_failed" }, { status: 502 });
  }

  const s = db();
  const { data: prev } = await s.from("score_edits").select("revised").eq("job_id", job.id).eq("user_id", user).maybeSingle();
  const revised = (Number(prev?.revised) || 0) + 1;
  const updated_at = new Date().toISOString();
  const { error: upErr } = await s
    .from("score_edits")
    .upsert({ job_id: job.id, user_id: user, score_json: score, revised, updated_at }, { onConflict: "job_id" });
  if (upErr) {
    console.error("[api/score/job] edit upsert", upErr.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const files = await allFiles(job.id, rendered.files, job.title);
  return NextResponse.json({ ok: true, score, edited: { revised, updated_at }, files, render_seconds: rendered.seconds ?? null });
}
