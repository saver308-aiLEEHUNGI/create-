import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EXPERT_QUORUM,
  HOUR_MS,
  MAX_ACTIVE_BLIND_PER_USER,
  REMIND_CRON_WINDOW_HOURS,
  RETRY_COOLDOWN_HOURS,
  defaultBlindReviewerState,
  expertWaitingList,
  isAssignableAiScore,
  isDemoFallbackSongRow,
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
import { isMembershipHold } from "./rights-confirm";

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

/**
 * id 목록으로 전부 읽기 — Supabase 는 한 번에 최대 1,000행만 돌려주고(.limit(5000) 도 잘린다),
 * 주소가 16KB 를 넘으면 요청 자체가 실패하므로 100개씩 나누고 페이지를 넘겨 읽는다.
 */
async function selectAllByIds<T>(
  label: string,
  ids: string[],
  page: (chunk: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    for (let from = 0; ; ) {
      const { data, error } = await page(chunk, from, from + 999);
      if (error) throw new Error(`${label} 조회 실패: ${error.message}`);
      const rows = (data ?? []) as T[];
      out.push(...rows);
      if (rows.length === 0) break;
      from += rows.length;
      if (rows.length < 100) break; // 상한(max rows)에 걸려 잘린 쪽일 수 있으면 다음 쪽을 확인한다
    }
  }
  return out;
}

const isRetryable = (status: string, expiredAt: string | null, now: Date) =>
  status === "expired" && expiredAt !== null && Date.parse(expiredAt) <= now.getTime() - RETRY_COOLDOWN_HOURS * HOUR_MS;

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
    updated_at: nowIso, // max_active·last_assigned_at 은 여기서 쓰지 않는다 (자동 배정이 갱신한 값을 되돌리지 않도록)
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
}

/**
 * 기한(72시간)이 지난 배정을 expired 로 바꾸고 연속 만료 횟수를 갱신한다 — DB 함수 한 트랜잭션.
 * (읽고-계산하고-쓰는 방식은 동시에 누른 [잠시 쉬기]를 덮어쓰거나 만료 횟수를 잃어버릴 수 있다)
 */
