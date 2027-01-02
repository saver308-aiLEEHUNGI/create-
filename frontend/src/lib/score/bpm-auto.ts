/**
 * 🎵 빠르기(BPM) 자동 채우기 — 순수 함수 모음 (node --test 가 그대로 import 하므로 런타임 모듈을 가져오지 않는다).
 *
 * 세 가지 길로 BPM 칸을 채운다(2027-01-02 사용자 지시):
 *   1) 가사·프롬프트 도우미(SunoPromptHelper)의 최근 초안(장르·템포) → BPM 계산
 *   2) 수노 프롬프트·곡 설명 붙여넣기 글에서 BPM 숫자 추출 (예: "~68 BPM", "68bpm", "BPM: 68")
 *   3) 음원 파형에서 박자(BPM) 추정 — 브라우저 Web Audio 로 디코딩한 모노 신호를 넘긴다
 */

export const BPM_MIN = 40;
export const BPM_MAX = 240;

/** 40~240 사이의 정수 BPM 인지 */
export function isValidBpm(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && Math.round(n) >= BPM_MIN && Math.round(n) <= BPM_MAX;
}

/** 범위 안의 BPM 이면 정수로, 아니면 null */
export function clampBpm(n: unknown): number | null {
  const v = typeof n === "string" ? Number(n) : n;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const r = Math.round(v);
  return r >= BPM_MIN && r <= BPM_MAX ? r : null;
}

/* ------------------------------------------------------------------ */
/*  1) 수노 프롬프트·곡 설명에서 BPM 숫자 추출                          */
/* ------------------------------------------------------------------ */

/** "~68 BPM" · "68bpm" · "약 68 BPM" · "68 비피엠" — 숫자가 앞에 오는 꼴 ("80s" 같은 연대 표기·"68.5" 는 제외) */
const RE_NUM_BPM = /(?<![\d.,])(\d{2,3})\s*(?:bpm|비피엠)(?![a-z])/i;
/** "BPM: 68" · "BPM=68" · "BPM：68" — BPM 뒤에 기호가 있는 꼴 */
const RE_BPM_LABEL = /(?:bpm|비피엠)[ \t]*[:：=][ \t]*(?:~|～|≈|약|about|approx\.?)?[ \t]*(\d{2,3})(?!\d|\.\d|[a-z])/i;
/** "BPM 68" · "BPM-68" · "BPM 약 68" — BPM 뒤 공백만 있는 꼴 */
const RE_BPM_NUM = /(?:bpm|비피엠)[ \t]*-?[ \t]*(?:~|～|≈|약|about|approx\.?)?[ \t]*(\d{2,3})(?!\d|\.\d|[a-z])/i;
/** 한국어 "빠르기: 68" · "템포 68" · "Tempo: 68" */
const RE_KO_TEMPO = /(?:빠르기|템포|tempo)\s*[:：=]?\s*(?:약|~|～|≈)?\s*(\d{2,3})(?!\d|\.\d|[a-z])/i;

/**
 * 글에서 BPM 숫자를 하나 찾아 40~240 이면 돌려준다. 없으면 null.
 * 우선순위: "BPM: 68" 꼴 → "~68 BPM" 꼴 → "BPM 68" 꼴 → "빠르기·Tempo 68" 꼴. 같은 꼴이 여러 개면 글에 먼저 나온 것.
 * 40~240 밖의 숫자(예: "1,000 BPM", "300 BPM")·소수(68.5)·"80s" 같은 연도 표기는 건너뛴다.
 */
