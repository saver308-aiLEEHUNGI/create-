"use client";

import { useState } from "react";
import { browserSupabase } from "@/lib/browser-supabase";
import { errorMessage } from "@/lib/client-api";
import { Alert } from "./ui";
import { ModalNav } from "./ModalNav";

export function LoginDialog({ open, onClose, onSuccess }: { open: boolean; onClose: () => void; onSuccess: () => void }) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const sb = browserSupabase();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!sb) {
      setError("이 배포에는 Supabase 로그인이 아직 연결되지 않았습니다. 체험 모드로 둘러보세요.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error: signUpError } = await sb.auth.signUp({ email, password });
        if (signUpError) throw signUpError;
        setMessage("가입 확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 다시 로그인해 주세요. (Supabase에서 이메일 확인을 끈 경우 바로 로그인됩니다.)");
      } else {
        const { error: signInError } = await sb.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
        onSuccess();
        onClose();
      }
    } catch (err) {
      setError(errorMessage(err));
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="card w-full max-w-[400px]">
        <ModalNav onBack={onClose} onHome={onClose} />
        <div className="mb-3 flex items-center justify-between">
          <b className="text-[0.95rem]">🔐 K-AI MUSIC 로그인</b>
          <button type="button" className="btn-sub px-2 py-0.5 text-[0.72rem]" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>

        <div className="mb-3 flex gap-1.5">
          <button
            type="button"
            className={`seg-tab ${mode === "signin" ? "active" : ""}`}
            onClick={() => setMode("signin")}
          >
            로그인
          </button>
          <button
            type="button"
            className={`seg-tab ${mode === "signup" ? "active" : ""}`}
            onClick={() => setMode("signup")}
          >
            회원가입
          </button>
        </div>

        <form className="flex flex-col gap-2" onSubmit={submit}>
          <input
            className="field"
            type="email"
            autoComplete="email"
            placeholder="이메일"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="field"
            type="password"
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            placeholder="비밀번호 (8자 이상)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />
          <button className="btn" type="submit" disabled={busy}>
            {busy ? "처리 중…" : mode === "signup" ? "가입하기" : "로그인"}
          </button>
        </form>

        {error ? (
          <div className="mt-2">
            <Alert tone="error">{error}</Alert>
          </div>
        ) : null}
        {message ? (
          <div className="mt-2">
            <Alert tone="good">{message}</Alert>
          </div>
        ) : null}

        <div className="my-3 border-t border-line" />

        <button type="button" className="btn-sub w-full" onClick={demoLogin} disabled={busy}>
          체험 모드로 둘러보기 (샘플 데이터 · 실제 결제 없음)
        </button>
        <p className="mt-2 text-[0.7rem] leading-relaxed text-muted">
          체험 모드는 곡 업로드·GPU 렌더를 시뮬레이션합니다. 실제 파일 처리와 정산은 Supabase·R2·GPU 워커 연결 후
          동작합니다.
        </p>
      </div>
    </div>
  );
}
