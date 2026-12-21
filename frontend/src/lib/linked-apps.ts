/**
 * 🔗 K-AI MUSIC 연동 웹앱 링크
 * - 🎙️ Suno 한국어 발음·음절 교정기 (무료)
 * - 🎬 15초 숏폼 MV 생성기 (무료 체험 / AI MIX MASTERING 회원 할인가 $2.90)
 *
 * 가사는 서버를 거치지 않고 주소 해시(#lyrics=)로만 전달한다.
 */

export const PRONOUNCE_FIXER_URL = "https://suno-pronounce-fixer.vercel.app";
export const SHORTFORM_MV_URL = "https://shortform-mv-maker.vercel.app";

/** 가사가 있으면 `#lyrics=<encodeURIComponent(가사)>` 해시를 붙인다. */
export function withLyricsHash(baseUrl: string, lyrics?: string | null): string {
  const text = lyrics ?? "";
  if (!text.trim()) return baseUrl;
  return `${baseUrl}/#lyrics=${encodeURIComponent(text)}`;
}

export function buildPronounceFixerLink(lyrics?: string | null): string {
  return withLyricsHash(PRONOUNCE_FIXER_URL, lyrics);
}

export function buildShortformMvLink(lyrics?: string | null): string {
  return withLyricsHash(SHORTFORM_MV_URL, lyrics);
}

export const LINKED_APPS = [
  {
    id: "pronounce-fixer",
    emoji: "🎙️",
    name: "Suno 한국어 발음·음절 교정기",
    href: PRONOUNCE_FIXER_URL,
    summary: "겹받침·된소리·음절 균형 점검",
    detail: "겹받침·된소리·음절 균형 점검, Suno 보컬 명료도 최적화",
    priceLabel: "무료",
    cta: "발음 교정기 열기",
  },
  {
    id: "shortform-mv-maker",
    emoji: "🎬",
    name: "15초 숏폼 MV 생성기",
    href: SHORTFORM_MV_URL,
    summary: "음원·가사로 9:16 세로형 숏폼 뮤비 제작",
    detail: "음원·가사로 9:16 세로형 숏폼 뮤비 제작",
    priceLabel: "무료 체험",
    discountLabel: "AI MIX MASTERING 회원 할인가($2.90)",
    cta: "숏폼 MV 만들기",
  },
] as const;
