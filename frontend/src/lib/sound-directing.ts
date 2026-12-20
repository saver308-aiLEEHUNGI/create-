import {
  ADD_INSTRUMENTS,
  DEFAULT_EQ_BANDS,
  DEFAULT_MULTIBAND,
  DEFAULT_QUICK_PRO,
  DEFAULT_STEMS,
  GATE_MODES,
  OUTPUT_MODES,
  STEM_LABELS,
  STEM_NAMES,
  keyShiftLabel,
  outputModeInfo,
  type AddInstrumentId,
  type EqBandId,
  type GateMode,
  type QuickProParam,
  type StemName,
  type StemParam,
  type StudioRequest,
} from "./studio-params";
import type { OutputMode, StudioMode } from "./types";

/**
 * 🎛️ 사운드 디렉팅(믹싱·마스터링 인간 기여) 기록
 * - 장르 기본 프리셋(기본값)과 실제 요청값을 비교해, 사용자가 직접 조절한 항목만 정직하게 센다.
 * - 브라우저(StudioView 미리보기)와 서버(/api/studio/process · /api/songs/upload)가 같은 함수를 쓴다.
 */

export interface DirectingItem {
  key: string;
  label: string;
  value: string;
}

export interface SoundDirecting {
  manualCount: number;
  summary: string;
  items: DirectingItem[];
  detail: Record<string, unknown>;
}

export type DirectingSource = "kaim_studio" | "kaim_upload" | "ai_mixmaster";

function fmtDb(v: number): string {
  return `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}dB`;
}

function eqLabel(id: string): string {
  return DEFAULT_EQ_BANDS.find((b) => b.id === id)?.label ?? id;
}

function gateLabel(id: string): string {
  return GATE_MODES.find((g) => g.id === id)?.label ?? id;
}

function instrumentLabel(id: string): string {
  return ADD_INSTRUMENTS.find((i) => i.id === id)?.label.replace(/^\S+\s+/, "") ?? id;
}

function outputModeLabel(mode: string): string {
  const info = OUTPUT_MODES.find((m) => m.id === mode);
  return info ? info.label.replace(/^\S+\s+/, "") : mode;
}

const EPS = 1e-6;
function differs(a: number, b: number): boolean {
  return Math.abs(a - b) > EPS;
}

function normalizeStems(stems: unknown): StemParam[] {
  if (!Array.isArray(stems)) return DEFAULT_STEMS.map((s) => ({ ...s }));
  return DEFAULT_STEMS.map((d) => {
    const found = (stems as Array<Record<string, unknown>>).find((s) => s && s.name === d.name);
    if (!found) return { ...d };
    return {
      name: d.name,
      gainDb: Number(found.gainDb ?? 0),
      muted: Boolean(found.muted),
      pan: Number(found.pan ?? 0),
    };
  });
}

function normalizeEq(eqBands: unknown): Array<{ id: EqBandId; gainDb: number; freq: number }> {
  if (!Array.isArray(eqBands) || eqBands.length === 0) {
    return DEFAULT_EQ_BANDS.map((b) => ({ id: b.id, gainDb: b.defaultGain, freq: b.freq }));
  }
  return DEFAULT_EQ_BANDS.map((d) => {
    const found = (eqBands as Array<Record<string, unknown>>).find((b) => b && b.id === d.id);
    return {
      id: d.id,
      gainDb: found ? Number(found.gainDb ?? d.defaultGain) : d.defaultGain,
      freq: found && typeof found.freq === "number" ? found.freq : d.freq,
    };
  });
}

