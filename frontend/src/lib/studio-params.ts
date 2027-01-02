import { z } from "zod";
import type { OutputMode, StudioMode } from "./types";
import { GENRES } from "./types";

/* ------------------------------------------------------------------ */
/* 키 조절 · EQ · 스템 정의                                            */
/* ------------------------------------------------------------------ */

export const STRING_KEY_MIN = -3;
export const STRING_KEY_MAX = 3;

export const keyShiftSchema = z
  .number()
  .min(STRING_KEY_MIN)
  .max(STRING_KEY_MAX)
  .refine((v) => Number.isInteger(v * 2), "키 조절은 반키(0.5) 단위입니다.");

export const EQ_BAND_IDS = ["sub30", "body120", "mud400", "presence2k5", "sibilance6k5", "air12k"] as const;
export type EqBandId = (typeof EQ_BAND_IDS)[number];

export interface EqBand {
  id: EqBandId;
  label: string;
  type: "high_pass" | "low_shelf" | "peak" | "high_shelf";
  freq: number;
  q: number;
  gainDb: number;
  min: number;
  max: number;
  defaultGain: number;
  hint: string;
}

/** 6-Band 파라메트릭 EQ 기본값 — 과거 마스터링 스튜디오 프리셋과 동일(기록·읽기 호환용) */
export const DEFAULT_EQ_BANDS: EqBand[] = [
  { id: "sub30", label: "30Hz 서브컷", type: "high_pass", freq: 30, q: 0.707, gainDb: 0, min: -6, max: 4, defaultGain: 0, hint: "러블·무대 진동 정리" },
  { id: "body120", label: "120Hz 바디", type: "low_shelf", freq: 120, q: 0.7, gainDb: 0, min: -6, max: 6, defaultGain: 0, hint: "킥·베이스 두께" },
  { id: "mud400", label: "400Hz 먹먹함", type: "peak", freq: 400, q: 1.0, gainDb: -1.5, min: -6, max: 3, defaultGain: -1.5, hint: "먹먹하면 내리고" },
  { id: "presence2k5", label: "2.5kHz 존재감", type: "peak", freq: 2500, q: 0.9, gainDb: 1.5, min: -4, max: 6, defaultGain: 1.5, hint: "보컬 앞으로" },
  { id: "sibilance6k5", label: "6.5kHz 치찰음", type: "peak", freq: 6500, q: 1.2, gainDb: -1.5, min: -6, max: 2, defaultGain: -1.5, hint: "'스·츠' 쏠 때" },
  { id: "air12k", label: "12kHz 에어/실키", type: "high_shelf", freq: 12000, q: 0.7, gainDb: 2, min: -4, max: 6, defaultGain: 2, hint: "숨결·공기감" },
];

export const STEM_NAMES = ["vocals", "chorus", "drums", "bass", "guitar", "keys"] as const;
export type StemName = (typeof STEM_NAMES)[number];

// 실제 Demucs htdemucs_6s 출력과 정직하게 맞춘 표기:
//  · Vocals = 리드 + 화음이 섞일 수 있는 보컬 전체
//  · Other(내부 키 chorus) = 코러스 전용이 아니라 기타 악기·신스·코러스 등 나머지
//  · Piano(내부 키 keys) = 피아노(+신스 계열)
export const STEM_LABELS: Record<StemName, string> = {
  vocals: "🎤 보컬(리드·화음 포함)",
  chorus: "🎶 기타 악기·신스·코러스 등",
  drums: "🥁 드럼·퍼커션",
  bass: "🎸 베이스",
  guitar: "🎸 기타",
  keys: "🎹 피아노·신스",
};

export interface StemParam {
  name: StemName;
  gainDb: number;
  muted: boolean;
  pan: number;
}

export const DEFAULT_STEMS: StemParam[] = STEM_NAMES.map((name) => ({
  name,
  gainDb: 0,
  muted: false,
  pan: 0,
}));

