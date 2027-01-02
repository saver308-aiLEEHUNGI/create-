"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Kpi, Meter, SectionTitle, Spinner, Tag } from "@/components/ui";
import { ScoreBoxPicker } from "@/components/ScoreBoxPicker";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { BLIND_DUE_HOURS, formatRemaining, isDueExpired } from "@/lib/review-assignment";
import { BLIND_CRITERIA } from "@/lib/types";
import { RANKING_DISCLAIMER } from "@/lib/ai-notice";

interface TrackInfo {
  songId: string;
  title: string;
  genre: string;
  durationSec: number | null;
  artistHidden: true;
  listenedRequiredSec: number;
  audioUrl: string | null;
  dueAt?: string | null;
  remindedAt?: string | null;
}

interface ReviewerState {
  optedIn: boolean;
  isPaused: boolean;
  pauseReason: string | null;
  consecutiveExpiries: number;
  activeCount: number;
  maxActive: number;
  dueAt: string | null;
  remindedAt: string | null;
}

interface BlindResponse {
  track: TrackInfo | null;
  criteria: { key: string; label: string; hint: string }[];
  minListenSec: number;
  rewardPoints: number;
  stats: { submitted: number; limit: number; pointsPending: number };
  reviewer?: ReviewerState;
  demo: boolean;
}

