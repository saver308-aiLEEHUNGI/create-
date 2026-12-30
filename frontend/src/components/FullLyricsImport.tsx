"use client";
/**
 * 🎤 전체 가사 가져오기(필수) — 악보 생성기(ScorePanel) · 완곡 영상(VideoPanel) 공용 상자.
 * · 「필수」 배지 + "전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요" 안내를 항상 보여 준다.
 * · 실행하면 전곡(全曲) AI 받아쓰기 + 문맥 교정본이 가사 칸을 채운다(부모의 lyrics 가 채워지면 다음 단계 버튼이 열린다).
 * · 상태 구분(클로드 필수 3): imported(AI 가져옴) / manual(직접 넣은 가사 2줄·20자 이상) / no_vocal(보컬 없는 곡) / none(잠김).
 *   한 글자만 쳐서는 열리지 않는다. 보컬 없는 곡·6분 초과 곡에서도 막히지 않는다.
 * · 가져오는 동안 가사 칸이 바뀌었으면 덮어쓰지 않는다.
 */
import { useRef, useState } from "react";
import { FULL_LYRICS_ERRORS, fullLyricsErrorText, runFullLyricsImport, type FullLyricsLine, type FullLyricsProof } from "@/lib/score/lyrics-import";
import { lyricsGateStatus, type LyricsImportState } from "@/lib/score/lyrics-gate";

export const FULL_LYRICS_REQUIRED_NOTE = "전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요";
export const FULL_LYRICS_FIX_NOTE = "AI 받아쓰기는 틀릴 수 있으니 가져온 뒤 꼭 고쳐 주세요";
export const FULL_LYRICS_GATE_REASON = "전체 가사 가져오기를 먼저 실행해야 다음 단계로 넘어갈 수 있습니다.";

export function FullLyricsImportBox({
  trackId,
  lyrics,
  state,
  exempt = false,
  onImported,
  onNoVocal,
}: {
  trackId: string;
  /** 지금 가사 칸에 들어 있는 글 */
  lyrics: string;
  /** 부모가 들고 있는 가져오기 결과 상태(가져왔음/보컬 없음/없음) */
  state: LyricsImportState;
  /** 이 경로는 가사 없이도 진행된다(완성본 MP4 등록) */
  exempt?: boolean;
  onImported: (text: string, lines: FullLyricsLine[], proof: FullLyricsProof | null) => void;
  onNoVocal: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const lyricsAtStart = useRef("");
  const lyricsLatest = useRef(lyrics);
  lyricsLatest.current = lyrics; // 비동기 완료 시점의 최신 가사 칸 내용

  const gate = lyricsGateStatus(lyrics, state);
  const done = gate.done;
  const uiState = busy ? "running" : gate.reason === "none" ? (exempt ? "exempt" : "pending") : gate.reason;

  const run = async () => {
    if (busy) return;
    if (lyrics.trim() && !window.confirm("가사 칸에 이미 가사가 있습니다. 전체 가사 가져오기로 다시 채우면 지금 가사가 바뀝니다. 계속할까요?")) return;
    lyricsAtStart.current = lyrics;
    setBusy(true);
    setErr("");
    setInfo("");
    setStatus("AI가 곡 전체를 듣고 가사를 가져오는 중… (보통 1~3분)");
    try {
      const r = await runFullLyricsImport(trackId, { onStatus: setStatus });
      if (r.ok && !r.pending && typeof r.text === "string" && r.text.trim()) {
        // 가져오는 1~3분 사이에 사용자가 가사를 직접 고쳐 넣었으면 덮어쓰지 않는다
        if (lyricsLatest.current.trim() && lyricsLatest.current !== lyricsAtStart.current) {
          setStatus("");
          setInfo("가져오는 동안 가사 칸이 바뀌어 덮어쓰지 않았습니다. 받아쓴 결과로 바꾸려면 「🎤 다시 가져오기」를 눌러 주세요.");
          return;
        }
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
      } else if (r.code === "no_vocal" || r.code === "no_lyrics") {
        setStatus("");
        onNoVocal();
        setInfo("보컬이 없는 곡(연주곡)으로 확인됐습니다 — 가사를 가져오지 않고도 다음 단계로 넘어갈 수 있습니다.");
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

  // 가져오는 사이 다른 가사가 들어와 있으면 덮어쓰지 않았다고 알린다(부모 onImported 는 호출 시점의 가사를 비교해 막는다)
  const statusText = busy
    ? status || "AI가 곡 전체를 듣고 가사를 가져오는 중…"
    : gate.reason === "imported"
      ? "✅ 가져옴/확인됨 — AI가 가져온 전체 가사가 있습니다. 이제 다음 단계로 넘어갈 수 있습니다."
      : gate.reason === "no_vocal"
        ? "✅ 보컬이 없는 곡으로 확인됨 — 가사 없이 다음 단계로 넘어갈 수 있습니다."
        : gate.reason === "manual"
          ? "✅ 확인됨 — 직접 넣은 가사(전체 가사)가 있습니다. 이제 다음 단계로 넘어갈 수 있습니다."
          : exempt
            ? "✔ 완성본 MP4 등록은 가사를 가져오지 않아도 진행됩니다."
            : "아직 가져오기 전입니다 — 가사를 가져와야 다음 단계 버튼이 열립니다. (직접 넣은 가사도 2줄·20자 이상이면 확인됨으로 열립니다)";

  return (
    <div
      className="grid gap-1 rounded-[10px] border px-2.5 py-2"
      style={{ borderColor: done ? "var(--good, #16a34a)" : "var(--gold)", background: "color-mix(in srgb, var(--gold) 8%, transparent)" }}
      data-full-lyrics-box
      data-full-lyrics-state={uiState}
      data-full-lyrics-track={trackId}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-full px-2 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
          필수
        </span>
        <b className="text-[0.78rem] font-extrabold">🎤 전체 가사 가져오기</b>
        <button type="button" className="btn-sub ml-auto px-2.5 py-1 text-[0.72rem]" onClick={() => void run()} disabled={busy} data-full-lyrics-import>
          {busy ? "가져오는 중…" : gate.reason === "imported" ? "🎤 다시 가져오기" : "🎤 전체 가사 가져오기"}
        </button>
      </div>
      <p className="text-[0.72rem] font-extrabold" style={{ color: "var(--gold)" }} data-full-lyrics-required-note>
        {FULL_LYRICS_REQUIRED_NOTE}
      </p>
      <p className="text-[0.68rem] text-muted" data-full-lyrics-fix-note>
        {FULL_LYRICS_FIX_NOTE}
      </p>
      <p className="text-[0.72rem] font-semibold" role="status" data-full-lyrics-status={uiState}>
        {statusText}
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