export const ADD_INSTRUMENTS = [
  { id: "drum", label: "🥁 리얼 드럼 추가" },
  { id: "bass", label: "🎸 딥 서브베이스 추가" },
  { id: "strings", label: "🎻 오케스트라 스트링" },
  { id: "piano", label: "🎹 그랜드 피아노·패드" },
  { id: "brass", label: "🎺 브라스·혼 섹션" },
  { id: "perc", label: "🪘 퍼커션·쉐이커" },
] as const;

export type AddInstrumentId = (typeof ADD_INSTRUMENTS)[number]["id"];

export interface MultibandParam {
  low: number;
  mid: number;
  high: number;
}

export const DEFAULT_MULTIBAND: MultibandParam = { low: 3.5, mid: 3.0, high: 2.0 };

/** 빠른 전문가 믹싱(2스템) 조절값 — 프로토타입 슬라이더와 1:1 */
export const GATE_MODES = [
  { id: "off", label: "사용 안 함" },
  { id: "weak", label: "약함" },
  { id: "medium", label: "보통" },
  { id: "strong", label: "강함" },
] as const;

export type GateMode = (typeof GATE_MODES)[number]["id"];

export interface QuickProParam {
  vocalGainDb: number;
  instGainDb: number;
  carveDb: number;
  deessDb: number;
  stereoWidthPct: number;
  lowEqDb: number;
  airEqDb: number;
  compRatio: number;
  reverbPct: number;
  gate: GateMode;
}

export const DEFAULT_QUICK_PRO: QuickProParam = {
  vocalGainDb: 0,
  instGainDb: 0,
  carveDb: -2,
  deessDb: -1.5,
  stereoWidthPct: 100,
  lowEqDb: 0,
  airEqDb: 1.5,
  compRatio: 3,
  reverbPct: 12,
  gate: "weak",
};

/* ------------------------------------------------------------------ */
/* 출력 모드별 타깃 음압 (설계서: -14 일률 적용 폐지 → 곡/용도별)       */
/* ------------------------------------------------------------------ */

export interface OutputModeInfo {
  id: OutputMode;
  label: string;
  sub: string;
  targetLufs: number;
  truePeakDbtp: number;
}

export const OUTPUT_MODES: OutputModeInfo[] = [
  { id: "natural", label: "🌿 자연스러운 음질형", sub: "발라드·CCM·어쿠스틱", targetLufs: -16, truePeakDbtp: -1.0 },
  { id: "stream", label: "🎧 스트리밍 균형형", sub: "일반 음원 유통", targetLufs: -14, truePeakDbtp: -1.0 },
  { id: "loud", label: "⚡ 강한 음압형", sub: "댄스·록·트로트", targetLufs: -9.5, truePeakDbtp: -0.8 },
  { id: "video", label: "📱 영상 최적화형", sub: "유튜브·쇼츠·릴스", targetLufs: -14, truePeakDbtp: -1.0 },
  { id: "license", label: "🏢 기업 라이선스형", sub: "광고·매장·홍보영상", targetLufs: -16, truePeakDbtp: -1.5 },
];

export function outputModeInfo(mode: OutputMode): OutputModeInfo {
  return OUTPUT_MODES.find((m) => m.id === mode) ?? OUTPUT_MODES[1];
}

/**
 * 6스템(master_pro) 분리 중단 안내 — 2027-01-02 법무 차단선.
 * Demucs htdemucs_6s 가중치에 상업 라이선스가 없어(연구 목적 한정) 6스템 판매·신규 선택을 중단했다.
 * 과거 저장된 master_pro 작업 결과 조회(읽기 호환)는 그대로 유지한다.
 */
export const STEM6_DISABLED_MESSAGE =
  "6스템 분리는 라이선스 검토 중이라 잠시 제공하지 않습니다. 보컬·반주 파일이 따로 있으면 2스템 믹싱을, 한 파일이면 간편 모드를 이용해 주세요.";

