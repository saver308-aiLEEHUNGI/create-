"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useSession } from "./SessionProvider";
import { planOf } from "@/lib/plans";

const NAV_STACK_KEY = "kaim_nav_stack_v1";

/** 상단 뒤로가기 바 오른쪽에 표시할 현재 화면 이름 */
const PAGE_LABELS: { prefix: string; label: string }[] = [
  { prefix: "/score", label: "🎼 악보 만들기" },
  { prefix: "/studio", label: "🎛️ AI 믹싱·마스터링 스튜디오" },
  { prefix: "/video", label: "🎬 숏폼에서 롱폼까지" },
  { prefix: "/chart", label: "📊 공정차트" },
  { prefix: "/room", label: "👤 내 방" },
  { prefix: "/blind", label: "🎧 블라인드 평가단" },
  { prefix: "/bgm", label: "☕ 매장 BGM" },
  { prefix: "/pricing", label: "💳 요금제" },
  { prefix: "/expert", label: "🎓 전문가 콘솔" },
  { prefix: "/cs", label: "💬 문의 · 의견" },
  { prefix: "/survey-stats", label: "📊 유료 전환 의향 설문" },
  { prefix: "/admin", label: "🧾 관리자" },
  { prefix: "/reset-password", label: "🔑 비밀번호 재설정" },
];

function pageLabelOf(pathname: string): string {
  return PAGE_LABELS.find((p) => pathname === p.prefix || pathname.startsWith(`${p.prefix}/`))?.label ?? "K-AI MUSIC";
}

