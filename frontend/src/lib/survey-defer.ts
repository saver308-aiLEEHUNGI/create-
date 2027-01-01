import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * 설문 '나중에' — 24시간 미루기 서명 토큰 (의존성 없는 순수 함수 — 단위 시험에서 직접 쓴다).
 *
 * 쿠키 값: `{만료 unix초}.{HMAC-SHA256 앞 32자}` — 회원 ID 와 만료 시각을 함께 서명해
 * 다른 회원의 값으로 바꿔 쓰거나 만료 시각을 늘려도 서명이 맞지 않는다.
 */

export const SURVEY_DEFER_COOKIE = "kaim_survey_defer";
export const SURVEY_DEFER_SECONDS = 24 * 60 * 60;

function mac(secret: string, userId: string, expRaw: string): string {
  return createHmac("sha256", secret).update(`survey-defer|${userId}|${expRaw}`, "utf8").digest("hex").slice(0, 32);
}

export function signSurveyDefer(userId: string, expSec: number, secret: string): string {
  if (!secret) return "";
  return `${expSec}.${mac(secret, userId, String(expSec))}`;
}

export function isSurveyDeferToken(
  token: string | null | undefined,
  userId: string,
  nowSec: number,
  secret: string,
): boolean {
  if (!token || !secret) return false;
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= nowSec || !sig) return false;
  const expect = mac(secret, userId, expRaw);
  const a = Buffer.from(expect, "utf8");
  const b = Buffer.from(sig, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 요청 쿠키 헤더에서 이름이 같은 값 하나를 꺼낸다 */
export function readCookieValue(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

/** 이 회원이 지금 설문을 미뤄 둔 상태인가 (서명·회원·만료 확인) */
export function isSurveyDeferredFor(
  req: Request,
  userId: string,
  nowSec: number,
  secret: string,
): boolean {
  return isSurveyDeferToken(readCookieValue(req, SURVEY_DEFER_COOKIE), userId, nowSec, secret);
}
