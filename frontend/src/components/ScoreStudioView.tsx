"use client";
/**
 * 🎼 /score — 악보 전용 화면 (초간단 3단계).
 *   ① 음원 올리기 (WAV·MP3 — 로그인하면 이미 올린 내 방 곡도 고를 수 있다)
 *   ② 부수 고르기 — 1부(멜로디) · 2부(S+A) · 4부(혼성 SATB)
 *   ③ 보컬 스템(필수) → 가사(필수) → 맨 아래 ⚙️ 고급 설정 (선택) 안에 빠르기(BPM) 접힘 → [악보 만들기]
 *     (2027-01-02 사용자 요청: '수노 프롬프트 · 곡 설명 붙여넣기' 칸 삭제 · BPM 은 접힘 1줄로만)
 * 비로그인: 화면 전체가 보이고 [악보 만들기]를 누를 때만 로그인 창(openLogin)을 연다.
 * 로그인: 서버 단일 출처(/api/score quota · /api/songs/upload 권리 서약·월 한도)가 자동으로 한도를 적용한다.
 * 새 음원은 기존 /api/songs/upload → /api/score 경로를 그대로 쓴다(정책 우회 없음).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { QuotaBar } from "@/components/QuotaBar";
import { SongHub, WorkflowSteps } from "@/components/SongHub";
import {
  clearSongTimedLyrics,
  loadSongLyrics,
  loadSongTimedLyrics,
  saveSongLyrics,
  saveSongTimedLyrics,
  timedLyricsMatchLyrics,
  type TimedLyricsSource,
} from "@/lib/lyrics-memory";
import ScoreEditor from "@/components/ScoreEditor";
import ScoreResultView, { ScoreFileButton } from "@/components/ScoreResultView";
import { TimedSyncBadge } from "@/components/TimedSyncBadge";
import { FullLyricsImportBox } from "@/components/FullLyricsImport";
import { ScoreNotice, scoreErrMsg } from "@/components/ScorePanel";
import { DropZone } from "@/components/studio/StudioParts";
import VocalStemBox, { type VocalStemState } from "@/components/VocalStemBox";
import { RightsConfirmBox } from "@/components/RightsConfirmBox";
import { RightsTrafficLight } from "@/components/RightsTrafficLight";
import {
  buildRightsPayload,
  initialRightsAnswers,
  initialRightsConsent,
  validateRightsAnswers,
  type RightsAnswers,
  type RightsConsent,
} from "@/lib/rights-confirm";
import BpmAutoFields from "@/components/BpmAutoFields";
import { useBpmAutoFill } from "@/components/useBpmAutoFill";
import { estimateBpmFromFile } from "@/lib/score/bpm-audio";
import { VOCAL_STEM_GATE_DONE_HINT, VOCAL_STEM_GATE_NOTICE } from "@/lib/score/vocal-stem-guide";
import { useSurveyGate } from "@/components/useSurveyGate";
import { apiFetch, errorMessage, putToSignedUrl } from "@/lib/client-api";
import { ensureWavFile } from "@/lib/audio-wav";
import { lyricsGateStatus, type LyricsImportState } from "@/lib/score/lyrics-gate";
import {
  SCORE_FILE_LABEL,
  scoreFetch,
  scoreFileName,
  type ScoreDetailResponse,
  type ScoreEdited,
  type ScoreListResponse,
  type ScoreQuota,
} from "@/lib/score/client";
import {
  LYRICS_FILE_MAX_BYTES,
  lyricsFileKind,
  parseLyricsFile,
  type TimedLyricLine,
} from "@/lib/score/lyrics-file";
import { GENRES, type Song } from "@/lib/types";

type Part = "solo" | "duet" | "satb";

const PARTS: { id: Part; big: string; name: string; desc: string }[] = [
  { id: "solo", big: "1부", name: "멜로디", desc: "원곡 멜로디 한 줄" },
  { id: "duet", big: "2부", name: "S + A", desc: "소프라노 + 알토" },
  { id: "satb", big: "4부", name: "혼성 SATB", desc: "소프라노·알토·테너·베이스" },
];

type Job = ScoreListResponse["jobs"][number];

interface SongsResponse {
  songs: { song: Song; stages: unknown[] }[];
  demo: boolean;
}

const DURATION_TEXT = (sec: number | null | undefined) => {
  if (!sec || !Number.isFinite(sec)) return "";
  const s = Math.round(sec);
  return ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function ScoreStudioView() {
  const { user, demo, openLogin } = useSession();

  const [part, setPart] = useState<Part>("solo");
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState("");
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [genre, setGenre] = useState<string>("그 외");

  const [songs, setSongs] = useState<Song[]>([]);
  const [songsDemo, setSongsDemo] = useState(false);
  const [songId, setSongId] = useState("");

  const [lyrics, setLyrics] = useState("");
  const [timedLines, setTimedLines] = useState<TimedLyricLine[]>([]);
  /** 지금 timedLines 의 출처 — "lyricsync"(영상에서 맞춘 싱크) | "file"(가사 파일·가져오기 타임코드) */
  const [timedSource, setTimedSource] = useState<TimedLyricsSource | null>(null);
  const [lyricsFileMsg, setLyricsFileMsg] = useState("");
  const [lyricsFileErr, setLyricsFileErr] = useState("");
  const [lyricsImportState, setLyricsImportState] = useState<LyricsImportState>("idle");

  /* 🎵 BPM 자동 채우기 2종 — 도우미 초안 (useBpmAutoFill) + 음원 예상 BPM (아래 추정). 직접 입력은 맨 아래 ⚙️ 고급 설정 (선택) 접힘 안 */
  const bpmAuto = useBpmAutoFill(user?.id ?? null);
  const [bpmEst, setBpmEst] = useState<"" | "working" | "done" | "none">("");
  const [audioGuess, setAudioGuess] = useState<number | null>(null);
  const estSeqRef = useRef(0);
  /* 🎤 수노 보컬 스템(필수) — 올리면 악보 서버가 목소리 재분리를 건너뛰고 그 스템으로 음정·가사를 잡는다 */
  const [stem, setStem] = useState<VocalStemState | null>(null);
  const [stemSkip, setStemSkip] = useState(false);
  /* 곡을 바꿀 때마다 올리는 상자(VocalStemBox)를 새로 만들어, 앞 곡의 스템·업로드·체크가 남지 않게 한다 */
  const [songSeq, setSongSeq] = useState(0);
  /* 이 화면에 곡(파일·내 방 곡)이 한 번이라도 올라온 적이 있는지 — 파일이 빠진(null) 뒤 새 파일을 골라도 앞 곡 입력을 비우기 위해 */
  const hadSongRef = useRef(false);

  /* 🔐 권리·AI 활용 확인 (2027-01-02 개편) — 악보용 새 음원 업로드에도 같은 문항을 적용한다 */
  const [rightsAnswers, setRightsAnswers] = useState<RightsAnswers>(() => initialRightsAnswers());
  const [rightsConsent, setRightsConsent] = useState<RightsConsent>(() => initialRightsConsent());
  const [busy, setBusy] = useState(false);
  const [busyMsg, setBusyMsg] = useState("");
  const [err, setErr] = useState("");
  const [errCode, setErrCode] = useState("");

  const [quota, setQuota] = useState<ScoreQuota | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [running, setRunning] = useState(false);
  const [activeTrack, setActiveTrack] = useState<{ id: string; title: string } | null>(null);
  const [editor, setEditor] = useState<{ jobId: string; detail: ScoreDetailResponse; transpose?: number; openedAt?: number } | null>(null);
  const [loadingJob, setLoadingJob] = useState<string | null>(null);
  const editorDirty = useRef(false);
  const lyricsSongRef = useRef<string>("");
  const initialSongRef = useRef(false);
  /* 음원을 고르기 전에 먼저 적은 가사 — 처음 고른 곡의 가사로 남긴다 */
  const keepTypedRef = useRef(false);

  const lyricsGate = lyricsGateStatus(lyrics, lyricsImportState);
  const lyricsGateDone = lyricsGate.done;
  /** 🎤 보컬 스템(필수) 게이트 — 스템을 올렸거나 「보컬 스템 없이 진행」을 체크하면 열린다 */
  const stemGateOpen = stem?.status === "done" || stemSkip;
  const selectedSong = songs.find((s) => s.id === songId) ?? null;
  const currentTrackId = songId || activeTrack?.id || "";

  const loadTrack = useCallback(async (id: string) => {
    const r = await scoreFetch<ScoreListResponse>(`/api/score?track=${encodeURIComponent(id)}`);
    if (r.ok && r.data) {
      setQuota(r.data.quota);
      setJobs(r.data.jobs ?? []);
      setRunning(Boolean(r.data.running));
    }
  }, []);

  /* 로그인하면 내 방 곡 목록 + 이번 달 악보 한도를 불러온다 */
  useEffect(() => {
    if (!user) {
      setSongs([]);
      setSongsDemo(false);
      setSongId("");
      setQuota(null);
      setJobs([]);
      setRunning(false);
      setActiveTrack(null);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const res = await apiFetch<SongsResponse>("/api/songs");
        if (!alive) return;
        const list = (res.songs ?? []).map((x) => x.song).filter((s) => s.status !== "draft");
        setSongs(list);
        setSongsDemo(Boolean(res.demo));
      } catch {
        if (alive) setSongs([]);
      }
      const q = await scoreFetch<ScoreListResponse>("/api/score");
      if (alive && q.ok && q.data) {
        setQuota(q.data.quota);
        // 만드는 중에 화면을 나갔다 와도 진행 상황을 이어서 보여 준다
        const cur = q.data.jobs?.find((j) => j.status === "queued");
        const wanted = new URLSearchParams(window.location.search).get("songId") || "";
        if (cur && (!wanted || wanted === cur.track_key)) {
          setActiveTrack({ id: cur.track_key, title: cur.title });
          setJobs(q.data.jobs.filter((j) => j.track_key === cur.track_key));
          setRunning(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [user]);

  /* 만드는 중 → 완성으로 바뀐 순간: 결과 카드로 부드럽게 내려가 그 자리에서 완성된 악보를 바로 보여 준다 */
  const prevStatusRef = useRef<Record<string, Job["status"]>>({});
  const revealedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const prev = prevStatusRef.current;
    let justDone: Job | null = null;
    for (const j of jobs) {
      if (j.status === "done" && prev[j.id] === "queued" && !revealedRef.current.has(j.id)) justDone = j;
    }
    const next: Record<string, Job["status"]> = {};
    for (const j of jobs) next[j.id] = j.status;
    prevStatusRef.current = next;
    if (!justDone) return;
    const doneId = justDone.id;
    revealedRef.current.add(doneId);
    const scrollToResult = (tries = 0) => {
      const el = document.querySelector(`[data-score-job="${doneId}"]`) as HTMLElement | null;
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
  }, [jobs]);

  useEffect(() => {
    if (!user || !activeTrack || !running) return;
    const t = setInterval(() => void loadTrack(activeTrack.id), 8000);
    return () => clearInterval(t);
  }, [user, activeTrack, running, loadTrack]);

  /* 🎤 가사 1회 입력 재사용 — 곡을 바꾸면 그 곡의 저장 가사를 불러오고(없으면 빈 칸), 입력한 가사는 그 곡에 저장한다 */
  useEffect(() => {
    if (!songId || !songs.some((s) => s.id === songId)) return;
    if (lyricsSongRef.current === songId) return;
    lyricsSongRef.current = songId;
    const saved = loadSongLyrics(songId);
    const keepTyped = keepTypedRef.current;
    keepTypedRef.current = false;
    if (!saved && keepTyped) {
      saveSongLyrics(songId, lyrics, lyricsImportState);
      return;
    }
    setLyrics(saved?.lyrics ?? "");
    setLyricsImportState(saved?.state ?? "idle");
    // 앞 곡의 타임코드가 이 곡의 가사와 섞이지 않게 항상 비운다
    setTimedLines([]);
    setTimedSource(null);
    setLyricsFileMsg("");
    setLyricsFileErr("");
    // 🎼 영상에서 맞춘 싱크(또는 가사 파일 타임코드)가 같은 곡에 저장돼 있고 글자가 맞으면 자동으로 연결한다
    const linked = loadSongTimedLyrics(songId);
    if (linked && timedLyricsMatchLyrics(linked.timedLines, saved?.lyrics ?? "")) {
      setTimedLines(linked.timedLines);
      setTimedSource(linked.source);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, songs]);
  useEffect(() => {
    if (!lyricsSongRef.current) return;
    saveSongLyrics(lyricsSongRef.current, lyrics, lyricsImportState);
  }, [lyrics, lyricsImportState]);

  /* /score?songId=… — 한 번 올린 내 방 곡을 골라 바로 이어서 악보를 만든다(재업로드 0회) */
  useEffect(() => {
    if (initialSongRef.current || !user || songs.length === 0) return;
    const sid = new URLSearchParams(window.location.search).get("songId") || "";
    initialSongRef.current = true;
    if (sid && songs.some((s) => s.id === sid)) pickSong(sid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, songs]);

  function pickSong(id: string) {
    // 다른 곡을 고르면(또는 '— 곡을 고르세요 —' 로 비우면) 앞 곡의 스템·BPM·체크를 비운다.
    // 곡·파일 없이 스템만 먼저 올려 둔 상태에서 첫 곡을 고를 때는 그 스템을 지키고, 이미 곡이 있던 경우에만 비운다.
    if (id !== songId) {
      if (hadSongRef.current || songId || file || activeTrack) resetSongInputs();
      if (id) hadSongRef.current = true;
    }
    setSongId(id);
    setErr("");
    setErrCode("");
    if (!id) {
      setActiveTrack(null);
      setJobs([]);
      setRunning(false);
      lyricsSongRef.current = "";
      setLyrics("");
      setLyricsImportState("idle");
      setTimedLines([]);
      setTimedSource(null);
      return;
    }
    const s = songs.find((x) => x.id === id);
    if (!s) return;
    keepTypedRef.current = !songId && !file && (lyrics.trim().length > 0 || lyricsImportState === "no_vocal");
    setFile(null);
    setFileErr("");
    setActiveTrack({ id: s.id, title: s.title });
    void loadTrack(s.id);
  }

  /** 곡을 바꿀 때 이 곡에 딸린 입력(보컬 스템·스킵 체크·BPM·예상 BPM)을 모두 비운다 */
  function resetSongInputs() {
    estSeqRef.current++;
    setBpmEst("");
    setAudioGuess(null);
    setStem(null);
    setStemSkip(false);
    setSongSeq((n) => n + 1);
    bpmAuto.resetForNewSong();
    hadSongRef.current = false;
    /* 곡이 바뀌면 앞 곡의 권리·AI 활용 확인 답과 동의도 비운다(앞 곡 답이 새 곡에 남지 않게) */
    setRightsAnswers(initialRightsAnswers());
    setRightsConsent(initialRightsConsent());
  }

  /** 🎧 음원 파일에서 예상 BPM 추정(Web Audio) — 직접 넣은 값이 있으면 덮지 않는다 */
  async function runBpmEstimate(f: File) {
    const seq = ++estSeqRef.current;
    setBpmEst("working");
    setAudioGuess(null);
    const bpm = await estimateBpmFromFile(f).catch(() => null);
    if (seq !== estSeqRef.current) return;
    if (bpm === null) {
      setBpmEst("none");
      return;
    }
    setAudioGuess(bpm);
    setBpmEst("done");
    bpmAuto.applyAudioEstimate(bpm);
  }

  function pickFile(f: File | null) {
    setFileErr("");
    setErr("");
    setErrCode("");
    // 이미 다른 곡(내 방 곡·앞 파일 — 파일이 빠진 뒤라도)이 있던 상태에서 새 음원을 고르면 앞 곡의 스템·BPM·체크를 먼저 비운다
    if (f) {
      if (hadSongRef.current || songId || file || activeTrack) resetSongInputs();
      hadSongRef.current = true;
    }
    setFile(f);
    if (f) {
      // 도우미 최근 초안이 있고 BPM 칸이 비어 있으면 새 음원에 한해 자동으로 넣는다
      bpmAuto.applyHelperIfEmpty();
      void runBpmEstimate(f);
      setSongId("");
      setActiveTrack(null);
      setJobs([]);
      setRunning(false);
      /* 새 파일 = 다른 곡 — 앞 곡의 가사가 섞이지 않게 비운다. 단, 아직 곡이 없을 때 먼저 적은 가사는 남긴다 */
      lyricsSongRef.current = "";
      if (songId || file) {
        setLyrics("");
        setLyricsImportState("idle");
        setTimedLines([]);
        setTimedSource(null);
        setLyricsFileMsg("");
        setLyricsFileErr("");
      }
      if (!titleTouched || !title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""));
    } else {
      estSeqRef.current++;
      setBpmEst("");
      setAudioGuess(null);
    }
  }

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
      setLyricsImportState("idle");
      // 가사 파일에서 읽은 타임코드는 곡에 저장해 두고(파일 우선), 영상 싱크가 있어도 이 파일 타임코드를 쓴다
      if (res.timed.length && currentTrackId) saveSongTimedLyrics(currentTrackId, res.timed, "file", { force: true });
      setLyricsFileMsg(
        `${f.name} 읽음 · ${res.encoding === "euc-kr" ? "CP949(EUC-KR)" : "UTF-8"}${res.timed.length ? ` · 타임코드 ${res.timed.length}줄` : ""}`,
      );
    } catch {
      setLyricsFileErr("가사 파일을 읽지 못했습니다. 파일을 확인해 주세요.");
    }
  }

  /** 연결된 싱크 타임코드 해제 — 이 곡의 저장 타임코드도 지우고, 같은 타임코드는 다시 자동으로 붙지 않게 기억한다 */
  function clearTimed() {
    const prev = timedLines;
    setTimedLines([]);
    setTimedSource(null);
    setLyricsFileMsg("");
    if (currentTrackId) clearSongTimedLyrics(currentTrackId, prev);
  }

  /** 🔁 다시 만들기 — 같은 곡·가사·싱크 타임코드를 그대로 두고 ③ 가사 넣기·악보 만들기 칸으로 올라간다 */
  function scrollToMake() {
    const el = document.querySelector('[data-score-step="3"]') as HTMLElement | null;
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const leaveEditor = () => {
    if (editorDirty.current && !window.confirm("저장하지 않은 악보 변경이 있습니다. 버리고 나갈까요?")) return false;
    editorDirty.current = false;
    setEditor(null);
    return true;
  };
  const onDirty = useCallback((d: boolean) => {
    editorDirty.current = d;
  }, []);

  async function openEditor(jobId: string, initialTranspose?: number) {
    // 이미 같은 악보의 편집기가 열려 있고 옥타브 반영 요청도 아니면 그대로 둔다
    if (editor?.jobId === jobId && initialTranspose === undefined) return;
    if (editor && !leaveEditor()) return;
    setLoadingJob(jobId);
    setErr("");
    const r = await scoreFetch<ScoreDetailResponse>(`/api/score/${jobId}`);
    if (!r.ok || !r.data) {
      setErr(scoreErrMsg("server", quota));
      setErrCode("server");
    } else setEditor({ jobId, detail: r.data, transpose: initialTranspose, openedAt: Date.now() });
    setLoadingJob(null);
  }

  function onEditorChanged(files: Record<string, string>, edited: ScoreEdited | null, streamFiles?: Record<string, string>) {
    setJobs((prev) => prev.map((j) => (j.id === editor?.jobId ? { ...j, files, edited, streamFiles: streamFiles ?? j.streamFiles } : j)));
  }

  const { catchSurvey, surveyModal } = useSurveyGate(() => void makeScore());

  function onMakeClick() {
    if (!user) {
      openLogin("로그인하면 무료로 악보를 만들어 볼 수 있어요");
      return;
    }
    void makeScore();
  }

  async function makeScore() {
    setErr("");
    setErrCode("");
    if (busy || running) return;
    if (!file && !songId) {
      setErr("① 먼저 음원을 올리거나 내 방에 올린 곡을 골라 주세요.");
      return;
    }
    if (!lyricsGateDone) {
      setErr("③ 가사를 먼저 넣어 주세요 — 2줄·20자 이상이면 확인됩니다. (연주곡은 '연주곡 / 가사 없음' 선택)");
      return;
    }
    if (bpmAuto.bpmStr && bpmAuto.bpm === null) {
      setErr("빠르기(BPM)는 40~240 사이 숫자로 넣어 주시거나 비워 주세요(비우면 자동).");
      return;
    }
    if (stem?.status === "uploading") {
      setErr("보컬 스템을 올리는 중입니다. 끝난 뒤 다시 눌러 주세요.");
      return;
    }
    if (stem?.status !== "done" && !stemSkip) {
      setErr(VOCAL_STEM_GATE_NOTICE);
      return;
    }
    const rightsError = validateRightsAnswers(rightsAnswers, rightsConsent, "score");
    if (rightsError) {
      setErr(rightsError);
      return;
    }
    setBusy(true);
    try {
      let trackId = songId;
      let trackTitle = selectedSong?.title ?? title.trim();

      /* ① 새 음원 → /api/songs/upload 로 곡 등록(악보 전용 · 심사 접수 안 함 · 월 한도·WAV 검증 그대로) */
      if (file) {
        // 곡을 올리기 전에 악보를 만들 수 있는지 먼저 확인한다 — 안 되는데 올리면 업로드 횟수만 줄어든다.
        setBusyMsg("이번 달 한도 확인 중…");
        const pre = await scoreFetch<ScoreListResponse>("/api/score");
        const blocked = !pre.ok || !pre.data
          ? "server"
          : pre.data.running
            ? "already_running"
            : !pre.data.quota.unlimited && (pre.data.quota.left ?? 0) <= 0
              ? "no_quota"
              : "";
        if (pre.data?.quota) setQuota(pre.data.quota);
        if (blocked) {
          setErrCode(blocked);
          setErr(scoreErrMsg(blocked, pre.data?.quota ?? quota));
          return;
        }
        setBusyMsg("음원 준비 중…");
        const wav = await ensureWavFile(file);
        if (wav.size > 120 * 1024 * 1024) {
          setErrCode("too_big");
          setErr(scoreErrMsg("too_big", quota));
          return;
        }
        const finalTitle = (title.trim() || wav.name.replace(/\.[^.]+$/, "") || "내 곡").slice(0, 120);
        setBusyMsg("음원 올리는 중…");
        const init = await apiFetch<{
          songId: string;
          uploadUrl: string | null;
          key: string;
          demo: boolean;
          message?: string;
        }>("/api/songs/upload", {
          method: "POST",
          body: JSON.stringify({
            title: finalTitle,
            genre,
            filename: wav.name,
            fileSizeBytes: wav.size,
            // 악보 전용 — 서버가 심사에 접수하지 않는다(purpose: score). 권리·AI 활용 확인은 새 문항(v2)으로 보낸다.
            purpose: "score",
            rights: buildRightsPayload(rightsAnswers, rightsConsent),
          }),
        });
        if (init.demo) {
          throw new Error("체험 모드에서는 실제 악보 만들기를 쓸 수 없어요. 실제 계정으로 로그인해 주세요.");
        }
        if (init.uploadUrl) {
          await putToSignedUrl(init.uploadUrl, wav, (p) => setBusyMsg(`음원 올리는 중… ${p}%`));
        }
        setBusyMsg("곡 등록 중…");
        const done = await apiFetch<{ song: Song; demo: boolean }>("/api/songs/upload", {
          method: "PUT",
          body: JSON.stringify({ songId: init.songId, title: finalTitle, genre }),
        });
        trackId = init.songId;
        trackTitle = finalTitle;
        /* 방금 넣은 가사를 새 곡 번호에 저장 — 영상으로 넘어가도 다시 붙여넣지 않는다 */
        saveSongLyrics(init.songId, lyrics, lyricsImportState);
        lyricsSongRef.current = init.songId;
        if (timedLines.length) saveSongTimedLyrics(init.songId, timedLines, timedSource ?? "file", { force: true });
        setSongs((prev) => [done.song, ...prev.filter((s) => s.id !== done.song.id)]);
        setSongId(init.songId);
        setFile(null);
        setActiveTrack({ id: init.songId, title: finalTitle });
      }

      /* ② 악보 접수 — 서버가 횟수 차감·한도·동의를 원자적으로 검사한다 */
      setBusyMsg("악보 접수 중…");
      const res = await scoreFetch<{ ok?: boolean; code?: string; job_id?: string; charged?: boolean; quota?: ScoreQuota }>(
        "/api/score",
        {
          method: "POST",
          body: JSON.stringify({
            trackId,
            title: trackTitle,
            lyrics,
            satb: part === "satb",
            duet: part === "duet",
            consent: true,
            ...(timedLines.length ? { lyricsTimed: timedLines } : {}),
            ...(bpmAuto.bpm !== null ? { bpm: bpmAuto.bpm } : {}),
            ...(stem?.status === "done" ? { vocalStemKey: stem.key } : {}),
          }),
        },
      );
      if (!res.ok || !res.data?.ok) {
        const code = res.data?.code ?? "server";
        setErrCode(code);
        setErr(scoreErrMsg(code, res.data?.quota ?? quota));
        if (res.data?.quota) setQuota(res.data.quota);
      } else {
        if (res.data.quota) setQuota(res.data.quota);
        setActiveTrack({ id: trackId, title: trackTitle || "내 곡" });
        setRunning(true);
        await loadTrack(trackId);
      }
    } catch (e) {
      if (!catchSurvey(e)) setErr(errorMessage(e));
    } finally {
      setBusy(false);
      setBusyMsg("");
    }
  }

  const mainFiles = (j: Job) =>
    Object.entries(j.files).filter(([k]) => ["melody_pdf", "duet_pdf", "satb_pdf", "verify_mp3"].includes(k));
  const otherFiles = (j: Job) =>
    Object.entries(j.files).filter(([k]) => !["melody_pdf", "duet_pdf", "satb_pdf", "verify_mp3"].includes(k));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3" data-score-studio>
      {/* ───────── 헤더 + 한 줄 한도 게이지 ───────── */}
      <header className="flex flex-col gap-2">
        <div>
          <h1 className="text-[1.35rem] font-black leading-tight tracking-tight sm:text-[1.6rem]">🎼 악보 만들기</h1>
          <p className="mt-0.5 text-[0.8rem] leading-snug text-muted">음원을 올리고 1·2·4부 악보를 만드세요. 전 회원 무료.</p>
        </div>
        <QuotaBar
          kind="score"
          value={quota ? { left: quota.left, limit: quota.limit, used: quota.used, label: quota.label, unlimited: quota.unlimited, resetsAt: quota.resets_at } : undefined}
        />
      </header>

      {/* ───────── 한 번 올리면 세 가지 + 1→2→3 흐름 ───────── */}
      <WorkflowSteps />
      <SongHub
        songId={songId || activeTrack?.id || undefined}
        title={selectedSong?.title ?? activeTrack?.title}
        active="score"
        compact
      />

      {/* ───────── ① 음원 올리기 ───────── */}
      <section className="card p-3 sm:p-4" data-score-step="1">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[0.72rem] font-black text-white">1</span>
          <h2 className="text-[0.95rem] font-black">음원 올리기</h2>
          <span className="ml-auto text-[0.66rem] font-semibold text-muted">WAV · MP3</span>
        </div>
        <div className="mt-2">
          <DropZone
            file={file}
            onPick={(f) => pickFile(f)}
            onReject={(m) => {
              setFileErr(m);
            }}
            title="음원을 눌러서 올리기 (또는 끌어다 놓기)"
            sub="보컬곡 1곡 → 1·2·4부 악보 · L/R 검산 음원"
            cta="📁 음원 고르기"
            accept=".wav,.mp3,audio/wav,audio/mpeg"
            compact
          />
        </div>
        {fileErr ? (
          <p role="alert" className="mt-1.5 text-[0.72rem] font-semibold text-danger">
            {fileErr}
          </p>
        ) : null}

        {file ? (
          <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_auto]">
            <label className="flex flex-col gap-0.5 text-[0.68rem] font-bold text-muted">
              곡 제목
              <input
                className="field text-[0.8rem]"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
                maxLength={120}
                placeholder="파일 이름으로 자동 입력됨"
                data-score-title
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[0.68rem] font-bold text-muted">
              장르
              <select className="field text-[0.8rem]" value={genre} onChange={(e) => setGenre(e.target.value)} data-score-genre>
                {GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        {user && songs.length > 0 ? (
          <div className="mt-2 flex items-center gap-2">
            <span className="shrink-0 text-[0.7rem] font-bold text-muted">또는 내 방 곡</span>
            <select
              className="field min-w-0 flex-1 text-[0.78rem]"
              value={songId}
              onChange={(e) => pickSong(e.target.value)}
              aria-label="내 방에 올린 곡 고르기"
              data-score-song-select
            >
              <option value="">— 곡을 고르세요 —</option>
              {songs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                  {DURATION_TEXT(s.durationSec)}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {!user ? (
          <p className="mt-1.5 text-[0.7rem] text-muted">예시: 보컬곡 1곡 → 1·2·4부 PDF · 검산 음원 · MIDI</p>
        ) : songsDemo ? (
          <p className="mt-1.5 text-[0.68rem] text-muted">체험 모드 곡은 실제 악보로 만들 수 없습니다.</p>
        ) : null}
      </section>

      {/* ───────── ② 부수 고르기 ───────── */}
      <section className="card p-3 sm:p-4" data-score-step="2">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[0.72rem] font-black text-white">2</span>
          <h2 className="text-[0.95rem] font-black">부수 고르기</h2>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="악보 부수">
          {PARTS.map((p) => {
            const on = part === p.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`flex min-h-[78px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 px-1.5 py-2 text-center transition ${
                  on ? "border-primary bg-primary-soft shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_16%,transparent)]" : "border-line bg-surface2 hover:border-primary/50"
                }`}
                onClick={() => setPart(p.id)}
                disabled={busy}
                data-score-part-choice={p.id}
              >
                <b className={`text-[1.02rem] font-black leading-none ${on ? "text-primary" : ""}`}>{p.big}</b>
                <span className="text-[0.76rem] font-extrabold leading-tight">{p.name}</span>
                <small className="text-[0.6rem] leading-tight text-muted">{p.desc}</small>
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[0.66rem] text-muted">2부·4부 악보에는 1부 멜로디도 함께 들어 있어요.</p>
      </section>

      {/* ───────── ③ 보컬 스템 → 가사 → (맨 아래 접힘) 고급 설정 · 악보 만들기 ───────── */}
      <section className="card p-3 sm:p-4" data-score-step="3">
        <div className="flex items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[0.72rem] font-black text-white">3</span>
          <h2 className="text-[0.95rem] font-black">보컬 스템 · 가사</h2>
          <span className="ml-auto text-[0.66rem] font-semibold text-muted">가사 2줄 · 20자 이상</span>
        </div>

        {/* 🎤 수노 보컬 스템 — 맨 앞 · 필수 (접힘 안에 숨기지 않는다) */}
        <VocalStemBox key={songSeq} value={stem} onChange={setStem} skip={stemSkip} onSkipChange={setStemSkip} idPrefix="score-studio" />

        <div className="mt-2">
          <FullLyricsImportBox
            trackId={currentTrackId || "new"}
            allowAi={Boolean(currentTrackId)}
            lyrics={lyrics}
            state={lyricsImportState}
            maxLength={8000}
            textareaDataAttr="data-score-lyrics"
            fileDataAttr="data-score-lyrics-file"
            fileMsgDataAttr="data-score-lyrics-file-info"
            fileErrDataAttr="data-score-lyrics-file-err"
            fileMsg={lyricsFileMsg}
            fileErr={lyricsFileErr}
            placeholder="여기에 가사를 붙여넣으세요 (수노 앱 · 메모장 등 어디서 복사했든 OK · 또는 .txt · .lrc · .srt 파일)"
            onLyricsChange={(v, replaced) => {
              setLyrics(v);
              if (replaced || lyricsImportState === "no_vocal") setLyricsImportState("idle");
              if (replaced) {
                setLyricsFileMsg("");
                setLyricsFileErr("");
              }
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
              const timed: TimedLyricLine[] = lines
                .filter((l) => typeof l.start === "number" && Number.isFinite(l.start))
                .map((l) => ({ start: l.start as number, end: typeof l.end === "number" ? l.end : (l.start as number) + 0.5, text: l.text }));
              setTimedLines(timed);
              setTimedSource(timed.length ? "file" : null);
              if (timed.length && currentTrackId) saveSongTimedLyrics(currentTrackId, timed, "file", { force: true });
            }}
          >
            <TimedSyncBadge lines={timedLines} source={timedSource} trackId={currentTrackId} onClear={clearTimed} />
          </FullLyricsImportBox>
        </div>

        {/* ⚙️ 고급 설정 (선택) — 빠르기(BPM) 직접 입력 · 기본 닫힘 (평소에는 자동 BPM 그대로) */}
        <BpmAutoFields auto={bpmAuto} estimate={bpmEst} audioGuess={audioGuess} idPrefix="score-studio" />

        <div className="mt-2" data-score-consent>
          <RightsConfirmBox
            answers={rightsAnswers}
            onChange={setRightsAnswers}
            consent={rightsConsent}
            onConsentChange={setRightsConsent}
            purpose="score"
          />
        </div>
        <p className="mt-1 text-[0.68rem] leading-snug text-muted" data-score-draft-note>
          🎼 악보는 AI가 만든 초안이라 조금 틀릴 수 있어요 — 완성된 뒤 직접 고쳐 저장할 수 있고, 허위 서약 시에는 책임이 본인에게 있습니다.
        </p>
        {file ? (
          <p className="mt-1 text-[0.68rem] leading-snug text-muted" data-score-upload-note>
            새 음원은 내 방에 저장되고 이번 달 업로드 1곡으로도 계산돼요. 심사·차트에는 올라가지 않아요.
          </p>
        ) : null}

        {/* 🚦 권리 신호등 — 악보 만들기(업로드·저장) 버튼 바로 위: 답을 고르는 즉시 초록·노랑·빨강과 할 일 한 줄을 보여 준다 */}
        <div className="mt-2" data-score-rights-light>
          <RightsTrafficLight answers={rightsAnswers} consent={rightsConsent} purpose="score" />
        </div>

        {user ? (
          <>
            <button
              type="button"
              className="btn btn-lg btn-block mt-2"
              onClick={onMakeClick}
              disabled={busy || running || !lyricsGateDone || stem?.status === "uploading" || !stemGateOpen}
              data-score-make
              data-lyrics-gate={lyricsGateDone ? "open" : "locked"}
              data-stem-gate={stemGateOpen ? "open" : "locked"}
            >
              {running ? "악보 만드는 중… (2~6분)" : busy ? busyMsg || "처리 중…" : `🎼 ${PARTS.find((p) => p.id === part)?.big} 악보 만들기`}
            </button>
            {!lyricsGateDone ? (
              <p className="mt-1.5 text-center text-[0.7rem] text-muted" data-score-lyrics-gate-reason>
                ③ 가사를 넣으면 [악보 만들기] 버튼이 열려요.
              </p>
            ) : null}
            {lyricsGateDone && !stemGateOpen ? (
              <p role="note" className="mt-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem] font-semibold leading-relaxed text-gold" data-score-stem-gate-reason>
                🔒 {VOCAL_STEM_GATE_NOTICE} {VOCAL_STEM_GATE_DONE_HINT}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <button type="button" className="btn btn-lg btn-block mt-2" onClick={onMakeClick} data-score-make data-login-cta>
              🔑 로그인하고 악보 만들기
            </button>
            <p className="mt-1.5 text-center text-[0.72rem] text-muted">로그인하면 무료로 악보를 만들어 볼 수 있어요</p>
          </>
        )}

        {busy && busyMsg ? (
          <p role="status" className="mt-1.5 text-center text-[0.72rem] font-bold text-primary">
            {busyMsg}
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="mt-2 rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.74rem] font-semibold text-danger" data-score-error>
            {err}{" "}
            {(errCode === "no_quota" || /한도|quota/i.test(err)) ? (
              <Link href="/pricing" className="underline">
                요금제 보기 →
              </Link>
            ) : null}
          </p>
        ) : null}
      </section>

      {/* ───────── 만든 악보 (작업이 있을 때만) ───────── */}
      {user && activeTrack && jobs.length > 0 ? (
        <section className="card p-3 sm:p-4" data-score-jobs data-score-jobs-track={activeTrack.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[0.95rem] font-black">🎼 {activeTrack.title || "내 곡"} 악보</h2>
            <span className="text-[0.68rem] font-semibold text-muted">{running ? "만드는 중… 보통 2~6분" : `${jobs.length}개`}</span>
          </div>
          <div className="mt-2 grid gap-2">
            {jobs.map((j) => (
              <article key={j.id} className="rounded-2xl border border-line bg-surface2 p-3 text-[0.78rem]" data-score-job={j.id}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="text-[0.84rem]">{j.title}</strong>
                  <span className="text-[0.66rem] text-muted">
                    {new Date(j.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" })}
                  </span>
                  {j.status === "queued" ? <span className="font-bold text-primary">만드는 중…</span> : null}
                  {j.status === "failed" ? <span className="font-bold text-danger">{scoreErrMsg(j.error_code, quota)}</span> : null}
                  {j.status === "done" ? (
                    <span className="font-bold text-good">
                      완성{j.charged ? "" : " (횟수 차감 없음)"}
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
                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                      {mainFiles(j).map(([k, u]) => (
                        <ScoreFileButton
                          key={k}
                          fileKey={k}
                          name={scoreFileName(j.title, k)}
                          url={u}
                          streamUrl={j.streamFiles?.[k]}
                          className="btn-sub justify-center px-2.5 py-1.5 text-[0.74rem]"
                        >
                          ⬇ {SCORE_FILE_LABEL[k] ?? k}
                        </ScoreFileButton>
                      ))}
                    </div>
                    {otherFiles(j).length > 0 ? (
                      <details className="mt-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5">
                        <summary className="cursor-pointer text-[0.68rem] font-bold text-muted">📎 MusicXML · MIDI · 파트 연습 MP3 등 모두 보기</summary>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {otherFiles(j).map(([k, u]) => (
                            <ScoreFileButton
                              key={k}
                              fileKey={k}
                              name={scoreFileName(j.title, k)}
                              url={u}
                              streamUrl={j.streamFiles?.[k]}
                              className="btn-sub px-2 py-1 text-[0.68rem]"
                            >
                              ⬇ {SCORE_FILE_LABEL[k] ?? k}
                            </ScoreFileButton>
                          ))}
                        </div>
                      </details>
                    ) : null}
                    {j.warnings.length > 0 ? <p className="mt-1 text-[0.68rem] text-gold">확인할 점: {j.warnings.join(" ")}</p> : null}
                    {j.has_score ? (
                      <button
                        type="button"
                        className="btn-sub mt-1.5 min-h-[46px] px-3 py-2 text-[0.82rem] font-extrabold"
                        onClick={() => void openEditor(j.id)}
                        disabled={loadingJob === j.id}
                        data-score-edit={j.id}
                      >
                        {loadingJob === j.id ? "불러오는 중…" : editor?.jobId === j.id ? "✏️ 편집기 열림" : "✏️ 악보 고치기"}
                      </button>
                    ) : null}
                  </>
                ) : null}
                {editor?.jobId === j.id ? (
                  <ScoreEditor jobId={j.id} initial={editor.detail} initialTranspose={editor.transpose} key={`${j.id}:${editor.openedAt ?? 0}`} onClose={() => setEditor(null)} onChanged={onEditorChanged} onDirty={onDirty} />
                ) : null}
              </article>
            ))}
          </div>
          {running ? (
            <p className="mt-2 text-[0.7rem] text-muted">이 화면을 켜 두면 결과가 저절로 나타나요. 수정·저장은 횟수 차감 없음.</p>
          ) : null}
          {!running && jobs.some((j) => j.status === "done") ? (
            <div className="mt-2 grid grid-cols-2 gap-1.5" data-score-next>
              <Link
                href={`/studio?songId=${encodeURIComponent(activeTrack.id)}`}
                className="btn-sub justify-center px-2 py-2 text-[0.74rem]"
                data-score-next-studio
              >
                🎛️ 믹싱으로
              </Link>
              <Link
                href={`/room?video=1&songId=${encodeURIComponent(activeTrack.id)}#video-deeplink`}
                className="btn-sub justify-center px-2 py-2 text-[0.74rem]"
                data-score-next-video
              >
                🎬 영상 만들기
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 접이식 안내 — 설명·한도·미지원 곡·출처 */}
      <ScoreNotice />
      {surveyModal}
    </div>
  );
}
