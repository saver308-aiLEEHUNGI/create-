"use client";

import { useState } from "react";
import {
  LEGACY_RECEIPT_LABEL,
  MISSING_RECEIPT_LABEL,
  RECEIPT_VERIFY_HINT,
  describeRightsReceiptCore,
  isRightsReceipt,
  type RightsReceipt,
} from "@/lib/rights-confirm";

/**
 * 🧾 동의 영수증 (SHA-256) — 내 방 곡 카드에 붙는 영수증 열기·복사·저장 상자
 *  · 서버가 업로드 때 만든 영수증(songs.contrib_detail.receipt)만 보여 준다. 값이 없으면 지어내지 않는다:
 *    - 과거에 올라간 곡(권리 확인 기록 자체가 없음): "영수증 기능 도입 전 등록곡"
 *    - 권리 확인 기록은 있지만 해시가 없는 곡: "권리 확인 기록만 있고 동의 영수증(해시)이 생성되지 않았습니다"
 *  · 표시: 정책 버전 · 동의 시각 · 음원 SHA-256(앞 12자 + 전체 복사) · 동의 문구 SHA-256 · 영수증 SHA-256 · 핵심 응답 요약
 */

/** ISO 시각 → 한국 시간(KST) 문자열. 서버·클라이언트 렌더 결과가 같도록 시간대를 직접 계산한다. */
function fmtKst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())} KST`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 폴백 시도 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function saveFile(name: string, text: string, mime: string) {
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    /* 저장 실패는 조용히 무시 — 복사 버튼은 그대로 동작한다 */
  }
}

function safeName(title: string): string {
  return (title || "song").replace(/[^\w.\-가-힣]+/g, "_").slice(0, 40) || "song";
}

/** 영수증 JSON(문자열) — 복사·저장용 */
export function receiptJsonText(r: RightsReceipt): string {
  return JSON.stringify(r, null, 2);
}

/** 영수증 TXT(사람이 읽는 요약) — 복사·저장용 */
export function receiptTxtText(r: RightsReceipt, title?: string): string {
  const core = describeRightsReceiptCore(r.core);
  return [
    "🧾 K-AI MUSIC 동의 영수증 (SHA-256)",
    title ? `곡: ${title}` : null,
    `정책 버전: ${r.policyVersion}`,
    `동의 시각: ${r.consentedAt} (${fmtKst(r.consentedAt)})`,
    `음원 SHA-256: ${r.audioSha256}${r.audioBytes !== null ? ` (${r.audioBytes.toLocaleString("en-US")} 바이트)` : ""}`,
    `동의 문구 SHA-256: ${r.consentTextSha256}`,
    `영수증 SHA-256: ${r.receiptHash}`,
    "핵심 응답:",
    ...core.map((c) => `  - ${c}`),
    `해시 입력(canonical JSON): ${r.canonical}`,
    "",
    "※ 이 영수증은 업로드 당시 서버가 저장한 기록의 전자 지문(해시)입니다. 법적 공증 효력을 보장하지 않습니다.",
  ]
    .filter((v): v is string => v !== null)
    .join("\n");
}

export function RightsReceiptBox({
  receipt,
  declared = false,
  title = "",
  verified = null,
  damaged = false,
}: {
  receipt?: RightsReceipt | null;
  /** 곡에 권리 확인 기록(rightsDeclaration)이 저장돼 있는지 — 영수증이 없을 때 표시를 가른다 */
  declared?: boolean;
  title?: string;
  /** 서버(/api/songs)가 저장된 영수증을 다시 계산해 확인한 결과 — true 기록 해시 일치, false 불일치 */
  verified?: boolean | null;
  /** receipt 칸에 값은 있는데 형식이 깨져 읽을 수 없는 경우(손상) — '없음'으로 표시하지 않는다 */
  damaged?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  /* receipt 가 없거나(null) 형식이 깨졌으면(truthy 지만 모양이 틀림) 내용을 그리지 않는다 — 지어내지 않고 '손상'으로 표시 */
  if (!receipt || !isRightsReceipt(receipt)) {
    if (damaged || receipt) {
      return (
        <p
          data-rights-receipt="damaged"
          className="mt-2 rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.68rem] font-semibold text-danger"
        >
          ⚠️ 영수증 손상 — 저장된 동의 영수증 기록의 형식이 맞지 않아 확인할 수 없습니다(해시를 새로 지어내지 않습니다).
        </p>
      );
    }
    return (
      <p
        data-rights-receipt="none"
        data-rights-receipt-declared={declared ? "1" : "0"}
        className="mt-2 rounded-[10px] border border-line bg-surface2 px-2.5 py-1.5 text-[0.68rem] font-semibold text-muted"
      >
        🧾 동의 영수증 — {declared ? MISSING_RECEIPT_LABEL : LEGACY_RECEIPT_LABEL}
      </p>
    );
  }

  const flash = (key: string) => {
    setCopied(key);
    window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1800);
  };
  const doCopy = async (key: string, text: string) => {
    if (await copyText(text)) flash(key);
  };
  const core = describeRightsReceiptCore(receipt.core);
  const base = `kaimusic_receipt_${safeName(title)}`;

  return (
    <div
      data-rights-receipt="active"
      className="mt-2 rounded-[10px] border border-emerald-600/40 bg-emerald-50/60 text-[0.72rem] text-ink dark:bg-emerald-950/20"
    >
      <button
        type="button"
        data-rights-receipt-toggle
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left font-extrabold"
      >
        <span>
          🧾 동의 영수증 (SHA-256) · {receipt.policyVersion}
          {verified === true ? <span data-receipt-verified-badge="1" className="ml-1 text-[0.66rem] font-bold text-emerald-700 dark:text-emerald-300">✅ 기록 해시 일치</span> : null}
          {verified === false ? <span data-receipt-verified-badge="0" className="ml-1 text-[0.66rem] font-bold text-danger">⚠️ 해시 불일치</span> : null}
        </span>
        <span className="shrink-0 text-[0.68rem] font-bold text-muted">{open ? "접기 ▾" : "열기 ▸"}</span>
      </button>
      {open ? (
        <div data-rights-receipt-panel className="flex flex-col gap-1.5 border-t border-emerald-600/30 px-2.5 py-2">
          <p
            data-receipt-verified={verified === true ? "1" : verified === false ? "0" : "unknown"}
            className={`rounded-lg px-2 py-1 text-[0.68rem] font-bold ${
              verified === false ? "border border-danger bg-danger/10 text-danger" : "border border-line bg-surface text-muted"
            }`}
          >
            {verified === true
              ? "✅ 기록 해시 일치 — 저장된 기록끼리 맞는지만 확인한 것이며, 음원 파일을 다시 대조하거나 권리를 확인한 것은 아닙니다. 운영자가 기록 전체를 다시 쓰면 이 검사로는 알 수 없습니다."
              : verified === false
                ? "⚠️ 해시 불일치 — 저장된 영수증 내용이 receipt_hash 와 맞지 않습니다. 변조되었거나 손상되었을 수 있습니다."
                : "해시 확인 결과를 불러오지 못했습니다."}
          </p>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">정책 버전</span>
            <span data-receipt-policy className="break-all font-mono font-bold">{receipt.policyVersion}</span>
          </div>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">동의 시각 (UTC)</span>
            <span data-receipt-time className="break-all font-mono font-bold">
              {receipt.consentedAt} <span className="font-sans">({fmtKst(receipt.consentedAt)})</span>
            </span>
          </div>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">음원 SHA-256 (앞 12자)</span>
            <span data-receipt-audio-sha={receipt.audioSha256} className="flex flex-wrap items-center gap-1.5">
              <code className="break-all font-mono font-bold">{receipt.audioSha256.slice(0, 12)}…</code>
              <button
                type="button"
                data-receipt-copy="audio"
                className="rounded-full border border-line bg-surface px-2 py-0.5 text-[0.66rem] font-bold"
                onClick={() => void doCopy("audio", receipt.audioSha256)}
              >
                {copied === "audio" ? "✅ 복사됨" : "📋 전체 복사"}
              </button>
            </span>
          </div>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">동의 문구 SHA-256 (앞 12자)</span>
            <span data-receipt-text-sha={receipt.consentTextSha256} className="flex flex-wrap items-center gap-1.5">
              <code className="break-all font-mono font-bold">{receipt.consentTextSha256.slice(0, 12)}…</code>
              <button
                type="button"
                data-receipt-copy="text"
                className="rounded-full border border-line bg-surface px-2 py-0.5 text-[0.66rem] font-bold"
                onClick={() => void doCopy("text", receipt.consentTextSha256)}
              >
                {copied === "text" ? "✅ 복사됨" : "📋 전체 복사"}
              </button>
            </span>
          </div>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">영수증 SHA-256 (receipt_hash)</span>
            <span data-receipt-hash={receipt.receiptHash} className="flex flex-col gap-1">
              <code className="break-all rounded-lg border border-line bg-surface px-2 py-1 font-mono text-[0.68rem] font-bold">
                {receipt.receiptHash}
              </code>
              <button
                type="button"
                data-receipt-copy="receipt"
                className="self-start rounded-full border border-line bg-surface px-2 py-0.5 text-[0.66rem] font-bold"
                onClick={() => void doCopy("receipt", receipt.receiptHash)}
              >
                {copied === "receipt" ? "✅ 복사됨" : "📋 영수증 해시 복사"}
              </button>
            </span>
          </div>
          <div className="grid gap-0.5">
            <span className="text-[0.66rem] font-bold text-muted">핵심 응답 요약</span>
            <ul data-receipt-core className="list-disc space-y-0.5 pl-4 text-[0.7rem] font-semibold leading-snug">
              {core.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-receipt-copy="json"
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[0.68rem] font-bold"
              onClick={() => void doCopy("json", receiptJsonText(receipt))}
            >
              {copied === "json" ? "✅ 복사됨" : "📋 영수증 JSON 복사"}
            </button>
            <button
              type="button"
              data-receipt-save="json"
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[0.68rem] font-bold"
              onClick={() => saveFile(`${base}.json`, receiptJsonText(receipt), "application/json;charset=utf-8")}
            >
              💾 JSON 저장
            </button>
            <button
              type="button"
              data-receipt-save="txt"
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[0.68rem] font-bold"
              onClick={() => saveFile(`${base}.txt`, receiptTxtText(receipt, title), "text/plain;charset=utf-8")}
            >
              💾 TXT 저장
            </button>
          </div>
          <p className="text-[0.64rem] leading-snug text-muted">{RECEIPT_VERIFY_HINT}</p>
        </div>
      ) : null}
    </div>
  );
}