/** 화면에 노출하는 모드 목록 — 6스템(master_pro)은 신규 선택에서 빠진다(과거 작업 조회 호환만 유지) */
export const STUDIO_MODES: { id: StudioMode; label: string; sub: string }[] = [
  { id: "simple", label: "🟢 일반용 (원클릭 자동)", sub: "WAV 하나만 올리면 AI가 분석해 자동 처리" },
  { id: "quick_pro", label: "⚡ 빠른 전문가 믹싱", sub: "2스템(보컬·MR) · 직관 조절" },
];

/* ------------------------------------------------------------------ */
/* 요청 스키마 (API 검증 / 클라이언트 타입 공용)                        */
/* ------------------------------------------------------------------ */

const inputFileSchema = z.object({
  /** R2 오브젝트 키. presigned PUT 으로 업로드한 뒤 받은 값 */
  key: z.string().min(1).max(512),
  /** 이미 서명된 GET URL 이 있는 경우(내부 호출·콜백 재처리) */
  url: z.string().url().optional(),
});

const eqBandSchema = z.object({
  id: z.enum(EQ_BAND_IDS),
  type: z.enum(["high_pass", "low_shelf", "peak", "high_shelf"]),
  freq: z.number().min(20).max(20000),
  gainDb: z.number().min(-12).max(12),
  q: z.number().min(0.3).max(8).default(0.7),
});

const stemSchema = z.object({
  name: z.enum(STEM_NAMES),
  gainDb: z.number().min(-24).max(12).default(0),
  muted: z.boolean().default(false),
  pan: z.number().min(-1).max(1).default(0),
});

export const studioRequestSchema = z
  .object({
    /** master_pro 는 과거 저장 작업 조회 호환용으로 스키마에만 남긴다 — 신규 요청은 /api/studio/process 가 차단 */
    mode: z.enum(["simple", "quick_pro", "master_pro"]),
    songId: z.string().uuid().nullish(),
    title: z.string().trim().max(120).optional(),
    genre: z.enum(GENRES).default("그 외"),
    inputs: z.object({
      master: inputFileSchema.optional(),
      vocal: inputFileSchema.optional(),
      instrumental: inputFileSchema.optional(),
    }),
    /** 레퍼런스 기준곡(선택) — 이 곡의 톤 밸런스·음압을 타깃으로 매칭한다 */
    reference: inputFileSchema.optional(),
    /** 레퍼런스 매칭 강도 (0 = 끔, 1 = 최대). 0 이면 기준곡을 내려받지도 않는다 */
    matchStrength: z.number().min(0).max(1).default(0),
    keyShift: keyShiftSchema.default(0),
    outputMode: z.enum(["natural", "stream", "loud", "video", "license"]).default("stream"),
    targets: z
      .object({
        lufs: z.number().min(-24).max(-6),
        truePeakDbtp: z.number().min(-3).max(0),
      })
      .optional(),
    eqBands: z.array(eqBandSchema).max(8).optional(),
    multiband: z
      .object({
        low: z.number().min(1).max(10),
        mid: z.number().min(1).max(10),
        high: z.number().min(1).max(10),
      })
      .optional(),
    stems: z.array(stemSchema).max(6).optional(),
    quickPro: z
      .object({
        vocalGainDb: z.number().min(-12).max(6),
        instGainDb: z.number().min(-12).max(6),
        carveDb: z.number().min(-5).max(0),
        deessDb: z.number().min(-6).max(0),
        stereoWidthPct: z.number().min(80).max(140),
        lowEqDb: z.number().min(-6).max(6),
        airEqDb: z.number().min(-6).max(6),
        compRatio: z.number().min(1.5).max(6),
        reverbPct: z.number().min(0).max(50),
        gate: z.enum(["off", "weak", "medium", "strong"]),
      })
      .optional(),
    addInstruments: z.array(z.enum(["drum", "bass", "strings", "piano", "brass", "perc"])).max(6).default([]),
    /** #1 구간별 호흡 다이내믹 마스터링 (엔진 기본 ON) */
    dynamicBreathing: z.boolean().default(true),
    /** #4 Suno 메탈릭 하쉬니스·먹먹함 적응형 다듬기 (엔진 기본 ON) */
    adaptiveCleanup: z.boolean().default(true),
    output: z
      .object({
        bitDepth: z.union([z.literal(24), z.literal(32)]).default(24),
        sampleRate: z.union([z.literal(48000), z.literal(96000)]).default(48000),
        phaseMode: z.enum(["linear", "analog"]).default("linear"),
      })
      .default({ bitDepth: 24, sampleRate: 48000, phaseMode: "linear" }),
    youtubeUrl: z
      .string()
      .url()
      .refine((u) => /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\//i.test(u), "유튜브 주소만 입력할 수 있습니다.")
      .optional(),
    /** 한도 확인용 곡 길이(초). 업로드 API가 실제 헤더로 검증한다. */
    durationSec: z.number().positive().max(900).optional(),
  })
  .superRefine((val, ctx) => {
    // songId 가 있으면 한 번 올린 내 방 곡(wav_key)을 그대로 쓴다 — 재업로드 없음
    if (val.mode === "simple" && !val.inputs.master && !val.songId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["inputs", "master"], message: "원클릭 모드는 완성 WAV 1개가 필요합니다." });
    }
    if (val.mode === "quick_pro" && (!val.inputs.vocal || !val.inputs.instrumental)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["inputs"],
        message: "빠른 전문가 믹싱은 보컬·반주 2스템 WAV가 모두 필요합니다.",
      });
    }
    if (val.mode === "master_pro" && !val.inputs.master && !val.inputs.vocal && !val.songId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["inputs"],
        message: STEM6_DISABLED_MESSAGE,
      });
    }
  });

