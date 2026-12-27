import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BLIND_DUE_HOURS,
  BLIND_QUORUM,
  EXPERT_DUE_HOURS,
  EXPERT_QUORUM,
  HOUR_MS,
  MAX_ACTIVE_BLIND_PER_USER,
  REMIND_BEFORE_HOURS,
  applyBlindReviewerEvent,
  defaultBlindReviewerState,
  expertWaitingList,
  planBlindAssignments,
  planExpertAssignments,
  type BlindReviewerPoolItem,
  type BlindReviewerState,
  type BlindSongPoolItem,
  type ExistingReviewPair,
  type ExpertPoolItem,
  type ExpertSongPoolItem,
  type ExpertWaitingItem,
} from "./review-assignment";

/**
 * 블라인드·전문가 자동 배정의 DB 작업 (service_role 전용).
 * 규칙 자체는 review-assignment.ts 의 순수 함수가 담당하고, 여기서는 읽고 쓴다.
 */

export interface BlindReviewerRow {
  user_id: string;
  opted_in: boolean;
  is_paused: boolean;
  pause_reason: string | null;
  consecutive_expiries: number;
  max_active: number;
  last_assigned_at: string | null;
  created_at: string;
  updated_at: string;
}

const REVIEWER_COLS =
  "user_id,opted_in,is_paused,pause_reason,consecutive_expiries,max_active,last_assigned_at,created_at,updated_at";

export function blindReviewerStateFromRow(row: Partial<BlindReviewerRow> | null | undefined): BlindReviewerState {
  const base = defaultBlindReviewerState();
  if (!row) return base;
  const max = Number(row.max_active ?? MAX_ACTIVE_BLIND_PER_USER);
  return {
    optedIn: Boolean(row.opted_in),
    isPaused: Boolean(row.is_paused),
    pauseReason: row.pause_reason ?? null,
    consecutiveExpiries: Math.max(0, Number(row.consecutive_expiries ?? 0)),
    maxActive: Number.isFinite(max) && max >= 1 ? Math.min(20, Math.floor(max)) : MAX_ACTIVE_BLIND_PER_USER,
    lastAssignedAt: row.last_assigned_at ?? null,
  };
}

export async function loadBlindReviewer(
  db: SupabaseClient,
  userId: string,
): Promise<{ row: BlindReviewerRow | null; state: BlindReviewerState }> {
  const { data, error } = await db
    .from("blind_reviewers")
    .select(REVIEWER_COLS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`blind_reviewers 조회 실패: ${error.message}`);
  const row = (data as BlindReviewerRow | null) ?? null;
  return { row, state: blindReviewerStateFromRow(row) };
}

export async function saveBlindReviewerState(
  db: SupabaseClient,
  userId: string,
  state: BlindReviewerState,
  existingRow: BlindReviewerRow | null,
): Promise<BlindReviewerRow> {
  const nowIso = new Date().toISOString();
  const payload: Record<string, unknown> = {
    user_id: userId,
    opted_in: state.optedIn,
    is_paused: state.isPaused,
    pause_reason: state.pauseReason,
    consecutive_expiries: state.consecutiveExpiries,
    max_active: state.maxActive,
    last_assigned_at: state.lastAssignedAt,
    updated_at: nowIso,
  };
  // 새 행일 때만 created_at 을 넣는다 (기존 행의 created_at 을 덮지 않도록)
  if (!existingRow) payload.created_at = nowIso;
  const { data, error } = await db
    .from("blind_reviewers")
    .upsert(payload, { onConflict: "user_id" })
    .select(REVIEWER_COLS)
    .single();
  if (error) throw new Error(`blind_reviewers 저장 실패: ${error.message}`);
  return data as BlindReviewerRow;
}

/* ------------------------------------------------------------------ */
/* 블라인드: 만료 처리 + 연속 만료 자동 휴식                              */
/* ------------------------------------------------------------------ */

export interface BlindExpiryResult {
  expired: number;
  autoPaused: number;
  reviewerIds: string[];
  songIds: string[];
}

