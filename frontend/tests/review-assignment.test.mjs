// 블라인드·전문가 자동 배정 · 72시간 기한 · 연속 2회 자동 휴식 · 공정 순환 단위 시험
// 실행: node --test tests/review-assignment.test.mjs  (Node 22.6+ 타입 스트리핑으로 .ts 직접 import)
import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_PAUSE_EXPIRY_COUNT,
  BLIND_DUE_HOURS,
  BLIND_QUORUM,
  EXPERT_DUE_HOURS,
  EXPERT_QUORUM,
  HOUR_MS,
  MAX_ACTIVE_BLIND_PER_USER,
  REMIND_BEFORE_HOURS,
  applyBlindReviewerEvent,
  computeDueAt,
  defaultBlindReviewerState,
  expertWaitingList,
  formatRemaining,
  isDueExpired,
  isReminderDue,
  isReviewerAvailable,
  planBlindAssignments,
  planExpertAssignments,
} from "../src/lib/review-assignment.ts";

const NOW = "2026-12-27T02:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const iso = (ms) => new Date(ms).toISOString();

const reviewer = (userId, extra = {}) => ({
  userId,
  state: { ...defaultBlindReviewerState(), optedIn: true, ...(extra.state ?? {}) },
  activeCount: extra.activeCount ?? 0,
});

test("상수 — 72시간 기한 · 동시 3곡 · 24시간 전 리마인드 · 연속 2회 자동 휴식 · 정원 5/3", () => {
  assert.equal(BLIND_DUE_HOURS, 72);
  assert.equal(EXPERT_DUE_HOURS, 72);
  assert.equal(MAX_ACTIVE_BLIND_PER_USER, 3);
  assert.equal(REMIND_BEFORE_HOURS, 24);
  assert.equal(AUTO_PAUSE_EXPIRY_COUNT, 2);
  assert.equal(BLIND_QUORUM, 5);
  assert.equal(EXPERT_QUORUM, 3);
});

test("computeDueAt — 지금 + 72시간, 일괄 배정된 dueAt 과 같은 값", () => {
  assert.equal(computeDueAt(NOW, BLIND_DUE_HOURS), iso(NOW_MS + 72 * HOUR_MS));
  assert.equal(computeDueAt(new Date(NOW), EXPERT_DUE_HOURS), "2026-12-30T02:00:00.000Z");
});

test("72시간 만료 경계 — 71:59:59 는 살아 있고, 정확히 72:00:00 부터 만료", () => {
  const due = computeDueAt(NOW, 72);
  assert.equal(isDueExpired(due, NOW_MS + 72 * HOUR_MS - 1000), false);
  assert.equal(isDueExpired(due, NOW_MS + 72 * HOUR_MS - 1), false);
  assert.equal(isDueExpired(due, NOW_MS + 72 * HOUR_MS), true);
  assert.equal(isDueExpired(due, NOW_MS + 73 * HOUR_MS), true);
  assert.equal(isDueExpired(null, NOW), false);
});

test("formatRemaining — 카드 표시 문구(예: 2일 14시간 남음)", () => {
  const fromNow = (h, m = 0) => iso(NOW_MS + h * HOUR_MS + m * 60_000);
  assert.equal(formatRemaining(fromNow(62), NOW), "2일 14시간 남음");
  assert.equal(formatRemaining(fromNow(5, 12), NOW), "5시간 12분 남음");
  assert.equal(formatRemaining(fromNow(0, 45), NOW), "45분 남음");
  assert.equal(formatRemaining(fromNow(0, 0) , NOW), "기한 초과");
  assert.equal(formatRemaining(iso(NOW_MS - 1), NOW), "기한 초과");
  assert.equal(formatRemaining(null, NOW), "");
});

test("D-1 리마인드 창 — 만료 전이고 남은 시간이 24시간 이하일 때만", () => {
  const due = computeDueAt(NOW, 72); // 72시간 뒤
  assert.equal(isReminderDue(due, NOW), false); // 아직 72시간 남음
  assert.equal(isReminderDue(due, NOW_MS + 48 * HOUR_MS - 1), false); // 24시간 + 1ms 남음
  assert.equal(isReminderDue(due, NOW_MS + 48 * HOUR_MS), true); // 정확히 24시간 전
  assert.equal(isReminderDue(due, NOW_MS + 60 * HOUR_MS), true); // 12시간 전
  assert.equal(isReminderDue(due, NOW_MS + 72 * HOUR_MS), false); // 이미 만료
});