export function extractBpmFromText(text: string): number | null {
  if (!text) return null;
  const s = String(text).slice(0, 20000);
  for (const re of [RE_BPM_LABEL, RE_NUM_BPM, RE_BPM_NUM, RE_KO_TEMPO]) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    let m: RegExpExecArray | null;
    while ((m = g.exec(s))) {
      const v = clampBpm(m[1]);
      if (v !== null) return v;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  2) 가사·프롬프트 도우미 최근 초안 → BPM                              */
/* ------------------------------------------------------------------ */

/** 도우미가 이 탭(sessionStorage)에 남기는 초안 키 — SunoPromptHelper.tsx 의 HELPER_DRAFT_KEY 와 같아야 한다(시험이 대조) */
export const SUNO_HELPER_DRAFT_KEY = "kaim:suno-helper:draft:v1";

export type HelperTempoId = "genre" | "slow" | "mid" | "fast";
/** SunoPromptHelper.tsx 의 GENRES[].bpm 표와 같은 값 — 시험이 SunoPromptHelper.tsx 원문과 대조한다 */
export const SUNO_HELPER_BPM: Record<string, Record<HelperTempoId, number>> = {
  kpop: { genre: 118, slow: 92, mid: 106, fast: 128 },
  ballad: { genre: 72, slow: 60, mid: 84, fast: 100 },
  rockballad: { genre: 76, slow: 64, mid: 86, fast: 104 },
  indie: { genre: 132, slow: 100, mid: 118, fast: 150 },
  trot: { genre: 126, slow: 100, mid: 116, fast: 134 },
  hiphop: { genre: 90, slow: 72, mid: 96, fast: 110 },
  band: { genre: 140, slow: 104, mid: 124, fast: 156 },
  citypop: { genre: 112, slow: 96, mid: 108, fast: 124 },
  edm: { genre: 126, slow: 112, mid: 122, fast: 132 },
  folk: { genre: 88, slow: 72, mid: 96, fast: 112 },
  ccm: { genre: 74, slow: 64, mid: 82, fast: 100 },
  jazzost: { genre: 84, slow: 68, mid: 92, fast: 110 },
  lofi: { genre: 82, slow: 70, mid: 88, fast: 100 },
};

export const SUNO_HELPER_TEMPO_LABEL: Record<HelperTempoId, string> = {
  genre: "장르 권장",
  slow: "느리게",
  mid: "보통",
  fast: "빠르게",
};

export interface HelperBpm {
  bpm: number;
  genreId: string;
  tempo: HelperTempoId;
  /** 사람이 읽을 설명 — 예: "발라드 · 장르 권장" */
  label: string;
}

const GENRE_LABEL_KO: Record<string, string> = {
  kpop: "K-POP",
  ballad: "감성 발라드",
  rockballad: "록 발라드",
  indie: "인디",
  trot: "트로트",
  hiphop: "힙합",
  band: "밴드",
  citypop: "시티팝",
  edm: "EDM",
  folk: "포크",
  ccm: "CCM",
  jazzost: "재즈·OST",
  lofi: "로파이",
};

/** 도우미 초안 JSON 에 실제로 만든 내용이 있는지 — 도우미를 열기만 하고 아무것도 안 만든 빈 초안은 쓰지 않는다 */
export function helperDraftHasContent(d: Record<string, unknown> | null | undefined): boolean {
  if (!d || typeof d !== "object") return false;
  const nonEmpty = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  if (nonEmpty(d.story) || nonEmpty(d.songTitle) || nonEmpty(d.editedText) || nonEmpty(d.noteTitle)) return true;
  if (d.draft && typeof d.draft === "object") return true;
  if (d.frozenLyric && typeof d.frozenLyric === "object") return true;
  if (d.aiLyrics && typeof d.aiLyrics === "object") return true;
  if (typeof d.bpm === "number" && isValidBpm(d.bpm)) return true;
  return false;
}

/**
 * 도우미 초안(sessionStorage 값 그대로) → BPM.
 * · 초안에 bpm 숫자가 직접 있으면 그것, 없으면 genreId + tempo 로 표에서 계산.
 * · 만든 내용이 없는 빈 초안이거나 다른 회원(uid)의 초안이면 null.
 */
export function bpmFromHelperDraft(raw: string | null | undefined, userId?: string | null): HelperBpm | null {
  if (!raw) return null;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!d || typeof d !== "object") return null;
  if (userId && typeof d.uid === "string" && d.uid && d.uid !== userId) return null;
  if (!helperDraftHasContent(d)) return null;
  const genreId = typeof d.genreId === "string" ? d.genreId : "";
  const tempo: HelperTempoId = d.tempo === "slow" || d.tempo === "mid" || d.tempo === "fast" ? d.tempo : "genre";
  const direct = clampBpm(d.bpm);
  const table = SUNO_HELPER_BPM[genreId];
  const bpm = direct ?? (table ? table[tempo] : null);
  if (bpm === null) return null;
  const genreName = GENRE_LABEL_KO[genreId] ?? genreId;
  return { bpm, genreId, tempo, label: [genreName, SUNO_HELPER_TEMPO_LABEL[tempo]].filter(Boolean).join(" · ") };
}

/* ------------------------------------------------------------------ */
/*  3) 음원 파형에서 예상 BPM 추정                                       */
/* ------------------------------------------------------------------ */

/**
 * 모노 파형(Float32Array, -1~1)에서 예상 BPM 을 추정한다. 실패하면 null.
 *  - 100Hz 에너지 엔벨로프 → 양의 차분(온셋 강조) → 평균 제거
 *  - 60~180 BPM 후보마다 박자 주기·2배 주기의 자기상관 합으로 점수 → 가장 센 후보
 *  - 1~2초 안쪽의 짧은 분석에도 견디게 앞 90초만 본다
 */