async function markOneBlindExpired(
  db: SupabaseClient,
  reviewId: string,
  nowIso: string,
): Promise<{ ok: boolean; songId: string; reviewerId: string } | null> {
  const { data: upd, error } = await db
    .from("blind_reviews")
    .update({ status: "expired", expired_at: nowIso })
    .eq("id", reviewId)
    .in("status", ["assigned", "in_progress"])
    .select("id,song_id,reviewer_id");
  if (error) {
    console.error("[blind-expire] update failed:", error.message);
    return null;
  }
  if (!upd || upd.length !== 1) return null;
  const row = upd[0] as { id: string; song_id: string; reviewer_id: string };
  return { ok: true, songId: String(row.song_id), reviewerId: String(row.reviewer_id) };
}

async function applyExpiryToReviewers(
  db: SupabaseClient,
  perReviewer: Map<string, number>,
): Promise<{ autoPaused: number }> {
  let autoPaused = 0;
  for (const [reviewerId, count] of perReviewer) {
    const { row, state } = await loadBlindReviewer(db, reviewerId);
    if (!row) continue; // 신청 기록이 없는 (기능 이전) 평가자는 휴식 전환 대상이 아니다
    let next = state;
    for (let i = 0; i < count; i += 1) next = applyBlindReviewerEvent(next, { type: "expired" });
    const changed =
      next.consecutiveExpiries !== state.consecutiveExpiries ||
      next.isPaused !== state.isPaused ||
      next.pauseReason !== state.pauseReason;
    if (!changed) continue;
    await saveBlindReviewerState(db, reviewerId, next, row);
    const wasAutoPaused = state.isPaused && state.pauseReason === "auto_expired_2";
    if (next.isPaused && next.pauseReason === "auto_expired_2" && !wasAutoPaused) autoPaused += 1;
  }
  return { autoPaused };
}

/** 기한(72시간)이 지난 블라인드 배정을 expired 로 바꾸고, 평가단 연속 만료 횟수를 갱신한다. */
export async function expireOverdueBlindReviews(db: SupabaseClient, now: Date = new Date()): Promise<BlindExpiryResult> {
  const nowIso = now.toISOString();
  const legacyCutoff = new Date(now.getTime() - BLIND_DUE_HOURS * HOUR_MS).toISOString();

  const dueRows: Array<{ id: string; song_id: string; reviewer_id: string }> = [];
  const { data: withDue, error: errA } = await db
    .from("blind_reviews")
    .select("id,song_id,reviewer_id")
    .in("status", ["assigned", "in_progress"])
    .not("due_at", "is", null)
    .lte("due_at", nowIso)
    .limit(500);
  if (errA) throw new Error(`blind_reviews 만료 조회 실패: ${errA.message}`);
  dueRows.push(...((withDue ?? []) as Array<{ id: string; song_id: string; reviewer_id: string }>));

  // due_at 이 비어 있는 옛 행은 created_at + 72시간 기준으로 만료한다 (마이그레이션이 백필하지만 안전망)
  const { data: legacy, error: errB } = await db
    .from("blind_reviews")
    .select("id,song_id,reviewer_id")
    .in("status", ["assigned", "in_progress"])
    .is("due_at", null)
    .lt("created_at", legacyCutoff)
    .limit(500);
  if (errB) throw new Error(`blind_reviews 만료 조회 실패: ${errB.message}`);
  dueRows.push(...((legacy ?? []) as Array<{ id: string; song_id: string; reviewer_id: string }>));

  const seen = new Set<string>();
  const perReviewer = new Map<string, number>();
  const songIds = new Set<string>();
  let expired = 0;

  for (const r of dueRows) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const done = await markOneBlindExpired(db, id, nowIso);
    if (!done) continue;
    expired += 1;
    songIds.add(done.songId);
    perReviewer.set(done.reviewerId, (perReviewer.get(done.reviewerId) ?? 0) + 1);
  }

  const { autoPaused } = await applyExpiryToReviewers(db, perReviewer);
  return { expired, autoPaused, reviewerIds: [...perReviewer.keys()], songIds: [...songIds] };
}

/** 한 건의 배정을 즉시 만료(제출 시점에 기한이 지난 것을 발견한 경우) */
export async function expireOneBlindReview(
  db: SupabaseClient,
  reviewId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const nowIso = now.toISOString();
  const done = await markOneBlindExpired(db, reviewId, nowIso);
  if (!done) return false;
  await applyExpiryToReviewers(db, new Map([[done.reviewerId, 1]]));
  return true;
}

