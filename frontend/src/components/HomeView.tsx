"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Card, SectionTitle } from "@/components/ui";
import {
  FREE_BETA,
  PRICING_POSITION_NOTICE,
  SETTLEMENT_POLICY,
  isFreeBetaActive,
  positionCards,
} from "@/lib/plans";
import { BGM_LEGAL } from "@/lib/bgm-legal";

/**
 * 🧭 홈 전면 서비스 카테고리 — 카드 하나가 기능 하나.
 * 누르면 곧바로 그 기능을 하는 곳으로 이동한다(외부 앱은 새 탭).
 * 실제로 동작하는 기능만 적는다. (맨 위 9칸 바로가기 = 이 8개 + 앱 안내서)
 */
const SERVICE_CATEGORIES: {
  id: string;
  emoji: string;
  title: string;
  /** 맨 위 바로가기 줄에 쓰는 짧은 이름 */
  short: string;
  href: string;
  external?: boolean;
}[] = [
  { id: "mix", emoji: "🎚️", title: "무료 믹싱·마스터링", short: "믹싱·마스터링", href: "/studio" },
  { id: "lyrics", emoji: "✍️", title: "무료 가사·프롬프트", short: "가사·프롬프트", href: "/studio?sph=1" },
  { id: "mv", emoji: "🎬", title: "숏폼에서 롱폼까지", short: "숏폼에서 롱폼까지", href: "/video" },
  { id: "score", emoji: "🎼", title: "무료 악보 만들기", short: "악보 만들기", href: "/score" },
  { id: "chart", emoji: "📊", title: "공정차트", short: "공정차트", href: "/chart" },
  { id: "blind", emoji: "🎧", title: "블라인드 심사", short: "블라인드", href: "/blind" },
  { id: "bgm", emoji: "🏪", title: "매장 BGM", short: "매장 BGM", href: "/bgm" },
  { id: "expert", emoji: "🎓", title: "전문가 콘솔", short: "전문가", href: "/expert" },
];

type FlowStep = {
  n: number;
  emoji: string;
  label: string;
  desc: string;
  href: string;
  /** 로그인이 필요하면 비로그인 시 로그인 창을 연다 */
  needLogin?: boolean;
};

/** 🧭 서비스 이용 7단계 핵심 흐름 — 누르면 그 단계 화면만 열린다.
 *  ①은 스튜디오로 보낸다: 내 방 업로드는 곧바로 ③ 1차 AI 청음을 실행하므로, ①을 내 방으로 보내면 믹싱 전 원본이 심사된다. */
const FLOW_STEPS: FlowStep[] = [
  { n: 1, emoji: "📤", label: "내 곡 올리기", desc: "스튜디오에 Suno 곡 넣기", href: "/studio" },
  { n: 2, emoji: "🎛️", label: "자동 믹싱·마스터링", desc: "AI가 음색·음압을 스트리밍 표준으로", href: "/studio" },
  { n: 3, emoji: "🤖", label: "AI 자동 테스트", desc: "내 방에 완성곡 접수 · 1차 AI 청음 즉시", href: "/room", needLogin: true },
  { n: 4, emoji: "🎧", label: "블라인드 테스트", desc: "회원 5인이 90초 듣고 채점", href: "/blind" },
  { n: 5, emoji: "🎓", label: "전문가 심사", desc: "기준 통과 곡 전문가 3인 정밀 심사", href: "/expert" },
  { n: 6, emoji: "📊", label: "기준 통과 곡", desc: "공정차트에 올라가는 곡", href: "/chart" },
  { n: 7, emoji: "🏪", label: "매장 BGM · 분류·수익", desc: "매장 편성·수익과 차트 점수", href: "/bgm" },
];

