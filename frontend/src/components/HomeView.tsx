"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Card, Meter, SectionTitle, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  FREE_BETA,
  PRICING_POSITION_NOTICE,
  SETTLEMENT_POLICY,
  isFreeBetaActive,
  planOf,
  positionCards,
} from "@/lib/plans";
import { LINKED_APPS, SHORTFORM_MV_URL } from "@/lib/linked-apps";
import type { ChartItem, ChartResponse } from "@/lib/types";

/**
 * 🧭 홈 전면 서비스 카테고리 — 카드 하나가 기능 하나.
 * 누르면 곧바로 그 기능을 하는 곳으로 이동한다(외부 앱은 새 탭).
 * badgeTone: free(무료) · info(참여·전문가) · gold(체험)
 * 실제로 동작하는 기능만 적는다.
 */
const SERVICE_CATEGORIES: {
  id: string;
  emoji: string;
  title: string;
  /** 맨 위 바로가기 줄에 쓰는 짧은 이름 */
  short: string;
  desc: string;
  badge: string;
  badgeTone: "free" | "info" | "gold";
  how: string;
  cta: string;
  href: string;
  external?: boolean;
}[] = [
  {
    id: "mix",
    emoji: "🎚️",
    title: "무료 믹싱·마스터링",
    short: "믹싱·마스터링",
    desc: "Suno WAV를 올리면 AI가 EQ·음압을 스트리밍 표준으로 맞춰요",
    badge: "무료",
    badgeTone: "free",
    how: "WAV 올리기 → 장르 선택 → 전·후 비교 → 저장",
    cta: "스튜디오 열기",
    href: "/studio",
  },
  {
    id: "lyrics",
    emoji: "✍️",
    title: "무료 가사·프롬프트",
    short: "가사·프롬프트",
    desc: "시적 한국어 가사와 Suno 스타일 프롬프트를 만들어요",
    badge: "무료 · 로그인 없이",
    badgeTone: "free",
    how: "주제·줄거리만 고르면 완편 가사가 나와요",
    cta: "가사 만들기",
    href: "/studio?sph=1",
  },
  {
    id: "mv",
    emoji: "🎬",
    title: "무료 숏폼영상 만들기",
    short: "숏폼영상 만들기",
    desc: "음원·가사로 9:16 쇼츠 MV 만들기",
    badge: "무료 체험",
    badgeTone: "gold",
    how: "새 탭에서 열려요 · 가사는 주소로만 전달",
    cta: "숏폼영상 만들기",
    href: SHORTFORM_MV_URL,
    external: true,
  },
  {
    id: "score",
    emoji: "🎼",
    title: "무료 악보 만들기",
    short: "악보 만들기",
    desc: "내 곡을 악보 PDF·MusicXML로 만들고 사이트에서 직접 고쳐요",
    badge: "월 5곡 무료",
    badgeTone: "free",
    how: "내 방 곡 카드의 '악보 만들기' — 2~6분",
    cta: "악보 만들기",
    href: "/room?score=1",
  },
  {
    id: "chart",
    emoji: "📊",
    title: "공정차트",
    short: "공정차트",
    desc: "AI 청음 → 블라인드 → 전문가 심사를 거친 곡 순위",
    badge: "무료 보기",
    badgeTone: "info",
    how: "곡을 누르면 60초 미리듣기와 점수 확인",
    cta: "차트 보기",
    href: "/chart",
  },
  {
    id: "blind",
    emoji: "🎧",
    title: "블라인드 심사",
    short: "블라인드",
    desc: "90초 듣고 4항목(1~10점)으로 회원이 직접 채점해요",
    badge: "회원 참여",
    badgeTone: "info",
    how: "배정된 곡을 듣고 점수만 매기면 돼요",
    cta: "평가 시작",
    href: "/blind",
  },
  {
    id: "bgm",
    emoji: "🏪",
    title: "매장 BGM",
    short: "매장 BGM",
    desc: "협회 미신탁 AI 곡으로 업종·시간대별 매장 음악 편성",
    badge: "미리듣기 무료",
    badgeTone: "info",
    how: "업종·시간대·장르를 고르면 바로 편성 · 60초 미리듣기",
    cta: "BGM 편성",
    href: "/bgm",
  },
  {
    id: "expert",
    emoji: "🎓",
    title: "전문가 콘솔",
    short: "전문가",
    desc: "블라인드 75점↑·상위 10% 곡을 3인이 정밀 심사해요",
    badge: "전문가",
    badgeTone: "info",
    how: "배정된 곡에 항목별 점수와 코멘트 작성",
    cta: "콘솔 열기",
    href: "/expert",
  },
];

