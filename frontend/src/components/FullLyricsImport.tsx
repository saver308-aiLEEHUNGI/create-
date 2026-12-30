"use client";
/**
 * 🎤 전체 가사 가져오기(필수) — 악보 생성기(ScorePanel) · 완곡 영상(VideoPanel) 공용 상자.
 * · 「필수」 배지 + "전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요" 안내를 항상 보여 준다.
 * · 실행하면 전곡(全曲) AI 받아쓰기 + 문맥 교정본이 가사 칸을 채운다(부모의 lyrics 가 채워지면 다음 단계 버튼이 열린다).
 * · 가사 칸에 이미 가사가 있으면 실행하지 않아도 "확인됨"으로 처리한다.
 */
import { useState } from "react";
import { FULL_LYRICS_ERRORS, fullLyricsErrorText, runFullLyricsImport, type FullLyricsLine, type FullLyricsProof } from "@/lib/score/lyrics-import";

export const FULL_LYRICS_REQUIRED_NOTE = "전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요";
export const FULL_LYRICS_FIX_NOTE = "AI 받아쓰기는 틀릴 수 있으니 가져온 뒤 꼭 고쳐 주세요";
export const FULL_LYRICS_GATE_REASON = "전체 가사 가져오기를 먼저 실행해야 다음 단계로 넘어갈 수 있습니다.";

export function FullLyricsImportBox({
  trackId,
  hasLyrics,
  onImported,
}: {
  trackId: string;
  /** 가사 칸에 가사가 채워져 있는지(가져왔거나 이미 적혀 있음) */
  hasLyrics: boolean;
  onImported: (text: string, lines: FullLyricsLine[], proof: FullLyricsProof | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const done = hasLyrics && !busy;
  const state = busy ? "running" : done ? "done" : "pending";

  const run = async () => {
    if (busy) return;
    if (hasLyrics && !window.confirm("가사 칸에 이미 가사가 있습니다. 전체 가사 가져오기로 다시 채우면 지금 가사가 바뀝니다. 계속할까요?")) return;
    setBusy(true);
    setErr("");
    setInfo("");
    setStatus("AI가 곡 전체를 듣고 가사를 가져오는 중… (보통 1~3분)");
    try {
      const r = await runFullLyricsImport(trackId, { onStatus: setStatus });
      if (r.ok && !r.pending && typeof r.text === "string" && r.text.trim()) {
        const lines = r.lines && r.lines.length ? r.lines : r.text.split(/\r?\n/).map((text) => ({ text }));
        const pr = r.proof ?? null;
        onImported(r.text, lines, pr);
        setStatus("");
        setInfo(
          pr && pr.applied
            ? `교정본입니다 — ${pr.label} 적용${pr.changed ? "" : " (바뀐 글자 없음)"}. ${FULL_LYRICS_FIX_NOTE}.`
            : pr
              ? `교정 미적용 — AI 받아쓰기 원본 그대로입니다. ${FULL_LYRICS_FIX_NOTE}.`
              : FULL_LYRICS_FIX_NOTE,
        );
      } else {
        setStatus("");
        setErr(fullLyricsErrorText(r.code, r.message) || FULL_LYRICS_ERRORS.server);
      }
    } catch {
      setStatus("");
      setErr(FULL_LYRICS_ERRORS.server);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="grid gap-1 rounded-[10px] border px-2.5 py-2"
      style={{ borderColor: done ? "var(--good, #16a34a)" : "var(--gold)", background: "color-mix(in srgb, var(--gold) 8%, transparent)" }}
      data-full-lyrics-box
      data-full-lyrics-state={state}
      data-full-lyrics-track={trackId}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-full px-2 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
          필수
        </span>
        <b className="text-[0.78rem] font-extrabold">🎤 전체 가사 가져오기</b>
        <button type="button" className="btn-sub ml-auto px-2.5 py-1 text-[0.72rem]" onClick={() => void run()} disabled={busy} data-full-lyrics-import>
          {busy ? "가져오는 중…" : done ? "🎤 다시 가져오기" : "🎤 전체 가사 가져오기"}
        </button>
      </div>
      <p className="text-[0.72rem] font-extrabold" style={{ color: "var(--gold)" }} data-full-lyrics-required-note>
        {FULL_LYRICS_REQUIRED_NOTE}
      </p>
      <p className="text-[0.68rem] text-muted" data-full-lyrics-fix-note>
        {FULL_LYRICS_FIX_NOTE}
      </p>
      <p className="text-[0.72rem] font-semibold" role="status" data-full-lyrics-status={state}>
        {busy
          ? status || "AI가 곡 전체를 듣고 가사를 가져오는 중…"
          : done
            ? "✅ 가져옴/확인됨 — 가사가 있습니다. 이제 다음 단계로 넘어갈 수 있습니다."
            : "아직 가져오기 전입니다 — 가사를 가져와야 다음 단계 버튼이 열립니다."}
      </p>
      {info ? (
        <p className="text-[0.68rem] font-semibold text-good" data-full-lyrics-info>
          {info}
        </p>
      ) : null}
      {err ? (
        <p role="alert" className="text-[0.7rem] font-semibold text-danger" data-full-lyrics-error>
          ⚠️ {err}
        </p>
      ) : null}
    </div>
  );
}
