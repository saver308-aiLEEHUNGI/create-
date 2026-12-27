import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { isDemoMode } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { presignGet } from "@/lib/r2";
import { DEMO_EXPERT_QUEUE } from "@/lib/demo-data";
import {
  calcExpertMinListenSeconds,
  expertListenRuleLabel,
  formatListenClock,
} from "@/lib/expert-listen";
import { EXPERT_DUE_HOURS, HOUR_MS, isDueExpired } from "@/lib/review-assignment";
import {
  expireOverdueExpertAssignments,
  listExpertWaiting,
  runExpertAutoAssignment,
} from "@/lib/review-assignment-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 전문가 콘솔: 3차 심사 배정 목록 (role=expert 또는 admin)
 *   · 4단계 곡마다 expert_assignments 에 정원 3명까지 자동 배정(72시간 기한)된다.
 *   · 내 배정 중 아직 기한이 지나지 않은 것만 내려주고, due_at(남은 시간)을 함께 보낸다.
 *   · 배정할 전문가가 없어 정원이 덜 찬 곡은 waiting 으로 정직하게 보여 준다.
 */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.user.role !== "expert" && session.user.role !== "admin") {
    return fail(403, "expert_only", "전문가 심사위원 계정만 접근할 수 있습니다.");
  }

  const now = new Date();

  if (session.demo || isDemoMode()) {
    return json({ queue: DEMO_EXPERT_QUEUE, waiting: [], role: session.user.role, demo: true, monthlyCap: 300 });
  }

  try {
    const db = getServiceClient();

    // 72시간 기한: 만료된 배정을 정리하고, 빈자리를 다시 채운다 (전문가 콘솔 진입 트리거)
    await expireOverdueExpertAssignments(db, now);
    await runExpertAutoAssignment(db, { now });

    // 내게 배정되어 아직 기한이 남은 것만 — due_at 오래된 순
    const { data: mine, error: mineErr } = await db
      .from("expert_assignments")
      .select("id,song_id,due_at,reminded_at,status")
      .eq("expert_id", session.user.id)
      .eq("status", "assigned")
      .gt("due_at", now.toISOString())
      .order("due_at", { ascending: true })
      .limit(40);
    if (mineErr) return serverFail("expert_queue_failed", mineErr);

    // 이미 제출한 곡은 제외(이중 안전망)
    const { data: submittedMine } = await db
      .from("expert_reviews")
      .select("song_id")
      .eq("expert_id", session.user.id)
      .eq("status", "submitted")
      .limit(1000);
    const reviewed = new Set((submittedMine ?? []).map((r) => String(r.song_id)));

    const assignmentRows = (mine ?? []) as Array<{ id: string; song_id: string; due_at: string; reminded_at: string | null }>;
    const songIds = [...new Set(assignmentRows.map((m) => String(m.song_id)))].filter((id) => !reviewed.has(id));

    const byId = new Map<string, Record<string, unknown>>();
    if (songIds.length > 0) {
      const { data: rows, error } = await db
        .from("songs")
        .select("id,title,genre,blind_score,top_pct,ai_score,wav_key,artist_name,duration_sec,user_id")
        .in("id", songIds)
        .eq("stage", 4);
      if (error) return serverFail("expert_queue_failed", error);
      for (const row of rows ?? []) byId.set(String((row as { id: unknown }).id), row as Record<string, unknown>);
    }

    const queue = [];
    for (const m of assignmentRows) {
      const row = byId.get(String(m.song_id));
      if (!row) continue;
      if (String(row.user_id) === session.user.id) continue; // 본인 곡 제외(이중 안전망)
      const audioUrl = await presignGet(String(row.wav_key), 3600).catch(() => null);
      const durationSec = row.duration_sec === null ? null : Number(row.duration_sec);
      queue.push({
        songId: String(row.id),
        title: String(row.title),
        artist: String(row.artist_name ?? ""),
        genre: String(row.genre),
        blindScore: row.blind_score === null ? null : Number(row.blind_score),
        topPct: row.top_pct === null ? null : Number(row.top_pct),
        aiScore: row.ai_score === null ? null : Number(row.ai_score),
        durationSec,
        /** 곡 길이 80% 기준 최소 청취 시간(초) — 콘솔 타이머·진행률이 그대로 사용 */
        minListenSeconds: calcExpertMinListenSeconds(durationSec),
        listenRule: expertListenRuleLabel(durationSec),
        audioUrl,
        /** 배정 후 72시간 기한 */
        dueAt: String(m.due_at),
        /** D-1 리마인드 마킹 시각(24시간 내 마감 건) */
        remindedAt: m.reminded_at ?? null,
        assignmentId: String(m.id),
      });
      if (queue.length >= 10) break;
    }

    const waiting = await listExpertWaiting(db).catch(() => []);
    return json({ queue, waiting, role: session.user.role, monthlyCap: 300, demo: false });
  } catch (err) {
    return serverFail("expert_queue_failed", (err as Error));
  }
}

