"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ENV_PRESETS,
  FAIR_AB_NOTE,
  LISTEN_ENV_ORDER,
  buildEnvChain,
  computeLoudnessMatchGains,
  type AudioContextLike,
  type AudioNodeLike,
  type BuiltEnvChain,
  type ListenEnv,
} from "@/lib/ab-env";

/**
 * 원본/마스터 비교 플레이어 — Web Audio API GainNode + BiquadFilterNode 기반.
 *
 *  · 🔊 음량 맞춤 A/B : 서버 리포트의 input_lufs / output_lufs 차이만큼 큰 쪽을 GainNode 로 감쇠해
 *    같은 음량에서 A↔B 를 즉시(10ms 크로스페이드) 전환한다. 값이 없으면 0 dB 로 안전하게 비교.
 *  · 🎧 4대 환경 가상 청음 : 원음(바이패스) / 스마트폰(모노+320Hz HPF+2.2kHz 강조)
 *    / 승용차(110Hz 공진+250Hz 웜+고역 롤오프) / 블루투스 이어폰(V자+초저역 정리).
 *    실시간 미리듣기 전용이며 저장되는 WAV 파일에는 적용되지 않는다.
 *
 * 두 오디오(원본·마스터)를 같은 오프셋에서 동시에 재생하고 버스 GainNode 만 바꾸므로
 * A/B 전환 시 위치가 유지되고 끊김이 없다. 결과 링크를 CORS 로 읽지 못하면
 * 네이티브 <audio> 폴백으로 자동 전환한다(재생 자체는 계속 가능).
 */

interface Props {
  beforeUrl: string | null;
  afterUrl: string;
  beforeLabel: string;
  inputLufs?: number | null;
  outputLufs?: number | null;
}

type AB = "before" | "after";

interface Buffers {
  before: AudioBuffer | null;
  after: AudioBuffer;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

async function fetchDecode(ctx: AudioContext, url: string): Promise<AudioBuffer> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ab = await res.arrayBuffer();
  return await new Promise<AudioBuffer>((resolve, reject) => {
    // Promise 반환형과 콜백형 모두 지원(Safari 대응)
    const p = ctx.decodeAudioData(ab.slice(0), (b) => resolve(b), (e) => reject(e));
    if (p && typeof (p as Promise<AudioBuffer>).then === "function") {
      (p as Promise<AudioBuffer>).then(resolve).catch(reject);
    }
  });
}

