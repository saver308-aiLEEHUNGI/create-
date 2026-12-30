/**
 * 2차 회원 블라인드 · 3차 전문가 심사 — 72시간(3일) 기한 · 자동 배정 · D-1 리마인드 · 휴식 모드.
 *
 * 순수 함수만 둔다(서버 라우트 · 화면 · 단위시험 공용, 런타임 import 없음).
 * DB 읽기·쓰기는 review-assignment-server.ts 가 맡는다.
 *
 * 규칙 요약
 *  · 배정 후 3일(72시간) 안에 완료하지 않으면 만료(expired) → 다른 평가자/전문가에게 재배정.
 *  · 블라인드 평가단은 동시에 최대 3곡(active: assigned/in_progress)만 배정된다.
 *  · 신청자(opted_in) 중 활동 중(!is_paused)인 사람을 마지막 배정이 오래된 순으로 공정 순환 배정.
 *  · 본인 곡 제외 · 같은 곡 중복 평가 제외 · 곡당 블라인드 정원 5명 / 전문가 정원 3명(1인 동시 10곡).
 *  · 새로 받을 사람이 아무도 없을 때만, 만료 후 24시간이 지난 사람에게 다시 기회를 준다(영구 고착 방지).
 *  · 연속 2회 기한 초과(만료) 시 자동 휴식 모드(auto_expired_2)로 전환. 다시 활동하면 초기화.
 */

export const BLIND_DUE_HOURS = 72;
export const EXPERT_DUE_HOURS = 72;
export const MAX_ACTIVE_BLIND_PER_USER = 3;
export const MAX_ACTIVE_EXPERT_PER_USER = 10;
/** 만료된 사람에게 같은 곡을 다시 배정하기까지 기다리는 시간 */
export const RETRY_COOLDOWN_HOURS = 24;
export const REMIND_BEFORE_HOURS = 24;
/** 하루 1회 크론은 최대 59분 어긋날 수 있어 리마인드 조회 창을 2시간 넓힌다 */
export const REMIND_CRON_WINDOW_HOURS = REMIND_BEFORE_HOURS + 2;
export const AUTO_PAUSE_EXPIRY_COUNT = 2;
export const BLIND_QUORUM = 5;
export const EXPERT_QUORUM = 3;

export const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MIN_MS = 60_000;

export type PauseReason = "manual" | "auto_expired_2";

export interface BlindReviewerState {
  optedIn: boolean;
  isPaused: boolean;
  pauseReason: PauseReason | string | null;
  consecutiveExpiries: number;
  /** 동시에 진행할 수 있는 최대 배정 곡 수(기본 3) */
  maxActive: number;
  lastAssignedAt: string | null;
}

export function defaultBlindReviewerState(): BlindReviewerState {
  return {
    optedIn: false,
    isPaused: false,
    pauseReason: null,
    consecutiveExpiries: 0,
    maxActive: MAX_ACTIVE_BLIND_PER_USER,
    lastAssignedAt: null,
  };
}

export type TimeInput = Date | string | number;

export function toMs(t: TimeInput): number {
  if (t instanceof Date) return t.getTime();
  if (typeof t === "number") return t;
  return Date.parse(t);
}

/** 지금 + hours → ISO 문자열 (배정 시 due_at) */
export function computeDueAt(now: TimeInput, hours: number = BLIND_DUE_HOURS): string {
  return new Date(toMs(now) + hours * HOUR_MS).toISOString();
}

/** due_at 을 넘겼으면 만료 (due_at 과 정확히 같아지는 순간부터 만료로 본다) */
export function isDueExpired(dueAt: string | null | undefined, now: TimeInput): boolean {
  if (!dueAt) return false;
  const d = Date.parse(dueAt);
  if (Number.isNaN(d)) return false;
  return d <= toMs(now);
}

/** D-1 리마인드 창: 아직 만료 전이고 남은 시간이 24시간 이하 */
export function isReminderDue(dueAt: string | null | undefined, now: TimeInput): boolean {
  if (!dueAt) return false;
  const d = Date.parse(dueAt);
  if (Number.isNaN(d)) return false;
  const diff = d - toMs(now);
  return diff > 0 && diff <= REMIND_BEFORE_HOURS * HOUR_MS;
}

/** 카드 표시용 남은 시간 — 예: "2일 14시간 남음", "5시간 12분 남음", "45분 남음", "기한 초과" */
export function formatRemaining(dueAt: string | null | undefined, now: TimeInput = Date.now()): string {
  if (!dueAt) return "";
  const d = Date.parse(dueAt);
  if (Number.isNaN(d)) return "";
  const diff = d - toMs(now);
  if (diff <= 0) return "기한 초과";
  const days = Math.floor(diff / DAY_MS);
  const hours = Math.floor((diff % DAY_MS) / HOUR_MS);
  const mins = Math.floor((diff % HOUR_MS) / MIN_MS);
  if (days >= 1) return `${days}일 ${hours}시간 남음`;
  if (hours >= 1) return `${hours}시간 ${mins}분 남음`;
  return `${Math.max(1, Math.ceil(diff / MIN_MS))}분 남음`;
}

