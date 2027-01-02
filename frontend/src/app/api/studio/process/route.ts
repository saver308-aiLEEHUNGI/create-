import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { studioRequestSchema, outputModeInfo, STEM6_DISABLED_MESSAGE } from "@/lib/studio-params";
import { planOf, studioEntitlement } from "@/lib/plans";
import { isDemoMode, isEngineConfigured, isR2Configured, env } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { buildResultKey, presignGet, presignGetDownload, presignPut, studioDownloadName } from "@/lib/r2";
import { dispatchRender, type RenderInput } from "@/lib/audio-engine";
import { demoJobState, demoReport, isDemoJobId, newDemoJobId, parseDemoJobId } from "@/lib/demo-jobs";
import { enforceSurveyGate } from "@/lib/survey-gate";
import { collectSoundDirecting } from "@/lib/sound-directing";
import { mixRunProofHash, signProofHash } from "@/lib/proof-hash";
import type { StudioJob } from "@/lib/types";

/** 동시에 진행할 수 있는 본인 GPU 작업 수 */
const MAX_ACTIVE_JOBS_PER_USER = 1;
/** 콜백이 이 시간 안에 오지 않으면 실패로 정리한다 (분) */
const STALE_JOB_MINUTES = 45;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* ------------------------------------------------------------------ */
/* POST /api/studio/process — 믹싱·마스터링 작업 생성 + GPU 워커 큐 전송 */
/* ------------------------------------------------------------------ */

