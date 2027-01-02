import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { planOf } from "@/lib/plans";
import { isDemoMode, isR2Configured } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { buildFinalSongKey, buildUploadKey, copyObject, deleteObject, hashObjectSha256, headObjectSize, presignPut, readObjectPrefix } from "@/lib/r2";
import { parseWavHeader, validateWavAgainstPolicy, WAV_POLICY, type WavHeader } from "@/lib/wav";
import { mapSongRow } from "@/lib/mappers";
import { runFirstPassAnalysis } from "@/lib/song-service";
import { GENRES, type Song } from "@/lib/types";
import { DEMO_MY_SONGS } from "@/lib/demo-data";
import { DEMO_UPLOAD_COOKIE, readDemoUploads, serializeDemoUploads } from "@/lib/demo-state";
import { enforceSurveyGate } from "@/lib/survey-gate";
import { SCORE_ONLY_POLICY, isScoreOnlySong } from "@/lib/score-only";
import { collectSoundDirectingFromJob, originalUploadContribution, type SoundDirecting } from "@/lib/sound-directing";
import {
  MEMBER_HOLD_MESSAGE,
  RIGHTS_POLICY_VERSION,
  buildStoredRights,
  deriveContributionScope,
  isMembershipHold,
  planUploadGate,
  rightsConsistencyError,
  rightsV3MissingError,
  youtubePlatformConflictError,
} from "@/lib/rights-confirm";
import { isRightsV2, rightsSchema, type RightsV2Input } from "@/lib/rights-schema";
import { buildRightsReceipt, consentTextSha256For } from "@/lib/rights-receipt";
import type { PlatformRelease, RightsReceipt, StoredRightsDeclaration } from "@/lib/rights-confirm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* ------------------------------------------------------------------ */
/* GET /api/songs/upload — 업로드 정책·이번 달 한도                     */
/* ------------------------------------------------------------------ */

export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  const plan = planOf(session.user.plan);
  const adminUnlimited = isAdminSession(session);
  return json({
    policy: {
      format: "WAV (PCM 16/24-bit · 44.1/48kHz)",
      maxBytes: WAV_POLICY.maxBytes,
      maxVocalSec: WAV_POLICY.maxVocalSec,
      maxInstrumentalSec: WAV_POLICY.maxInstrumentalSec,
      minSec: 20,
      youtubeOnly: "영상 파일 업로드 없이 유튜브 링크만 등록",
    },
    quota: {
      plan: plan.tier,
      planLabel: adminUnlimited ? `${plan.label} · 관리자(무제한)` : plan.label,
      used: session.user.uploadsThisMonth,
      limit: adminUnlimited ? null : plan.monthlyUploads,
      remaining: adminUnlimited ? null : Math.max(0, plan.monthlyUploads - session.user.uploadsThisMonth),
      unlimited: adminUnlimited,
      extraSlotPointCost: plan.extraUploadPointCost,
    },
    demo: session.demo,
  });
}

/** 관리자 계정(role='admin')은 월 업로드 한도 예외 — 화면·API 양쪽에서 무제한으로 처리한다. */
function isAdminSession(session: { user: { role: string; admin?: boolean } }): boolean {
  return session.user.role === "admin" || Boolean(session.user.admin);
}

/* ------------------------------------------------------------------ */
/* POST /api/songs/upload — 업로드 개시(서명 URL 발급 + draft 곡 생성)   */
/* ------------------------------------------------------------------ */

