"use client";
/**
 * 악보 편집기 — 완성된 악보(멜로디, 4부를 골랐다면 혼성 4부)를 사이트 안에서 직접 고치고 저장한다.
 * 고칠 수 있는 것: 음 높이(음이름·임시표·옥타브·반음 올림/내림), 길이(음표 종류·점), 가사, 코드, 쉼표 ↔ 음표.
 * 저장(PUT /api/score/[jobId])은 횟수를 차감하지 않는다. 원본 초안은 보존되고 '처음 초안으로 되돌리기'가 가능하다.
 */
import { useEffect, useMemo, useState } from "react";
import {
  ALLOWED_DUR,
  ALTER_SIGN,
  DUR_LABEL,
  STEPS,
  VOICE_LABEL,
  fixTies,
  fromMidi,
  getVoiceBars,
  midiOf,
  normalizeScore,
  noteDisplay,
  parseChord,
  patchPitch,
  withNormalizedBar,
  type Alter,
  type NoteStep,
  type ScoreBar,
  type ScoreEvent,
  type ScoreJson,
} from "@/lib/score/score-model";
import { SCORE_FILE_LABEL, scoreFetch, type ScoreDetailResponse, type ScoreEdited } from "@/lib/score/client";

type Voice = "melody" | "S" | "A" | "T" | "B";
const PAGE = 4;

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
  save_busy: "앞서 누른 저장이 아직 끝나지 않았습니다. 잠시 후 다시 눌러 주세요. (고친 내용은 화면에 그대로 있습니다)",
  save_limit: "짧은 시간에 저장을 많이 하셨습니다. 잠시 후 다시 저장해 주세요. (고친 내용은 화면에 그대로 있습니다)",
  too_big_score: "악보 내용이 너무 큽니다.",
  bad_beats: "박자 정보가 올바르지 않습니다.",
  bad_bpm: "빠르기 정보가 올바르지 않습니다.",
  bad_key: "조 정보가 올바르지 않습니다.",
  empty_score: "악보가 비어 있습니다.",
  server: "저장 중 문제가 생겼습니다. 잠시 후 다시 시도해 주세요.",
};

/** 오선 미리보기 — 마디 하나를 작은 SVG 로 그린다 (음높이·가사·코드·쉼표 확인용) */
function BarPreview({ bar, index, beats, clef }: { bar: ScoreBar; index: number; beats: number; clef: "treble" | "bass" }) {
  const B = beats * 4;
  // 계이름 자리(diatonic index): C=0 … B=6. 오선 맨 아래 줄: 높은음자리 E4(30), 낮은음자리 G2(18)
  const bottomD = clef === "bass" ? 2 * 7 + 4 : 4 * 7 + 2;
  const yOf = (step: string, octave: number) => {
    const d = octave * 7 + STEPS.indexOf(step as NoteStep);
    return 68 - (d - bottomD) * 4;
  };
  const xOf = (pos: number) => 22 + (pos / B) * 200;
  return (
    <svg viewBox="0 0 240 132" className="h-auto w-full" role="img" aria-label={`${index + 1}번 마디 미리보기`}>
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
        return (
          <g key={i}>
            {alter !== 0 && (
              <text x={x - 12} y={y + 3} fontSize="11" fill="currentColor">
                {ALTER_SIGN[alter]}
              </text>
            )}
            <ellipse cx={x + 5} cy={y} rx="4.8" ry="3.6" transform={`rotate(-18 ${x + 5} ${y})`} fill={hollow ? "none" : "currentColor"} stroke="currentColor" strokeWidth="1.4" />
            {ev.dur < 16 && <line x1={x + 9} x2={x + 9} y1={y} y2={y - 26} stroke="currentColor" strokeWidth="1.3" />}
            {flag && <line x1={x + 9} x2={x + 15} y1={y - 26} y2={y - 20} stroke="currentColor" strokeWidth="1.3" />}
            {ev.dur === 1 && <line x1={x + 9} x2={x + 15} y1={y - 21} y2={y - 15} stroke="currentColor" strokeWidth="1.3" />}
            {(ev.dur === 3 || ev.dur === 6 || ev.dur === 12) && <circle cx={x + 13} cy={y} r="1.6" fill="currentColor" />}
            {ev.lyric ? (
              <text x={x + 5} y="92" fontSize="12" textAnchor="middle" fill="currentColor">
                {ev.lyric}
              </text>
            ) : null}
          </g>
        );
      })}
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

