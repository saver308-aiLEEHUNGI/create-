"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useSession } from "./SessionProvider";
import { planOf } from "@/lib/plans";

const MAIN_NAV = [
  { href: "/", icon: "🏠", label: "홈" },
  { href: "/chart", icon: "📊", label: "공정차트" },
  { href: "/studio", icon: "🎛️", label: "스튜디오" },
  { href: "/blind", icon: "🎧", label: "블라인드" },
  { href: "/room", icon: "👤", label: "내 방" },
];

const MORE_NAV: { href: string; icon: string; label: string; adminOnly?: boolean }[] = [
  { href: "/bgm", icon: "☕", label: "매장 BGM" },
  { href: "/expert", icon: "🎓", label: "전문가 콘솔" },
  { href: "/cs", icon: "💬", label: "문의 · 의견" },
  { href: "/survey-stats", icon: "📊", label: "전환 설문", adminOnly: true },
  { href: "/admin", icon: "🧾", label: "관리자", adminOnly: true },
];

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
  const { user, demo, loading, openLogin, signOut } = useSession();
  const plan = user ? planOf(user.plan) : null;
  // 관리자 전용 메뉴는 관리자에게만 노출 (role='admin' 또는 ADMIN_EMAILS)
  const isAdminUser = Boolean(user?.admin || user?.role === "admin");
  const visibleMoreNav = () => MORE_NAV.filter((n) => !n.adminOnly || isAdminUser);

  return (
    <div className="app-bg min-h-dvh">
      <header className="glass sticky top-0 z-30 border-b border-line">
        <div className="mx-auto flex max-w-shell items-center justify-between gap-3 px-4 py-2.5">
          <Link href="/" className="flex items-center gap-2.5">
            <LogoMark />
            <span className="flex flex-col leading-none">
              <span className="text-[1.06rem] font-black tracking-tight">K-AI MUSIC</span>
              <span className="mt-0.5 hidden text-[0.58rem] font-extrabold tracking-[0.2em] text-muted sm:block">
                KOREA AI MUSIC
              </span>
            </span>
            <span className="ml-1 hidden rounded-full bg-primary-soft px-2.5 py-1 text-[0.64rem] font-extrabold text-primary md:inline">
              한국AI음악협회
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href="/cs"
              className={`btn-sub hidden px-3 py-1.5 text-[0.74rem] sm:inline-flex ${isActive(pathname, "/cs") ? "border-primary text-primary" : ""}`}
            >
              💬 문의 · 의견
            </Link>
            {demo ? <span className="tag tag-sel">체험 모드</span> : null}
            {user ? (
              <>
                <span className="hidden rounded-full border border-line bg-surface2 px-2.5 py-1 font-mono text-[0.74rem] font-bold sm:inline">
                  ⓟ {user.points.toLocaleString()}P
                </span>
                <span className="hidden text-[0.74rem] font-semibold text-muted md:inline">
                  {user.name} · {plan?.label}
                </span>
                <button type="button" className="btn-sub px-3 py-1.5 text-[0.74rem]" onClick={() => void signOut()}>
                  로그아웃
                </button>
              </>
            ) : (
              <button type="button" className="btn px-4 py-2 text-[0.8rem]" onClick={openLogin} disabled={loading}>
                로그인
              </button>
            )}
          </div>
        </div>

        {/* 모바일 보조 메뉴 */}
        <div className="flex gap-1.5 overflow-x-auto border-t border-line px-4 py-1.5 lg:hidden">
          {visibleMoreNav().map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                isActive(pathname, item.href) ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
            >
              {item.icon} {item.label}
            </Link>
          ))}
        </div>
      </header>

      <div className="mx-auto flex max-w-shell gap-6 px-0 lg:px-4">
        {/* 데스크톱 사이드바 */}
        <aside className="sticky top-[57px] hidden h-[calc(100dvh-57px)] w-[224px] shrink-0 flex-col gap-1 border-r border-line py-6 pr-4 lg:flex">
          <div className="px-3 pb-1.5 text-[0.62rem] font-extrabold uppercase tracking-[0.16em] text-muted">둘러보기</div>
          {MAIN_NAV.map((item) => (
            <Link key={item.href} href={item.href} className={`nav-item ${isActive(pathname, item.href) ? "active" : ""}`}>
              <span className="nav-ico">{item.icon}</span>
              {item.label}
            </Link>
          ))}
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
            업로드는 무손실 WAV 전용 · 마스터 결과는 본인만 내려받습니다.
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
        4개 저작권 신탁단체 미신탁 AI 곡만 유통 · 개인 정산 3.3% 원천징수
        <br />
        문의: help@k-aimusic.com ·{" "}
        <Link href="/cs" className="font-bold text-primary underline-offset-2 hover:underline">
          💬 문의 · 의견 접수
        </Link>{" "}
        · 이용약관·개인정보처리방침·전문가 위탁계약서는 정식 오픈 전 게시됩니다.
      </footer>
    </div>
  );
}