const initSchema = z
  .object({
  title: z.string().trim().min(1).max(120),
  genre: z.enum(GENRES),
  artistName: z.string().trim().min(1).max(60).optional(),
  /** 스튜디오에서 완성한 마스터를 그대로 심사 접수할 때 */
  studioJobId: z.string().uuid().optional(),
  filename: z.string().min(5).max(200).optional(),
  fileSizeBytes: z.number().int().positive().max(WAV_POLICY.maxBytes).optional(),
  youtubeUrl: z
    .string()
    .url()
    .refine((u) => /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\//i.test(u), "유튜브 주소만 입력할 수 있습니다.")
    .optional(),
  rights: rightsSchema,
  /** score = 악보만 만들기 위한 업로드(심사 접수 안 함) */
  purpose: z.enum(["review", "score"]).optional().default("review"),
  })
  .refine((v) => Boolean(v.studioJobId) || (Boolean(v.filename) && Boolean(v.fileSizeBytes)), {
    message: "WAV 파일 정보 또는 스튜디오 작업 ID가 필요합니다.",
    path: ["filename"],
  });

export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, initSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  // 2027-01-02 개편된 권리·AI 활용 확인(v2)만 받는다 — 예전 문항(곡 단위 신탁단체 확인)으로는 접수하지 않는다.
  if (!isRightsV2(body.rights)) {
    return fail(
      422,
      "rights_update_required",
      "권리 확인 문항이 새로 바뀌었습니다. 페이지를 새로고침한 뒤 새 문항(음저협·함저협 회원 여부 · AI 활용 · 유료 상업 권리 확인 · 타 사이트 유의점)으로 다시 작성해 주세요.",
    );
  }
  const rights: RightsV2Input = body.rights;
  /* 옛 화면(다른 정책 버전·버전 없음)이 보낸 v2 본문은 일반 오류 대신 '새로고침 후 새 문항으로 다시 작성' 안내로 거절한다.
   * 정책 버전이 빠진 본문도 받지 않는다(서버가 동의 기록을 현재 정책 버전으로 저장하므로 버전 없는 동의를 통과시키지 않는다). */
  if (rights.policyVersion !== RIGHTS_POLICY_VERSION) {
    return fail(
      422,
      "rights_update_required",
      "권리 확인 문항이 새로 바뀌었습니다. 페이지를 새로고침한 뒤 새 문항(유료 상업 권리 확인 · 타 사이트 기등록 유의점 · 책임 원칙)으로 다시 작성해 주세요.",
    );
  }
  /* v3(2027-01-02.3) 신규 필수 항목 — 상업적 이용 권리 확인 · 타 사이트(YouTube·음원유통사) 기등록 여부 ·
   * 유의점 확인 · 제한 가능성 확인(해당 선택) · 책임·면책 원칙 동의. 스키마는 옛 화면(v2) 본문을 통과시키므로
   * (새로고침 안내를 주기 위해) 라우트에서 한 번 더 거절한다. */
  const v3Missing = rightsV3MissingError(rights);
  if (v3Missing) return fail(422, "validation_error", v3Missing);
  /* YouTube 주소를 넣고 타 사이트 기등록을 '아니요·음원유통사·잘 모름'으로 답하면 서로 어긋난다 — 422 로 막는다. */
  const ytConflict = youtubePlatformConflictError(body.youtubeUrl, rights.platformRelease as PlatformRelease | "");
  if (ytConflict) return fail(422, "validation_error", ytConflict);
  /* 기발매 여부(released_elsewhere)는 화면이 보낸 값을 믿지 않고 platformRelease 에서 서버가 다시 계산한다 —
   * '음원유통사에 배포함'과 '미발매'가 한 기록에 함께 남지 않게. */
  const releasedElsewhere = rights.platformRelease !== "none";
  /* 업로드 갈래(악보 전용·공개 보류·1차 AI 청음)를 한 곳에서 정한다 — 저장 목적(storedPurpose)도 이 값으로 맞춘다. */
  const uploadGate = planUploadGate(body.purpose, Boolean(body.studioJobId), rights.membership);
  /* 심사용으로 저장되는 업로드는 유튜브 Content ID 등록 여부를 묻는다 — null(묻지 않은 답)이면 거절한다. */
  if (uploadGate.storedPurpose === "review" && rights.contentIdRegistered === null) {
    return fail(422, "validation_error", "유튜브 Content ID 등록 여부를 선택해 주세요.");
  }
  /* 답 사이의 모순은 클라이언트 검증을 믿지 않고 서버가 같은 규칙으로 한 번 더 거절한다. */
  const consistency = rightsConsistencyError(rights);
  if (consistency) return fail(422, "validation_error", consistency);

  // 2회 사용 후 첫 업로드 전 설문 응답이 필요하다.
  const gate = await enforceSurveyGate(session, req);
  if (gate) return gate;

  const plan = planOf(session.user.plan);
  // 관리자(role === 'admin')는 월 업로드 한도(429 upload_quota_exceeded)를 적용하지 않는다.
  if (!isAdminSession(session) && session.user.uploadsThisMonth >= plan.monthlyUploads) {
    return fail(429, "upload_quota_exceeded", `이번 달 업로드 한도(${plan.monthlyUploads}곡)를 모두 사용했습니다. 다음 달 1일에 다시 채워집니다.`, {
      quota: { used: session.user.uploadsThisMonth, limit: plan.monthlyUploads },
    });
  }

  if (session.demo || isDemoMode() || !isR2Configured()) {
    return json(
      {
        songId: crypto.randomUUID(),
        uploadUrl: null,
        studio: Boolean(body.studioJobId),
        key: `demo/songs/${Date.now()}.wav`,
        method: "PUT",
        contentType: "audio/wav",
        expiresIn: 0,
        demo: true,
        message: "체험 모드: 실제 파일 업로드 없이 심사 파이프라인을 체험합니다.",
      },
      { status: 201 },
    );
  }

  try {
    const db = getServiceClient();

    // 파생값은 클라이언트 말을 믿지 않고 서버가 다시 계산한다.
    const contributionScope = deriveContributionScope(rights);
    const noTrustContract = rights.membership === "none"; // 인별신탁 — 비회원("none")일 때만 참
    const isScoreOnlyUpload = uploadGate.isScoreOnlyUpload;
    const submittedAt = new Date().toISOString();
    const storedRightsBase = buildStoredRights({ ...rights, releasedElsewhere }, uploadGate.storedPurpose, submittedAt);
    /* 🧾 동의 영수증 — 이 시점의 동의 문구 전문의 SHA-256 을 같은 기록에 더한다.
     *   문구가 나중에 바뀌어도 이 기록은 "그때 동의한 문구"를 가리킨다(해시라서 문구를 지어낼 수 없다). */
    const storedRights = { ...storedRightsBase, consentTextSha256: consentTextSha256For(storedRightsBase) };
    /* 회원·가입 예정·모름(v2) — 업로드는 받고 공개(심사·차트·매장)는 보류한다. */
    const holdForMemberCheck = uploadGate.hold;

    /* rights_declarations.no_trust_contract 는 NOT NULL + CHECK(참) 이라 회원·가입 예정·모름을 거짓으로 저장할 수 없다(DB 변경 없음).
     * → 비회원("none")일 때만 기존 컬럼에 기록하고, 그 밖의 답은 songs.contrib_detail.rightsDeclaration(JSONB)에만 남긴다. */
    let declarationId: string | null = null;
    if (noTrustContract) {
      const { data: declaration, error: declError } = await db
        .from("rights_declarations")
        .insert({
          user_id: session.user.id,
          paid_ai_plan: rights.aiPlan === "paid",
          contribution_scope: contributionScope,
          /* 악보 전용은 Content ID 를 묻지 않아 null 이다 — 기존 NOT NULL 컬럼에는 false 로 넣고
           * "답하지 않은 기록" 은 policy_version = SCORE_ONLY_POLICY 로 구분한다(JSONB 에는 null 그대로).
           * 기발매 여부는 platformRelease 에서 서버가 다시 계산한 값(releasedElsewhere)을 쓴다. */
          released_elsewhere: releasedElsewhere,
          content_id_registered: rights.contentIdRegistered ?? false,
          no_infringement: rights.noInfringement,
          no_trust_contract: true,
          penalty_agreed_at: submittedAt,
          policy_version: isScoreOnlyUpload ? SCORE_ONLY_POLICY : RIGHTS_POLICY_VERSION,
        })
        .select("id")
        .single();
      if (declError) return serverFail("rights_insert_failed", declError);
      declarationId = declaration?.id ?? null;
    }

    // 스튜디오 완성본을 그대로 접수하는 경우: R2 마스터를 검증한 뒤 불투명 키의 새 사본으로 복사해 연결한다.
    let key: string;
    let fileSize: number | null;
    let studioJobId: string | null = null;
    let studioHeader: WavHeader | null = null;
    // 🎛️ 작업 과정 기록(사운드 디렉팅) 이력 — 원본 업로드 / 스튜디오 마스터 설정을 그대로 기록
    let directing: SoundDirecting = originalUploadContribution(body.title);
    /* 🧾 동의 영수증 — 스튜디오 완성본은 이 자리에서 파일 바이트를 해시해 영수증까지 한 번에 저장한다. */
    let studioReceipt: RightsReceipt | null = null;

    if (body.studioJobId) {
      const { data: job, error: jobError } = await db
        .from("studio_jobs")
        .select("id,status,result_key,result_bytes,mode,params")
        .eq("id", body.studioJobId)
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (jobError) return serverFail("studio_job_query_failed", jobError);
      if (!job || job.status !== "succeeded" || !job.result_key) {
        return fail(409, "studio_job_not_ready", "완료된 스튜디오 작업만 심사 접수할 수 있습니다.");
      }
      const resultKey = String(job.result_key);
      const actualSize = await headObjectSize(resultKey);
      if (actualSize === null || actualSize <= 0) {
        return fail(422, "studio_result_missing", "스튜디오 결과 파일을 찾을 수 없습니다. 다시 마스터링해 주세요.");
      }
      const headerBytes = await readObjectPrefix(resultKey, 8192).catch(() => null);
      const parsedHeader = headerBytes ? parseWavHeader(headerBytes) : null;
      // 심사 접수 검증 정책: 16/24-bit PCM · 44.1/48kHz · 길이 · 150MB.
      // 32-bit float/96kHz 하이레조 WAV 는 심사 접수용이 아니므로 24/48 로 다시 내보내게 한다.
      const studioCheck = parsedHeader
        ? validateWavAgainstPolicy(parsedHeader, { fileSizeBytes: actualSize, genre: body.genre })
        : { ok: false, errors: ["마스터 WAV 헤더를 읽지 못했습니다."], durationSec: null };
      if (!studioCheck.ok) {
        return fail(
          422,
          "invalid_studio_master",
          "심사 접수는 16/24-bit PCM · 44.1/48kHz · 150MB 이하 WAV 만 가능합니다. 32-bit/96kHz 로 내보냈다면 스튜디오에서 24-bit/48kHz 로 다시 마스터한 뒤 접수해 주세요.",
          { errors: studioCheck.errors },
        );
      }
      // masters/{userId}/... 경로(사용자 ID 노출) 대신 불투명 키로 서버가 복사한다.
      const finalKey = buildFinalSongKey();
      await copyObject(resultKey, finalKey);
      key = finalKey;
      fileSize = actualSize;
      studioHeader = parsedHeader;
      studioJobId = String(job.id);
      directing = collectSoundDirectingFromJob(
        (job.params as Record<string, unknown> | null) ?? null,
        (job.mode as "simple" | "quick_pro" | "master_pro") ?? "simple",
        body.title,
      );
      /* 🧾 동의 영수증 — 실제로 보관한 마스터(WAV) 바이트 전체의 SHA-256 을 서버가 계산해 동의 기록과 묶는다.
       *   해시에 실패하면 영수증만 남기지 않는다(곡·동의 기록은 그대로 저장). */
      try {
        const hashed = await hashObjectSha256(finalKey, { timeoutMs: 20000 });
        if (hashed.bytes === actualSize) {
          studioReceipt = buildRightsReceipt({ stored: storedRights, userId: session.user.id, audioSha256: hashed.sha256, audioBytes: actualSize });
        } else {
          console.warn("[upload] studio receipt skipped: byte mismatch", hashed.bytes, actualSize);
        }
      } catch (receiptErr) {
        console.error("[upload] studio receipt hash failed:", (receiptErr as Error).message);
      }
    } else {
      // 업로드 임시 키 — 사용자 ID·파일명이 들어가지 않는 불투명 경로 (uploads/{uuid}.wav)
      key = buildUploadKey();
      fileSize = body.fileSizeBytes ?? null;
    }

    const { data: song, error: songError } = await db
      .from("songs")
      .insert({
        user_id: session.user.id,
        title: body.title,
        artist_name: body.artistName ?? session.user.name,
        genre: body.genre,
        wav_key: key,
        file_size_bytes: fileSize,
        duration_sec: studioHeader?.durationSec ?? null,
        sample_rate: studioHeader?.sampleRate ?? null,
        bit_depth: studioHeader?.bitDepth ?? null,
        youtube_url: body.youtubeUrl ?? null,
        status: studioJobId ? "uploaded" : "draft",
        stage: 1,
        studio_job_id: studioJobId,
        rights_declaration_id: declarationId,
        contrib_summary: directing.summary,
        contrib_detail: { ...directing.detail, studioJobId, rightsDeclaration: storedRights, ...(studioReceipt ? { receipt: studioReceipt } : {}) },
        manual_count: directing.manualCount,
      })
      .select("id")
      .single();
    if (songError) return serverFail("song_insert_failed", songError);
    if (!song) return fail(500, "song_insert_failed", "곡 생성에 실패했습니다.");

    // 스튜디오 완성본은 업로드 단계가 없으므로 곧바로 1차 AI 청음을 실행한다.
    // 단 회원·가입 예정·모름으로 답한 곡은 공개 보류 — 업로드만 저장하고 1차 AI 청음·심사 배정을 시작하지 않는다.
    if (studioJobId) {
      if (holdForMemberCheck) {
        return json(
          {
            songId: song.id,
            uploadUrl: null,
            key,
            complete: true,
            studio: true,
            hold: true,
            message: MEMBER_HOLD_MESSAGE,
            analysis: null,
            demo: false,
          },
          { status: 201 },
        );
      }
      const { data: row } = await db.from("songs").select("*").eq("id", song.id).single();
      if (!row) return fail(500, "song_query_failed", "곡을 불러오지 못했습니다.");
      const parsed = studioHeader;
      const songRow: Song = {
        id: String(row.id),
        title: String(row.title),
        artist: String(row.artist_name ?? session.user.name),
        genre: String(row.genre),
        durationSec: parsed?.durationSec ?? null,
        status: "ai_processing",
        stage: 1,
        aiScore: null,
        blindScore: null,
        blindCount: 0,
        topPct: null,
        expertScore: null,
        expertCount: 0,
        finalGrade: null,
        chartScore: 0,
        playCount: 0,
        completeRate: null,
        youtubeUrl: row.youtube_url ?? null,
        wavKey: key,
        pointsAwarded: 0,
        rejectionReason: null,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        genreRank: null,
        genreTotal: null,
        overallRank: null,
        overallTotal: null,
      };
      const analysis = await runFirstPassAnalysis(songRow);
      return json(
        {
          songId: song.id,
          uploadUrl: null,
          key,
          complete: true,
          studio: true,
          analysis: { score: analysis.score, stageLabel: analysis.stageLabel, detail: analysis.detail, demo: analysis.demo },
          demo: false,
        },
        { status: 201 },
      );
    }

    const uploadUrl = await presignPut(key, "audio/wav", 900);
    return json(
      {
        songId: song.id,
        uploadUrl,
        key,
        method: "PUT",
        contentType: "audio/wav",
        expiresIn: 900,
        demo: false,
      },
      { status: 201 },
    );
  } catch (err) {
    return serverFail("upload_init_failed", (err as Error));
  }
}

