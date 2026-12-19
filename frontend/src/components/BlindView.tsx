"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Kpi, Meter, SectionTitle, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";

interface TrackInfo {
  songId: string;
  title: string;
  genre: string;
  durationSec: number | null;
  artistHidden: true;
  listenedRequiredSec: number;
  audioUrl: string | null;
}

interface BlindResponse {
  track: TrackInfo | null;
  criteria: { key: string; label: string; hint: string }[];
  minListenSec: number;
  rewardPoints: number;
  stats: { submitted: number; limit: number; pointsPending: number };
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

  if (!user) {
    return (
      <Card>
        <SectionTitle title="🎧 블라인드 평가단" />
        <p className="mt-2 text-[0.82rem] leading-relaxed text-muted">
          블라인드 평가는 곡의 창작자를 공개하지 않고 최소 90초 청취 후 4항목을 채점합니다. 참여하면 곡당 100P(7일 검증 후
          확정, 월 최대 3,000P)가 적립됩니다.
        </p>
        <button type="button" className="btn mt-2" onClick={openLogin}>
          로그인하고 참여하기
        </button>
      </Card>
    );
  }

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

      {loading ? (
        <Card>
          <Spinner label="평가할 곡을 불러오는 중" />
        </Card>
      ) : error ? (
        <Card>
          <Alert tone="error">{error}</Alert>
        </Card>
      ) : !data?.track ? (
        <Card>
          <Alert tone="info">지금 평가할 수 있는 곡이 없습니다. 2차 심사 대기 곡이 배정되면 알려드립니다.</Alert>
          <button type="button" className="btn-sub mt-2" onClick={() => void load()}>
            새로고침
          </button>
        </Card>
      ) : (
        <>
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
                  <div className="flex items-baseline justify-between">
                    <span className="text-[0.8rem] font-bold">
                      {c.label} <small className="font-medium text-muted">({c.hint})</small>
                    </span>
                    <b className="font-mono text-[0.8rem]">{scores[c.key] ?? "-"} / 10</b>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={scores[c.key] ?? 5}
                    className="mt-1 w-full"
                    onChange={(e) => setScores((prev) => ({ ...prev, [c.key]: Number(e.target.value) }))}
                  />
                  <div className="flex justify-between text-[0.62rem] text-muted">
                    <span>1 별로</span>
                    <span>5 보통</span>
                    <span>10 최고</span>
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

          <Card>
            <SectionTitle title="평가 기준 안내" right={`월 ${data.stats.limit}곡`} />
            <ul className="mt-1.5 list-disc pl-4 text-[0.74rem] leading-relaxed text-muted">
              <li>창작자·곡 정보는 공개되지 않습니다. 아티스트명으로 검색하지 마세요.</li>
              <li>최소 90초 이상 실제 청취해야 제출할 수 있습니다(서버가 청취 시간을 검증).</li>
              <li>본인 곡은 평가 대상에서 자동 제외됩니다.</li>
              <li>평가 점수는 곡의 블라인드 점수(5인 평균)와 일반 차트 반영에 쓰입니다.</li>
            </ul>
            <p className="mt-1.5 text-[0.68rem] text-muted">채점 기준: 1점(별로) · 5점(보통) · 10점(최고)</p>
          </Card>
        </>
      )}
    </div>
  );
}
