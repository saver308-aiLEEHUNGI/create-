"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { SessionUser } from "@/lib/types";
import { ApiClientError, apiFetch } from "@/lib/client-api";
import { browserSupabase } from "@/lib/browser-supabase";
import { LoginDialog } from "./LoginDialog";

interface SessionContextValue {
  user: SessionUser | null;
  demo: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  /** 로그인 창을 연다. 짧은 안내 문구를 함께 넘기면 창 맨 위에 보여 준다. (onClick 에 바로 넘겨도 되도록 unknown 허용) */
  openLogin: (message?: unknown) => void;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [demoAvailable, setDemoAvailable] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const [recovering, setRecovering] = useState(false);

  const refresh = useCallback(async () => {
    try {
      /* 비로그인은 200 + {user:null} 로 내려온다(콘솔 401 에러 제거) */
      const data = await apiFetch<{ user: SessionUser | null; demo: boolean; demoAvailable?: boolean }>("/api/me");
      /* 내용이 같으면 같은 객체를 유지한다 — 탭 복귀 때마다 화면이 다시 불러와져 입력이 지워지는 것을 막는다 */
      setUser((prev) => (prev && JSON.stringify(prev) === JSON.stringify(data.user) ? prev : data.user ?? null));
      setDemo(Boolean(data.demo));
      setDemoAvailable(Boolean(data.demoAvailable));
    } catch (err) {
      if (err instanceof ApiClientError) {
        setDemoAvailable(Boolean((err.details as { demoAvailable?: boolean } | undefined)?.demoAvailable));
      }
      setUser(null);
      setDemo(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const sb = browserSupabase();
    if (!sb) return;
    const { data } = sb.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      void refresh();
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  /* 재설정 메일이 홈 등 다른 주소로 떨어져도(Redirect URLs 미등록 시) 새 비밀번호 화면으로 보낸다 */
  useEffect(() => {
    if (!recovering) return;
    setRecovering(false);
    if (pathname !== "/reset-password") router.replace("/reset-password");
  }, [recovering, pathname, router]);

  const signOut = useCallback(async () => {
    const sb = browserSupabase();
    if (sb) await sb.auth.signOut();
    await fetch("/api/demo-login", { method: "DELETE" });
    setUser(null);
    setDemo(false);
    await refresh();
  }, [refresh]);

  /* 닫으면 열기 전에 있던 버튼으로 포커스를 돌려준다 */
  const openerRef = useRef<HTMLElement | null>(null);
  const openLogin = useCallback((message?: unknown) => {
    openerRef.current = document.activeElement as HTMLElement | null;
    setLoginMessage(typeof message === "string" && message.trim() ? message.trim() : null);
    setLoginOpen(true);
  }, []);
  const closeLogin = useCallback(() => {
    setLoginOpen(false);
    window.setTimeout(() => {
      if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
    }, 0);
  }, []);

  const value = useMemo(
    () => ({ user, demo, loading, refresh, openLogin, signOut }),
    [user, demo, loading, refresh, openLogin, signOut],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      <LoginDialog open={loginOpen} notice={loginMessage} demoAvailable={demoAvailable} onClose={closeLogin} onSuccess={() => void refresh()} />
    </SessionContext.Provider>
  );
}