function normalizeQuick(q: unknown): QuickProParam {
  if (!q || typeof q !== "object") return { ...DEFAULT_QUICK_PRO };
  const r = q as Record<string, unknown>;
  return {
    vocalGainDb: Number(r.vocalGainDb ?? DEFAULT_QUICK_PRO.vocalGainDb),
    instGainDb: Number(r.instGainDb ?? DEFAULT_QUICK_PRO.instGainDb),
    carveDb: Number(r.carveDb ?? DEFAULT_QUICK_PRO.carveDb),
    deessDb: Number(r.deessDb ?? DEFAULT_QUICK_PRO.deessDb),
    stereoWidthPct: Number(r.stereoWidthPct ?? DEFAULT_QUICK_PRO.stereoWidthPct),
    lowEqDb: Number(r.lowEqDb ?? DEFAULT_QUICK_PRO.lowEqDb),
    airEqDb: Number(r.airEqDb ?? DEFAULT_QUICK_PRO.airEqDb),
    compRatio: Number(r.compRatio ?? DEFAULT_QUICK_PRO.compRatio),
    reverbPct: Number(r.reverbPct ?? DEFAULT_QUICK_PRO.reverbPct),
    gate: (typeof r.gate === "string" && GATE_MODES.some((g) => g.id === r.gate) ? r.gate : DEFAULT_QUICK_PRO.gate) as GateMode,
  };
}

/** 공통: 키 조절·타깃 LUFS·레퍼런스 매칭 */
function pushCommon(
  items: DirectingItem[],
  req: Pick<StudioRequest, "mode" | "keyShift" | "outputMode" | "targets" | "matchStrength">,
) {
  const match = Number(req.matchStrength ?? 0);
  if (req.mode === "master_pro") {
    const lufs = req.targets?.lufs ?? outputModeInfo("stream").targetLufs;
    const tp = req.targets?.truePeakDbtp ?? outputModeInfo("stream").truePeakDbtp;
    if (differs(lufs, outputModeInfo("stream").targetLufs)) {
      items.push({ key: "targetLufs", label: "타깃 LUFS", value: `${lufs} LUFS` });
    }
    if (differs(tp, outputModeInfo("stream").truePeakDbtp)) {
      items.push({ key: "truePeak", label: "트루피크", value: `${tp} dBTP` });
    }
  } else if (req.outputMode !== "stream") {
    const info = outputModeInfo(req.outputMode);
    items.push({
      key: "targetLufs",
      label: "타깃 LUFS",
      value: `${info.targetLufs} LUFS (${outputModeLabel(req.outputMode)})`,
    });
  }
  if (differs(req.keyShift ?? 0, 0)) {
    items.push({ key: "keyShift", label: "키 조절", value: keyShiftLabel(req.keyShift) });
  }
  if (match > 0) {
    items.push({ key: "referenceMatch", label: "레퍼런스 매칭", value: `${Math.round(match * 100)}%` });
  }
}

