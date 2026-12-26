"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

/** 비밀번호 재설정 메일로 들어온 계정 표시 (이 탭에서만, 15분) */
const RECOVERY_KEY = "kaim_pw_recovery_v1";
const RECOVERY_TTL_MS = 15 * 60 * 1000;
let recovery: { uid: string; at: number } | null = null;

function setRecovery(uid: string | null): void {
  recovery = uid ? { uid, at: Date.now() } : null;
  try {
    if (recovery) window.sessionStorage.setItem(RECOVERY_KEY, JSON.stringify(recovery));
    else window.sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    /* 저장소를 못 써도 새로고침 전까지는 메모리 값으로 동작한다 */
  }
}

export function clearPasswordRecovery(): void {
  setRecovery(null);
}

/**
 * 지금 세션이 재설정 메일 링크로 만들어진 세션인지 확인한다.
 * 화면이 엉뚱한 계정의 비밀번호를 바꾸지 않게 하는 장치이며, 서버 권한 검사를 대신하지 않는다.
 */
export function isPasswordRecovery(uid: string): boolean {
  let cur = recovery;
  if (!cur) {
    try {
      cur = JSON.parse(window.sessionStorage.getItem(RECOVERY_KEY) ?? "null") as typeof recovery;
    } catch {
      cur = null;
    }
  }
  return Boolean(cur && cur.uid === uid && Date.now() - cur.at < RECOVERY_TTL_MS);
}

/** 브라우저용 Supabase 클라이언트 (로그인 세션은 localStorage 에 유지) */
export function browserSupabase(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  if (!cached) {
    cached = createClient(url, anon, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    if (typeof window !== "undefined") {
      cached.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY" && session) setRecovery(session.user.id);
        if (event === "SIGNED_OUT") setRecovery(null);
      });
    }
  }
  return cached;
}
