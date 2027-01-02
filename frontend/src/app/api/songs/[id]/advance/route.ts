import { resolveSession } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { mapSongRow } from "@/lib/mappers";
import { evaluateAdvance, stageStatuses, type TransitionContext } from "@/lib/review-pipeline";
import { computeChartScore, ratioOrNull } from "@/lib/scoring";
import { DEMO_MY_SONGS } from "@/lib/demo-data";
import { applyDemoStage, readDemoStages, serializeDemoStages, DEMO_STAGE_COOKIE } from "@/lib/demo-state";
import { runFirstPassAnalysis } from "@/lib/song-service";
import { isScoreOnlySong } from "@/lib/score-only";
import { MEMBER_HOLD_MESSAGE, isMembershipHold } from "@/lib/rights-confirm";
import { BGM_ENROLLMENT_OPEN } from "@/lib/bgm-legal";
import { runBlindAutoAssignment, runExpertAutoAssignment } from "@/lib/review-assignment-server";
import type { Song, SongStage } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/songs/[id]/advance — 5단계 심사 상태 전이.
 * 창작자가 자기 곡의 다음 단계를 요청하면, 서버가 현재 단계의 요건(블라인드 5인,
 * 전문가 3인, 상위 10%)을 확인하고 충족된 경우에만 다음 단계로 넘긴다.
 * 점수·등급·포인트는 모두 서버에서만 계산한다(클라이언트가 보낸 값은 쓰지 않는다).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id) && !session.demo) return fail(400, "bad_song_id", "곡 ID 형식이 올바르지 않습니다.");

  if (session.demo) return demoAdvance(id, req);

  try {
    const db = getServiceClient();
    const { data: row, error } = await db.from("songs").select("*").eq("id", id).eq("user_id", session.user.id).maybeSingle();
    if (error) return serverFail("song_query_failed", error);
    if (!row) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");

    if (await isScoreOnlySong(db, row.rights_declaration_id, row.contrib_detail)) {
      return fail(409, "score_only_song", "악보용으로만 올린 곡이라 심사에 접수되지 않았어요. 심사를 받으려면 내 방의 [심사 업로드]에서 권리 서약을 작성해 올려 주세요.");
    }

    /* 회원·가입 예정·모름으로 답한 곡은 공개 보류 — 확인(답을 고침) 전에는 1차 AI 청음·심사로 넘기지 않는다. */
    if (isMembershipHold(row.contrib_detail)) {
      return fail(409, "rights_member_hold", MEMBER_HOLD_MESSAGE);
    }

    let song = mapSongRow(row as Record<string, unknown>);

    // 업로드만 끝나고 1차 청음이 비어 있으면 여기서 분석을 실행한다.
    if (song.stage === 1 && song.aiScore === null && (song.status === "uploaded" || song.status === "ai_processing")) {
      const outcome = await runFirstPassAnalysis(song);
      if (!outcome.ok) return fail(502, "analysis_failed", outcome.error ?? "1차 AI 청음에 실패했습니다.");
      const { data: refreshed } = await db.from("songs").select("*").eq("id", id).single();
      if (refreshed) song = mapSongRow(refreshed as Record<string, unknown>);
    }

    const transitionCtx = await buildContext(song);
    const transition = evaluateAdvance(song, transitionCtx);

    if (transition.kind === "blocked") {
      return json(
        {
          ok: false,
          blocked: true,
          reason: transition.reason,
          need: transition.need ?? null,
          song,
          stages: stageStatuses(song),
        },
        { status: 409 },
      );
    }

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      stage: transition.stage,
      updated_at: now,
    };

    if (transition.kind === "advanced") {
      if (transition.stage === 2) {
        patch.status = "in_review";
        patch.blind_score = transitionCtx.blindScore;
        patch.blind_count = transitionCtx.blindCount;
      }
      if (transition.stage === 3) {
        patch.blind_score = transitionCtx.blindScore;
        patch.blind_count = transitionCtx.blindCount;
      }
      if (transition.stage === 4) {
        patch.top_pct = transitionCtx.topPct;
      }
      if (transition.stage === 5) {
        patch.expert_score = transitionCtx.expertScore;
        patch.expert_count = transitionCtx.expertCount;
      }
    } else {
      patch.status = "completed";
      patch.final_grade = transition.grade;
      patch.published_at = now;
      patch.blind_score = transitionCtx.blindScore ?? song.blindScore;
      patch.blind_count = Math.max(transitionCtx.blindCount, song.blindCount);
      patch.top_pct = transitionCtx.topPct ?? song.topPct;
      patch.expert_score = transitionCtx.expertScore ?? song.expertScore;
      patch.expert_count = Math.max(transitionCtx.expertCount, song.expertCount);
      patch.chart_score = computeChartScore({
        aiScore: song.aiScore,
        blindScore: (transitionCtx.blindScore ?? song.blindScore) ?? null,
        topPct: (transitionCtx.topPct ?? song.topPct) ?? null,
        expertScore: (transitionCtx.expertScore ?? song.expertScore) ?? null,
        playCount: song.playCount,
      });
      if (transition.grade === "NEEDS_REWORK") patch.rejection_reason = transition.message;
      // 2027-01-02 법무 차단선 — 외부 창작자 곡의 매장 BGM 신규 편입(store_eligible)은 법무 검토 완료까지 중단한다.
      // (등급 확정·일반 차트 반영은 그대로. 기존 편입 곡도 /api/bgm/tracks 가 차단한다)
      if (BGM_ENROLLMENT_OPEN && (transition.grade === "SELECTED" || transition.grade === "PREMIUM" || transition.grade === "BGM")) {
        patch.store_eligible = true;
      }
    }

    // 현재 단계 조건을 붙인 조건부 update — 연속 클릭·동시 요청으로 같은 전이가
    // 두 번 일어나 진출 포인트가 이중 지급되는 것을 DB 에서 원자적으로 막는다.
    const { data: updated, error: updateError } = await db
      .from("songs")
      .update(patch)
      .eq("id", id)
      .eq("stage", song.stage)
      .select("*")
      .maybeSingle();
    if (updateError) return serverFail("song_update_failed", updateError);
    if (!updated) {
      const { data: latest } = await db.from("songs").select("*").eq("id", id).maybeSingle();
      const latestSong = latest ? mapSongRow(latest as Record<string, unknown>) : song;
      return json(
        {
          ok: false,
          blocked: true,
          reason: "다른 요청이 먼저 처리했습니다. 최신 상태를 확인해 주세요.",
          need: null,
          song: latestSong,
          stages: stageStatuses(latestSong),
        },
        { status: 409 },
      );
    }

    let awardedPoints = 0;
    if (transition.awardPoints > 0) {
      const isPremium = transition.kind === "finalized" && transition.grade === "PREMIUM";
      // point_ledger_reward_once 유니크 인덱스로 같은 곡·같은 보상의 중복 지급을 한 번 더 막는다.
      const { error: ledgerError } = await db
        .from("point_ledger")
        .insert({
          user_id: session.user.id,
          delta: transition.awardPoints,
          reason: isPremium ? "premium_bonus" : "expert_entry",
          ref_type: "song",
          ref_id: id,
          note: isPremium ? "PREMIUM 선정 보상" : "3차 전문가 심사 진출 보상",
        })
        .select("id")
        .maybeSingle();
      if (!ledgerError) {
        awardedPoints = transition.awardPoints;
        await db
          .from("songs")
          .update({ points_awarded: Number(updated.points_awarded ?? 0) + awardedPoints })
          .eq("id", id);
      } else if (ledgerError.code !== "23505") {
        console.error("[advance] point_ledger insert failed:", ledgerError.message);
      }
    }

    await db.from("review_events").insert({
      song_id: id,
      stage: transition.stage,
      event: transition.kind === "finalized" ? "finalized" : "advanced",
      payload: { message: transition.message, grade: transition.kind === "finalized" ? transition.grade : null },
    });

    // 단계 승급 시 자동 배정 트리거
    //   · 1→2단계: 신청·활동 중인 블라인드 평가단에게 72시간 기한으로 곡당 5인까지 배정
    //   · 3→4단계: 전문가 정원 3명까지 72시간 기한으로 배정 (없으면 대기)
    if (transition.kind === "advanced") {
      if (transition.stage === 2) {
        await runBlindAutoAssignment(db, { songIds: [id] }).catch((e) => {
          console.error("[advance] blind auto-assign failed:", (e as Error).message);
        });
      }
      if (transition.stage === 4) {
        await runExpertAutoAssignment(db, { songIds: [id] }).catch((e) => {
          console.error("[advance] expert auto-assign failed:", (e as Error).message);
        });
      }
    }

    const finalSong = mapSongRow({ ...(updated as Record<string, unknown>), points_awarded: Number(updated.points_awarded ?? 0) + awardedPoints });

    return json({
      ok: true,
      message: transition.message,
      stage: transition.stage,
      finalGrade: transition.kind === "finalized" ? transition.grade : null,
      awardPoints: awardedPoints,
      song: finalSong,
      stages: stageStatuses(finalSong),
    });
  } catch (err) {
    return serverFail("advance_failed", (err as Error));
  }
}