/** 실제 요청값(StudioRequest)에서 사운드 디렉팅 기록을 만든다. */
export function collectSoundDirecting(req: StudioRequest, source: DirectingSource = "kaim_studio"): SoundDirecting {
  const items: DirectingItem[] = [];
  const mode: StudioMode = req.mode;
  const stems = normalizeStems(req.stems);
  const eq = normalizeEq(req.eqBands);
  const quick = normalizeQuick(req.quickPro);
  const multiband = {
    low: Number(req.multiband?.low ?? DEFAULT_MULTIBAND.low),
    mid: Number(req.multiband?.mid ?? DEFAULT_MULTIBAND.mid),
    high: Number(req.multiband?.high ?? DEFAULT_MULTIBAND.high),
  };
  const addInstruments = Array.isArray(req.addInstruments) ? req.addInstruments : [];
  const phaseMode = req.output?.phaseMode ?? "linear";

  if (mode === "quick_pro") {
    if (differs(quick.vocalGainDb, DEFAULT_QUICK_PRO.vocalGainDb)) {
      items.push({ key: "vocalGain", label: "보컬 게인", value: fmtDb(quick.vocalGainDb) });
    }
    if (differs(quick.instGainDb, DEFAULT_QUICK_PRO.instGainDb)) {
      items.push({ key: "instGain", label: "반주 게인", value: fmtDb(quick.instGainDb) });
    }
    if (differs(quick.carveDb, DEFAULT_QUICK_PRO.carveDb)) {
      items.push({ key: "carve", label: "머드 컷", value: fmtDb(quick.carveDb) });
    }
    if (differs(quick.deessDb, DEFAULT_QUICK_PRO.deessDb)) {
      items.push({ key: "deess", label: "디에싱", value: fmtDb(quick.deessDb) });
    }
    if (differs(quick.stereoWidthPct, DEFAULT_QUICK_PRO.stereoWidthPct)) {
      items.push({ key: "stereoWidth", label: "스테레오 폭", value: `${quick.stereoWidthPct}%` });
    }
    if (differs(quick.lowEqDb, DEFAULT_QUICK_PRO.lowEqDb)) {
      items.push({ key: "lowEq", label: "저역 EQ", value: fmtDb(quick.lowEqDb) });
    }
    if (differs(quick.airEqDb, DEFAULT_QUICK_PRO.airEqDb)) {
      items.push({ key: "airEq", label: "에어 EQ", value: fmtDb(quick.airEqDb) });
    }
    if (differs(quick.compRatio, DEFAULT_QUICK_PRO.compRatio)) {
      items.push({ key: "compRatio", label: "컴프 비율", value: `${quick.compRatio}:1` });
    }
    if (differs(quick.reverbPct, DEFAULT_QUICK_PRO.reverbPct)) {
      items.push({ key: "reverb", label: "리버브", value: `${quick.reverbPct}%` });
    }
    if (quick.gate !== DEFAULT_QUICK_PRO.gate) {
      items.push({ key: "gate", label: "게이트", value: gateLabel(quick.gate) });
    }
    const quiet = stems.filter((s) => s.muted);
    if (quiet.length > 0) {
      items.push({
        key: "mute",
        label: "스템 뮤트",
        value: quiet.map((s) => STEM_LABELS[s.name as StemName] ?? s.name).join(", "),
      });
    }
  }

  if (mode === "master_pro") {
    for (const s of stems) {
      const d = DEFAULT_STEMS.find((x) => x.name === s.name)!;
      if (differs(s.gainDb, d.gainDb)) {
        items.push({ key: `stemGain:${s.name}`, label: `${STEM_LABELS[s.name as StemName] ?? s.name} 게인`, value: fmtDb(s.gainDb) });
      }
      if (s.muted !== d.muted) {
        items.push({ key: `stemMute:${s.name}`, label: `${STEM_LABELS[s.name as StemName] ?? s.name}`, value: "뮤트" });
      }
      if (differs(s.pan, d.pan)) {
        items.push({ key: `stemPan:${s.name}`, label: `${STEM_LABELS[s.name as StemName] ?? s.name} 팬`, value: `${s.pan > 0 ? "우" : "좌"} ${Math.round(Math.abs(s.pan) * 100)}%` });
      }
    }
    const changedEq = eq.filter((b) => {
      const d = DEFAULT_EQ_BANDS.find((x) => x.id === b.id)!;
      return differs(b.gainDb, d.defaultGain);
    });
    if (changedEq.length > 0) {
      items.push({
        key: "eq",
        label: "EQ",
        value: `${changedEq.length}밴드 (${changedEq
          .map((b) => `${eqLabel(b.id)} ${fmtDb(b.gainDb)}`)
          .join(" · ")})`,
      });
    }
    if (
      differs(multiband.low, DEFAULT_MULTIBAND.low) ||
      differs(multiband.mid, DEFAULT_MULTIBAND.mid) ||
      differs(multiband.high, DEFAULT_MULTIBAND.high)
    ) {
      items.push({
        key: "multiband",
        label: "멀티밴드 컴프",
        value: `저 ${multiband.low} · 중 ${multiband.mid} · 고 ${multiband.high}`,
      });
    }
    if (addInstruments.length > 0) {
      items.push({
        key: "addInstruments",
        label: "악기 추가",
        value: addInstruments.map((id) => instrumentLabel(id)).join(", "),
      });
    }
    if (phaseMode === "analog") {
      items.push({ key: "phaseMode", label: "위상 모드", value: "아날로그" });
    }
  }

  pushCommon(items, req);

  const manualCount = items.length;
  const summary =
    manualCount > 0
      ? `직접 사운드 디렉팅 ${manualCount}항목 (${items.map((i) => `${i.label} ${i.value}`).join(" · ")})`
      : "원클릭 자동 마스터링 (기본 프리셋)";

  const targetLufs = req.targets?.lufs ?? outputModeInfo(req.outputMode).targetLufs;
  const truePeakDbtp = req.targets?.truePeakDbtp ?? outputModeInfo(req.outputMode).truePeakDbtp;

  const detail: Record<string, unknown> = {
    source,
    mode,
    genre: req.genre ?? null,
    outputMode: req.outputMode ?? "stream",
    targetLufs,
    truePeakDbtp,
    keyShift: req.keyShift ?? 0,
    matchStrength: Number(req.matchStrength ?? 0),
    referenceUsed: Number(req.matchStrength ?? 0) > 0,
    manualCount,
    summary,
    items,
    stems: stems.map((s) => ({
      name: s.name,
      label: STEM_LABELS[s.name as StemName] ?? s.name,
      gainDb: s.gainDb,
      muted: s.muted,
      pan: s.pan,
    })),
    eqBands: eq.map((b) => ({
      id: b.id,
      label: eqLabel(b.id),
      freq: b.freq,
      gainDb: b.gainDb,
      defaultGain: DEFAULT_EQ_BANDS.find((d) => d.id === b.id)?.defaultGain ?? 0,
    })),
    multiband,
    quickPro: mode === "quick_pro" ? quick : null,
    addInstruments,
    output: {
      bitDepth: req.output?.bitDepth ?? 24,
      sampleRate: req.output?.sampleRate ?? 48000,
      phaseMode,
    },
  };

  return { manualCount, summary, items, detail };
}

