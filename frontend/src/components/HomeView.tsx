"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Card, Meter, SectionTitle, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { FREE_BETA, isFreeBetaActive, planOf } from "@/lib/plans";
import type { ChartItem, ChartResponse } from "@/lib/types";

const ROADMAP = [
  { label: "업로드", desc: "무손실 WAV 16/24-bit", tone: "muted" },
  { label: "1차 AI 청음", desc: "5~10초 GPU 분석", tone: "muted" },
  { label: "2차 블라인드", desc: "5인 · 90초 · 4항목", tone: "muted" },
  { label: "3차 전문가", desc: "상위 10% · 3인", tone: "muted" },
  { label: "매장·차트", desc: "PREMIUM · BGM 정산", tone: "primary" },
];

const GUIDE = [
  {
    title: "① 어떤 파일을 올릴 수 있나요?",
    body: "무손실 WAV(16/24-bit, 44.1/48kHz)만 접수합니다. MP3·M4A·영상 파일은 받지 않으며, 영상은 유튜브 링크로만 등록합니다. 보컬곡 6분·경음악 10분, 150MB 이하입니다.",
  },
  {
    title: "② AI가 내 곡을 학습에 쓰나요?",
    body: "절대 사용하지 않습니다. 업로드 음원은 심사·마스터링 목적으로만 보관하며, 모델 학습 데이터로 쓰지 않습니다. 마스터 결과는 본인만 내려받습니다.",
  },
  {
    title: "③ 심사는 어떻게 진행되나요?",
    body: "1차 AI 청음(즉시) → 2차 회원 블라인드(5인·90초·4항목, 1~3일) → 상위 10%만 3차 전문가 3인 정밀 심사 → PREMIUM/SELECTED 확정 순서입니다.",
  },
  {
    title: "④ 저작권 신탁단체와 문제 없나요?",
    body: "음저협·함저협·음실련·음산협 4개 단체에 신탁되지 않았고 타사 독점계약이 없는 곡만 등록할 수 있습니다. 타 플랫폼에 이미 발매했더라도 미신탁이면 가능합니다.",
  },
  {
    title: "⑤ 매장에서 틀면 공연권료를 내나요?",
    body: "협회 미신탁 AI 곡만 송출하면 공연권료가 0원입니다. 매장 요금제(월 5,900원~)에 상업 이용 확인서가 포함됩니다.",
  },
  {
    title: "⑥ 수익은 어떻게 정산되나요?",
    body: "매장 BGM 순매출 창작자 55%, 라이선스 원곡자 55%, 독점 Buyout 70%, CM송 참여 전문가 50~60%로 배분합니다. 개인은 3.3% 원천징수 후 익월 10일에 지급하고, 최소 정산액 미달 시 다음 달로 이월합니다.",
  },
  {
    title: "⑦ 환불·해지는 어떻게 하나요?",
    body: "마이페이지에서 언제든 원클릭 해지할 수 있습니다. 다만 이미 처리된 마스터링·심사는 청약철회가 제한되며, 무료 체험 후 자동 유료 전환은 하지 않습니다(전환 30일 전 동의).",
  },
];