test("신청 → 활동 → 잠시 쉬기 → 다시 활동 상태 전이", () => {
  let s = defaultBlindReviewerState();
  assert.equal(s.optedIn, false);
  assert.equal(isReviewerAvailable(s, 0), false, "미신청자는 배정 대상이 아니다");

  s = applyBlindReviewerEvent(s, { type: "opt_in" });
  assert.equal(s.optedIn, true);
  assert.equal(s.isPaused, false);
  assert.equal(s.maxActive, 3);
  assert.equal(isReviewerAvailable(s, 0), true);

  s = applyBlindReviewerEvent(s, { type: "pause" });
  assert.equal(s.isPaused, true);
  assert.equal(s.pauseReason, "manual");
  assert.equal(isReviewerAvailable(s, 0), false, "휴식 중에는 새 배정에서 빠진다");

  s = applyBlindReviewerEvent(s, { type: "resume" });
  assert.equal(s.isPaused, false);
  assert.equal(s.pauseReason, null);
  assert.equal(isReviewerAvailable(s, 0), true);

  // 미신청 상태의 pause 는 아무 일도 하지 않는다
  const untouched = applyBlindReviewerEvent(defaultBlindReviewerState(), { type: "pause" });
  assert.equal(untouched.isPaused, false);
});

test("연속 2회 기한 초과(만료) → 자동 휴식(auto_expired_2), 다시 활동하면 초기화", () => {
  let s = applyBlindReviewerEvent(defaultBlindReviewerState(), { type: "opt_in" });

  s = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(s.consecutiveExpiries, 1);
  assert.equal(s.isPaused, false, "1회 만료만으로는 휴식이 아니다");

  s = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(s.consecutiveExpiries, 2);
  assert.equal(s.isPaused, true);
  assert.equal(s.pauseReason, "auto_expired_2");

  // 휴식 중에는 추가 만료를 세지 않는다
  const stillPaused = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(stillPaused.consecutiveExpiries, 2);
  assert.equal(stillPaused.pauseReason, "auto_expired_2");

  // 원클릭 복귀 → 연속 만료 횟수 초기화
  s = applyBlindReviewerEvent(s, { type: "resume" });
  assert.equal(s.isPaused, false);
  assert.equal(s.pauseReason, null);
  assert.equal(s.consecutiveExpiries, 0);
  const afterResume = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(afterResume.isPaused, false, "복귀 후 1회 만료는 다시 휴식이 아니다");
  assert.equal(afterResume.consecutiveExpiries, 1);
});

test("정상 완료(submitted)는 연속 만료 횟수를 초기화한다", () => {
  let s = applyBlindReviewerEvent(defaultBlindReviewerState(), { type: "opt_in" });
  s = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(s.consecutiveExpiries, 1);
  s = applyBlindReviewerEvent(s, { type: "submitted" });
  assert.equal(s.consecutiveExpiries, 0);
  s = applyBlindReviewerEvent(s, { type: "expired" });
  assert.equal(s.consecutiveExpiries, 1);
  assert.equal(s.isPaused, false, "완료로 초기화되어 다음 만료 1회로는 휴식되지 않는다");
});

test("동시 배정 상한 3곡 — 진행 중 3곡이면 4번째 곡은 배정하지 않는다", () => {
  const songs = [1, 2, 3, 4].map((n) => ({
    songId: `song-${n}`,
    ownerId: "owner-x",
    createdAt: iso(NOW_MS - (10 - n) * 1000), // song-1 이 가장 오래됐다
    load: 0,
  }));
  const plan = planBlindAssignments({
    songs,
    reviewers: [reviewer("rev-a")],
    existing: [],
    now: NOW,
  });
  assert.equal(plan.length, 3);
  assert.deepEqual(
    plan.map((p) => p.songId),
    ["song-1", "song-2", "song-3"], // 오래된 곡부터
  );
  assert.ok(plan.every((p) => p.dueAt === iso(NOW_MS + 72 * HOUR_MS)));

  // 이미 진행 중 2곡 + 새로 1곡 = 3곡 상한
  const plan2 = planBlindAssignments({
    songs: songs.slice(0, 2),
    reviewers: [reviewer("rev-a", { activeCount: 2 })],
    existing: [],
    now: NOW,
  });
  assert.equal(plan2.length, 1);
});

