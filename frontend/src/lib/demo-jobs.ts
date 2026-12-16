/**
 * 데모 작업(job) — GPU 워커가 없을 때도 스튜디오 UI의 큐 상태/완료 흐름을 검증한다.
 * 실제 파일은 생성하지 않고, 요청 파라미터로 그럴듯한 리포트만 만든다.
 * 운영 배포에서는 KAIM_DEMO_MODE=0 이므로 이 경로를 타지 않는다.
 *
 * 작업 ID 에 요청 파라미터(모드·타깃 LUFS·트루피크)를 base64url 로 담아 두어
 * 서버가 상태를 재구성할 수 있게 한다(서버리스 환경에서도 상태 저장 불필요).
 */

export interface DemoJobParams {
  mode: "simple" | "quick_pro" | "master_pro";
  targetLufs: number;
  truePeakDbtp: number;
}

export function isDemoJobId(jobId: string): boolean {
  return /^demo-[A-Za-z0-9_-]{8,}$/.test(jobId);
}

export function newDemoJobId(params: DemoJobParams): string {
  const payload = JSON.stringify({
    t: Date.now(),
    m: params.mode,
    l: params.targetLufs,
    p: params.truePeakDbtp,
  });
  return `demo-${Buffer.from(payload, "utf8").toString("base64url")}`;
}

export function parseDemoJobId(jobId: string): (DemoJobParams & { startedAt: number }) | null {
  if (!isDemoJobId(jobId)) return null;
  try {
    const json = Buffer.from(jobId.slice(5), "base64url").toString("utf8");
    const parsed = JSON.parse(json) as { t?: number; m?: DemoJobParams["mode"]; l?: number; p?: number };
    if (!parsed.t || !parsed.m) return null;
    return {
      startedAt: parsed.t,
      mode: parsed.m,
      targetLufs: typeof parsed.l === "number" ? parsed.l : -14,
      truePeakDbtp: typeof parsed.p === "number" ? parsed.p : -1,
    };
  } catch {
    return null;
  }
}

export interface DemoJobState {
  status: "queued" | "running" | "succeeded";
  progress: number;
  elapsedSec: number;
}

const QUEUE_SEC = 3;
const RUN_SEC = 14;

export function demoJobState(startedAt: number): DemoJobState {
  const elapsedSec = Math.max(0, (Date.now() - startedAt) / 1000);
  if (elapsedSec < QUEUE_SEC) {
    return { status: "queued", progress: Math.round((elapsedSec / QUEUE_SEC) * 10), elapsedSec };
  }
  if (elapsedSec < RUN_SEC) {
    const p = (elapsedSec - QUEUE_SEC) / (RUN_SEC - QUEUE_SEC);
    return { status: "running", progress: Math.round(10 + p * 80), elapsedSec };
  }
  return { status: "succeeded", progress: 100, elapsedSec };
}

/** 데모 리포트 — UI 비교 카드/완료 배지에 표시할 값 */
export function demoReport(params: {
  targetLufs: number;
  truePeakDbtp: number;
  keyShift: number;
  outputMode: string;
  stemsMuted: string[];
  bitDepth: number;
  sampleRate: number;
}) {
  return {
    input: {
      lufs: round1(params.targetLufs - 3.4),
      true_peak_dbtp: round1(params.truePeakDbtp + 1.2),
      crest_db: 12.4,
      sample_rate: 44100,
      bit_depth: 16,
    },
    output: {
      lufs: params.targetLufs,
      true_peak_dbtp: round1(params.truePeakDbtp - 0.2),
      crest_db: 9.8,
      sample_rate: params.sampleRate,
      bit_depth: params.bitDepth,
    },
    applied: {
      key_shift: params.keyShift,
      output_mode: params.outputMode,
      muted_stems: params.stemsMuted,
      eq: "6-band parametric",
      limiter: "true-peak 4x oversampled",
    },
    demo: true,
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