export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, studioRequestSchema);
  if (!parsed.ok) return parsed.response;
  const request = parsed.data;

  // 0-a) 2027-01-02 법무 차단선 — 6스템(master_pro)은 가중치 라이선스 검토 중이라 신규 요청을 막는다.
  //      (과거 저장된 master_pro 작업 결과 조회 GET 은 그대로 허용 — 막 읽기 호환은 깨지지 않는다)
  if (request.mode === "master_pro") {
    return fail(400, "stem6_disabled", STEM6_DISABLED_MESSAGE);
  }

  // 0) 유료 전환 의향 설문 게이트 (2회 사용 후 1회)
  const gate = await enforceSurveyGate(session, req);
  if (gate) return gate;

  // 1) 요금제 권한 (일반회원의 전문가용 탭은 미리보기 전용)
  const entitlement = studioEntitlement(session.user.plan, request.mode);
  if (!entitlement.allowed) {
    return fail(403, entitlement.previewOnly ? "preview_only" : "plan_required", entitlement.reason ?? "이용 권한이 없습니다.", {
      previewOnly: entitlement.previewOnly,
      mode: request.mode,
      plan: session.user.plan,
    });
  }

  // 2) 무료 베이직 간편 마스터링 맛보기 1회 제한
  //    (무료 오픈 베타 기간에는 simpleStudio 가 'full' 이 되어 이 제한을 받지 않는다)
  const plan = planOf(session.user.plan);
  if (session.user.plan === "free" && request.mode === "simple" && plan.simpleStudio === "trial") {
    const trialCheck = await countTrialUsage(session.user.id, session.demo);
    if (trialCheck.blocked) {
      return fail(429, "trial_exhausted", "무료 베이직의 간편 마스터링 맛보기 1회를 모두 사용했습니다. 실버 회원부터 계속 이용할 수 있습니다.");
    }
  }

  let trackTitle = request.title?.trim() || `${request.genre} 마스터링`;

  // 3) 재처리 한도 (곡당 실버 2회·골드 3회, 일반 1회) — songId 가 있는 곡 단위 요청
  if (request.songId && !session.demo && isR2Configured() && isEngineConfigured()) {
    const retryAdmin = session.user.role === "admin" || Boolean(session.user.admin);
    const retry = retryAdmin ? 0 : await countRetries(session.user.id, request.songId);
    if (!retryAdmin && retry > session.user.retriesPerSong) {
      return fail(429, "retry_limit", `이 곡의 재처리 한도(${session.user.retriesPerSong}회)를 모두 사용했습니다. 설정을 바꾼 새 결과가 더 필요하면 문의해 주세요.`);
    }
  }

  const modeInfo = outputModeInfo(request.outputMode);
  const targetLufs = request.targets?.lufs ?? modeInfo.targetLufs;
  const truePeak = request.targets?.truePeakDbtp ?? modeInfo.truePeakDbtp;
  const jobId = crypto.randomUUID();

  const inputs: { kind: RenderInput["kind"]; key: string }[] = [];
  if (request.inputs.master) inputs.push({ kind: "master", key: request.inputs.master.key });
  if (request.inputs.vocal) inputs.push({ kind: "vocal", key: request.inputs.vocal.key });
  if (request.inputs.instrumental) inputs.push({ kind: "instrumental", key: request.inputs.instrumental.key });

  /* ---------------- 데모 모드: 실제 렌더 없이 큐 흐름만 재현 ---------------- */
  if (session.demo || isDemoMode() || !isR2Configured() || !isEngineConfigured()) {
    if (!session.demo && !isDemoMode()) {
      return fail(503, "pipeline_unavailable", "GPU 워커 또는 R2 저장소가 설정되지 않았습니다. README 의 배포 순서를 확인해 주세요.");
    }
    return json(
      {
        jobId: newDemoJobId({ mode: request.mode, targetLufs, truePeakDbtp: truePeak }),
        status: "queued",
        progress: 0,
        mode: request.mode,
        targetLufs,
        truePeakDbtp: truePeak,
        demo: true,
        message: "체험 모드: 실제 GPU 렌더 대신 큐 상태를 시뮬레이션합니다. (KAIM_DEMO_MODE=0 + R2/GPU 설정 시 실제 WAV 생성)",
      },
      { status: 202 },
    );
  }

  /* ---------------- 실제 작업 ---------------- */
  try {
    const db = getServiceClient();
    const adminUnlimited = session.user.role === "admin" || Boolean(session.user.admin);
    const planNow = planOf(session.user.plan);

    // (0) 한 번 올린 곡(songId) 그대로 믹싱 — inputs 없이 songId만 오면 내 방 곡의 wav_key를 master 입력으로 쓴다.
    //     곡 소유(user_id)와 업로드 완료(status ≠ draft)를 확인하므로 남의 음원은 쓸 수 없다. 업로드 횟수는 다시 차감하지 않는다.
    let reusedSongKey: string | null = null;
    if (
      request.songId &&
      !request.inputs.master &&
      !request.inputs.vocal &&
      !request.inputs.instrumental &&
      request.mode === "simple" // master_pro(6스템)는 위에서 차단되므로 여기까지 오지 않는다
    ) {
      const { data: songRow, error: songErr } = await db
        .from("songs")
        .select("id,title,wav_key,user_id,status")
        .eq("id", request.songId)
        .eq("user_id", session.user.id)
        .neq("status", "draft")
        .neq("status", "rejected") // 업로드 검사에서 거절된 파일은 처리하지 않는다
        .maybeSingle();
      if (songErr) return serverFail("song_query_failed", songErr);
      if (!songRow?.wav_key) return fail(404, "song_not_found", "내가 올린 곡만 믹싱에 다시 쓸 수 있습니다.");
      reusedSongKey = String(songRow.wav_key);
      inputs.push({ kind: "master", key: reusedSongKey });
      if (songRow.title) trackTitle = String(songRow.title).slice(0, 120);
    }

    // (필수) 본인 스튜디오 폴더(studio/{userId}/)의 파일만 서명한다 — 남의 음원 경로를 받아가지 못하게 막는다.
    //        (단, 위에서 소유를 확인한 내 방 곡의 wav_key 는 예외)
    const ownPrefix = `studio/${session.user.id}/`;
    const signKeys = [...inputs.map((i) => i.key), request.reference?.key].filter(Boolean) as string[];
    if (signKeys.some((k) => k !== reusedSongKey && (!k.startsWith(ownPrefix) || k.includes("..") || k.includes("\\")))) {
      return fail(403, "not_your_file", "본인이 올린 파일만 처리할 수 있습니다.");
    }

    // (a) 이번 달 GPU 스튜디오 처리 한도 — 요금제 월 곡 수(베타 무료 5곡 등)와 같다.
    if (!adminUnlimited) {
      const monthStart = kstMonthStartIso();
      const { count: monthJobs } = await db
        .from("studio_jobs")
        .select("id", { count: "exact", head: true })
        .eq("user_id", session.user.id)
        .gte("created_at", monthStart)
        .in("status", ["dispatched", "running", "succeeded"]);
      if ((monthJobs ?? 0) >= planNow.monthlyUploads) {
        return fail(
          429,
          "studio_quota_exceeded",
          `이번 달 GPU 스튜디오 처리 한도(${planNow.monthlyUploads}곡)를 모두 사용했습니다. 다음 달에 다시 충전됩니다.`,
          { used: monthJobs ?? 0, limit: planNow.monthlyUploads, plan: planNow.tier },
        );
      }
    }

    // (b) 동시 진행 중 작업 수 제한
    const { count: activeJobs } = await db
      .from("studio_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", session.user.id)
      .in("status", ["queued", "dispatched", "running"]);
    if ((activeJobs ?? 0) >= MAX_ACTIVE_JOBS_PER_USER) {
      return fail(429, "studio_busy", "이미 처리 중인 스튜디오 작업이 있습니다. 완료된 뒤 다시 시작해 주세요.");
    }

    // (c) songId 없이 다시 돌리는 재처리에도 곡당 재처리 한도를 적용한다 (같은 제목 = 같은 곡으로 본다).
    if (!request.songId && !adminUnlimited) {
      const retryNoSong = await countRetriesByTitle(session.user.id, trackTitle, kstMonthStartIso());
      if (retryNoSong > session.user.retriesPerSong) {
        return fail(429, "retry_limit", `이 곡의 재처리 한도(${session.user.retriesPerSong}회)를 모두 사용했습니다. 제목이 같은 다른 곡이라면 파일 이름을 바꿔 올려 주세요.`);
      }
    }

    const signedInputs: { kind: RenderInput["kind"]; url: string }[] = [];
    for (const input of inputs) {
      const url = await presignGet(input.key, 3600);
      signedInputs.push({ kind: input.kind, url });
    }

    // 레퍼런스 기준곡 (matchStrength > 0 일 때만 서명 URL 발급)
    const matchStrength = request.matchStrength ?? 0;
    const referenceUrl = request.reference?.key && matchStrength > 0 ? await presignGet(request.reference.key, 3600) : null;

    const resultKey = buildResultKey(session.user.id, jobId, request.output.bitDepth, request.output.sampleRate);
    const uploadUrl = await presignPut(resultKey, "audio/wav", 7200);

    const params = {
      genre: request.genre,
      keyShift: request.keyShift,
      outputMode: request.outputMode,
      targetLufs,
      truePeakDbtp: truePeak,
      eqBands: request.eqBands ?? [],
      multiband: request.multiband ?? { low: 3.5, mid: 3, high: 2 },
      stems: request.stems ?? [],
      quickPro: request.quickPro ?? null,
      addInstruments: request.addInstruments,
      dynamicBreathing: request.dynamicBreathing,
      adaptiveCleanup: request.adaptiveCleanup,
      phaseMode: request.output.phaseMode,
      referenceUrl,
      matchStrength,
      /** 감사 기록용 — 레퍼런스 기준곡 R2 키 (워커로는 URL 만 넘긴다) */
      referenceKey: request.reference?.key ?? null,
    };

    const soundDirecting = collectSoundDirecting(request, "kaim_studio");
    const { data: jobRow, error: insertError } = await db
      .from("studio_jobs")
      .insert({
        id: jobId,
        user_id: session.user.id,
        song_id: request.songId ?? null,
        mode: request.mode,
        status: "queued",
        progress: 0,
        params: {
          ...params,
          referenceUrl: null,
          title: trackTitle,
          soundDirecting: {
            summary: soundDirecting.summary,
            manualCount: soundDirecting.manualCount,
            items: soundDirecting.items,
          },
        }, // 서명 URL 은 DB 에 남기지 않는다
        input_keys: Object.fromEntries(inputs.map((i) => [i.kind, i.key])),
        target_lufs: targetLufs,
        true_peak_dbtp: truePeak,
        result_key: resultKey,
        engine: env.audioEngineProvider,
      })
      .select("id")
      .single();
    if (insertError?.code === "23505") {
      return fail(429, "studio_busy", "이미 처리 중인 스튜디오 작업이 있습니다. 완료된 뒤 다시 시작해 주세요.");
    }
    if (insertError) return serverFail("job_insert_failed", insertError);
    if (!jobRow) return fail(500, "job_insert_failed", "studio_jobs 생성에 실패했습니다.");

    const dispatch = await dispatchRender({
      jobId,
      mode: request.mode,
      inputs: signedInputs,
      params,
      output: { sampleRate: request.output.sampleRate, bitDepth: request.output.bitDepth, resultKey, uploadUrl },
      callbackUrl: `${env.siteUrl}/api/studio/process/callback`,
    });

    if (!dispatch.dispatched) {
      await db.from("studio_jobs").update({ status: "failed", error: dispatch.error }).eq("id", jobId);
      return fail(502, "engine_dispatch_failed", dispatch.error ?? "GPU 워커에 작업을 보내지 못했습니다.");
    }

    await db
      .from("studio_jobs")
      .update({ status: "dispatched", worker_job_id: dispatch.providerJobId, started_at: new Date().toISOString() })
      .eq("id", jobId);

    // 🎛️ 작업 과정 기록(사운드 디렉팅) 이력 — 공용 aimm_runs 에 기록한다.
    //    charged:false → AI MIXMASTER 곡 사용 횟수(무료 베타 월 5곡)에는 포함되지 않는다.
    //    같은 jobId 는 run_id 로 한 번만 기록된다(재시도 중복 방지).
    try {
      const dbNow = new Date().toISOString();
      const runId = `kaim-studio:${jobId}`;
      const contribDetail = {
        ...soundDirecting.detail,
        title: trackTitle,
        studioJobId: jobId,
      };
      const runRowBase = {
        id: crypto.randomUUID(),
        user_id: session.user.id,
        job_id: null,
        kind: "gpu" as const,
        month: kstMonthOf(dbNow),
        created_at: dbNow,
        run_id: runId,
        track_hash: null,
        charged: false,
        track_title: trackTitle,
        contrib_summary: soundDirecting.summary,
        contrib_detail: contribDetail,
        manual_count: soundDirecting.manualCount,
      };
      const proofHash = signProofHash(mixRunProofHash(runRowBase));
      const { error: runError } = await db.from("aimm_runs").insert({ ...runRowBase, proof_hash: proofHash });
      // 23505(이미 같은 run_id 기록)는 무시한다 — 재시도 중복 방지
      if (runError && runError.code !== "23505") {
        console.error("[sound-directing] aimm_runs insert failed:", runError.message);
      }
    } catch (runErr) {
      /* 기여 이력 기록 실패가 마스터링 자체를 막지는 않지만, 원인은 로그에 남긴다 */
      console.error("[sound-directing] aimm_runs record failed:", (runErr as Error).message);
    }

    return json(
      {
        jobId,
        status: "dispatched",
        progress: 0,
        mode: request.mode,
        targetLufs,
        truePeakDbtp: truePeak,
        demo: false,
      },
      { status: 202 },
    );
  } catch (err) {
    return serverFail("studio_failed", (err as Error));
  }
}