test("본인 곡 제외 · 중복 평가 제외 · 곡당 정원 5명", () => {
  const songs = [{ songId: "s1", ownerId: "rev-owner", createdAt: NOW, load: 0 }];
  const reviewers = [
    reviewer("rev-owner"), // 본인 → 제외
    reviewer("rev-dup", { state: { lastAssignedAt: iso(NOW_MS - 10 * HOUR_MS) } }), // 이미 만료된 이력 → 제외
    reviewer("rev-1"),
    reviewer("rev-2"),
    reviewer("rev-3"),
    reviewer("rev-4"),
    reviewer("rev-5"),
    reviewer("rev-6"),
    reviewer("rev-paused", { state: { isPaused: true, pauseReason: "manual" } }),
    reviewer("rev-not-opted", { state: { optedIn: false } }),
  ];
  const existing = [{ songId: "s1", reviewerId: "rev-dup" }];

  const plan = planBlindAssignments({ songs, reviewers, existing, now: NOW });
  assert.equal(plan.length, 5, "곡당 블라인드 정원은 5명");
  const ids = plan.map((p) => p.reviewerId);
  assert.ok(!ids.includes("rev-owner"), "본인 곡은 제외");
  assert.ok(!ids.includes("rev-dup"), "이미 평가(만료·건너뜀 포함) 이력이 있는 곡은 제외");
  assert.ok(!ids.includes("rev-paused"), "휴식 중 평가단 제외");
  assert.ok(!ids.includes("rev-not-opted"), "미신청자 제외");
  assert.equal(new Set(ids).size, 5, "같은 곡에 같은 평가자가 두 번 들어가지 않는다");
});

test("정원이 이미 찬 곡(load 5)은 건너뛰고, 덜 찬 오래된 곡을 먼저 채운다", () => {
  const songs = [
    { songId: "s-old-full", ownerId: "o", createdAt: iso(NOW_MS - 9000), load: 5 },
    { songId: "s-new-1", ownerId: "o", createdAt: iso(NOW_MS - 1000), load: 3 },
    { songId: "s-old-2", ownerId: "o", createdAt: iso(NOW_MS - 5000), load: 3 },
  ];
  const plan = planBlindAssignments({
    songs,
    reviewers: [reviewer("a"), reviewer("b"), reviewer("c"), reviewer("d"), reviewer("e")],
    existing: [],
    now: NOW,
  });
  // s-old-full 은 정원 5 → 제외. s-old-2 가 s-new-1 보다 먼저 2명, s-new-1 도 2명
  assert.ok(!plan.some((p) => p.songId === "s-old-full"));
  assert.equal(plan.filter((p) => p.songId === "s-old-2").length, 2);
  assert.equal(plan.filter((p) => p.songId === "s-new-1").length, 2);
  assert.equal(plan.length, 4);
});