async function buildContext(song: Song): Promise<TransitionContext> {
  const db = getServiceClient();

  const { data: blindRows } = await db
    .from("blind_reviews")
    .select("impression,melody,replay,store_fit")
    .eq("song_id", song.id)
    .eq("status", "submitted");

  const blindCount = blindRows?.length ?? 0;
  // 4항목 각 1~10점 → 곡당 평균(1~10) → ×10 = 0~100점
  const blindScore = blindCount
    ? Math.round(
        (blindRows!.reduce((sum, r) => sum + (Number(r.impression) + Number(r.melody) + Number(r.replay) + Number(r.store_fit)) / 4, 0) /
          blindCount) *
          1000,
      ) / 100
    : null;

  const { data: expertRows } = await db
    .from("expert_reviews")
    .select("mix_score,musicality_score,originality_score,market_score")
    .eq("song_id", song.id)
    .eq("status", "submitted");

  const expertCount = expertRows?.length ?? 0;
  // 4항목 각 1~10점을 가중(믹스 30·음악성 30·독창성 20·시장성 20) → ×10 = 0~100점
  const expertScore = expertCount
    ? Math.round(
        (expertRows!.reduce(
          (sum, r) =>
            sum +
            (Number(r.mix_score) * 0.3 + Number(r.musicality_score) * 0.3 + Number(r.originality_score) * 0.2 + Number(r.market_score) * 0.2) *
              10,
          0,
        ) /
          expertCount) *
          100,
      ) / 100
    : null;

  let topPct: number | null = null;
  let scoredSongCount = 0;
  const { count: total } = await db.from("songs").select("id", { count: "exact", head: true }).not("blind_score", "is", null);
  scoredSongCount = total ?? 0;
  if (blindScore !== null) {
    const { count: better } = await db
      .from("songs")
      .select("id", { count: "exact", head: true })
      .not("blind_score", "is", null)
      .gt("blind_score", blindScore);
    topPct = ratioOrNull((better ?? 0) + 1, Math.max(scoredSongCount, 1));
  }

  return { blindCount, blindScore, topPct, expertCount, expertScore, scoredSongCount };
}

