import { env, isEngineConfigured } from "./env";

/**
 * GPU 음향 워커 호출 클라이언트.
 * - self / modal: FastAPI(audio-engine/main.py) 의 POST /process
 * - runpod: RunPod Serverless API /run → { id }
 * 워커는 작업이 끝나면 callback_url 로 결과를 POST 한다(HMAC 서명).
 */

export interface RenderInput {
  url: string;
  kind: "master" | "vocal" | "instrumental";
}

export interface RenderParams {
  genre: string;
  keyShift: number;
  outputMode: string;
  targetLufs: number;
  truePeakDbtp: number;
  eqBands: { id: string; type: string; freq: number; gainDb: number; q: number }[];
  multiband: { low: number; mid: number; high: number };
  stems: { name: string; gainDb: number; muted: boolean; pan: number }[];
  quickPro: {
    vocalGainDb: number;
    instGainDb: number;
    carveDb: number;
    deessDb: number;
    stereoWidthPct: number;
    lowEqDb: number;
    airEqDb: number;
    compRatio: number;
    reverbPct: number;
    gate: string;
  } | null;
  addInstruments: string[];
  /** 품질 업그레이드 — 엔진 기본 ON, 끌 수 있음 */
  dynamicBreathing: boolean;
  adaptiveCleanup: boolean;
  phaseMode: "linear" | "analog";
  /** 레퍼런스 기준곡 R2 presigned GET URL (선택) */
  referenceUrl: string | null;
  /** 레퍼런스 매칭 강도 0~1 (0 = 끔) */
  matchStrength: number;
}

export interface RenderPayload {
  jobId: string;
  mode: "simple" | "quick_pro" | "master_pro";
  inputs: RenderInput[];
  params: RenderParams;
  output: { sampleRate: number; bitDepth: number; resultKey: string; uploadUrl: string | null };
  callbackUrl: string;
}

export interface DispatchResult {
  dispatched: boolean;
  providerJobId: string | null;
  error: string | null;
}

function toWorkerBody(payload: RenderPayload) {
  return {
    job_id: payload.jobId,
    mode: payload.mode,
    inputs: payload.inputs.map((i) => ({ url: i.url, kind: i.kind })),
    params: {
      genre: payload.params.genre,
      key_shift: payload.params.keyShift,
      output_mode: payload.params.outputMode,
      target_lufs: payload.params.targetLufs,
      true_peak_dbtp: payload.params.truePeakDbtp,
      eq_bands: payload.params.eqBands.map((b) => ({ id: b.id, type: b.type, freq: b.freq, gain_db: b.gainDb, q: b.q })),
      multiband: payload.params.multiband,
      stems: payload.params.stems.map((s) => ({ name: s.name, gain_db: s.gainDb, muted: s.muted, pan: s.pan })),
      quick_pro: payload.params.quickPro
        ? {
            vocal_gain_db: payload.params.quickPro.vocalGainDb,
            inst_gain_db: payload.params.quickPro.instGainDb,
            carve_db: payload.params.quickPro.carveDb,
            deess_db: payload.params.quickPro.deessDb,
            stereo_width_pct: payload.params.quickPro.stereoWidthPct,
            low_eq_db: payload.params.quickPro.lowEqDb,
            air_eq_db: payload.params.quickPro.airEqDb,
            comp_ratio: payload.params.quickPro.compRatio,
            reverb_pct: payload.params.quickPro.reverbPct,
            gate: payload.params.quickPro.gate,
          }
        : null,
      add_instruments: payload.params.addInstruments,
      dynamic_breathing: payload.params.dynamicBreathing,
      adaptive_cleanup: payload.params.adaptiveCleanup,
      phase_mode: payload.params.phaseMode,
      reference_url: payload.params.referenceUrl,
      match_strength: payload.params.matchStrength,
    },
    output: {
      sample_rate: payload.output.sampleRate,
      bit_depth: payload.output.bitDepth,
      result_key: payload.output.resultKey,
      upload_url: payload.output.uploadUrl,
    },
    callback_url: payload.callbackUrl,
  };
}

export async function dispatchRender(payload: RenderPayload): Promise<DispatchResult> {
  if (!isEngineConfigured()) {
    return { dispatched: false, providerJobId: null, error: "GPU 워커가 설정되지 않았습니다(AUDIO_ENGINE_URL)." };
  }

  const body = JSON.stringify(toWorkerBody(payload));
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (env.audioEngineApiKey) headers.authorization = `Bearer ${env.audioEngineApiKey}`;

  let url: string;
  let runpod = false;

  if (env.audioEngineProvider === "runpod") {
    url = `https://api.runpod.ai/v2/${env.runpodEndpointId}/run`;
    headers.authorization = `Bearer ${env.audioEngineApiKey}`;
    runpod = true;
  } else {
    url = `${env.audioEngineUrl}/process`;
  }

  const requestBody = runpod ? JSON.stringify({ input: toWorkerBody(payload) }) : body;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: requestBody,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) {
      return { dispatched: false, providerJobId: null, error: `GPU 워커 ${res.status}: ${text.slice(0, 400)}` };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* 워커가 JSON 이 아닌 응답을 준 경우 */
    }
    const providerJobId = String(parsed.id ?? parsed.job_id ?? parsed.requestId ?? "") || null;
    return { dispatched: true, providerJobId, error: null };
  } catch (err) {
    return { dispatched: false, providerJobId: null, error: `GPU 워커 연결 실패: ${(err as Error).message}` };
  }
}

/** 1차 AI 청음 (/analyze) — 5~10초 내 응답하는 경량 엔드포인트 */
export interface AnalyzePayload {
  songId: string;
  url: string;
  durationSec?: number | null;
}

export interface AnalyzeResult {
  ok: boolean;
  score: number | null;
  detail: Record<string, unknown> | null;
  error: string | null;
  demo: boolean;
}

export async function analyzeSong(payload: AnalyzePayload): Promise<AnalyzeResult> {
  if (!isEngineConfigured()) {
    return { ok: false, score: null, detail: null, error: "GPU 워커 미설정", demo: true };
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (env.audioEngineApiKey) headers.authorization = `Bearer ${env.audioEngineApiKey}`;
  try {
    const res = await fetch(`${env.audioEngineUrl}/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify({ song_id: payload.songId, url: payload.url, duration_sec: payload.durationSec ?? null }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, score: null, detail: null, error: `analyze ${res.status}`, demo: false };
    const data = (await res.json()) as { score?: number; detail?: Record<string, unknown> };
    return { ok: true, score: typeof data.score === "number" ? data.score : null, detail: data.detail ?? null, error: null, demo: false };
  } catch (err) {
    return { ok: false, score: null, detail: null, error: (err as Error).message, demo: false };
  }
}