function readNavStack(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(NAV_STACK_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeNavStack(stack: string[]): void {
  try {
    window.sessionStorage.setItem(NAV_STACK_KEY, JSON.stringify(stack));
  } catch {
    /* 저장소를 쓸 수 없는 환경에서도 탐색은 계속된다 */
  }
}

const MAIN_NAV = [
  { href: "/", icon: "🏠", label: "홈" },
  { href: "/chart", icon: "📊", label: "공정차트" },
  { href: "/studio", icon: "🎛️", label: "스튜디오" },
  { href: "/blind", icon: "🎧", label: "블라인드" },
  { href: "/room", icon: "👤", label: "내 방" },
];

/** 데스크톱 사이드바 — 모바일 하단 탭(5칸)에 악보를 따로 두기 위해 사이드바만 6개 */
const SIDEBAR_NAV = [
  { href: "/", icon: "🏠", label: "홈" },
  { href: "/chart", icon: "📊", label: "공정차트" },
  { href: "/studio", icon: "🎛️", label: "스튜디오" },
  { href: "/score", icon: "🎼", label: "악보 만들기" },
  { href: "/blind", icon: "🎧", label: "블라인드" },
  { href: "/room", icon: "👤", label: "내 방" },
];
const SCORE_NAV = { href: "/score", icon: "🎼", label: "악보" }; 

const MORE_NAV: { href: string; icon: string; label: string; adminOnly?: boolean }[] = [
  { href: "/bgm", icon: "☕", label: "매장 BGM" },
  { href: "/expert", icon: "🎓", label: "전문가 콘솔" },
  { href: "/cs", icon: "💬", label: "문의 · 의견" },
  { href: "/survey-stats", icon: "📊", label: "전환 설문", adminOnly: true },
  { href: "/admin", icon: "🧾", label: "관리자", adminOnly: true },
];

const PRICING_NAV = { href: "/pricing", icon: "💳", label: "요금제" };

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/** K-AI MUSIC 로고 마크 — 파형 + 왕관 실루엣 */
function LogoMark() {
  return (
    <span className="logo-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <path d="M3 12.5V11.5M6.5 15.5V8.5M10 18V6M13.5 15.5V8.5M17 13.5V10.5M20.5 12v0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <path d="M8.2 4.2 10 2.6l2 1.6 2-1.6 1.8 1.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
      </svg>
    </span>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, demo, loading, openLogin, signOut } = useSession();
  const plan = user ? planOf(user.plan) : null;
  const isHome = pathname === "/";
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerH, setHeaderH] = useState(57);

  // 앱 안에서 이동한 경로 스택 — '← 이전'은 앱 내 이전 화면이 있으면 history back, 없으면 홈으로.
  // (StrictMode 의 effect 2회 실행에도 idempotent 하도록 마지막 항목과 같으면 건너뛴다)
  useEffect(() => {
    if (!pathname) return;
    const stack = readNavStack();
    const last = stack[stack.length - 1];
    if (last === pathname) return;
    if (stack.length >= 2 && stack[stack.length - 2] === pathname) {
      stack.pop(); // 브라우저/앱 뒤로가기로 돌아온 경우
    } else {
      stack.push(pathname);
      if (stack.length > 50) stack.splice(0, stack.length - 50);
    }
    writeNavStack(stack);
  }, [pathname]);

  // sticky 헤더 높이를 재서 데스크톱 사이드바의 sticky 위치를 맞춘다 (홈/서브페이지·모바일/데스크톱마다 높이가 다름)
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => setHeaderH(Math.ceil(el.getBoundingClientRect().height));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [pathname]);

  const goBack = useCallback(() => {
    const stack = readNavStack();
    if (stack.length >= 2) router.back();
    else router.push("/");
  }, [router]);
  // 관리자 전용 메뉴는 관리자에게만 노출 (role='admin' 또는 ADMIN_EMAILS)
  const isAdminUser = Boolean(user?.admin || user?.role === "admin");

  /* /studio?sph=1 (홈의 ✍️ 가사·프롬프트 카드) 은 믹싱 스튜디오가 아니라 도우미만 보여 주는 화면 —
     데스크톱 오른쪽 화면 이름도 ‘가사·프롬프트 도우미’로 바꾼다. StudioView 가 화면을 바꿀 때 kaim:location-label 로 알려 준다. */
  const [helperOnlyView, setHelperOnlyView] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        setHelperOnlyView((pathname || "").startsWith("/studio") && params.get("sph") === "1");
      } catch {
        setHelperOnlyView(false);
      }
    };
    read();
    window.addEventListener("kaim:location-label", read);
    return () => window.removeEventListener("kaim:location-label", read);
  }, [pathname]);
  const visibleMoreNav = () => MORE_NAV.filter((n) => !n.adminOnly || isAdminUser);

  return (
    <div className="app-bg min-h-dvh">
      <header ref={headerRef} className="glass sticky top-0 z-30 border-b border-line">
        {/* 모바일 360px 에서도 로고·요금제·로그인이 절대 두 줄로 꺾이지 않는다 —
            크기·패딩·nowrap 규칙은 globals.css 의 .hdr-bar / .hdr-logo / .hdr-ctrl 담당 */}
        <div className="hdr-bar mx-auto flex max-w-shell items-center justify-between">
          <Link href="/" className="hdr-logo flex shrink-0 items-center" data-hdr-logo>
            <LogoMark />
            <span className="flex flex-col leading-none whitespace-nowrap">
              <span className="hdr-logo-text whitespace-nowrap font-black">K-AI MUSIC</span>
              <span className="mt-0.5 hidden text-[0.58rem] font-extrabold tracking-[0.2em] text-muted sm:block">
                KOREA AI MUSIC
              </span>
            </span>
            <span className="ml-1 hidden rounded-full bg-primary-soft px-2.5 py-1 text-[0.64rem] font-extrabold text-primary md:inline">
              한국AI음악협회
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Link
              href={PRICING_NAV.href}
              className={`btn-sub hdr-ctrl ${isActive(pathname, PRICING_NAV.href) ? "border-primary text-primary" : ""}`}
              data-nav-pricing
              data-hdr-ctrl="pricing"
            >
              💳 요금제
            </Link>
            {/* 모바일에서는 서브바의 💬 문의 · 의견 알약으로 대신한다 (btn-sub 의 display 가 hidden 유틸을 덮지 않게 바깥 span 으로 숨김) */}
            <span className="hidden sm:inline-flex">
              <Link href="/cs" className={`btn-sub hdr-ctrl ${isActive(pathname, "/cs") ? "border-primary text-primary" : ""}`} data-hdr-ctrl="cs">
                💬 문의 · 의견
              </Link>
            </span>
            {demo ? <span className="tag tag-sel hdr-ctrl hidden sm:inline-flex">체험 모드</span> : null}
            {user ? (
              <>
                <span className="hidden rounded-full border border-line bg-surface2 px-2.5 py-1 font-mono text-[0.74rem] font-bold sm:inline">
                  ⓟ {user.points.toLocaleString()}P
                </span>
                <span className="hidden text-[0.74rem] font-semibold text-muted md:inline" data-hdr-user>
                  {user.name} · {isAdminUser ? "무제한 · 관리자" : plan?.label}
                </span>
                <button
                  type="button"
                  className="btn-sub hdr-ctrl"
                  data-hdr-ctrl="logout"
                  onClick={() => void signOut()}
                >
                  로그아웃
                </button>
              </>
            ) : loading ? (
              <span className="btn-sub hdr-ctrl opacity-70" aria-live="polite" data-session-loading data-hdr-ctrl="loading">
                <span className="spin-dot" aria-hidden="true" />
                <span className="hidden sm:inline" aria-hidden="true">
                  세션 확인 중…
                </span>
                <span className="sr-only">세션 확인 중…</span>
              </span>
            ) : (
              <button type="button" className="btn hdr-ctrl" data-hdr-ctrl="login" onClick={openLogin}>
                로그인
              </button>
            )}
          </div>
        </div>

        {/* 서브 페이지 뒤로가기 바 + 모바일 보조 메뉴 — 로그인 세션 유지(SPA 이동).
            홈에서는 뒤로가기 버튼을 두지 않고 모바일 보조 메뉴만 둔다 */}
        <div
          className={`border-t border-line ${isHome ? "lg:hidden" : ""}`}
          {...(!isHome ? { "data-nav-bar": "" } : {})}
        >
          <div className="mx-auto flex max-w-shell items-center gap-1.5 px-4 py-1.5">
            {!isHome ? (
              <>
                <button
                  type="button"
                  className="nav-back-btn shrink-0"
                  data-nav-back
                  onClick={goBack}
                  aria-label="이전 화면으로 돌아가기"
                >
                  ← 이전
                </button>
                <Link href="/" className="nav-home-btn shrink-0" data-nav-home aria-label="홈으로 이동">
                  🏠 홈으로
                </Link>
              </>
            ) : null}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto lg:hidden">
              <Link
                href={SCORE_NAV.href}
                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                  isActive(pathname, SCORE_NAV.href) ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                }`}
                data-nav-score-pill
              >
                {SCORE_NAV.icon} {SCORE_NAV.label}
              </Link>
              {/* 💳 요금제는 바로 위 헤더 오른쪽에 늘 보이므로 모바일 보조 메뉴 알약에서는 뺀다 (중복 제거) */}
              {visibleMoreNav().map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                    isActive(pathname, item.href) ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                  }`}
                >
                  {item.icon} {item.label}
                </Link>
              ))}
            </div>
            {!isHome ? (
              <span className="nav-here hidden lg:block" data-nav-here>
                {helperOnlyView ? "✍️ 가사·프롬프트 도우미" : pageLabelOf(pathname || "/")}
              </span>
            ) : null}
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-shell gap-6 px-0 lg:px-4">
        {/* 데스크톱 사이드바 */}
        <aside
          className="sticky hidden w-[224px] shrink-0 flex-col gap-1 border-r border-line py-6 pr-4 lg:flex"
          style={{ top: headerH, height: `calc(100dvh - ${headerH}px)` }}
        >
          <div className="px-3 pb-1.5 text-[0.62rem] font-extrabold uppercase tracking-[0.16em] text-muted">둘러보기</div>
          {SIDEBAR_NAV.map((item) => (
            <Link key={item.href} href={item.href} className={`nav-item ${isActive(pathname, item.href) ? "active" : ""}`} data-nav-side={item.href}>
              <span className="nav-ico">{item.icon}</span>
              {item.label}
            </Link>
          ))}
          <Link href={PRICING_NAV.href} className={`nav-item ${isActive(pathname, PRICING_NAV.href) ? "active" : ""}`} data-nav-pricing-side>
            <span className="nav-ico">{PRICING_NAV.icon}</span>
            {PRICING_NAV.label}
          </Link>
          <div className="my-3 border-t border-line" />
          <div className="px-3 pb-1.5 text-[0.62rem] font-extrabold uppercase tracking-[0.16em] text-muted">운영·관리</div>
          {visibleMoreNav().map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-item ${isActive(pathname, item.href) ? "active" : ""} !text-[0.84rem] ${isActive(pathname, item.href) ? "" : "!font-semibold !text-muted"}`}
            >
              <span className="nav-ico">{item.icon}</span>
              {item.label}
            </Link>
          ))}
          <div className="mt-auto rounded-2xl border border-line bg-surface p-3 text-[0.68rem] leading-relaxed text-muted">
            <b className="block text-[0.72rem] text-ink">🔒 AI 학습에 회원 음원을 사용하지 않습니다</b>
            심사 접수는 무손실 WAV 전용 · 스튜디오는 MP3도 가능 · 마스터 결과는 본인만 내려받습니다.
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-28 pt-4 lg:px-0 lg:pb-12 lg:pt-6">{children}</main>
      </div>

      {/* 모바일 하단 탭 */}
      <nav className="glass fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden">
        {MAIN_NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link key={item.href} href={item.href} className={`bottom-tab ${active ? "active" : ""}`}>
              <span className="bt-ico">{item.icon}</span>
              {item.label}
            </Link>
          );
        })}
      </nav>

      <footer className="border-t border-line px-4 py-8 text-center text-[0.68rem] leading-relaxed text-muted">
        <div className="mb-1 text-[0.74rem] font-extrabold text-ink">이지코리아 주식회사 · K-AI MUSIC · 한국AI음악협회</div>
        상호 이지코리아 주식회사 · 대표 이홍기 · 사업자등록번호 163-88-03418 · 경기도 평택시 세교산단로 37, 10층 1044호
        <br />
        4개 저작권 신탁단체 미신탁 AI 곡만 유통 · 개인 정산 3.3% 원천징수
        <br />
        악보 만들기 기능은 Ultimate Vocal Remover(Anjok07, aufr33)의 UVR-MDX-NET 모델과 Alibaba Group FunAudioLLM의 SenseVoice 모델을 사용합니다.
        <br />
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <Link href="/terms" className="font-bold text-primary underline-offset-2 hover:underline" data-footer-link="terms">
            이용약관
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/privacy" className="font-bold text-primary underline-offset-2 hover:underline" data-footer-link="privacy">
            개인정보처리방침
          </Link>
          <span aria-hidden="true">·</span>
          <span>문의: help@k-aimusic.com</span>
          <span aria-hidden="true">·</span>
          <Link href="/cs" className="font-bold text-primary underline-offset-2 hover:underline">
            💬 문의 · 의견 접수
          </Link>
        </div>
      </footer>
    </div>
  );
}
