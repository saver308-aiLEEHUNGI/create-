"use client";

import { browserSupabase } from "./browser-supabase";

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * 브라우저 → API 호출 공통 래퍼.
 * Supabase 세션이 있으면 Bearer 토큰을 붙이고, 체험 모드는 httpOnly 쿠키로 인증된다.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");

  const sb = browserSupabase();
  if (sb) {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.set("authorization", `Bearer ${token}`);
  }

  const res = await fetch(path, { ...init, headers, credentials: "same-origin", cache: "no-store" });
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    /* 본문 없는 응답 */
  }

  if (!res.ok) {
    const err = (payload as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiClientError(res.status, err?.code ?? "http_error", err?.message ?? `요청에 실패했습니다 (${res.status})`, err?.details);
  }
  return payload as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiClientError) return err.message;
  if (err instanceof Error) return err.message;
  return "알 수 없는 오류가 발생했습니다.";
}

/** WAV 파일을 presigned PUT 으로 R2 에 직접 업로드 */
export async function putToSignedUrl(url: string, file: File, onProgress?: (pct: number) => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("content-type", "audio/wav");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`업로드 실패 (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류"));
    xhr.send(file);
  });
}
