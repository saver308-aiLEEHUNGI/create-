"use client";

/**
 * 🔐 K-AI MUSIC 시작하기 · 로그인 · 회원가입 다이얼로그
 * 시프티 가입 흐름 벤치마킹(녹톡과 같은 방식):
 *   ① 첫 화면은 입력 칸이 아니라 큰 버튼 두 개 — "🎵 무료로 시작하기"(회원가입) / "🔑 로그인"
 *   ② 회원가입: 이름(닉네임) · 이메일 · 비밀번호(8자 이상) · 비밀번호 확인 ·
 *      [필수] 이용약관 동의 · [필수] 개인정보 처리방침 동의 → 가입하기 (Supabase Auth 이메일+비번)
 *   ③ 로그인: 이메일 · 비밀번호 → 로그인, "비밀번호를 잊으셨나요?" → 재설정 메일
 *   ④ "체험 모드로 둘러보기"는 작게 유지
 * 어느 화면에서 열어도 이 다이얼로그 하나(SessionProvider.openLogin)를 쓴다.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { browserSupabase } from "@/lib/browser-supabase";
import { errorMessage } from "@/lib/client-api";
import { authErrorMessage, isAuthNetworkError } from "@/lib/auth-errors";
import { Alert } from "./ui";
import { ModalNav } from "./ModalNav";

type AuthStep = "start" | "signup" | "login" | "reset";

const DEMO_NOTE =
  "체험 모드는 곡 업로드·GPU 렌더를 시뮬레이션합니다. 실제 파일 처리와 정산은 Supabase·R2·GPU 워커 연결 후 동작합니다.";
const SIGNUP_MAIL_MESSAGE =
  "처음 가입하는 이메일이라면 확인 메일을 보냈어요. 메일의 링크를 누르면 가입이 끝납니다. 몇 분이 지나도 메일이 없으면 스팸함을 확인하시고, 전에 가입한 적이 있다면 로그인하거나 비밀번호 찾기를 이용해 주세요.";
/** 이메일 존재 여부를 드러내지 않도록 성공·실패 모두 같은 문구로 안내한다 */
const RESET_SENT_MESSAGE =
  "입력하신 이메일로 가입된 계정이 있다면 비밀번호 재설정 메일을 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요. 메일이 없으면 1~2분 뒤 다시 요청해 주세요.";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STEP_TITLE: Record<AuthStep, string> = {
  start: "🔐 K-AI MUSIC 시작하기",
  signup: "🎵 무료 회원가입",
  login: "🔑 로그인",
  reset: "🔑 비밀번호 찾기",
};

