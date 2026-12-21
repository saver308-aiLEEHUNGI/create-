"use client";

import { buildPronounceFixerLink, buildShortformMvLink } from "@/lib/linked-apps";

interface LinkedAppLinksProps {
  /** 전달할 가사 텍스트 (비어 있으면 버튼을 렌더링하지 않는다) */
  lyrics: string;
  /** 버튼 스타일 클래스 (예: "sph-copy sph-copy-ghost") */
  className?: string;
  /** E2E 식별용 접두어 (data 속성에 붙는다) */
  testPrefix?: string;
}

/**
 * 가사를 실어 연동 앱(발음·음절 교정기 / 15초 숏폼 MV)으로 바로 넘기는 링크 버튼 2종.
 * 새 탭에서 열리며 가사는 주소 해시(#lyrics=)로만 전달된다.
 */
export function LinkedAppLinks({ lyrics, className, testPrefix = "linked" }: LinkedAppLinksProps) {
  if (!lyrics.trim()) return null;
  const cls = className ?? "";
  return (
    <>
      <a
        href={buildPronounceFixerLink(lyrics)}
        target="_blank"
        rel="noopener noreferrer"
        className={cls}
        data-linked-app="pronounce-fixer"
        data-testid={`${testPrefix}-pronounce-fixer`}
        title="이 가사를 Suno 한국어 발음·음절 교정기로 보내 새 탭에서 열기"
      >
        🎙️ 발음·음절 교정기로 보내기 ↗
      </a>
      <a
        href={buildShortformMvLink(lyrics)}
        target="_blank"
        rel="noopener noreferrer"
        className={cls}
        data-linked-app="shortform-mv-maker"
        data-testid={`${testPrefix}-shortform-mv`}
        title="이 가사를 15초 숏폼 MV 생성기로 보내 새 탭에서 열기"
      >
        🎬 15초 숏폼 MV로 보내기 ↗
      </a>
    </>
  );
}
