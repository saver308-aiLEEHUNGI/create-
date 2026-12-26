/**
 * YouTube OAuth 2.0 (Google) + refresh_token AES-256-GCM 암호화 — 서버 전용.
 * 최소 스코프: https://www.googleapis.com/auth/youtube.upload (업로드만 · 읽기/삭제 권한 요청 안 함)
 * 환경변수: YOUTUBE_CLIENT_ID · YOUTUBE_CLIENT_SECRET · YOUTUBE_REDIRECT_URI · YOUTUBE_TOKEN_ENC_KEY
 *   - 값이 없으면 configured:false 와 부족한 이름(missing)을 돌려주고, 가짜 토큰·거짓 성공을 만들지 않는다.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { siteUrl } from "./video-server";

const read = (k: string): string => (process.env[k] ?? "").trim();

export const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export interface YoutubeConfig {
  configured: boolean;
  missing: string[];
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** YOUTUBE_REDIRECT_URI 가 비어 있을 때 사용자가 Google Cloud 에 등록해야 할 값(안내용) */
  expectedRedirectUri: string;
  tokenKey: Buffer | null;
}

function parseTokenKey(raw: string): Buffer | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[0-9a-f]{64}$/i.test(s)) return Buffer.from(s, "hex");
  try {
    const b = Buffer.from(s, "base64");
    if (b.length === 32) return b;
  } catch {
    /* noop */
  }
  const u = Buffer.from(s, "utf8");
  return u.length === 32 ? u : null;
}

export function youtubeConfig(): YoutubeConfig {
  const clientId = read("YOUTUBE_CLIENT_ID");
  const clientSecret = read("YOUTUBE_CLIENT_SECRET");
  const redirectUri = read("YOUTUBE_REDIRECT_URI");
  const tokenKey = parseTokenKey(read("YOUTUBE_TOKEN_ENC_KEY"));
  const expectedRedirectUri = `${siteUrl()}/api/youtube/callback`;
  const missing: string[] = [];
  if (!clientId) missing.push("YOUTUBE_CLIENT_ID");
  if (!clientSecret) missing.push("YOUTUBE_CLIENT_SECRET");
  if (!redirectUri) missing.push("YOUTUBE_REDIRECT_URI");
  if (!tokenKey) missing.push("YOUTUBE_TOKEN_ENC_KEY");
  return { configured: missing.length === 0, missing, clientId, clientSecret, redirectUri, expectedRedirectUri, tokenKey };
}

/** refresh_token → AES-256-GCM (12바이트 iv · 16바이트 tag), DB 에는 암호문만 저장 */
export function encryptToken(plain: string): { enc: string; iv: string; tag: string } {
  const key = youtubeConfig().tokenKey;
  if (!key) throw new Error("YOUTUBE_TOKEN_ENC_KEY 없음");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { enc: enc.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function decryptToken(row: { token_enc: string; token_iv: string; token_tag: string }): string | null {
  const key = youtubeConfig().tokenKey;
  if (!key) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.token_iv, "base64"));
    decipher.setAuthTag(Buffer.from(row.token_tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(row.token_enc, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url"); // 64자
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildGoogleAuthUrl(opts: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const q = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${GOOGLE_AUTH_URL}?${q.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeAuthCode(opts: { code: string; codeVerifier: string }): Promise<{ ok: boolean; data?: TokenResponse; error?: string }> {
  const cfg = youtubeConfig();
  if (!cfg.configured) return { ok: false, error: "not_configured" };
  try {
    const body = new URLSearchParams({
      code: opts.code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: "authorization_code",
      code_verifier: opts.codeVerifier,
    });
    const r = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const d = (await r.json().catch(() => null)) as TokenResponse | null;
    if (!r.ok || !d?.access_token) return { ok: false, error: d?.error ?? `http_${r.status}` };
    return { ok: true, data: d };
  } catch (e) {
    console.error("[youtube/token] exchange", (e as Error).name);
    return { ok: false, error: "network" };
  }
}

export async function refreshAccessToken(refreshToken: string): Promise<{ ok: boolean; accessToken?: string; scope?: string; error?: string }> {
  const cfg = youtubeConfig();
  if (!cfg.configured) return { ok: false, error: "not_configured" };
  try {
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    const r = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const d = (await r.json().catch(() => null)) as TokenResponse | null;
    if (!r.ok || !d?.access_token) return { ok: false, error: d?.error ?? `http_${r.status}` };
    return { ok: true, accessToken: d.access_token, scope: d.scope };
  } catch (e) {
    console.error("[youtube/token] refresh", (e as Error).name);
    return { ok: false, error: "network" };
  }
}

/** 연결 해제 시 Google revoke 호출(즉시) — 실패해도 DB 삭제는 진행한다 */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const r = await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "",
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** 오늘(KST) 전역 업로드 수 — 하루 80곡 소프트 캡 표시용 */
export function kstDayStartIso(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  const startK = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  return new Date(startK - 9 * 3600 * 1000).toISOString();
}
