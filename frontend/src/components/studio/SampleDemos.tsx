"use client";

import { useState } from "react";
import { Card, SectionTitle } from "@/components/ui";
import { AbEnvPlayer } from "./AbEnvPlayer";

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

/* public/demos/*.mp3 — MUZITONG 실제 AI 곡 하이라이트 3곡 (AI MIX MASTERING 과 동일 음원) */
const DEMOS: DemoSample[] = [
  { id: "kpop", title: "K-POP · 댄스 팝", before: "/demos/kpop_before.mp3", after: "/demos/kpop_after.mp3", lb: -14.8, la: -14.0 },
  { id: "ballad", title: "발라드 · 보컬 감성", before: "/demos/ballad_before.mp3", after: "/demos/ballad_after.mp3", lb: -15.3, la: -14.0 },
  { id: "pophiphop", title: "팝 · 힙합 · 기타", before: "/demos/pophiphop_before.mp3", after: "/demos/pophiphop_after.mp3", lb: -14.9, la: -14.0 },
];

/**
 * 1단계 상단 — BEFORE / AFTER 샘플 듣기 카드.
 * 곡을 고르면 Web Audio 기반 비교 플레이어(음량 맞춤 A/B · 4대 환경 가상 청음)로
 * 원음과 믹싱 후를 같은 음량에서 번갈아 들을 수 있다.
 */
export function SampleDemos() {
  const [selected, setSelected] = useState<string>("kpop");
  const current = DEMOS.find((d) => d.id === selected) ?? DEMOS[0];

  return (
    <Card>
      <SectionTitle title="🎧 BEFORE / AFTER 샘플 듣기" right={<span className="text-[0.68rem] font-bold text-muted">실제 샘플 3곡</span>} />
      <p className="mt-1.5 text-[0.78rem] leading-relaxed text-muted">
        내 곡을 올리기 전에, 준비된 샘플 곡으로 원음과 믹싱 후를 먼저 비교해 보세요. 아래 플레이어에서{" "}
        <b className="text-ink">음량 맞춤 A/B</b> 와 <b className="text-ink">4대 환경 가상 청음</b>으로 들어 볼 수 있어요.
      </p>

      <div className="demo-grid mt-3">
        {DEMOS.map((d) => {
          const on = d.id === current.id;
          return (
            <div key={d.id} className={`demo-card ${on ? "is-playing" : ""}`} data-demo={d.id}>
              <div>
                <div className="demo-name">{d.title}</div>
                <div className="demo-stat">
                  원음 {d.lb.toFixed(1)} → 믹싱 후 {d.la.toFixed(1)} LUFS
                </div>
              </div>
              <div className="demo-ctl">
                <button
                  type="button"
                  className={`demo-play ${on ? "on" : ""}`}
                  aria-pressed={on}
                  aria-label={`${d.title} 비교 듣기`}
                  onClick={() => setSelected(d.id)}
                >
                  {on ? "🎧 듣는 중" : "🎧 비교 듣기"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <AbEnvPlayer
        key={current.id}
        beforeUrl={current.before}
        afterUrl={current.after}
        beforeLabel="원음"
        inputLufs={current.lb}
        outputLufs={current.la}
      />

      <p className="demo-note">MUZITONG 실제 AI 곡 하이라이트 · 실제 마스터링과 같은 기준(-14 LUFS · -1 dBTP)으로 처리</p>
    </Card>
  );
}
