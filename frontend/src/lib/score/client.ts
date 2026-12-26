"use client";
/**
 * 악보 API(/api/score*) 호출 도우미 — 로그인 세션(Supabase)이 있으면 Authorization: Bearer 를 붙인다.
 */
import { browserSupabase } from "@/lib/browser-supabase";
import type { ScoreJson } from "./score-model";

export interface ScoreResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
}

export async function scoreFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<ScoreResult<T>> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  try {
    const sb = browserSupabase();
    if (sb) {
      const { data } = await sb.auth.getSession();
      const token = data.session?.access_token;
      if (token) headers.set("authorization", `Bearer ${token}`);
    }
  } catch {
    /* 로그인 세션 없음 → 서버가 401 로 답한다 */
  }
  try {
    const res = await fetch(path, { ...init, headers, credentials: "same-origin", cache: "no-store" });
    let data: T | null = null;
    try {
      data = (await res.json()) as T;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export interface ScoreQuota {
  plan: string;
  label: string;
  limit: number;
  used: number;
  left: number;
  resets_at: string | null;
}

export interface ScoreEdited {
  revised: number;
  updated_at: string;
}

export interface ScoreJobItem {
  id: string;
  track_key: string;
  title: string;
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  created_at: string;
  finished_at: string | null;
  warnings: string[];
  files: Record<string, string>;
  has_score: boolean;
  edited: ScoreEdited | null;
}

export interface ScoreListResponse {
  quota: ScoreQuota;
  jobs: ScoreJobItem[];
  /** 다른 곡까지 포함해 지금 만들고 있는 악보가 있는지 */
  running: boolean;
}

export interface ScoreDetailResponse {
  job: { id: string; track_key: string; title: string; status: string; created_at: string; finished_at: string | null };
  draft: ScoreJson | null;
  score: ScoreJson | null;
  edited: ScoreEdited | null;
  files: Record<string, string>;
  warnings: string[];
}

export const SCORE_FILE_LABEL: Record<string, string> = {
  melody_pdf: "🎼 멜로디 악보 PDF",
  melody_xml: "📝 멜로디 수정용 (MusicXML)",
  satb_pdf: "🎼 혼성 4부 PDF",
  satb_xml: "📝 혼성 4부 수정용 (MusicXML)",
};
