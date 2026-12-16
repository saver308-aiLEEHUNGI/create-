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
}

/** Authorization: Bearer <access_token> 검증 */
export async function getUserFromRequest(req: Request): Promise<AuthedSupabaseUser | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  if (!isSupabaseConfigured()) return null;

  const { data, error } = await getAnonClient().auth.getUser(token);
  if (error || !data.user?.email) return null;
  return { id: data.user.id, email: data.user.email, accessToken: token };
}
