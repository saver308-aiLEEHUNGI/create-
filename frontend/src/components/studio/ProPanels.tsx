"use client";

import { DEFAULT_EQ_BANDS, STEM_LABELS, STEM_NAMES, ADD_INSTRUMENTS, GATE_MODES, keyShiftLabel } from "@/lib/studio-params";
import type { EqBandId, MultibandParam, QuickProParam, StemName, StemParam } from "@/lib/studio-params";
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
        <p className="text-[0.66rem] leading-snug text-muted">
          드럼·베이스·기타 악기를 따로 빼려면 ‘최고의 마스터링 스튜디오’의 6스템 풀 믹서를 이용해 주세요.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 🏆 최고의 마스터링 스튜디오 (6-Band · LUFS · 6스템)                  */
/* ------------------------------------------------------------------ */

export function MasterPanel({
  masterFile,
  onMaster,
  eqGains,
  setEqGain,
  lufs,
  setLufs,
  truePeak,
  setTruePeak,
  mb,
  setMb,
  stems,
  setStem,
  addInstruments,
  toggleInstrument,
  exportFmt,
  setExportFmt,
  phase,
  setPhase,
  disabled,
  hideFiles = false,
}: {
  masterFile: File | null;
  onMaster: (f: File | null) => void;
  eqGains: Record<EqBandId, number>;
  setEqGain: (id: EqBandId, v: number) => void;
  lufs: number;
  setLufs: (v: number) => void;
  truePeak: number;
  setTruePeak: (v: number) => void;
  mb: MultibandParam;
  setMb: (patch: Partial<MultibandParam>) => void;
  stems: StemParam[];
  setStem: (name: StemName, patch: Partial<StemParam>) => void;
  addInstruments: string[];
  toggleInstrument: (id: string) => void;
  exportFmt: "24_48" | "32_96";
  setExportFmt: (v: "24_48" | "32_96") => void;
  phase: "linear" | "analog";
  setPhase: (v: "linear" | "analog") => void;
  disabled: boolean;
  hideFiles?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {!hideFiles ? (
        <FilePick
          label="🎧 통짜 마스터 선택 (6스템 자동 분리)"
          sub="AI가 Demucs 6스템으로 분리한 뒤 EQ·LUFS·리미팅을 적용합니다 (WAV·MP3 등)"
          file={masterFile}
          onPick={onMaster}
          disabled={disabled}
        />
      ) : null}

      <div className="step-box flex flex-col gap-2.5">
        <b className="text-[0.8rem]">🎚️ 6-Band 파라메트릭 EQ</b>
        {DEFAULT_EQ_BANDS.map((band) => (
          <SliderRow
            key={band.id}
            label={band.label}
            hint={band.hint}
            value={eqGains[band.id]}
            min={band.min}
            max={band.max}
            step={0.5}
            defaultValue={band.defaultGain}
            disabled={disabled}
            onChange={(v) => setEqGain(band.id, v)}
            format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}dB`}
          />
        ))}
      </div>

      <div className="step-box flex flex-col gap-2">
        <b className="text-[0.8rem]">📊 멀티밴드 다이내믹스 · 트루피크 리미터</b>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="타깃 음압 (LUFS)" hint="용도에 맞게 선택">
            <select className="field" value={lufs} disabled={disabled} onChange={(e) => setLufs(Number(e.target.value))}>
              <option value={-16}>-16 LUFS (다이내믹 우선)</option>
              <option value={-14}>-14 LUFS (유튜브·스포티파이 표준)</option>
              <option value={-11}>-11 LUFS (멜론·음원차트 밸런스)</option>
              <option value={-9.5}>-9.5 LUFS (EDM·K-POP 고음압)</option>
            </select>
          </Field>
          <Field label="트루피크 리미터 천장">
            <select className="field" value={truePeak} disabled={disabled} onChange={(e) => setTruePeak(Number(e.target.value))}>
              <option value={-1}>-1.0 dBTP (방송·스트리밍 안전)</option>
              <option value={-0.3}>-0.3 dBTP (최대 음압 마스터)</option>
              <option value={-2}>-2.0 dBTP (클래식·여유)</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <Field label="저역 컴프">
            <select className="field" value={mb.low} disabled={disabled} onChange={(e) => setMb({ low: Number(e.target.value) })}>
              {[2.5, 3.5, 5].map((v) => (
                <option key={v} value={v}>
                  {v.toFixed(1)}:1
                </option>
              ))}
            </select>
          </Field>
          <Field label="중역 컴프">
            <select className="field" value={mb.mid} disabled={disabled} onChange={(e) => setMb({ mid: Number(e.target.value) })}>
              {[2, 3, 4.5].map((v) => (
                <option key={v} value={v}>
                  {v.toFixed(1)}:1
                </option>
              ))}
            </select>
          </Field>
          <Field label="고역 컴프">
            <select className="field" value={mb.high} disabled={disabled} onChange={(e) => setMb({ high: Number(e.target.value) })}>
              {[2, 3, 4].map((v) => (
                <option key={v} value={v}>
                  {v.toFixed(1)}:1
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>

      <div className="step-box flex flex-col gap-1.5">
        <b className="text-[0.8rem]">🎛️ 6스템 AI 풀 믹서 (볼륨 · 제거)</b>
        <p className="text-[0.66rem] leading-snug text-muted">
          AI가 나눈 실제 스템 이름 그대로예요 — 보컬에는 리드와 화음이 섞일 수 있고, ‘기타 악기·신스·코러스 등’은 나머지 소리를
          묶은 스템입니다.
        </p>
        {STEM_NAMES.map((name) => {
          const stem = stems.find((s) => s.name === name)!;
          return (
            <div key={name} className="flex items-center gap-2 border-b border-dashed border-line py-1 last:border-0">
              <span className="w-[108px] shrink-0 text-[0.7rem] font-semibold leading-tight [word-break:keep-all]">{STEM_LABELS[name]}</span>
              <input
                type="range"
                min={-12}
                max={6}
                step={0.5}
                value={stem.gainDb}
                disabled={disabled}
                className="h-1.5 min-w-0 flex-1"
                onChange={(e) => setStem(name, { gainDb: Number(e.target.value) })}
              />
              <span className="w-12 text-right font-mono text-[0.68rem] text-muted">{stem.gainDb.toFixed(1)}dB</span>
              <label className="flex items-center gap-1 text-[0.68rem]">
                <input type="checkbox" checked={stem.muted} disabled={disabled} onChange={(e) => setStem(name, { muted: e.target.checked })} />
                제거
              </label>
            </div>
          );
        })}
        <div className="mt-1 border-t border-dashed border-line pt-1.5">
          <b className="text-[0.78rem]">✨ AI 세션 악기 추가 (빈 사운드 레이어 보강)</b>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {ADD_INSTRUMENTS.map((inst) => (
              <label key={inst.id} className="flex items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2 py-1.5 text-[0.73rem]">
                <input
                  type="checkbox"
                  checked={addInstruments.includes(inst.id)}
                  disabled={disabled}
                  onChange={() => toggleInstrument(inst.id)}
                />
                {inst.label}
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="step-box flex flex-col gap-2">
        <b className="text-[0.8rem]">🎼 마스터 출력 포맷 &amp; 레퍼런스 매칭</b>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="출력 포맷">
            <select className="field" value={exportFmt} disabled={disabled} onChange={(e) => setExportFmt(e.target.value as "24_48" | "32_96")}>
              <option value="24_48">24-bit / 48kHz 마스터 WAV</option>
              <option value="32_96">32-bit Float / 96kHz 하이레조 WAV</option>
            </select>
          </Field>
          <Field label="위상 모드">
            <select className="field" value={phase} disabled={disabled} onChange={(e) => setPhase(e.target.value as "linear" | "analog")}>
              <option value="linear">Linear Phase (위상 왜곡 0)</option>
              <option value="analog">Analog Warmth (진공관 배음)</option>
            </select>
          </Field>
        </div>
        <p className="text-[0.68rem] leading-relaxed text-muted">
          ※ 32-bit/96kHz 하이레조는 보관·감상용입니다. 심사 접수는 24-bit/48kHz WAV만 가능하니 심사에 올릴 곡은 24-bit/48kHz를 선택하세요.
        </p>
      </div>
    </div>
  );
}