const GUIDE = [
  {
    title: "① 어떤 파일을 올릴 수 있나요?",
    body: "스튜디오 믹싱·마스터링에는 WAV·MP3·FLAC·M4A·OGG를 올릴 수 있고, MP3·FLAC·M4A·OGG는 자동으로 무손실 WAV(24-bit)로 변환해 처리합니다(150MB 이하, 보컬곡 6분·연주곡 10분). 내 방 심사 접수(1차 AI 청음)는 16/24-bit PCM · 44.1/48kHz WAV만 접수합니다(150MB 이하, 20초 이상, 보컬곡 6분·경음악 10분, 32-bit/96kHz 마스터는 24-bit/48kHz로 다시 마스터한 뒤 접수). 악보 만들기에는 WAV·MP3를 올릴 수 있습니다. 영상 파일은 곡으로 접수하지 않으며, 곡에 유튜브 링크를 함께 등록할 수도 있습니다. 영상은 홈의 「숏폼에서 롱폼까지」에서 만듭니다. 세로 숏폼은 15초 무료(30초·60초·곡 전체는 패스), 가로 완곡 가사 영상은 3~6분 곡, 이미 완성한 MP4는 길이 제한 없이 500MB까지입니다.",
  },
  {
    title: "② AI가 내 곡을 학습에 쓰나요?",
    body: "절대 사용하지 않습니다. 업로드 음원은 심사·마스터링 목적으로만 보관하며, 모델 학습 데이터로 쓰지 않습니다. 마스터 결과는 본인만 내려받습니다.",
  },
  {
    title: "③ 심사는 어떻게 진행되나요?",
    body: "1차 AI 청음(즉시) → 2차 회원 블라인드(5인·90초·4항목, 배정 후 최대 3일(72시간) 내 완료) → 3차 진출 판정(점수 있는 곡 30곡 미만: 블라인드 75점 이상 / 30곡 이상: 상위 10%) → 3차 전문가 3인 정밀 심사(배정 후 3일(72시간) 내 완료) → PREMIUM/SELECTED 확정 순서입니다. 3차에 들지 못하면 OPEN 등급이 되며 일반 차트·매장 BGM에는 노출되지 않습니다.",
  },
  {
    title: "④ 음저협·함저협 회원도 곡을 올릴 수 있나요?",
    body: "네, 올릴 수 있습니다. 다만 음저협(KOMCA)·함저협(KOSCAP)은 곡이 아니라 사람(창작자) 단위로 앞으로 만들 곡의 권리까지 신탁하는 인별신탁이 원칙이므로, 협회 회원이거나 가입 예정·모름인 경우에는 협회에 신탁·등록 여부를 확인해 주실 때까지 심사(블라인드·전문가)와 공개 차트·매장 BGM에 올라가지 않습니다. 2027년 1월 4일부터 두 협회가 AI 활용곡 중 사람이 창작한 부분의 등록을 받습니다. 등록 여부는 각 협회가 판단하며, K-AI MUSIC은 등록을 대행하지 않으며 등록이나 저작권 인정을 보장하지 않습니다. 비회원으로 확인되면 문의로 알려 주세요. 운영자가 확인한 뒤 보류를 풀어 드립니다. 협회 회원 곡은 이용 조건이 정해질 때까지 보류됩니다.",
  },
  {
    title: "⑤ 매장에서 틀면 공연권료를 내나요?",
    body: `매장 BGM은 현재 제공하지 않으며 신청·결제도 받지 않습니다. ${BGM_LEGAL.holdDetail} 공연권료는 매장의 업종·면적과 실제로 트는 곡의 권리관계에 따라 달라집니다. K-AI MUSIC은 공연권료 면제를 보장하지 않습니다.`,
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

type InfoTabId = "pricing" | "revenue" | "guide" | "ab";

const INFO_TABS: { id: InfoTabId; label: string }[] = [
  { id: "pricing", label: "💳 무료·유료 요금제" },
  { id: "revenue", label: "💰 매장 BGM 수익·정산" },
  { id: "guide", label: "📘 앱 안내서 · FAQ" },
  { id: "ab", label: "🔊 음량 매칭 A/B 체험" },
];

function infoFromHash(hash: string): InfoTabId | null {
  const h = hash.replace(/^#/, "");
  if (h === "pricing" || h === "revenue" || h === "guide" || h === "ab") return h;
  return null;
}

export function HomeView() {
  const { user, openLogin } = useSession();
  const [openInfo, setOpenInfo] = useState<InfoTabId | null>(null);
  const [abMode, setAbMode] = useState<"orig" | "mast">("mast");
  const audioRef = useRef<AudioContext | null>(null);
  const infoRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const betaActive = isFreeBetaActive();

  /* 해시 딥링크 /#pricing · /#revenue · /#guide · /#ab → 그 탭만 열림 */
  useEffect(() => {
    const apply = () => {
      const tab = infoFromHash(window.location.hash);
      if (tab) setOpenInfo(tab);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, []);

  const setInfoWithHash = useCallback((next: InfoTabId | null) => {
    setOpenInfo(next);
    try {
      const url = next ? `#${next}` : `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(null, "", url);
    } catch {
      /* 주소만 바꾸는 표시용 — 실패해도 탭 상태는 유지된다 */
    }
  }, []);

  const openInfoTab = useCallback(
    (id: InfoTabId, force = false) => {
      const next = !force && openInfo === id ? null : id;
      setInfoWithHash(next);
      if (next) {
        window.setTimeout(() => {
          const el = panelRef.current ?? infoRef.current;
          el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
      }
    },
    [openInfo, setInfoWithHash],
  );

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
    <div className="flex flex-col gap-3 sm:gap-4">
      {/* ============ 📜 약관 개정 공지 (2027-01-02 공지 · 2027-02-01 시행) — 첫 화면 링크 ============ */}
      <Link
        href="/terms#amend-2027-01"
        data-terms-amend-notice
        className="flex items-center justify-center gap-1 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-1.5 text-center text-[0.72rem] font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
      >
        📜 약관 개정 공지 (2027-01-02 공지 · 2027-02-01 시행) — 바뀐 조항 보기
      </Link>
      <Link
        href="/privacy"
        data-privacy-amend-notice
        className="flex items-center justify-center gap-1 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-1.5 text-center text-[0.72rem] font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
      >
        🔒 개인정보처리방침 변경(2027-01-02 시행): 업로드 권리 확인 항목 추가
      </Link>

      {/* ============ 🧭 맨 위 9칸 바로가기 — 스크롤 없이 바로 누른다 ============ */}
      <nav className="svc-quick" aria-label="서비스 바로가기" data-svc-quick>
        {SERVICE_CATEGORIES.map((c) => {
          const inner = (
            <>
              <span aria-hidden="true">{c.emoji}</span>
              {c.short}
            </>
          );
          return c.external ? (
            <a key={c.id} href={c.href} target="_blank" rel="noopener noreferrer" aria-label={`${c.short} (새 탭)`} data-quick={c.id}>
              {inner}
            </a>
          ) : (
            <Link key={c.id} href={c.href} data-quick={c.id}>
              {inner}
            </Link>
          );
        })}
        <button type="button" data-quick="guide" data-info-open="guide" onClick={() => openInfoTab("guide", true)}>
          <span aria-hidden="true">📘</span>
          앱 안내서
        </button>
      </nav>

      {/* ============ 간결한 히어로 — 핵심 1문장 + 버튼 2개 ============ */}
      <section className="hero hero-compact" data-home-hero>
        <span className="hero-glow g1" aria-hidden="true" />
        <span className="hero-glow g2" aria-hidden="true" />
        <div className="relative z-10">
          <p className="text-[0.68rem] font-bold tracking-wide text-[#c7d2fe]">한국AI음악협회 공식 · 🔒 AI 학습에 회원 음원을 사용하지 않습니다</p>
          {(betaActive || (user && (user.admin || user.role === "admin"))) ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {user && (user.admin || user.role === "admin") ? (
                <span className="hero-chip gold" data-home-admin>
                  🛡️ {user.name}님 · 무제한 · 관리자
                </span>
              ) : null}
              {betaActive ? <span className="hero-chip gold">🎁 무료 오픈 베타 · 월 {FREE_BETA.monthlyUploads}곡 무료</span> : null}
            </div>
          ) : null}
          <h1 className="hero-title">
            당신의 AI 음악을, <span className="hero-accent">무대에 올릴 사운드로.</span>
          </h1>
          <p className="hero-sub">
            Suno 곡을 올리면 믹싱·심사부터 차트·매장 BGM까지 7단계로 이어집니다.
          </p>
          <div className="hero-actions">
            {user ? (
              <Link href="/studio" className="btn hero-cta" data-hero-cta="upload">
                🎵 내 곡 올리고 시작
              </Link>
            ) : (
              <button type="button" className="btn hero-cta" data-hero-cta="upload" onClick={openLogin}>
                🎵 내 곡 올리고 시작
              </button>
            )}
            <Link href="/chart" className="hero-ghost" data-hero-cta="chart">
              📊 공정차트 보기
            </Link>
          </div>
        </div>
      </section>

      {/* ============ 🧭 서비스 이용 7단계 — 누르면 그 단계 화면만 열린다 ============ */}
      <section className="flow6" data-flow-7steps aria-labelledby="flow6-title">
        <div className="flow6-head">
          <h2 id="flow6-title">🧭 서비스 이용 7단계</h2>
          <p>단계를 누르면 그 화면만 바로 열려요</p>
        </div>
        <ol className="flow6-grid">
          {FLOW_STEPS.map((s) => {
            const body = (
              <>
                <span className="flow6-top">
                  <span className="flow6-num">{s.n}</span>
                  <span className="flow6-ico" aria-hidden="true">
                    {s.emoji}
                  </span>
                </span>
                <span className="flow6-label">{s.label}</span>
                <span className="flow6-desc">{s.desc}</span>
              </>
            );
            return (
              <li key={s.n}>
                {s.needLogin && !user ? (
                  <button
                    type="button"
                    className="flow6-step"
                    data-flow-step={s.n}
                    data-href={s.href}
                    onClick={openLogin}
                  >
                    {body}
                  </button>
                ) : (
                  <Link href={s.href} className="flow6-step" data-flow-step={s.n} data-href={s.href}>
                    {body}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {/* ============ 선택형 정보 탭 — 기본 닫힘 · 누른 1개만 열림 ============ */}
      <section className="home-info" ref={infoRef} data-home-info aria-label="자세히 보기">
        <div className="home-info-tabs" role="tablist" aria-label="자세히 보기 탭">
          {INFO_TABS.map((t) => {
            const selected = openInfo === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`info-tab-${t.id}`}
                aria-selected={selected}
                aria-expanded={selected}
                aria-controls={`info-panel-${t.id}`}
                className="home-info-tab"
                data-info-tab={t.id}
                onClick={() => openInfoTab(t.id)}
              >
                {t.label}
                <span className="chev" aria-hidden="true">
                  ▼
                </span>
              </button>
            );
          })}
        </div>

        {openInfo ? (
          <div
            className="home-info-panel"
            ref={panelRef}
            id={`info-panel-${openInfo}`}
            role="tabpanel"
            aria-labelledby={`info-tab-${openInfo}`}
            data-info-panel={openInfo}
          >
            {openInfo === "pricing" ? (
              /* 💳 무료 · 유료 포지션 비교 (비로그인 포함 누구나) */
              <section id="pricing" className="price-cmp" data-pricing="home" aria-labelledby="pricing-title">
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
                <div className="mt-2 flex justify-end">
                  <Link href="/pricing" className="btn-sub px-3 py-1.5 text-[0.76rem]" data-pricing-more>
                    💳 전체 요금제 보기 →
                  </Link>
                </div>
              </section>
            ) : null}

            {openInfo === "revenue" ? (
              /* 💰 매장 BGM 투명 수익 · 정산 안내 */
              <section id="revenue" className="revenue-box" data-revenue="home" aria-labelledby="revenue-title">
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
            ) : null}

            {openInfo === "guide" ? (
              /* 📘 회원 이용 안내서 (7가지) */
              <div id="guide" data-guide="home">
                <Card>
                  <SectionTitle title="📘 회원 이용 안내서 (7가지)" right="펼쳐서 확인" />
                  <div className="mt-2 flex flex-col divide-y divide-line">
                    {GUIDE.map((item, i) => (
                      <details key={item.title} className="group py-2.5" data-faq-index={i + 1}>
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
            ) : null}

            {openInfo === "ab" ? (
              /* 🔊 음량 매칭 A/B 체험 */
              <div id="ab" data-ab="home">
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
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