/* ------------------------------------------------------------------ */
/* PUT /api/songs/upload — 업로드 완료 통보 + 실제 WAV 헤더 검증 + 1차 AI */
/* ------------------------------------------------------------------ */

const completeSchema = z.object({
  songId: z.string().uuid(),
  /** 체험 모드에서 곡 정보를 되살리기 위한 값(실제 모드에서는 DB 값 사용) */
  title: z.string().trim().max(120).optional(),
  genre: z.enum(GENRES).optional(),
});

export async function PUT(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, completeSchema);
  if (!parsed.ok) return parsed.response;
  const { songId } = parsed.data;

  /* 체험 모드: 곡 한 건을 데모 점수로 즉시 2단계에 올린다 */
  if (session.demo || isDemoMode()) {
    const seed = demoAnalyzeScoreSeed(songId);
    const demo: Song = {
      ...DEMO_MY_SONGS[0],
      id: songId,
      title: parsed.data.title ?? DEMO_MY_SONGS[0].title,
      genre: parsed.data.genre ?? DEMO_MY_SONGS[0].genre,
      status: "in_review",
      stage: 2,
      aiScore: seed,
      blindCount: 0,
      blindScore: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const uploads = readDemoUploads(req);
    const res = json({ song: demo, analysis: { score: seed, demo: true }, demo: true });
    res.cookies.set(
      DEMO_UPLOAD_COOKIE,
      serializeDemoUploads([
        { id: songId, title: demo.title, genre: demo.genre, aiScore: seed, createdAt: demo.createdAt },
        ...uploads,
      ]),
      { httpOnly: false, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 },
    );
    return res;
  }

  try {
    const db = getServiceClient();
    const { data: row, error } = await db.from("songs").select("*").eq("id", songId).eq("user_id", session.user.id).maybeSingle();
    if (error) return serverFail("song_query_failed", error);
    if (!row) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (row.status !== "draft") return fail(409, "already_completed", "이미 업로드가 완료된 곡입니다.");

    const scoreOnly = await isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail);

    const uploadKey = String(row.wav_key);
    const declaredSize = Number(row.file_size_bytes ?? 0);
    // 저장소의 실제 오브젝트 크기를 확인한다 — presigned PUT 만료(15분) 전에 파일을 바꿔치기해도
    // 완료 시점에 크기가 다르면 거절하고, 검사를 마친 사본만 심사 경로로 복사한다.
    const actualSize = await headObjectSize(uploadKey);
    if (actualSize === null || actualSize <= 0) {
      return fail(422, "object_missing", "R2 에서 업로드된 파일을 찾지 못했습니다. 업로드를 다시 시도해 주세요.");
    }
    if (actualSize > WAV_POLICY.maxBytes) return fail(422, "file_too_large", "150MB 이하 WAV만 업로드할 수 있습니다.");
    if (declaredSize > 0 && Math.abs(actualSize - declaredSize) > 1024) {
      await db
        .from("songs")
        .update({ status: "rejected", rejection_reason: "업로드 후 파일 크기가 신고값과 달라 접수하지 않았습니다." })
        .eq("id", songId);
      return fail(422, "file_changed", "업로드 중 파일이 바뀐 것으로 확인됩니다. 다시 업로드해 주세요.");
    }

    let header;
    try {
      const prefix = await readObjectPrefix(uploadKey, 8192);
      header = parseWavHeader(prefix);
    } catch {
      return fail(422, "object_missing", "R2 에서 업로드된 파일을 찾지 못했습니다. 업로드를 다시 시도해 주세요.");
    }

    const check = validateWavAgainstPolicy(header, { fileSizeBytes: actualSize, genre: String(row.genre) });
    if (!check.ok) {
      await db.from("songs").update({ status: "rejected", rejection_reason: check.errors.join(" / ") }).eq("id", songId);
      return fail(422, "invalid_wav", "업로드 규격을 확인해 주세요.", { errors: check.errors });
    }

    // 검사를 통과한 파일을 불투명 최종 키(songs/{uuid}.wav)로 복사한 뒤 곡의 wav_key 를 바꾼다.
    // 월 한도를 완료 시점에 원자적으로 확인한다 (draft 를 미리 쌓아 두는 우회 차단)
    const { data: claimed, error: claimError } = await db.rpc("kaim_claim_upload_slot", {
      p_user_id: session.user.id,
      p_song_id: songId,
      p_limit: isAdminSession(session) ? null : planOf(session.user.plan).monthlyUploads,
    });
    if (claimError) return serverFail("upload_claim_failed", claimError);
    if (!claimed) return fail(429, "upload_quota_exceeded", "이번 달 업로드 한도를 모두 사용했습니다.");

    const finalKey = buildFinalSongKey();
    await copyObject(uploadKey, finalKey);
    await deleteObject(uploadKey).catch(() => undefined);

    /* 회원·가입 예정·모름으로 답한 곡은 공개 보류 — 완료 처리만 하고 1차 AI 청음(심사·배정)을 시작하지 않는다. */
    const holdForMemberCheck = isMembershipHold(row.contrib_detail);
    const { data: updated, error: updateError } = await db
      .from("songs")
      .update({
        wav_key: finalKey,
        file_size_bytes: actualSize,
        status: holdForMemberCheck ? "uploaded" : "ai_processing",
        duration_sec: check.durationSec,
        sample_rate: header.sampleRate,
        bit_depth: header.bitDepth,
        updated_at: new Date().toISOString(),
      })
      .eq("id", songId)
      .select("*")
      .single();
    if (updateError) return serverFail("song_update_failed", updateError);

    /* 🧾 동의 영수증 — 복사·저장을 마친 최종 파일(songs/{uuid}.wav)을 다시 읽어 전체 바이트의 SHA-256 을 만든다
     *   (스트림 해시 · 20초 제한). 곡 저장과 1차 AI 청음 '뒤에' 따로 실행한다(분석 → 해시 → 영수증 저장):
     *    · 해시가 실패·시간 초과해도 한도 차감·업로드 저장·1차 AI 청음은 이미 끝나 있어 업로드가 미완료로 남지 않는다.
     *    · 해시가 20초 걸려도 1차 AI 청음(함수 제한 60초)을 밀지 않는다.
     *    · contrib_detail 은 실행 직전에 DB 에서 다시 읽는다 — 그사이 바뀐 기록(사운드 디렉팅·동의 보류 해제 등)을 덮어쓰지 않게.
     *    · 읽은 바이트 수가 저장한 크기(actualSize)와 다르면 영수증을 만들지 않는다.
     *   POST 때 저장한 동의 기록(정책 버전·동의 문구 해시·동의 시각·응답)과 묶는다 — 이 기능 도입 전 기록이면 영수증이 없다. */
    const attachReceipt = async (): Promise<void> => {
      try {
        const { data: fresh, error: freshErr } = await db.from("songs").select("contrib_detail").eq("id", songId).maybeSingle();
        if (freshErr || !fresh) {
          console.warn("[upload] receipt skipped: contrib_detail reload failed", freshErr?.message ?? "no row");
          return;
        }
        const contrib = (fresh.contrib_detail && typeof fresh.contrib_detail === "object" ? fresh.contrib_detail : {}) as Record<string, unknown>;
        const storedDeclaration = contrib.rightsDeclaration as (Partial<StoredRightsDeclaration> & { consentTextSha256?: string }) | undefined;
        const hashed = await hashObjectSha256(finalKey, { timeoutMs: 20000 });
        if (hashed.bytes !== actualSize) {
          console.warn("[upload] receipt skipped: byte mismatch", hashed.bytes, actualSize);
          return;
        }
        const receipt = buildRightsReceipt({ stored: storedDeclaration, userId: session.user.id, audioSha256: hashed.sha256, audioBytes: actualSize });
        if (!receipt) return;
        /* 기존 contrib_detail(사운드 디렉팅·권리 확인 기록)은 그대로 두고 receipt 만 더한다. */
        const nextContrib = { ...contrib, receipt };
        const { error: receiptError } = await db.from("songs").update({ contrib_detail: nextContrib }).eq("id", songId);
        if (receiptError) console.error("[upload] receipt save failed:", receiptError.message);
      } catch (receiptErr) {
        console.error("[upload] audio receipt hash failed:", (receiptErr as Error).message);
      }
    };

    const song: Song = {
      id: String(updated.id),
      title: String(updated.title),
      artist: String(updated.artist_name ?? session.user.name),
      genre: String(updated.genre),
      durationSec: updated.duration_sec === null ? null : Number(updated.duration_sec),
      status: updated.status,
      stage: Number(updated.stage ?? 1) as Song["stage"],
      aiScore: null,
      blindScore: null,
      blindCount: 0,
      topPct: null,
      expertScore: null,
      expertCount: 0,
      finalGrade: null,
      chartScore: 0,
      playCount: 0,
      completeRate: null,
      youtubeUrl: updated.youtube_url ?? null,
      wavKey: String(updated.wav_key),
      pointsAwarded: 0,
      rejectionReason: null,
      createdAt: String(updated.created_at),
      updatedAt: String(updated.updated_at),
      genreRank: null,
      genreTotal: null,
      overallRank: null,
      overallTotal: null,
    };

    // 악보 전용 업로드는 여기서 끝낸다 — 1차 AI 청음·블라인드 배정을 시작하지 않는다.
    if (scoreOnly) {
      const { error: keepError } = await db.from("songs").update({ status: "uploaded" }).eq("id", songId);
      if (keepError) return serverFail("song_update_failed", keepError);
      await attachReceipt();
      return json({ song: { ...song, status: "uploaded" as const }, analysis: null, scoreOnly: true, demo: false });
    }

    // 회원·가입 예정·모름으로 답한 곡은 공개 보류 — 업로드만 마치고 1차 AI 청음(심사·배정)을 시작하지 않는다.
    if (holdForMemberCheck) {
      await attachReceipt();
      return json({
        song: { ...song, status: "uploaded" as const },
        analysis: null,
        hold: true,
        message: MEMBER_HOLD_MESSAGE,
        demo: false,
      });
    }

    const analysis = await runFirstPassAnalysis(song);
    if (!analysis.ok) {
      await db.from("songs").update({ status: "uploaded" }).eq("id", songId);
      await attachReceipt();
      return fail(502, "analysis_failed", "1차 AI 청음에 실패했습니다. 잠시 후 [다시 분석]을 눌러 주세요.", { songId });
    }

    /* 🧾 동의 영수증 — 1차 AI 청음을 시작한 뒤에 해시·저장한다(분석 → 해시 → 영수증 저장). */
    await attachReceipt();
    const { data: finalRow } = await db.from("songs").select("*").eq("id", songId).single();
    return json({
      song: finalRow ? mapSongRow(finalRow as Record<string, unknown>) : song,
      analysis: { score: analysis.score, stageLabel: analysis.stageLabel, detail: analysis.detail, demo: analysis.demo },
      demo: false,
    });
  } catch (err) {
    return serverFail("upload_complete_failed", (err as Error));
  }
}

function demoAnalyzeScoreSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 100000;
  return 74 + (h % 18);
}
