/**
 * 음량 맞춘(Loudness-Matched) 진짜 A/B · 4대 환경 가상 청음 — 공용 Web Audio 프리셋.
 *
 * 브리프(#3 · #2):
 *  - 원본/마스터의 평균 음량(LUFS 차이)을 GainNode 로 똑같이 맞춘 뒤(큰 쪽만 감쇠, 부스트 없음)
 *    즉시 A/B 전환 → "커져서 좋아 보이는 착각 없이 순수 음질 차이만 듣기"
 *  - 4대 환경 가상 청음은 BiquadFilterNode 체인으로 결과물을 실시간 시뮬레이션(저장 파일에는 0% 영향):
 *      원음(기본, 바이패스) · 스마트폰 스피커 · 승용차 카오디오 · 블루투스 이어폰
 *
 * 이 파일은 순수 함수 + Web Audio 그래프 빌더만 둔다(React 의존 없음 → node --test 로 검증).
 */

export type ListenEnv = "orig" | "phone" | "car" | "bt";

export type BiquadKind = "highpass" | "lowpass" | "peaking" | "lowshelf" | "highshelf";

export interface FilterSpec {
  type: BiquadKind;
  freq: number;
  /** peaking/highpass/lowpass 용 Q (highpass 12dB/oct 버터워스 = 20·log10(√½) = -3.0103 dB) */
  q?: number;
  /** peaking/lowshelf/highshelf 용 게인 dB */
  gain?: number;
}

export interface EnvPreset {
  id: ListenEnv;
  label: string;
  short: string;
  description: string;
  mono: boolean;
  filters: FilterSpec[];
}

/** Web Audio lowpass/highpass 의 Q 는 dB 단위 — 2차 버터워스(12dB/oct)는 -3.0103 */
export const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);

export const ENV_PRESETS: Record<ListenEnv, EnvPreset> = {
  orig: {
    id: "orig",
    label: "원음 (기본)",
    short: "원음",
    description: "원음 (기본) · 필터 없이 결과물을 그대로 재생합니다",
    mono: false,
    filters: [],
  },
  phone: {
    id: "phone",
    label: "📱 스마트폰 스피커",
    short: "폰 스피커",
    description: "스마트폰 스피커 · 320Hz 고역통과 + 2.2kHz +2.5dB 강조 + 모노 합산",
    mono: true,
    filters: [
      { type: "highpass", freq: 320, q: BUTTERWORTH_Q_DB },
      { type: "peaking", freq: 2200, q: 1.0, gain: 2.5 },
    ],
  },
  car: {
    id: "car",
    label: "🚗 승용차 카오디오",
    short: "카오디오",
    description: "승용차 카오디오 · 110Hz +3.5dB 공진 + 250Hz +1.2dB 웜 + 6.5kHz -3.5dB 롤오프",
    mono: false,
    filters: [
      { type: "peaking", freq: 110, q: 1.2, gain: 3.5 },
      { type: "peaking", freq: 250, q: 0.8, gain: 1.2 },
      { type: "highshelf", freq: 6500, q: 0.7, gain: -3.5 },
    ],
  },
  bt: {
    id: "bt",
    label: "🎧 블루투스 이어폰",
    short: "블루투스 이어폰",
    description: "블루투스 이어폰 · 35Hz 초저역 정리 + 90Hz +2.5dB 저역 · 9kHz +2.5dB 고역(V자)",
    mono: false,
    filters: [
      { type: "highpass", freq: 35, q: BUTTERWORTH_Q_DB },
      { type: "lowshelf", freq: 90, q: 0.7, gain: 2.5 },
      { type: "highshelf", freq: 9000, q: 0.7, gain: 2.5 },
    ],
  },
};

export const LISTEN_ENV_ORDER: ListenEnv[] = ["orig", "phone", "car", "bt"];

export function isListenEnv(v: unknown): v is ListenEnv {
  return v === "orig" || v === "phone" || v === "car" || v === "bt";
}

export function getEnvPreset(env: ListenEnv): EnvPreset {
  return ENV_PRESETS[env] ?? ENV_PRESETS.orig;
}

export const FAIR_AB_NOTE = "커져서 좋아 보이는 착각 없이 순수 음질 차이만 듣기";

export interface LoudnessMatchGains {
  /** A(원본) 버스에 곱할 선형 게인 (0 초과 1 이하) */
  before: number;
  /** B(마스터) 버스에 곱할 선형 게인 (0 초과 1 이하) */
  after: number;
  /** outputLufs - inputLufs (dB) */
  deltaDb: number;
  applied: boolean;
  reason: "off" | "no-data" | "equal" | "matched";
}

/**
 * 서버 리포트의 input_lufs · output_lufs(LUFS 차이)로 음량을 맞춘다.
 *  - 큰 쪽만 -|Δ| dB 감쇠(부스트 없음 → 클리핑/과음압 없음), 최대 -24 dB.
 *  - 값이 없거나 비정상이면 안전하게 0 dB(둘 다 1.0).
 */