/* ------------------------------------------------------------------ */
/* GET /api/studio/process?jobId= — 작업 큐 상태/결과 조회              */
/* ------------------------------------------------------------------ */

const querySchema = z.object({ jobId: z.string().min(3).optional() });

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({ jobId: url.searchParams.get("jobId") ?? undefined });
  if (!parsed.success) return fail(400, "bad_job_id", "jobId 를 확인해 주세요.");
  const jobId = parsed.data.jobId;

  // 데모 작업: 시간 경과로 queued → running → succeeded
  if (jobId && isDemoJobId(jobId)) {
    const demo = parseDemoJobId(jobId);
    if (!demo) return fail(404, "job_not_found", "체험 작업을 찾을 수 없습니다.");
    const state = demoJobState(demo.startedAt);
    const report =
      state.status === "succeeded"
        ? demoReport({
            targetLufs: demo.targetLufs,
            truePeakDbtp: demo.truePeakDbtp,
            keyShift: 0,
            outputMode: "stream",
            stemsMuted: [],
            bitDepth: 24,
            sampleRate: 48000,
          })
        : null;
    return json<Partial<StudioJob> & { demo: boolean }>({
      id: jobId,
      songId: null,
      mode: demo.mode,
      status: state.status,
      progress: state.progress,
      targetLufs: demo.targetLufs,
      truePeakDbtp: demo.truePeakDbtp,
      resultKey: null,
      resultUrl: null,
      downloadUrl: null,
      resultBytes: null,
      report,
      error: null,
      createdAt: new Date(Date.now() - state.elapsedSec * 1000).toISOString(),
      finishedAt: state.status === "succeeded" ? new Date().toISOString() : null,
      demo: true,
    });
  }

  if (session.demo) {
    if (!jobId) {
      // 체험 모드: 최근 완료 작업 2건을 샘플로 보여 준다(내 방의 "완성곡 바로 접수"용)
      const now = Date.now();
      return json({
        jobs: [
          { id: "demo-sample-master", songId: null, mode: "master_pro", status: "succeeded", progress: 100, targetLufs: -9.5, truePeakDbtp: -0.8, resultKey: null, resultUrl: null, downloadUrl: null, resultBytes: 52428800, report: null, error: null, createdAt: new Date(now - 3600_000).toISOString(), finishedAt: new Date(now - 3500_000).toISOString(), demo: true },
          { id: "demo-sample-simple", songId: null, mode: "simple", status: "succeeded", progress: 100, targetLufs: -14, truePeakDbtp: -1, resultKey: null, resultUrl: null, downloadUrl: null, resultBytes: 41943040, report: null, error: null, createdAt: new Date(now - 86_400_000).toISOString(), finishedAt: new Date(now - 86_300_000).toISOString(), demo: true },
        ],
        demo: true,
      });
    }
    return fail(404, "job_not_found", "체험 모드에서는 샘플 작업만 조회할 수 있습니다.");
  }

  try {
    const db = getServiceClient();

    if (!jobId) {
      const { data, error } = await db
        .from("studio_jobs")
        .select("id,song_id,mode,status,progress,target_lufs,true_peak_dbtp,result_key,result_bytes,report,error,created_at,updated_at,finished_at")
        .eq("user_id", session.user.id)
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) return serverFail("job_list_failed", error);
      const rows = await Promise.all((data ?? []).map((row) => settleStaleJob(db, row as Record<string, unknown>)));
      return json({ jobs: rows.map((row) => mapJobRow(row, null, null)), demo: false });
    }

    const { data, error } = await db
      .from("studio_jobs")
      .select("id,song_id,mode,status,progress,target_lufs,true_peak_dbtp,result_key,result_bytes,report,error,created_at,updated_at,finished_at,params")
      .eq("id", jobId)
      .eq("user_id", session.user.id)
      .maybeSingle();
    if (error) return serverFail("job_query_failed", error);
    if (!data) return fail(404, "job_not_found", "작업을 찾을 수 없습니다.");

    const settled = await settleStaleJob(db, data as Record<string, unknown>);
    const done = Boolean(settled.result_key) && settled.status === "succeeded";
    const resultUrl = done ? await presignGet(String(settled.result_key), 3600) : null;
    /* 저장 버튼은 재생 URL 과 따로 — presign 에 response-content-disposition=attachment 를 묶어야
       다른 출처(R2) 주소에서도 같은 탭으로 이동하지 않고 실제 WAV 파일 저장이 된다. */
    const title = (settled.params as { title?: unknown } | null)?.title;
    const dname = studioDownloadName(typeof title === "string" ? title : null, String(settled.id));
    const downloadUrl = done
      ? await presignGetDownload(String(settled.result_key), dname.name, dname.ascii, 3600).catch(() => null)
      : null;
    return json({ job: mapJobRow(settled, resultUrl, downloadUrl), demo: false });
  } catch (err) {
    return serverFail("job_status_failed", (err as Error));
  }
}