/* ------------------------------------------------------------------ */
/* 블라인드: 자동 배정                                                   */
/* ------------------------------------------------------------------ */

export interface BlindAssignResult {
  assigned: number;
  assignments: Array<{ songId: string; reviewerId: string }>;
}

/**
 * 2단계 곡들의 빈 자리를 신청·활동 중인 평가단에게 공정 순환으로 채운다.
 * 곡이 2단계로 올라갈 때 / 만료로 빈자리가 생길 때 / 사용자가 /blind 를 열 때 호출한다.
 */
export async function runBlindAutoAssignment(
  db: SupabaseClient,
  opts: { now?: Date; songIds?: string[] } = {},
): Promise<BlindAssignResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();

  let songQuery = db
    .from("songs")
    .select("id,user_id,created_at")
    .eq("stage", 2)
    .eq("status", "in_review")
    .order("created_at", { ascending: true })
    .limit(300);
  if (opts.songIds && opts.songIds.length > 0) songQuery = songQuery.in("id", opts.songIds);
  const { data: songRows, error: songErr } = await songQuery;
  if (songErr) throw new Error(`blind 자동배정 곡 조회 실패: ${songErr.message}`);
  const songs = (songRows ?? []) as Array<{ id: string; user_id: string; created_at: string }>;
  if (songs.length === 0) return { assigned: 0, assignments: [] };
  const songIds = songs.map((s) => String(s.id));

  const { data: reviewRows, error: revErr } = await db
    .from("blind_reviews")
    .select("song_id,reviewer_id,status")
    .in("song_id", songIds)
    .limit(5000);
  if (revErr) throw new Error(`blind_reviews 조회 실패: ${revErr.message}`);

  const loadBySong = new Map<string, number>();
  const existing: ExistingReviewPair[] = [];
  for (const r of (reviewRows ?? []) as Array<{ song_id: string; reviewer_id: string; status: string }>) {
    const sid = String(r.song_id);
    const rid = String(r.reviewer_id);
    existing.push({ songId: sid, reviewerId: rid });
    if (r.status === "assigned" || r.status === "in_progress" || r.status === "submitted") {
      loadBySong.set(sid, (loadBySong.get(sid) ?? 0) + 1);
    }
  }
  const songPool: BlindSongPoolItem[] = songs.map((s) => ({
    songId: String(s.id),
    ownerId: String(s.user_id),
    createdAt: String(s.created_at),
    load: loadBySong.get(String(s.id)) ?? 0,
  }));

  const { data: reviewerRows, error: revrErr } = await db
    .from("blind_reviewers")
    .select(REVIEWER_COLS)
    .eq("opted_in", true)
    .limit(1000);
  if (revrErr) throw new Error(`blind_reviewers 조회 실패: ${revrErr.message}`);
  const reviewerList = ((reviewerRows ?? []) as BlindReviewerRow[]).filter((r) => !r.is_paused);
  if (reviewerList.length === 0) return { assigned: 0, assignments: [] };
  const reviewerIds = reviewerList.map((r) => String(r.user_id));

  const { data: activeRows, error: actErr } = await db
    .from("blind_reviews")
    .select("reviewer_id")
    .in("reviewer_id", reviewerIds)
    .in("status", ["assigned", "in_progress"])
    .limit(5000);
  if (actErr) throw new Error(`blind 진행 중 배정 조회 실패: ${actErr.message}`);
  const activeByReviewer = new Map<string, number>();
  for (const r of (activeRows ?? []) as Array<{ reviewer_id: string }>) {
    const rid = String(r.reviewer_id);
    activeByReviewer.set(rid, (activeByReviewer.get(rid) ?? 0) + 1);
  }

  const pool: BlindReviewerPoolItem[] = reviewerList.map((r) => ({
    userId: String(r.user_id),
    state: blindReviewerStateFromRow(r),
    activeCount: activeByReviewer.get(String(r.user_id)) ?? 0,
  }));

  const plan = planBlindAssignments({ songs: songPool, reviewers: pool, existing, now });
  const assignments: Array<{ songId: string; reviewerId: string }> = [];
  const touched = new Set<string>();
  for (const p of plan) {
    const { data: ins, error: insErr } = await db
      .from("blind_reviews")
      .insert({ song_id: p.songId, reviewer_id: p.reviewerId, status: "assigned", due_at: p.dueAt })
      .select("id");
    if (insErr) {
      // 23505: 동시 요청이 같은 (곡, 평가자)를 먼저 배정 · 23514: DB 트리거가 동시 배정 상한(max_active)을 막음 → 건너뛴다
      if (insErr.code !== "23505" && insErr.code !== "23514") console.error("[blind-assign] insert failed:", insErr.message);
      continue;
    }
    if (ins && ins.length > 0) {
      assignments.push({ songId: p.songId, reviewerId: p.reviewerId });
      touched.add(p.reviewerId);
    }
  }
  if (touched.size > 0) {
    const { error: touchErr } = await db
      .from("blind_reviewers")
      .update({ last_assigned_at: nowIso, updated_at: nowIso })
      .in("user_id", [...touched]);
    if (touchErr) console.error("[blind-assign] last_assigned_at update failed:", touchErr.message);
  }
  return { assigned: assignments.length, assignments };
}

