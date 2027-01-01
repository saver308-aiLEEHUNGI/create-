"use client";
/**
 * 악보 편집기 — 완성된 악보(멜로디, 4부를 골랐다면 혼성 4부)를 사이트 안에서 직접 고치고 저장한다.
 * 고칠 수 있는 것: 음 높이(음이름·임시표·옥타브·반음 올림/내림), 길이(음표 종류·점), 가사, 코드, 쉼표 ↔ 음표,
 *   원클릭 조옮김(-12~+12 반음: 음표·코드·조표 함께).
 * 검산 재생(Web Audio API): 멜로디 피아노 / 원곡 보컬 동시 / L/R 검산(L=피아노·R=보컬) · 0.5x/0.75x/1.0x · 현재 마디 반복 ·
 *   L/R 볼륨 슬라이더 · 오선 위 실시간 컬러 지시선(플레이헤드)과 현재 음표 강조 · 페이지 자동 넘김 · 마디 클릭 점프.
 * 혼성 4부: 4부 합창 연습(실시간 S/A/T/B 개별 볼륨·뮤트·내 파트만/크게/빼고) · 단원별 파트 보기/총보 전환 · 화성 자동 교정 배지.
 * 저장(PUT /api/score/[jobId])은 횟수를 차감하지 않는다. 원본 초안은 보존되고 '처음 초안으로 되돌리기'가 가능하다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALLOWED_DUR,
  ALTER_SIGN,
  DUR_LABEL,
  DUR_NAME,
  barOverflowInfo,
  ISSUE_LABEL,
  SATB_ORIGIN_NOTE,
  STEPS,
  VOICE_LABEL,
  fixTies,
  fromMidi,
  getVoiceBars,
  halfDurOf,
  mergePairAt,
  mergeSameTiePairs,
  midiOf,
  normalizeScore,
  noteDisplay,
  noteGrade,
  parseChord,
  patchPitch,
  sameNoteList,
  sameTieLyricConflicts,
  splitEventAt,
  syncSopranoTwins,
  transposeOctave,
  transposeScore,
  withNormalizedBar,
  type Alter,
  type MergeOutcome,
  type NoteStep,
  type ScoreBar,
  type ScoreEvent,
  type ScoreJson,
} from "@/lib/score/score-model";
import { SCORE_FILE_LABEL, scoreFetch, scoreFileName, type ScoreDetailResponse, type ScoreEdited } from "@/lib/score/client";
import { stretchAudioBuffer, synthVoiceBuffer } from "@/lib/score/score-audio";
import { ScoreFileButton } from "./ScoreResultView";

type Voice = "melody" | "S" | "A" | "T" | "B";
type Part = "S" | "A" | "T" | "B";
const PAGE = 4;
const PARTS: Part[] = ["S", "A", "T", "B"];
const CONFETTI = { ok: "#16a34a", warn: "#f59e0b", bad: "#ef4444", primary: "var(--primary, #2563eb)" };

const SAVE_ERR: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  not_found: "악보를 찾을 수 없습니다.",
  forbidden: "내가 올린 곡의 악보만 고칠 수 있습니다.",
  not_done: "아직 완성되지 않은 악보입니다.",
  render_failed: "악보를 다시 그리지 못했습니다. 잠시 후 다시 시도해 주세요. (저장되지 않았습니다)",
  bad_bars: "마디 구성이 올바르지 않습니다.",
  bad_satb: "4부 구성이 올바르지 않습니다.",
  bar_count: "마디 수는 바꿀 수 없습니다.",
  satb_mismatch: "4부 구성은 바꿀 수 없습니다.",
  duet_mismatch: "2부 구성은 바꿀 수 없습니다.",
  save_busy: "앞서 누른 저장이 아직 끝나지 않았습니다. 잠시 후 다시 눌러 주세요. (고친 내용은 화면에 그대로 있습니다)",
  save_limit: "짧은 시간에 저장을 많이 하셨습니다. 잠시 후 다시 저장해 주세요. (고친 내용은 화면에 그대로 있습니다)",
  too_big_score: "악보 내용이 너무 큽니다.",
  bad_beats: "박자 정보가 올바르지 않습니다.",
  bad_bpm: "빠르기 정보가 올바르지 않습니다.",
  bad_key: "조 정보가 올바르지 않습니다.",
  empty_score: "악보가 비어 있습니다.",
  bar_overflow: "한 마디 길이를 넘는 음이 있어 저장할 수 없습니다. 넘친 마디의 음 길이를 먼저 줄여 주세요.",
  server: "저장 중 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.",
};

/** 마디 넘침 경고 문구 — 음·가사가 조용히 지워지지 않도록 넘치는 편집은 적용하지 않는다 */
function overflowMessage(barIndex: number, voice: string, total: number, limit: number): string {
  const v = VOICE_LABEL[voice] ? `(${VOICE_LABEL[voice]})` : "";
  return `${barIndex + 1}번 마디${v}: 음표 길이 합이 ${total}칸으로 한 마디(${limit}칸)를 넘어 바꿀 수 없습니다. 줄이지 않아 막았습니다 — 다른 음의 길이를 먼저 줄여 주세요. (쉼표는 남은 자리에 자동으로 맞춰집니다)`;
}

/** ✂️ 쪼개기가 안 될 때의 이유 문구 */
function splitFailText(code: "no_event" | "rest" | "bad_dur" | "too_many", dur: number): string {
  if (code === "rest") return "쉼표는 쪼갤 수 없어요 — 쉼표는 남은 자리를 자동으로 채우므로 나뉜 채로 남지 않아요. ‘음표로 바꾸기’를 누르면 그 자리에 음표가 생겨요.";
  if (code === "bad_dur") {
    return dur <= 1 ? "16분음표는 가장 짧은 음표라 더 쪼갤 수 없어요." : `${DUR_NAME[dur] ?? `${dur}칸`}은(는) 반으로 나눈 길이가 음표 길이가 아니어서 쪼갤 수 없어요.`;
  }
  if (code === "too_many") return "이 마디에 음표가 너무 많아 더 쪼갤 수 없어요.";
  return "쪼갤 음표를 찾지 못했어요 — 음표를 다시 눌러 주세요.";
}

/** 🔗 합치기가 안 될 때의 이유 문구 — 왜 안 되는지 그 자리에서 알려 준다 */
function mergeFailText(side: "prev" | "next", code: "no_pair" | "rest" | "bad_sum", events: ScoreEvent[], pairStart: number, ev: ScoreEvent): string {
  const iw = side === "prev" ? "앞" : "뒤";
  if (code === "rest") return `${iw} 음이 쉼표라 합칠 수 없어요 — 음표끼리만 합쳐요(쉼표를 음표로 바꾸려면 그 쉼표를 누르고 ‘음표로 바꾸기’).`;
  if (code === "bad_sum") {
    const a = events[pairStart]?.dur ?? 0;
    const b = events[pairStart + 1]?.dur ?? 0;
    return `두 음 길이의 합(${a}+${b}=${a + b}칸)은 음표 하나로 만들 수 없어요(온음·점2분·2분·점4분·4분·점8분·8분·16분표만 가능).`;
  }
  if (side === "prev" && (ev.tie === "stop" || ev.tie === "continue")) return "앞 마디에서 붙임줄이 이어져 온 마디 첫 음이에요 — 마디를 넘는 붙임줄은 마디 수가 바뀌지 않게 여기서는 합칠 수 없어요.";
  if (side === "next" && (ev.tie === "start" || ev.tie === "continue")) return "다음 마디로 붙임줄이 이어지는 마디 마지막 음이에요 — 마디를 넘는 붙임줄은 마디 수가 바뀌지 않게 여기서는 합칠 수 없어요.";
  return side === "prev" ? "이 마디 첫 음이라 앞 음이 없어요." : "이 마디 마지막 음이라 뒤 음이 없어요.";
}

/* ------------------------------------------------------------ 재생 합성·음정 고정(피치 유지) 시간 늘이기 */
/* 합성(collectVoiceNotes·synthVoiceBuffer)과 WSOLA 시간 늘이기는 lib/score/score-audio.ts 에 있다(단위시험 공용). */
/* ------------------------------------------------------------ 오선 미리보기 + 컬러 지시선(플레이헤드) */
function BarPreview({
  bar,
  index,
  beats,
  clef,
  playSlot = null,
  onSeek,
}: {
  bar: ScoreBar;
  index: number;
  beats: number;
  clef: "treble" | "bass";
  /** 지금 재생 중인 마디면 0~B(16분 칸) 위치. 없으면 null */
  playSlot?: number | null;
  onSeek?: (slot: number) => void;
}) {
  const B = beats * 4;
  // 계이름 자리(diatonic index): C=0 … B=6. 오선 맨 아래 줄: 높은음자리 E4(30), 낮은음자리 G2(18)
  const bottomD = clef === "bass" ? 2 * 7 + 4 : 4 * 7 + 2;
  const yOf = (step: string, octave: number) => {
    const d = octave * 7 + STEPS.indexOf(step as NoteStep);
    return 68 - (d - bottomD) * 4;
  };
  const xOf = (pos: number) => 22 + (pos / B) * 200;
  const activeIdx = playSlot == null ? -1 : bar.events.findIndex((ev) => !ev.rest && (ev.pos ?? 0) <= playSlot && playSlot < (ev.pos ?? 0) + ev.dur);
  const headX = playSlot == null ? null : xOf(Math.max(0, Math.min(B, playSlot)));
  const click = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!onSeek) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 240;
    const slot = Math.max(0, Math.min(B - 0.05, ((x - 22) / 200) * B));
    onSeek(slot);
  };
  return (
    <svg
      viewBox="0 0 240 132"
      className={`h-auto w-full ${onSeek ? "cursor-pointer" : ""}`}
      role="img"
      aria-label={`${index + 1}번 마디 미리보기`}
      onClick={click}
      data-bar-svg={index + 1}
    >
      <text x="4" y="11" fontSize="9" fill="currentColor" opacity="0.5">
        {index + 1}
      </text>
      {bar.chords.map((c) => (
        <text key={`${c.beat}-${c.symbol}`} x={xOf(c.beat * 4)} y="13" fontSize="12" fontWeight="700" fill="var(--gold)">
          {c.symbol}
        </text>
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1="4" x2="236" y1={36 + i * 8} y2={36 + i * 8} stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
      ))}
      <line x1="4" x2="4" y1="36" y2="68" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
      {bar.events.map((ev, i) => {
        const x = xOf(ev.pos ?? 0);
        if (ev.rest) {
          return (
            <text key={i} x={x + 3} y="56" fontSize="11" fill="currentColor" opacity="0.5">
              쉼
            </text>
          );
        }
        const y = yOf(ev.step ?? "C", ev.octave ?? 4);
        const flag = ev.dur <= 3; // 8분음표보다 짧으면 꼬리
        const hollow = ev.dur >= 8; // 2분음표보다 길면 속이 빈 머리
        const alter = ev.alter ?? 0;
        const grade = noteGrade(ev);
        const active = i === activeIdx;
        const ringColor = grade === "bad" ? CONFETTI.bad : grade === "warn" ? CONFETTI.warn : null;
        const col = active ? CONFETTI.primary : "currentColor";
        return (
          <g key={i} data-note-grade={grade}>
            {alter !== 0 && (
              <text x={x - 12} y={y + 3} fontSize="11" fill={col}>
                {ALTER_SIGN[alter]}
              </text>
            )}
            {ringColor && <ellipse cx={x + 5} cy={y} rx="7.6" ry="5.8" fill="none" stroke={ringColor} strokeWidth="1.5" opacity="0.9" />}
            {active && <circle cx={x + 5} cy={y} r="8.5" fill={CONFETTI.primary} opacity="0.18" />}
            <ellipse cx={x + 5} cy={y} rx="4.8" ry="3.6" transform={`rotate(-18 ${x + 5} ${y})`} fill={hollow ? "none" : col} stroke={col} strokeWidth={active ? "2" : "1.4"} />
            {ev.dur < 16 && <line x1={x + 9} x2={x + 9} y1={y} y2={y - 26} stroke={col} strokeWidth="1.3" />}
            {flag && <line x1={x + 9} x2={x + 15} y1={y - 26} y2={y - 20} stroke={col} strokeWidth="1.3" />}
            {ev.dur === 1 && <line x1={x + 9} x2={x + 15} y1={y - 21} y2={y - 15} stroke={col} strokeWidth="1.3" />}
            {(ev.dur === 3 || ev.dur === 6 || ev.dur === 12) && <circle cx={x + 13} cy={y} r="1.6" fill={col} />}
            {ev.lyric ? (
              <text x={x + 5} y="92" fontSize="12" textAnchor="middle" fill={col} fontWeight={active ? 800 : 400}>
                {ev.lyric}
              </text>
            ) : null}
          </g>
        );
      })}
      {headX != null && (
        <g data-playhead>
          <rect x={headX - 3.5} y="26" width="7" height="76" fill={CONFETTI.primary} opacity="0.14" rx="2" />
          <line x1={headX} x2={headX} y1="24" y2="102" stroke="#2563eb" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx={headX} cy="22" r="3" fill="#2563eb" />
        </g>
      )}
    </svg>
  );
}