test("공정 순환 — 마지막 배정이 오래된 평가단부터, 배정 후에는 맨 뒤로 돈다", () => {
  const songs = [
    { songId: "s1", ownerId: "o", createdAt: iso(NOW_MS - 2000), load: 0 },
    { songId: "s2", ownerId: "o", createdAt: iso(NOW_MS - 1000), load: 0 },
  ];
  const reviewers = [
    reviewer("rev-recent", { state: { lastAssignedAt: iso(NOW_MS - 1 * HOUR_MS) } }),
    reviewer("rev-old", { state: { lastAssignedAt: iso(NOW_MS - 50 * HOUR_MS) } }),
    reviewer("rev-never"),
  ];
  const plan = planBlindAssignments({ songs, reviewers, existing: [], now: NOW });

  // 첫 픽: 한 번도 배정되지 않은 rev-never → 두 번째: 가장 오래전에 배정된 rev-old → 세 번째: rev-recent
  assert.deepEqual(
    plan.slice(0, 3).map((p) => p.reviewerId),
    ["rev-never", "rev-old", "rev-recent"],
  );
  // 평가단 3명 × 곡당 1회(중복 평가 금지) = 2곡 × 3명 = 6건, 세 사람에게 2곡씩 공평하게 나뉜다
  // (정원 5명을 채우려면 평가단이 5명 이상이어야 한다)
  assert.equal(plan.length, 6);
  const perReviewer = {};
  for (const p of plan) perReviewer[p.reviewerId] = (perReviewer[p.reviewerId] ?? 0) + 1;
  assert.deepEqual(perReviewer, { "rev-never": 2, "rev-old": 2, "rev-recent": 2 });
});

test("공정 순환(상한 3에서 막힐 때) — 2곡·평가단 3명이면 6건, 각 2곡씩", () => {
  const songs = [
    { songId: "s1", ownerId: "o", createdAt: iso(NOW_MS - 2000), load: 0 },
    { songId: "s2", ownerId: "o", createdAt: iso(NOW_MS - 1000), load: 0 },
  ];
  const plan = planBlindAssignments({
    songs,
    reviewers: [reviewer("a"), reviewer("b"), reviewer("c")],
    existing: [],
    now: NOW,
  });
  assert.equal(plan.length, 6);
  const per = {};
  for (const p of plan) per[p.reviewerId] = (per[p.reviewerId] ?? 0) + 1;
  assert.deepEqual(per, { a: 2, b: 2, c: 2 });
  // 같은 곡에 같은 평가자가 중복되지 않는다
  assert.equal(new Set(plan.map((p) => `${p.songId}|${p.reviewerId}`)).size, plan.length);
});

test("전문가 배정 — 정원 3명, 본인 곡·이미 배정된 전문가 제외, 빈자리만 채움", () => {
  const songs = [
    { songId: "g1", ownerId: "owner1", submittedCount: 1, activeAssignedCount: 1, createdAt: NOW }, // 1자리 남음
    { songId: "g2", ownerId: "owner2", submittedCount: 0, activeAssignedCount: 0, createdAt: NOW }, // 3자리 남음
  ];
  const experts = [
    { userId: "owner1", activeCount: 0, lastAssignedAt: null }, // g1 본인 → 제외
    { userId: "exp-expired", activeCount: 0, lastAssignedAt: null }, // g1 에 만료 이력 → 제외
    { userId: "exp-a", activeCount: 0, lastAssignedAt: null },
    { userId: "exp-b", activeCount: 1, lastAssignedAt: iso(NOW_MS - 5 * HOUR_MS) },
    { userId: "exp-c", activeCount: 0, lastAssignedAt: iso(NOW_MS - 10 * HOUR_MS) },
  ];
  const existing = [{ songId: "g1", reviewerId: "exp-expired" }];
  const plan = planExpertAssignments({ songs, experts, existing, now: NOW });

  assert.equal(plan.length, 4, "g1 1자리 + g2 3자리");
  const g1 = plan.filter((p) => p.songId === "g1");
  const g2 = plan.filter((p) => p.songId === "g2");
  assert.equal(g1.length, 1);
  assert.ok(["exp-a", "exp-c"].includes(g1[0].expertId)); // 진행 중 0 · 배정 이력 없는 사람
  assert.equal(g2.length, 3);
  assert.ok(g2.some((p) => p.expertId === "exp-a"), "덜 찬 곡(g2 0/3)을 먼저 채운다");
  assert.ok(!g1.some((p) => p.expertId === "owner1"), "본인 곡 제외");
  assert.ok(!g1.some((p) => p.expertId === "exp-expired"), "만료 이력이 있는 전문가는 같은 곡에 다시 배정하지 않는다");
  assert.ok(plan.every((p) => p.dueAt === iso(NOW_MS + 72 * HOUR_MS)));
  // 같은 곡에 같은 전문가 중복 없음
  assert.equal(new Set(plan.map((p) => `${p.songId}|${p.expertId}`)).size, plan.length);

  // 진행 중 배정이 적은 전문가를 우선한다 (바쁜 전문가 active 2 vs 한가한 전문가 active 0)
  const solo = planExpertAssignments({
    songs: [{ songId: "g3", ownerId: "owner-z", submittedCount: 2, activeAssignedCount: 0 }],
    experts: [
      { userId: "exp-busy", activeCount: 2, lastAssignedAt: iso(NOW_MS - 20 * HOUR_MS) },
      { userId: "exp-idle", activeCount: 0, lastAssignedAt: iso(NOW_MS - 1 * HOUR_MS) },
    ],
    existing: [],
    now: NOW,
  });
  assert.deepEqual(solo.map((p) => p.expertId), ["exp-idle"]);
});

