"use client";
/**
 * 🎤 전체 가사 가져오기(필수) — 악보 생성기(ScorePanel) · 완곡 영상(VideoPanel) 공용 상자.
 *
 * 사용자가 정한 순서(2026-12-30 2차 — 실사용 피드백):
 *   1) 곡(음원)을 올린다.
 *   2) ① 이 상자 — 기본(주 버튼)은 **본인 방법으로 가사 올리기**:
 *      「📋 복사한 가사 붙여넣기」·「📄 가사 파일 불러오기 (.txt · .lrc · .srt)」 버튼과 가사 붙여넣기 칸이 맨 위에 있다.
 *      수노 앱·메모장 등 어디서 복사한 가사든 OK. 2줄 이상 · 공백 제외 20자 이상이면 **AI 받아쓰기 없이 즉시**
 *      「✅ 전체 가사 확인됨」이 되고 부모의 다음 단계 버튼(악보 만들기/영상 만들기)이 열린다.
 *   3) ② 그 다음 — 붙여넣은 원본 가사를 그대로 보존한 채 싱크(타이밍)만 맞추거나 그 가사로 악보를 만든다.
 *
 * ↪ 「↗ 수노 웹 열기 (선택 · 웹 로그인 사용자용)」(https://suno.com/me, 새 창)는 **아래쪽의 작은 보조 버튼**이다.
 *    전화번호 로그인 등 다른 방법으로 가입한 사용자는 웹 링크가 구글/애플 로그인만 보여 줄 수 있어, 수노 앱(보관함)에서 복사해 붙여넣는다.
 *
 * ⚠️ AI 받아쓰기(전곡 ASR + 문맥 교정)는 **원본 가사가 아예 없을 때만** 누르는 작은 보조 버튼(상자 맨 아래, 점선 테두리)으로만 있다.
 *    기본 클릭·자동 실행 경로가 없고, 어떤 버튼도 자동으로 runFullLyricsImport 를 부르지 않는다.
 *
 * 상태 구분(클로드 필수 3 유지): imported(AI 가져옴) / manual(직접 넣은 가사 2줄·20자 이상) / no_vocal(보컬 없는 곡) / none(잠김).
 *   한 글자만 쳐서는 열리지 않는다. 보컬 없는 곡·완성본 MP4에서도 막히지 않는다.
 * 가져오는 동안 가사 칸이 바뀌었으면 덮어쓰지 않는다(덮어쓰기 보호).
 */
import { useRef, useState } from "react";
import { fullLyricsErrorText, FULL_LYRICS_ERRORS, runFullLyricsImport, type FullLyricsLine, type FullLyricsProof } from "@/lib/score/lyrics-import";
import { lyricsGateStatus, type LyricsImportState } from "@/lib/score/lyrics-gate";
import {
  FULL_LYRICS_AI_BUTTON,
  FULL_LYRICS_AI_HINT,
  FULL_LYRICS_CLIP_BLOCKED,
  FULL_LYRICS_CLIP_EMPTY,
  FULL_LYRICS_CLIP_OK,
  FULL_LYRICS_CONFIRMED_PREFIX,
  FULL_LYRICS_FILE_LABEL,
  FULL_LYRICS_FIX_NOTE,
  FULL_LYRICS_NO_VOCAL_LABEL,
  FULL_LYRICS_PASTE_LABEL,
  FULL_LYRICS_REQUIRED_NOTE,
  FULL_LYRICS_STEPS,
  SUNO_WEB_LABEL,
  SUNO_WEB_NOTE,
  SUNO_WEB_URL,
} from "@/lib/score/lyrics-flow-copy";

export {
  FULL_LYRICS_FIX_NOTE,
  FULL_LYRICS_GATE_REASON,
  FULL_LYRICS_REQUIRED_NOTE,
} from "@/lib/score/lyrics-flow-copy";