const ROADMAP = [
  { label: "업로드", desc: "무손실 WAV 16/24-bit", tone: "muted" },
  { label: "1차 AI 청음", desc: "5~10초 GPU 분석", tone: "muted" },
  { label: "2차 블라인드", desc: "5인 · 90초 · 4항목", tone: "muted" },
  { label: "3차 전문가", desc: "블라인드 75점↑·상위 10% · 3인", tone: "muted" },
  { label: "매장·차트", desc: "PREMIUM · BGM 정산", tone: "primary" },
];

const STUDIO_STEPS = [
  { n: 1, title: "곡 올리기", desc: "Suno 등으로 만든 WAV를 끌어다 놓기만 하면 돼요." },
  { n: 2, title: "AI 믹싱·마스터링", desc: "장르만 고르면 음색·음압을 스트리밍 표준에 맞춰요." },
  { n: 3, title: "전/후 비교 · WAV 저장", desc: "음량을 맞춘 A/B로 듣고 무손실 WAV로 저장하세요." },
];

const FEATURES = [
  {
    icon: "🎯",
    title: "원클릭 AI 마스터링",
    desc: "장르를 고르면 AI가 EQ·컴프·리미팅을 자동으로 세팅합니다. 음향을 몰라도 2~4분이면 끝나요.",
  },
  {
    icon: "🎚️",
    title: "6밴드 콘솔 · 레퍼런스 매칭",
    desc: "좋아하는 상업 음반을 기준곡으로 올리면 톤 밸런스를 그쪽으로 맞춰 줍니다. 세밀 조절도 열려 있어요.",
  },
  {
    icon: "🔊",
    title: "음량 맞춘 진짜 A/B 비교",
    desc: "소리만 커진 착시 없이 원본과 마스터를 같은 음량으로 번갈아 들으며 차이를 확인합니다.",
  },
];

const GUIDE = [
  {
    title: "① 어떤 파일을 올릴 수 있나요?",
    body: "무손실 WAV(16/24-bit, 44.1/48kHz)만 접수합니다. MP3·M4A·영상 파일은 받지 않으며, MP3·FLAC는 무손실 WAV로 변환해 올려 주세요. 영상은 유튜브 링크로만 등록합니다. 보컬곡 6분·경음악 10분, 150MB 이하입니다.",
  },
  {
    title: "② AI가 내 곡을 학습에 쓰나요?",
    body: "절대 사용하지 않습니다. 업로드 음원은 심사·마스터링 목적으로만 보관하며, 모델 학습 데이터로 쓰지 않습니다. 마스터 결과는 본인만 내려받습니다.",
  },
  {
    title: "③ 심사는 어떻게 진행되나요?",
    body: "1차 AI 청음(즉시) → 2차 회원 블라인드(5인·90초·4항목, 1~3일) → 3차 진출 판정(점수 있는 곡 30곡 미만: 블라인드 75점 이상 / 30곡 이상: 상위 10%) → 3차 전문가 3인 정밀 심사 → PREMIUM/SELECTED 확정 순서입니다. 3차에 들지 못하면 OPEN 등급이 되며 일반 차트·매장 BGM에는 노출되지 않습니다.",
  },
  {
    title: "④ 저작권 신탁단체와 문제 없나요?",
    body: "음저협·함저협·음실련·음산협 4개 단체에 신탁되지 않았고 타사 독점계약이 없는 곡만 등록할 수 있습니다. 타 플랫폼에 이미 발매했더라도 미신탁이면 가능합니다.",
  },
  {
    title: "⑤ 매장에서 틀면 공연권료를 내나요?",
    body: "협회 미신탁 AI 곡만 송출하면 공연권료가 0원입니다. 매장 요금제(월 5,900원~)는 유료 결제·구독 기능이 준비 중이며, 도입 시 상업 이용 확인서가 포함됩니다.",
  },
  {
    title: "⑥ 수익은 어떻게 정산되나요?",
    body: `${SETTLEMENT_POLICY.shareText}로 배분합니다. 그 밖에 라이선스 원곡자 55%, 독점 Buyout 70%, CM송 참여 전문가 50~60%로 배분합니다. ${SETTLEMENT_POLICY.netSalesText} 수익은 ${SETTLEMENT_POLICY.accrualText} ${SETTLEMENT_POLICY.cashText} ${SETTLEMENT_POLICY.pointText} ${SETTLEMENT_POLICY.carryOverText} ${SETTLEMENT_POLICY.statusText}`,
  },
  {
    title: "⑦ 환불·해지는 어떻게 하나요?",
    body: "현재는 유료 결제·구독 기능이 아직 없어 청구되는 요금이나 해지할 구독이 없습니다. 유료 요금제는 준비 중이며, 도입 시 결제 전에 환불·해지·청약철회 기준을 안내하고 무료 체험 후 자동 유료 전환은 하지 않습니다.",
  },
];