/* ---------------- 체험 모드: 한 번 누를 때마다 다음 단계로 ---------------- */
function demoAdvance(id: string, req: Request) {
  const stages = readDemoStages(req);
  const base = DEMO_MY_SONGS.find((s) => s.id === id) ?? DEMO_MY_SONGS[0];
  const currentStage = Math.min(5, Math.max(1, stages[id] ?? base.stage));

  const plan: Record<number, { stage: SongStage; grade?: Song["finalGrade"]; message: string; award: number; points: number }> = {
    1: { stage: 2, message: "1차 AI 청음 82점 통과 → 2차 회원 블라인드(5인·90초)로 배정되었습니다.", award: 0, points: 0 },
    2: { stage: 3, message: "2차 블라인드 88.4점(5인) → 상위 % 판정으로 넘어갑니다.", award: 0, points: 0 },
    3: { stage: 4, message: "상위 6.2% → 3차 전문가 심사(3인)로 배정되었습니다. +500P 적립.", award: 500, points: 500 },
    4: { stage: 5, message: "3차 전문가 3인 90.1점 → 최종 등급을 확정합니다.", award: 0, points: 500 },
    5: { stage: 5, grade: "PREMIUM", message: "PREMIUM 확정 — 전문가 차트·매장 BGM 최상위 배치. +1000P 적립.", award: 1000, points: 1500 },
  };

  const step = plan[currentStage] ?? plan[1];
  const next = applyDemoStage(base, step.stage);
  const song: Song = {
    ...next,
    id,
    finalGrade: step.grade ?? "PENDING",
    status: step.grade ? "completed" : "in_review",
    pointsAwarded: step.points,
  };

  const updatedStages = { ...stages, [id]: step.stage };
  const res = json({
    ok: true,
    message: step.message,
    stage: song.stage,
    finalGrade: step.grade ?? null,
    awardPoints: step.award,
    song,
    stages: stageStatuses(song),
    demo: true,
  });
  res.cookies.set(DEMO_STAGE_COOKIE, serializeDemoStages(updatedStages), {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
