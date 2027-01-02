"use client";

import { GATE_MODES, STEM6_DISABLED_MESSAGE, keyShiftLabel } from "@/lib/studio-params";
import type { QuickProParam } from "@/lib/studio-params";
import { Field, SliderRow } from "@/components/ui";

export function FilePick({
  label,
  sub,
  file,
  onPick,
  disabled,
  accept = ".wav,.mp3,.flac,.m4a,.ogg,.aac,.opus,.weba,audio/*",
}: {
  label: string;
  sub: string;
  file: File | null;
  onPick: (f: File | null) => void;
  disabled?: boolean;
  accept?: string;
}) {
  return (
    <div>
      <label className={`filepick ${file ? "has-file" : ""}`}>
        <span className="min-w-0">
          <span className="block break-all text-[0.82rem] font-extrabold">
            {file ? `✅ ${file.name}` : label}
          </span>
          <span className="mt-0.5 block text-[0.7rem] text-muted">
            {file ? `${(file.size / 1024 / 1024).toFixed(1)}MB · 교체하려면 다시 누르세요` : sub}
          </span>
        </span>
        <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-1 text-[0.7rem] font-bold">
          찾아보기
        </span>
        <input
          type="file"
          accept={accept}
          className="hidden"
          disabled={disabled}
          onChange={(e) => onPick(e.target.files?.[0] ?? null)}
        />
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* ⚡ 빠른 전문가 믹싱 (2스템)                                          */
/* ------------------------------------------------------------------ */

export interface QuickMutes {
  vocal: boolean;
  drum: boolean;
  bass: boolean;
  other: boolean;
}

export function QuickPanel({
  vocalFile,
  instFile,
  onVocal,
  onInst,
  quick,
  setQuick,
  mutes,
  setMutes,
  keyShift,
  setKeyShift,
  disabled,
  hideFiles = false,
  hideKeyShift = false,
}: {
  vocalFile: File | null;
  instFile: File | null;
  onVocal: (f: File | null) => void;
  onInst: (f: File | null) => void;
  quick: QuickProParam;
  setQuick: (patch: Partial<QuickProParam>) => void;
  mutes: QuickMutes;
  setMutes: (patch: Partial<QuickMutes>) => void;
  keyShift: number;
  setKeyShift: (v: number) => void;
  disabled: boolean;
  hideFiles?: boolean;
  hideKeyShift?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {!hideFiles ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <FilePick label="🎤 보컬 스템 선택" sub="Suno 등에서 분리한 보컬 스템 (WAV·MP3 등)" file={vocalFile} onPick={onVocal} disabled={disabled} />
          <FilePick label="🎹 반주 스템 선택" sub="보컬을 뺀 반주(Inst) 스템 (WAV·MP3 등)" file={instFile} onPick={onInst} disabled={disabled} />
        </div>
      ) : null}

      <div className="step-box flex flex-col gap-2.5">
        <SliderRow
          label="보컬 볼륨"
          hint="크게 하면 찢어짐"
          value={quick.vocalGainDb}
          min={-12}
          max={6}
          step={0.5}
          defaultValue={0}
          disabled={disabled}
          onChange={(v) => setQuick({ vocalGainDb: v })}
          format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="반주 볼륨"
          hint="묻히면 -1.5dB"
          value={quick.instGainDb}
          min={-12}
          max={6}
          step={0.5}
          defaultValue={0}
          disabled={disabled}
          onChange={(v) => setQuick({ instGainDb: v })}
          format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="3kHz 보컬-반주 충돌 완화"
          hint="또렷하게"
          value={quick.carveDb}
          min={-5}
          max={0}
          step={0.5}
          defaultValue={-2}
          disabled={disabled}
          onChange={(v) => setQuick({ carveDb: v })}
          format={(v) => `${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="치찰음 제어 (6.5kHz)"
          hint="'스·츠' 쏠 때"
          value={quick.deessDb}
          min={-6}
          max={0}
          step={0.5}
          defaultValue={-1.5}
          disabled={disabled}
          onChange={(v) => setQuick({ deessDb: v })}
          format={(v) => `${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="스테레오 폭"
          hint="🟢 100~110% 추천"
          value={quick.stereoWidthPct}
          min={80}
          max={140}
          step={5}
          defaultValue={100}
          disabled={disabled}
          onChange={(v) => setQuick({ stereoWidthPct: v })}
          format={(v) => `${v}%`}
        />
        {!hideKeyShift ? (
          <SliderRow
            label="🎵 키(음높이) 조절"
            hint="속도 유지 · 반키 단위"
            value={keyShift}
            min={-3}
            max={3}
            step={0.5}
            defaultValue={0}
            disabled={disabled}
            onChange={setKeyShift}
            format={(v) => keyShiftLabel(v)}
          />
        ) : null}
        <SliderRow
          label="저음 펀치 EQ (100Hz)"
          hint="킥·베이스 두께"
          value={quick.lowEqDb}
          min={-6}
          max={6}
          step={0.5}
          defaultValue={0}
          disabled={disabled}
          onChange={(v) => setQuick({ lowEqDb: v })}
          format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="고음 공기감 EQ (10kHz)"
          hint="선명함·숨결"
          value={quick.airEqDb}
          min={-6}
          max={6}
          step={0.5}
          defaultValue={1.5}
          disabled={disabled}
          onChange={(v) => setQuick({ airEqDb: v })}
          format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`}
        />
        <SliderRow
          label="컴프레서 비율"
          hint="음압·다이나믹 단단함"
          value={quick.compRatio}
          min={1.5}
          max={6}
          step={0.5}
          defaultValue={3}
          disabled={disabled}
          onChange={(v) => setQuick({ compRatio: v })}
          format={(v) => `${v.toFixed(1)} : 1`}
        />
        <SliderRow
          label="공간감 · 리버브"
          hint="홀 잔향"
          value={quick.reverbPct}
          min={0}
          max={50}
          step={2}
          defaultValue={12}
          disabled={disabled}
          onChange={(v) => setQuick({ reverbPct: v })}
          format={(v) => `${v}%`}
        />
        <Field label="노이즈 · 숨소리 게이트">
          <select className="field" value={quick.gate} disabled={disabled} onChange={(e) => setQuick({ gate: e.target.value as QuickProParam["gate"] })}>
            {GATE_MODES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="step-box flex flex-col gap-1.5">
        <b className="text-[0.8rem]">🎛️ 보컬 제거</b>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(
            [
              ["vocal", "🚫 보컬 제거 (MR)"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2 py-1.5 text-[0.74rem]">
              <input type="checkbox" checked={mutes[key]} disabled={disabled} onChange={(e) => setMutes({ [key]: e.target.checked })} />
              {label}
            </label>
          ))}
        </div>
        <p className="text-[0.66rem] leading-snug text-muted" data-quick-stem6-notice>
          ⚠️ {STEM6_DISABLED_MESSAGE} (드럼·베이스·기타를 따로 빼는 기능은 준비 중이에요)
        </p>
      </div>
    </div>
  );
}