export type BlindReviewerEvent =
  | { type: "opt_in"; at?: string }
  | { type: "pause"; at?: string }
  | { type: "resume"; at?: string }
  | { type: "assigned"; at?: string }
  | { type: "expired"; at?: string }
  | { type: "submitted"; at?: string }
  | { type: "skipped"; at?: string };

/**
 * 평가단 상태 전이.
 *  · opt_in / resume : 신청·복귀 — 연속 만료 횟수 초기화
 *  · pause           : 잠시 쉬기 — 새 자동 배정에서 빠진다(이미 배정된 곡은 그대로)
 *  · assigned        : 배정 시각 기록
 *  · expired         : 연속 만료 +1, 2회가 되면 자동 휴식(auto_expired_2). 이미 쉬는 중이면 세지 않는다.
 *  · submitted       : 정상 완료 → 연속 만료 횟수 초기화
 */
export function applyBlindReviewerEvent(state: BlindReviewerState, event: BlindReviewerEvent): BlindReviewerState {
  switch (event.type) {
    case "opt_in":
      return { ...state, optedIn: true, isPaused: false, pauseReason: null, consecutiveExpiries: 0 };
    case "pause":
      if (!state.optedIn) return { ...state };
      return { ...state, isPaused: true, pauseReason: "manual" };
    case "resume":
      return { ...state, optedIn: true, isPaused: false, pauseReason: null, consecutiveExpiries: 0 };
    case "assigned":
      return { ...state, lastAssignedAt: event.at ?? state.lastAssignedAt };
    case "expired": {
      if (state.isPaused) return { ...state };
      const consecutiveExpiries = state.consecutiveExpiries + 1;
      if (consecutiveExpiries >= AUTO_PAUSE_EXPIRY_COUNT) {
        return { ...state, consecutiveExpiries, isPaused: true, pauseReason: "auto_expired_2" };
      }
      return { ...state, consecutiveExpiries };
    }
    case "submitted":
      return state.consecutiveExpiries === 0 ? { ...state } : { ...state, consecutiveExpiries: 0 };
    case "skipped":
    default:
      return { ...state };
  }
}

/** 자동 배정 대상 자격: 신청·활동 중이고 동시 배정 상한 미만 */
export function isReviewerAvailable(state: BlindReviewerState, activeCount: number): boolean {
  return state.optedIn && !state.isPaused && activeCount < state.maxActive;
}

export interface ExistingReviewPair {
  songId: string;
  reviewerId: string;
  /** 만료 후 대기 시간이 지나, 다른 후보가 없으면 다시 배정해도 되는 이력 */
  retryable?: boolean;
}

export interface PlannedAssignment {
  songId: string;
  reviewerId: string;
  dueAt: string;
  /** true 면 새 행이 아니라 만료된 기존 행을 되살린다 */
  retry?: boolean;
}

export interface BlindReviewerPoolItem {
  userId: string;
  state: BlindReviewerState;
  /** 현재 진행 중(assigned/in_progress)인 배정 수 */
  activeCount: number;
}

export interface BlindSongPoolItem {
  songId: string;
  ownerId: string;
  createdAt: string;
  /** 곡 정원에 차 있는 수: assigned + in_progress + submitted */
  load: number;
}

/**
 * 블라인드 자동 배정 계획 — DB 쓰기 없이 "누가 어느 곡을 받을지"만 계산한다.
 *  · 오래된 곡 순(먼저 올린 곡 먼저) — 새 곡이 계속 들어와도 4/5 에서 멈춘 옛 곡이 밀리지 않는다
 *  · 평가자는 마지막 배정 시각이 오래된 순(없으면 최우선) → 진행 중 곡 수 적은 순 → id 순
 *  · 본인 곡 제외, 이미 평가(또는 만료·건너뜀)한 곡 제외, 진행 중 곡 수 < max_active, 곡 정원 5명
 */