function mapJobRow(row: Record<string, unknown>, resultUrl: string | null, downloadUrl: string | null): StudioJob {
  return {
    id: String(row.id),
    songId: row.song_id ? String(row.song_id) : null,
    mode: row.mode as StudioJob["mode"],
    status: row.status as StudioJob["status"],
    progress: Number(row.progress ?? 0),
    targetLufs: Number(row.target_lufs ?? -14),
    truePeakDbtp: Number(row.true_peak_dbtp ?? -1),
    resultKey: row.result_key ? String(row.result_key) : null,
    resultUrl,
    downloadUrl,
    resultBytes: row.result_bytes === null || row.result_bytes === undefined ? null : Number(row.result_bytes),
    report: (row.report as Record<string, unknown> | null) ?? null,
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    demo: false,
  };
}

/* ------------------------------------------------------------------ */
/* 내부 헬퍼                                                          */
/* ------------------------------------------------------------------ */

/** KST(UTC+9) 기준 이번 달 시작 시각(ISO) */
function kstMonthStartIso(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  const startKst = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), 1) - 9 * 3600 * 1000;
  return new Date(startKst).toISOString();
}

/** KST(UTC+9) 기준 YYYY-MM */
function kstMonthOf(iso: string): string {
  const t = Date.parse(iso);
  const d = new Date((Number.isNaN(t) ? Date.now() : t) + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 7);
}