export function BlindView() {
  const { user, openLogin } = useSession();
  const [data, setData] = useState<BlindResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [listening, setListening] = useState(false);
  const [audioActive, setAudioActive] = useState(false);
  const [audioHint, setAudioHint] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [goodNote, setGoodNote] = useState("");
  const [fixNote, setFixNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [reviewerBusy, setReviewerBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(async () => {
    audioRef.current?.pause();
    setLoading(true);
    setError(null);
    setResult(null);
    setElapsed(0);
    setListening(false);
    setAudioActive(false);
    setAudioHint(null);
    setScores({});
    setGoodNote("");
    setFixNote("");
    try {
      const res = await apiFetch<BlindResponse>("/api/blind/reviews");
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
    else setLoading(false);
  }, [user, load]);

  // 남은 시간 표시 갱신 (30초마다)
  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const nowMs = Date.now() + tick * 0;

  /** 실제 <audio> 가 소리를 내며 재생 중인지 — 일시정지·음소거·볼륨 0·재생 종료면 누적하지 않는다. */
  const syncAudioState = useCallback(() => {
    const audio = audioRef.current;
    const active = Boolean(audio && !audio.paused && !audio.muted && audio.volume > 0 && !audio.ended);
    setAudioActive(active);
    if (active) {
      setAudioHint(null);
      setListening(true);
    }
    return active;
  }, []);

  useEffect(() => {
    if (!listening) return;
    timerRef.current = setInterval(() => {
      const audio = audioRef.current;
      // 실제 오디오 재생 상태(!paused && !muted && volume > 0)일 때만 청취 시간을 누적한다.
      if (!audio || audio.paused || audio.muted || audio.volume <= 0 || audio.ended) {
        setAudioActive(false);
        return;
      }
      setAudioActive(true);
      setElapsed((v) => v + 1);
    }, 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [listening]);

  const min = data?.minListenSec ?? 90;
  const allScored = (data?.criteria ?? []).every((c) => (scores[c.key] ?? 0) > 0);
  const canSubmit = elapsed >= min && allScored && !submitting;

  const toggleListening = () => {
    const audio = audioRef.current;
    if (listening) {
      audio?.pause();
      setListening(false);
      setAudioActive(false);
      return;
    }
    if (!audio || !data?.track?.audioUrl) {
      setAudioHint("음원을 불러오지 못해 청취 인증을 시작할 수 없습니다. 새로고침 후 다시 시도해 주세요.");
      return;
    }
    if (elapsed >= min) return;
    setAudioHint(null);
    if (audio.muted || audio.volume <= 0) {
      setAudioHint("음소거 또는 볼륨 0 상태에서는 청취 시간이 누적되지 않습니다. 소리를 켜고 들어 주세요.");
    }
    const playing = audio.play();
    if (playing) {
      void playing
        .then(() => {
          setListening(true);
          syncAudioState();
        })
        .catch(() => {
          setListening(false);
          setAudioActive(false);
          setAudioHint("오디오를 재생할 수 없습니다. 플레이어의 재생 버튼을 눌러 다시 시도해 주세요.");
        });
    }
  };

  async function submit(skipped = false) {
    if (!data?.track) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ message: string; awardedPoints: number }>("/api/blind/reviews", {
        method: "POST",
        body: JSON.stringify({
          songId: data.track.songId,
          skipped,
          listenedSeconds: elapsed,
          scores: skipped
            ? undefined
            : {
                impression: scores.impression,
                melody: scores.melody,
                replay: scores.replay,
                storeFit: scores.storeFit,
              },
          goodNote: goodNote || undefined,
          fixNote: fixNote || undefined,
        }),
      });
      setResult(res.message);
      setListening(false);
      audioRef.current?.pause();
      setAudioActive(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function changeReviewer(action: "opt_in" | "pause" | "resume") {
    setReviewerBusy(true);
    setError(null);
    try {
      await apiFetch("/api/blind/reviewer", { method: "POST", body: JSON.stringify({ action }) });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setReviewerBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3" data-blind-public>
        <Card>
          <SectionTitle title="🎧 블라인드 평가단" right="곡당 +100P" />
          <p className="mt-1.5 text-[0.8rem] leading-relaxed text-muted">
            창작자를 모른 채 90초 듣고 4항목을 채점해요. 로그인하면 실제 배정 곡이 이 화면에 열립니다.
          </p>
          <button
            type="button"
            className="btn mt-2 w-full sm:w-auto"
            onClick={() => openLogin("로그인하고 블라인드 평가에 참여해 보세요")}
            data-blind-login
          >
            🔑 로그인하고 참여하기
          </button>
        </Card>

        {/* 예시 미리보기 — 실제 화면 구조를 그대로 보여 주고, 조작(청취·제출)은 로그인 안내 */}
        <Card data-blind-example>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[0.92rem] font-black">별이 내리는 밤</span>
                <Tag tone="off">예시</Tag>
              </div>
              <div className="mt-0.5 text-[0.72rem] text-muted">발라드 · 창작자 비공개 · 3분 42초</div>
            </div>
            <Tag tone="sel">#예시곡</Tag>
          </div>
          <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2 text-[0.74rem] leading-relaxed text-muted">
            🎵 로그인하면 실제 배정 곡의 플레이어가 여기에 열립니다.
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[0.8rem] font-bold">청취 0:00 / 최소 90초</span>
            <button
              type="button"
              className="btn-sub"
              onClick={() => openLogin("로그인하고 90초 청취 인증을 시작해 보세요")}
            >
              ▶ 90초 청취 인증 시작
            </button>
          </div>
          <div className="mt-1">
            <Meter value={0} />
          </div>
        </Card>

        <Card data-blind-example-criteria>
          <SectionTitle title="4항목 채점" right="각 1~10점 · 예시" />
          <div className="mt-2 flex flex-col gap-2.5">
            {BLIND_CRITERIA.map((c) => (
              <div key={c.key}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 text-[0.8rem] font-bold">
                    {c.label} <small className="font-medium text-muted">({c.hint})</small>
                  </span>
                  <b className="shrink-0 whitespace-nowrap font-mono text-[0.8rem]" data-score-display={`example-${c.key}`}>
                    {scores[c.key] ?? 5} / 10
                  </b>
                </div>
                <div className="mt-1">
                  <ScoreBoxPicker
                    criterionKey={`example-${c.key}`}
                    label={`${c.label} 예시`}
                    value={scores[c.key] ?? 5}
                    onChange={(v) => setScores((prev) => ({ ...prev, [c.key]: v }))}
                  />
                </div>
              </div>
            ))}
            <div className="grid gap-1.5 sm:grid-cols-2">
              <input className="field" placeholder="장점 한 줄 (예: 멜로디·음색 좋음)" value={goodNote} onChange={(e) => setGoodNote(e.target.value)} maxLength={200} />
              <input className="field" placeholder="개선점 (예: 후반부 보컬 작음)" value={fixNote} onChange={(e) => setFixNote(e.target.value)} maxLength={200} />
            </div>
          </div>
          <button
            type="button"
            className="btn mt-3 w-full"
            onClick={() => openLogin("로그인하면 채점을 제출하고 곡당 100P를 받을 수 있어요")}
            data-blind-example-submit
          >
            90초 청취 + 4항목 채점 후 제출 (+100P)
          </button>
        </Card>

        <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5 text-[0.74rem] leading-relaxed text-muted">
          <summary className="cursor-pointer text-[0.8rem] font-black text-ink">ℹ️ 평가 규칙 · 혜택 · 기한</summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>평가 1곡당 <b className="text-ink">포인트 +100P</b> 적립 (7일 검증 후 확정 · 월 최대 3,000P)</li>
            <li>최소 90초 이상 실제 청취 후 4항목 채점 (항목당 1~10점) · 본인 곡은 제외</li>
            <li>배정 후 3일(72시간) 안에 완료 · 연속 2회 기한 초과 시 자동 휴식 모드</li>
            <li>동시 배정 최대 3곡 · 언제든 ‘잠시 쉬기’로 자동 배정을 멈출 수 있어요</li>
            <li>창작자·곡 정보는 공개되지 않습니다. 아티스트명으로 검색하지 마세요.</li>
          </ul>
        </details>
      </div>
    );
  }

  const reviewer = data?.reviewer;
  const optedIn = reviewer?.optedIn ?? false;
  const paused = Boolean(reviewer?.isPaused);
  const autoPaused = paused && reviewer?.pauseReason === "auto_expired_2";
  const dueAt = data?.track?.dueAt ?? reviewer?.dueAt ?? null;
  const remindedAt = data?.track?.remindedAt ?? reviewer?.remindedAt ?? null;
  const dueExpired = dueAt ? isDueExpired(dueAt, nowMs) : false;
  const dueSoon = dueAt ? !dueExpired && Date.parse(dueAt) - nowMs <= 24 * 3_600_000 : false;

  /* 평가할 곡이 있을 때 보여 주는 영역 (활동 중·휴식 중 공통) */
  const trackSection = data?.track ? (
    <>
      {dueAt ? (
        <Card className={dueSoon || dueExpired ? "border-[var(--gold)]" : ""}>
          <div data-testid="blind-due" className="flex flex-wrap items-center justify-between gap-1.5 text-[0.8rem] font-bold">
            <span className={dueExpired ? "text-[#ef4444]" : dueSoon ? "text-gold" : ""}>
              {dueExpired
                ? "⏰ 배정 기한(72시간)이 지났습니다. 새로고침하면 만료 처리되고 새 곡이 배정됩니다."
                : `⏰ 배정 후 ${BLIND_DUE_HOURS}시간 기한 · ${formatRemaining(dueAt, nowMs)}`}
            </span>
            {remindedAt || dueSoon ? (
              <span data-testid="blind-reminded" className="text-[0.7rem] font-semibold text-gold">
                🔔 마감 임박 — 하루 안에 완료해 주세요
              </span>
            ) : null}
          </div>
          {paused ? (
            <p className="mt-1 text-[0.7rem] leading-relaxed text-muted">
              잠시 쉬는 중이지만, 이미 배정된 곡은 기한 안에 평가를 마칠 수 있습니다. 새 곡만 배정되지 않습니다.
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[0.92rem] font-black">{data.track.title}</div>
            <div className="mt-0.5 text-[0.72rem] text-muted">
              {data.track.genre} · 창작자 비공개 · {data.track.durationSec ? `${Math.floor(data.track.durationSec / 60)}분 ${data.track.durationSec % 60}초` : "길이 미상"}
            </div>
          </div>
          <Tag tone="sel">#{data.track.songId.slice(0, 6).toUpperCase()}</Tag>
        </div>

        <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2">
          {data.track.audioUrl ? (
            <>
              <audio
                ref={audioRef}
                controls
                src={data.track.audioUrl}
                className="w-full"
                onPlay={syncAudioState}
                onPlaying={syncAudioState}
                onPause={() => {
                  setListening(false);
                  syncAudioState();
                }}
                onEnded={() => {
                  setListening(false);
                  syncAudioState();
                }}
                onVolumeChange={syncAudioState}
              />
              <p className="mt-1 text-[0.68rem] leading-relaxed text-muted">
                실제로 소리가 재생되는 동안에만 청취 시간이 누적됩니다(일시정지·음소거·볼륨 0 제외).
                {listening && !audioActive ? (
                  <b className="text-gold"> 지금은 소리가 나지 않아 청취 시간이 멈춰 있습니다.</b>
                ) : null}
              </p>
              {audioHint ? <p className="mt-1 text-[0.7rem] font-bold text-gold">{audioHint}</p> : null}
            </>
          ) : (
            <>
              <p className="text-[0.74rem] leading-relaxed text-muted">
                음원을 불러오지 못해 청취 인증을 진행할 수 없습니다. (체험 모드에서는 실제 스트리밍 없이 곡 정보만 표시됩니다.)
                새로고침 후 다시 시도해 주세요.
              </p>
              {audioHint ? <p className="mt-1 text-[0.7rem] font-bold text-gold">{audioHint}</p> : null}
            </>
          )}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="font-mono text-[0.8rem] font-bold">
            청취 {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} / 최소 {min}초
          </span>
          <button
            type="button"
            className="btn-sub"
            onClick={toggleListening}
            disabled={elapsed >= min || !data.track.audioUrl}
          >
            {elapsed >= min ? "✅ 청취 인증 완료" : listening ? "⏸ 일시정지" : elapsed > 0 ? "▶ 계속 청취" : "▶ 90초 청취 인증 시작"}
          </button>
        </div>
        <div className="mt-1">
          <Meter value={Math.min(100, (elapsed / min) * 100)} tone={elapsed >= min ? "good" : "primary"} />
        </div>
      </Card>

      <Card>
        <SectionTitle title="4항목 채점" right="각 1~10점" />
        <div className="mt-2 flex flex-col gap-2.5">
          {data.criteria.map((c) => (
            <div key={c.key}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 text-[0.8rem] font-bold">
                  {c.label} <small className="font-medium text-muted">({c.hint})</small>
                </span>
                <b className="shrink-0 whitespace-nowrap font-mono text-[0.8rem]" data-score-display={`live-${c.key}`}>
                  {scores[c.key] ?? "-"} / 10
                </b>
              </div>
              <div className="mt-1">
                <ScoreBoxPicker
                  criterionKey={`live-${c.key}`}
                  label={c.label}
                  value={scores[c.key]}
                  onChange={(v) => setScores((prev) => ({ ...prev, [c.key]: v }))}
                />
              </div>
            </div>
          ))}

          <div className="grid gap-1.5 sm:grid-cols-2">
            <input className="field" placeholder="장점 한 줄 (예: 멜로디·음색 좋음)" value={goodNote} onChange={(e) => setGoodNote(e.target.value)} maxLength={200} />
            <input className="field" placeholder="개선점 (예: 후반부 보컬 작음)" value={fixNote} onChange={(e) => setFixNote(e.target.value)} maxLength={200} />
          </div>
        </div>

        {result ? (
          <div className="mt-2">
            <Alert tone="good">{result}</Alert>
            <div className="mt-2 flex gap-1.5">
              <button type="button" className="btn flex-1" onClick={() => void load()}>
                다음 곡 평가하기
              </button>
              <button type="button" className="btn-sub" onClick={load}>
                새로고침
              </button>
            </div>
          </div>
        ) : (
          <>
            <button type="button" className="btn mt-3 w-full" disabled={!canSubmit} onClick={() => void submit(false)}>
              {elapsed < min
                ? `90초 청취 후 제출 가능 (${min - elapsed}초 남음)`
                : !allScored
                  ? "4항목을 모두 채점해 주세요"
                  : submitting
                    ? "제출 중…"
                    : `90초 청취 + 4항목 채점 후 제출 (+${data.rewardPoints}P)`}
            </button>
            <button type="button" className="btn-sub mt-1.5" disabled={submitting} onClick={() => void submit(true)}>
              🙅 내 장르 아님 (건너뛰기 · 감점 없음)
            </button>
          </>
        )}
      </Card>
    </>
  ) : null;

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="🎧 2차 회원 블라인드 심사" right={data?.demo ? "체험 데이터" : "실시간 배정"} />
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <Kpi label="이번 달 유효평가" value={`${data?.stats.submitted ?? 0}/${data?.stats.limit ?? 30}`} />
          <Kpi label="검증 대기 포인트" value={`${(data?.stats.pointsPending ?? 0).toLocaleString()}P`} />
          <Kpi label="참여 보상" value={`+${data?.rewardPoints ?? 100}P`} sub="7일 후 확정" />
        </div>
      </Card>

      {loading && !data ? (
        <Card>
          <Spinner label="평가할 곡을 불러오는 중" />
        </Card>
      ) : (
        <>
          {error ? (
            <Card>
              <Alert tone="error">{error}</Alert>
            </Card>
          ) : null}

          {/* ① 아직 신청하지 않은 회원 — 모집(혜택·규칙) 안내 */}
          {!optedIn ? (
            <Card>
              <SectionTitle title="🎧 블라인드 평가단 모집" right="자동 배정 · 72시간" />
              <p className="mt-1.5 text-[0.8rem] leading-relaxed">
                창작자를 모르는 상태에서 곡을 듣고 점수를 매기는 <b>블라인드 평가단</b>입니다. 신청하면 2차 심사 대기 곡이
                빈자리와 순서에 따라 <b>자동으로 배정</b>됩니다.
              </p>
              <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2.5">
                <b className="text-[0.78rem]">혜택</b>
                <ul className="mt-1 list-disc pl-4 text-[0.75rem] leading-relaxed text-muted">
                  <li>평가 1곡당 <b className="text-[var(--text)]">포인트 {`+${data?.rewardPoints ?? 100}P`}</b> 적립 (7일 검증 후 확정 · 월 최대 3,000P)</li>
                  <li>최소 90초 이상 실제 청취 후 4항목 채점 (항목당 1~10점)</li>
                  <li>활동 이력(유효 평가 수)이 누적되어 평가단 실적이 됩니다</li>
                </ul>
              </div>
              <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2.5">
                <b className="text-[0.78rem]">규칙</b>
                <ul className="mt-1 list-disc pl-4 text-[0.75rem] leading-relaxed text-muted">
                  <li><b className="text-[var(--text)]">본인 곡은 제외</b> — 내가 만든 곡은 배정되지 않습니다</li>
                  <li><b className="text-[var(--text)]">배정 후 3일(72시간) 내 완료</b> — 기한을 넘기면 만료되어 다른 평가자에게 재배정됩니다</li>
                  <li><b className="text-[var(--text)]">연속 2회 기한 초과</b> 시 자동으로 휴식 모드로 전환됩니다</li>
                  <li>동시 배정은 최대 {reviewer?.maxActive ?? 3}곡 · 언제든 <b className="text-[var(--text)]">잠시 쉬기</b>로 자동 배정을 멈출 수 있습니다</li>
                </ul>
              </div>
              <button
                type="button"
                data-testid="blind-optin"
                className="btn mt-2.5 w-full"
                disabled={reviewerBusy}
                onClick={() => void changeReviewer("opt_in")}
              >
                {reviewerBusy ? "신청 중…" : "평가단 신청하기"}
              </button>
            </Card>
          ) : paused ? (
            /* ② 휴식 모드 — 자동 휴식(auto_expired_2) / 수동 잠시 쉬기 */
            <Card>
              <SectionTitle title="😴 휴식 모드" right={autoPaused ? "자동 전환" : "잠시 쉬는 중"} />
              {autoPaused ? (
                <div data-testid="blind-autopaused">
                  <Alert tone="warn">
                    연속 2회 배정 기한(72시간)을 넘겨 <b>자동으로 휴식 모드</b>로 전환되었습니다. 준비가 되면 아래 [다시 활동]을
                    누르면 바로 복귀하며, 연속 만료 횟수는 초기화됩니다.
                  </Alert>
                </div>
              ) : (
                <div data-testid="blind-paused">
                  <Alert tone="info">
                    지금은 잠시 쉬는 중입니다. 새 곡이 자동 배정되지 않으며, [다시 활동]을 누르면 바로 복귀합니다.
                  </Alert>
                </div>
              )}
              <button
                type="button"
                data-testid="blind-resume"
                className="btn mt-2 w-full"
                disabled={reviewerBusy}
                onClick={() => void changeReviewer("resume")}
              >
                {reviewerBusy ? "처리 중…" : "다시 활동"}
              </button>
            </Card>
          ) : (
            /* ③ 활동 중 — 진행 중 곡 수 + 잠시 쉬기 스위치 */
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div data-testid="blind-active">
                  <b className="text-[0.84rem]">🟢 평가단 활동 중</b>
                  <span className="ml-2 text-[0.74rem] text-muted">
                    진행 중 {reviewer?.activeCount ?? 0}/{reviewer?.maxActive ?? 3}곡 · 기한 {BLIND_DUE_HOURS}시간
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="blind-pause"
                  className="btn-sub"
                  disabled={reviewerBusy}
                  onClick={() => void changeReviewer("pause")}
                >
                  {reviewerBusy ? "처리 중…" : "잠시 쉬기"}
                </button>
              </div>
            </Card>
          )}

          {/* 곡 배정 영역 — 활동 중이거나, 휴식 중이라도 이미 배정된 곡이 있으면 표시 */}
          {optedIn ? (
            loading ? (
              <Card>
                <Spinner label="평가할 곡을 불러오는 중" />
              </Card>
            ) : data?.track ? (
              trackSection
            ) : !paused ? (
              <Card>
                <Alert tone="info">지금 평가할 수 있는 곡이 없습니다. 2차 심사 대기 곡이 배정되면 이 화면에 나타납니다.</Alert>
                <button type="button" className="btn-sub mt-2" onClick={() => void load()}>
                  새로고침
                </button>
              </Card>
            ) : null
          ) : null}

          <Card>
            <SectionTitle title="평가 기준 안내" right={`월 ${data?.stats.limit ?? 30}곡`} />
            <ul className="mt-1.5 list-disc pl-4 text-[0.74rem] leading-relaxed text-muted">
              <li>창작자·곡 정보는 공개되지 않습니다. 아티스트명으로 검색하지 마세요.</li>
              <li>최소 90초 이상 실제 청취해야 제출할 수 있습니다(서버가 청취 시간을 검증).</li>
              <li>본인 곡은 평가 대상에서 자동 제외됩니다.</li>
              <li>평가 점수는 곡의 블라인드 점수(5인 평균)와 일반 차트 반영에 쓰입니다.</li>
              <li>배정 후 3일(72시간) 안에 완료하지 않으면 만료되어 다른 평가단에게 재배정됩니다.</li>
            </ul>
            <p className="mt-1.5 text-[0.68rem] text-muted">채점 기준: 1점(별로) · 5점(보통) · 10점(최고)</p>
            <p className="mt-1 text-[0.68rem] leading-relaxed text-muted" data-blind-ranking-notice>
              ℹ️ {RANKING_DISCLAIMER}
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