export function FullLyricsImportBox({
  trackId,
  lyrics,
  state,
  exempt = false,
  allowAi = true,
  onLyricsChange,
  onLyricsFile,
  fileMsg = "",
  fileErr = "",
  maxLength = 8000,
  placeholder = "여기에 가사를 붙여넣으세요 (수노 앱 · 메모장 등 어디서 복사했든 OK · 또는 .txt · .lrc · .srt 파일 불러오기)",
  textareaDataAttr = "data-full-lyrics-paste-input",
  fileDataAttr = "data-full-lyrics-file-input",
  fileMsgDataAttr = "",
  fileErrDataAttr = "",
  onImported,
  onNoVocal,
  onNoVocalCancel,
  children,
}: {
  trackId: string;
  /** 지금 가사 칸에 들어 있는 글 */
  lyrics: string;
  /** 부모가 들고 있는 상태(AI 가져옴=done · 보컬 없음=no_vocal · 없음=idle) */
  state: LyricsImportState;
  /** 이 경로는 가사 없이도 진행된다(완성본 MP4 등록) */
  exempt?: boolean;
  /** AI 받아쓰기 보조 버튼을 보여 줄지 (아직 곡 번호가 없는 새 업로드 전에는 숨긴다) */
  allowAi?: boolean;
  /** 가사 칸 글을 바꾼다 (붙여넣기·클립보드·직접 입력 — AI 받아쓰기 아님) */
  /** 가사 칸 글을 바꾼다 (붙여넣기·클립보드·직접 입력 — AI 받아쓰기 아님). replaced=붙여넣기·전체 삭제처럼 글을 통째로 바꾼 경우 */
  onLyricsChange: (text: string, replaced?: boolean) => void;
  /** .txt/.lrc/.srt 파일을 부모가 읽어 가사 칸에 반영한다(없으면 파일 버튼을 숨긴다) */
  onLyricsFile?: (file: File) => void | Promise<void>;
  /** 부모가 읽은 가사 파일 결과 안내 */
  fileMsg?: string;
  fileErr?: string;
  maxLength?: number;
  placeholder?: string;
  /** 부모 화면의 기존 선택자(data-score-lyrics / data-video-lyrics)를 그대로 붙인다 */
  textareaDataAttr?: string;
  fileDataAttr?: string;
  /** 기존 파일 결과 안내 선택자(data-score-lyrics-file-info / data-video-lyrics-file-msg)를 그대로 붙인다 */
  fileMsgDataAttr?: string;
  fileErrDataAttr?: string;
  /** AI 받아쓰기(원본 가사가 없을 때만) 완료 — 부모가 가사 칸을 채우고 '가져옴' 상태로 */
  onImported: (text: string, lines: FullLyricsLine[], proof: FullLyricsProof | null) => void;
  onNoVocal: () => void;
  /** 연주곡 선택을 되돌릴 때(선택) */
  onNoVocalCancel?: () => void;
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [clipMsg, setClipMsg] = useState("");
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const lyricsAtStart = useRef("");
  const lyricsLatest = useRef(lyrics);
  lyricsLatest.current = lyrics; // 비동기 완료 시점의 최신 가사 칸 내용

  const gate = lyricsGateStatus(lyrics, state);
  const done = gate.done;
  const uiState = busy ? "running" : gate.reason === "none" ? (exempt ? "exempt" : "pending") : gate.reason;
  const taExtra = textareaDataAttr ? ({ [textareaDataAttr]: "" } as Record<string, string>) : {};
  const fileExtra = fileDataAttr ? ({ [fileDataAttr]: "" } as Record<string, string>) : {};
  const fileMsgExtra = fileMsgDataAttr ? ({ [fileMsgDataAttr]: "" } as Record<string, string>) : {};
  const fileErrExtra = fileErrDataAttr ? ({ [fileErrDataAttr]: "" } as Record<string, string>) : {};

  /* ───────── ① 붙여넣기 — 클립보드에서 바로 넣기(실패하면 안내 + 가사 칸 포커스) ───────── */
  const pasteFromClipboard = async () => {
    setClipMsg("");
    setErr("");
    setInfo("");
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
        throw new Error("clipboard_unavailable");
      }
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        setClipMsg(FULL_LYRICS_CLIP_EMPTY);
        taRef.current?.focus();
        return;
      }
      const next = text.slice(0, maxLength);
      // 이미 가사가 있으면 확인 없이 덮어쓰지 않는다
      if (lyrics.trim() && lyrics !== next && !window.confirm("가사 칸에 이미 가사가 있습니다. 복사한 가사로 바꿀까요?")) return;
      onLyricsChange(next, true);
      const n = next.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
      const cutNote = text.length > maxLength ? ` — 최대 ${maxLength}자를 넘어 뒷부분은 잘랐습니다` : "";
      setClipMsg(`${FULL_LYRICS_CLIP_OK} (${n}줄${cutNote}). 내용이 맞는지 확인해 주세요.`);
      taRef.current?.focus();
    } catch {
      setClipMsg(FULL_LYRICS_CLIP_BLOCKED);
      taRef.current?.focus();
    }
  };

  /* ───────── 작은 보조 버튼 — 원본 가사가 아예 없을 때만 AI 받아쓰기 ───────── */
  const runAiFallback = async () => {
    if (busy) return;
    const ask = lyrics.trim()
      ? "가사 칸에 이미 가사가 있습니다. AI 받아쓰기로 다시 채우면 지금 가사가 바뀝니다. 원본 가사를 붙여넣는 것이 가장 정확합니다. 계속할까요?"
      : "원본 가사가 없을 때만 쓰세요. AI 받아쓰기는 오타가 날 수 있고 보통 1~3분 걸립니다. 시작할까요?";
    if (!window.confirm(ask)) return;
    lyricsAtStart.current = lyrics;
    setBusy(true);
    setErr("");
    setInfo("");
    setClipMsg("");
    setStatus("AI가 곡 전체를 듣고 가사를 받아쓰는 중… (보통 1~3분)");
    try {
      const r = await runFullLyricsImport(trackId, { onStatus: setStatus });
      if (r.ok && !r.pending && typeof r.text === "string" && r.text.trim()) {
        // 받아쓰는 1~3분 사이에 사용자가 가사를 직접 고쳐 넣었으면 덮어쓰지 않는다
        if (lyricsLatest.current.trim() && lyricsLatest.current !== lyricsAtStart.current) {
          setStatus("");
          setInfo("가져오는 동안 가사 칸이 바뀌어 덮어쓰지 않았습니다. 받아쓴 결과로 바꾸려면 「🤖 AI로 받아쓰기」를 다시 눌러 주세요.");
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
        // AI 받아쓰는 사이에 사용자가 가사를 넣었으면 '보컬 없음'으로 바꾸지 않는다
        if (lyricsLatest.current.trim() && lyricsLatest.current !== lyricsAtStart.current) {
          setInfo("가져오는 동안 가사 칸이 바뀌어 보컬 없음으로 바꾸지 않았습니다.");
          return;
        }
        onNoVocal();
        setInfo("보컬이 없는 곡(연주곡)으로 확인됐습니다 — 가사를 넣지 않고도 다음 단계로 넘어갈 수 있습니다.");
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

  const chooseNoVocal = () => {
    if (state === "no_vocal") {
      setInfo("");
      onNoVocalCancel?.();
      return;
    }
    if (lyrics.trim() && !window.confirm("연주곡(가사 없음)으로 진행하면 가사 칸의 글은 쓰지 않습니다. 계속할까요?")) return;
    setErr("");
    setClipMsg("");
    if (lyrics.trim()) onLyricsChange("", true);
    onNoVocal();
    setInfo("보컬이 없는 곡(연주곡)으로 선택했습니다 — 가사 없이 다음 단계로 넘어갈 수 있습니다.");
  };

  const statusText = busy
    ? status || "AI가 곡 전체를 듣고 가사를 받아쓰는 중… (보통 1~3분)"
    : gate.reason === "imported"
      ? `${FULL_LYRICS_CONFIRMED_PREFIX} (${gate.lineCount}줄 · AI 받아쓰기) — AI가 만든 초안입니다. 받아쓴 글자가 틀리지 않았는지 직접 확인·수정해 주세요.`
      : gate.reason === "no_vocal"
        ? "✅ 보컬이 없는 곡(연주곡)으로 확인됨 — 가사 없이 다음 단계로 넘어갈 수 있습니다."
        : gate.reason === "manual"
          ? `${FULL_LYRICS_CONFIRMED_PREFIX} (${gate.lineCount}줄) — AI 받아쓰기 없이 바로 확인됐습니다. 이 원본 가사로 싱크를 맞추거나 악보를 만듭니다.`
          : exempt
            ? "✔ 완성본 MP4 등록은 가사를 가져오지 않아도 진행됩니다."
            : gate.lineCount > 0
              ? `2줄 이상 · 공백 제외 20자 이상 넣어 주세요 (지금 ${gate.lineCount}줄 · ${gate.chars}자).`
              : "가사를 붙여넣거나 파일(.txt · .lrc · .srt)로 올려 주세요.";

  return (
    <div
      className="grid min-w-0 gap-1.5 rounded-[12px] border px-2.5 py-2"
      style={{ borderColor: done ? "var(--green)" : "var(--border-strong)", background: done ? "color-mix(in srgb, var(--green) 7%, transparent)" : "var(--surface-2)" }}
      data-full-lyrics-box
      data-full-lyrics-state={uiState}
      data-full-lyrics-track={trackId}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded-full px-2 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
          필수
        </span>
        <b className="text-[0.82rem] font-extrabold">🎤 가사</b>
        <span className="ml-auto text-[0.66rem] font-semibold text-muted">붙여넣거나 파일로 올리기</span>
      </div>

      {/* ① 기본 — 본인 방법으로 가사 올리기: 복사한 가사 붙여넣기 · 가사 파일 · 아래 가사 칸 */}
      <div className="flex flex-wrap items-center gap-1.5" data-full-lyrics-main-actions>
        <button
          type="button"
          className="btn px-2.5 py-1 text-[0.74rem]"
          onClick={() => void pasteFromClipboard()}
          disabled={busy}
          data-full-lyrics-paste
        >
          {FULL_LYRICS_PASTE_LABEL}
        </button>
        {onLyricsFile ? (
          <label className="btn-sub relative cursor-pointer px-2.5 py-1 text-[0.72rem] focus-within:ring-2 focus-within:ring-[color:var(--primary)]">
            {FULL_LYRICS_FILE_LABEL}
            <input
              type="file"
              accept=".txt,.lrc,.srt,text/plain,application/x-subrip"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void onLyricsFile(f);
              }}
              {...fileExtra}
            />
          </label>
        ) : null}
      </div>
      {clipMsg ? (
        <p role="status" className="text-[0.68rem] font-semibold text-muted [word-break:keep-all]" data-full-lyrics-paste-msg>
          {clipMsg}
        </p>
      ) : null}

      <textarea
        ref={taRef}
        className="field"
        value={lyrics}
        onChange={(e) => {
          setClipMsg("");
          setInfo("");
          onLyricsChange(e.target.value, e.target.value.trim() === "");
        }}
        rows={4}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label="전체 가사"
        data-full-lyrics-paste-input
        {...taExtra}
      />
      {fileMsg ? (
        <p role="status" className="text-[0.68rem] font-semibold text-good [word-break:keep-all]" data-full-lyrics-file-msg {...fileMsgExtra}>
          {fileMsg}
        </p>
      ) : null}
      {fileErr ? (
        <p role="alert" className="text-[0.68rem] font-semibold text-danger [word-break:keep-all]" data-full-lyrics-file-err {...fileErrExtra}>
          ⚠️ {fileErr}
        </p>
      ) : null}

      <p className="text-[0.72rem] font-semibold [word-break:keep-all]" role="status" data-full-lyrics-status={uiState}>
        {statusText}
      </p>
      {info ? (
        <p className="text-[0.68rem] font-semibold text-good [word-break:keep-all]" data-full-lyrics-info>
          {info}
        </p>
      ) : null}
      {err ? (
        <p role="alert" className="text-[0.7rem] font-semibold text-danger [word-break:keep-all]" data-full-lyrics-error>
          ⚠️ {err}
        </p>
      ) : null}

      {/* 접이식 안내 — 긴 설명·수노 웹(선택)·연주곡·AI 받아쓰기 보조는 첫 화면에서 숨기고 필요할 때만 펼친다 */}
      <details className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5" data-full-lyrics-help>
        <summary className="cursor-pointer text-[0.72rem] font-bold text-muted">
          ℹ️ 가사 준비 방법 · 수노 웹 열기 · 연주곡 · AI 받아쓰기
        </summary>
        <div className="mt-1.5 grid gap-1">
          <p className="text-[0.7rem] font-bold [word-break:keep-all]" style={{ color: "var(--gold)" }} data-full-lyrics-required-note>
            {FULL_LYRICS_REQUIRED_NOTE}
          </p>
          <p className="text-[0.66rem] leading-snug text-muted [word-break:keep-all]" data-full-lyrics-fix-note>
            {FULL_LYRICS_FIX_NOTE}
          </p>
          <ol className="grid gap-0.5 pl-4 text-[0.66rem] leading-snug text-muted [word-break:keep-all]" style={{ listStyle: "decimal" }} data-full-lyrics-steps>
            {FULL_LYRICS_STEPS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>

          {/* ↪ 선택 보조 — 수노 웹은 웹 로그인 사용자용. 전화번호 등 다른 방법으로 가입한 분은 수노 앱(보관함)에서 복사해 붙여넣는다. */}
          <div className="grid gap-0.5 border-t border-line pt-1.5" data-full-lyrics-suno-optional>
            <a
              href={SUNO_WEB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-sub justify-self-start px-2.5 py-1 text-[0.68rem]"
              data-full-lyrics-suno-link
            >
              {SUNO_WEB_LABEL}
            </a>
            <p className="text-[0.64rem] leading-snug text-muted [word-break:keep-all]" data-full-lyrics-suno-note>
              {SUNO_WEB_NOTE}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="rounded-md border border-line bg-transparent px-2 py-0.5 text-[0.66rem] font-semibold text-muted"
              onClick={chooseNoVocal}
              disabled={busy}
              data-full-lyrics-no-vocal
            >
              {state === "no_vocal" ? "✓ " : ""}
              {FULL_LYRICS_NO_VOCAL_LABEL}
            </button>
            {state === "no_vocal" && onNoVocalCancel ? (
              <button type="button" className="btn-sub px-2 py-0.5 text-[0.66rem]" onClick={chooseNoVocal} data-full-lyrics-no-vocal-cancel>
                가사로 진행하기
              </button>
            ) : null}
            <span className="text-[0.64rem] text-muted">노래에 보컬이 없는 연주곡일 때만</span>
          </div>

          {/* ⚠️ 보조 — 원본 가사가 아예 없을 때만. 기본 클릭·자동 실행 경로가 없다. */}
          {allowAi ? (
            <div className="mt-0.5 grid gap-1 border-t border-dashed border-line pt-1.5" data-full-lyrics-ai-fallback>
              <p className="text-[0.64rem] leading-snug text-muted [word-break:keep-all]">{FULL_LYRICS_AI_HINT}</p>
              <button
                type="button"
                className="justify-self-start rounded-md border border-dashed border-line bg-transparent px-2 py-1 text-[0.66rem] font-semibold text-muted [word-break:keep-all]"
                onClick={() => void runAiFallback()}
                disabled={busy}
                data-full-lyrics-ai-import
              >
                {busy ? "🤖 AI가 받아쓰는 중… (보통 1~3분)" : FULL_LYRICS_AI_BUTTON}
              </button>
            </div>
          ) : null}
        </div>
      </details>

      {children}
    </div>
  );
}