/** 콜백이 끊겨 dispatched/running 에 오래 머문 작업을 실패로 정리한다 (조회 시 지연 처리 + 매일 크론). */
const STALE_ERROR_MESSAGE = "GPU 워커 응답이 없어 처리 시간 초과로 실패 처리되었습니다. 다시 시도해 주세요.";

async function settleStaleJob(db: ReturnType<typeof getServiceClient>, row: Record<string, unknown>): Promise<Record<string, unknown>> {
  const status = String(row.status ?? "");
  if (status !== "queued" && status !== "dispatched" && status !== "running") return row;
  const ts = Date.parse(String(row.updated_at ?? row.created_at ?? ""));
  if (!Number.isFinite(ts) || Date.now() - ts < STALE_JOB_MINUTES * 60_000) return row;
  const now = new Date().toISOString();
  const { error } = await db
    .from("studio_jobs")
    .update({ status: "failed", error: STALE_ERROR_MESSAGE, finished_at: now })
    .eq("id", String(row.id))
    .in("status", ["queued", "dispatched", "running"]);
  if (error) return row;
  return { ...row, status: "failed", error: STALE_ERROR_MESSAGE, finished_at: now };
}

/** songId 없는 재처리 — 이번 달 같은 제목으로 dispatched/running/succeeded 된 작업 수 */
async function countRetriesByTitle(userId: string, title: string, monthStartIso: string): Promise<number> {
  const db = getServiceClient();
  const { data } = await db
    .from("studio_jobs")
    .select("params")
    .eq("user_id", userId)
    .gte("created_at", monthStartIso)
    .in("status", ["dispatched", "running", "succeeded"])
    .limit(500);
  let count = 0;
  for (const row of data ?? []) {
    const params = ((row as { params?: unknown }).params ?? {}) as Record<string, unknown>;
    const t = typeof params.title === "string" ? params.title.trim() : "";
    if (t && t === title.trim()) count += 1;
  }
  return count;
}

async function countTrialUsage(userId: string, demo: boolean): Promise<{ blocked: boolean }> {
  if (demo) return { blocked: false };
  const db = getServiceClient();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  // 실패(failed)한 작업은 이용 횟수를 차감하지 않는다 — 월 한도 집계와 같은 기준
  const { count } = await db
    .from("studio_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("mode", "simple")
    .in("status", ["dispatched", "running", "succeeded"])
    .gte("created_at", monthStart.toISOString());
  return { blocked: (count ?? 0) >= 1 };
}

async function countRetries(userId: string, songId: string): Promise<number> {
  const db = getServiceClient();
  const { count } = await db
    .from("studio_jobs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("song_id", songId)
    .in("status", ["dispatched", "running", "succeeded"]);
  return count ?? 0;
}
