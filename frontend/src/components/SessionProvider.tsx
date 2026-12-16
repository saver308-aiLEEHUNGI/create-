"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SessionUser } from "@/lib/types";
import { apiFetch } from "@/lib/client-api";
import { browserSupabase } from "@/lib/browser-supabase";
import { LoginDialog } from "./LoginDialog";

interface SessionContextValue {
  user: SessionUser | null;
  demo: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
  openLogin: () => void;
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

  const refresh = useCallback(async () => {
    try {
      const data = await apiFetch<{ user: SessionUser; demo: boolean }>("/api/me");
      setUser(data.user);
      setDemo(Boolean(data.demo));
    } catch {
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
    const { data } = sb.auth.onAuthStateChange(() => {
      void refresh();
    });
    return () => data.subscription.unsubscribe();
  }, [refresh]);

  const signOut = useCallback(async () => {
    const sb = browserSupabase();
    if (sb) await sb.auth.signOut();
    await fetch("/api/demo-login", { method: "DELETE" });
    setUser(null);
    setDemo(false);
    await refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ user, demo, loading, refresh, openLogin: () => setLoginOpen(true), signOut }),
    [user, demo, loading, refresh, signOut],
  );

  return (
    <SessionContext.Provider value={value}>
      {children}
      <LoginDialog open={loginOpen} onClose={() => setLoginOpen(false)} onSuccess={() => void refresh()} />
    </SessionContext.Provider>
  );
}
