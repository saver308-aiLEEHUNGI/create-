"use client";
/**
 * 내 방의 곡 카드 안에 붙는 "악보 만들기" 칸.
 * 전 회원 무료, 한 달에 5곡(score_plans.free.monthly_limit 을 서버가 알려준다).
 * 기본 입력: 가사(텍스트 붙여 넣기 또는 .txt/.lrc/.srt 파일 업로드 — 가사는 기본으로 넣어 주세요).
 * 선택 입력(더 정확하게 만들기): 보컬 스템 직접 업로드(WAV/MP3) · BPM · 박자표 · 조성 · 수노 창법 정리 3모드.
 * 완성되면 사이트 안에서 직접 고치고 저장(ScoreEditor)하거나 PDF·MusicXML·MIDI·검산 음원을 내려받는다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import ScoreEditor from "./ScoreEditor";
import ScoreResultView, { ScoreFileButton } from "./ScoreResultView";
import { TimedSyncBadge } from "./TimedSyncBadge";
import { QuotaBar } from "./QuotaBar";
import { FULL_LYRICS_GATE_REASON, FullLyricsImportBox } from "./FullLyricsImport";
import { lyricsGateStatus, type LyricsImportState } from "@/lib/score/lyrics-gate";
import {
  clearSongTimedLyrics,
  loadSongLyrics,
  loadSongTimedLyrics,
  saveSongLyrics,
  saveSongTimedLyrics,
  timedLyricsMatchLyrics,
  type TimedLyricsSource,
} from "@/lib/lyrics-memory";
import { SCORE_FILE_LABEL, scoreFetch, scoreFileName, type ScoreDetailResponse, type ScoreListResponse, type ScoreQuota } from "@/lib/score/client";
import type { ScoreEdited } from "@/lib/score/client";
import {
  KEY_OPTIONS,
  LYRICS_FILE_MAX_BYTES,
  STYLE_MODES,
  STYLE_MODE_LABEL,
  lyricsFileKind,
  parseLyricsFile,
  type StyleMode,
  type TimedLyricLine,
} from "@/lib/score/lyrics-file";

type Job = ScoreListResponse["jobs"][number];
type StemState =
  | { status: "uploading"; name: string; progress: number }
  | { status: "done"; name: string; key: string }
  | { status: "error"; name: string; msg: string };

const STEM_MAX_BYTES = 80 * 1024 * 1024;

/** R2 presigned PUT — 지정한 content-type 으로 파일을 직접 올린다 */
function uploadToPutUrl(url: string, file: File, contentType: string, onProgress: (pct: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`업로드 실패 (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류가 났습니다."));
    xhr.send(file);
  });
}

export const SCORE_NOTICE = {
  title: "AI가 만드는 악보 초안입니다 · 전 회원 무료 (한 달에 5곡)",
  lines: [
    "🎤 ① 전체 가사 가져오기는 필수입니다 — 가사를 붙여넣거나 파일(.txt/.lrc/.srt)로 올리세요(수노 앱·메모장 등 어디서 복사한 가사든 OK). 2줄·20자 이상부터 AI 받아쓰기 없이 바로 확인되고 악보 만들기 버튼이 열립니다. 수노 웹 열기(선택)는 웹 로그인 사용자용이며, 전화번호 로그인 등 다른 방법으로 가입한 분은 수노 앱(보관함)에서 복사해 붙여넣으세요. 원본 가사가 없을 때만 작은 「AI로 받아쓰기」 보조 버튼을 쓰세요(오타 주의 · 1~3분).",
    "음 높이, 박자, 가사 위치, 코드가 조금 틀릴 수 있습니다. 결과 파일: 멜로디·2부(S+A)·혼성 4부 PDF/MusicXML · 가사+코드 요약 PDF · MIDI(.mid) · 🎧 L/R 검산 음원 · 보컬/반주 스템 MP3(2부·4부는 파트별 연습 MP3 포함).",
    "🎧 L/R 검산 음원은 왼쪽 귀(L)=악보 피아노, 오른쪽 귀(R)=원곡 보컬입니다. 이어폰으로 들으면 틀린 마디를 귀로 바로 잡을 수 있습니다.",
    "완성된 악보는 이 화면에서 직접 고치고 저장할 수 있습니다(원클릭 조옮김 · 실시간 검산 재생 · 수정·저장은 횟수 차감 없음, 저장은 1시간 20번·하루 40번까지).",
    "한 달 무료 악보는 5곡이며 매월 1일 0시에 새로 채워집니다. 같은 곡은 처음 만든 뒤 3번까지 횟수 차감 없이 다시 만들 수 있고, 실패하면 횟수가 차감되지 않습니다(하루 접수는 실패를 포함해 12번까지).",
    "6분 이하의 곡만 만들 수 있고, 한 번에 한 곡만 만들 수 있습니다.",
  ],
  unsupportedTitle: "아직 지원하지 않는 곡",
  unsupported: ["노래가 없는 연주곡", "랩이 중심인 곡", "박자가 계속 바뀌는 곡", "6/8박자 곡(3/4 묶음으로 대신 적음)"],
  unsupportedNote: "이런 곡은 악보가 크게 틀릴 수 있고, 악보가 만들어지면 횟수가 차감됩니다.",
  satb: "혼성 4부는 시험 기능입니다. 소프라노(주선율)는 원곡에서 추출하고, 알토·테너·베이스는 AI가 새로 붙인 편곡입니다. 화성학 규칙으로 자동 검사·교정하지만 부르기 전에 꼭 확인하고 고쳐 주세요.",
  arrangement: "2부·4부의 알토·테너·베이스는 AI 편곡 · 시험 기능입니다. 화성학 규칙으로 자동 검사·교정하지만 부르기 전에 꼭 확인하고 고쳐 주세요.",
  credit: "악보 만들기 기능은 Ultimate Vocal Remover(Anjok07, aufr33)의 UVR-MDX-NET 모델과 Alibaba Group FunAudioLLM의 SenseVoice 모델을 사용합니다.",
};

const ERR: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  need_consent: "아래 확인란 두 개에 모두 체크해 주세요.",
  already_running: "지금 만들고 있는 악보가 있습니다. 끝난 뒤 다시 눌러 주세요.",
  not_found: "내가 올린 곡만 악보로 만들 수 있습니다.",
  too_long: "6분 이하의 곡만 가능합니다.",
  too_short: "곡이 너무 짧습니다.",
  too_big: "음원 파일이 너무 큽니다(120MB 이하만 가능).",
  too_many: "하루에 만들 수 있는 횟수(실패 포함 12번)를 넘었습니다. 내일 다시 시도해 주세요.",
  bad_audio: "음원 파일을 읽을 수 없습니다.",
  no_vocal: "노래하는 목소리를 찾지 못했습니다. 연주곡은 아직 지원하지 않습니다.",
  no_beat: "박자를 찾지 못했습니다.",
  bad_lyrics: "가사와 노래가 맞지 않습니다. 실제로 부른 가사를 넣어 주세요.",
  bad_stem: "보컬 스템 파일을 읽을 수 없습니다. WAV/MP3 파일인지 확인해 주세요.",
  bad_stem_type: "보컬 스템은 WAV 또는 MP3 파일만 올릴 수 있습니다.",
  too_big_stem: "보컬 스템 파일이 너무 큽니다(80MB 이하).",
  bad_stem_key: "보컬 스템 업로드 정보가 올바르지 않습니다. 다시 올려 주세요.",
  timeout: "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요.",
  server: "악보 서버에 문제가 생겼습니다. 횟수는 차감되지 않았습니다.",
};

export function scoreErrMsg(code: string | null | undefined, quota: ScoreQuota | null): string {
  if (code === "no_quota") return `이번 달 악보 ${quota?.limit ?? 5}곡을 모두 사용했습니다. 다음 달 1일에 다시 채워집니다.`;
  return ERR[code ?? ""] ?? "잠시 문제가 생겼습니다. 횟수는 차감되지 않았습니다.";
}

export function ScoreNotice() {
  return (
    <details className="rounded-[12px] border border-line bg-surface px-3 py-2 text-[0.74rem] leading-relaxed" data-score-notice>
      <summary className="cursor-pointer text-[0.72rem] font-bold text-muted">ℹ️ 안내 · 한도 · 미지원 곡 · 출처</summary>
      <div className="mt-1.5 grid gap-1">
        <strong>{SCORE_NOTICE.title}</strong>
        <ul className="list-disc space-y-0.5 pl-5 text-muted">
          {SCORE_NOTICE.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <p>
          <strong>{SCORE_NOTICE.unsupportedTitle}:</strong> {SCORE_NOTICE.unsupported.join(" / ")}
          <br />
          {SCORE_NOTICE.unsupportedNote}
        </p>
        <p className="text-[0.66rem] text-muted">{SCORE_NOTICE.credit}</p>
      </div>
    </details>
  );
}

export default function ScorePanel({
  trackId,
  title,
  lyrics: initialLyrics = "",
  autoOpen = false,
}: {
  trackId: string;
  title: string;
  lyrics?: string;
  /** 홈의 '무료 악보 생성' 딥링크(/room?score=1)로 들어오면 패널을 바로 연다 */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [quota, setQuota] = useState<ScoreQuota | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [lyrics, setLyrics] = useState(initialLyrics);
  const [timedLines, setTimedLines] = useState<TimedLyricLine[]>([]);
  /** 지금 timedLines 의 출처 — "lyricsync"(영상에서 맞춘 싱크) | "file"(가사 파일·가져오기 타임코드) */
  const [timedSource, setTimedSource] = useState<TimedLyricsSource | null>(null);
  const [lyricsFileMsg, setLyricsFileMsg] = useState("");
  const [lyricsFileErr, setLyricsFileErr] = useState("");
  const [feel, setFeel] = useState("");
  const [satb, setSatb] = useState(false);
  const [duet, setDuet] = useState(false);
  // 선택 입력(더 정확하게 만들기)
  const [bpmStr, setBpmStr] = useState("");
  const [meter, setMeter] = useState("");
  const [keyHint, setKeyHint] = useState("");
  const [styleMode, setStyleMode] = useState<StyleMode>("standard");
  const [stem, setStem] = useState<StemState | null>(null);
  const [ok1, setOk1] = useState(false);
  const [ok2, setOk2] = useState(false);
  const [running, setRunning] = useState(false);
  const editorDirty = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [editor, setEditor] = useState<{ jobId: string; detail: ScoreDetailResponse; transpose?: number; openedAt?: number } | null>(null);
  const [loadingJob, setLoadingJob] = useState<string | null>(null);
  // 🎤 전체 가사 가져오기(필수) — 곡을 올린 직후 전체 가사를 가져와야 악보 만들기가 열린다.
  // 상태 구분: imported(AI 가져옴) · manual(직접 넣은 가사 2줄·20자 이상) · no_vocal(보컬 없는 곡) · none(잠김).
  // 다른 곡은 이 칸이 따로 떨어져 있어 다시 잠긴 상태로 시작한다.
  const [lyricsImportState, setLyricsImportState] = useState<LyricsImportState>("idle");
  /* 🎤 가사 1회 입력 재사용 — 영상(/room)에서 넣은 가사도 같은 곡이면 그대로 불러온다 */
  useEffect(() => {
    const saved = loadSongLyrics(trackId);
    if (saved) {
      setLyrics(saved.lyrics);
      setLyricsImportState(saved.state);
    }
    // 🎼 영상에서 맞춘 싱크(또는 가사 파일 타임코드)가 같은 곡에 저장돼 있고 글자가 맞으면 자동으로 연결한다
    const linked = loadSongTimedLyrics(trackId);
    if (linked && timedLyricsMatchLyrics(linked.timedLines, saved?.lyrics ?? initialLyrics ?? "")) {
      setTimedLines(linked.timedLines);
      setTimedSource(linked.source);
    } else {
      setTimedLines([]);
      setTimedSource(null);
    }
  }, [trackId, open]); // 패널을 열 때마다 다시 읽는다 — 영상 쪽에서 방금 넣은 가사도 반영
  const lyricsReadyRef = useRef(false);
  useEffect(() => {
    // 첫 실행(아직 불러오기 전 빈 칸)은 저장하지 않는다. 그 뒤에는 지운 것까지 그대로 기억한다.
    if (!lyricsReadyRef.current) {
      lyricsReadyRef.current = true;
      return;
    }
    saveSongLyrics(trackId, lyrics, lyricsImportState);
  }, [trackId, lyrics, lyricsImportState]);
  const lyricsGate = lyricsGateStatus(lyrics, lyricsImportState);
  const lyricsGateDone = lyricsGate.done;

  const load = useCallback(async () => { 
    const r = await scoreFetch<ScoreListResponse>(`/api/score?track=${encodeURIComponent(trackId)}`);
    if (r.ok && r.data) {
      setQuota(r.data.quota);
      setJobs(r.data.jobs ?? []);
      setRunning(Boolean(r.data.running));
    }
  }, [trackId]);

  const mine = jobs; // 서버가 이 곡의 작업만 준다
  const onDirty = useCallback((d: boolean) => {
    editorDirty.current = d;
  }, []);
  /** 연결된 싱크 타임코드 해제 — 이 곡의 저장 타임코드도 지우고, 같은 타임코드는 다시 자동으로 붙지 않게 기억한다 */
  function clearTimed() {
    const prev = timedLines;
    setTimedLines([]);
    setTimedSource(null);
    setLyricsFileMsg("");
    clearSongTimedLyrics(trackId, prev);
  }

  /** 🔁 다시 만들기 — 같은 곡·가사·싱크 타임코드를 그대로 두고 악보 만들기 칸 맨 위로 올라간다 */
  function scrollToMake() {
    const el = document.querySelector("[data-score-panel]") as HTMLElement | null;
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const leaveEditor = () => {
    if (editorDirty.current && !window.confirm("저장하지 않은 악보 변경이 있습니다. 버리고 나갈까요?")) return false;
    editorDirty.current = false;
    setEditor(null);
    return true;
  };

  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open || !running) return;
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [open, running, load]);

  /* 만드는 중 → 완성으로 바뀐 순간: 결과 카드로 부드럽게 내려가 그 자리에서 완성된 악보를 바로 보여 준다 */
  const prevStatusRef = useRef<Record<string, string>>({});
  const revealedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const prev = prevStatusRef.current;
    let justDoneId = "";
    for (const j of mine) {
      if (j.status === "done" && prev[j.id] === "queued" && !revealedRef.current.has(j.id)) justDoneId = j.id;
    }
    const next: Record<string, string> = {};
    for (const j of mine) next[j.id] = j.status;
    prevStatusRef.current = next;
    if (!justDoneId) return;
    revealedRef.current.add(justDoneId);
    const scrollToResult = (tries = 0) => {
      const el = document.querySelector(`[data-score-job="${justDoneId}"]`) as HTMLElement | null;
      if (!el) {
        if (tries < 10) requestAnimationFrame(() => scrollToResult(tries + 1));
        return;
      }
      // 위에 붙는 헤더에 결과 카드가 가리지 않게 헤더 높이만큼 띄우고 부드럽게 내려간다
      const headerH = document.querySelector("header")?.getBoundingClientRect().height ?? 0;
      const top = el.getBoundingClientRect().top + window.scrollY - headerH - 8;
      window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    };
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToResult()));
  }, [mine]);

  /* ---------------------------------------------- 가사 파일(.txt/.lrc/.srt) */
  async function onLyricsFileChange(f: File) {
    setLyricsFileErr("");
    setLyricsFileMsg("");
    const kind = lyricsFileKind(f.name);
    if (!kind) {
      setLyricsFileErr("가사 파일은 .txt · .lrc · .srt 만 올릴 수 있습니다.");
      return;
    }
    if (f.size > LYRICS_FILE_MAX_BYTES) {
      setLyricsFileErr("가사 파일이 너무 큽니다(512KB 이하).");
      return;
    }
    try {
      const buf = await f.arrayBuffer();
      const res = parseLyricsFile(f.name, buf);
      if (!res.text.trim()) {
        setLyricsFileErr("가사 파일에서 글을 읽지 못했습니다.");
        return;
      }
      setLyrics(res.text.slice(0, 8000));
      setTimedLines(res.timed);
      setTimedSource(res.timed.length ? "file" : null);
      setLyricsImportState("idle"); // 파일로 넣은 가사 = 직접 넣은 가사(manual) 기준으로 판정
      if (res.timed.length) saveSongTimedLyrics(trackId, res.timed, "file", { force: true });
      setLyricsFileMsg(
        `${f.name} 읽음 · ${res.encoding === "euc-kr" ? "CP949(EUC-KR)" : "UTF-8"}${res.timed.length ? ` · 타임코드 ${res.timed.length}줄 인식(엔진 가사 정렬에 반영)` : " · 타임코드 없음"}`,
      );
    } catch {
      setLyricsFileErr("가사 파일을 읽지 못했습니다. 파일을 확인해 주세요.");
    }
  }

  /* ---------------------------------------------- 보컬 스템(WAV/MP3) 직접 업로드 */
  async function onStemFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const ext = /\.([A-Za-z0-9]+)\s*$/.exec(f.name)?.[1]?.toLowerCase();
    if (ext !== "wav" && ext !== "mp3") {
      setStem({ status: "error", name: f.name, msg: "보컬 스템은 WAV 또는 MP3 파일만 올릴 수 있습니다." });
      return;
    }
    if (f.size > STEM_MAX_BYTES) {
      setStem({ status: "error", name: f.name, msg: "보컬 스템 파일이 너무 큽니다(80MB 이하)." });
      return;
    }
    setStem({ status: "uploading", name: f.name, progress: 0 });
    const r = await scoreFetch<{ ok?: boolean; code?: string; key?: string; putUrl?: string; contentType?: string }>("/api/score/stem", {
      method: "POST",
      body: JSON.stringify({ name: f.name, size: f.size }),
    });
    if (!r.ok || !r.data?.ok || !r.data.putUrl || !r.data.key) {
      setStem({ status: "error", name: f.name, msg: ERR[r.data?.code ?? ""] ?? "보컬 스템 업로드 준비에 실패했습니다." });
      return;
    }
    try {
      await uploadToPutUrl(r.data.putUrl, f, r.data.contentType ?? "audio/mpeg", (pct) => setStem({ status: "uploading", name: f.name, progress: pct }));
      setStem({ status: "done", name: f.name, key: r.data.key });
    } catch (er) {
      setStem({ status: "error", name: f.name, msg: (er as Error).message || "업로드에 실패했습니다." });
    }
  }

  async function submit() {
    setErr("");
    if (!lyricsGateDone) {
      setErr("전체 가사를 먼저 넣어 주세요 — 위 가사 칸에 붙여넣거나(2줄·20자 이상) 가사 파일을 불러오면 악보 만들기가 열립니다.");
      return;
    }
    if (bpmStr) {
      const n = Number(bpmStr);
      if (!(n >= 40 && n <= 240)) {
        setErr("빠르기(BPM)는 40~240 사이 숫자로 넣어 주시거나 비워 주세요(비우면 자동).");
        return;
      }
    }
    if (stem?.status === "uploading") {
      setErr("보컬 스템을 올리는 중입니다. 끝난 뒤 다시 눌러 주세요.");
      return;
    }
    setBusy(true);
    const bpmNum = Number(bpmStr);
    const r = await scoreFetch<{ ok?: boolean; code?: string }>("/api/score", {
      method: "POST",
      body: JSON.stringify({
        trackId,
        title,
        lyrics,
        feel,
        satb,
        duet,
        consent: ok1 && ok2,
        styleMode,
        ...(bpmStr && bpmNum >= 40 && bpmNum <= 240 ? { bpm: bpmNum } : {}),
        ...(meter ? { meter } : {}),
        ...(keyHint ? { key: keyHint } : {}),
        ...(timedLines.length ? { lyricsTimed: timedLines } : {}),
        ...(stem?.status === "done" ? { vocalStemKey: stem.key } : {}),
      }),
    });
    if (!r.ok) setErr(scoreErrMsg(r.data?.code, quota));
    await load();
    setBusy(false);
  }

  async function openEditor(jobId: string, initialTranspose?: number) {
    // 이미 같은 악보의 편집기가 열려 있고 옥타브 반영 요청도 아니면 그대로 둔다
    if (editor?.jobId === jobId && initialTranspose === undefined) return;
    if (editor && !leaveEditor()) return;
    setLoadingJob(jobId);
    setErr("");
    const r = await scoreFetch<ScoreDetailResponse>(`/api/score/${jobId}`);
    if (!r.ok || !r.data) setErr(scoreErrMsg(r.data ? "server" : "server", quota));
    else setEditor({ jobId, detail: r.data, transpose: initialTranspose, openedAt: Date.now() });
    setLoadingJob(null);
  }

  function onEditorChanged(files: Record<string, string>, edited: ScoreEdited | null, streamFiles?: Record<string, string>) {
    setJobs((prev) => prev.map((j) => (j.id === editor?.jobId ? { ...j, files, edited, streamFiles: streamFiles ?? j.streamFiles } : j)));
  }

  if (!open) {
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-surface2 px-2.5 py-2">
        <span className="text-[0.78rem] font-extrabold">
          🎼 악보 만들기 <span className="text-[0.66rem] font-semibold text-muted">{quota ? `무료 · ${quota.unlimited ? "무제한 · 관리자" : `월 ${quota.limit ?? 5}곡`} · 사이트에서 직접 고쳐 저장` : "무료 · 사이트에서 직접 고쳐 저장"}</span>
          {quota && mine.some((j) => j.status === "done") ? <span className="ml-1 text-[0.66rem] font-bold text-primary">· 만든 악보 있음</span> : null}
        </span>
        <button type="button" className="btn-sub shrink-0 px-2.5 py-1 text-[0.74rem]" onClick={() => setOpen(true)} data-score-open>
          악보 만들기
        </button>
      </div>
    );
  }

  return (
    <section className="mt-2 grid gap-2 rounded-[12px] border border-line bg-surface2 p-2.5" data-score-panel data-score-auto={autoOpen ? "1" : undefined}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[0.86rem] font-extrabold">🎼 악보 만들기</h3>
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => leaveEditor() && setOpen(false)}>
          접기
        </button>
      </div>
      <ScoreNotice />

      {/* 편성 선택 — 1부(멜로디)는 항상 기본 포함, 2부(S+A)·4부(SATB)는 토글 */}
      <div className="grid gap-1" role="group" aria-label="악보 편성 선택" data-score-arrangement>
        <span className="text-[0.78rem] font-semibold">
          편성 선택 <span className="font-normal text-muted">(1부 멜로디는 항상 포함 · 여러 개 함께 고를 수 있습니다)</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed="true"
            className="rounded-full border border-primary bg-primary px-3.5 py-1.5 text-[0.8rem] font-extrabold text-white"
            data-score-part="solo"
          >
            1부 멜로디 <span className="text-[0.62rem] font-bold opacity-90">기본 포함</span>
          </button>
          <button
            type="button"
            aria-pressed={duet}
            className={`rounded-full border px-3.5 py-1.5 text-[0.8rem] font-extrabold ${duet ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
            onClick={() => setDuet((v) => !v)}
            data-score-part="duet"
          >
            2부 (S+A) <span className="text-[0.62rem] font-bold opacity-90">소프라노+알토</span>
          </button>
          <button
            type="button"
            aria-pressed={satb}
            className={`rounded-full border px-3.5 py-1.5 text-[0.8rem] font-extrabold ${satb ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
            onClick={() => setSatb((v) => !v)}
            data-score-part="satb"
          >
            4부 (SATB) <span className="text-[0.62rem] font-bold opacity-90">혼성 합창단</span>
          </button>
        </div>
        <span className="text-[0.66rem] leading-relaxed text-muted" data-score-arrangement-desc>
          지금 편성: <b>1부 멜로디</b>
          {duet ? " + 2부 (S+A)" : ""}
          {satb ? " + 4부 (SATB)" : ""} · 2부는 여성 중창·작은 교회·듀엣용, 4부는 혼성 합창단용
        </span>
      </div>
      {duet || satb ? (
        <p role="note" className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem] leading-relaxed text-muted" data-score-arrangement-note>
          {SCORE_NOTICE.arrangement}
        </p>
      ) : null}


      {quota ? (
        <QuotaBar kind="score" value={{ left: quota.left, limit: quota.limit, used: quota.used, label: quota.label, unlimited: quota.unlimited, resetsAt: quota.resets_at }} />
      ) : null}

      <div className="flex flex-col gap-1 text-[0.78rem] font-semibold" data-score-lyrics-section>
        <span>
          ★ 가사 — ① 전체 가사 가져오기(필수) → ② 그 가사로 악보 만들기{" "}
          <span className="font-normal text-muted">(가사 붙여넣기 또는 파일(.txt / .lrc / .srt) · 가사 없이는 다음 단계로 넘어갈 수 없습니다)</span>
        </span>
        <FullLyricsImportBox
          trackId={trackId}
          lyrics={lyrics}
          state={lyricsImportState}
          maxLength={8000}
          textareaDataAttr="data-score-lyrics"
          fileDataAttr="data-score-lyrics-file"
          fileMsgDataAttr="data-score-lyrics-file-info"
          fileErrDataAttr="data-score-lyrics-file-err"
          fileMsg={lyricsFileMsg}
          fileErr={lyricsFileErr}
          placeholder="여기에 가사를 붙여넣으세요 (수노 앱 · 메모장 등 어디서 복사했든 OK · 또는 .txt · .lrc · .srt 파일 불러오기)"
          onLyricsChange={(v, replaced) => {
            setLyrics(v);
            if (replaced || lyricsImportState === "no_vocal") setLyricsImportState("idle");
            if (replaced) {
              setLyricsFileMsg("");
              setLyricsFileErr("");
            }
            // 가져온 가사를 직접 고치면 옛 타임코드(가져온 시각)는 더 이상 맞지 않으므로 버린다
            const dropTimed = timedLines.length > 0 && !timedLyricsMatchLyrics(timedLines, v);
            if (dropTimed) {
              setTimedLines([]);
              setTimedSource(null);
              setLyricsFileMsg("");
            }
          }}
          onLyricsFile={(f) => void onLyricsFileChange(f)}
          onNoVocal={() => setLyricsImportState("no_vocal")}
          onNoVocalCancel={() => setLyricsImportState("idle")}
          onImported={(text, lines) => {
            setLyrics(text.slice(0, 8000));
            setLyricsFileMsg("");
            setLyricsFileErr("");
            setLyricsImportState("done");
            // 가사 줄 시각이 있으면 타임코드로 함께 넘겨 엔진 가사 정렬에 반영한다
            const timed: TimedLyricLine[] = lines
              .filter((l) => typeof l.start === "number" && Number.isFinite(l.start))
              .map((l) => ({ start: l.start as number, end: typeof l.end === "number" ? l.end : (l.start as number) + 0.5, text: l.text }));
            setTimedLines(timed);
            setTimedSource(timed.length ? "file" : null);
            if (timed.length) saveSongTimedLyrics(trackId, timed, "file", { force: true });
          }}
        >
          <TimedSyncBadge lines={timedLines} source={timedSource} trackId={trackId} onClear={clearTimed} />
        </FullLyricsImportBox>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[0.78rem] font-semibold">
          곡의 빠르기
          <select className="score-ctl text-[0.76rem]" value={feel} onChange={(e) => setFeel(e.target.value)}>
            <option value="">자동</option>
            <option value="slow">느린 곡 (발라드)</option>
            <option value="fast">보통·빠른 곡</option>
          </select>
        </label>
      </div>

      {/* 선택 입력 — 더 정확하게 만들기 */}
      <details className="rounded-[10px] border border-line bg-surface px-2.5 py-2" data-score-more>
        <summary className="cursor-pointer text-[0.78rem] font-extrabold">➕ 더 정확하게 만들기 (선택) — 보컬 스템 · 빠르기(BPM) · 박자표 · 조성 · 수노 창법 정리</summary>
        <div className="mt-2 grid gap-2">
          <div className="grid gap-1 text-[0.76rem]">
            <span className="font-semibold">
              보컬 스템 직접 올리기 <span className="font-normal text-muted">(이미 목소리를 분리해 두셨다면 올려 주세요 · WAV/MP3 · 80MB 이하 · 올리면 목소리 재분리를 건너뜁니다)</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="btn-sub cursor-pointer px-2.5 py-1 text-[0.72rem]">
                🎤 보컬 스템 파일 고르기
                <input type="file" accept=".wav,.mp3,audio/wav,audio/mpeg" className="hidden" onChange={(e) => void onStemFileChange(e)} data-score-stem-file />
              </label>
              {stem?.status === "uploading" ? (
                <span className="text-[0.7rem] text-primary">
                  업로드 중… {stem.progress}% ({stem.name})
                </span>
              ) : null}
              {stem?.status === "done" ? (
                <>
                  <span className="text-[0.7rem] font-semibold text-good" data-score-stem-done>
                    ✅ {stem.name} 올림 — 악보 만들기 때 함께 씁니다
                  </span>
                  <button type="button" className="btn-sub px-2 py-0.5 text-[0.66rem]" onClick={() => setStem(null)}>
                    빼기
                  </button>
                </>
              ) : null}
              {stem?.status === "error" ? (
                <span className="text-[0.7rem] text-danger" role="alert">
                  {stem.msg}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <label className="flex items-center gap-1 text-[0.76rem] font-semibold">
              빠르기(BPM)
              <input
                className="score-ctl text-[0.76rem]"
                style={{ width: 64 }}
                inputMode="numeric"
                placeholder="자동"
                value={bpmStr}
                onChange={(e) => setBpmStr(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
                aria-label="빠르기 BPM"
                data-score-bpm
              />
              <span className="text-[0.64rem] font-normal text-muted">40~240 · 비우면 자동</span>
            </label>
            <label className="flex items-center gap-1 text-[0.76rem] font-semibold">
              박자표
              <select className="score-ctl text-[0.76rem]" value={meter} onChange={(e) => setMeter(e.target.value)} aria-label="박자표" data-score-meter>
                <option value="">자동</option>
                <option value="4/4">4/4</option>
                <option value="3/4">3/4</option>
                <option value="6/8">6/8 (3/4 묶음으로 적음)</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-[0.76rem] font-semibold">
              조성(Key)
              <select className="score-ctl text-[0.76rem]" value={keyHint} onChange={(e) => setKeyHint(e.target.value)} aria-label="조성" data-score-key>
                {KEY_OPTIONS.map((k) => (
                  <option key={k.value || "auto"} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-1">
            <span className="text-[0.76rem] font-semibold">
              수노 창법 정리 방식 <span className="font-normal text-muted">(같은 곡도 악보에 적히는 음표가 달라집니다)</span>
            </span>
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="수노 창법 정리 모드">
              {STYLE_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={styleMode === m}
                  className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${styleMode === m ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
                  onClick={() => setStyleMode(m)}
                  data-score-style={m}
                >
                  {STYLE_MODE_LABEL[m].name}
                </button>
              ))}
            </div>
            <span className="text-[0.66rem] leading-relaxed text-muted" data-score-style-desc>
              {STYLE_MODE_LABEL[styleMode].desc}
            </span>
          </div>
        </div>
      </details>

      <label className="flex items-start gap-1.5 text-[0.76rem]">
        <input type="checkbox" className="mt-0.5" checked={ok1} onChange={(e) => setOk1(e.target.checked)} /> 내가 권리를 가진 곡입니다.
      </label>
      <label className="flex items-start gap-1.5 text-[0.76rem]">
        <input type="checkbox" className="mt-0.5" checked={ok2} onChange={(e) => setOk2(e.target.checked)} /> 조금 틀릴 수 있는 초안이며, 완성된 뒤 직접 고쳐 저장할 수 있다는 점과 지원하지 않는 곡 안내를 읽었습니다.
      </label>

      <button
        type="button"
        className="btn w-full sm:w-auto"
        onClick={() => void submit()}
        disabled={busy || running || !ok1 || !ok2 || stem?.status === "uploading" || !lyricsGateDone}
        aria-disabled={!lyricsGateDone}
        data-score-submit
        data-lyrics-gate={lyricsGateDone ? "open" : "locked"}
      >
        {running ? "악보 만드는 중… (보통 2~6분 걸립니다)" : busy ? "접수 중…" : "악보 만들기"}
      </button>
      {!lyricsGateDone ? (
        <p role="note" className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem] font-semibold text-gold" data-score-lyrics-gate-reason>
          🔒 {FULL_LYRICS_GATE_REASON} 위 ① 가사 칸에 붙여넣거나 가사 파일로 올리면 이 버튼이 열립니다. (2줄 이상 · 공백 제외 20자 이상이면 확인됨)
        </p>
      ) : null}
      {err ? (
        <p role="alert" className="rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-danger" data-score-error>
          {err}
        </p>
      ) : null}

      {mine.length > 0 ? (
        <div className="grid gap-1.5">
          <div className="text-[0.76rem] font-extrabold">이 곡의 악보 ({mine.length})</div>
          {mine.map((j) => (
            <article key={j.id} className="rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[0.76rem]" data-score-job={j.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>{j.title}</strong>
                <span className="text-[0.68rem] text-muted">
                  {new Date(j.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" })}
                </span>
                {j.status === "queued" ? <span className="font-bold text-primary">만드는 중…</span> : null}
                {j.status === "failed" ? <span className="font-bold text-danger">{scoreErrMsg(j.error_code, quota)}</span> : null}
                {j.status === "done" ? (
                  <span className="font-bold text-good">
                    완성{j.charged ? "" : " (재생성 · 횟수 차감 없음)"}
                    {j.edited ? ` · 수정본 ${j.edited.revised}회차` : ""}
                  </span>
                ) : null}
              </div>
              {j.status === "done" ? (
                <>
                  <ScoreResultView
                    jobId={j.id}
                    title={j.title}
                    files={j.files}
                    streamFiles={j.streamFiles}
                    version={j.edited ? `${j.edited.revised}:${j.edited.updated_at}` : 0}
                    onEditWithOctave={j.has_score ? (sem) => void openEditor(j.id, sem) : undefined}
                    onRemake={scrollToMake}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {Object.entries(j.files).map(([k, u]) => (
                      <ScoreFileButton
                        key={k}
                        fileKey={k}
                        name={scoreFileName(j.title, k)}
                        url={u}
                        streamUrl={j.streamFiles?.[k]}
                        className="btn-sub px-2 py-1 text-[0.72rem]"
                      >
                        ⬇ {SCORE_FILE_LABEL[k] ?? k}
                      </ScoreFileButton>
                    ))}
                    {j.has_score ? (
                      <button
                        type="button"
                        className="btn-sub min-h-[46px] px-3 py-2 text-[0.82rem] font-extrabold"
                        onClick={() => void openEditor(j.id)}
                        disabled={loadingJob === j.id}
                        data-score-edit={j.id}
                      >
                        {loadingJob === j.id ? "불러오는 중…" : editor?.jobId === j.id ? "✏️ 편집기 열림" : "✏️ 악보 고치기"}
                      </button>
                    ) : null}
                  </div>
                  {j.warnings.length > 0 ? <p className="mt-1 text-[0.7rem] text-gold">확인할 점: {j.warnings.join(" ")}</p> : null}
                </>
              ) : null}
              {editor?.jobId === j.id ? (
                <ScoreEditor jobId={j.id} initial={editor.detail} initialTranspose={editor.transpose} key={`${j.id}:${editor.openedAt ?? 0}`} onClose={() => setEditor(null)} onChanged={onEditorChanged} onDirty={onDirty} />
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