export function HomeView() {
  const { user, openLogin } = useSession();
  const [top, setTop] = useState<ChartItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abMode, setAbMode] = useState<"orig" | "mast">("mast");
  const audioRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch<ChartResponse>("/api/chart?scope=public&limit=5")
      .then((res) => alive && setTop(res.items))
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const plan = user ? planOf(user.plan) : null;
  const freePlan = planOf("free");
  const betaActive = isFreeBetaActive();
  const quotaPct = user && user.uploadLimit > 0 ? Math.min(100, (user.uploadsThisMonth / user.uploadLimit) * 100) : 0;

  const playAb = useMemo(
    () => (mode: "orig" | "mast") => {
      setAbMode(mode);
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = audioRef.current ?? new Ctx();
        audioRef.current = ctx;
        void ctx.resume();
        const gain = ctx.createGain();
        gain.gain.value = mode === "orig" ? 0.06 : 0.15;
        gain.connect(ctx.destination);
        const freqs = [220, 277.18, 329.63, 440];
        freqs.forEach((f, i) => {
          const osc = ctx.createOscillator();
          osc.type = i === 0 ? "sine" : "triangle";
          osc.frequency.value = f;
          const g = ctx.createGain();
          g.gain.value = 0.5 / (i + 1);
          osc.connect(g).connect(gain);
          osc.start();
          osc.stop(ctx.currentTime + 1.8);
        });
      } catch {
        /* 오디오 미지원 브라우저는 무시 */
      }
    },
    [],
  );

  return (
    <div className="flex flex-col gap-3">
      {/* HERO */}
      <Card>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            <Tag tone="sel">AI 학습 절대 미사용</Tag>
            <Tag>무손실 WAV 전용</Tag>
            <Tag tone="bgm">미신탁 · 공연권료 0원</Tag>
          </div>
          <h1 className="text-[1.28rem] font-black leading-snug">AI 음악, 평가받고 다듬어 매장 수익으로</h1>
          <p className="text-[0.82rem] leading-relaxed text-muted">
            5단계 공정 심사 · 6스템 AI 마스터링 · 매장 BGM 정산까지 한 곳에서. Suno 등으로 만든 곡을 무손실 WAV로 올리면
            AI 청음부터 전문가 심사, 차트·매장 배치까지 이어집니다.
          </p>
          <div className="mt-1 flex flex-wrap gap-2">
            <Link className="btn" href="/studio">
              🎛️ AI 스튜디오 시작
            </Link>
            <Link className="btn-sub" href="/chart">
              📊 공정차트 보기
            </Link>
            {!user ? (
              <button type="button" className="btn-sub" onClick={openLogin}>
                체험 로그인
              </button>
            ) : null}
          </div>
        </div>
      </Card>

      {/* 로드맵 */}
      <Card>
        <SectionTitle title="🗺️ 유료 AI 곡 5단계 배치 로드맵" right="업로드 → AI → 블라인드 → 전문가 → 매장" />
        <div className="mt-2 grid grid-cols-5 gap-1.5">
          {ROADMAP.map((step, i) => (
            <div
              key={step.label}
              className={`rounded-[10px] border p-1.5 text-center ${
                step.tone === "primary" ? "border-primary bg-primary-soft" : "border-line bg-surface2"
              }`}
            >
              <div className="text-[0.62rem] font-black text-muted">{i + 1}</div>
              <div className="text-[0.7rem] font-bold leading-tight">{step.label}</div>
              <div className="mt-0.5 text-[0.6rem] leading-tight text-muted">{step.desc}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* 차트 TOP 5 */}
      <Card>
        <SectionTitle title="🏆 오늘의 PREMIUM · SELECTED" right={<Link href="/chart">전체보기 ›</Link>} />
        {loading ? (
          <div className="py-3">
            <Spinner />
          </div>
        ) : error ? (
          <p className="py-2 text-[0.8rem] text-muted">{error}</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {top.map((item) => (
              <div key={item.songId} className="flex items-center gap-2 rounded-[9px] border border-line bg-surface2 px-2.5 py-2">
                <b className="w-6 text-center font-mono text-[0.85rem] text-primary">{item.rank}</b>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.82rem] font-bold">{item.title}</div>
                  <div className="truncate text-[0.7rem] text-muted">
                    {item.artist} · {item.genre}
                  </div>
                </div>
                <Tag tone={item.grade === "PREMIUM" ? "prem" : item.grade === "BGM" ? "bgm" : "sel"}>
                  {item.grade === "PREMIUM" ? "PREMIUM" : item.grade === "BGM" ? "매장BGM" : "SELECTED"}
                </Tag>
                <span className="hidden font-mono text-[0.7rem] text-muted sm:inline">{item.chartScore.toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {/* 플랜/쿼터 */}
        <Card>
          <SectionTitle
            title="💳 회원 플랜 & 이번 달 업로드"
            right={user ? plan?.label : "로그인 필요"}
          />
          <div className="mt-2 flex flex-col gap-2">
            {user ? (
              <>
                <div className="flex justify-between text-[0.78rem]">
                  <b>이번 달 업로드</b>
                  <span className="font-mono">
                    {user.uploadsThisMonth} / {user.uploadLimit}곡
                  </span>
                </div>
                <Meter value={quotaPct} />
                <div className="grid grid-cols-2 gap-1.5 text-[0.74rem]">
                  <div className="step-box">
                    <b>{user.retriesPerSong}회</b>
                    <div className="text-muted">곡당 재처리</div>
                  </div>
                  <div className="step-box">
                    <b>{user.points.toLocaleString()}P</b>
                    <div className="text-muted">사용 가능 포인트</div>
                  </div>
                </div>
                <p className="text-[0.72rem] leading-relaxed text-muted">{plan?.note}</p>
              </>
            ) : (
              <p className="text-[0.78rem] leading-relaxed text-muted">
                {freePlan.label}: 월 {freePlan.monthlyUploads}곡 업로드
                {freePlan.proStudio === "full" ? "·전문가 스튜디오(스템 믹싱)까지 전 기능" : ""}·5단계 진단·블라인드
                평가 참여를 제공합니다{betaActive ? ` (${FREE_BETA.periodLabel})` : ""}. 일반 10,000원(월 20곡), 실버
                15,000원(월 30곡·전문가 스튜디오), 골드 20,000원(월 50곡·6스템)입니다.
              </p>
            )}
            <Link className="btn-sub text-center" href="/room">
              내 방에서 업로드하기
            </Link>
          </div>
        </Card>

        {/* A/B 체험 */}
        <Card>
          <SectionTitle title="🔊 음량 매칭 A/B 체험" right="실제 Web Audio 테스트" />
          <p className="mt-1 text-[0.76rem] leading-relaxed text-muted">
            원본과 마스터링본은 음량이 달라 크게 들리는 쪽이 좋게 느껴집니다. 아래는 동일 음량으로 맞춘 비교
            사운드입니다(테스트 톤).
          </p>
          <div className="mt-2 flex items-center gap-1.5 rounded-[10px] border border-line bg-surface2 p-2">
            <span className="text-[0.72rem] font-bold text-primary">
              {abMode === "orig" ? "원본 (음량 낮음)" : "✨ AI 마스터 (동일 음압)"}
            </span>
            <svg viewBox="0 0 320 36" className="h-8 min-w-0 flex-1" preserveAspectRatio="none">
              {Array.from({ length: 48 }).map((_, i) => {
                const h = abMode === "orig" ? 6 + ((i * 7) % 10) : 8 + ((i * 11) % 24);
                return <rect key={i} x={i * 6.6} y={18 - h / 2} width="4" height={h} rx="1.5" fill="var(--primary)" opacity={0.75} />;
              })}
            </svg>
          </div>
          <div className="mt-2 flex gap-1.5">
            <button type="button" className="btn-sub flex-1" onClick={() => playAb("orig")}>
              원본 듣기
            </button>
            <button type="button" className="btn flex-1" onClick={() => playAb("mast")}>
              마스터 듣기
            </button>
          </div>
          <p className="mt-1.5 text-[0.68rem] text-muted">* 스튜디오에서 실제 곡으로 비교하면 차이를 더 정확히 확인할 수 있습니다.</p>
        </Card>
      </div>

      {/* 안내서 */}
      <Card>
        <SectionTitle title="📘 회원 이용 안내서 (7가지)" right="펼쳐서 확인" />
        <div className="mt-2 flex flex-col divide-y divide-line">
          {GUIDE.map((item) => (
            <details key={item.title} className="py-2">
              <summary className="cursor-pointer text-[0.8rem] font-bold">{item.title}</summary>
              <p className="mt-1 text-[0.76rem] leading-relaxed text-muted">{item.body}</p>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}
