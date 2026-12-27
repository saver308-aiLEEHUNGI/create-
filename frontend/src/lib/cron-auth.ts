import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "./env";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * 크론 인증 — Authorization: Bearer <CRON_SECRET> 만 허용한다.
 * CRON_SECRET 이 없으면 누구도 통과시키지 않는다(fail-closed). x-vercel-cron 헤더·UA 는
 * 누구나 흉내 낼 수 있어 인증 근거로 쓰지 않는다. (Vercel 은 CRON_SECRET 이 있으면 이 헤더를 자동으로 붙인다)
 */
export function isCronAuthorized(req: Request): boolean {
  const secret = env.cronSecret;
  if (!secret) {
    console.error("[cron] CRON_SECRET 이 설정되지 않아 크론 호출을 거절했습니다.");
    return false;
  }
  return timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
