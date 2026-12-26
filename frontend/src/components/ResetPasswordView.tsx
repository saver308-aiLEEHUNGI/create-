"use client";

/**
 * 🔑 비밀번호 재설정 페이지 (/reset-password)
 * 로그인 다이얼로그의 "비밀번호를 잊으셨나요?" → Supabase resetPasswordForEmail 메일 링크로 들어온다.
 * 메일 링크의 recovery 세션(supabase-js detectSessionInUrl)이 있으면 새 비밀번호를 정하고,
 * 없거나 만료됐으면 다시 요청하라고 안내한다.
 */
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { browserSupabase } from "@/lib/browser-supabase";
import { errorMessage } from "@/lib/client-api";
import { Alert, Card, SectionTitle, Spinner } from "@/components/ui";

type Phase = "checking" | "ready" | "none" | "done";

export function ResetPasswordView() {
  const [phase, setPhase] = useState<Phase>("checking");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sb = browserSupabase();
    if (!sb) {
      setPhase("none");
      return;
    }
    let alive = true;
    sb.auth
      .getSession()
      .then(({ data }) => {
        if (!alive) return;
        setPhase(data.session ? "ready" : "none");
      })
      .catch(() => alive && setPhase("none"));
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if ((event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") && session) setPhase("ready");
    });
    return () => {
      alive = false;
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
      const { error: updateError } = await sb.auth.updateUser({ password });
      if (updateError) throw updateError;
      await sb.auth.signOut().catch(() => null);
      setPassword("");
      setPassword2("");
      setPhase("done");
    } catch (err) {
      setError(errorMessage(err));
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
            <p className="text-[0.8rem] leading-relaxed text-muted">새로 쓸 비밀번호를 두 번 입력해 주세요. 8자 이상이어야 합니다.</p>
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