const reviewSchema = z.object({
  songId: z.string().uuid(),
  scores: z.object({
    mix: z.number().int().min(1).max(10),
    musicality: z.number().int().min(1).max(10),
    originality: z.number().int().min(1).max(10),
    market: z.number().int().min(1).max(10),
  }),
  recommendation: z.enum(["PREMIUM", "SELECTED", "REWORK"]),
  comment: z.string().trim().max(2000).optional(),
  /** 콘솔이 실제 재생으로 누적한 청취 시간(초) — 음소거·구간 점프·탭 이탈 제외 */
  listenedSeconds: z.number().min(0).max(3600).optional(),
  /** 콘솔이 읽은 곡 길이(초). DB `songs.duration_sec` 가 없을 때만 보조로 사용 */
  durationSec: z.number().positive().max(900).optional(),
});

/** 3차 전문가 심사 제출 → 최소 청취(곡 길이 80%) 검증 후 곡 집계 갱신 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.user.role !== "expert" && session.user.role !== "admin") {
    return fail(403, "expert_only", "전문가 심사위원 계정만 제출할 수 있습니다.");
  }

  const parsed = await readJson(req, reviewSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (session.demo || isDemoMode()) {
    // 체험 모드에서도 같은 규칙으로 검증한다 (곡 길이는 요청값 사용).
    const demoDuration = body.durationSec ?? null;
    const demoMin = calcExpertMinListenSeconds(demoDuration);
    const demoListened = Math.round(body.listenedSeconds ?? 0);
    if (demoMin !== null && demoListened < demoMin) {
      return fail(
        422,
        "listen_too_short",
        `최소 ${demoMin}초(${formatListenClock(demoMin)}) 이상 실제 청취해야 제출할 수 있습니다. (곡 길이 ${demoDuration}초 · ${expertListenRuleLabel(demoDuration)} · 현재 ${demoListened}초)`,
      );
    }
    const weighted =
      body.scores.mix * 0.3 + body.scores.musicality * 0.3 + body.scores.originality * 0.2 + body.scores.market * 0.2;
    return json({
      ok: true,
      expertScore: Math.round(weighted * 100) / 10,
      recommendation: body.recommendation,
      listenedSeconds: demoListened,
      minListenSeconds: demoMin,
      listenRule: expertListenRuleLabel(demoDuration),
      demo: true,
    });
  }

  try {
    const db = getServiceClient();
    const { data: song } = await db.from("songs").select("id,user_id,stage,duration_sec").eq("id", body.songId).maybeSingle();
    if (!song) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");
    if (String(song.user_id) === session.user.id) return fail(403, "own_song", "본인 곡은 심사할 수 없습니다.");
    if (song.stage !== 4) return fail(409, "not_in_expert_stage", "3차 전문가 심사 단계의 곡이 아닙니다.");

    // 곡 길이: DB 값 우선, 없으면 콘솔이 보낸 값. 둘 다 없으면 검증 불가 → 제출 차단.
    const dbDuration = song.duration_sec === null || song.duration_sec === undefined ? null : Number(song.duration_sec);
    const durationSec = dbDuration ?? body.durationSec ?? null;
    const minListenSeconds = calcExpertMinListenSeconds(durationSec);
    if (minListenSeconds === null) {
      return fail(
        422,
        "duration_unknown",
        "곡 길이 정보가 없어 최소 청취 시간을 확인할 수 없습니다. 콘솔에서 곡을 재생한 뒤 다시 제출해 주세요.",
      );
    }
    const listenedSeconds = Math.round(body.listenedSeconds ?? 0);
    if (listenedSeconds < minListenSeconds) {
      return fail(
        422,
        "listen_too_short",
        `최소 ${minListenSeconds}초(${formatListenClock(minListenSeconds)}) 이상 실제 청취해야 제출할 수 있습니다. (곡 길이 ${Math.round(Number(durationSec ?? 0))}초 · ${expertListenRuleLabel(durationSec)} · 기록된 청취 ${listenedSeconds}초)`,
      );
    }

    // 배정 확인 — 만료된 배정은 제출할 수 없다(다른 전문가에게 재배정된다).
    const nowDate = new Date();
    const nowIsoCheck = nowDate.toISOString();
    const { data: assign } = await db
      .from("expert_assignments")
      .select("id,status,due_at")
      .eq("song_id", body.songId)
      .eq("expert_id", session.user.id)
      .maybeSingle();
    if (assign) {
      if (assign.status === "expired") {
        return fail(409, "assignment_expired", "배정 기한(72시간)이 지나 만료된 심사입니다. 새로 배정된 곡만 제출할 수 있습니다.");
      }
      if (assign.status === "assigned" && assign.due_at && isDueExpired(String(assign.due_at), nowDate)) {
        await db
          .from("expert_assignments")
          .update({ status: "expired", expired_at: nowIsoCheck, updated_at: nowIsoCheck })
          .eq("id", String(assign.id))
          .eq("status", "assigned");
        return fail(409, "assignment_expired", "배정 기한(72시간)이 지나 만료된 심사입니다. 새로 배정된 곡만 제출할 수 있습니다.");
      }
    }

    const { error } = await db.from("expert_reviews").upsert(
      {
        song_id: body.songId,
        expert_id: session.user.id,
        mix_score: body.scores.mix,
        musicality_score: body.scores.musicality,
        originality_score: body.scores.originality,
        market_score: body.scores.market,
        recommendation: body.recommendation,
        comment: body.comment ?? null,
        status: "submitted",
        listened_seconds: listenedSeconds,
        duration_seconds: durationSec,
        min_listen_seconds: minListenSeconds,
        listen_completed_at: new Date().toISOString(),
        submitted_at: new Date().toISOString(),
      },
      { onConflict: "song_id,expert_id" },
    );
    if (error) return serverFail("expert_review_failed", error);

    // 배정 기록을 제출 완료로 바꾼다 (배정 행이 없으면 이 제출로 새로 만든다 — 관리자·기존 흐름 호환)
    const nowIso = new Date().toISOString();
    const { error: assignErr } = await db.from("expert_assignments").upsert(
      {
        song_id: body.songId,
        expert_id: session.user.id,
        status: "submitted",
        ...(assign ? {} : { due_at: new Date(Date.now() + EXPERT_DUE_HOURS * HOUR_MS).toISOString() }),
        updated_at: nowIso,
      },
      { onConflict: "song_id,expert_id" },
    );
    if (assignErr) console.error("[expert] assignment submit update failed:", assignErr.message);

    const { error: recomputeError } = await db.rpc("recompute_song_scores", { p_song_id: body.songId });
    if (recomputeError) console.error("[expert] recompute_song_scores failed:", recomputeError.message);
    return json({
      ok: true,
      listenedSeconds,
      minListenSeconds,
      listenRule: expertListenRuleLabel(durationSec),
      ...(recomputeError ? { warning: "score_recompute_failed" } : {}),
      demo: false,
    });
  } catch (err) {
    return serverFail("expert_review_failed", (err as Error));
  }
}
