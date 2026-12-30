"use client";
/**
 * 「전체 가사 가져오기」 클라이언트 도우미 — 악보 생성기(ScorePanel)와 완곡 영상(VideoPanel)이 함께 쓴다.
 *   1) POST /api/score/lyrics { trackId } → job_id
 *   2) 2.5초마다 GET /api/score/lyrics?job=…&track=… → pending 이면 계속, 끝나면 { text, lines, proof }
 * 전곡(全曲)을 AI 가 듣고 받아쓴 뒤, 서버가 Claude/OpenAI 로 문맥 교정한 교정본(문맥 교정 실패 시 원본 표시)을 돌려준다.
 */
import { scoreFetch } from "./client";

export interface FullLyricsLine {
  start?: number;
  end?: number;
  text: string;
}

export interface FullLyricsProof {
  applied: boolean;
  provider: string | null;
  label: string;
  changed: boolean;
}

export interface FullLyricsImportResult {
  ok: boolean;
  pending?: boolean;
  job_id?: string;
  text?: string;
  lines?: FullLyricsLine[];
  proof?: FullLyricsProof;
  raw_text?: string;
  code?: string;
  message?: string;
}

export const FULL_LYRICS_ERRORS: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  not_found: "내가 올린 곡만 가사를 가져올 수 있습니다.",
  no_vocal: "노래하는 목소리를 찾지 못해 가사를 가져오지 못했습니다. 보컬이 있는 곡인지 확인해 주세요.",
  no_lyrics: "노래하는 목소리를 찾지 못해 가사를 가져오지 못했습니다. 보컬이 있는 곡인지 확인해 주세요.",
  too_long: "6분 이하 곡만 전체 가사를 가져올 수 있습니다. 가사를 직접 붙여 넣으면 진행됩니다.",
  too_short: "10초보다 짧은 곡은 가사를 가져올 수 없습니다. 가사를 직접 붙여 넣으면 진행됩니다.",
  bad_audio: "음원을 읽지 못했습니다. 다시 시도해 주세요.",
  bad_request: "잘못된 요청입니다. 다시 시도해 주세요.",
  rate_limited: "가사 가져오기 요청이 너무 많습니다(한 사람당 한 시간 4회·하루 12회). 잠시 후 다시 시도해 주세요. 급하면 가사를 직접 붙여 넣으면 진행됩니다.",
  timeout: "가사 가져오기가 오래 걸려 멈췄습니다. 잠시 후 다시 시도해 주세요. 급하면 가사를 직접 붙여 넣으면 진행됩니다.",
  server: "가사 가져오기 서버에 문제가 생겼습니다. 잠시 후 다시 시도해 주세요. 급하면 가사를 직접 붙여 넣으면 진행됩니다.",
};

export const fullLyricsErrorText = (code: string | null | undefined, message?: string | null): string =>
  (code && FULL_LYRICS_ERRORS[code]) || (message && message.trim()) || FULL_LYRICS_ERRORS.server;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runFullLyricsImport(
  trackId: string,
  opts?: { onStatus?: (msg: string) => void; timeoutMs?: number; pollMs?: number },
): Promise<FullLyricsImportResult> {
  const onStatus = opts?.onStatus ?? (() => {});
  const timeoutMs = opts?.timeoutMs ?? 7 * 60 * 1000;
  const pollMs = opts?.pollMs ?? 2500;
  onStatus("AI가 곡 전체를 듣고 가사를 가져오는 중… (보통 1~3분)");
  const start = await scoreFetch<{ ok?: boolean; job_id?: string; code?: string }>("/api/score/lyrics", {
    method: "POST",
    body: JSON.stringify({ trackId }),
  });
  if (!start.ok || !start.data?.ok || !start.data.job_id) {
    return { ok: false, code: start.data?.code ?? (start.status === 401 ? "login" : "server") };
  }
  const job = start.data.job_id;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    const p = await scoreFetch<FullLyricsImportResult>(`/api/score/lyrics?job=${encodeURIComponent(job)}&track=${encodeURIComponent(trackId)}`);
    if (p.status === 401) return { ok: false, code: "login" };
    if (!p.ok || !p.data) continue; // 일시적인 서버 오류는 다음 차수에 다시 물어본다
    if (p.data.pending) continue;
    return p.data;
  }
  return { ok: false, code: "timeout" };
}
