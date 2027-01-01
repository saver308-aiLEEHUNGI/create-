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
  /** 관리자(role='admin')는 null — unlimited=true 와 함께 온다 */
  limit: number | null;
  used: number;
  left: number | null;
  /** 관리자 무제한 (score_quota RPC) */
  unlimited?: boolean;
  admin?: boolean;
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
  /** 같은 사이트 주소로 파일을 직접 받는 주소(저장 창·사진 변환용 · 6시간 서명) */
  streamFiles?: Record<string, string>;
  missingFiles?: string[];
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
  /** 같은 사이트 주소로 파일을 직접 받는 주소(저장 창·사진 변환용 · 6시간 서명) */
  streamFiles?: Record<string, string>;
  /** 수정본 폴더에 실제로 없어 목록에서 뺀 파일 키들(예: 예전 수정본의 파트 연습 MP3) — 초안 음원으로 대신 채우지 않는다 */
  missingFiles?: string[];
  warnings: string[];
  /** 실시간 검산 재생용 같은 주소(서버가 서명한 스트림 주소). vocal/inst 스템이 있을 때만 있다 */
  audio?: { vocal?: string; inst?: string };
  /** 악보 0마디가 원곡 오디오의 몇 초 지점인지(보컬과 박자 맞춰 재생할 때 사용) */
  verify?: { offset: number; u: number; total_sec?: number } | null;
}

export const SCORE_FILE_LABEL: Record<string, string> = {
  melody_pdf: "🎼 멜로디 악보 PDF",
  melody_xml: "📝 멜로디 수정용 (MusicXML)",
  satb_pdf: "🎼 혼성 4부 PDF",
  satb_xml: "📝 혼성 4부 수정용 (MusicXML)",
  duet_pdf: "🎼 2부 (S+A) PDF",
  duet_xml: "📝 2부 (S+A) 수정용 (MusicXML)",
  duet_midi: "🎹 2부 (S+A) MIDI (.mid)",
  duet_S_focus_mp3: "🎼 2부 소프라노 파트 강조 MP3",
  duet_A_focus_mp3: "🎼 2부 알토 파트 강조 MP3",
  duet_S_minus_mp3: "🎤 2부 소프라노 빼고 MR MP3",
  duet_A_minus_mp3: "🎤 2부 알토 빼고 MR MP3",
  chord_sheet_pdf: "📄 가사+코드 요약 PDF",
  midi: "🎹 MIDI (.mid)",
  verify_mp3: "🎧 L/R 검산 음원 (L:악보·R:보컬)",
  vocal_mp3: "🎤 보컬 스템 (MP3)",
  inst_mp3: "🎼 반주 스템 (MP3)",
  satb_S_focus_mp3: "🎼 소프라노 파트 강조 MP3",
  satb_A_focus_mp3: "🎼 알토 파트 강조 MP3",
  satb_T_focus_mp3: "🎼 테너 파트 강조 MP3",
  satb_B_focus_mp3: "🎼 베이스 파트 강조 MP3",
  satb_S_minus_mp3: "🎤 소프라노 빼고 MR MP3",
  satb_A_minus_mp3: "🎤 알토 빼고 MR MP3",
  satb_T_minus_mp3: "🎤 테너 빼고 MR MP3",
  satb_B_minus_mp3: "🎤 베이스 빼고 MR MP3",
};

/** 파일 키 → 저장할 때 쓰는 파일 이름(서버 FILES 와 같은 이름 · 제목 + 이 이름으로 저장된다) */
export const SCORE_FILE_NAME: Record<string, string> = {
  melody_pdf: "멜로디 악보.pdf",
  melody_xml: "멜로디 악보 (수정용).musicxml",
  satb_pdf: "혼성 4부.pdf",
  satb_xml: "혼성 4부 (수정용).musicxml",
  duet_pdf: "2부 (S+A).pdf",
  duet_xml: "2부 (S+A) (수정용).musicxml",
  duet_midi: "2부 (S+A) MIDI.mid",
  duet_S_focus_mp3: "2부 소프라노 파트 강조.mp3",
  duet_A_focus_mp3: "2부 알토 파트 강조.mp3",
  duet_S_minus_mp3: "2부 소프라노 빼고 MR.mp3",
  duet_A_minus_mp3: "2부 알토 빼고 MR.mp3",
  chord_sheet_pdf: "가사·코드 요약 악보.pdf",
  midi: "멜로디 MIDI.mid",
  verify_mp3: "L-R 검산 음원 (L=악보·R=보컬).mp3",
  vocal_mp3: "보컬 스템.mp3",
  inst_mp3: "반주 스템.mp3",
  satb_S_focus_mp3: "소프라노 파트 강조.mp3",
  satb_A_focus_mp3: "알토 파트 강조.mp3",
  satb_T_focus_mp3: "테너 파트 강조.mp3",
  satb_B_focus_mp3: "베이스 파트 강조.mp3",
  satb_S_minus_mp3: "소프라노 빼고 MR.mp3",
  satb_A_minus_mp3: "알토 빼고 MR.mp3",
  satb_T_minus_mp3: "테너 빼고 MR.mp3",
  satb_B_minus_mp3: "베이스 빼고 MR.mp3",
};

/** 저장 창에 제안할 파일 이름 — "곡 제목 - 멜로디 악보.pdf" */
export function scoreFileName(title: string, key: string): string {
  const t = String(title ?? "").trim() || "내 곡";
  return `${t} - ${SCORE_FILE_NAME[key] ?? key}`;
}