/** studio_jobs.params(DB 저장값)에서 사운드 디렉팅 기록을 복원한다. */
export function collectSoundDirectingFromJob(
  params: Record<string, unknown> | null | undefined,
  mode: StudioMode,
  title?: string | null,
): SoundDirecting {
  const p = params ?? {};
  const stored = p.soundDirecting as { summary?: string; manualCount?: number; items?: DirectingItem[] } | undefined;
  // 이미 저장된 요약이 있으면 그대로 신뢰하되, 상세는 현재 params로 다시 계산한다.
  const reqLike = {
    mode,
    title: title ?? (typeof p.title === "string" ? p.title : undefined),
    genre: typeof p.genre === "string" ? p.genre : "그 외",
    inputs: {},
    matchStrength: Number(p.matchStrength ?? 0),
    keyShift: Number(p.keyShift ?? 0),
    outputMode: (typeof p.outputMode === "string" ? p.outputMode : "stream") as OutputMode,
    targets: {
      lufs: Number(p.targetLufs ?? outputModeInfo("stream").targetLufs),
      truePeakDbtp: Number(p.truePeakDbtp ?? outputModeInfo("stream").truePeakDbtp),
    },
    eqBands: p.eqBands,
    multiband: p.multiband,
    stems: p.stems,
    quickPro: p.quickPro ?? undefined,
    addInstruments: Array.isArray(p.addInstruments) ? p.addInstruments : [],
    output: {
      bitDepth: 24,
      sampleRate: 48000,
      phaseMode: p.phaseMode === "analog" ? "analog" : "linear",
    },
  } as unknown as StudioRequest;
  const computed = collectSoundDirecting(reqLike, "kaim_studio");
  if (stored && typeof stored.summary === "string" && typeof stored.manualCount === "number" && Array.isArray(stored.items)) {
    return {
      manualCount: stored.manualCount,
      summary: stored.summary,
      items: stored.items,
      detail: { ...computed.detail, manualCount: stored.manualCount, summary: stored.summary, items: stored.items },
    };
  }
  return computed;
}

/** 스튜디오 마스터링을 거치지 않은 원본 WAV 업로드 */
export function originalUploadContribution(songTitle?: string | null): SoundDirecting {
  const summary = "원본 유지 (사운드 무가공)";
  return {
    manualCount: 0,
    summary,
    items: [],
    detail: {
      source: "kaim_upload",
      mode: "upload",
      title: songTitle ?? null,
      manualCount: 0,
      summary,
      items: [],
    },
  };
}

export const STEM_NAME_LIST: readonly StemName[] = STEM_NAMES;
export type { AddInstrumentId };