/** 코드 이름 칸. 치는 동안은 그대로 두고, 칸을 벗어날 때 표준 표기로 바꾼다. 못 알아들으면 지우지 않고 원래 코드로 돌린다. */
function ChordInput({ value, onCommit, onInvalid }: { value: string; onCommit: (symbol: string) => void; onInvalid: (typed: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const parsed = parseChord(text);
    if (parsed === null) {
      onInvalid(text);
      setText(value);
      return;
    }
    setText(parsed);
    if (parsed !== value) onCommit(parsed);
  };
  return (
    <input
      aria-label="코드 이름"
      className="score-ctl text-center text-[0.74rem] font-bold"
      style={{ width: 56 }}
      value={text}
      maxLength={8}
      autoCapitalize="off"
      autoComplete="off"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

type PlayKind = "melody" | "satb";

export default function ScoreEditor({
  jobId,
  initial,
  initialTranspose,
  onClose,
  onChanged,
  onDirty,
}: {
  jobId: string;
  initial: ScoreDetailResponse;
  /** 미리보기의 옥타브 버튼에서 「편집기에서 반영」으로 열었을 때 첫 조옮김 반음(±12) — 열리자마자 그 옥타브로 옮겨 둔다 */
  initialTranspose?: number;
  onClose: () => void;
  onChanged?: (files: Record<string, string>, edited: ScoreEdited | null, streamFiles?: Record<string, string>) => void;
  /** 저장하지 않은 변경이 있는지 알려 준다 (접기·닫기 전에 묻기 위해) */
  onDirty?: (dirty: boolean) => void;
}) {
  const [score, setScore] = useState<ScoreJson | null>(initial.score);
  const [edited, setEdited] = useState<ScoreEdited | null>(initial.edited);
  const [files, setFiles] = useState<Record<string, string>>(initial.files);
  const [streamFiles, setStreamFiles] = useState<Record<string, string>>(initial.streamFiles ?? {});
  const [missingFiles, setMissingFiles] = useState<string[]>(initial.missingFiles ?? []);
  const [voice, setVoice] = useState<Voice>("melody");
  const [page, setPage] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [transposeN, setTransposeN] = useState(0);
  /** 지금 편집기에서 적용한 옥타브(-1 | 0 | +1) — 처음 연 악보 기준. 옥타브 버튼으로 바로 옮기고 [원음]으로 되돌린다 */
  const [octaveUsed, setOctaveUsed] = useState<-1 | 0 | 1>(0);
  const [suspectIdx, setSuspectIdx] = useState(0);
  const [viewMode, setViewMode] = useState<"part" | "full">("part");
  /** 쉬운 고치기: 지금 고른 음표(마디·음 순번)와 보고 있는 마디 */
  const [selected, setSelected] = useState<{ bi: number; ei: number } | null>(null);
  const [easyBar, setEasyBar] = useState(0);
  /** 방금 바꾼 음표를 잠깐 강조 표시 */
  const [flash, setFlash] = useState("");
  const [undoCount, setUndoCount] = useState(0);
  /** 저장·되돌리는 동안에는 악보를 잠근다 — 저장이 끝났을 때 그 사이 고친 내용이 덮여 사라지지 않게 */
  const locked = saving || reverting;

  // --- 재생 상태 ---
  const [playingKind, setPlayingKind] = useState<"off" | PlayKind>("off");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [playPos, setPlayPos] = useState<{ bar: number; slot: number } | null>(null);
  const [cursor, setCursor] = useState<{ bar: number; slot: number }>({ bar: 0, slot: 0 });
  const [loopMode, setLoopMode] = useState(false);
  const [rate, setRate] = useState<0.5 | 0.75 | 1>(1);
  /** 음정 고정(피치 유지) — 기본 켬. 0.5x·0.75x에서 음 높이는 그대로 두고 느리게만 듣는다 */
  const [pitchLock, setPitchLock] = useState(true);
  const [volL, setVolL] = useState(0.8);
  const [volR, setVolR] = useState(0.8);
  const [withVocal, setWithVocal] = useState(false);
  const [lrMode, setLrMode] = useState(false);
  const [member, setMember] = useState<Part>("S");
  const [mix, setMix] = useState<Record<Part, number>>({ S: 1, A: 1, T: 1, B: 1 });

  const ctxRef = useRef<AudioContext | null>(null);
  const vocalBufRef = useRef<AudioBuffer | null>(null);
  /** 음정 고정용 WSOLA 시간 늘이기 캐시(보컬 버퍼 × 배속) */
  const vocalStretchRef = useRef<{ src: AudioBuffer; byRate: Partial<Record<0.5 | 0.75, AudioBuffer>> } | null>(null);
  const vocalLoadingRef = useRef<Promise<AudioBuffer | null> | null>(null);
  const pianoBufRef = useRef<{ key: string; buf: AudioBuffer } | null>(null);
  const satbBufsRef = useRef<{ key: string; bufs: Record<Part, AudioBuffer> } | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const gainsRef = useRef<{ piano?: GainNode; vocal?: GainNode; parts?: Record<Part, GainNode> }>({});
  const playRef = useRef<{ kind: PlayKind; startCtx: number; startBuf: number; loop: boolean; loopStart: number; loopEnd: number; barDur: number; u: number; totalDur: number; rate: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  /** 되돌리기(↩)용 지난 악보 — 최근 25개. 옥타브 버튼 상태(octaveUsed)와 그때 고르고 있던 음표(selected)도 함께 되돌려야 다음 조작이 어긋나지 않는다 */
  const historyRef = useRef<{ score: ScoreJson; octaveUsed: -1 | 0 | 1; selected: { bi: number; ei: number } | null }[]>([]);
  /** 처음 연 악보(또는 마지막 저장본)의 지문 — 되돌리기 뒤 저장할 변경이 남았는지 견주는 데 쓴다(한 번만 계산) */
  const baselineRef = useRef<string | null>(null);
  if (baselineRef.current === null) baselineRef.current = JSON.stringify(initial.score);
  /** 같은 가사 칸에 이어 치는 글자는 되돌리기 1번으로 묶기 위한 열쇠 */
  const undoKeyRef = useRef<string>("");
  const flashTimer = useRef<number | null>(null);

  const hasSatb = Boolean(score?.satb);
  const hasVocal = Boolean(initial.audio?.vocal);
  const verifyOffset = initial.verify?.offset ?? 0;
  const bars = useMemo(() => (score ? getVoiceBars(score, voice) : []), [score, voice]);
  const perPage = hasSatb ? (viewMode === "part" ? 2 : 1) : PAGE;
  const perPageRef = useRef(perPage);
  perPageRef.current = perPage;
  const pages = Math.max(1, Math.ceil(bars.length / perPage));
  const safePage = Math.min(page, pages - 1);
  const start = safePage * perPage;
  const visible = bars.slice(start, start + perPage);

  const summary = useMemo(() => (score ? score.review_summary ?? { total_notes: 0, ok_count: 0, warn_count: 0, bad_count: 0, review_bars: [], pitch_suspects: 0, rhythm_suspects: 0, lyric_suspects: 0 } : null), [score]);
  /** 1부 멜로디와 4부·2부 소프라노가 지금 같은지 — 다르면(전역 옥타브를 옮긴 뒤 등) 멜로디 수정이 소프라노에 자동 반영되지 않는다고 안내 */
  const twinsSynced = useMemo(() => {
    if (!score) return true;
    const sameAs = (other?: ScoreBar[] | null) => Boolean(other) && other!.length === score.bars.length && score.bars.every((b, i) => sameNoteList(b.events, other![i].events));
    if (score.satb && !sameAs(score.satb.S)) return false;
    if (score.duet && !sameAs(score.duet.S)) return false;
    return true;
  }, [score]);
  const hasConf = useMemo(() => Boolean(score?.bars.some((b) => b.events.some((e) => typeof e.confidence === "number"))), [score]);
  const needReview = summary ? summary.warn_count + summary.bad_count : 0;

  useEffect(() => {
    onDirty?.(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirty]);

  /* ------------------------------------------------ 재생 정리/정지 */
  const stopSources = useCallback(() => {
    for (const s of sourcesRef.current) {
      try {
        s.onended = null;
        s.stop();
      } catch {
        /* already stopped */
      }
      try {
        s.disconnect();
      } catch {
        /* noop */
      }
    }
    sourcesRef.current = [];
    gainsRef.current = {};
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    playRef.current = null;
  }, []);
  const stopPlayback = useCallback(
    (clearPos = false) => {
      runIdRef.current += 1;
      stopSources();
      setPlayingKind("off");
      setLoadingAudio(false);
      if (clearPos) setPlayPos(null);
    },
    [stopSources],
  );

  // 편집 내용이 바뀌면 재생 중인 소리는 멈춘다(버퍼가 옛 악보 기준이므로)
  useEffect(() => {
    if (playRef.current) {
      stopPlayback(false);
      setPlayPos(null);
    }
  }, [score, stopPlayback]);

  // 언마운트 정리
  useEffect(
    () => () => {
      runIdRef.current += 1;
      stopSources();
      try {
        void ctxRef.current?.close();
      } catch {
        /* noop */
      }
      ctxRef.current = null;
    },
    [stopSources],
  );

  // 볼륨 슬라이더는 재생 중에도 바로 반영
  useEffect(() => {
    const g = gainsRef.current;
    const info = playRef.current;
    if (!g || !info) return;
    const t = ctxRef.current?.currentTime ?? 0;
    if (info.kind === "melody") {
      if (g.piano) g.piano.gain.setTargetAtTime(lrMode ? volL : 1, t, 0.02);
      if (g.vocal) g.vocal.gain.setTargetAtTime(Math.max(0, Math.min(1, volR)), t, 0.02);
    } else if (g.parts) {
      for (const v of PARTS) g.parts[v].gain.setTargetAtTime(mix[v], t, 0.02);
    }
  }, [volL, volR, lrMode, mix]);

  const getCtx = useCallback((): AudioContext => {
    if (!ctxRef.current) {
      const AC: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        ctxRef.current = new AC({ sampleRate: 22050 });
      } catch {
        ctxRef.current = new AC();
      }
    }
    if (ctxRef.current.state === "suspended") void ctxRef.current.resume();
    return ctxRef.current;
  }, []);

  const loadVocal = useCallback(
    async (ctx: AudioContext): Promise<AudioBuffer | null> => {
      const url = initial.audio?.vocal;
      if (!url) return null;
      if (vocalBufRef.current) return vocalBufRef.current;
      if (!vocalLoadingRef.current) {
        vocalLoadingRef.current = (async () => {
          try {
            const res = await fetch(url, { credentials: "same-origin" });
            if (!res.ok) return null;
            const ab = await res.arrayBuffer();
            const buf = await ctx.decodeAudioData(ab);
            vocalBufRef.current = buf;
            return buf;
          } catch {
            return null;
          } finally {
            vocalLoadingRef.current = null;
          }
        })();
      }
      return vocalLoadingRef.current;
    },
    [initial.audio?.vocal],
  );

  /** 보컬 버퍼를 음정 그대로 늘인 버퍼(배속별 1회 계산 후 캐시). WSOLA 사용 */
  const getStretchedVocal = useCallback((ctx: AudioContext, buf: AudioBuffer, r: 0.5 | 0.75): AudioBuffer => {
    const cache = vocalStretchRef.current;
    if (cache && cache.src === buf && cache.byRate[r]) return cache.byRate[r] as AudioBuffer;
    const out = stretchAudioBuffer(ctx, buf, r);
    vocalStretchRef.current = { src: buf, byRate: { ...(cache && cache.src === buf ? cache.byRate : {}), [r]: out } };
    return out;
  }, []);

  const startPlayback = useCallback(
    async (kind: PlayKind, from?: { bar: number; slot: number }) => {
      if (!score) return;
      stopSources();
      const runId = ++runIdRef.current;
      const ctx = getCtx();
      const beats = score.beats;
      const B = beats * 4;
      const u = 15 / Math.max(20, score.bpm);
      const barDur = B * u;
      const totalBars = score.bars.length;
      const totalDur = totalBars * barDur;
      const base = from ?? cursor;
      let bar = Math.min(Math.max(0, base.bar), totalBars - 1);
      let slot = Math.min(Math.max(0, base.slot), B - 0.001);
      if (loopMode) slot = 0;
      const startBuf = bar * barDur + slot * u;
      const loopStart = bar * barDur;
      const loopEnd = (bar + 1) * barDur;

      const needVocal = kind === "melody" && hasVocal && (lrMode || withVocal);
      let vocalBuf: AudioBuffer | null = null;
      if (needVocal) {
        if (!vocalBufRef.current) setLoadingAudio(true);
        vocalBuf = await loadVocal(ctx);
        setLoadingAudio(false);
      }
      if (runIdRef.current !== runId) return; // 불러오는 사이 정지됨

      // 음정 고정(기본 켬) && 느린 재생:
      //   피아노·4부 합성음 → 느린 빠르기(bpm×rate)로 다시 합성(음높이 그대로, 길이만 늘어남 — 정확)
      //   원곡 보컬 → WSOLA 로 길이를 1/rate 배로 늘인 버퍼를 playbackRate 1.0 으로 재생
      // 음정 고정을 끄면 예전처럼 원래 버퍼를 playbackRate=rate 로 재생한다(0.5x·0.75x에서 음이 내려감).
      const stretch = pitchLock && rate < 1;
      const effBpm = stretch ? score.bpm * rate : score.bpm;
      const pbRate = stretch ? 1 : rate;
      const bufTime = (orig: number) => (stretch ? orig / rate : orig);

      // 버퍼 준비(악보가 그대로면 캐시 재사용 — 빠르기·음정고정이 바뀌면 키가 달라져 다시 합성)
      const sk = JSON.stringify([effBpm, score.beats, score.bars, score.satb]);
      let pianoBuf: AudioBuffer;
      let satbBufs: Record<Part, AudioBuffer> | null = null;
      if (kind === "melody") {
        if (!pianoBufRef.current || pianoBufRef.current.key !== sk) pianoBufRef.current = { key: sk, buf: synthVoiceBuffer(ctx, score.bars, beats, effBpm) };
        pianoBuf = pianoBufRef.current.buf;
      } else {
        if (!satbBufsRef.current || satbBufsRef.current.key !== sk) {
          const bufs = {} as Record<Part, AudioBuffer>;
          for (const v of PARTS) bufs[v] = synthVoiceBuffer(ctx, getVoiceBars(score, v), beats, effBpm);
          satbBufsRef.current = { key: sk, bufs };
        }
        satbBufs = satbBufsRef.current.bufs;
        pianoBuf = satbBufs.S;
      }

      // 느린 재생 보컬 버퍼(WSOLA)를 먼저 다 만들어 둔다 — 피아노를 출발시킨 뒤에 계산하면 그 시간만큼 보컬이 늦게 나온다(클로드 필수 2).
      let vPlayBuf: AudioBuffer | null = null;
      if (kind === "melody" && needVocal && vocalBuf) vPlayBuf = stretch ? getStretchedVocal(ctx, vocalBuf, rate as 0.5 | 0.75) : vocalBuf;

      const now = ctx.currentTime + 0.04;
      const sources: AudioBufferSourceNode[] = [];
      const gains: { piano?: GainNode; vocal?: GainNode; parts?: Record<Part, GainNode> } = {};
      if (kind === "melody") {
        const pianoGain = ctx.createGain();
        pianoGain.gain.value = lrMode ? volL : 1;
        gains.piano = pianoGain;
        let vocalGain: GainNode | null = null;
        if (lrMode && needVocal && vocalBuf) {
          const merger = ctx.createChannelMerger(2);
          merger.connect(ctx.destination);
          pianoGain.connect(merger, 0, 0);
          vocalGain = ctx.createGain();
          vocalGain.gain.value = volR;
          vocalGain.connect(merger, 0, 1);
          gains.vocal = vocalGain;
        } else {
          pianoGain.connect(ctx.destination);
          if (needVocal && vocalBuf) {
            vocalGain = ctx.createGain();
            vocalGain.gain.value = volR;
            vocalGain.connect(ctx.destination);
            gains.vocal = vocalGain;
          }
        }
        const ps = ctx.createBufferSource();
        ps.buffer = pianoBuf;
        ps.playbackRate.value = pbRate;
        if (loopMode) {
          ps.loop = true;
          ps.loopStart = Math.max(0, Math.min(bufTime(loopStart), pianoBuf.duration));
          ps.loopEnd = Math.min(pianoBuf.duration, bufTime(loopEnd));
        }
        ps.connect(pianoGain);
        ps.start(now, Math.min(bufTime(startBuf), Math.max(0, pianoBuf.duration - 0.01)));
        sources.push(ps);
        if (needVocal && vocalBuf && vocalGain && vPlayBuf) {
          const vOff = verifyOffset + startBuf;
          if (vOff < vocalBuf.duration - 0.02) {
            // 음정 고정이면 WSOLA 로 늘인 보컬 버퍼(vPlayBuf)를 1.0배로 재생(음높이 유지). 길이 경계는 원래 버퍼(원곡 길이) 기준.
            const vs = ctx.createBufferSource();
            vs.buffer = vPlayBuf;
            vs.playbackRate.value = pbRate;
            if (loopMode) {
              const vl = verifyOffset + loopStart;
              const vr = verifyOffset + loopEnd;
              if (vr <= vocalBuf.duration + 0.05) {
                vs.loop = true;
                vs.loopStart = Math.max(0, bufTime(vl));
                vs.loopEnd = Math.min(vPlayBuf.duration, bufTime(vr));
              }
            }
            vs.connect(vocalGain);
            // 시작점이 음수인 곡(검산 offset 보정)은 보컬 0초가 원래 시점보다 (-vOff/rate)초 늦게 시작해야 어긋나지 않는다.
            if (vOff < 0) vs.start(now + -vOff / rate, 0);
            else vs.start(now, Math.max(0, bufTime(vOff)));
            sources.push(vs);
          }
        }
      } else if (satbBufs) {
        gains.parts = {} as Record<Part, GainNode>;
        for (const v of PARTS) {
          const g = ctx.createGain();
          g.gain.value = mix[v];
          g.connect(ctx.destination);
          gains.parts[v] = g;
          const s = ctx.createBufferSource();
          s.buffer = satbBufs[v];
          s.playbackRate.value = pbRate;
          if (loopMode) {
            s.loop = true;
            s.loopStart = Math.max(0, Math.min(bufTime(loopStart), satbBufs[v].duration));
            s.loopEnd = Math.min(satbBufs[v].duration, bufTime(loopEnd));
          }
          s.connect(g);
          s.start(now, Math.min(bufTime(startBuf), Math.max(0, satbBufs[v].duration - 0.01)));
          sources.push(s);
        }
      }
      sourcesRef.current = sources;
      gainsRef.current = gains;
      playRef.current = { kind, startCtx: now, startBuf, loop: loopMode, loopStart, loopEnd, barDur, u, totalDur, rate };
      setPlayingKind(kind);
      setPlayPos({ bar, slot });
      setCursor({ bar, slot });

      const tick = () => {
        const info = playRef.current;
        if (!info || ctxRef.current !== ctx) return;
        const elapsed = (ctx.currentTime - info.startCtx) * info.rate;
        let posBuf = info.startBuf + Math.max(0, elapsed);
        if (info.loop) {
          const len = info.loopEnd - info.loopStart;
          if (len > 0 && posBuf > info.loopEnd) posBuf = info.loopStart + ((posBuf - info.loopStart) % len);
        } else if (posBuf >= info.totalDur) {
          stopPlayback(true);
          return;
        }
        const b = Math.max(0, Math.min(totalBars - 1, Math.floor(posBuf / info.barDur)));
        const sl = Math.max(0, Math.min(B, (posBuf - b * info.barDur) / info.u));
        setPlayPos({ bar: b, slot: sl });
        // 페이지 자동 넘김(루프면 같은 마디라 그대로)
        const ppp = perPageRef.current;
        const target = Math.floor(b / ppp);
        setPage((prev) => (prev === target ? prev : target));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [score, cursor, loopMode, rate, pitchLock, lrMode, withVocal, volL, volR, hasVocal, verifyOffset, mix, getCtx, getStretchedVocal, loadVocal, stopSources, stopPlayback],
  );

  // 속도·음정고정·루프·L/R·보컬 토글이 바뀌면 재생 중일 때는 그 지점(지금 듣고 있는 마디/선택한 마디)에서 다시 시작한다
  const prevSettingsRef = useRef({ loopMode, rate, pitchLock, lrMode, withVocal });
  useEffect(() => {
    const prev = prevSettingsRef.current;
    if (prev.loopMode === loopMode && prev.rate === rate && prev.pitchLock === pitchLock && prev.lrMode === lrMode && prev.withVocal === withVocal) return;
    prevSettingsRef.current = { loopMode, rate, pitchLock, lrMode, withVocal };
    if (playRef.current) {
      const pos = playPos ? { bar: playPos.bar, slot: loopMode ? 0 : playPos.slot } : cursor;
      void startPlayback(playRef.current.kind, pos);
    }
  }, [loopMode, rate, pitchLock, lrMode, withVocal, playPos, cursor, startPlayback]);

  const seekTo = useCallback(
    (bar: number, slot: number) => {
      const clampedBar = Math.max(0, Math.min(bar, (score?.bars.length ?? 1) - 1));
      const s = loopMode ? 0 : Math.max(0, Math.min(slot, score ? score.beats * 4 - 0.05 : slot));
      setCursor({ bar: clampedBar, slot: s });
      setPlayPos(null);
      setEasyBar(clampedBar);
      const ppp = perPageRef.current;
      setPage(Math.floor(clampedBar / ppp));
      if (playRef.current) {
        void startPlayback(playRef.current.kind, { bar: clampedBar, slot: s });
      }
      if (typeof document !== "undefined") {
        const el = document.querySelector(`[data-score-bar="${clampedBar + 1}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    },
    [score, loopMode, startPlayback],
  );

  if (!score || !initial.draft) {
    return (
      <div className="rounded-[14px] border border-line p-3 text-[0.8rem] text-muted">
        이 악보에는 편집할 수 있는 음표 정보가 없습니다. 다시 만들어 주세요.
      </div>
    );
  }

  /** 되돌리기용으로 지금 악보·옥타브 버튼 상태·고른 음표를 기억해 둔다(최근 25개). key 가 같으면(같은 가사 칸에 이어 치기) 새로 쌓지 않는다 */
  function remember(key = "") {
    if (!score) return;
    if (key && key === undoKeyRef.current) return;
    undoKeyRef.current = key;
    historyRef.current = [...historyRef.current.slice(-24), { score, octaveUsed, selected }];
    setUndoCount(historyRef.current.length);
  }

  /** 방금 바꾼 음표를 잠깐 강조한다 */
  function markFlash(bi: number, ei: number) {
    setFlash(`${bi}-${ei}`);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 1500);
  }

  /** 방금 한 수정을 되돌린다 — 저장 전이면 최근 25번까지 거꾸로 되돌릴 수 있다. 옥타브 버튼 상태와 고른 음표도 함께 되돌린다 */
  function undoLast() {
    if (locked) return;
    const h = historyRef.current;
    if (!h.length) return;
    const last = h[h.length - 1];
    historyRef.current = h.slice(0, -1);
    undoKeyRef.current = "";
    setUndoCount(historyRef.current.length);
    stopPlayback(true);
    setScore(last.score);
    setOctaveUsed(last.octaveUsed);
    // 그 수정을 하기 직전에 고르고 있던 음표로 선택을 되돌린다 — 쪼개기·합치기로 음표 수가 바뀐 뒤에도 엉뚱한 음이 골라지지 않는다
    setSelected((s) => {
      const want = last.selected;
      if (!want) return null;
      const b = getVoiceBars(last.score, voice)[want.bi];
      return b && b.events[want.ei] ? want : null;
    });
    setErr("");
    setMsg("방금 한 수정을 되돌렸어요.");
    setDirty(JSON.stringify(last.score) !== baselineRef.current);
  }

  /** 한 마디를 고쳐 넣는다. 실제로 넣었으면 true, 잠금·마디 넘침으로 막혔으면 false — 부른 쪽은 true 일 때만 성공 안내문을 띄운다 */
  const setBar = (bi: number, bar: ScoreBar, renormalize = true, undoKey = ""): boolean => {
    if (locked) return false;
    // 한 마디를 넘치게 만드는 편집(길이 늘리기 등)은 적용하지 않고 경고한다 — 뒤 음·가사가 사라지지 않게
    if (renormalize) {
      const ov = barOverflowInfo(bar.events, score.beats);
      if (ov.overflow) {
        setErr(overflowMessage(bi, voice, ov.total, ov.limit));
        setMsg("");
        return false;
      }
    }
    remember(undoKey);
    setScore((prev) => {
      if (!prev) return prev;
      let n: ScoreJson;
      if (renormalize) {
        n = withNormalizedBar(prev, voice, bi, bar);
        if (voice === "melody") n = { ...n, bars: fixTies(n.bars) };
        else if (n.satb) n = { ...n, satb: { ...n.satb, [voice]: fixTies(n.satb[voice]) } };
      } else if (voice === "melody") {
        // 입력 중(가사·코드 글자)에는 정규화하지 않고 그대로 둔다 — 저장할 때 서버가 검증한다
        const next = prev.bars.slice();
        next[bi] = bar;
        n = { ...prev, bars: next };
      } else {
        if (!prev.satb) return prev;
        const satb = { ...prev.satb, [voice]: prev.satb[voice].slice() };
        satb[voice][bi] = bar;
        n = { ...prev, satb };
      }
      return syncSopranoTwins(prev, n, voice);
    });
    setDirty(true);
    setMsg("");
    return true;
  };

  const patchEvent = (bi: number, ei: number, fn: (ev: ScoreEvent) => ScoreEvent, renormalize = true, undoKey = ""): boolean => {
    const bar = bars[bi];
    const events = bar.events.slice();
    events[ei] = fn(events[ei]);
    return setBar(bi, { events, chords: bar.chords }, renormalize, undoKey);
  };

  /** 음 높이 바꾸기. 붙임줄로 이어진 음은 함께 바뀐다. */
  const editPitch = (bi: number, ei: number, fn: (ev: ScoreEvent) => ScoreEvent) => {
    if (locked) return;
    remember();
    setScore((prev) => {
      if (!prev) return prev;
      let n: ScoreJson;
      if (voice === "melody") n = { ...prev, bars: patchPitch(getVoiceBars(prev, voice), bi, ei, fn) };
      else {
        if (!prev.satb) return prev;
        n = { ...prev, satb: { ...prev.satb, [voice]: patchPitch(getVoiceBars(prev, voice), bi, ei, fn) } };
      }
      return syncSopranoTwins(prev, n, voice);
    });
    setDirty(true);
    setMsg("");
  };

  const defaultPitch = (bi: number, ei: number) => {
    const bar = bars[bi];
    for (let k = ei - 1; k >= 0; k--) if (!bar.events[k].rest) return bar.events[k];
    for (let k = ei + 1; k < bar.events.length; k++) if (!bar.events[k].rest) return bar.events[k];
    for (let b = bi - 1; b >= 0; b--) for (const e of bars[b].events) if (!e.rest) return e;
    return null;
  };

  const toggleRest = (bi: number, ei: number): boolean => {
    const ev = bars[bi].events[ei];
    if (ev.rest) {
      const p = defaultPitch(bi, ei);
      const midi = p ? midiOf(p.step ?? "C", p.alter ?? 0, p.octave ?? 4) : 60;
      const n = fromMidi(midi);
      return patchEvent(bi, ei, () => ({ rest: false, step: n.step, alter: n.alter, octave: n.octave, midi, dur: ev.dur, pos: ev.pos ?? 0, lyric: null, tie: null }));
    }
    return patchEvent(bi, ei, () => ({ rest: true, dur: ev.dur, lyric: null, tie: null }));
  };

  const shiftSemitone = (bi: number, ei: number, delta: number) => {
    editPitch(bi, ei, (ev) => {
      if (ev.rest) return ev;
      const midi = midiOf(ev.step ?? "C", ev.alter ?? 0, ev.octave ?? 4) + delta;
      if (midi < 24 || midi > 96) return ev;
      const n = fromMidi(midi);
      return { ...ev, step: n.step, alter: n.alter, octave: n.octave, midi };
    });
  };

  const setChord = (bi: number, ci: number, patch: { beat?: number; symbol?: string }, renormalize: boolean) => {
    const bar = bars[bi];
    const chords = bar.chords.map((c, i) => (i === ci ? { ...c, ...patch } : c));
    setBar(bi, { events: bar.events, chords }, renormalize);
  };

  const addChord = (bi: number) => {
    const bar = bars[bi];
    const used = new Set(bar.chords.map((c) => c.beat));
    let beat = 0;
    while (used.has(beat) && beat < score.beats) beat++;
    if (beat >= score.beats) return;
    setBar(bi, { events: bar.events, chords: [...bar.chords, { beat, symbol: "C" }].sort((a, b) => a.beat - b.beat) });
  };

  const applyTranspose = () => {
    if (locked || !score || transposeN === 0) return;
    const r = transposeScore(score, transposeN);
    if (!r.ok) {
      setErr(r.code === "range" ? "옮기면 일부 음이 너무 높거나 낮아져(음역 밖) 조옮김하지 않았습니다. 반음을 줄여 보세요." : "옮길 반음을 확인해 주세요.");
      return;
    }
    stopPlayback(true);
    remember();
    setErr("");
    setScore(r.score);
    setDirty(true);
    setOctaveUsed(0);
    setMsg(`조옮김: ${score.key} → ${r.key} (반음 ${transposeN > 0 ? "+" : ""}${transposeN}). 저장을 눌러 반영하세요.`);
    setTransposeN(0);
  };

  /** 옥타브 빠른 선택(±1) — 누르면 바로 오선을 한 옥타브 옮긴다(음이름·조·코드는 그대로). [원음]은 처음 연 악보 위치로 되돌리기 */
  const applyOctave = (target: -1 | 0 | 1) => {
    if (locked || !score) return;
    const delta = target - octaveUsed;
    if (delta === 0) return;
    stopPlayback(true);
    remember();
    setErr("");
    setScore(transposeOctave(score, delta));
    setVoice("melody");
    setOctaveUsed(target);
    setDirty(true);
    setMsg(
      target === 0
        ? "옥타브를 원음(처음 위치)으로 되돌렸어요. [💾 저장]을 누르면 반영됩니다."
        : `옥타브 ${target > 0 ? "+1" : "-1"}(12반음)을 바로 옮겼어요 — 완성 미리보기와 같아졌어요. [💾 저장]을 누르면 PDF에 반영됩니다.`,
    );
  };

  /* 미리보기에서 「편집기에서 +1옥타브 반영해 PDF 저장」으로 열렸으면 처음 한 번 그 옥타브를 바로 적용한다 */
  useEffect(() => {
    if (initialTranspose === 12) applyOctave(1);
    else if (initialTranspose === -12) applyOctave(-1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Ctrl+Z(⌘Z) — 입력칸 밖에서 누르면 방금 수정을 되돌린다 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || (e.key !== "z" && e.key !== "Z")) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      e.preventDefault();
      undoLast();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const gotoNextSuspect = () => {
    const list = summary?.review_bars ?? [];
    if (!list.length) return;
    const b = list[suspectIdx % list.length] - 1;
    setSuspectIdx((i) => i + 1);
    if (voice !== "melody") setVoice("melody");
    seekTo(b, 0);
  };

  const applyMixPreset = (mode: "all" | "only" | "loud" | "minus") => {
    const g: Record<Part, number> = { S: 1, A: 1, T: 1, B: 1 };
    for (const v of PARTS) {
      if (v === member) g[v] = mode === "minus" ? 0 : 1;
      else g[v] = mode === "all" ? 1 : mode === "only" ? 0 : mode === "loud" ? 0.28 : 0.85;
    }
    setMix(g);
  };

  /* ------------------------------------------------ 쉬운 고치기 — 고른 음표를 한 번에 고친다 */
  function easyShiftPitch(delta: number) {
    if (locked || !selected) return;
    shiftSemitone(selected.bi, selected.ei, delta);
    markFlash(selected.bi, selected.ei);
  }

  function easyShiftOctave(delta: number) {
    if (locked || !selected) return;
    const { bi, ei } = selected;
    editPitch(bi, ei, (ev) => {
      if (ev.rest) return ev;
      const octave = (ev.octave ?? 4) + delta;
      if (octave < 0 || octave > 9) return ev;
      return { ...ev, octave, midi: midiOf(ev.step ?? "C", ev.alter ?? 0, octave) };
    });
    markFlash(bi, ei);
  }

  function easyToggleRest() {
    if (locked || !selected) return;
    const { bi, ei } = selected;
    const wasRest = Boolean(selEv?.rest);
    const dur = selEv?.dur ?? 4;
    if (!toggleRest(bi, ei)) return;
    setErr("");
    if (wasRest) {
      markFlash(bi, ei);
      setMsg(`${easySafeBar + 1}번 마디 ${ei + 1}번째 자리에 음표를 넣었어요(길이 ${DUR_NAME[dur] ?? `${dur}칸`}). 이어서 ▲·▼ 반음 버튼으로 음정을 맞춰 보세요.`);
    } else {
      // 쉼표로 바꾸면 그 자리는 빈칸이 된다 — 고른 표시를 풀어 바로 다음 음표를 누를 수 있게 한다(되돌리기는 그대로)
      setSelected(null);
      setMsg(`${easySafeBar + 1}번 마디 ${ei + 1}번째 음을 쉼표로 바꿨어요(그 자리 ${DUR_NAME[dur] ?? `${dur}칸`}). 같은 자리에 다시 음표를 넣으려면 그 쉼표를 누르고 ‘음표로 바꾸기’를 누르세요.`);
    }
  }

  /** ✂️ 고른 음표를 같은 높이의 반쪽 둘로 나눈다 — 마디 총 길이는 그대로(되돌리기 1번) */
  function easySplit() {
    if (locked || !selected || !selEv) return;
    const { bi, ei } = selected;
    const bar = bars[bi];
    if (!bar) return;
    const r = splitEventAt(bar.events, ei);
    if (!r.ok) {
      setErr(splitFailText(r.code, selEv.dur));
      setMsg("");
      return;
    }
    const wasDur = selEv.dur;
    const h = halfDurOf(wasDur) ?? Math.floor(wasDur / 2);
    setErr("");
    if (!setBar(bi, { events: r.events, chords: bar.chords }, true)) return;
    // 앞 음을 고른 채로 둔다 — 새로 생긴 뒷음은 바로 오른쪽(ei+2번째)에 있어 이어서 누를 수 있다
    setSelected({ bi, ei: r.front });
    markFlash(bi, r.front);
    setMsg(
      `${bi + 1}번 마디 ${ei + 1}번째 ${DUR_NAME[wasDur] ?? "음표"}를 ${DUR_NAME[h] ?? `${h}칸`} 2개로 쪼갰어요(마디 총 길이는 그대로). 새 뒷음(${ei + 2}번째)은 같은 높이 ${noteDisplay(selEv)} · 빈 가사로 만들었어요 — 오른쪽에 새로 생긴 ${ei + 2}번째 음을 눌러 고치면 돼요.`,
    );
  }

  /** 🔗 고른 음표를 이웃 음표와 하나로 합친다 — prev: ◀ 앞 음으로(앞 음 높이·가사 유지), next: 뒤 음으로 ▶(뒤 음 높이·가사 유지) */
  function easyMerge(side: "prev" | "next") {
    if (locked || !selected || !selEv) return;
    const { bi, ei } = selected;
    const bar = bars[bi];
    if (!bar) return;
    const pairStart = side === "prev" ? ei - 1 : ei;
    const keep = side === "prev" ? "a" : "b";
    const r = mergePairAt(bar.events, pairStart, keep);
    if (!r.ok) {
      setErr(mergeFailText(side, r.code, bar.events, pairStart, selEv));
      setMsg("");
      return;
    }
    const merged = r.events[r.index];
    setErr("");
    if (!setBar(bi, { events: r.events, chords: bar.chords }, true)) return;
    // 합친 음을 자동으로 고른다 → 바로 아래 ▲ 반음 올리기·▼ 반음 내리기로 음정을 고칠 수 있다
    setSelected({ bi, ei: r.index });
    markFlash(bi, r.index);
    let m = `${bi + 1}번 마디 ${r.index + 1}번째 음을 ${DUR_NAME[merged.dur] ?? `${merged.dur}칸`} 하나로 합쳤어요(높이 ${noteDisplay(merged)}). 합친 음이 골라진 채로 있어요 — ▲ 반음 올리기·▼ 반음 내리기로 음정을 바로 고치세요(마디 총 길이는 그대로예요).`;
    if (r.droppedLyric) m += ` 두 음의 가사가 달라 이 음의 가사 ‘${merged.lyric ?? ""}’만 남기고 ‘${r.droppedLyric}’ 가사는 지워졌어요 — 필요하면 가사 칸에 다시 넣어 주세요.`;
    setMsg(m);
  }

  /** ♩ 같은 높이 붙임줄(tie)로 나뉜 음표를 한 마디 안에서 모두 하나로 정리한다 — 높이가 다른 이음줄은 사람이 정해야 하므로 건드리지 않는다 */
  function easyCleanTies() {
    if (locked) return;
    const bi = easySafeBar;
    const bar = bars[bi];
    if (!bar) return;
    const r = mergeSameTiePairs(bar.events);
    if (!r.count) return;
    setErr("");
    if (!setBar(bi, { events: r.events, chords: bar.chords }, true)) return;
    if (r.firstIndex !== null) {
      setSelected({ bi, ei: r.firstIndex });
      markFlash(bi, r.firstIndex);
    } else {
      setSelected(null);
    }
    setMsg(
      `${bi + 1}번 마디의 같은 높이 붙임줄 ${r.count}곳을 음표 하나로 정리했어요(마디 총 길이는 그대로).` +
        (sameTieLyricConflicts(r.events).length > 0 ? ` 가사가 둘로 나뉜 붙임줄 ${sameTieLyricConflicts(r.events).length}곳은 가사를 지우지 않으려고 자동으로 합치지 않았어요 — ⚠️ 안내를 보고 두 음을 직접 골라 합치세요.` : "") +
        " 높이가 다른 이음줄은 사람이 정해야 해서 건드리지 않았어요 — 그런 두 음은 하나를 누르고 ◀ 앞 음으로 합치기·뒤 음으로 합치기 ▶로 합치세요.",
    );
  }

  async function save() {
    if (!score) return;
    stopPlayback(true);
    const norm = normalizeScore(score);
    if (!norm.ok) {
      setErr(SAVE_ERR[norm.code] ?? "악보 내용을 확인해 주세요.");
      return;
    }
    setSaving(true);
    setErr("");
    setMsg("");
    const r = await scoreFetch<{ ok?: boolean; code?: string; bar?: number; voice?: string; score?: ScoreJson; edited?: ScoreEdited; files?: Record<string, string>; streamFiles?: Record<string, string>; missingFiles?: string[] }>(
      `/api/score/${jobId}`,
      { method: "PUT", body: JSON.stringify({ score: norm.score }) },
    );
    if (!r.ok || !r.data?.ok) {
      const code = r.data?.code ?? "";
      if (code === "bar_overflow" && typeof r.data?.bar === "number") {
        setErr(`${r.data.bar}번 마디${r.data.voice && VOICE_LABEL[r.data.voice] ? `(${VOICE_LABEL[r.data.voice]})` : ""}가 한 마디 길이를 넘어 저장하지 않았습니다. 그 마디의 음 길이를 줄여 주세요.`);
      } else {
        setErr(SAVE_ERR[code] ?? (r.status === 401 ? SAVE_ERR.login : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요."));
      }
    } else {
      const savedScore = r.data.score ?? norm.score;
      setScore(savedScore);
      baselineRef.current = JSON.stringify(savedScore);
      historyRef.current = [];
      undoKeyRef.current = "";
      setUndoCount(0);
      setSelected(null);
      setFlash("");
      setEdited(r.data.edited ?? null);
      setFiles(r.data.files ?? files);
      setStreamFiles(r.data.streamFiles ?? streamFiles);
      setMissingFiles(r.data.missingFiles ?? []);
      setDirty(false);
      setMsg(`저장했습니다. 수정본 PDF·MusicXML·검산·파트 연습 음원을 다시 만들었습니다. (수정 ${r.data.edited?.revised ?? 1}회차)`);
      onChanged?.(r.data.files ?? files, r.data.edited ?? null, r.data.streamFiles);
    }
    setSaving(false);
  }

  async function revert() {
    if (!window.confirm("저장한 수정본을 버리고 처음 초안으로 되돌릴까요?")) return;
    stopPlayback(true);
    setReverting(true);
    setErr("");
    setMsg("");
    const r = await scoreFetch<{ ok?: boolean; code?: string; score?: ScoreJson; files?: Record<string, string>; streamFiles?: Record<string, string> }>(`/api/score/${jobId}/revert`, { method: "POST" });
    if (!r.ok || !r.data?.ok) {
      setErr(SAVE_ERR[r.data?.code ?? ""] ?? "되돌리지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } else {
      const back = r.data.score ?? initial.draft;
      setScore(back);
      baselineRef.current = JSON.stringify(back);
      historyRef.current = [];
      undoKeyRef.current = "";
      setUndoCount(0);
      setSelected(null);
      setFlash("");
      setOctaveUsed(0);
      setEdited(null);
      setFiles(r.data.files ?? files);
      setStreamFiles(r.data.streamFiles ?? streamFiles);
      setMissingFiles([]);
      setDirty(false);
      setMsg("처음 초안으로 되돌렸습니다.");
      onChanged?.(r.data.files ?? files, null, r.data.streamFiles);
    }
    setReverting(false);
  }

  const voices: Voice[] = hasSatb ? ["melody", "S", "A", "T", "B"] : ["melody"];
  const isPlaying = playingKind !== "off";
  const activeSlotFor = (bi: number): number | null => {
    if (isPlaying && playPos && playPos.bar === bi) return playPos.slot;
    if (!isPlaying && cursor.bar === bi) return cursor.slot;
    return null;
  };
  const harmony = score.harmony_report;
  /* 쉬운 고치기 — 지금 보고 있는 마디와 고른 음표 */
  const easySafeBar = Math.max(0, Math.min(easyBar, bars.length - 1));
  const easyEvents = bars[easySafeBar]?.events ?? [];
  const selEv = selected && selected.bi === easySafeBar ? (easyEvents[selected.ei] ?? null) : null;
  /* 쉬운 고치기 — ✂️ 쪼개기·🔗 합치기 가능 여부(고른 음 기준). 할 수 있는 것만 버튼이 켜지고, 안 되면 이유를 버튼 아래에 적는다 */
  const selPrevEv = selEv && selected && selected.ei > 0 ? (easyEvents[selected.ei - 1] ?? null) : null;
  const selNextEv = selEv && selected && selected.ei + 1 < easyEvents.length ? (easyEvents[selected.ei + 1] ?? null) : null;
  const splitTry = selEv && selected ? splitEventAt(easyEvents, selected.ei) : null;
  const mergePrevTry: MergeOutcome | null = selEv && selected ? mergePairAt(easyEvents, selected.ei - 1, "a") : null;
  const mergeNextTry: MergeOutcome | null = selEv && selected ? mergePairAt(easyEvents, selected.ei, "b") : null;
  const tieCleanInfo = mergeSameTiePairs(easyEvents);
  /* 같은 높이 붙임줄이지만 두 음 가사가 서로 달라 자동으로 합치지 않은 자리 — 가사를 말없이 지우지 않도록 사람이 확인한다 */
  const tieConflicts = sameTieLyricConflicts(easyEvents);
  const splitWhy = selEv && selected && splitTry && !splitTry.ok ? splitFailText(splitTry.code, selEv.dur) : "";
  const mergeReasons: string[] = [];
  if (selEv && selected && !selEv.rest) {
    // 이웃이 아예 없는 경우(마디 첫·마지막 음)는 버튼 안에 이미 적혀 있어 이유를 반복하지 않는다 — 마디를 넘는 붙임줄일 때만 알린다
    const prevCross = selEv.tie === "stop" || selEv.tie === "continue";
    const nextCross = selEv.tie === "start" || selEv.tie === "continue";
    if (mergePrevTry && !mergePrevTry.ok && (mergePrevTry.code !== "no_pair" || prevCross)) mergeReasons.push(`◀ ${mergeFailText("prev", mergePrevTry.code, easyEvents, selected.ei - 1, selEv)}`);
    if (mergeNextTry && !mergeNextTry.ok && (mergeNextTry.code !== "no_pair" || nextCross)) mergeReasons.push(`▶ ${mergeFailText("next", mergeNextTry.code, easyEvents, selected.ei, selEv)}`);
  }

  return (
    <div className="mt-2 rounded-[14px] border border-line bg-surface2 p-2.5 sm:p-3" data-score-editor>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[0.82rem] font-extrabold">✏️ 악보 고치기{edited ? ` · 수정본 ${edited.revised}회차 저장됨` : " · 처음 초안"}</div>
          <div className="text-[0.68rem] text-muted">
            빠르기 ♩={score.bpm} · {score.beats}/4박자 · 조 {score.key} · {score.bars.length}마디
            {dirty ? " · 저장하지 않은 변경 있음" : ""}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className="btn min-h-[48px] px-4 py-2 text-[0.9rem] font-extrabold" onClick={() => void save()} disabled={saving || reverting || !dirty} data-score-save>
            {saving ? "저장 중… (악보 다시 그리는 중)" : "💾 저장"}
          </button>
          {edited ? (
            <button type="button" className="btn-sub min-h-[44px] px-3 py-2 text-[0.82rem] font-bold" onClick={() => void revert()} disabled={saving || reverting} data-score-revert>
              {reverting ? "되돌리는 중…" : "↩ 처음 초안으로"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-sub min-h-[44px] px-3 py-2 text-[0.82rem] font-bold"
            onClick={() => {
              if (!dirty || window.confirm("저장하지 않은 변경이 있습니다. 버리고 닫을까요?")) {
                stopPlayback(true);
                onClose();
              }
            }}
          >
            닫기
          </button>
        </div>
      </div>

      {err ? (
        <p role="alert" className="mt-2 rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.8rem] font-semibold text-danger">
          {err}
        </p>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 rounded-[10px] border border-good bg-good/10 px-2.5 py-1.5 text-[0.8rem] font-semibold text-good">
          {msg}
        </p>
      ) : null}

      {/* ✋ 쉬운 악보 고치기 — 음표 누르기 → 올리기/내리기/가사 고치기 → 저장 */}
      <div className="mt-2 rounded-2xl border-2 border-primary/40 bg-surface p-2.5" data-score-easy>
        <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
        {locked ? (
          <p role="status" className="mb-1.5 rounded-[10px] border border-primary/40 bg-primary/5 px-2 py-1 text-[0.78rem] font-bold text-primary" data-score-locked-note>
            ⏳ 저장하는 동안에는 잠시 고칠 수 없어요. 끝나면 바로 이어서 고칠 수 있어요.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.95rem] font-black">✋ 쉬운 악보 고치기</span>
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[0.7rem] font-bold text-primary">3단계면 끝</span>
        </div>
        <ol className="mt-1.5 grid gap-0.5 text-[0.86rem] font-bold leading-snug [word-break:keep-all]">
          <li>① 고칠 음표를 누르기</li>
          <li>
            ② <span className="text-primary">▲ 올리기</span> · <span className="text-primary">▼ 내리기</span> · ✂️ 쪼개기 · 🔗 합치기 · 가사 고치기
          </li>
          <li>③ [💾 저장] 누르기 — 저장 전까지 최근 25번까지 되돌릴 수 있어요</li>
        </ol>
        <p className="mt-1 rounded-[10px] border border-line bg-surface2 px-2 py-1 text-[0.76rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-easy-len-guide>
          ✂️ 쪼개기 = 한 음을 반으로 나누기 · 🔗 합치기 = 고른 음과 앞·뒤 음을 하나로 합치기(♪♪ → ♩). 합친 음은 자동으로 골라져 바로 ▲·▼로 음정을 고쳐요.
        </p>

        {hasSatb ? (
          <div className="mt-2" role="group" aria-label="쉬운 편집 — 고칠 부분" data-easy-voices>
            <div className="text-[0.82rem] font-extrabold">고칠 부분</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {voices.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={voice === v}
                  className={`min-h-[48px] min-w-[76px] rounded-full border-2 px-3 text-[0.9rem] font-extrabold ${voice === v ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
                  onClick={() => {
                    setVoice(v);
                    setSelected(null);
                    setEasyBar(Math.max(0, Math.min(easyBar, getVoiceBars(score, v).length - 1)));
                  }}
                  data-easy-voice={v}
                >
                  {v === "melody" ? "멜로디(1부)" : VOICE_LABEL[v]}
                </button>
              ))}
            </div>
            {twinsSynced ? (
              <p className="mt-1 text-[0.72rem] leading-snug text-muted" data-easy-sync-note="same">
                💡 멜로디(1부)를 고치면 4부·2부 소프라노에도 함께 반영돼요(지금 같은 음). 알토·테너·베이스는 위에서 골라 고치세요.
              </p>
            ) : (
              <p className="mt-1 rounded-[10px] border border-gold bg-gold/10 px-2 py-1 text-[0.72rem] font-semibold leading-snug text-gold" data-easy-sync-note="diff">
                ⚠️ 지금은 멜로디(1부)와 4부·2부 소프라노가 달라서, 멜로디를 고쳐도 소프라노에는 자동 반영되지 않아요. 소프라노를 직접 고르거나, ‘솔로 멜로디 옥타브’를 ‘원음’으로 되돌린 뒤 고치세요.
              </p>
            )}
          </div>
        ) : null}

        <div className="mt-2 flex items-center justify-between gap-1.5" data-easy-bar-nav>
          <button
            type="button"
            className="btn-sub min-h-[48px] min-w-[96px] px-2 text-[0.86rem] font-extrabold"
            disabled={easySafeBar <= 0}
            onClick={() => {
              setEasyBar(Math.max(0, easySafeBar - 1));
              setSelected(null);
            }}
            data-easy-prev
          >
            ◀ 이전 마디
          </button>
          <span className="text-[0.95rem] font-black" data-easy-barinfo>
            마디 {easySafeBar + 1} / {bars.length}
          </span>
          <button
            type="button"
            className="btn-sub min-h-[48px] min-w-[96px] px-2 text-[0.86rem] font-extrabold"
            disabled={easySafeBar >= bars.length - 1}
            onClick={() => {
              setEasyBar(Math.min(bars.length - 1, easySafeBar + 1));
              setSelected(null);
            }}
            data-easy-next
          >
            다음 마디 ▶
          </button>
        </div>
        <label className="mt-1.5 flex items-center gap-2 text-[0.78rem] font-bold text-muted">
          마디 바로 가기
          <select
            aria-label="쉬운 편집 — 마디 고르기"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border-2 border-line bg-surface px-2 text-[0.86rem] font-bold text-ink"
            value={easySafeBar}
            onChange={(e) => {
              setEasyBar(Number(e.target.value));
              setSelected(null);
            }}
            data-easy-bar-select
          >
            {bars.map((_, i) => (
              <option key={i} value={i}>
                {i + 1}번 마디
              </option>
            ))}
          </select>
        </label>

        <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-5" role="group" aria-label="이 마디의 음표 — 누르면 고를 수 있어요" data-easy-notes>
          {easyEvents.map((ev, ei) => {
            const sel = selected?.bi === easySafeBar && selected.ei === ei;
            if (ev.rest) {
              return (
                <button
                  key={ei}
                  type="button"
                  aria-pressed={sel}
                  className={`flex min-h-[56px] items-center justify-center rounded-2xl border-2 border-dashed px-2 text-[0.82rem] font-bold ${sel ? "border-primary text-primary" : "border-line text-muted"}`}
                  onClick={() => setSelected({ bi: easySafeBar, ei })}
                  data-easy-note={`${easySafeBar + 1}-${ei + 1}`}
                  data-easy-rest="1"
                >
                  쉼표
                </button>
              );
            }
            const fl = flash === `${easySafeBar}-${ei}`;
            return (
              <button
                key={ei}
                type="button"
                aria-pressed={sel}
                className={`flex min-h-[60px] flex-col items-center justify-center rounded-2xl border-2 px-2 py-1 transition ${sel ? "border-primary bg-primary text-white" : fl ? "border-good bg-good/15 text-ink" : "border-line bg-surface2 text-ink"}`}
                onClick={() => {
                  setSelected({ bi: easySafeBar, ei });
                  setCursor({ bar: easySafeBar, slot: ev.pos ?? 0 });
                }}
                data-easy-note={`${easySafeBar + 1}-${ei + 1}`}
              >
                <span className="text-[1.08rem] font-extrabold leading-tight">{ev.lyric || "♪"}</span>
                <span className="text-[0.8rem] font-bold leading-tight">{noteDisplay(ev)}</span>
                <span className="text-[0.58rem] font-semibold opacity-70">{ei + 1}번째 음</span>
              </button>
            );
          })}
        </div>

        {tieCleanInfo.count > 0 ? (
          <button
            type="button"
            className="mt-1.5 min-h-[48px] w-full rounded-2xl border-2 border-dashed border-primary/60 bg-primary/5 px-2 text-[0.88rem] font-extrabold text-primary disabled:opacity-40"
            onClick={easyCleanTies}
            data-easy-tie-clean
          >
            ♩ 같은 음 붙임줄 정리 — 이 마디 {tieCleanInfo.count}곳을 음표 하나로
          </button>
        ) : null}

        {tieConflicts.length > 0 ? (
          <p className="mt-1.5 rounded-2xl border border-gold bg-gold/10 px-2 py-1.5 text-[0.78rem] font-semibold leading-snug text-gold [word-break:keep-all]" data-easy-tie-lyric-warn>
            ⚠️ 붙임줄인데 가사가 둘로 나뉜 곳이 {tieConflicts.length}곳 있어요 — 가사를 지우지 않으려고 자동으로 합치지 않았어요. 두 음 중 하나를 눌러 확인한 뒤 ◀ 앞 음으로 합치기 / 뒤 음으로 합치기 ▶로 골라 합치세요.
          </p>
        ) : null}

        {selEv && selected ? (
          <div className="mt-2 rounded-2xl border-2 border-primary/50 bg-surface2 p-2" data-easy-panel>
            <div className="text-[0.9rem] font-extrabold" data-easy-selected-label>
              ② 고른 음: {easySafeBar + 1}번 마디 {selected.ei + 1}번째 — {selEv.rest ? "쉼표" : `${noteDisplay(selEv)} · 가사 “${selEv.lyric ?? ""}”`}{" "}
              <span className="text-[0.78rem] font-bold text-muted">({DUR_NAME[selEv.dur] ?? `${selEv.dur}칸`})</span>
            </div>
            {!selEv.rest ? (
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  className="min-h-[56px] rounded-2xl border-2 border-line bg-surface px-2 text-[0.95rem] font-extrabold"
                  onClick={() => easyShiftPitch(-1)}
                  data-easy-down
                >
                  ▼ 반음 내리기
                </button>
                <button
                  type="button"
                  className="min-h-[56px] rounded-2xl border-2 border-line bg-surface px-2 text-[0.95rem] font-extrabold"
                  onClick={() => easyShiftPitch(1)}
                  data-easy-up
                >
                  ▲ 반음 올리기
                </button>
                <button
                  type="button"
                  className="min-h-[48px] rounded-2xl border-2 border-line bg-surface px-2 text-[0.86rem] font-extrabold"
                  onClick={() => easyShiftOctave(-1)}
                  data-easy-oct-down
                >
                  ▼ 한 옥타브 낮게
                </button>
                <button
                  type="button"
                  className="min-h-[48px] rounded-2xl border-2 border-line bg-surface px-2 text-[0.86rem] font-extrabold"
                  onClick={() => easyShiftOctave(1)}
                  data-easy-oct-up
                >
                  ▲ 한 옥타브 높게
                </button>
              </div>
            ) : null}

            {/* ✂️ 쪼개기 · 🔗 합치기 — 고른 음 기준, 마디 총 길이는 그대로 */}
            <div className="mt-2 rounded-xl border-2 border-line bg-surface p-2" data-easy-len>
              <div className="text-[0.86rem] font-extrabold">
                ✂️ 쪼개기 · 🔗 합치기 <span className="text-[0.68rem] font-bold text-muted">— 마디 총 길이는 그대로</span>
              </div>
              <button
                type="button"
                className="mt-1.5 min-h-[52px] w-full rounded-2xl border-2 border-line bg-surface px-2 text-[0.92rem] font-extrabold disabled:opacity-40"
                onClick={easySplit}
                disabled={!splitTry || !splitTry.ok}
                data-easy-split
              >
                ✂️ 반으로 쪼개기{splitTry && splitTry.ok && selEv ? ` — ${DUR_NAME[selEv.dur]} → ${DUR_NAME[halfDurOf(selEv.dur) ?? 0]} 2개` : ""}
              </button>
              {splitWhy ? (
                <p className="mt-1 text-[0.72rem] font-semibold leading-snug text-gold [word-break:keep-all]" data-easy-split-why>
                  {splitWhy}
                </p>
              ) : (
                <p className="mt-1 text-[0.7rem] leading-snug text-muted [word-break:keep-all]">
                  같은 높이 두 음으로 반씩 나눠요 — 가사는 앞 음에, 새 뒷음은 빈 가사.
                </p>
              )}
              {!selEv.rest ? (
                <>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      className="min-h-[56px] rounded-2xl border-2 border-line bg-surface px-1.5 text-[0.86rem] font-extrabold leading-tight [word-break:keep-all] disabled:opacity-40"
                      onClick={() => easyMerge("prev")}
                      disabled={!mergePrevTry || !mergePrevTry.ok}
                      data-easy-merge-prev
                    >
                      ◀ 앞 음으로 합치기
                      <span className="block text-[0.7rem] font-bold text-muted">
                        {selPrevEv ? (selPrevEv.rest ? "앞이 쉼표" : `${noteDisplay(selPrevEv)} 높이·가사`) : "이 마디 첫 음"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="min-h-[56px] rounded-2xl border-2 border-line bg-surface px-1.5 text-[0.86rem] font-extrabold leading-tight [word-break:keep-all] disabled:opacity-40"
                      onClick={() => easyMerge("next")}
                      disabled={!mergeNextTry || !mergeNextTry.ok}
                      data-easy-merge-next
                    >
                      뒤 음으로 합치기 ▶
                      <span className="block text-[0.7rem] font-bold text-muted">
                        {selNextEv ? (selNextEv.rest ? "뒤가 쉼표" : `${noteDisplay(selNextEv)} 높이·가사`) : "이 마디 마지막 음"}
                      </span>
                    </button>
                  </div>
                  {mergeReasons.length > 0 ? (
                    <p className="mt-1 text-[0.72rem] font-semibold leading-snug text-gold [word-break:keep-all]" data-easy-merge-why>
                      {mergeReasons.join(" ")}
                    </p>
                  ) : null}
                  <p className="mt-1 text-[0.7rem] leading-snug text-muted [word-break:keep-all]">
                    ◀은 앞 음 높이·가사로, ▶는 뒤 음 높이·가사로 하나가 돼요(이음줄·붙임줄도 정리).
                  </p>
                </>
              ) : (
                <p className="mt-1 text-[0.72rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-easy-merge-rest-note>
                  쉼표는 합칠 수 없어요 — 아래 ‘음표로 바꾸기’를 누르면 그 자리에 음표가 생겨요.
                </p>
              )}
            </div>

            {!selEv.rest ? (
              <label className="mt-2 block text-[0.84rem] font-extrabold">
                가사 고치기
                <input
                  aria-label="쉬운 편집 가사"
                  className="mt-1 min-h-[48px] w-full rounded-xl border-2 border-line bg-surface px-3 text-[1rem] font-bold"
                  maxLength={16}
                  placeholder="이 음의 가사"
                  value={selEv.lyric ?? ""}
                  onChange={(e) => patchEvent(selected.bi, selected.ei, (x) => ({ ...x, lyric: e.target.value }), false, `lyric:${voice}:${selected.bi}:${selected.ei}`)}
                  data-easy-lyric
                />
              </label>
            ) : null}
            <button
              type="button"
              className="mt-1.5 min-h-[48px] w-full rounded-2xl border-2 border-line bg-surface px-2 text-[0.86rem] font-extrabold"
              onClick={easyToggleRest}
              data-easy-rest-toggle
            >
              {selEv.rest ? "음표로 바꾸기" : "쉼표로 바꾸기"}
            </button>
          </div>
        ) : (
          <p className="mt-2 rounded-xl border border-dashed border-line bg-surface2 px-2.5 py-2 text-[0.82rem] font-bold text-muted" data-easy-hint>
            👆 ① 위에서 고칠 음표를 누르면 <b>▲ 올리기 · ▼ 내리기 · ✂️ 쪼개기 · 🔗 합치기 · 가사 고치기</b> 버튼이 여기에 나타나요.
          </p>
        )}

        <div className="mt-2 grid gap-1.5">
          <button
            type="button"
            className="btn min-h-[52px] w-full rounded-2xl px-3 text-[1rem] font-black disabled:opacity-50"
            onClick={() => void save()}
            disabled={saving || reverting || !dirty}
            data-easy-save
          >
            {saving ? "저장 중… (악보 다시 그리는 중)" : dirty ? "💾 저장하기" : edited ? `✅ 저장됨 (수정본 ${edited.revised}회차)` : "💾 저장하기 (바꾼 내용 없음)"}
          </button>
          {dirty || undoCount > 0 ? (
            <button
              type="button"
              className="btn-sub min-h-[46px] w-full rounded-2xl px-3 text-[0.86rem] font-extrabold disabled:opacity-40"
              onClick={undoLast}
              disabled={undoCount === 0 || saving}
              data-easy-undo
            >
              ↩ 방금 한 수정 되돌리기{undoCount > 0 ? ` (${undoCount}번)` : ""}
            </button>
          ) : null}
        </div>
        </fieldset>
      </div>

      <details className="mt-2 rounded-[12px] border border-line bg-surface" data-score-advanced>
        <summary className="cursor-pointer px-2.5 py-2 text-[0.8rem] font-extrabold">🔧 자세히 고치기 — 음이름·임시표·길이·코드·조옮김·검산 재생·4부 연습·파일</summary>
        <fieldset disabled={locked} className="m-0 min-w-0 border-0 px-1 pb-1">

      {/* AI 자체 검산 요약 바 */}
      {summary ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.74rem]" data-score-review-summary>
          <span className="font-extrabold">🔎 AI 검산 요약</span>
          {hasConf ? (
            <>
              <span>
                전체 <b>{summary.total_notes}</b>개
              </span>
              <span className="text-muted">·</span>
              <span>
                검토 필요 <b className={needReview > 0 ? "text-gold" : "text-good"}>{needReview}</b>개
                <span className="ml-1 text-[0.66rem] text-muted">
                  (🟡 {summary.warn_count} · 🔴 {summary.bad_count})
                </span>
              </span>
              <span className="text-muted">·</span>
              <span>
                의심 마디 <b>{summary.review_bars.length}</b>개
              </span>
              {(summary.pitch_suspects + summary.rhythm_suspects + summary.lyric_suspects) > 0 ? (
                <span className="text-[0.66rem] text-muted">
                  음정 {summary.pitch_suspects} · 박자 {summary.rhythm_suspects} · 가사 {summary.lyric_suspects}
                </span>
              ) : null}
              {summary.review_bars.length > 0 ? (
                <button type="button" className="btn-sub ml-auto px-2 py-0.5 text-[0.72rem]" onClick={gotoNextSuspect} data-score-next-suspect>
                  다음 의심 마디 →
                </button>
              ) : (
                <span className="ml-auto text-[0.72rem] font-bold text-good">검토 필요 없음</span>
              )}
              <span className="w-full text-[0.62rem] text-muted">🟢 정상 · 🟡 검토 · 🔴 불일치 의심 — 엔진이 추출한 음높이·박자·가사 정렬을 견준 AI 자체 검산입니다. 최종 확인은 직접 해 주세요.</span>
            </>
          ) : (
            <span className="text-[0.7rem] text-muted">
              전체 {summary.total_notes}개 · 이 악보는 신뢰도 정보가 없는 이전 버전 초안입니다(음표 중립 표시).
            </span>
          )}
        </div>
      ) : null}

      {/* 혼성 4부 화성 자동 교정 배지 */}
      {hasSatb && harmony ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem]" data-score-harmony>
          <span className="font-extrabold">🎼 화성 자동 교정</span>
          <span>
            <b>{harmony.fixed_count}</b>곳 수정
          </span>
          <span className="text-muted">·</span>
          <span>
            남은 확인 <b>{harmony.remaining_bars.length}</b>마디
          </span>
          {harmony.unison_fallbacks ? (
            <>
              <span className="text-muted">·</span>
              <span>유니즌/옥타브 폴백 {harmony.unison_fallbacks}곳</span>
            </>
          ) : null}
          <span className="w-full text-[0.62rem] text-muted">화성학 규칙 기반 자동 교정(음역·성부 교차·불협화음·병행 5·8도)이며 예술적 대위법이 아닙니다. 소프라노(원곡 멜로디)는 건드리지 않습니다.</span>
        </div>
      ) : null}

      {Object.keys(files).length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-score-files>
          {Object.entries(files).map(([k, u]) => (
            <ScoreFileButton key={k} fileKey={k} name={scoreFileName(score.title, k)} url={u} streamUrl={streamFiles[k]} className="btn-sub px-2.5 py-1 text-[0.74rem]">
              ⬇ {SCORE_FILE_LABEL[k] ?? k}
            </ScoreFileButton>
          ))}
          <span className="text-[0.66rem] text-muted">고친 내용이 반영된 PDF·MusicXML·MIDI·검산·파트 연습 음원입니다 — 누르면 원하는 폴더를 골라 저장할 수 있어요.</span>
        </div>
      ) : null}
      {missingFiles.length > 0 ? (
        <p role="alert" className="mt-1.5 rounded-[10px] border border-gold bg-gold/10 px-2.5 py-1.5 text-[0.72rem] font-semibold text-gold" data-score-missing-files>
          수정본에서 아래 파일이 빠져 있어 목록에서 뺐습니다(최초 초안 음원으로 대신 보여 주지 않습니다): {missingFiles.map((k) => SCORE_FILE_LABEL[k] ?? k).join(", ")}. 다시 저장하면 수정본 기준으로 새로 만듭니다.
        </p>
      ) : null}

      {/* 원클릭 조옮김 + 옥타브 빠른 선택 */}
      <div className="mt-2.5 grid gap-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-1.5" data-score-transpose>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1 text-[0.74rem] font-bold">
            조옮김(반음)
            <select aria-label="조옮김 반음" className="score-ctl text-[0.74rem]" value={transposeN} onChange={(e) => setTransposeN(Number(e.target.value))} data-score-transpose-select>
              {Array.from({ length: 25 }, (_, i) => i - 12).map((n) => (
                <option key={n} value={n}>
                  {n > 0 ? `+${n}` : n}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" disabled={transposeN === 0} onClick={applyTranspose} data-score-transpose-apply>
            조옮김 적용
          </button>
          <span className="text-[0.64rem] text-muted">음표·코드·조표를 함께 옮깁니다(음역을 벗어나면 거절)</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5" role="group" aria-label="옥타브 선택" data-score-editor-octave>
          <span className="text-[0.74rem] font-bold">솔로 멜로디 옥타브</span>
          {([-1, 0, 1] as const).map((off) => {
            const on = octaveUsed === off;
            return (
              <button
                key={off}
                type="button"
                aria-pressed={on}
                className={`min-h-[40px] min-w-[48px] rounded-full border px-3 text-[0.76rem] font-bold ${on ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
                onClick={() => applyOctave(off)}
                data-score-editor-octave-btn={off}
              >
                {off === -1 ? "−1" : off === 0 ? "원음" : "+1"}
              </button>
            );
          })}
          <span className="text-[0.64rem] leading-snug text-muted [word-break:keep-all]">누르면 바로 악보가 한 옥타브 옮겨져요(4부·2부는 그대로) · [원음]은 처음 위치로 되돌리기 (저장 전까지는 바꿔 볼 수 있어요)</span>
        </div>
      </div>

      {/* 검산 재생 (Web Audio API) */}
      <div className="mt-2 rounded-[10px] border border-line bg-surface px-2.5 py-2" data-score-player>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.74rem] font-extrabold">🎧 검산 재생</span>
          <button
            type="button"
            className="btn px-2.5 py-1 text-[0.74rem]"
            onClick={() => (playingKind === "melody" ? stopPlayback(true) : void startPlayback("melody", cursor))}
            disabled={loadingAudio}
            data-score-play
          >
            {loadingAudio ? "보컬 불러오는 중…" : playingKind === "melody" ? "⏹ 정지" : "▶ 멜로디 피아노"}
          </button>
          <label className={`flex items-center gap-1 text-[0.72rem] font-semibold ${hasVocal && !lrMode ? "" : "opacity-50"}`}>
            <input type="checkbox" checked={withVocal && hasVocal && !lrMode} disabled={!hasVocal || lrMode} onChange={(e) => setWithVocal(e.target.checked)} data-score-with-vocal /> 🎤 원곡 보컬 함께
          </label>
          <button
            type="button"
            className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${lrMode ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
            disabled={!hasVocal}
            onClick={() => setLrMode((v) => !v)}
            title={hasVocal ? "왼쪽 귀=악보 피아노, 오른쪽 귀=원곡 보컬 (이어폰 권장)" : "이 악보에는 원곡 보컬 파일이 없습니다(새로 만든 악보부터 제공)"}
            data-score-lr
            aria-pressed={lrMode}
          >
            🎧 L/R 검산 (L:피아노 · R:보컬)
          </button>
          <button
            type="button"
            className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${loopMode ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
            onClick={() => setLoopMode((v) => !v)}
            aria-pressed={loopMode}
            data-score-loop
            title="지금 선택한 마디를 반복 재생합니다"
          >
            🔁 반복
          </button>
          <label className="flex items-center gap-1 text-[0.72rem] font-bold">
            속도
            <select aria-label="재생 속도" className="score-ctl text-[0.72rem]" value={rate} onChange={(e) => setRate(Number(e.target.value) as 0.5 | 0.75 | 1)} data-score-speed>
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
            </select>
          </label>
          <label
            className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.7rem] font-bold ${pitchLock ? "border-primary/60 bg-primary/10 text-primary" : "border-line bg-surface2 text-muted"}`}
            title="0.5x·0.75x 로 느리게 들어도 음 높이는 그대로(피치 유지) 둡니다. 끄면 예전처럼 음이 내려가는 소리로 듣습니다."
          >
            <input type="checkbox" checked={pitchLock} onChange={(e) => setPitchLock(e.target.checked)} data-score-pitch-lock /> 🎵 음정 고정
          </label>
          <span className="ml-auto text-[0.64rem] text-muted" data-score-now-playing>
            {isPlaying && playPos ? `▶ ${playPos.bar + 1}번 마디` : cursor.bar >= 0 ? `커서: ${cursor.bar + 1}번 마디` : ""}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="flex items-center gap-1.5 text-[0.7rem] font-semibold">
            L(피아노) <input type="range" min={0} max={100} value={Math.round(volL * 100)} onChange={(e) => setVolL(Number(e.target.value) / 100)} className="w-24" aria-label="L 피아노 볼륨" data-score-vol-l />
            <span className="w-8 text-right tabular-nums text-muted">{Math.round(volL * 100)}%</span>
          </label>
          <label className="flex items-center gap-1.5 text-[0.7rem] font-semibold">
            R(보컬){" "}
            <input type="range" min={0} max={100} value={Math.round(volR * 100)} onChange={(e) => setVolR(Number(e.target.value) / 100)} className="w-24" aria-label="R 보컬 볼륨" disabled={!hasVocal} data-score-vol-r />
            <span className="w-8 text-right tabular-nums text-muted">{Math.round(volR * 100)}%</span>
          </label>
        </div>
        <p className="mt-1 text-[0.64rem] leading-relaxed text-muted">
          지금 편집 중인 악보로 바로 합성해 들려드립니다. 오선지를 누르면 그 지점부터 이어서 재생합니다(재생 중이면 그 마디부터 다시).{" "}
          {hasVocal ? "L/R 검산은 이어폰을 끼고 들으세요." : "원곡 보컬 파일이 없는 이전 악보는 피아노만 들립니다."}{" "}
          <span data-score-pitch-lock-note>
            {pitchLock
              ? "0.5x·0.75x 느린 재생은 음정 고정으로 음 높이를 그대로 유지합니다(멜로디 피아노·원곡 보컬·L/R 검산·4부 연습 모두)."
              : rate < 1
                ? `음정 고정이 꺼져 있어 ${rate}x에서는 음이 ${rate === 0.5 ? "한 옥타브" : "완전4도"} 아래로 내려갑니다.`
                : "음정 고정이 꺼져 있습니다(1.0x에서는 차이가 없고, 0.5x·0.75x에서 음이 내려갑니다)."}
          </span>
        </p>
      </div>

      {/* 혼성 4부 합창 연습 */}
      {hasSatb ? (
        <div className="mt-2 rounded-[10px] border border-line bg-surface px-2.5 py-2" data-score-choir>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.74rem] font-extrabold">🎼 4부 합창 연습</span>
            <span className="text-[0.66rem] text-muted">{SATB_ORIGIN_NOTE}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="btn px-2.5 py-1 text-[0.74rem]"
              onClick={() => (playingKind === "satb" ? stopPlayback(true) : void startPlayback("satb", cursor))}
              data-score-satb-play
            >
              {playingKind === "satb" ? "⏹ 4부 연습 정지" : "▶ 4부 연습 재생"}
            </button>
            <label className="flex items-center gap-1 text-[0.72rem] font-bold">
              내 파트
              <select aria-label="내 파트" className="score-ctl text-[0.72rem]" value={member} onChange={(e) => setMember(e.target.value as Part)} data-score-member>
                {PARTS.map((v) => (
                  <option key={v} value={v}>
                    {VOICE_LABEL[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label="파트별 연습 프리셋">
            {(
              [
                ["all", "전체"],
                ["only", "내 파트만"],
                ["loud", "내 파트 크게"],
                ["minus", "내 파트 빼고"],
              ] as const
            ).map(([m, label]) => (
              <button key={m} type="button" className="btn-sub px-2 py-0.5 text-[0.7rem]" onClick={() => applyMixPreset(m)} data-score-preset={m}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-1.5 grid gap-1">
            {PARTS.map((v) => (
              <div key={v} className="flex items-center gap-1.5 text-[0.7rem]">
                <span className="w-12 font-bold">
                  {VOICE_LABEL[v]}
                  {v === member ? " ★" : ""}
                </span>
                <button
                  type="button"
                  className="btn-sub !px-1.5 !py-0.5 text-[0.66rem]"
                  aria-label={`${VOICE_LABEL[v]} 음소거`}
                  onClick={() => setMix((m) => ({ ...m, [v]: m[v] > 0 ? 0 : 1 }))}
                  data-score-mute={v}
                >
                  {mix[v] > 0 ? "🔊" : "🔇"}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(mix[v] * 100)}
                  onChange={(e) => setMix((m) => ({ ...m, [v]: Number(e.target.value) / 100 }))}
                  className="w-28 min-w-0 flex-1"
                  aria-label={`${VOICE_LABEL[v]} 볼륨`}
                  data-score-part-vol={v}
                />
                <span className="w-8 text-right tabular-nums text-muted">{Math.round(mix[v] * 100)}%</span>
              </div>
            ))}
          </div>
          <p className="mt-1 text-[0.64rem] text-muted">
            실시간 Web Audio 로 4부를 각각 합성하므로 편집한 음도 그대로 들립니다. 파트별 연습 MP3(내 파트 강조·내 파트 빼고)도 저장한 수정본 악보 기준으로 다시 만들어 위 파일 목록에서 내려받을 수 있습니다.
          </p>
        </div>
      ) : null}

      {hasSatb ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <div className="flex gap-1" role="tablist" aria-label="편집할 파트">
            {voices.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={voice === v}
                className={`rounded-full border px-3 py-1 text-[0.74rem] font-bold ${voice === v ? "border-primary bg-primary text-white" : "border-line bg-surface text-muted"}`}
                onClick={() => {
                  setVoice(v);
                  setPage(0);
                  setSelected(null);
                }}
              >
                {VOICE_LABEL[v]}
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap gap-1">
            <button
              type="button"
              className={`rounded-full border px-2.5 py-1 text-[0.7rem] font-bold ${viewMode === "part" ? "border-primary bg-primary text-white" : "border-line bg-surface text-muted"}`}
              onClick={() => {
                setViewMode("part");
                setPage(0);
              }}
              data-score-view="part"
            >
              📱 파트별 보기(크게)
            </button>
            <button
              type="button"
              className={`rounded-full border px-2.5 py-1 text-[0.7rem] font-bold ${viewMode === "full" ? "border-primary bg-primary text-white" : "border-line bg-surface text-muted"}`}
              onClick={() => {
                setViewMode("full");
                setPage(0);
              }}
              data-score-view="full"
            >
              📖 총보(4부)
            </button>
          </div>
        </div>
      ) : null}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)} data-score-prev>
          ◀ 이전 마디
        </button>
        <span className="text-[0.74rem] font-bold">
          마디 {start + 1}–{Math.min(start + perPage, bars.length)} / {bars.length}
        </span>
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)} data-score-next>
          다음 마디 ▶
        </button>
      </div>

      {/* 총보(4부 함께 보기) */}
      {hasSatb && viewMode === "full" ? (
        <div className="mt-1.5 grid gap-1.5">
          {visible.map((_, k) => {
            const bi = start + k;
            return (
              <div key={`full-${bi}`} className="rounded-[10px] border border-line bg-surface px-1.5 py-1 text-ink" data-score-bar={bi + 1} data-full-score>
                <div className="flex items-center justify-between text-[0.7rem] font-bold">
                  <span>{bi + 1}번 마디 (총보)</span>
                  <span className="text-[0.62rem] text-muted">소프라노=원곡 추출 · 알토·테너·베이스=AI 편곡</span>
                </div>
                <div className="mt-1 grid gap-0.5">
                  {PARTS.map((v) => (
                    <div key={v} className={`flex items-center gap-1 rounded-[6px] px-1 ${v === member ? "bg-primary/5" : ""}`} data-full-part={v}>
                      <span className="w-12 shrink-0 text-[0.68rem] font-bold">
                        {VOICE_LABEL[v]}
                        {v === member ? " ★" : ""}
                      </span>
                      <div className="min-w-0 flex-1">
                        <BarPreview bar={(score.satb?.[v] ?? [])[bi] ?? { events: [], chords: [] }} index={bi} beats={score.beats} clef={v === "B" ? "bass" : "treble"} playSlot={activeSlotFor(bi)} onSeek={(slot) => seekTo(bi, slot)} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`mt-1.5 grid gap-1.5 ${hasSatb ? "" : "sm:grid-cols-2"}`}>
          {visible.map((bar, k) => {
            const bi = start + k;
            const isSel = cursor.bar === bi;
            return (
              <div
                key={`${voice}-${bi}`}
                className={`rounded-[10px] border bg-surface px-1.5 py-1 text-ink ${isSel ? "border-primary" : "border-line"}`}
                data-score-bar={bi + 1}
                data-selected={isSel ? "1" : undefined}
              >
                <button type="button" className="w-full text-left" onClick={() => seekTo(bi, 0)} title="이 마디를 누르면 이 마디 처음부터 재생합니다" data-score-bar-select={bi + 1}>
                  <BarPreview bar={bar} index={bi} beats={score.beats} clef={clefOf(voice)} playSlot={activeSlotFor(bi)} onSeek={(slot) => seekTo(bi, slot)} />
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-1 border-t border-line pt-1.5">
                  <span className="text-[0.68rem] font-bold text-muted">코드</span>
                  {bar.chords.map((c, ci) => (
                    <span key={ci} className="inline-flex items-center gap-0.5">
                      <select
                        aria-label="코드 위치(박)"
                        className="score-ctl text-[0.7rem]"
                        value={c.beat}
                        onChange={(e) => {
                          const beat = Number(e.target.value);
                          if (!bar.chords.some((o, x) => x !== ci && o.beat === beat)) setChord(bi, ci, { beat }, true);
                        }}
                      >
                        {Array.from({ length: score.beats }, (_, b) => (
                          <option key={b} value={b}>
                            {b + 1}박
                          </option>
                        ))}
                      </select>
                      <ChordInput
                        value={c.symbol}
                        onCommit={(symbol) => {
                          setErr("");
                          setChord(bi, ci, { symbol }, true);
                        }}
                        onInvalid={(typed) => setErr(`'${typed}' 코드는 아직 쓸 수 없어 ${c.symbol}(으)로 두었습니다. 쓸 수 있는 예: C, Am, F#m, Bb, G7, Cmaj7, Dm7, Gsus4`)}
                      />
                      <button type="button" aria-label="코드 삭제" className="btn-sub px-1.5 py-0.5 text-[0.7rem]" onClick={() => setBar(bi, { events: bar.events, chords: bar.chords.filter((_, x) => x !== ci) })}>
                        ×
                      </button>
                    </span>
                  ))}
                  {bar.chords.length < score.beats ? (
                    <button type="button" className="btn-sub px-1.5 py-0.5 text-[0.68rem]" onClick={() => addChord(bi)}>
                      + 코드
                    </button>
                  ) : null}
                  <span className="ml-auto text-[0.62rem] text-muted">예: C, Am, F#m, Bb, G7</span>
                </div>
                <div className="mt-1 grid gap-1">
                  {bar.events.map((ev, ei) => {
                    const grade = noteGrade(ev);
                    const ring = grade === "bad" ? { boxShadow: "0 0 0 1.5px rgba(239,68,68,.65)" } : grade === "warn" ? { boxShadow: "0 0 0 1.5px rgba(245,158,11,.65)" } : undefined;
                    return (
                      <div key={ei} className="flex flex-wrap items-center gap-1 rounded-[8px] border border-line/70 px-1 py-1" data-score-event={`${bi + 1}-${ei + 1}`} data-score-conf={grade} style={ring}>
                        <span className="w-4 text-right font-mono text-[0.62rem] text-muted">{ei + 1}</span>
                        {!ev.rest ? (
                          <span
                            className="text-[0.72rem] leading-none"
                            title={grade === "neutral" ? "이전 버전이라 신뢰도 정보 없음" : grade === "ok" ? "검산 정상" : `검산 ${grade === "bad" ? "불일치 의심" : "검토"}${ev.issue && ev.issue !== "ok" ? " · " + ISSUE_LABEL[ev.issue] : ""}${typeof ev.confidence === "number" ? ` (${ev.confidence.toFixed(2)})` : ""}`}
                            data-score-badge
                          >
                            {grade === "neutral" ? "⚪" : grade === "ok" ? "🟢" : grade === "warn" ? "🟡" : "🔴"}
                            {grade !== "neutral" && grade !== "ok" && ev.issue && ev.issue !== "ok" ? <span className="ml-0.5 text-[0.58rem] text-muted">{ISSUE_LABEL[ev.issue]}</span> : null}
                          </span>
                        ) : (
                          <span className="w-4" />
                        )}
                        {ev.rest ? (
                          <span className="min-w-[70px] text-[0.74rem] font-bold text-muted">쉼표</span>
                        ) : (
                          <>
                            <select aria-label="음이름" className="score-ctl text-[0.74rem] font-bold" value={ev.step} onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, step: e.target.value as NoteStep }))}>
                              {STEPS.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                            <select aria-label="임시표" className="score-ctl text-[0.74rem]" value={ev.alter ?? 0} onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, alter: Number(e.target.value) as Alter }))}>
                              {ev.alter === -2 ? <option value={-2}>♭♭</option> : null}
                              <option value={-1}>♭ (-)</option>
                              <option value={0}>♮</option>
                              <option value={1}>♯ (+)</option>
                              {ev.alter === 2 ? <option value={2}>𝄪 (겹올림)</option> : null}
                            </select>
                            <select aria-label="옥타브" className="score-ctl text-[0.74rem]" value={ev.octave ?? 4} onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, octave: Number(e.target.value) }))}>
                              {[2, 3, 4, 5, 6, 7].map((o) => (
                                <option key={o} value={o}>
                                  {o}옥
                                </option>
                              ))}
                            </select>
                            <button type="button" aria-label="반음 내림" className="btn-sub px-1.5 py-0.5 text-[0.72rem] font-bold" onClick={() => shiftSemitone(bi, ei, -1)}>
                              ♭
                            </button>
                            <button type="button" aria-label="반음 올림" className="btn-sub px-1.5 py-0.5 text-[0.72rem] font-bold" onClick={() => shiftSemitone(bi, ei, 1)}>
                              ♯
                            </button>
                            <span className="font-mono text-[0.68rem] text-muted" aria-label="현재 음">
                              {noteDisplay(ev)}
                            </span>
                          </>
                        )}
                        <select
                          aria-label="길이"
                          className="score-ctl text-[0.7rem]"
                          value={ev.dur}
                          disabled={ev.rest}
                          title={ev.rest ? "쉼표 길이는 남은 자리에 자동으로 맞춰지므로 직접 바꾸지 않습니다" : undefined}
                          onChange={(e) => patchEvent(bi, ei, (x) => ({ ...x, dur: Number(e.target.value) }))}
                        >
                          {ALLOWED_DUR.map((d) => (
                            <option key={d} value={d}>
                              {DUR_LABEL[d]}
                            </option>
                          ))}
                        </select>
                        {!ev.rest ? (
                          <input
                            aria-label="가사"
                            className="score-ctl text-[0.74rem]"
                            style={{ width: 68 }}
                            placeholder="가사"
                            maxLength={16}
                            value={ev.lyric ?? ""}
                            onChange={(e) => patchEvent(bi, ei, (x) => ({ ...x, lyric: e.target.value }), false, `lyric:${voice}:${bi}:${ei}`)}
                            onBlur={() => setBar(bi, { events: bars[bi].events, chords: bars[bi].chords }, true, `lyric:${voice}:${bi}:${ei}`)}
                          />
                        ) : null}
                        <button type="button" className="btn-sub ml-auto px-1.5 py-0.5 text-[0.66rem]" onClick={() => toggleRest(bi, ei)}>
                          {ev.rest ? "음표로" : "쉼표로"}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 text-right text-[0.62rem] text-muted">
                  이 마디 합 {bar.events.reduce((a, e) => a + e.dur, 0)}/{score.beats * 4}칸 · 길이를 바꾸면 빈칸은 쉼표로 채워지고, 한 마디를 넘기는 변경은 막혀 경고합니다 (쉼표는 남은 자리로 자동 조정)
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
        고치고 <b>저장</b>을 누르면 수정본으로 PDF·MusicXML·요약 PDF·MIDI·L/R 검산 음원을 다시 만들어 드립니다. 수정·저장은 악보 횟수를 차감하지 않습니다(저장은 1시간 20번, 하루 40번까지). 처음 초안은 그대로 남아 있어 언제든 되돌릴 수 있습니다. MuseScore에서 더 세밀하게 고치려면 MusicXML을 내려받으세요.
      </p>
        </fieldset>
      </details>
    </div>
  );
}

function clefOf(voice: Voice): "treble" | "bass" {
  return voice === "B" ? "bass" : "treble";
}
