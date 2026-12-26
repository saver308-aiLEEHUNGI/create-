"use client";

/**
 * 🔑 비밀번호 재설정 페이지 (/reset-password)
 * 로그인 다이얼로그의 "비밀번호를 잊으셨나요?" → Supabase resetPasswordForEmail 메일 링크로 들어온다.
 * 메일 링크로 만들어진 recovery 세션일 때만 새 비밀번호를 정한다.
 * 그냥 로그인된 상태(만료 링크 포함)에서는 열지 않는다 — 다른 계정의 비밀번호가 바뀌는 일을 막는다.
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { browserSupabase, clearPasswordRecovery, isPasswordRecovery } from "@/lib/browser-supabase";
import { authErrorMessage } from "@/lib/auth-errors";
import { Alert, Card, SectionTitle, Spinner } from "@/components/ui";

type Phase = "checking" | "ready" | "none" | "done";

export function ResetPasswordView() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState("");

  useEffect(() => {
    const sb = browserSupabase();
    if (!sb) {
      setPhase("none");
      return;
    }
    let alive = true;
    let timer: number | undefined;
    const check = async (last: boolean) => {
      const { data } = await sb.auth.getSession();
      if (!alive) return;
      const current = data.session?.user;
      if (current && isPasswordRecovery(current.id)) {
        setAccount(current.email ?? "");
        setPhase("ready");
      } else if (last || !current) {
        setPhase((p) => (p === "checking" ? "none" : p));
      } else {
        /* PASSWORD_RECOVERY 이벤트는 세션 저장 직후에 온다 — 잠깐 기다렸다 한 번 더 본다 */
        timer = window.setTimeout(() => void check(true).catch(() => alive && setPhase("none")), 600);
      }
    };
    void check(false).catch(() => alive && setPhase("none"));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        setAccount(session.user.email ?? "");
        setPhase("ready");
      }
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      sub.subscription.unsubscribe();
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password.length < 8) return setError("비밀번호는 8자 이상으로 정해 주세요.");
    if (password !== password2) return setError("비밀번호가 서로 달라요. 다시 확인해 주세요.");
    const sb = browserSupabase();
    if (!sb) return setError("이 배포에는 Supabase 로그인이 연결되지 않았습니다.");
    setBusy(true);
    try {
      /* 다른 탭에서 계정이 바뀌었으면 멈춘다 */
      const { data: now } = await sb.auth.getSession();
      if (!now.session || !isPasswordRecovery(now.session.user.id)) {
        setPhase("none");
        return;
      }
      const { error: updateError } = await sb.auth.updateUser({ password });
      if (updateError) throw updateError;
      clearPasswordRecovery();
      await sb.auth.signOut().catch(() => null);
      setPassword("");
      setPassword2("");
      setPhase("done");
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-content flex-col gap-3">
      <Card>
        <SectionTitle title="🔑 비밀번호 재설정" right="K-AI MUSIC 로그인" />
        {phase === "checking" ? (
          <div className="py-4">
            <Spinner label="재설정 링크를 확인하는 중" />
          </div>
        ) : phase === "none" ? (
          <div className="mt-2 flex flex-col gap-2" data-reset="none">
            <Alert tone="warn" role="alert">
              재설정 링크가 만료됐거나 올바르지 않아요. 로그인 화면의 “비밀번호를 잊으셨나요?”에서 다시 요청해 주세요.
            </Alert>
            <Link href="/" className="btn w-full sm:w-auto sm:self-start">
              🏠 홈으로 가서 로그인하기
            </Link>
          </div>
        ) : phase === "done" ? (
          <div className="mt-2 flex flex-col gap-2" data-reset="done">
            <Alert tone="good" role="status">비밀번호가 바뀌었습니다. 새 비밀번호로 로그인해 주세요.</Alert>
            <Link href="/" className="btn w-full sm:w-auto sm:self-start">
              🏠 홈으로 가서 로그인하기
            </Link>
          </div>
        ) : (
          <form className="mt-2 flex flex-col gap-2.5" onSubmit={submit} noValidate data-reset="form">
            <p className="text-[0.8rem] leading-relaxed text-muted">
              {account ? <b className="text-ink" data-reset-account>{account}</b> : "내"} 계정에서 새로 쓸 비밀번호를 두 번 입력해 주세요. 8자 이상이어야 합니다.
            </p>
            <div className="flex flex-col gap-1">
              <label className="auth-label" htmlFor="reset-new-password">
                새 비밀번호 <small>8자 이상 · 영문·숫자·특수문자를 섞으면 더 안전해요</small>
              </label>
              <input
                id="reset-new-password"
                className="field"
                type="password"
                autoComplete="new-password"
                placeholder="8자 이상"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                data-reset-field="password"
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="auth-label" htmlFor="reset-confirm-password">
                새 비밀번호 확인
              </label>
              <input
                id="reset-confirm-password"
                className="field"
                type="password"
                autoComplete="new-password"
                placeholder="한 번 더 입력"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                data-reset-field="password2"
              />
            </div>
            {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
            <button type="submit" className="btn w-full sm:w-auto sm:self-start" style={{ minHeight: 48 }} disabled={busy} data-reset-submit>
              {busy ? "저장 중…" : "비밀번호 바꾸기"}
            </button>
          </form>
        )}
      </Card>
    </div>
  );
}
