"use client";

import Link from "next/link";

/**
 * 모달 상단용 내비게이션 — 모달이 sticky 헤더(← 이전 / 🏠 홈으로)를 가려도
 * 로그인 세션을 유지한 채 바로 이전 화면이나 홈으로 빠져나갈 수 있게 한다.
 * - ← 이전 : 모달을 닫고 모달이 열리기 전 화면으로 돌아간다.
 * - 🏠 홈으로 : 클라이언트 라우팅으로 홈(/)으로 이동한다 (세션 유지).
 */
export function ModalNav({
  onBack,
  onHome,
  backLabel = "← 이전",
  homeLabel = "🏠 홈으로",
}: {
  onBack: () => void;
  onHome?: () => void;
  backLabel?: string;
  homeLabel?: string;
}) {
  return (
    <div className="modal-nav" data-modal-nav>
      <button type="button" className="nav-back-btn" data-modal-back onClick={onBack} aria-label="이전 화면으로 돌아가기">
        {backLabel}
      </button>
      <Link href="/" className="nav-home-btn" data-modal-home onClick={onHome} aria-label="홈으로 이동">
        {homeLabel}
      </Link>
    </div>
  );
}
