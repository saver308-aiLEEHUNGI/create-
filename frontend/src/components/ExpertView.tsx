"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Empty, Meter, SectionTitle, SliderRow, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  EXPERT_LISTEN_RULE_TEXT,
  formatListenClock,
  resolveExpertMinListenSeconds,
} from "@/lib/expert-listen";
import { EXPERT_DUE_HOURS, EXPERT_QUORUM, formatRemaining, isDueExpired } from "@/lib/review-assignment";
import Link from "next/link";

interface QueueItem {
  songId: string;
  title: string;
  genre: string;
  blindScore: number | null;
  topPct: number | null;
  aiScore: number | null;
  artist?: string;
  audioUrl?: string | null;
  dueAt: string | null;
  remindedAt?: string | null;
  assignmentId?: string;
  /** 곡 길이(초) */
  durationSec?: number | null;
  /** 곡 길이 80% 기준 최소 청취 시간(초) — 서버가 계산해 내려준다 */
  minListenSeconds?: number | null;
  listenRule?: string;
}

interface WaitingItem {
  songId: string;
  title?: string;
  have: number;
  need: number;
}

interface QueueResponse {
  queue: QueueItem[];
  waiting?: WaitingItem[];
  role: string;
  monthlyCap: number;
  demo: boolean;
}

const CRITERIA = [
  { key: "mix", label: "믹스·마스터링 완성도", hint: "밸런스·음압·공간" },
  { key: "musicality", label: "음악성", hint: "멜로디·화성·구성" },
  { key: "originality", label: "독창성", hint: "차별화·참신함" },
  { key: "market", label: "시장 적합성", hint: "매장·스트리밍 적합도" },
] as const;

/** 화면 표시용 곡 길이 */
function durationText(durationSec?: number | null): string {
  if (!durationSec) return "길이 미상";
  const t = Math.floor(durationSec);
  return `${Math.floor(t / 60)}분 ${t % 60}초`;
}