export function computeLoudnessMatchGains(
  inputLufs: number | null | undefined,
  outputLufs: number | null | undefined,
  enabled = true,
): LoudnessMatchGains {
  const none = (reason: LoudnessMatchGains["reason"]): LoudnessMatchGains => ({
    before: 1,
    after: 1,
    deltaDb: 0,
    applied: false,
    reason,
  });
  if (!enabled) return none("off");
  if (
    typeof inputLufs !== "number" ||
    typeof outputLufs !== "number" ||
    !Number.isFinite(inputLufs) ||
    !Number.isFinite(outputLufs)
  ) {
    return none("no-data");
  }
  const delta = outputLufs - inputLufs;
  if (!Number.isFinite(delta)) return none("no-data");
  if (Math.abs(delta) < 0.05) return { before: 1, after: 1, deltaDb: delta, applied: false, reason: "equal" };
  const cutDb = Math.max(-24, Math.min(0, -Math.abs(delta)));
  const g = Math.pow(10, cutDb / 20);
  if (delta > 0) return { before: 1, after: g, deltaDb: delta, applied: true, reason: "matched" };
  return { before: g, after: 1, deltaDb: delta, applied: true, reason: "matched" };
}

/* ------------------------------------------------------------------ */
/* Web Audio 그래프 빌더(모의 AudioContext 로도 호출 가능한 최소 인터페이스) */
/* ------------------------------------------------------------------ */
export interface AudioNodeLike {
  connect: (dest: AudioNodeLike, output?: number, input?: number) => unknown;
  disconnect?: () => void;
  [key: string]: unknown;
}

export interface AudioContextLike {
  createGain: () => AudioNodeLike & { gain: { value: number } };
  createBiquadFilter: () => AudioNodeLike & {
    type: BiquadKind;
    frequency: { value: number };
    Q: { value: number };
    gain: { value: number };
  };
  createChannelSplitter?: (n: number) => AudioNodeLike;
}

export interface BuiltEnvChain {
  preset: EnvPreset;
  nodes: AudioNodeLike[];
  /** 입력(합산 버스)이 들어가는 첫 노드 */
  filters: Array<{ type: BiquadKind; freq: number; q?: number; gain?: number; node: AudioNodeLike }>;
}

/**
 * input → (모노 합산 + BiquadFilter 체인) → dest. 만든 노드들을 돌려준다(해제 시 disconnect 용).
 * orig 는 필터 없이 input.connect(dest) 만 한다(바이패스).
 */
export function buildEnvChain(
  ctx: AudioContextLike,
  input: AudioNodeLike,
  dest: AudioNodeLike,
  env: ListenEnv,
): BuiltEnvChain {
  const preset = getEnvPreset(env);
  const nodes: AudioNodeLike[] = [];
  const filters: BuiltEnvChain["filters"] = [];
  let prev: AudioNodeLike = input;

  if (preset.mono && typeof ctx.createChannelSplitter === "function") {
    // 모노 합산: L×0.5 + R×0.5 → 하나의 채널로 합쳐 스마트폰 단일 스피커를 흉내 낸다
    const split = ctx.createChannelSplitter(2);
    const gL = ctx.createGain();
    const gR = ctx.createGain();
    const mono = ctx.createGain();
    gL.gain.value = 0.5;
    gR.gain.value = 0.5;
    input.connect(split);
    split.connect(gL, 0);
    split.connect(gR, 1);
    gL.connect(mono);
    gR.connect(mono);
    nodes.push(split, gL, gR, mono);
    prev = mono;
  }

  for (const spec of preset.filters) {
    const f = ctx.createBiquadFilter();
    f.type = spec.type;
    f.frequency.value = spec.freq;
    if (spec.q !== undefined) f.Q.value = spec.q;
    if (spec.gain !== undefined) f.gain.value = spec.gain;
    prev.connect(f);
    prev = f;
    nodes.push(f);
    filters.push({ ...spec, node: f });
  }
  prev.connect(dest);
  return { preset, nodes, filters };
}

/** 활성 필터 요약(안내/디버그용) */
export function envFilterSummary(env: ListenEnv): string {
  const p = getEnvPreset(env);
  if (!p.filters.length) return "바이패스(필터 없음)";
  const parts = p.filters.map((f) => {
    const g = f.gain !== undefined ? `${f.gain > 0 ? "+" : ""}${f.gain}dB` : "";
    const hz = f.freq >= 1000 ? `${(f.freq / 1000).toFixed(f.freq % 1000 === 0 ? 0 : 1)}kHz` : `${f.freq}Hz`;
    return `${f.type}:${hz}${g ? " " + g : ""}`;
  });
  return (p.mono ? "모노 + " : "") + parts.join(" · ");
}