export function planBlindAssignments(input: {
  songs: BlindSongPoolItem[];
  reviewers: BlindReviewerPoolItem[];
  /** 이 후보 곡들에 이미 있는 blind_reviews (상태 무관) — 중복 배정 방지 */
  existing: ExistingReviewPair[];
  now: TimeInput;
  quorum?: number;
  dueHours?: number;
}): PlannedAssignment[] {
  const nowMs = toMs(input.now);
  const quorum = input.quorum ?? BLIND_QUORUM;
  const dueAt = new Date(nowMs + (input.dueHours ?? BLIND_DUE_HOURS) * HOUR_MS).toISOString();
  const pairs = new Set(input.existing.map((p) => `${p.songId}|${p.reviewerId}`));
  const retryable = new Set(input.existing.filter((p) => p.retryable).map((p) => `${p.songId}|${p.reviewerId}`));
  const songLoad = new Map<string, number>(input.songs.map((s) => [s.songId, s.load]));

  const pool = input.reviewers.map((r) => ({
    userId: r.userId,
    activeCount: r.activeCount,
    maxActive: r.state.maxActive,
    eligible: r.state.optedIn && !r.state.isPaused,
    lastAssignedMs: r.state.lastAssignedAt ? Date.parse(r.state.lastAssignedAt) : Number.NEGATIVE_INFINITY,
  }));

  const order = [...input.songs].sort((a, b) => {
    const created = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (created !== 0) return created;
    return a.songId.localeCompare(b.songId);
  });

  const plan: PlannedAssignment[] = [];
  for (const song of order) {
    let load = songLoad.get(song.songId) ?? 0;
    let retry = false; // 새 후보가 없을 때만 만료 이력자를 다시 본다
    while (load < quorum) {
      let pick: (typeof pool)[number] | null = null;
      for (const r of pool) {
        if (!r.eligible || r.activeCount >= r.maxActive) continue;
        if (r.userId === song.ownerId) continue;
        const key = `${song.songId}|${r.userId}`;
        if (retry ? !retryable.has(key) : pairs.has(key)) continue;
        if (pick === null) {
          pick = r;
          continue;
        }
        if (r.lastAssignedMs !== pick.lastAssignedMs) {
          if (r.lastAssignedMs < pick.lastAssignedMs) pick = r;
          continue;
        }
        if (r.activeCount !== pick.activeCount) {
          if (r.activeCount < pick.activeCount) pick = r;
          continue;
        }
        if (r.userId < pick.userId) pick = r;
      }
      if (!pick) {
        if (retry) break;
        retry = true;
        continue;
      }
      plan.push({ songId: song.songId, reviewerId: pick.userId, dueAt, ...(retry ? { retry } : {}) });
      pairs.add(`${song.songId}|${pick.userId}`);
      retryable.delete(`${song.songId}|${pick.userId}`);
      pick.activeCount += 1;
      pick.lastAssignedMs = nowMs;
      load += 1;
      songLoad.set(song.songId, load);
    }
  }
  return plan;
}

/* ------------------------------------------------------------------ */
/* 3차 전문가 자동 배정                                                  */
/* ------------------------------------------------------------------ */

export interface ExpertPoolItem {
  userId: string;
  /** 현재 진행 중(assigned)인 전문가 배정 수 */
  activeCount: number;
  lastAssignedAt: string | null;
}

export interface ExpertSongPoolItem {
  songId: string;
  ownerId: string;
  createdAt?: string;
  /** 제출 완료된 전문가 수 */
  submittedCount: number;
  /** 현재 배정 중(assigned, 만료 전)인 전문가 수 */
  activeAssignedCount: number;
}

export interface PlannedExpertAssignment {
  songId: string;
  expertId: string;
  dueAt: string;
  retry?: boolean;
}

/**
 * 전문가 자동 배정 계획 — 곡마다 제출 + 진행 중 배정이 정원 3명이 될 때까지 채운다.
 *  · 본인 곡 제외
 *  · 그 곡에 배정 이력이 있는 전문가는 제외 — 단, 새 후보가 없으면 만료 24시간 뒤 다시 배정한다
 *  · 전문가 1인 동시 상한 10곡
 *  · 전문가는 진행 중 배정이 적은 순 → 마지막 배정이 오래된 순 → id 순
 */