export function estimateBpmFromSamples(samples: Float32Array, sampleRate: number): number | null {
  if (!samples || !(sampleRate > 0) || samples.length < sampleRate * 3) return null;
  const HOP = Math.max(1, Math.round(sampleRate / 100)); // 100 프레임/초
  const total = Math.min(Math.floor(samples.length / HOP), 9000); // 최대 90초
  if (total < 300) return null;
  const env = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    let s = 0;
    const start = i * HOP;
    const end = Math.min(start + HOP, samples.length);
    for (let j = start; j < end; j++) {
      const v = samples[j];
      s += v * v;
    }
    env[i] = Math.sqrt(s / Math.max(1, end - start));
  }
  // 온셋 = 양의 차분만 남긴다 (타격이 시작되는 순간을 강조)
  const on = new Float32Array(total);
  let maxOn = 0;
  for (let i = 1; i < total; i++) {
    const d = env[i] - env[i - 1];
    on[i] = d > 0 ? d : 0;
    if (on[i] > maxOn) maxOn = on[i];
  }
  if (!(maxOn > 1e-9)) return null; // 무음
  // 큰 소리(다운비트)와 작은 소리 모두 살리게 로그 압축 — 강약이 번갈아 나오는 곡에서 절반 박자로 속지 않는다
  for (let i = 0; i < total; i++) on[i] = Math.log1p((50 * on[i]) / maxOn);
  let mean = 0;
  for (let i = 0; i < total; i++) mean += on[i];
  mean /= total;
  let energy = 0;
  for (let i = 0; i < total; i++) {
    on[i] -= mean;
    energy += on[i] * on[i];
  }
  if (!(energy > 1e-9)) return null;

  const FS = 100;
  const acAt = (lag: number): number => {
    if (lag < 1 || lag >= total) return 0;
    let s = 0;
    for (let i = lag; i < total; i++) s += on[i] * on[i - lag];
    return s / (total - lag);
  };
  const BEST_MIN = 60;
  const BEST_MAX = 180;
  const scores = new Float64Array(BEST_MAX - BEST_MIN + 1);
  let maxScore = -Infinity;
  // 정수 BPM 마다 주기(프레임)의 자기상관 + 2배 주기 + 3배 주기(약하게) 합산 — 배수 박자에 덜 속는다
  for (let bpm = BEST_MIN; bpm <= BEST_MAX; bpm++) {
    const lag = (FS * 60) / bpm;
    const l1 = Math.round(lag);
    const l2 = Math.round(lag * 2);
    const l3 = Math.round(lag * 3);
    const score = acAt(l1) + 0.5 * acAt(l2) + 0.25 * acAt(l3);
    scores[bpm - BEST_MIN] = score;
    if (score > maxScore) maxScore = score;
  }
  if (!(maxScore > 0)) return null;
  // 절반 박자(60↔120 · 75↔150)는 점수가 거의 같게 나온다 → 점수가 97% 이상인 후보 중 가장 빠른 쪽을 고른다
  for (let bpm = BEST_MAX; bpm >= BEST_MIN; bpm--) {
    if (scores[bpm - BEST_MIN] >= maxScore * 0.97) return bpm;
  }
  return null;
}

/** 68 처럼 60 미만으로 들릴 만한 느린 곡을 60~180 안으로 접지 않고 그대로 안내한다(BEST_MIN=60 이라 60 이하로 내려가지 않는다) */
export const BPM_ESTIMATE_RANGE = { min: 60, max: 180 } as const;

/* ------------------------------------------------------------------ */
/*  WAV 앞부분 → 모노 파형 (bpm-audio.ts 가 쓴다 · node --test 가 표로 확인) */
/* ------------------------------------------------------------------ */

export interface WavMono {
  samples: Float32Array;
  sampleRate: number;
}

/** WAV 바이트 앞부분 → 모노 Float32Array (최대 maxSeconds 초). WAV 가 아니거나 PCM 이 아니면 null. */
export function wavBytesToMono(bytes: Uint8Array, maxSeconds = 90): WavMono | null {
  if (bytes.length < 44) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let pos = 12;
  let fmt: { format: number; ch: number; sr: number; bits: number } | null = null;
  let dataOff = -1;
  let dataLen = 0;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos);
    const rawSize = dv.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === "fmt ") {
      fmt = {
        format: dv.getUint16(body, true),
        ch: dv.getUint16(body + 2, true),
        sr: dv.getUint32(body + 4, true),
        bits: dv.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      const size = rawSize === 0 || rawSize === 0xffffffff ? bytes.length - body : rawSize;
      dataOff = body;
      dataLen = Math.min(size, bytes.length - body);
      break;
    }
    pos = body + rawSize + (rawSize % 2);
  }
  if (!fmt || dataOff < 0 || !fmt.sr || !fmt.ch) return null;
  if (![8, 16, 24, 32].includes(fmt.bits)) return null;
  if (fmt.format !== 1 && fmt.format !== 3) return null; // 1=PCM, 3=IEEE float
  if (fmt.format === 3 && fmt.bits !== 32) return null;
  const bytesPer = fmt.bits / 8;
  const frame = bytesPer * fmt.ch;
  const framesAvail = Math.floor(dataLen / frame);
  const n = Math.min(framesAvail, Math.floor(fmt.sr * maxSeconds));
  if (n < fmt.sr * 3) return null;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.ch; c++) {
      const o = dataOff + i * frame + c * bytesPer;
      let v = 0;
      if (fmt.format === 3) v = dv.getFloat32(o, true);
      else if (fmt.bits === 8) v = (bytes[o] - 128) / 128;
      else if (fmt.bits === 16) v = dv.getInt16(o, true) / 32768;
      else if (fmt.bits === 24) {
        let x = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
        if (x & 0x800000) x |= ~0xffffff;
        v = x / 8388608;
      } else v = dv.getInt32(o, true) / 2147483648;
      sum += v;
    }
    out[i] = sum / fmt.ch;
  }
  return { samples: out, sampleRate: fmt.sr };
}
