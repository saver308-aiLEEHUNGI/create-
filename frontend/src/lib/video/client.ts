"use client";
/**
 * 완곡 영상·유튜브 API(/api/video*, /api/youtube*) 호출 도우미 — 로그인 세션(Supabase)이 있으면 Authorization: Bearer 를 붙인다.
 */
import { browserSupabase } from "@/lib/browser-supabase";

export interface VideoResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
}

export async function videoFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<VideoResult<T>> {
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

export interface VideoQuota {
  plan: string;
  label: string;
  admin: boolean;
  unlimited: boolean;
  limit: number | null;
  used: number;
  left: number | null;
  hard_cap: number | null;
  daily_limit: number | null;
  daily_used: number;
  daily_left: number | null;
  running: number;
  watermark: boolean;
  youtube_allowed: boolean;
  whisper_allowed: boolean;
  price_krw: number;
  resets_at: string | null;
}

export interface YoutubeUploadItem {
  id: string;
  job_id: string;
  video_id: string | null;
  privacy_status: "private" | "unlisted" | "public";
  title: string;
  status: "pending" | "uploading" | "done" | "failed";
  error_code: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface VideoJobItem {
  id: string;
  song_id: string;
  title: string;
  artist: string;
  path: "auto" | "bg_video" | "complete";
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  options: { bg?: string; font?: string; watermark?: boolean; lead_sec?: number; show_next_line?: boolean };
  sync_mode: "lrc" | "manual" | "even" | null;
  lines: number;
  english_lines: number;
  /** 영상에서 쓴 줄별 시각 — 적힌 시각을 그대로 쓴 영상(lrc·manual·even) 중 가장 최근 완성 1건에만 있다(악보 자동 연결용) */
  sync_lines?: Array<{ t: number; end: number; text: string }> | null;
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
  result: {
    width: number | null;
    height: number | null;
    duration_sec: number | null;
    bytes: number | null;
    seconds: number | null;
    probe: boolean;
    watermark: boolean;
    bg_id?: string | null;
    lead_sec?: number | null;
    show_next_line?: boolean | null;
    /** 실제로 쓴 자동 싱크 방법 — lrc | manual | align | energy | even | asr | none */
    sync_source?: string | null;
    /** 가사 없이 AI가 받아쓰기를 만든 경우 그 가사 줄 [{t, text}] */
    auto_lyrics?: Array<{ t: number; text: string }> | null;
  } | null;
  download_url: string | null;
  thumb_url: string | null;
  youtube_uploads: YoutubeUploadItem[];
}

export interface YoutubeInfo {
  configured: boolean;
  missing: string[];
  expected_redirect_uri: string;
  connected: boolean;
  status: string | null;
  connected_at: string | null;
  daily_cap: number;
  daily_used_today: number;
}

export interface VideoListResponse {
  /** 이 곡의 최근 스튜디오 완성본(믹싱본) — 없으면 null */
  studio_master?: { finished_at: string | null; key_shift: number } | null;
  quota: VideoQuota;
  jobs: VideoJobItem[];
  running: boolean;
  youtube: YoutubeInfo;
}

/** R2 presigned PUT — 지정한 content-type 으로 영상/커버를 직접 올린다 */
export function putFileToSignedUrl(url: string, file: File, contentType: string, onProgress?: (pct: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`업로드 실패 (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류"));
    xhr.send(file);
  });
}

export const VIDEO_PATH_LABEL: Record<string, string> = {
  auto: "① 자동 생성",
  bg_video: "② 내 영상 + 음원·가사",
  complete: "③ 완성본 그대로",
};

export const PRIVACY_LABEL: Record<string, string> = {
  private: "비공개",
  unlisted: "일부공개",
  public: "공개",
};

export const GRADIENT_LABEL: Record<string, string> = {
  gradient1: "🌌 미드나잇 블루",
  gradient2: "🌇 노을 핑크",
  gradient3: "🌊 딥 틸 블루",
  gradient4: "✨ 골드 스튜디오",
  cover: "🖼️ 커버 이미지",
  video: "🎬 내 배경 영상",
};

/** 완곡 영상 자동 싱크 방법 표시 이름 — 작업 카드에 어느 방법으로 맞췄는지 보여 준다 */
export const SYNC_SOURCE_LABEL: Record<string, string> = {
  lrc: "LRC 타임코드",
  manual: "줄별 직접 입력",
  align: "🎯 노래 자동 정렬(보컬)",
  energy: "🎵 에너지 자동 배분(전주·간주 건너뜀)",
  even: "균등 자동 배분",
  asr: "🎤 가사 자동 받아쓰기(AI)",
  none: "자막 없음",
};