export function planExpertAssignments(input: {
  songs: ExpertSongPoolItem[];
  experts: ExpertPoolItem[];
  existing: ExistingReviewPair[];
  now: TimeInput;
  quorum?: number;
  dueHours?: number;
  maxActive?: number;
}): PlannedExpertAssignment[] {
  const nowMs = toMs(input.now);
  const quorum = input.quorum ?? EXPERT_QUORUM;
  const dueAt = new Date(nowMs + (input.dueHours ?? EXPERT_DUE_HOURS) * HOUR_MS).toISOString();
  const pairs = new Set(input.existing.map((p) => `${p.songId}|${p.reviewerId}`));
  const retryable = new Set(input.existing.filter((p) => p.retryable).map((p) => `${p.songId}|${p.reviewerId}`));
  const maxActive = input.maxActive ?? MAX_ACTIVE_EXPERT_PER_USER;

  const pool = input.experts.map((e) => ({
    userId: e.userId,
    activeCount: e.activeCount,
    lastAssignedMs: e.lastAssignedAt ? Date.parse(e.lastAssignedAt) : Number.NEGATIVE_INFINITY,
  }));

  const filled = new Map<string, number>(
    input.songs.map((s) => [s.songId, s.submittedCount + s.activeAssignedCount]),
  );
  const order = [...input.songs].sort((a, b) => {
    const diff = (filled.get(a.songId) ?? 0) - (filled.get(b.songId) ?? 0);
    if (diff !== 0) return diff;
    const created = Date.parse(a.createdAt ?? "") - Date.parse(b.createdAt ?? "");
    if (!Number.isNaN(created) && created !== 0) return created;
    return a.songId.localeCompare(b.songId);
  });

  const plan: PlannedExpertAssignment[] = [];
  for (const song of order) {
    let have = filled.get(song.songId) ?? 0;
    let retry = false;
    while (have < quorum) {
      let pick: (typeof pool)[number] | null = null;
      for (const e of pool) {
        if (e.userId === song.ownerId || e.activeCount >= maxActive) continue;
        const key = `${song.songId}|${e.userId}`;
        if (retry ? !retryable.has(key) : pairs.has(key)) continue;
        if (pick === null) {
          pick = e;
          continue;
        }
        if (e.activeCount !== pick.activeCount) {
          if (e.activeCount < pick.activeCount) pick = e;
          continue;
        }
        if (e.lastAssignedMs !== pick.lastAssignedMs) {
          if (e.lastAssignedMs < pick.lastAssignedMs) pick = e;
          continue;
        }
        if (e.userId < pick.userId) pick = e;
      }
      if (!pick) {
        if (retry) break;
        retry = true;
        continue;
      }
      plan.push({ songId: song.songId, expertId: pick.userId, dueAt, ...(retry ? { retry } : {}) });
      pairs.add(`${song.songId}|${pick.userId}`);
      retryable.delete(`${song.songId}|${pick.userId}`);
      pick.activeCount += 1;
      pick.lastAssignedMs = nowMs;
      have += 1;
      filled.set(song.songId, have);
    }
  }
  return plan;
}

export interface ExpertWaitingItem {
  songId: string;
  title?: string;
  /** 현재 제출 + 진행 중 배정 */
  have: number;
  need: number;
}

/** 배정 후에도 정원이 안 찬 곡 — "대기 상태 정직 표시"용 */
export function expertWaitingList(
  songs: Array<ExpertSongPoolItem & { title?: string }>,
  planned: Array<{ songId: string }>,
  quorum: number = EXPERT_QUORUM,
): ExpertWaitingItem[] {
  const extra = new Map<string, number>();
  for (const p of planned) extra.set(p.songId, (extra.get(p.songId) ?? 0) + 1);
  const out: ExpertWaitingItem[] = [];
  for (const s of songs) {
    const have = s.submittedCount + s.activeAssignedCount + (extra.get(s.songId) ?? 0);
    if (have < quorum) out.push({ songId: s.songId, title: s.title, have, need: quorum - have });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 데모(임시) 청음 점수 판별 — 심사 배정 대상에서 제외                    */
/* ------------------------------------------------------------------ */

/**
 * 1차 AI 청음 detail 이 데모/미설정 임시 점수인지 판별한다.
 * · engine = "demo-fallback" (song-service.demoAnalyzeScore)
 * · demo = true (이전 데모 레코드)
 * 이런 점수는 실제 청음이 아니므로 2차 블라인드 배정·차순위 등록에 넣지 않는다.
 */
export function isDemoFallbackDetail(detail: unknown): boolean {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return false;
  const d = detail as Record<string, unknown>;
  return d.engine === "demo-fallback" || d.demo === true || d.engine === "demo" || d.fallback === true;
}

/** songs 행의 ai_detail 이 데모 점수인지(문자열로 저장된 경우도 포함) */
export function isDemoFallbackSongRow(row: { ai_detail?: unknown } | null | undefined): boolean {
  const d = row?.ai_detail;
  if (typeof d === "string") {
    try {
      return isDemoFallbackDetail(JSON.parse(d));
    } catch {
      return false;
    }
  }
  return isDemoFallbackDetail(d);
}

/** 배정 가능한 점수인지 — 0~100 범위 밖이면 배정 대상에서 뺀다(점수가 없으면 기존처럼 허용) */
export function isAssignableAiScore(aiScore: unknown): boolean {
  if (aiScore === null || aiScore === undefined || aiScore === "") return true;
  const n = Number(aiScore);
  return Number.isFinite(n) && n >= 0 && n <= 100;
}