/** 히어로용 장식 파형 (CSS 애니메이션) */
function HeroWave() {
  const bars = [0.35, 0.55, 0.8, 0.5, 0.95, 0.65, 0.4, 0.85, 1, 0.6, 0.45, 0.75, 0.92, 0.5, 0.7, 0.38, 0.82, 0.58, 0.9, 0.48, 0.66, 0.34];
  return (
    <div className="wave" aria-hidden="true">
      {bars.map((h, i) => (
        <i key={i} style={{ ["--h" as string]: String(h), ["--i" as string]: String(i) }} />
      ))}
    </div>
  );
}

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
  // 관리자 계정은 월 업로드 한도를 적용하지 않는다(무제한 표시).
  const adminUnlimited = Boolean(user && (user.role === "admin" || user.admin));
  const quotaPct = user && !adminUnlimited && user.uploadLimit > 0 ? Math.min(100, (user.uploadsThisMonth / user.uploadLimit) * 100) : 0;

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
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* ============ 🧭 첫 화면 바로가기 — 스크롤 없이 바로 누른다 ============ */}
      <nav className="svc-quick" aria-label="서비스 바로가기" data-svc-quick>
        {SERVICE_CATEGORIES.map((c) => {
          const inner = (
            <>
              <span aria-hidden="true">{c.emoji}</span>
              {c.short}
            </>
          );
          return c.external ? (
            <a key={c.id} href={c.href} target="_blank" rel="noopener noreferrer" aria-label={`${c.short} (새 탭)`}>
              {inner}
            </a>
          ) : (
            <Link key={c.id} href={c.href}>
              {inner}
            </Link>
          );
        })}
        <a href="#guide">
          <span aria-hidden="true">📘</span>
          앱 안내서
        </a>
      </nav>

      {/* ============ HERO ============ */}
      <section className="hero">
        <span className="hero-glow g1" aria-hidden="true" />
        <span className="hero-glow g2" aria-hidden="true" />
        <div className="relative z-10 grid gap-7 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:gap-10">
          <div>
            <div className="flex flex-wrap gap-2">
              <span className="hero-chip">✨ 한국AI음악협회 공식</span>
              <span className="hero-chip">🔒 AI 학습 미사용</span>
              {betaActive ? <span className="hero-chip gold">🎁 무료 오픈 베타 · 월 5곡 무료</span> : null}
              <Link href="/studio?sph=1" className="hero-chip gold">
                ✍️ Suno용 한국어 발음·보컬 명료도 최적화 · 고퀄리티 시적 가사 & 프롬프트 무료 생성
              </Link>
            </div>

            <h1 className="hero-title">
              당신의 AI 음악을,
              <br />
              <span className="hero-accent">무대에 올릴 사운드로.</span>
            </h1>
            <p className="hero-sub">
              Suno 등으로 만든 곡을 WAV로 올리면 AI 믹싱·마스터링부터 5단계 공정 심사, 차트와 매장 BGM 수익까지 한 곳에서
              이어집니다.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Link href="/studio" className="btn btn-lg hero-cta">
                🎵 내 곡 올리고 무료로 시작
              </Link>
              <Link href="/chart" className="hero-ghost">
                📊 공정차트 보기
              </Link>
              {!user ? (
                <button type="button" className="hero-ghost" onClick={openLogin}>
                  로그인 · 무료 가입
                </button>
              ) : null}
            </div>
            <p className="hero-note">
              {betaActive
                ? `무료 오픈 베타 ${FREE_BETA.periodLabel} · 월 ${FREE_BETA.monthlyUploads}곡 무료 · 무손실 WAV 전용`
                : "무손실 WAV 16/24-bit 전용 · 보컬 6분 / 연주곡 10분 · 150MB 이하"}
            </p>
          </div>

          {/* 히어로 글래스 패널: 파형 + 3단계 */}
          <div className="hero-panel floaty">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[0.66rem] font-extrabold text-white/90">
                🎛️ AI 스튜디오 미리보기
              </span>
              <span className="text-[0.66rem] font-bold text-white/60">WAV → 2~4분</span>
            </div>
            <div className="mt-3 rounded-2xl border border-white/10 bg-black/25 px-3 py-2">
              <HeroWave />
              <div className="mt-1.5 flex justify-between font-mono text-[0.62rem] text-white/55">
                <span>BEFORE · 원본</span>
                <span className="text-cyan-200">AFTER · 마스터</span>
              </div>
            </div>
            <div className="mt-3 flex flex-col gap-2">
              {STUDIO_STEPS.map((s) => (
                <div key={s.n} className="hero-step">
                  <b>{s.n}</b>
                  <div className="min-w-0">
                    <div className="text-[0.82rem] font-extrabold leading-tight text-white">{s.title}</div>
                    <div className="mt-0.5 text-[0.68rem] leading-snug text-white/60">{s.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ============ 🧭 지금 바로 하기 · 서비스 카테고리 ============ */}
      <section className="svc-cats" data-svc-cats="home" aria-labelledby="svc-cats-title">
        <div className="svc-cats-head">
          <div>
            <span className="svc-cats-badge">🧭 지금 바로 하기</span>
            <h2 id="svc-cats-title">서비스 카테고리</h2>
            <p>원하는 곳을 누르면 바로 시작됩니다. 무료로 쓸 수 있는 것들부터 모았어요.</p>
          </div>
          <a href="#guide" className="svc-cats-guide" data-svc-guide-link>
            📘 앱 안내서 · 사용법 보기 ↓
          </a>
        </div>
        <div className="svc-cats-grid">
          {SERVICE_CATEGORIES.map((c) => {
            const inner = (
              <>
                <span className="svc-card-top">
                  <span className="svc-ico" aria-hidden="true">
                    {c.emoji}
                  </span>
                  <span className={`svc-badge tone-${c.badgeTone}`}>{c.badge}</span>
                </span>
                <span className="svc-title">{c.title}</span>
                <span className="svc-desc">{c.desc}</span>
                <span className="svc-how">
                  <b>쓰는 법</b>
                  {c.how}
                </span>
                <span className="svc-cta">
                  {c.cta} <b aria-hidden="true">{c.external ? "↗" : "›"}</b>
                </span>
              </>
            );
            return c.external ? (
              <a
                key={c.id}
                href={c.href}
                target="_blank"
                rel="noopener noreferrer"
                className="svc-card"
                data-svc-card={c.id}
              >
                {inner}
              </a>
            ) : (
              <Link key={c.id} href={c.href} className="svc-card" data-svc-card={c.id}>
                {inner}
              </Link>
            );
          })}
          <a href="#guide" className="svc-guide-bar" data-svc-card="guide">
            <span className="svc-ico" aria-hidden="true">
              📘
            </span>
            <span className="svc-guide-text">
              <b>앱 안내서 · 자주 묻는 질문 7가지</b>
              <span>어떤 파일을 올리나요? · 심사 단계 · 저작권 · 정산 · 환불</span>
            </span>
            <span className="svc-cta">안내서 보기 ↓</span>
          </a>
        </div>
      </section>

      {/* ============ 💳 무료 · 유료 포지션 비교 (비로그인 포함 누구나) ============ */}
      <section id="pricing" className="price-cmp scroll-mt-[118px]" data-pricing="home" aria-labelledby="pricing-title">
        <div className="svc-cats-head">
          <div>
            <span className="svc-cats-badge">💳 무료 · 유료 포지션</span>
            <h2 id="pricing-title">지금은 무료 베타, 유료 요금제는 이렇게 준비 중</h2>
            <p>지금(무료 오픈 베타)과 베타 종료 후 무료, 준비 중인 유료 요금제를 한눈에 비교하세요.</p>
          </div>
        </div>
        <div className="price-cmp-grid">
          {positionCards().map((c) => (
            <div key={c.id} className={`price-card tone-${c.tone}${c.current ? " is-current" : ""}`} data-price-card={c.id}>
              <span className="price-card-label">{c.label}</span>
              {c.period ? <span className="price-card-period">{c.period}</span> : null}
              <b className="price-card-price">{c.priceLabel}</b>
              <ul>
                {c.items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="price-note" data-pricing-notice>
          {PRICING_POSITION_NOTICE}
        </p>
      </section>

      {/* ============ 💰 매장 BGM 투명 수익 · 정산 안내 ============ */}
      <section id="revenue" className="revenue-box scroll-mt-[118px]" data-revenue="home" aria-labelledby="revenue-title">
        <div className="svc-cats-head">
          <div>
            <span className="svc-cats-badge">💰 매장 BGM 수익 · 정산</span>
            <h2 id="revenue-title">내 곡이 매장 BGM으로 수익이 되는 시점과 정산 기준</h2>
            <p>수익 발생 시점 · 배분 비율 · 최소 지급 기준액 · 지급 방식을 투명하게 공개합니다. 특정 사용 보장 기간은 두지 않습니다.</p>
          </div>
        </div>
        <div className="revenue-grid">
          <div className="rev-card" data-rev-item="accrual">
            <h3>① 수익 발생 시점 — 언제부터?</h3>
            <p>{SETTLEMENT_POLICY.accrualText}</p>
          </div>
          <div className="rev-card" data-rev-item="share">
            <h3>
              ② 배분 비율 — 창작자 {SETTLEMENT_POLICY.creatorPct}% · 성과 풀 {SETTLEMENT_POLICY.performancePoolPct}% · 운영 {SETTLEMENT_POLICY.operationPct}%
            </h3>
            <p>{SETTLEMENT_POLICY.shareText}.</p>
            <p className="rev-sub">{SETTLEMENT_POLICY.netSalesText}</p>
          </div>
          <div className="rev-card" data-rev-item="payout">
            <h3>③ 최소 지급 기준액 &amp; 지급 방식 (도입 예정 기준)</h3>
            <ul>
              <li>{SETTLEMENT_POLICY.cashText}</li>
              <li>{SETTLEMENT_POLICY.pointText}</li>
              <li>{SETTLEMENT_POLICY.carryOverText}</li>
            </ul>
          </div>
          <div className="rev-card is-status" data-rev-item="status">
            <h3>④ 현재 상태 — 준비 중</h3>
            <p>{SETTLEMENT_POLICY.statusText}</p>
          </div>
        </div>
      </section>

      {/* ============ 🔗 연동 앱 (15초 숏폼 MV) ============ */}
      <section className="linked-apps" data-linked-apps="home" aria-labelledby="linked-apps-title">
        <div className="linked-apps-head">
          <span className="linked-apps-badge">🔗 연동 앱 · 바로 사용</span>
          <h2 id="linked-apps-title">Suno 작업을 돕는 연동 앱</h2>
          <p>
            가사를 만든 다음 단계까지 버튼 하나로 이어집니다. 새 탭에서 열리고, 가사는 주소에만 담겨 전달돼요.
          </p>
        </div>
        <div className="linked-apps-grid">
          {LINKED_APPS.map((app) => (
            <a
              key={app.id}
              href={app.href}
              target="_blank"
              rel="noopener noreferrer"
              className="linked-app-card is-mv"
              data-linked-app={app.id}
            >
              <span className="linked-app-ico" aria-hidden="true">
                {app.emoji}
              </span>
              <div className="linked-app-body">
                <div className="linked-app-top">
                  <h3>{app.name}</h3>
                  <span className="linked-app-tag free">{app.priceLabel}</span>
                </div>
                <p className="linked-app-desc">{app.detail}</p>
                {"discountLabel" in app && app.discountLabel ? (
                  <div className="linked-app-tags">
                    <span className="linked-app-tag disc">{app.discountLabel}</span>
                  </div>
                ) : null}
                <span className="linked-app-cta">
                  {app.cta} <b aria-hidden="true">↗</b>
                </span>
              </div>
            </a>
          ))}
        </div>
      </section>

      {/* ============ ✍️ 시적 가사 · Suno용 프롬프트 무료 생성 배너 ============ */}
      <section className="suno-promo" data-sph="home-promo">
        <div className="suno-promo-row">
          <div>
            <span className="suno-promo-badge">✍️ NEW · 무료</span>
            <h2>Suno용 한국어 발음·보컬 명료도 최적화 · 고퀄리티 시적 가사 &amp; 프롬프트 무료 생성</h2>
            <p>
              주제와 줄거리를 고르면 13종 장르의 스타일 프롬프트를 Suno v6 황금 순서(<b className="text-ink">sung in Korean</b> → 장르 → BPM →
              보컬 → 악기 → 믹스)로 조합하고, 한 줄 8~12음절·시적 은유가 담긴 완편 가사를 바로 만들어 드려요. 로그인 없이 무료로
              체험하고, 생성된 가사는 편집·복사해 그대로 Suno에 붙여넣으세요. 로그인 회원은 <b className="text-ink">✨ AI 맞춤 작사</b>로
              예시와 겹치지 않는 나만의 새 가사도 만들 수 있어요.
            </p>
            <p className="suno-promo-ai" data-sph="promo-ai">
              ✨ <b>Claude · ChatGPT</b>로 가사뿐만 아니라 곡에 맞는 <b>Suno 스타일 프롬프트</b>도 함께 만들 수 있어요
            </p>
          </div>
          <Link href="/studio?sph=1" className="suno-promo-cta">
            ✍️ 시적 가사 · 프롬프트 만들기 ›
          </Link>
        </div>
      </section>

      {/* ============ FEATURES ============ */}
      <section className="grid gap-3 md:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="feature-card">
            <div className="feature-ico" aria-hidden="true">
              {f.icon}
            </div>
            <h3>{f.title}</h3>
            <p className="mt-1.5 text-[0.8rem] leading-relaxed text-muted">{f.desc}</p>
          </div>
        ))}
      </section>

      {/* ============ 로드맵 ============ */}
      <Card>
        <SectionTitle title="🗺️ 유료 AI 곡 5단계 배치 로드맵" right="업로드 → AI → 블라인드 → 전문가 → 매장" />
        <div className="timeline mt-3">
          {ROADMAP.map((step, i) => (
            <div key={step.label} className={`timeline-item ${step.tone === "primary" ? "now" : ""}`}>
              <span className="timeline-num">{i + 1}</span>
              <div className="text-[0.78rem] font-extrabold leading-tight">{step.label}</div>
              <div className="mt-0.5 text-[0.66rem] leading-snug text-muted">{step.desc}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* ============ 차트 TOP 5 ============ */}
      <Card>
        <SectionTitle title="🏆 오늘의 PREMIUM · SELECTED" right={<Link href="/chart">전체보기 ›</Link>} />
        {loading ? (
          <div className="py-3">
            <Spinner />
          </div>
        ) : error ? (
          <p className="py-2 text-[0.8rem] text-muted">{error}</p>
        ) : top.length === 0 ? (
          <div className="mt-2 rounded-2xl border border-dashed border-line bg-surface2 px-3 py-5 text-center">
            <p className="text-[0.82rem] font-bold">아직 차트에 오른 곡이 없어요.</p>
            <p className="mt-1 text-[0.74rem] text-muted">첫 곡을 올려 차트의 주인공이 되어 보세요.</p>
            <Link href="/studio" className="btn mt-3 inline-flex">
              🎵 내 곡 올리기
            </Link>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {top.map((item) => (
              <div key={item.songId} className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface2 px-3 py-2.5 transition hover:border-primary">
                <b
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl font-mono text-[0.86rem] ${
                    item.rank <= 3 ? "bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950" : "bg-surface text-primary"
                  }`}
                >
                  {item.rank}
                </b>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.86rem] font-extrabold">{item.title}</div>
                  <div className="truncate text-[0.7rem] text-muted">
                    {item.artist} · {item.genre}
                  </div>
                </div>
                <Tag tone={item.grade === "PREMIUM" ? "prem" : item.grade === "BGM" ? "bgm" : "sel"}>
                  {item.grade === "PREMIUM" ? "PREMIUM" : item.grade === "BGM" ? "매장BGM" : "SELECTED"}
                </Tag>
                <span className="hidden font-mono text-[0.72rem] font-bold text-primary sm:inline">{item.chartScore.toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid gap-3 md:grid-cols-2">
        {/* 플랜/쿼터 */}
        <Card>
          <SectionTitle title="💳 회원 플랜 & 이번 달 업로드" right={user ? plan?.label : "로그인 필요"} />
          <div className="mt-2 flex flex-col gap-2">
            {user ? (
              <>
                <div className="flex justify-between text-[0.8rem]">
                  <b>이번 달 업로드</b>
                  <span className="font-mono font-bold">
                    {adminUnlimited ? `${user.uploadsThisMonth}곡 / 관리자(무제한)` : `${user.uploadsThisMonth} / ${user.uploadLimit}곡`}
                  </span>
                </div>
                {adminUnlimited ? (
                  <p className="text-[0.72rem] leading-relaxed text-muted">관리자 계정은 월 업로드 한도가 적용되지 않습니다.</p>
                ) : (
                  <Meter value={quotaPct} />
                )}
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
              <p className="text-[0.8rem] leading-relaxed text-muted">
                {freePlan.label}: 월 {freePlan.monthlyUploads}곡 업로드
                {freePlan.proStudio === "full" ? "·전문가 스튜디오(스템 믹싱)까지 전 기능" : ""}·5단계 진단·블라인드 평가 참여를
                제공합니다{betaActive ? ` (${FREE_BETA.periodLabel})` : ""}. 일반 10,000원(월 20곡), 실버 15,000원(월 30곡·전문가
                스튜디오), 골드 20,000원(월 50곡·6스템)은 준비 중인 유료 요금제입니다(유료 결제·구독 기능은 아직 없습니다).
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Link className="btn flex-1" href="/studio">
                🎛️ 스튜디오에서 곡 다듬기
              </Link>
              <Link className="btn-sub flex-1" href="/room">
                내 방에서 업로드하기
              </Link>
            </div>
          </div>
        </Card>

        {/* A/B 체험 */}
        <Card>
          <SectionTitle title="🔊 음량 매칭 A/B 체험" right="실제 Web Audio 테스트" />
          <p className="mt-1 text-[0.78rem] leading-relaxed text-muted">
            원본과 마스터링본은 음량이 달라 크게 들리는 쪽이 좋게 느껴집니다. 아래는 동일 음량으로 맞춘 비교 사운드입니다(테스트
            톤).
          </p>
          <div className="mt-2 flex items-center gap-2 rounded-2xl border border-line bg-surface2 p-2.5">
            <span className="text-[0.74rem] font-bold text-primary">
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

      {/* ============ 안내서 ============ */}
      <div id="guide" className="scroll-mt-[118px]">
      <Card>
        <SectionTitle title="📘 회원 이용 안내서 (7가지)" right="펼쳐서 확인" />
        <div className="mt-2 flex flex-col divide-y divide-line">
          {GUIDE.map((item) => (
            <details key={item.title} className="group py-2.5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[0.83rem] font-bold">
                {item.title}
                <span className="text-muted transition group-open:rotate-45">＋</span>
              </summary>
              <p className="mt-1.5 text-[0.78rem] leading-relaxed text-muted">{item.body}</p>
            </details>
          ))}
        </div>
      </Card>
      </div>

      {/* ============ CTA BAND ============ */}
      <section className="cta-band">
        <span className="hero-glow g1" aria-hidden="true" />
        <div className="relative z-10 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="hero-chip">🎁 무료 베타 진행 중</div>
            <h2 className="mt-3 text-[1.35rem] font-black leading-snug tracking-tight sm:text-[1.7rem]">
              지금 내 곡을 올려, 스트리밍 표준 사운드로 다듬어 보세요.
            </h2>
            <p className="mt-1.5 text-[0.82rem] text-white/70">
              WAV 업로드 → AI 믹싱·마스터링 → 전/후 비교 → 무손실 WAV 저장. 음향 지식 없이도 됩니다.
            </p>
          </div>
          <Link href="/studio" className="btn btn-lg hero-cta shrink-0">
            🎵 스튜디오 시작하기
          </Link>
        </div>
      </section>
    </div>
  );
}
