/**
 * /api/score/[jobId] — 완성된 악보 1건의 편집본 조회(GET)와 편집 저장(PUT).
 *   GET : 원본 초안(draft), 지금 화면에 보여 줄 악보(편집본이 있으면 편집본), 파일 링크
 *   PUT : 회원이 고친 score_json 을 검증·정규화 → 저장 한도 확인 → Modal render 로 새 폴더에 PDF·MusicXML 만들기 → score_edits 저장
 * 편집·저장은 횟수를 차감하지 않는다(새 job 을 만들지 않는다). 원본 초안(score_jobs.result)은 건드리지 않는다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/score/score-adapter";
import { allFiles, allFilesChecked, audioToken, db, deleteRevision, renderKeysFor, renderScore, signedGetUrl, staticKeyOf, STATIC_KEYS, streamFilesFor } from "@/lib/score/score-server";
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
    .select("score_json,revised,updated_at,file_rev")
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
  // 수정본(rev)이 있으면 그 폴더에 실제로 있는 파일만 링크한다 — 빠진 파일은 missingFiles 로 알린다(초안 음원을 수정본으로 속이지 않는다)
  const checked = job.status === "done" ? await allFilesChecked(job.id, resultFiles(job), job.title, edit?.file_rev as string | null | undefined) : { files: {}, missing: [] };
  const files = checked.files;
  const missingFiles = checked.missing;
  // 실시간 검산 재생용 오디오 주소(같은 주소 스트림, 6시간 서명)
  const audio: { vocal?: string; inst?: string } = {};
  if (job.status === "done") {
    const rf = resultFiles(job);
    for (const kind of ["vocal", "inst"] as const) {
      if (rf.includes(`${kind}_mp3`)) {
        const { ts, sig } = audioToken(job.id, kind);
        audio[kind] = `/api/score/${job.id}/audio?kind=${kind}&ts=${ts}&sig=${sig}`;
      }
    }
  }
  return NextResponse.json({
    job: { id: job.id, track_key: job.track_key, title: job.title, status: job.status, created_at: job.created_at, finished_at: job.finished_at },
    draft,
    score,
    edited,
    files,
    streamFiles: streamFilesFor(job.id, files),
    missingFiles,
    warnings: job.result?.warnings ?? [],
    audio: Object.keys(audio).length ? audio : undefined,
    verify: job.result?.verify ?? null,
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
  // bar_overflow: 한 마디를 넘치는 마디는 자르지 않고 거절한다(음·가사가 조용히 사라지지 않게)
  if (!norm.ok) return NextResponse.json({ code: norm.code, ...(norm.bar !== undefined ? { bar: norm.bar, voice: norm.voice } : {}) }, { status: 422 });
  const score = norm.score;

  // 초안의 뼈대는 바꿀 수 없다 — 마디 수, 4부 유무
  if (score.bars.length !== draft.bars.length) return NextResponse.json({ code: "bar_count" }, { status: 422 });
  if (Boolean(draft.satb) !== Boolean(score.satb)) return NextResponse.json({ code: "satb_mismatch" }, { status: 422 });
  if (Boolean(draft.duet) !== Boolean(score.duet)) return NextResponse.json({ code: "duet_mismatch" }, { status: 422 });
  score.title = job.title;

  const s = db();
  const { data: c, error: claimErr } = await s.rpc("score_render_claim", { p_user: user, p_job: job.id });
  if (claimErr || !c) {
    console.error("[api/score/job] claim", claimErr?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const claim = c as { ok: boolean; code?: string; render_id?: string };
  if (!claim.ok || !claim.render_id) return NextResponse.json({ code: claim.code ?? "server" }, { status: 429 });
  const rev = claim.render_id;

  // 새 폴더(rev)에 그린다. 실패하거나 시간이 넘어도 지금 받을 수 있는 파일은 바뀌지 않는다.
  // 보컬 스템이 있는 악보는 편집 저장 때도 L/R 검산 음원(verify_mp3)을 다시 만든다.
  const renderOpts: { vocalUrl?: string; timing?: { offset: number; u: number } } = {};
  if (resultFiles(job).includes("vocal_mp3") && job.result?.verify) {
    renderOpts.vocalUrl = await signedGetUrl(staticKeyOf(job.id, "vocal_mp3"), 900);
    renderOpts.timing = { offset: job.result.verify.offset, u: job.result.verify.u };
  }
  const rendered = await renderScore(job.id, score, job.title, rev, renderOpts);
  if (!rendered.ok) {
    console.error("[api/score/job] render failed", rendered.error);
    await s.rpc("score_render_end", { p_render: rev, p_ok: false });
    // 실패·시간 초과로 끝난 렌더가 저장소에 일부 올려 둔 파일이 있으면 정리한다(보이지 않는 고아 파일 방지)
    await deleteRevision(job.id, rev).catch(() => {});
    return NextResponse.json({ code: "render_failed" }, { status: 502 });
  }
  const { data: d, error: upErr } = await s.rpc("score_render_commit", { p_render: rev, p_score: score });
  const done = d as { ok: boolean; code?: string; revised: number; updated_at: string; old_rev: string | null } | null;
  if (upErr || !done?.ok) {
    console.error("[api/score/job] commit", upErr?.message ?? done?.code);
    return NextResponse.json({ code: done?.code === "stale" ? "save_busy" : "server" }, { status: done?.code === "stale" ? 409 : 500 });
  }
  if (done.old_rev) await deleteRevision(job.id, done.old_rev);
  // 보컬·반주 스템은 다시 그리지 않고 제자리 파일을 그대로 가리킨다 — 저장 응답에서 빠뜨리면 화면의 파일 목록에서 사라진다
  const staticKeys = resultFiles(job).filter((k) => (STATIC_KEYS as string[]).includes(k));
  const files = await allFiles(job.id, [...rendered.files, ...staticKeys], job.title, rev);
  // 실제로 만들어지지 않은 파일이 있으면 숨기지 않고 missingFiles 로 알린다(초안 음원으로 대신 보여 주지 않는다)
  const expectedKeys = renderKeysFor(score, Boolean(renderOpts.vocalUrl && renderOpts.timing));
  const missingFiles = expectedKeys.filter((k) => !rendered.files.includes(k));
  return NextResponse.json({ ok: true, score, edited: { revised: done.revised, updated_at: done.updated_at }, files, streamFiles: streamFilesFor(job.id, files), missingFiles, render_seconds: rendered.seconds ?? null });
}