test("전문가 대기 목록 — 정원이 안 찬 곡을 have/need 로 정직하게 표시", () => {
  const songs = [
    { songId: "g1", ownerId: "o", submittedCount: 1, activeAssignedCount: 0, title: "한 곡" },
    { songId: "g2", ownerId: "o", submittedCount: 3, activeAssignedCount: 0, title: "다 찬 곡" },
  ];
  const waiting = expertWaitingList(songs, [{ songId: "g1" }]);
  assert.deepEqual(waiting, [{ songId: "g1", title: "한 곡", have: 2, need: 1 }]);
  // 아무도 배정하지 못하면 have 1/3 → need 2
  const waiting0 = expertWaitingList(songs, []);
  assert.deepEqual(waiting0, [{ songId: "g1", title: "한 곡", have: 1, need: 2 }]);
});

test("새 곡이 계속 들어와도 4/5 에서 멈춘 오래된 곡이 먼저 채워진다", () => {
  const songs = [
    { songId: "new-1", ownerId: "o", createdAt: iso(NOW_MS - 3000), load: 0 },
    { songId: "new-2", ownerId: "o", createdAt: iso(NOW_MS - 2000), load: 0 },
    { songId: "new-3", ownerId: "o", createdAt: iso(NOW_MS - 1000), load: 0 },
    { songId: "old", ownerId: "o", createdAt: iso(NOW_MS - 90 * HOUR_MS), load: 4 },
  ];
  const plan = planBlindAssignments({ songs, reviewers: [reviewer("a")], existing: [], now: NOW });
  assert.deepEqual(plan.map((p) => p.songId), ["old", "new-1", "new-2"]);
});

test("만료 이력자 재기회 — 새 후보가 있으면 새 후보, 없을 때만 retryable 을 되살린다", () => {
  const songs = [{ songId: "s1", ownerId: "o", createdAt: NOW, load: 4 }];
  const existing = [
    { songId: "s1", reviewerId: "expired-old", retryable: true },
    { songId: "s1", reviewerId: "skipped", retryable: false },
  ];
  const withFresh = planBlindAssignments({ songs, reviewers: [reviewer("expired-old"), reviewer("fresh")], existing, now: NOW });
  assert.deepEqual(withFresh.map((p) => [p.reviewerId, p.retry]), [["fresh", undefined]]);
  const noFresh = planBlindAssignments({ songs, reviewers: [reviewer("expired-old"), reviewer("skipped")], existing, now: NOW });
  assert.deepEqual(noFresh.map((p) => [p.reviewerId, p.retry]), [["expired-old", true]]);
});

test("전문가 — 1인 동시 10곡 상한 · 만료 이력자 재기회", () => {
  const songs = Array.from({ length: 25 }, (_, i) => ({
    songId: `g${i}`, ownerId: "o", submittedCount: 0, activeAssignedCount: 0, createdAt: iso(NOW_MS + i),
  }));
  const experts = [{ userId: "x", activeCount: 0, lastAssignedAt: null }];
  assert.equal(planExpertAssignments({ songs, experts, existing: [], now: NOW }).length, 10);
  const one = planExpertAssignments({
    songs: songs.slice(0, 1), experts, existing: [{ songId: "g0", reviewerId: "x", retryable: true }], now: NOW,
  });
  assert.deepEqual(one.map((p) => [p.expertId, p.retry]), [["x", true]]);
});
