"use client";

import type { HTMLAttributes, ReactNode } from "react";

/** 카드 — data-* 같은 나머지 div 속성은 그대로 전달한다(예: data-blind-example-criteria 테스트 훅). */
export function Card({
  children,
  className = "",
  ...rest
}: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`card ${className}`}>
      {children}
    </div>
  );
}

export function SectionTitle({ title, right }: { title: ReactNode; right?: ReactNode }) {
  return (
    <div className="sec-title">
      <span>{title}</span>
      {right ? <span className="text-[0.74rem] font-semibold text-muted">{right}</span> : null}
    </div>
  );
}

export function Tag({
  children,
  tone = "default",
  title,
}: {
  children: ReactNode;
  tone?: "default" | "prem" | "sel" | "bgm" | "rank" | "mine" | "off";
  title?: string;
}) {
  const cls =
    tone === "prem"
      ? "tag tag-prem"
      : tone === "sel"
        ? "tag tag-sel"
        : tone === "bgm"
          ? "tag tag-bgm"
          : tone === "rank"
            ? "tag tag-rank"
            : tone === "mine"
              ? "tag tag-mine"
              : tone === "off"
                ? "tag tag-off"
                : "tag";
  return (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}

export function Meter({ value, max = 100, tone = "primary" }: { value: number; max?: number; tone?: "primary" | "good" | "gold" }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const color = tone === "good" ? "var(--green)" : tone === "gold" ? "var(--gold)" : "var(--primary)";
  return (
    <div className="meter">
      <span style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="kpi">
      <b>{value}</b>
      <span>{label}</span>
      {sub ? <span className="text-[0.66rem] opacity-70">{sub}</span> : null}
    </div>
  );
}

export interface SliderRowProps {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  disabled?: boolean;
}

/** 값 + (기본값) 표기와 − / + 스텝 버튼 — 프로토타입의 조작감을 그대로 유지 */
export function SliderRow({ label, hint, value, min, max, step, defaultValue, onChange, format, disabled }: SliderRowProps) {
  const fmt = format ?? ((v: number) => `${v > 0 ? "+" : ""}${v.toFixed(step < 1 ? 1 : 0)}`);
  const isDefault = Math.abs(value - defaultValue) < 1e-9;
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v * 1000) / 1000));

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[0.78rem] leading-snug">
          {label} {hint ? <small className="text-muted">({hint})</small> : null}
        </span>
        <b className="whitespace-nowrap text-[0.78rem]">
          {fmt(value)}
          {isDefault ? <small className="ml-1 font-medium text-muted">(기본값)</small> : <small className="ml-1 font-medium text-muted">(기본 {fmt(defaultValue)})</small>}
        </b>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`${label} 감소`}
          className="btn-sub px-2.5 py-1 text-sm"
          disabled={disabled || value <= min}
          onClick={() => onChange(clamp(value - step))}
        >
          −
        </button>
        <input
          type="range"
          className="h-1.5 min-w-0 flex-1"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <button
          type="button"
          aria-label={`${label} 증가`}
          className="btn-sub px-2.5 py-1 text-sm"
          disabled={disabled || value >= max}
          onClick={() => onChange(clamp(value + step))}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
      <span>{label}</span>
      {children}
      {hint ? <small className="font-normal text-muted">{hint}</small> : null}
    </label>
  );
}

export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border border-line bg-surface2 px-2 py-0.5 text-[0.68rem] font-bold text-muted">{children}</span>
  );
}

export function Spinner({ label = "불러오는 중" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-[0.8rem] text-muted">
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-primary" />
      {label}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="step-box text-center text-[0.8rem] text-muted">{children}</div>;
}

export function Alert({ tone = "info", children, role }: { tone?: "info" | "warn" | "error" | "good"; children: ReactNode; role?: "alert" | "status" }) {
  const styles: Record<string, { border: string; background: string }> = {
    info: { border: "var(--primary)", background: "var(--primary-soft)" },
    warn: { border: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" },
    error: { border: "#ef4444", background: "rgba(239,68,68,0.10)" },
    good: { border: "var(--green)", background: "color-mix(in srgb, var(--green) 12%, transparent)" },
  };
  return (
    <div role={role} className="rounded-[10px] border px-3 py-2 text-[0.78rem] leading-relaxed" style={styles[tone]}>
      {children}
    </div>
  );
}
