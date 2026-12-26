import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, isSupabaseConfigured } from "./env";

/**
 * 서버 전용 Supabase 클라이언트.
 * - service role: RLS 를 우회해야 하는 서버 작업(심사 상태 전이, 정산 적재)에만 사용한다.
 * - anon: 클라이언트가 보낸 access token 검증(auth.getUser)에 사용한다.
 */

let serviceClient: SupabaseClient | null = null;
let anonClient: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / SERVICE_ROLE_KEY).");
  }
  if (!serviceClient) {
    serviceClient = createClient(env.supabaseUrl, env.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { "X-Client-Info": "kaim-web-service" } },
    });
  }
  return serviceClient;
}

export function getAnonClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY).");
  }
  if (!anonClient) {
    anonClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return anonClient;
}

export interface AuthedSupabaseUser {
  id: string;
  email: string;
  accessToken: string;
  /** 회원가입 때 정한 이름(닉네임)이 user_metadata 에 있으면 꺼내 온다 */
  displayName?: string | null;
}

/** 회원이 직접 정하는 값이라 줄바꿈·제어문자·보이지 않는 글자를 빼고 30자로 맞춘다 (차트 창작자 이름으로도 쓰인다) */
export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cs}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\u3164\uffa0\u115f\u1160]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return Array.from(text).slice(0, 30).join("").trim() || null;
}

/** Authorization: Bearer <access_token> 검증 */
export async function getUserFromRequest(req: Request): Promise<AuthedSupabaseUser | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  if (!isSupabaseConfigured()) return null;

  const { data, error } = await getAnonClient().auth.getUser(token);
  if (error || !data.user?.email) return null;
  const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
  const displayName = cleanDisplayName(meta.display_name) ?? cleanDisplayName(meta.name);
  return { id: data.user.id, email: data.user.email, accessToken: token, displayName };
}
