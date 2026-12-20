"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, SectionTitle } from "@/components/ui";

type DemoMode = "before" | "after";

interface DemoSample {
  id: string;
  title: string;
  before: string;
  after: string;
  /** 원음 음량 (LUFS, ffmpeg ebur128 실측) */
  lb: number;
  /** 믹싱 후 음량 (LUFS) */
  la: number;
}

/* public/demos/*.mp3 — MUZITONG 실제 AI 곡 하이라이트 3곡 (AI MIXMASTER 와 동일 음원) */
const DEMOS: DemoSample[] = [
  { id: "kpop", title: "K-POP · 댄스 팝", before: "/demos/kpop_before.mp3", after: "/demos/kpop_after.mp3", lb: -14.8, la: -14.0 },
  { id: "ballad", title: "발라드 · 보컬 감성", before: "/demos/ballad_before.mp3", after: "/demos/ballad_after.mp3", lb: -15.3, la: -14.0 },
  { id: "pophiphop", title: "팝 · 힙합 · 기타", before: "/demos/pophiphop_before.mp3", after: "/demos/pophiphop_after.mp3", lb: -14.9, la: -14.0 },
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** 음량 매칭(A/B) — 큰 쪽의 볼륨을 낮춰 두 버전을 같은 음량으로 비교 */
function matchedVolume(d: DemoSample, mode: DemoMode, matchLm: boolean): number {
  if (!matchLm) return 1;
  if (mode === "after" && d.la > d.lb) return clamp01(Math.pow(10, (d.lb - d.la) / 20));
  if (mode === "before" && d.lb > d.la) return clamp01(Math.pow(10, (d.la - d.lb) / 20));
  return 1;
}

/**
 * 1단계 상단 — BEFORE / AFTER 샘플 듣기 카드.
 * 한 개의 공유 <audio> 로 3곡을 재생하고, A(원음)/B(믹싱 후) 전환 시 재생 위치를 유지한다.
 */
export function SampleDemos() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [curId, setCurId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [modes, setModes] = useState<Record<string, DemoMode>>({
    kpop: "after",
    ballad: "after",
    pophiphop: "after",
  });
  const [matchLm, setMatchLm] = useState(true);
  const pendingSeek = useRef<{ time: number; play: boolean } | null>(null);

  /* 음량 매칭 변경 시 현재 재생 중인 곡 볼륨에 즉시 반영 */
  useEffect(() => {
    const au = audioRef.current;
    if (!au || !curId) return;
    const d = DEMOS.find((x) => x.id === curId);
    if (!d) return;
    au.volume = matchedVolume(d, modes[curId] ?? "after", matchLm);
  }, [curId, modes, matchLm]);

  /* 컴포넌트가 사라지면 재생 중지 */
  useEffect(() => {
    return () => {
      const au = audioRef.current;
      if (au) au.pause();
    };
  }, []);

  const togglePlay = useCallback(
    (id: string) => {
      const d = DEMOS.find((x) => x.id === id);
      const au = audioRef.current;
      if (!d || !au) return;
      const mode = modes[id] ?? "after";

      if (curId === id) {
        if (!au.paused) {
          au.pause();
        } else {
          void au
            .play()
            .then(() => setPlaying(true))
            .catch(() => setPlaying(false));
        }
        return;
      }

      /* 다른 곡이 재생 중이면 멈추고 새 곡을 처음부터 재생 */
      au.pause();
      pendingSeek.current = null;
      au.src = mode === "before" ? d.before : d.after;
      au.volume = matchedVolume(d, mode, matchLm);
      setCurId(id);
      setPlaying(true);
      void au
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    },
    [curId, modes, matchLm],
  );

  const switchMode = useCallback(
    (id: string, mode: DemoMode) => {
      const d = DEMOS.find((x) => x.id === id);
      if (!d) return;
      if ((modes[id] ?? "after") === mode) return;
      setModes((prev) => ({ ...prev, [id]: mode }));

      /* 현재 듣고 있는 곡이면 재생 위치·재생 상태를 유지한 채 소스만 바꾼다 */
      if (curId !== id) return;
      const au = audioRef.current;
      if (!au) return;
      const time = au.currentTime || 0;
      const wasPlaying = !au.paused && !au.ended;
      pendingSeek.current = { time, play: wasPlaying };
      au.volume = matchedVolume(d, mode, matchLm);
      au.src = mode === "before" ? d.before : d.after;
      au.load();
    },
    [curId, modes, matchLm],
  );

  return (
    <Card>
      <SectionTitle
        title="🎧 BEFORE / AFTER 샘플 듣기"
        right={
          <label className="demo-lm">
            <input type="checkbox" checked={matchLm} onChange={(e) => setMatchLm(e.target.checked)} />
            <span>🔊 음량 매칭 (A/B)</span>
          </label>
        }
      />
      <p className="mt-1.5 text-[0.78rem] leading-relaxed text-muted">
        내 곡을 올리기 전에, 준비된 샘플 곡으로 원음과 믹싱 후를 먼저 비교해 보세요. A/B 전환 시 듣던 위치가 그대로 유지돼요.
      </p>

      <div className="demo-grid mt-3">
        {DEMOS.map((d) => {
          const mode = modes[d.id] ?? "after";
          const isPlaying = curId === d.id && playing;
          return (
            <div key={d.id} className={`demo-card ${isPlaying ? "is-playing" : ""}`} data-demo={d.id}>
              <div>
                <div className="demo-name">{d.title}</div>
                <div className="demo-stat">
                  원음 {d.lb.toFixed(1)} → 믹싱 후 {d.la.toFixed(1)} LUFS
                </div>
              </div>
              <div className="demo-ctl">
                <button
                  type="button"
                  className={`demo-play ${isPlaying ? "on" : ""}`}
                  aria-pressed={isPlaying}
                  aria-label={`${d.title} ${isPlaying ? "일시정지" : "재생"}`}
                  onClick={() => togglePlay(d.id)}
                >
                  {isPlaying ? "⏸ 일시정지" : "▶ 재생"}
                </button>
                <div className="ab-switch" role="group" aria-label={`${d.title} 원음/믹싱 후 전환`}>
                  <button
                    type="button"
                    className={`ab-btn ${mode === "before" ? "on" : ""}`}
                    aria-pressed={mode === "before"}
                    onClick={() => switchMode(d.id, "before")}
                  >
                    A · 원음
                  </button>
                  <button
                    type="button"
                    className={`ab-btn after ${mode === "after" ? "on" : ""}`}
                    aria-pressed={mode === "after"}
                    onClick={() => switchMode(d.id, "after")}
                  >
                    B · 믹싱 후
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="demo-note">MUZITONG 실제 AI 곡 하이라이트 · 실제 마스터링과 같은 기준(-14 LUFS · -1 dBTP)으로 처리</p>

      <audio
        ref={audioRef}
        preload="none"
        playsInline
        className="hidden"
        onLoadedMetadata={(e) => {
          const p = pendingSeek.current;
          if (!p) return;
          pendingSeek.current = null;
          const au = e.currentTarget;
          try {
            au.currentTime = Math.min(p.time, Number.isFinite(au.duration) ? au.duration : p.time);
          } catch {
            /* 메타데이터 없음 */
          }
          if (p.play) {
            void au
              .play()
              .then(() => setPlaying(true))
              .catch(() => setPlaying(false));
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurId(null);
        }}
      />
    </Card>
  );
}