export default function ScoreEditor({
  jobId,
  initial,
  onClose,
  onChanged,
  onDirty,
}: {
  jobId: string;
  initial: ScoreDetailResponse;
  onClose: () => void;
  onChanged?: (files: Record<string, string>, edited: ScoreEdited | null) => void;
  /** 저장하지 않은 변경이 있는지 알려 준다 (접기·닫기 전에 묻기 위해) */
  onDirty?: (dirty: boolean) => void;
}) {
  const [score, setScore] = useState<ScoreJson | null>(initial.score);
  const [edited, setEdited] = useState<ScoreEdited | null>(initial.edited);
  const [files, setFiles] = useState<Record<string, string>>(initial.files);
  const [voice, setVoice] = useState<Voice>("melody");
  const [page, setPage] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const hasSatb = Boolean(score?.satb);
  const bars = useMemo(() => (score ? getVoiceBars(score, voice) : []), [score, voice]);
  const pages = Math.max(1, Math.ceil(bars.length / PAGE));
  const safePage = Math.min(page, pages - 1);
  const start = safePage * PAGE;
  const visible = bars.slice(start, start + PAGE);

  useEffect(() => {
    onDirty?.(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirty]);

  if (!score || !initial.draft) {
    return (
      <div className="rounded-[14px] border border-line p-3 text-[0.8rem] text-muted">
        이 악보에는 편집할 수 있는 음표 정보가 없습니다. 다시 만들어 주세요.
      </div>
    );
  }

  const setBar = (bi: number, bar: ScoreBar, renormalize = true) => {
    setScore((prev) => {
      if (!prev) return prev;
      if (renormalize) {
        const n = withNormalizedBar(prev, voice, bi, bar);
        if (voice === "melody") return { ...n, bars: fixTies(n.bars) };
        return n.satb ? { ...n, satb: { ...n.satb, [voice]: fixTies(n.satb[voice]) } } : n;
      }
      // 입력 중(가사·코드 글자)에는 정규화하지 않고 그대로 둔다 — 저장할 때 서버가 검증한다
      if (voice === "melody") {
        const next = prev.bars.slice();
        next[bi] = bar;
        return { ...prev, bars: next };
      }
      if (!prev.satb) return prev;
      const satb = { ...prev.satb, [voice]: prev.satb[voice].slice() };
      satb[voice][bi] = bar;
      return { ...prev, satb };
    });
    setDirty(true);
    setMsg("");
  };

  const patchEvent = (bi: number, ei: number, fn: (ev: ScoreEvent) => ScoreEvent, renormalize = true) => {
    const bar = bars[bi];
    const events = bar.events.slice();
    events[ei] = fn(events[ei]);
    setBar(bi, { events, chords: bar.chords }, renormalize);
  };

  /** 음 높이 바꾸기. 붙임줄로 이어진 음은 함께 바뀐다. */
  const editPitch = (bi: number, ei: number, fn: (ev: ScoreEvent) => ScoreEvent) => {
    setScore((prev) => {
      if (!prev) return prev;
      const next = patchPitch(getVoiceBars(prev, voice), bi, ei, fn);
      if (voice === "melody") return { ...prev, bars: next };
      return prev.satb ? { ...prev, satb: { ...prev.satb, [voice]: next } } : prev;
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

  const toggleRest = (bi: number, ei: number) => {
    const ev = bars[bi].events[ei];
    if (ev.rest) {
      const p = defaultPitch(bi, ei);
      const midi = p ? midiOf(p.step ?? "C", p.alter ?? 0, p.octave ?? 4) : 60;
      const n = fromMidi(midi);
      patchEvent(bi, ei, () => ({ rest: false, step: n.step, alter: n.alter, octave: n.octave, midi, dur: ev.dur, lyric: null, tie: null }));
    } else {
      patchEvent(bi, ei, () => ({ rest: true, dur: ev.dur, lyric: null, tie: null }));
    }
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

  async function save() {
    if (!score) return;
    const norm = normalizeScore(score);
    if (!norm.ok) {
      setErr(SAVE_ERR[norm.code] ?? "악보 내용을 확인해 주세요.");
      return;
    }
    setSaving(true);
    setErr("");
    setMsg("");
    const r = await scoreFetch<{ ok?: boolean; code?: string; score?: ScoreJson; edited?: ScoreEdited; files?: Record<string, string> }>(
      `/api/score/${jobId}`,
      { method: "PUT", body: JSON.stringify({ score: norm.score }) },
    );
    if (!r.ok || !r.data?.ok) {
      setErr(SAVE_ERR[r.data?.code ?? ""] ?? (r.status === 401 ? SAVE_ERR.login : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    } else {
      setScore(r.data.score ?? norm.score);
      setEdited(r.data.edited ?? null);
      setFiles(r.data.files ?? files);
      setDirty(false);
      setMsg(`저장했습니다. 수정본 PDF·MusicXML을 다시 만들었습니다. (수정 ${r.data.edited?.revised ?? 1}회차)`);
      onChanged?.(r.data.files ?? files, r.data.edited ?? null);
    }
    setSaving(false);
  }

  async function revert() {
    if (!window.confirm("저장한 수정본을 버리고 처음 초안으로 되돌릴까요?")) return;
    setReverting(true);
    setErr("");
    setMsg("");
    const r = await scoreFetch<{ ok?: boolean; code?: string; score?: ScoreJson; files?: Record<string, string> }>(`/api/score/${jobId}/revert`, { method: "POST" });
    if (!r.ok || !r.data?.ok) {
      setErr(SAVE_ERR[r.data?.code ?? ""] ?? "되돌리지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } else {
      setScore(r.data.score ?? initial.draft);
      setEdited(null);
      setFiles(r.data.files ?? files);
      setDirty(false);
      setMsg("처음 초안으로 되돌렸습니다.");
      onChanged?.(r.data.files ?? files, null);
    }
    setReverting(false);
  }

  const voices: Voice[] = hasSatb ? ["melody", "S", "A", "T", "B"] : ["melody"];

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
          <button type="button" className="btn px-3 py-1.5 text-[0.76rem]" onClick={() => void save()} disabled={saving || reverting || !dirty} data-score-save>
            {saving ? "저장 중… (악보 다시 그리는 중)" : "💾 저장"}
          </button>
          {edited ? (
            <button type="button" className="btn-sub px-3 py-1.5 text-[0.74rem]" onClick={() => void revert()} disabled={saving || reverting} data-score-revert>
              {reverting ? "되돌리는 중…" : "↩ 처음 초안으로"}
            </button>
          ) : null}
          <button type="button" className="btn-sub px-2.5 py-1.5 text-[0.74rem]" onClick={() => {
              if (!dirty || window.confirm("저장하지 않은 변경이 있습니다. 버리고 닫을까요?")) onClose();
            }}>
            닫기
          </button>
        </div>
      </div>

      {err ? (
        <p role="alert" className="mt-2 rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-danger">
          {err}
        </p>
      ) : null}
      {msg ? (
        <p role="status" className="mt-2 rounded-[10px] border border-good bg-good/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-good">
          {msg}
        </p>
      ) : null}

      {Object.keys(files).length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-score-files>
          {Object.entries(files).map(([k, u]) => (
            <a key={k} href={u} className="btn-sub px-2.5 py-1 text-[0.74rem]" target="_blank" rel="noreferrer">
              ⬇ {SCORE_FILE_LABEL[k] ?? k}
            </a>
          ))}
          <span className="text-[0.66rem] text-muted">고친 내용이 반영된 PDF·MusicXML입니다.</span>
        </div>
      ) : null}

      {hasSatb ? (
        <div className="mt-2.5 flex flex-wrap gap-1" role="tablist" aria-label="편집할 파트">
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
              }}
            >
              {VOICE_LABEL[v]}
            </button>
          ))}
        </div>
      ) : null}

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}>
          ◀ 이전 마디
        </button>
        <span className="text-[0.74rem] font-bold">
          마디 {start + 1}–{Math.min(start + PAGE, bars.length)} / {bars.length}
        </span>
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>
          다음 마디 ▶
        </button>
      </div>

      <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
        {visible.map((bar, k) => {
          const bi = start + k;
          return (
            <div key={`${voice}-${bi}`} className="rounded-[10px] border border-line bg-surface px-1.5 py-1 text-ink" data-score-bar={bi + 1}>
              <BarPreview bar={bar} index={bi} beats={score.beats} clef={clefOf(voice)} />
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
                {bar.events.map((ev, ei) => (
                  <div key={ei} className="flex flex-wrap items-center gap-1 rounded-[8px] border border-line/70 px-1 py-1" data-score-event={`${bi + 1}-${ei + 1}`}>
                    <span className="w-4 text-right font-mono text-[0.62rem] text-muted">{ei + 1}</span>
                    {ev.rest ? (
                      <span className="min-w-[70px] text-[0.74rem] font-bold text-muted">쉼표</span>
                    ) : (
                      <>
                        <select
                          aria-label="음이름"
                          className="score-ctl text-[0.74rem] font-bold"
                          value={ev.step}
                          onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, step: e.target.value as NoteStep }))}
                        >
                          {STEPS.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="임시표"
                          className="score-ctl text-[0.74rem]"
                          value={ev.alter ?? 0}
                          onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, alter: Number(e.target.value) as Alter }))}
                        >
                          {ev.alter === -2 ? <option value={-2}>♭♭</option> : null}
                          <option value={-1}>♭ (-)</option>
                          <option value={0}>♮</option>
                          <option value={1}>♯ (+)</option>
                          {ev.alter === 2 ? <option value={2}>𝄪 (겹올림)</option> : null}
                        </select>
                        <select
                          aria-label="옥타브"
                          className="score-ctl text-[0.74rem]"
                          value={ev.octave ?? 4}
                          onChange={(e) => editPitch(bi, ei, (x) => ({ ...x, octave: Number(e.target.value) }))}
                        >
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
                        className="score-ctl text-[0.74rem]" style={{ width: 68 }}
                        placeholder="가사"
                        maxLength={16}
                        value={ev.lyric ?? ""}
                        onChange={(e) => patchEvent(bi, ei, (x) => ({ ...x, lyric: e.target.value }), false)}
                        onBlur={() => setBar(bi, { events: bars[bi].events, chords: bars[bi].chords }, true)}
                      />
                    ) : null}
                    <button type="button" className="btn-sub ml-auto px-1.5 py-0.5 text-[0.66rem]" onClick={() => toggleRest(bi, ei)}>
                      {ev.rest ? "음표로" : "쉼표로"}
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-1 text-right text-[0.62rem] text-muted">
                이 마디 합 {bar.events.reduce((a, e) => a + e.dur, 0)}/{score.beats * 4}칸 · 길이를 바꾸면 빈칸은 쉼표로 채워지고 넘치면 뒤에서 잘립니다
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
        고치고 <b>저장</b>을 누르면 수정본으로 PDF와 MusicXML을 다시 만들어 드립니다. 수정·저장은 악보 횟수를 차감하지 않습니다(저장은 1시간 20번, 하루 40번까지). 처음 초안은
        그대로 남아 있어 언제든 되돌릴 수 있습니다. MuseScore에서 더 세밀하게 고치려면 MusicXML을 내려받으세요.
      </p>
    </div>
  );
}

function clefOf(voice: Voice): "treble" | "bass" {
  return voice === "B" ? "bass" : "treble";
}