export async function expireOverdueBlindReviews(
  db: SupabaseClient,
  now: Date = new Date(),
  reviewId: string | null = null,
): Promise<BlindExpiryResult> {
  const { data, error } = await db.rpc("expire_overdue_blind_reviews", { p_now: now.toISOString(), p_review_id: reviewId });
  if (error) throw new Error(`blind_reviews 만료 처리 실패: ${error.message}`);
  const r = (data ?? {}) as { expired?: number; auto_paused?: number };
  return { expired: Number(r.expired ?? 0), autoPaused: Number(r.auto_paused ?? 0) };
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
 * 곡이 2단계로 올라갈 때 / 건너뛰기로 빈자리가 생길 때 / 크론은 전체를, /blind 화면은 reviewerIds 로 본인 몫만 채운다.
 * 정원·상한·휴식 여부는 DB 트리거가 한 번 더 확인하므로 동시에 실행돼도 넘치지 않는다.
 */
export async function runBlindAutoAssignment(
  db: SupabaseClient,
  opts: { now?: Date; songIds?: string[]; reviewerIds?: string[] } = {},
): Promise<BlindAssignResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();

  let songQuery = db
    .from("songs")
    .select("id,user_id,created_at,ai_score,ai_detail,contrib_detail")
    .eq("stage", 2)
    .eq("status", "in_review")
    .order("created_at", { ascending: true })
    .limit(300);
  if (opts.songIds && opts.songIds.length > 0) songQuery = songQuery.in("id", opts.songIds);
  const { data: songRows, error: songErr } = await songQuery;
  if (songErr) throw new Error(`blind 자동배정 곡 조회 실패: ${songErr.message}`);
  // 데모(임시) 점수·범위 밖 점수로 들어간 레코드는 배정 대상에서 제외한다(이미 들어간 곡 보호)
  // 2027-01-02: 회원·가입 예정·모름으로 답해 공개가 보류된 곡도 한 번 더 제외한다(이중 차단).
  const songs = (
    (songRows ?? []) as Array<{ id: string; user_id: string; created_at: string; ai_score?: unknown; ai_detail?: unknown; contrib_detail?: unknown }>
  ).filter((s) => !isDemoFallbackSongRow(s) && isAssignableAiScore(s.ai_score) && !isMembershipHold(s.contrib_detail));
  if (songs.length === 0) return { assigned: 0, assignments: [] };
  const songIds = songs.map((s) => String(s.id));

  const reviewRows = await selectAllByIds<{ song_id: string; reviewer_id: string; status: string; expired_at: string | null }>(
    "blind_reviews",
    songIds,
    (ids, from, to) =>
      db.from("blind_reviews").select("song_id,reviewer_id,status,expired_at").in("song_id", ids).order("id").range(from, to),
  );

  const loadBySong = new Map<string, number>();
  const existing: ExistingReviewPair[] = [];
  for (const r of reviewRows) {
    const sid = String(r.song_id);
    const rid = String(r.reviewer_id);
    existing.push({ songId: sid, reviewerId: rid, retryable: isRetryable(r.status, r.expired_at, now) });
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

  let reviewerQuery = db
    .from("blind_reviewers")
    .select(REVIEWER_COLS)
    .eq("opted_in", true)
    .eq("is_paused", false)
    .order("last_assigned_at", { ascending: true, nullsFirst: true })
    .limit(1000);
  if (opts.reviewerIds) reviewerQuery = reviewerQuery.in("user_id", opts.reviewerIds);
  const { data: reviewerRows, error: revrErr } = await reviewerQuery;
  if (revrErr) throw new Error(`blind_reviewers 조회 실패: ${revrErr.message}`);
  const reviewerList = (reviewerRows ?? []) as BlindReviewerRow[];
  if (reviewerList.length === 0) return { assigned: 0, assignments: [] };
  const reviewerIds = reviewerList.map((r) => String(r.user_id));

  const activeRows = await selectAllByIds<{ reviewer_id: string }>("blind 진행 중 배정", reviewerIds, (ids, from, to) =>
    db.from("blind_reviews").select("reviewer_id").in("reviewer_id", ids).in("status", ["assigned", "in_progress"]).order("id").range(from, to),
  );
  const activeByReviewer = new Map<string, number>();
  for (const r of activeRows) {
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
    const { data: ins, error: insErr } = p.retry
      ? await db
          .from("blind_reviews")
          .update({ status: "assigned", due_at: p.dueAt, reminded_at: null, expired_at: null })
          .eq("song_id", p.songId)
          .eq("reviewer_id", p.reviewerId)
          .eq("status", "expired")
          .select("id")
      : await db
          .from("blind_reviews")
          .insert({ song_id: p.songId, reviewer_id: p.reviewerId, status: "assigned", due_at: p.dueAt })
          .select("id");
    if (insErr) {
      // 23505: 동시 요청이 같은 (곡, 평가자)를 먼저 배정 · 23514: DB 트리거가 상한·정원·휴식·단계를 이유로 막음 → 건너뛴다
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
  opts: { now?: Date; songIds?: string[]; expertIds?: string[] } = {},
): Promise<ExpertAssignResult> {
  const now = opts.now ?? new Date();

  let songQuery = db
    .from("songs")
    .select("id,user_id,title,created_at,contrib_detail")
    .eq("stage", 4)
    .order("created_at", { ascending: true })
    .limit(300);
  if (opts.songIds && opts.songIds.length > 0) songQuery = songQuery.in("id", opts.songIds);
  const { data: songRows, error: songErr } = await songQuery;
  if (songErr) throw new Error(`expert 자동배정 곡 조회 실패: ${songErr.message}`);
  // 2027-01-02: 회원·가입 예정·다른 단체·모름으로 답해 공개가 보류된 곡은 전문가 배정에서도 제외한다(이중 차단).
  const songs = (
    (songRows ?? []) as Array<{ id: string; user_id: string; title: string | null; created_at: string; contrib_detail?: unknown }>
  ).filter((s) => !isMembershipHold(s.contrib_detail));
  if (songs.length === 0) return { assigned: 0, assignments: [], waiting: [] };
  const songIds = songs.map((s) => String(s.id));

  const [assignRows, reviewRows] = await Promise.all([
    selectAllByIds<{ song_id: string; expert_id: string; status: string; expired_at: string | null }>(
      "expert_assignments",
      songIds,
      (ids, from, to) =>
        db.from("expert_assignments").select("song_id,expert_id,status,expired_at").in("song_id", ids).order("id").range(from, to),
    ),
    selectAllByIds<{ song_id: string; expert_id: string }>("expert_reviews", songIds, (ids, from, to) =>
      db.from("expert_reviews").select("song_id,expert_id").in("song_id", ids).eq("status", "submitted").order("id").range(from, to),
    ),
  ]);
  // 제출이 끝난 사람은 배정 상태와 무관하게 "제출 1명"으로만 센다 (제출+진행 중으로 두 번 세지 않는다)
  const submittedPairs = new Set(reviewRows.map((r) => `${r.song_id}|${r.expert_id}`));

  const existing: ExistingReviewPair[] = [];
  const activeBySong = new Map<string, number>();
  for (const a of assignRows) {
    const sid = String(a.song_id);
    if (submittedPairs.has(`${a.song_id}|${a.expert_id}`)) continue;
    existing.push({ songId: sid, reviewerId: String(a.expert_id), retryable: isRetryable(a.status, a.expired_at, now) });
    if (String(a.status) === "assigned") activeBySong.set(sid, (activeBySong.get(sid) ?? 0) + 1);
  }
  const submittedBySong = new Map<string, number>();
  for (const r of reviewRows) {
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

  let expertQuery = db.from("users").select("id").in("role", ["expert", "admin"]).limit(1000);
  if (opts.expertIds) expertQuery = expertQuery.in("id", opts.expertIds);
  const { data: expertRows, error: exErr } = await expertQuery;
  if (exErr) throw new Error(`expert 풀 조회 실패: ${exErr.message}`);
  const expertIds = ((expertRows ?? []) as Array<{ id: string }>).map((e) => String(e.id));
  if (expertIds.length === 0) {
    return { assigned: 0, assignments: [], waiting: expertWaitingList(songPool.map((s, i) => ({ ...s, title: String(songs[i]?.title ?? "") })), []) };
  }

  const expertAssignRows = await selectAllByIds<{ expert_id: string; status: string; created_at: string }>(
    "expert 진행 중 배정",
    expertIds,
    (ids, from, to) =>
      db
        .from("expert_assignments")
        .select("expert_id,status,created_at")
        .in("expert_id", ids)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
  );
  const activeByExpert = new Map<string, number>();
  const lastByExpert = new Map<string, string>();
  for (const a of expertAssignRows) {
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
    const { data: ins, error: insErr } = p.retry
      ? await db
          .from("expert_assignments")
          .update({ status: "assigned", due_at: p.dueAt, reminded_at: null, expired_at: null })
          .eq("song_id", p.songId)
          .eq("expert_id", p.expertId)
          .eq("status", "expired")
          .select("id")
      : await db
          .from("expert_assignments")
          .insert({ song_id: p.songId, expert_id: p.expertId, status: "assigned", due_at: p.dueAt })
          .select("id");
    if (insErr) {
      // 23505: 같은 (곡, 전문가) 중복 · 23514: DB 트리거가 정원(3명)·1인 상한(10곡) 초과를 막음 → 건너뛴다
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
    db.from("expert_reviews").select("song_id").in("song_id", ids).eq("status", "submitted").limit(1000),
    db.from("expert_assignments").select("song_id").in("song_id", ids).eq("status", "assigned").limit(1000),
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
/* D-1 리마인드 (26시간 내 마감 건 reminded_at 마킹 + 로그)                */
/* ------------------------------------------------------------------ */

export interface ReminderResult {
  blind: number;
  expert: number;
}

export async function markDueReminders(db: SupabaseClient, now: Date = new Date()): Promise<ReminderResult> {
  const nowIso = now.toISOString();
  const cutoff = new Date(now.getTime() + REMIND_CRON_WINDOW_HOURS * HOUR_MS).toISOString();
  let blind = 0;
  let expert = 0;

  const { data: bRows, error: bErr } = await db
    .from("blind_reviews")
    .select("id,song_id,due_at")
    .in("status", ["assigned", "in_progress"])
    .is("reminded_at", null)
    .gt("due_at", nowIso)
    .lte("due_at", cutoff)
    .limit(500);
  if (bErr) throw new Error(`blind 리마인드 조회 실패: ${bErr.message}`);
  for (const r of (bRows ?? []) as Array<{ id: string; song_id: string; due_at: string }>) {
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
      payload: { due_at: r.due_at }, // 곡 소유자 조회 정책이 있는 표 — 평가자 식별값을 남기지 않는다
    });
  }

  const { data: eRows, error: eErr } = await db
    .from("expert_assignments")
    .select("id,song_id,due_at")
    .eq("status", "assigned")
    .is("reminded_at", null)
    .gt("due_at", nowIso)
    .lte("due_at", cutoff)
    .limit(500);
  if (eErr) throw new Error(`expert 리마인드 조회 실패: ${eErr.message}`);
  for (const r of (eRows ?? []) as Array<{ id: string; song_id: string; due_at: string }>) {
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
      payload: { due_at: r.due_at },
    });
  }

  return { blind, expert };
}