/* ------------------------------------------------------------------ */
/* 전문가: 만료 처리 + 자동 배정                                          */
/* ------------------------------------------------------------------ */

export interface ExpertExpiryResult {
  expired: number;
  songIds: string[];
}

/** 기한(72시간)이 지난 전문가 배정을 expired 로 바꾼다. */
export async function expireOverdueExpertAssignments(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<ExpertExpiryResult> {
  const nowIso = now.toISOString();
  const { data: rows, error } = await db
    .from("expert_assignments")
    .select("id,song_id,expert_id")
    .eq("status", "assigned")
    .lte("due_at", nowIso)
    .limit(500);
  if (error) throw new Error(`expert_assignments 만료 조회 실패: ${error.message}`);
  let expired = 0;
  const songIds = new Set<string>();
  for (const r of (rows ?? []) as Array<{ id: string; song_id: string }>) {
    const { data: upd, error: upErr } = await db
      .from("expert_assignments")
      .update({ status: "expired", expired_at: nowIso, updated_at: nowIso })
      .eq("id", String(r.id))
      .eq("status", "assigned")
      .select("id");
    if (upErr) {
      console.error("[expert-expire] update failed:", upErr.message);
      continue;
    }
    if (upd && upd.length === 1) {
      expired += 1;
      songIds.add(String(r.song_id));
    }
  }
  return { expired, songIds: [...songIds] };
}

export interface ExpertAssignResult {
  assigned: number;
  assignments: Array<{ songId: string; expertId: string }>;
  waiting: ExpertWaitingItem[];
}

/**
 * 4단계 곡의 전문가 정원(3명)을 채운다.
 *  · 전문가 풀 = role in ('expert', 'admin') — 본인 곡·이미 배정 이력이 있는 사람은 제외
 *  · 채울 사람이 없으면 그 곡은 waiting 에 남는다(화면에 정직하게 표시)
 */
export async function runExpertAutoAssignment(
  db: SupabaseClient,
  opts: { now?: Date; songIds?: string[] } = {},
): Promise<ExpertAssignResult> {
  const now = opts.now ?? new Date();

  let songQuery = db
    .from("songs")
    .select("id,user_id,title,created_at")
    .eq("stage", 4)
    .order("created_at", { ascending: true })
    .limit(300);
  if (opts.songIds && opts.songIds.length > 0) songQuery = songQuery.in("id", opts.songIds);
  const { data: songRows, error: songErr } = await songQuery;
  if (songErr) throw new Error(`expert 자동배정 곡 조회 실패: ${songErr.message}`);
  const songs = (songRows ?? []) as Array<{ id: string; user_id: string; title: string | null; created_at: string }>;
  if (songs.length === 0) return { assigned: 0, assignments: [], waiting: [] };
  const songIds = songs.map((s) => String(s.id));

  const [{ data: assignRows, error: aErr }, { data: reviewRows, error: rErr }] = await Promise.all([
    db.from("expert_assignments").select("song_id,expert_id,status").in("song_id", songIds).limit(5000),
    db.from("expert_reviews").select("song_id,expert_id").in("song_id", songIds).eq("status", "submitted").limit(5000),
  ]);
  if (aErr) throw new Error(`expert_assignments 조회 실패: ${aErr.message}`);
  if (rErr) throw new Error(`expert_reviews 조회 실패: ${rErr.message}`);

  const existing: ExistingReviewPair[] = [];
  const activeBySong = new Map<string, number>();
  for (const a of (assignRows ?? []) as Array<{ song_id: string; expert_id: string; status: string }>) {
    const sid = String(a.song_id);
    existing.push({ songId: sid, reviewerId: String(a.expert_id) });
    if (String(a.status) === "assigned") activeBySong.set(sid, (activeBySong.get(sid) ?? 0) + 1);
  }
  const submittedBySong = new Map<string, number>();
  for (const r of (reviewRows ?? []) as Array<{ song_id: string; expert_id: string }>) {
    const sid = String(r.song_id);
    existing.push({ songId: sid, reviewerId: String(r.expert_id) });
    submittedBySong.set(sid, (submittedBySong.get(sid) ?? 0) + 1);
  }

  const songPool: ExpertSongPoolItem[] = songs.map((s) => ({
    songId: String(s.id),
    ownerId: String(s.user_id),
    createdAt: String(s.created_at),
    submittedCount: submittedBySong.get(String(s.id)) ?? 0,
    activeAssignedCount: activeBySong.get(String(s.id)) ?? 0,
  }));

  const { data: expertRows, error: exErr } = await db
    .from("users")
    .select("id")
    .in("role", ["expert", "admin"])
    .limit(1000);
  if (exErr) throw new Error(`expert 풀 조회 실패: ${exErr.message}`);
  const expertIds = ((expertRows ?? []) as Array<{ id: string }>).map((e) => String(e.id));
  if (expertIds.length === 0) {
    return { assigned: 0, assignments: [], waiting: expertWaitingList(songPool.map((s, i) => ({ ...s, title: String(songs[i]?.title ?? "") })), []) };
  }

  const { data: expertAssignRows, error: eaErr } = await db
    .from("expert_assignments")
    .select("expert_id,status,created_at")
    .in("expert_id", expertIds)
    .order("created_at", { ascending: false })
    .limit(5000);
  if (eaErr) throw new Error(`expert 진행 중 배정 조회 실패: ${eaErr.message}`);
  const activeByExpert = new Map<string, number>();
  const lastByExpert = new Map<string, string>();
  for (const a of (expertAssignRows ?? []) as Array<{ expert_id: string; status: string; created_at: string }>) {
    const id = String(a.expert_id);
    if (a.status === "assigned") activeByExpert.set(id, (activeByExpert.get(id) ?? 0) + 1);
    if (!lastByExpert.has(id) && a.created_at) lastByExpert.set(id, String(a.created_at));
  }
  const experts: ExpertPoolItem[] = expertIds.map((id) => ({
    userId: id,
    activeCount: activeByExpert.get(id) ?? 0,
    lastAssignedAt: lastByExpert.get(id) ?? null,
  }));

  const plan = planExpertAssignments({ songs: songPool, experts, existing, now });
  const assignments: Array<{ songId: string; expertId: string }> = [];
  for (const p of plan) {
    const { data: ins, error: insErr } = await db
      .from("expert_assignments")
      .insert({ song_id: p.songId, expert_id: p.expertId, status: "assigned", due_at: p.dueAt })
      .select("id");
    if (insErr) {
      // 23505: 같은 (곡, 전문가) 중복 · 23514: DB 트리거가 정원(3명) 초과를 막음 → 건너뛴다
      if (insErr.code !== "23505" && insErr.code !== "23514") console.error("[expert-assign] insert failed:", insErr.message);
      continue;
    }
    if (ins && ins.length > 0) assignments.push({ songId: p.songId, expertId: p.expertId });
  }

  const titled = songPool.map((s, i) => ({ ...s, title: String(songs[i]?.title ?? "") }));
  const waiting = expertWaitingList(titled, assignments);
  return { assigned: assignments.length, assignments, waiting };
}

/** 4단계 곡 중 아직 정원이 안 찬 곡 목록 (화면의 "대기" 표시용) */
export async function listExpertWaiting(db: SupabaseClient): Promise<ExpertWaitingItem[]> {
  const { data: songRows, error } = await db
    .from("songs")
    .select("id,title,created_at")
    .eq("stage", 4)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(`expert 대기 곡 조회 실패: ${error.message}`);
  const songs = (songRows ?? []) as Array<{ id: string; title: string | null; created_at: string }>;
  if (songs.length === 0) return [];
  const ids = songs.map((s) => String(s.id));
  const [{ data: subs }, { data: acts }] = await Promise.all([
    db.from("expert_reviews").select("song_id").in("song_id", ids).eq("status", "submitted").limit(5000),
    db.from("expert_assignments").select("song_id").in("song_id", ids).eq("status", "assigned").limit(5000),
  ]);
  const count = new Map<string, number>();
  for (const r of [...((subs ?? []) as Array<{ song_id: string }>), ...((acts ?? []) as Array<{ song_id: string }>)]) {
    const sid = String(r.song_id);
    count.set(sid, (count.get(sid) ?? 0) + 1);
  }
  return songs
    .map((s) => {
      const have = count.get(String(s.id)) ?? 0;
      return { songId: String(s.id), title: String(s.title ?? ""), have, need: Math.max(0, EXPERT_QUORUM - have) };
    })
    .filter((w) => w.have < EXPERT_QUORUM);
}

/* ------------------------------------------------------------------ */
/* D-1 리마인드 (24시간 내 마감 건 reminded_at 마킹 + 로그)                */
/* ------------------------------------------------------------------ */

export interface ReminderResult {
  blind: number;
  expert: number;
}

export async function markDueReminders(db: SupabaseClient, now: Date = new Date()): Promise<ReminderResult> {
  const nowIso = now.toISOString();
  const cutoff = new Date(now.getTime() + REMIND_BEFORE_HOURS * HOUR_MS).toISOString();
  let blind = 0;
  let expert = 0;

  const { data: bRows, error: bErr } = await db
    .from("blind_reviews")
    .select("id,song_id,reviewer_id,due_at")
    .in("status", ["assigned", "in_progress"])
    .is("reminded_at", null)
    .gt("due_at", nowIso)
    .lte("due_at", cutoff)
    .limit(500);
  if (bErr) throw new Error(`blind 리마인드 조회 실패: ${bErr.message}`);
  for (const r of (bRows ?? []) as Array<{ id: string; song_id: string; reviewer_id: string; due_at: string }>) {
    const { data: upd, error } = await db
      .from("blind_reviews")
      .update({ reminded_at: nowIso })
      .eq("id", String(r.id))
      .is("reminded_at", null)
      .select("id");
    if (error || !upd || upd.length !== 1) continue;
    blind += 1;
    await db.from("review_events").insert({
      song_id: String(r.song_id),
      stage: 2,
      event: "blind_due_reminder",
      payload: { review_id: r.id, reviewer_id: r.reviewer_id, due_at: r.due_at },
    });
  }

  const { data: eRows, error: eErr } = await db
    .from("expert_assignments")
    .select("id,song_id,expert_id,due_at")
    .eq("status", "assigned")
    .is("reminded_at", null)
    .gt("due_at", nowIso)
    .lte("due_at", cutoff)
    .limit(500);
  if (eErr) throw new Error(`expert 리마인드 조회 실패: ${eErr.message}`);
  for (const r of (eRows ?? []) as Array<{ id: string; song_id: string; expert_id: string; due_at: string }>) {
    const { data: upd, error } = await db
      .from("expert_assignments")
      .update({ reminded_at: nowIso, updated_at: nowIso })
      .eq("id", String(r.id))
      .is("reminded_at", null)
      .select("id");
    if (error || !upd || upd.length !== 1) continue;
    expert += 1;
    await db.from("review_events").insert({
      song_id: String(r.song_id),
      stage: 4,
      event: "expert_due_reminder",
      payload: { assignment_id: r.id, expert_id: r.expert_id, due_at: r.due_at },
    });
  }

  return { blind, expert };
}

export { BLIND_QUORUM, EXPERT_QUORUM, BLIND_DUE_HOURS, EXPERT_DUE_HOURS };