export function AbEnvPlayer({ beforeUrl, afterUrl, beforeLabel, inputLufs, outputLufs }: Props) {
  const [env, setEnv] = useState<ListenEnv>("orig");
  const [matchLm, setMatchLm] = useState(true);
  const [abMode, setAbMode] = useState<AB>("after");
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cur, setCur] = useState(0);
  const [duration, setDuration] = useState(0);

  const ctxRef = useRef<AudioContext | null>(null);
  const buffersRef = useRef<Buffers | null>(null);
  const buffersKeyRef = useRef<string>("");
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const beforeGainRef = useRef<GainNode | null>(null);
  const afterGainRef = useRef<GainNode | null>(null);
  const sumRef = useRef<GainNode | null>(null);
  const chainRef = useRef<BuiltEnvChain | null>(null);
  const startCtxTimeRef = useRef(0);
  const offsetRef = useRef(0);
  const rafRef = useRef(0);
  const stoppingRef = useRef(false);
  const playingRef = useRef(false);
  const abRef = useRef<AB>("after");
  const matchRef = useRef(true);
  const envRef = useRef<ListenEnv>("orig");
  const durationRef = useRef(0);
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);

  const lufsKey = `${inputLufs ?? ""}|${outputLufs ?? ""}`;
  const urlKey = `${beforeUrl ?? ""}|${afterUrl}`;

  const matchGains = useMemo(
    () => computeLoudnessMatchGains(inputLufs, outputLufs, matchLm),
    [inputLufs, outputLufs, matchLm],
  );

  /* refs 동기화(이벤트/RAF 안에서 최신 값 사용) */
  useEffect(() => {
    abRef.current = abMode;
  }, [abMode]);
  useEffect(() => {
    matchRef.current = matchLm;
  }, [matchLm]);
  useEffect(() => {
    envRef.current = env;
  }, [env]);

  const stopSources = useCallback(() => {
    stoppingRef.current = true;
    for (const s of sourcesRef.current) {
      try {
        s.onended = null;
        s.stop();
      } catch {
        /* 이미 정지 */
      }
      try {
        s.disconnect();
      } catch {
        /* noop */
      }
    }
    sourcesRef.current = [];
    stoppingRef.current = false;
  }, []);

  const disconnectEnvChain = useCallback(() => {
    const chain = chainRef.current;
    if (chain) {
      for (const n of chain.nodes) {
        try {
          (n as unknown as { disconnect: () => void }).disconnect();
        } catch {
          /* noop */
        }
      }
    }
    const sum = sumRef.current;
    if (sum) {
      try {
        sum.disconnect();
      } catch {
        /* noop */
      }
    }
    chainRef.current = null;
  }, []);

  const rebuildEnvChain = useCallback(
    (ctx: AudioContext, sum: GainNode, nextEnv: ListenEnv) => {
      disconnectEnvChain();
      sumRef.current = sum;
      const built = buildEnvChain(ctx as unknown as AudioContextLike, sum as unknown as AudioNodeLike, ctx.destination as unknown as AudioNodeLike, nextEnv);
      // buildEnvChain 이 sum.connect(dest) 를 직접 하므로 sum 은 disconnect 후 재연결된다
      chainRef.current = built;
    },
    [disconnectEnvChain],
  );

  const writeGainTargets = useCallback((mode: AB, useMatch: boolean, instant: boolean) => {
    const ctx = ctxRef.current;
    const lg = computeLoudnessMatchGains(inputLufs, outputLufs, useMatch);
    const hasBefore = !!buffersRef.current?.before;
    const b = mode === "before" && hasBefore ? lg.before : 0;
    const a = mode === "after" ? lg.after : 0;
    const bg = beforeGainRef.current;
    const ag = afterGainRef.current;
    if (ctx && bg && ag) {
      if (instant) {
        bg.gain.value = b;
        ag.gain.value = a;
      } else {
        bg.gain.setTargetAtTime(b, ctx.currentTime, 0.012);
        ag.gain.setTargetAtTime(a, ctx.currentTime, 0.012);
      }
    }
  }, [inputLufs, outputLufs]);

  const stopPlayback = useCallback(
    (reset: boolean) => {
      stopSources();
      disconnectEnvChain();
      beforeGainRef.current = null;
      afterGainRef.current = null;
      sumRef.current = null;
      playingRef.current = false;
      setPlaying(false);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      if (reset) {
        offsetRef.current = 0;
        setCur(0);
      }
    },
    [disconnectEnvChain, stopSources],
  );

  /* URL 이 바뀌면 완전히 초기화 */
  useEffect(() => {
    stopPlayback(true);
    buffersRef.current = null;
    buffersKeyRef.current = "";
    setFallback(false);
    setError(null);
    setDuration(0);
    durationRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey]);

  /* 언마운트 시 정리 */
  useEffect(() => {
    return () => {
      stopPlayback(true);
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tick = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || !playingRef.current) return;
    const t = Math.max(0, ctx.currentTime - startCtxTimeRef.current);
    const dur = durationRef.current;
    if (dur > 0 && t >= dur) {
      stopPlayback(true);
      return;
    }
    setCur(t);
    rafRef.current = requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopPlayback]);

  const ensureBuffers = useCallback(async (ctx: AudioContext): Promise<Buffers> => {
    const key = `${beforeUrl ?? ""}|${afterUrl}`;
    if (buffersRef.current && buffersKeyRef.current === key) return buffersRef.current;
    const [before, after] = await Promise.all([
      beforeUrl ? fetchDecode(ctx, beforeUrl).catch(() => null) : Promise.resolve(null),
      fetchDecode(ctx, afterUrl),
    ]);
    const bufs: Buffers = { before, after };
    buffersRef.current = bufs;
    buffersKeyRef.current = key;
    return bufs;
  }, [beforeUrl, afterUrl]);

  const startSources = useCallback(
    (ctx: AudioContext, bufs: Buffers, offset: number) => {
      stopSources();
      disconnectEnvChain();
      const beforeGain = ctx.createGain();
      const afterGain = ctx.createGain();
      const sum = ctx.createGain();
      beforeGain.gain.value = 0;
      afterGain.gain.value = 0;
      beforeGain.connect(sum);
      afterGain.connect(sum);
      const dur = Math.max(bufs.after.duration, bufs.before?.duration ?? 0);
      durationRef.current = dur;
      setDuration(dur);
      const off = Math.max(0, Math.min(offset, Math.max(0, dur - 0.05)));
      const t0 = ctx.currentTime + 0.03;
      const sources: AudioBufferSourceNode[] = [];
      if (bufs.before) {
        const sb = ctx.createBufferSource();
        sb.buffer = bufs.before;
        sb.connect(beforeGain);
        sb.start(t0, Math.min(off, Math.max(0, bufs.before.duration - 0.02)));
        sources.push(sb);
      }
      const sa = ctx.createBufferSource();
      sa.buffer = bufs.after;
      sa.connect(afterGain);
      sa.start(t0, Math.min(off, Math.max(0, bufs.after.duration - 0.02)));
      sa.onended = () => {
        if (!stoppingRef.current && playingRef.current && ctxRef.current && ctxRef.current.currentTime - startCtxTimeRef.current >= dur - 0.08) {
          stopPlayback(true);
        }
      };
      sources.push(sa);
      sourcesRef.current = sources;
      startCtxTimeRef.current = t0 - off;
      offsetRef.current = off;
      beforeGainRef.current = beforeGain;
      afterGainRef.current = afterGain;
      sumRef.current = sum;
      rebuildEnvChain(ctx, sum, envRef.current);
      writeGainTargets(abRef.current, matchRef.current, true);
      playingRef.current = true;
      setPlaying(true);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [disconnectEnvChain, rebuildEnvChain, stopPlayback, stopSources, tick, writeGainTargets],
  );

  const togglePlay = useCallback(async () => {
    setError(null);
    if (fallback) {
      const au = fallbackAudioRef.current;
      if (!au) return;
      if (au.paused) {
        try {
          await au.play();
          setPlaying(true);
        } catch {
          setPlaying(false);
        }
      } else {
        au.pause();
        setPlaying(false);
      }
      return;
    }
    if (playing) {
      // 일시정지 — 현재 위치 저장
      const ctx = ctxRef.current;
      if (ctx) offsetRef.current = Math.max(0, Math.min(durationRef.current, ctx.currentTime - startCtxTimeRef.current));
      stopPlayback(false);
      setCur(offsetRef.current);
      return;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) {
      setFallback(true);
      setError("이 브라우저에서는 Web Audio 를 쓸 수 없어 기본 플레이어로 전환했습니다.");
      return;
    }
    try {
      if (!ctxRef.current) ctxRef.current = new Ctor();
      const ctx = ctxRef.current;
      if (ctx.state === "suspended") await ctx.resume();
      setLoading(true);
      const bufs = await ensureBuffers(ctx);
      setLoading(false);
      startSources(ctx, bufs, offsetRef.current);
    } catch (e) {
      setLoading(false);
      // CORS/디코딩 실패 → 네이티브 <audio> 폴백(재생은 계속 가능)
      setFallback(true);
      setError("미리듣기 링크를 Web Audio 로 읽지 못해 기본 플레이어로 전환했습니다. (환경 필터는 사용할 수 없어요)");
      void e;
    }
  }, [ensureBuffers, fallback, playing, startSources, stopPlayback]);

  const switchAb = useCallback(
    (next: AB) => {
      if (next === "before" && !beforeUrl) return;
      if (next === abRef.current) return;
      abRef.current = next;
      setAbMode(next);
      writeGainTargets(next, matchRef.current, false);
    },
    [beforeUrl, writeGainTargets],
  );

  const onToggleMatch = useCallback(
    (checked: boolean) => {
      matchRef.current = checked;
      setMatchLm(checked);
      writeGainTargets(abRef.current, checked, false);
    },
    [writeGainTargets],
  );

  const onPickEnv = useCallback(
    (next: ListenEnv) => {
      envRef.current = next;
      setEnv(next);
      if (playingRef.current && ctxRef.current && sumRef.current) {
        rebuildEnvChain(ctxRef.current, sumRef.current, next);
      }
    },
    [rebuildEnvChain],
  );

  const onSeek = useCallback(
    (value: number) => {
      const v = Math.max(0, Math.min(durationRef.current || 0, value));
      offsetRef.current = v;
      setCur(v);
      if (playingRef.current && ctxRef.current && buffersRef.current) {
        startSources(ctxRef.current, buffersRef.current, v);
      }
    },
    [startSources],
  );

  /* 폴백 플레이어: 볼륨(음량 맞춤) + 소스 전환 */
  useEffect(() => {
    const au = fallbackAudioRef.current;
    if (!au) return;
    const g = computeLoudnessMatchGains(inputLufs, outputLufs, matchLm);
    au.volume = abMode === "before" ? Math.min(1, g.before) : Math.min(1, g.after);
  }, [fallback, abMode, matchLm, inputLufs, outputLufs, lufsKey]);

  const activePreset = ENV_PRESETS[env];
  const matchNote = useMemo(() => {
    if (!matchLm) return "음량 맞춤 꺼짐 — 원본과 마스터의 실제 음량 그대로 들려줍니다.";
    if (matchGains.reason === "no-data") return "음량(LUFS) 정보가 없어 0 dB 기준으로 비교합니다.";
    if (matchGains.reason === "equal") return "원본과 마스터의 음량이 이미 같습니다.";
    const diff = Math.abs(matchGains.deltaDb).toFixed(1);
    return `원본 ${inputLufs?.toFixed?.(1) ?? "-"} LUFS · 마스터 ${outputLufs?.toFixed?.(1) ?? "-"} LUFS — 큰 쪽을 ${diff} dB 줄여 같은 음량으로 맞췄습니다.`;
  }, [matchLm, matchGains, inputLufs, outputLufs]);

  return (
    <div className="mt-3 rounded-2xl border border-line bg-surface2 p-3" data-testid="ab-env-player">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="ab-switch" role="group" aria-label="원본과 마스터 전환">
          <button
            type="button"
            className={`ab-btn ${abMode === "before" ? "on" : ""}`}
            aria-pressed={abMode === "before"}
            disabled={!beforeUrl}
            onClick={() => switchAb("before")}
          >
            A · {beforeLabel}
          </button>
          <button
            type="button"
            className={`ab-btn after ${abMode === "after" ? "on" : ""}`}
            aria-pressed={abMode === "after"}
            onClick={() => switchAb("after")}
          >
            B · ✨ 마스터
          </button>
        </div>
        <label className="flex items-center gap-1.5 text-[0.74rem] font-bold">
          <input
            type="checkbox"
            checked={matchLm}
            onChange={(e) => onToggleMatch(e.target.checked)}
            data-testid="loudness-match-toggle"
          />
          🔊 음량 맞춤 A/B
        </label>
      </div>
      <p className="mt-1.5 text-[0.7rem] leading-relaxed text-muted" data-testid="fair-ab-note">
        🎚️ {FAIR_AB_NOTE}
      </p>
      <p className="mt-1 text-[0.68rem] leading-relaxed text-muted" data-testid="loudness-match-note">
        {matchNote}
      </p>

      {/* 4대 환경 가상 청음 */}
      <div className="mt-2.5 rounded-xl border border-line bg-surface p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-[0.72rem] font-extrabold">🎧 4대 환경 가상 청음</span>
          <span className="rounded-full border border-line px-2 py-0.5 text-[0.6rem] font-bold text-muted">미리듣기 전용</span>
        </div>
        <div
          className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4"
          role="group"
          aria-label="4대 환경 가상 청음"
          data-testid="listen-env-bar"
        >
          {LISTEN_ENV_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              data-env={id}
              aria-pressed={env === id}
              onClick={() => onPickEnv(id)}
              className={`min-h-[42px] rounded-[10px] border px-2 py-1.5 text-[0.7rem] font-bold leading-tight ${
                env === id
                  ? "border-emerald-400/70 bg-emerald-50 text-emerald-900"
                  : "border-line bg-surface2 text-muted"
              }`}
            >
              {ENV_PRESETS[id].label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[0.68rem] leading-relaxed text-muted" data-testid="env-status">
          {activePreset.description}
        </p>
        <p className="mt-0.5 text-[0.64rem] leading-relaxed text-muted">
          미리듣기 전용 · 저장되는 WAV 파일에는 적용되지 않습니다
        </p>
      </div>

      {/* 트랜스포트 */}
      {fallback ? (
        <div className="mt-2.5">
          {beforeUrl ? (
            <audio controls src={abMode === "before" ? beforeUrl : afterUrl} className="w-full" ref={fallbackAudioRef} />
          ) : (
            <audio controls src={afterUrl} className="w-full" ref={fallbackAudioRef} />
          )}
        </div>
      ) : (
        <div className="mt-2.5 flex items-center gap-2">
          <button type="button" className="btn shrink-0" onClick={() => void togglePlay()} disabled={loading} data-testid="ab-play-btn">
            {loading ? "불러오는 중…" : playing ? "⏸ 일시정지" : "▶ 재생"}
          </button>
          <span className="w-9 shrink-0 text-right font-mono text-[0.68rem]">{fmtTime(cur)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0.01, duration || 0)}
            step={0.1}
            value={Math.min(cur, duration || 0)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="min-w-0 flex-1"
            aria-label="재생 위치"
            disabled={!duration}
          />
          <span className="w-9 shrink-0 font-mono text-[0.68rem]">{fmtTime(duration)}</span>
        </div>
      )}
      {error ? (
        <p className="mt-1.5 text-[0.68rem] leading-relaxed text-amber-700" data-testid="ab-env-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