export type StudioRequest = z.infer<typeof studioRequestSchema>;

/** 클라이언트 기본 요청값 */
export function defaultStudioRequest(mode: StudioMode): StudioRequest {
  const out = outputModeInfo("stream");
  return {
    mode,
    genre: "발라드",
    inputs: {},
    reference: undefined,
    matchStrength: 0,
    keyShift: 0,
    outputMode: "stream",
    targets: { lufs: out.targetLufs, truePeakDbtp: out.truePeakDbtp },
    eqBands: DEFAULT_EQ_BANDS.map(({ id, type, freq, q, gainDb }) => ({ id, type, freq, q, gainDb })),
    multiband: { ...DEFAULT_MULTIBAND },
    stems: DEFAULT_STEMS.map((s) => ({ ...s })),
    quickPro: { ...DEFAULT_QUICK_PRO },
    addInstruments: [],
    dynamicBreathing: true,
    adaptiveCleanup: true,
    output: { bitDepth: 24, sampleRate: 48000, phaseMode: "linear" },
  };
}

/** -3.0 ~ +3.0 반키 표기 */
export function keyShiftLabel(v: number): string {
  if (v === 0) return "원곡 0키";
  const names: Record<string, string> = {
    "0.5": "+반키",
    "1": "+한키",
    "1.5": "+한키반",
    "2": "+두키",
    "2.5": "+두키반",
    "3": "+세키",
    "-0.5": "-반키",
    "-1": "-한키",
    "-1.5": "-한키반",
    "-2": "-두키",
    "-2.5": "-두키반",
    "-3": "-세키",
  };
  return `${names[String(v)] ?? v} (${v > 0 ? "+" : ""}${v.toFixed(1)})`;
}

/** -14 LUFS 등 모드별 타깃을 UI에서 보여줄 때 쓰는 문구 */
export function lufsLabel(lufs: number): string {
  if (lufs >= -10) return "고음압";
  if (lufs >= -13) return "스트리밍 표준보다 큼";
  if (lufs >= -15) return "스트리밍 표준";
  return "다이내믹 우선";
}