export function LoginDialog({
  open,
  notice = null,
  demoAvailable = false,
  onClose,
  onSuccess,
}: {
  open: boolean;
  /** 로그인을 부른 화면이 건넨 짧은 안내(예: "로그인하면 무료로 악보를 만들어 볼 수 있어요") */
  notice?: string | null;
  /** 체험 모드가 켜진 배포에서만 체험 버튼을 보여 준다 */
  demoAvailable?: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [step, setStep] = useState<AuthStep>("start");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [agreePrivacy, setAgreePrivacy] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  /* 열 때마다 첫 화면(2버튼)으로 돌아간다 — 비밀번호는 비운다 */
  useEffect(() => {
    if (open) {
      setStep("start");
      setPassword("");
      setPassword2("");
      setError(null);
      setMessage(null);
      setBusy(false);
    }
  }, [open]);

  /* Esc 로 닫기 · Tab 은 창 안에서만 돈다 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !rootRef.current) return;
      const items = Array.from(rootRef.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled)"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = rootRef.current.contains(document.activeElement);
      if (e.shiftKey ? !inside || document.activeElement === first : !inside || document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);


  if (!open) return null;

  const go = (next: AuthStep) => {
    setError(null);
    setMessage(null);
    if (next === "reset") setResetEmail(email);
    setStep(next);
  };

  const submitSignup = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setMessage(null);
    const sb = browserSupabase();
    if (!sb) {
      setError("이 배포에는 Supabase 로그인이 아직 연결되지 않았습니다. 체험 모드로 둘러보세요.");
      return;
    }
    const nick = name.trim();
    const mail = email.trim();
    if (!nick) return setError("앱에 표시할 이름(닉네임)을 입력해 주세요.");
    if (!EMAIL_RE.test(mail)) return setError("이메일 형식을 확인해 주세요.");
    if (password.length < 8) return setError("비밀번호는 8자 이상으로 정해 주세요.");
    if (password !== password2) return setError("비밀번호가 서로 달라요. 다시 확인해 주세요.");
    if (!agreeTerms || !agreePrivacy) return setError("이용약관과 개인정보 처리방침에 모두 동의해 주세요.");

    setBusy(true);
    try {
      const { data, error: signUpError } = await sb.auth.signUp({
        email: mail,
        password,
        options: {
          data: { display_name: nick, name: nick },
          /* 보고 있던 화면으로 돌아온다. 허용 목록에 없으면 Supabase 가 Site URL 로 보낸다 */
          emailRedirectTo: `${window.location.origin}${window.location.pathname}${window.location.search}`,
        },
      });
      if (signUpError) throw signUpError;
      if (data.session) {
        /* 이메일 확인을 끈 설정이면 가입 즉시 로그인된다 */
        onSuccess();
        onClose();
        return;
      }
      setMessage(SIGNUP_MAIL_MESSAGE);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setMessage(null);
    const sb = browserSupabase();
    if (!sb) {
      setError("이 배포에는 Supabase 로그인이 아직 연결되지 않았습니다. 체험 모드로 둘러보세요.");
      return;
    }
    const mail = email.trim();
    if (!EMAIL_RE.test(mail)) return setError("이메일 형식을 확인해 주세요.");
    if (!password) return setError("비밀번호를 입력해 주세요.");
    setBusy(true);
    try {
      const { error: signInError } = await sb.auth.signInWithPassword({ email: mail, password });
      if (signInError) throw signInError;
      onSuccess();
      onClose();
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setMessage(null);
    const mail = resetEmail.trim();
    if (!EMAIL_RE.test(mail)) return setError("이메일 형식을 확인해 주세요.");
    setBusy(true);
    try {
      const sb = browserSupabase();
      if (sb) {
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        /* 성공·실패와 무관하게 같은 안내를 보여 계정 존재 여부를 드러내지 않는다 */
        const result = await sb.auth
          .resetPasswordForEmail(mail, origin ? { redirectTo: `${origin}/reset-password` } : undefined)
          .catch((err: unknown) => ({ error: err }));
        /* 인터넷 연결 실패는 이메일과 무관하므로 알린다. 그 밖의 오류(요청 제한 포함)는 계속 숨긴다 */
        if (isAuthNetworkError(result.error)) {
          setError(authErrorMessage(result.error));
          return;
        }
      }
      setMessage(RESET_SENT_MESSAGE);
    } finally {
      setBusy(false);
    }
  };

  const demoLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/demo-login", { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? "체험 모드를 시작할 수 없습니다.");
      }
      onSuccess();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      data-auth-dialog={step}
      ref={rootRef}
      onMouseDown={(e) => {
        /* click 이 아니라 누르기 시작한 곳을 본다 — 입력 글자를 끌어 선택하다 창이 닫히지 않게 */
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="card auth-card w-full max-w-[420px]">
        <ModalNav
          onBack={step === "start" ? onClose : () => go("start")}
          onHome={onClose}
          backLabel={step === "start" ? "← 닫기" : "← 처음으로"}
        />
        <div className="mb-3 flex items-center justify-between gap-2">
          <b id="auth-dialog-title" className="text-[0.95rem]">
            {STEP_TITLE[step]}
          </b>
          <button type="button" className="btn-sub px-2 py-0.5 text-[0.72rem]" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>

        {/* ============ ① 첫 화면 — 큰 버튼 두 개 ============ */}
        {step === "start" ? (
          <>
            {notice ? (
              <div className="mb-3 rounded-xl border border-primary bg-primary-soft px-3 py-2 text-[0.8rem] font-bold leading-snug" role="status" data-auth-message>
                {notice}
              </div>
            ) : null}
            <p className="text-[0.8rem] leading-relaxed text-muted">처음이신가요? 아래에서 하나만 누르면 바로 시작돼요.</p>
            <div className="auth-start">
              <button type="button" className="auth-big auth-big-primary" onClick={() => go("signup")} data-auth-go="signup" autoFocus>
                <span className="auth-big-ico" aria-hidden="true">
                  🎵
                </span>
                <span className="auth-big-txt">
                  <b>무료로 시작하기</b>
                  <small>처음이에요 · 이메일로 간단 가입 (무료)</small>
                </span>
                <span className="auth-big-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
              <button type="button" className="auth-big" onClick={() => go("login")} data-auth-go="login">
                <span className="auth-big-ico" aria-hidden="true">
                  🔑
                </span>
                <span className="auth-big-txt">
                  <b>로그인</b>
                  <small>이미 계정이 있어요</small>
                </span>
                <span className="auth-big-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
            </div>

            {error ? (
              <div className="mt-2">
                <Alert tone="error" role="alert">{error}</Alert>
              </div>
            ) : null}

            {demoAvailable ? (
              <>
                <div className="my-3 border-t border-line" />
                <button type="button" className="btn-sub w-full" onClick={demoLogin} disabled={busy} data-auth-demo>
                  체험 모드로 둘러보기 (샘플 데이터 · 실제 결제 없음)
                </button>
                <p className="mt-2 text-[0.7rem] leading-relaxed text-muted">{DEMO_NOTE}</p>
              </>
            ) : null}
          </>
        ) : null}

        {/* ============ ② 회원가입 ============ */}
        {step === "signup" ? (
          message ? (
            <>
              <Alert tone="good" role="status">{message}</Alert>
              <div className="mt-3 flex flex-col gap-2">
                <button type="button" className="btn w-full" style={{ minHeight: 48 }} onClick={() => go("login")} data-auth-goto-login>
                  로그인 화면으로 가기
                </button>
                <button type="button" className="btn-sub w-full" onClick={() => go("start")}>
                  처음 화면으로
                </button>
              </div>
            </>
          ) : (
            <form className="flex flex-col gap-2.5" onSubmit={submitSignup} noValidate data-auth-form="signup">
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-signup-name">
                  이름 (닉네임) <small>앱에 표시될 이름</small>
                </label>
                <input
                  id="auth-signup-name"
                  className="field"
                  type="text"
                  autoComplete="nickname"
                  placeholder="예: 헌기"
                  maxLength={30}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  data-auth-field="signup-name"
                  autoFocus
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-signup-email">
                  이메일
                </label>
                <input
                  id="auth-signup-email"
                  className="field"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  data-auth-field="signup-email"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-signup-password">
                  비밀번호 <small>8자 이상 · 영문·숫자·특수문자를 섞으면 더 안전해요</small>
                </label>
                <input
                  id="auth-signup-password"
                  className="field"
                  type="password"
                  autoComplete="new-password"
                  placeholder="8자 이상"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  data-auth-field="signup-password"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-signup-password2">
                  비밀번호 확인
                </label>
                <input
                  id="auth-signup-password2"
                  className="field"
                  type="password"
                  autoComplete="new-password"
                  placeholder="한 번 더 입력"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                  data-auth-field="signup-password2"
                />
                {password2 && password !== password2 ? (
                  <span className="text-[0.7rem] font-bold text-danger" role="status">
                    비밀번호가 서로 달라요.
                  </span>
                ) : password2 && password && password === password2 ? (
                  <span className="text-[0.7rem] font-bold text-good" role="status">
                    비밀번호가 같아요.
                  </span>
                ) : null}
              </div>

              <div className="mt-0.5 flex flex-col">
                <label className="auth-check" htmlFor="auth-agree-terms">
                  <input
                    id="auth-agree-terms"
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={(e) => setAgreeTerms(e.target.checked)}
                    data-auth-terms
                  />
                  <span>
                    <b>[필수]</b>{" "}
                    <Link href="/terms" target="_blank" rel="noopener noreferrer" className="auth-inline-link">
                      이용약관
                    </Link>{" "}
                    에 동의합니다
                  </span>
                </label>
                <label className="auth-check" htmlFor="auth-agree-privacy">
                  <input
                    id="auth-agree-privacy"
                    type="checkbox"
                    checked={agreePrivacy}
                    onChange={(e) => setAgreePrivacy(e.target.checked)}
                    data-auth-privacy
                  />
                  <span>
                    <b>[필수]</b>{" "}
                    <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="auth-inline-link">
                      개인정보 처리방침
                    </Link>{" "}
                    에 동의합니다
                  </span>
                </label>
              </div>

              {error ? <Alert tone="error" role="alert">{error}</Alert> : null}

              <button
                type="submit"
                className="btn w-full"
                style={{ minHeight: 50 }}
                disabled={busy || !agreeTerms || !agreePrivacy}
                data-auth-submit="signup"
              >
                {busy ? "가입 중…" : "가입하기"}
              </button>
              {!agreeTerms || !agreePrivacy ? (
                <p className="text-[0.68rem] leading-snug text-muted">약관과 개인정보 처리방침에 모두 동의하면 가입하기 버튼이 켜져요.</p>
              ) : null}
              <p className="text-center text-[0.76rem] text-muted">
                이미 계정이 있어요?{" "}
                <button type="button" className="auth-link-btn" onClick={() => go("login")} data-auth-go="login">
                  로그인
                </button>
              </p>
            </form>
          )
        ) : null}

        {/* ============ ③ 로그인 ============ */}
        {step === "login" ? (
          <>
            <form className="flex flex-col gap-2.5" onSubmit={submitLogin} noValidate data-auth-form="login">
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-login-email">
                  이메일
                </label>
                <input
                  id="auth-login-email"
                  className="field"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  data-auth-field="login-email"
                  autoFocus
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-login-password">
                  비밀번호
                </label>
                <input
                  id="auth-login-password"
                  className="field"
                  type="password"
                  autoComplete="current-password"
                  placeholder="비밀번호"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  data-auth-field="login-password"
                />
              </div>
              {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
              <button type="submit" className="btn w-full" style={{ minHeight: 48 }} disabled={busy} data-auth-submit="login">
                {busy ? "로그인 중…" : "로그인"}
              </button>
            </form>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <button type="button" className="auth-link-btn" onClick={() => go("reset")} data-auth-go="reset">
                비밀번호를 잊으셨나요?
              </button>
              <button type="button" className="auth-link-btn" onClick={() => go("signup")} data-auth-go="signup">
                처음이에요 · 무료로 시작하기
              </button>
            </div>
            {demoAvailable ? (
              <>
                <div className="my-3 border-t border-line" />
                <button type="button" className="btn-sub w-full" onClick={demoLogin} disabled={busy} data-auth-demo>
                  체험 모드로 둘러보기 (샘플 데이터 · 실제 결제 없음)
                </button>
                <p className="mt-2 text-[0.7rem] leading-relaxed text-muted">{DEMO_NOTE}</p>
              </>
            ) : null}
          </>
        ) : null}

        {/* ============ ④ 비밀번호 찾기 ============ */}
        {step === "reset" ? (
          message ? (
            <>
              <Alert tone="good" role="status">{message}</Alert>
              <div className="mt-3 flex flex-col gap-2">
                <button type="button" className="btn w-full" style={{ minHeight: 48 }} onClick={() => go("login")} data-auth-goto-login>
                  로그인 화면으로 가기
                </button>
                <button type="button" className="btn-sub w-full" onClick={() => go("start")}>
                  처음 화면으로
                </button>
              </div>
            </>
          ) : (
            <form className="flex flex-col gap-2.5" onSubmit={submitReset} noValidate data-auth-form="reset">
              <p className="text-[0.78rem] leading-relaxed text-muted">
                가입할 때 쓴 이메일을 넣으면 비밀번호를 새로 정할 수 있는 재설정 메일을 보내 드려요.
              </p>
              <div className="flex flex-col gap-1">
                <label className="auth-label" htmlFor="auth-reset-email">
                  가입 이메일
                </label>
                <input
                  id="auth-reset-email"
                  className="field"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  data-auth-field="reset-email"
                  autoFocus
                />
              </div>
              {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
              <button type="submit" className="btn w-full" style={{ minHeight: 48 }} disabled={busy} data-auth-submit="reset">
                {busy ? "보내는 중…" : "재설정 메일 보내기"}
              </button>
              <p className="text-center text-[0.76rem] text-muted">
                <button type="button" className="auth-link-btn" onClick={() => go("login")} data-auth-go="login">
                  ← 로그인으로 돌아가기
                </button>
              </p>
            </form>
          )
        ) : null}
      </div>
    </div>
  );
}