export function ExpertView() {
  const { user, openLogin } = useSession();
  const [data, setData] = useState<QueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({ mix: 7, musicality: 7, originality: 7, market: 7 });
  const [recommendation, setRecommendation] = useState<"PREMIUM" | "SELECTED" | "REWORK">("SELECTED");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const nowMs = Date.now() + tick * 0;
  /** 실제 재생으로 누적된 청취 초 (음소거·구간 점프·탭 이탈 제외) */
  const [listened, setListened] = useState(0);
  const [listenMode, setListenMode] = useState<"real" | "sim">("real");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastPosRef = useRef<number | null>(null);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    apiFetch<QueueResponse>("/api/expert/reviews")
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user]);

  // 남은 시간 표시 갱신 (30초마다)
  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // 탭을 벗어난 시간은 청취 시간에서 제외한다
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) lastPosRef.current = null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  function pick(item: QueueItem) {
    setSelected(item);
    setListened(0);
    setListenMode("real");
    lastPosRef.current = null;
    setMessage(null);
    setError(null);
  }

  /** audio timeupdate: 실제 재생된 구간만 누적 (음소거·구간 점프·탭 이탈 제외) */
  function handleTimeUpdate() {
    const audio = audioRef.current;
    if (!audio) return;
    const pos = audio.currentTime;
    if (audio.paused || audio.muted) {
      lastPosRef.current = pos;
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      lastPosRef.current = null;
      return;
    }
    const last = lastPosRef.current;
    lastPosRef.current = pos;
    if (last === null) return;
    const delta = pos - last;
    // 구간 점프(스킵)·역방향 이동·탐색은 누적하지 않는다
    if (delta <= 0 || delta > 1.5) return;
    setListened((v) => Math.round((v + delta) * 10) / 10);
  }

  const selectedMin = selected
    ? (selected.minListenSeconds ?? resolveExpertMinListenSeconds(selected.durationSec ?? null))
    : 0;
  const selectedRule = selected ? (selected.listenRule ?? EXPERT_LISTEN_RULE_TEXT) : "";
  const certified = Boolean(selected) && listened >= selectedMin;
  const remaining = Math.max(0, Math.ceil(selectedMin - listened));
  const isDemoAudio = Boolean(selected) && (data?.demo || !selected?.audioUrl);

  function simulateListen() {
    if (!selected) return;
    setListenMode("sim");
    setListened(selectedMin);
    lastPosRef.current = null;
  }

  const submit = async () => {
    if (!selected) return;
    if (!certified) {
      setError(`최소 ${selectedMin}초(${formatListenClock(selectedMin)}) 이상 실제 청취해야 제출할 수 있습니다. (현재 ${Math.floor(listened)}초)`);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const audioDuration = audioRef.current?.duration;
      const measured = Number.isFinite(audioDuration) && audioDuration ? Math.round(audioDuration as number) : undefined;
      const res = await apiFetch<{ ok: boolean; expertScore?: number; minListenSeconds?: number }>("/api/expert/reviews", {
        method: "POST",
        body: JSON.stringify({
          songId: selected.songId,
          scores,
          recommendation,
          comment: comment || undefined,
          listenedSeconds: Math.round(listened),
          durationSec: selected.durationSec ?? measured,
        }),
      });
      setMessage(
        `심사 제출 완료${res.expertScore ? ` · 환산 ${res.expertScore}점` : ""}. 최소 ${res.minListenSeconds ?? selectedMin}초 청취 인증(${selectedRule})이 함께 기록되었습니다. 3인이 모이면 등급이 확정됩니다.`,
      );
      setData((prev) => (prev ? { ...prev, queue: prev.queue.filter((q) => q.songId !== selected.songId) } : prev));
      setSelected(null);
      setComment("");
      setListened(0);
      lastPosRef.current = null;
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3" data-expert-public>
        <Card>
          <SectionTitle title="🎓 전문가 콘솔 · 3차 정밀 심사" right="전문가 3인 교차" />
          <p className="mt-1.5 text-[0.8rem] leading-relaxed text-muted">
            AI·블라인드를 통과한 상위 곡을 전문가 3인이 교차 심사해요. 전문가 심사위원 계정으로 로그인하면 배정 곡이 열립니다.
          </p>
          <button
            type="button"
            className="btn mt-2 w-full sm:w-auto"
            onClick={() => openLogin("전문가 심사위원 계정으로 로그인하면 배정 곡과 채점 화면이 열립니다")}
            data-expert-login
          >
            🔑 전문가 로그인
          </button>
        </Card>

        {/* 예시 미리보기 — 실제 심사 화면 구조를 그대로 보여 주고, 제출은 로그인 안내 */}
        <Card data-expert-example>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <b className="truncate text-[0.88rem]">빛나는 순간</b>
                <Tag tone="off">예시</Tag>
                <Tag tone="sel">3차</Tag>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-[0.68rem] text-muted">
                <span>발라드</span>
                <span>AI 92</span>
                <span>블라인드 88</span>
                <span>상위 5%</span>
                <span>3분 20초</span>
              </div>
            </div>
          </div>
        </Card>

        <Card data-expert-example-review>
          <SectionTitle title="✍️ 심사 · 빛나는 순간 (예시)" right="항목별 1~10점" />
          <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2 text-[0.72rem] text-muted">
            🎧 로그인하면 배정 곡의 원본을 들으며 실제 청취 시간(곡 길이 {EXPERT_LISTEN_RULE_TEXT})이 인증됩니다.
          </div>
          <div className="mt-2 flex flex-col gap-2.5">
            {CRITERIA.map((c) => (
              <SliderRow
                key={c.key}
                label={c.label}
                hint={c.hint}
                value={scores[c.key]}
                min={1}
                max={10}
                step={1}
                defaultValue={7}
                onChange={(v) => setScores((prev) => ({ ...prev, [c.key]: v }))}
                format={(v) => `${v} / 10`}
              />
            ))}
            <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
              등급 추천
              <select className="field" value={recommendation} onChange={(e) => setRecommendation(e.target.value as typeof recommendation)}>
                <option value="PREMIUM">PREMIUM (전문가·시장 적합)</option>
                <option value="SELECTED">SELECTED (차트 반영)</option>
                <option value="REWORK">REWORK (보완 권장)</option>
              </select>
            </label>
            <textarea
              className="field min-h-[70px]"
              placeholder="정밀 심사 의견 (창작자에게 전달됩니다)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={2000}
            />
            <button
              type="button"
              className="btn w-full"
              onClick={() => openLogin("로그인하고 청취 인증 후 심사를 제출해 보세요")}
              data-expert-example-submit
            >
              심사 제출 (로그인 후)
            </button>
          </div>
        </Card>

        <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5 text-[0.74rem] leading-relaxed text-muted">
          <summary className="cursor-pointer text-[0.8rem] font-black text-ink">ℹ️ 심사 기준 · 청취 규칙 · 기한</summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>항목별 1~10점 → 믹스 30% · 음악성 30% · 독창성 20% · 시장성 20% 가중 합산</li>
            <li>🎧 최소 청취 기준 — {EXPERT_LISTEN_RULE_TEXT}. 실제 재생된 시간만 인증되며 서버가 제출 시 검증합니다.</li>
            <li>곡마다 {EXPERT_QUORUM}인 교차 배정 · 배정 후 {EXPERT_DUE_HOURS}시간(3일) 안에 완료하지 않으면 다른 전문가에게 다시 배정됩니다.</li>
            <li>월 상한 300곡 · 3인이 모이면 등급(PREMIUM·SELECTED·REWORK)이 확정됩니다.</li>
          </ul>
        </details>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="🎓 전문가 콘솔 · 3차 정밀 심사" right={data?.demo ? "체험 데이터" : `월 상한 ${data?.monthlyCap ?? 300}곡`} />
        <p className="mt-1 text-[0.76rem] leading-relaxed text-muted">
          AI 1·2차와 블라인드를 통과한 상위 5~10% 후보곡을 곡당 무작위 3인 교차 배정합니다. 항목별 1~10점 →
          믹스 30% · 음악성 30% · 독창성 20% · 시장성 20% 가중 합산으로 환산합니다.
        </p>
        <div className="mt-2 rounded-[9px] border border-line bg-surface2 px-2.5 py-2 text-[0.72rem] leading-relaxed text-muted">
          🎧 <b className="text-[var(--text)]">최소 청취 기준</b> — {EXPERT_LISTEN_RULE_TEXT}. 실제 재생된 시간만 인증되며 서버가
          제출 시 검증합니다. (일반회원 블라인드 90초와 다른 전문가 기준)
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href="/room" className="btn-sub">
            내 방
          </Link>
          <Link href="/studio" className="btn-sub">
            스튜디오
          </Link>
          {user.role === "admin" ? (
            <Link href="/admin" className="btn-sub">
              관리자 결산
            </Link>
          ) : null}
        </div>
      </Card>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="good">{message}</Alert> : null}

      <Card>
        <SectionTitle title="📋 배정된 심사 곡" right={data ? `${data.queue.length}건` : ""} />
        <p className="mt-1 text-[0.7rem] text-muted">
          곡마다 {EXPERT_QUORUM}인 교차 배정 · 배정 후 {EXPERT_DUE_HOURS}시간(3일) 안에 완료하지 않으면 만료되어 다른 전문가에게 다시 배정됩니다.
        </p>
        {loading ? (
          <div className="py-4">
            <Spinner />
          </div>
        ) : !data || data.queue.length === 0 ? (
          <div className="py-2">
            <Empty>현재 배정된 심사 곡이 없습니다.</Empty>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {data.queue.map((item) => {
              const itemDueExpired = item.dueAt ? isDueExpired(item.dueAt, nowMs) : false;
              const itemDueSoon = item.dueAt ? !itemDueExpired && Date.parse(item.dueAt) - nowMs <= 24 * 3_600_000 : false;
              return (
                <button
                  key={item.songId}
                  type="button"
                  onClick={() => pick(item)}
                  className={`rounded-[9px] border px-2.5 py-2 text-left ${
                    selected?.songId === item.songId ? "border-primary bg-primary-soft" : "border-line bg-surface"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <b className="truncate text-[0.82rem]">{item.title}</b>
                    <Tag tone="sel">3차</Tag>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-[0.68rem] text-muted">
                    <span>{item.genre}</span>
                    <span>AI {item.aiScore ?? "-"}</span>
                    <span>블라인드 {item.blindScore ?? "-"}</span>
                    <span>상위 {item.topPct !== null ? `${item.topPct}%` : "-"}</span>
                    <span>{durationText(item.durationSec)}</span>
                    {item.minListenSeconds ? <span>최소 {item.minListenSeconds}초 청취</span> : null}
                  </div>
                  {item.dueAt ? (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[0.7rem] font-bold" data-testid="expert-due">
                      <span className={itemDueExpired ? "text-[#ef4444]" : itemDueSoon ? "text-gold" : "text-muted"}>
                        ⏰ {itemDueExpired ? "기한 초과" : `${formatRemaining(item.dueAt, nowMs)}`}
                      </span>
                      {item.remindedAt ? <span className="text-gold">🔔 마감 임박 · D-1 리마인드</span> : null}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {!loading && data?.waiting && data.waiting.length > 0 ? (
        <Card>
          <SectionTitle title="⏳ 전문가 배정 대기" right={`${data.waiting.length}곡`} />
          <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
            정원 {EXPERT_QUORUM}명이 아직 차지 않아 대기 중인 곡입니다. 배정 가능한 전문가가 생기면 자동으로 배정됩니다.
          </p>
          <div className="mt-2 flex flex-col gap-1.5">
            {data.waiting.map((w) => (
              <div
                key={w.songId}
                className="flex items-center justify-between gap-2 rounded-[9px] border border-line bg-surface2 px-2.5 py-2"
                data-testid="expert-waiting-item"
              >
                <b className="truncate text-[0.8rem]">{w.title || "제목 비공개"}</b>
                <span className="whitespace-nowrap font-mono text-[0.68rem] text-muted">
                  전문가 {w.have}/{EXPERT_QUORUM}명 배정
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {selected ? (
        <Card>
          <SectionTitle title={`✍️ 심사: ${selected.title}`} right="항목별 1~10점" />
          {selected.dueAt ? (
            <div className="mt-1 text-[0.72rem] font-bold" data-testid="expert-selected-due">
              <span className={isDueExpired(selected.dueAt, nowMs) ? "text-[#ef4444]" : Date.parse(selected.dueAt) - nowMs <= 24 * 3_600_000 ? "text-gold" : "text-muted"}>
                ⏰ 배정 후 {EXPERT_DUE_HOURS}시간 기한 · {isDueExpired(selected.dueAt, nowMs) ? "기한 초과" : formatRemaining(selected.dueAt, nowMs)}
              </span>
              {selected.remindedAt ? <span className="ml-2 text-gold">🔔 마감 임박 · D-1 리마인드</span> : null}
            </div>
          ) : null}
          {selected.audioUrl ? (
            <audio
              key={selected.songId}
              ref={audioRef}
              controls
              src={selected.audioUrl}
              className="mt-2 w-full"
              onTimeUpdate={handleTimeUpdate}
              onSeeked={() => {
                lastPosRef.current = audioRef.current?.currentTime ?? null;
              }}
              onPause={() => {
                lastPosRef.current = audioRef.current?.currentTime ?? null;
              }}
            />
          ) : (
            <p className="mt-2 text-[0.72rem] text-muted">
              체험 모드에서는 원본 스트리밍 대신 아래 시뮬레이션으로 청취 인증 흐름을 확인합니다. (R2 연결 시 원본 WAV 서명 URL
              재생)
            </p>
          )}

          <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2">
            <div className="flex items-baseline justify-between gap-2">
              <b className="text-[0.78rem]">🎧 청취 인증 · {selectedRule}</b>
              <span className="font-mono text-[0.72rem] font-bold">
                {formatListenClock(listened)} / {formatListenClock(selectedMin)}
              </span>
            </div>
            <div className="mt-1">
              <Meter value={Math.min(100, (listened / Math.max(1, selectedMin)) * 100)} tone={certified ? "good" : "primary"} />
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-[0.68rem] text-muted">
              <span>
                {certified
                  ? `✅ 최소 청취 인증 완료 (${selectedMin}초 · ${selectedRule})`
                  : `${remaining}초 남음 · 곡 길이 ${durationText(selected.durationSec)}`}
              </span>
              <span>{listenMode === "sim" ? "시뮬레이션(체험)" : "실제 타이머 · 음소거·구간 점프·탭 이탈 제외"}</span>
            </div>
            {isDemoAudio ? (
              <button type="button" className="btn-sub mt-1.5 w-full py-1.5 text-[0.72rem]" onClick={simulateListen} disabled={certified}>
                🧪 체험: 청취 인증 시뮬레이션 (실제 서비스는 {selectedMin}초 실제 재생 필요)
              </button>
            ) : null}
          </div>

          <div className="mt-2 flex flex-col gap-2.5">
            {CRITERIA.map((c) => (
              <SliderRow
                key={c.key}
                label={c.label}
                hint={c.hint}
                value={scores[c.key]}
                min={1}
                max={10}
                step={1}
                defaultValue={7}
                onChange={(v) => setScores((prev) => ({ ...prev, [c.key]: v }))}
                format={(v) => `${v} / 10`}
              />
            ))}
            <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
              등급 추천
              <select className="field" value={recommendation} onChange={(e) => setRecommendation(e.target.value as typeof recommendation)}>
                <option value="PREMIUM">PREMIUM (전문가·시장 적합)</option>
                <option value="SELECTED">SELECTED (차트 반영)</option>
                <option value="REWORK">REWORK (보완 권장)</option>
              </select>
            </label>
            <textarea
              className="field min-h-[80px]"
              placeholder="정밀 심사 의견 (창작자에게 전달됩니다)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={2000}
            />
            <div className="flex gap-1.5">
              <button type="button" className="btn flex-1" disabled={busy || !certified} onClick={() => void submit()}>
                {busy
                  ? "제출 중…"
                  : certified
                    ? `심사 제출 (${selectedMin}초 청취 인증)`
                    : `최소 청취 ${remaining}초 남음 (${formatListenClock(listened)} / ${formatListenClock(selectedMin)})`}
              </button>
              <button type="button" className="btn-sub" onClick={() => setSelected(null)}>
                취소
              </button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
