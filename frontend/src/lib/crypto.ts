import { createHmac, timingSafeEqual } from "node:crypto";

/** GPU 워커 → API 콜백 서명 (HMAC-SHA256). 워커는 WORKER_CALLBACK_SECRET 환경변수로 서명한다. */
export function signBody(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyBodySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = signBody(rawBody, secret);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim().toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 매장 BGM 플레이리스트 등 짧은 서명 토큰 */
export function shortToken(seed: string, secret: string, ttlMs = 3600_000): string {
  const exp = Date.now() + ttlMs;
  const payload = `${seed}.${exp}`;
  return `${exp}.${signBody(payload, secret).slice(0, 32)}`;
}

export function verifyShortToken(token: string, seed: string, secret: string): boolean {
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!exp || !sig || Date.now() > exp) return false;
  return signBody(`${seed}.${exp}`, secret).slice(0, 32) === sig;
}
