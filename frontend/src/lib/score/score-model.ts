/**
 * 악보 편집용 자료 구조(score_json) — 서버(검증·정규화)와 화면(편집기·미리보기)이 함께 쓴다.
 * 길이 단위는 16분음표(1칸)다. 한 마디 = beats * 4 칸 (4/4면 16칸, 3/4면 12칸).
 */

export type NoteStep = "C" | "D" | "E" | "F" | "G" | "A" | "B";
export type Alter = -2 | -1 | 0 | 1 | 2;
export type TieKind = "start" | "stop" | "continue";

export interface ScoreEvent {
  rest: boolean;
  step?: NoteStep;
  /** 겹올림표(2)·겹내림표(-2)는 B·F♯장조, G♯·D♯단조 초안에서 나온다 */
  alter?: Alter;
  octave?: number;
  midi?: number;
  dur: number;
  pos?: number;
  type?: string;
  dots?: number;
  lyric?: string | null;
  tie?: TieKind | null;
}

export interface BarChord {
  beat: number;
  symbol: string;
}

export interface ScoreBar {
  events: ScoreEvent[];
  chords: BarChord[];
}

export interface ScoreSatb {
  S: ScoreBar[];
  A: ScoreBar[];
  T: ScoreBar[];
  B: ScoreBar[];
}

export interface ScoreJson {
  v: 1;
  title: string;
  bpm: number;
  beats: number;
  key: string;
  tonic?: number;
  minor?: boolean;
  fifths: number;
  bars: ScoreBar[];
  satb?: ScoreSatb | null;
}

export const STEPS: NoteStep[] = ["C", "D", "E", "F", "G", "A", "B"];
export const STEP_SEMITONE: Record<NoteStep, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 16분음표 단위 길이 화이트리스트 (온음 ~ 16분음표) */
export const ALLOWED_DUR = [16, 12, 8, 6, 4, 3, 2, 1] as const;
export const DUR_LABEL: Record<number, string> = {
  16: "온음표 (4박)",
  12: "점2분음표 (3박)",
  8: "2분음표 (2박)",
  6: "점4분음표 (1.5박)",
  4: "4분음표 (1박)",
  3: "점8분음표 (0.75박)",
  2: "8분음표 (0.5박)",
  1: "16분음표 (0.25박)",
};
export const DUR_TYPE: Record<number, { type: string; dots: number }> = {
  16: { type: "whole", dots: 0 },
  12: { type: "half", dots: 1 },
  8: { type: "half", dots: 0 },
  6: { type: "quarter", dots: 1 },
  4: { type: "quarter", dots: 0 },
  3: { type: "eighth", dots: 1 },
  2: { type: "eighth", dots: 0 },
  1: { type: "16th", dots: 0 },
};
export const MAX_BARS = 400;
export const MAX_EVENTS_PER_BAR = 48;
export const MAX_SCORE_BYTES = 900_000;
export const MAX_LYRIC_LEN = 16;
export const CHORD_RE = /^([A-G])([#b]?)(m|maj7|m7|7|sus4|sus2|dim|aug)?$/;

export const isDur = (d: unknown): d is number => typeof d === "number" && (ALLOWED_DUR as readonly number[]).includes(d);

/** 남은 길이를 허용된 음표 길이들로 쪼갠다 (예: 5 -> [4,1]) */
export function splitDur(len: number): number[] {
  const out: number[] = [];
  let left = Math.max(0, Math.floor(len));
  while (left > 0) {
    const d = ALLOWED_DUR.find((x) => x <= left) ?? 1;
    out.push(d);
    left -= d;
  }
  return out;
}

export function midiOf(step: NoteStep, alter: number, octave: number): number {
  return (octave + 1) * 12 + STEP_SEMITONE[step] + alter;
}

/** 반음 올림/내림 → 음이름·임시표 (올림표 선호: C# D# F# G# A#) */
export function fromMidi(midi: number): { step: NoteStep; alter: -1 | 0 | 1; octave: number } {
  const pc = ((midi % 12) + 12) % 12;
  const table: Array<[NoteStep, -1 | 0 | 1]> = [
    ["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0],
  ];
  const [step, alter] = table[pc];
  return { step, alter, octave: Math.floor(midi / 12) - 1 };
}

export const ALTER_SIGN: Record<Alter, string> = { [-2]: "♭♭", [-1]: "♭", 0: "", 1: "♯", 2: "𝄪" };

export function noteDisplay(ev: Pick<ScoreEvent, "step" | "alter" | "octave">): string {
  const acc = ALTER_SIGN[ev.alter ?? 0];
  return `${ev.step ?? "C"}${acc}${ev.octave ?? 4}`;
}

export function durLabel(d: number): string {
  return DUR_LABEL[d] ?? `${d}`;
}

function cleanLyric(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f\ud800-\udfff\ufffe\uffff]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LYRIC_LEN);
  return s.length ? s : null;
}

/** 한 마디를 정리한다: 유효하지 않은 값을 버리고, 빈틈은 쉼표로 채우고, 넘치면 자른다. 합이 항상 beats*4 가 된다. */
export function normalizeBar(input: unknown, beats: number): ScoreBar {
  const B = beats * 4;
  const raw = (input && typeof input === "object" ? (input as { events?: unknown; chords?: unknown }) : {}) as {
    events?: unknown;
    chords?: unknown;
  };
  const list = Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS_PER_BAR * 2) : [];
  const events: ScoreEvent[] = [];
  let pos = 0;
  const pushRest = (d: number) => {
    for (const x of splitDur(d)) {
      events.push({ rest: true, dur: x, pos, type: DUR_TYPE[x].type, dots: DUR_TYPE[x].dots, lyric: null, tie: null });
      pos += x;
    }
  };
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (events.length >= MAX_EVENTS_PER_BAR - 8) break;
    const e = item as Record<string, unknown>;
    let dur = isDur(e.dur) ? (e.dur as number) : NaN;
    if (!Number.isFinite(dur)) continue;
    const p = typeof e.pos === "number" && Number.isInteger(e.pos) && e.pos > pos && e.pos < B ? e.pos : pos;
    if (p > pos) pushRest(p - pos);
    if (pos >= B) break;
    if (pos + dur > B) {
      const remain = B - pos;
      if (remain <= 0) break;
      dur = ALLOWED_DUR.find((x) => x <= remain) ?? 1;
    }
    const isRest = e.rest === true;
    const step = STEPS.includes(e.step as NoteStep) ? (e.step as NoteStep) : null;
    if (isRest || !step) {
      events.push({ rest: true, dur, pos, type: DUR_TYPE[dur].type, dots: DUR_TYPE[dur].dots, lyric: null, tie: null });
      pos += dur;
      continue;
    }
    const alter = ([-2, -1, 1, 2] as unknown[]).includes(e.alter) ? (e.alter as Alter) : 0;
    const octRaw = Number(e.octave);
    const octave = Number.isInteger(octRaw) && octRaw >= 0 && octRaw <= 9 ? octRaw : 4;
    const tie = e.tie === "start" || e.tie === "stop" || e.tie === "continue" ? (e.tie as TieKind) : null;
    events.push({
      rest: false,
      step,
      alter,
      octave,
      midi: midiOf(step, alter, octave),
      dur,
      pos,
      type: DUR_TYPE[dur].type,
      dots: DUR_TYPE[dur].dots,
      lyric: cleanLyric(e.lyric),
      tie,
    });
    pos += dur;
  }
  if (pos < B) pushRest(B - pos);
  const chords: BarChord[] = [];
  const seen = new Set<number>();
  if (Array.isArray(raw.chords)) {
    for (const c of raw.chords.slice(0, beats)) {
      if (!c || typeof c !== "object") continue;
      const cc = c as Record<string, unknown>;
      const sym = String(cc.symbol ?? "").trim();
      const beat = Number(cc.beat);
      if (!CHORD_RE.test(sym) || !Number.isInteger(beat) || beat < 0 || beat >= beats || seen.has(beat)) continue;
      seen.add(beat);
      chords.push({ beat, symbol: sym });
    }
  }
  chords.sort((a, b) => a.beat - b.beat);
  return { events, chords };
}

function normalizeBars(input: unknown, beats: number, expectedLen?: number): ScoreBar[] | null {
  if (!Array.isArray(input)) return null;
  if (expectedLen !== undefined && input.length !== expectedLen) return null;
  if (input.length < 1 || input.length > MAX_BARS) return null;
  return fixTies(input.map((b) => normalizeBar(b, beats)));
}

/** 한쪽만 남은 붙임줄을 정리한다. 바로 다음 음이 같은 높이이고 서로 이어진 경우만 남긴다. */
export function fixTies(bars: ScoreBar[]): ScoreBar[] {
  const flat = bars.flatMap((b) => b.events);
  const joins = flat.map((e, i) => {
    const n = flat[i + 1];
    return Boolean(n && !e.rest && !n.rest && e.midi === n.midi && (e.tie === "start" || e.tie === "continue") && (n.tie === "stop" || n.tie === "continue"));
  });
  let i = 0;
  return bars.map((b) => ({
    chords: b.chords,
    events: b.events.map((e) => {
      const before = i > 0 && joins[i - 1];
      const after = joins[i];
      i += 1;
      return { ...e, tie: before && after ? "continue" : after ? "start" : before ? "stop" : null };
    }),
  }));
}

/** 붙임줄로 이어진 음은 하나의 긴 음이므로 높이를 함께 바꾼다. */
export function patchPitch(bars: ScoreBar[], bi: number, ei: number, fn: (ev: ScoreEvent) => ScoreEvent): ScoreBar[] {
  const at = bars.flatMap((b, x) => b.events.map((_, y) => [x, y] as const));
  const get = (k: number) => bars[at[k][0]].events[at[k][1]];
  const linked = (k: number) => {
    if (k < 0 || k + 1 >= at.length) return false;
    const a = get(k);
    const b = get(k + 1);
    return !a.rest && !b.rest && a.midi === b.midi && (a.tie === "start" || a.tie === "continue") && (b.tie === "stop" || b.tie === "continue");
  };
  const here = at.findIndex(([x, y]) => x === bi && y === ei);
  if (here < 0) return bars;
  let from = here;
  let to = here;
  while (linked(from - 1)) from -= 1;
  while (linked(to)) to += 1;
  const next = fn(get(here));
  if (next.rest || !next.step) return bars;
  const { step, alter = 0, octave = 4 } = next;
  const hit = new Set(at.slice(from, to + 1).map(([x, y]) => `${x}-${y}`));
  return bars.map((b, x) => ({ ...b, events: b.events.map((e, y) => (hit.has(`${x}-${y}`) ? { ...e, step, alter, octave, midi: midiOf(step, alter, octave) } : e)) }));
}

/** 회원이 친 코드 글자를 표준 표기로 바꾼다. am→Am, BB→Bb, F#M→F#m, CM7→Cmaj7. 못 알아들으면 null */
export function parseChord(input: string): string | null {
  const s = input.trim().replace(/♯/g, "#").replace(/♭/g, "b");
  if (CHORD_RE.test(s)) return s;
  const m = /^([A-Ga-g])([#bB]?)(.*)$/.exec(s);
  if (!m) return null;
  const q = m[3];
  const quality = q === "M7" || /^maj7$/i.test(q) ? "maj7" : q.toLowerCase().replace(/^min/, "m").replace(/^sus$/, "sus4");
  const out = m[1].toUpperCase() + m[2].toLowerCase() + quality;
  return CHORD_RE.test(out) ? out : null;
}

export type NormalizeResult = { ok: true; score: ScoreJson } | { ok: false; code: string };

/** 클라이언트·서버 공통 검증 및 정규화. 서버는 저장 전에 반드시 이 함수를 통과시킨다. */
export function normalizeScore(input: unknown): NormalizeResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, code: "bad_score" };
  const s = input as Record<string, unknown>;
  if (s.v !== 1) return { ok: false, code: "bad_score" };
  const beats = s.beats === 3 ? 3 : s.beats === 4 ? 4 : 0;
  if (!beats) return { ok: false, code: "bad_beats" };
  const bpmNum = Number(s.bpm);
  if (!Number.isFinite(bpmNum) || bpmNum < 30 || bpmNum > 260) return { ok: false, code: "bad_bpm" };
  const fifthsNum = Number(s.fifths);
  if (!Number.isInteger(fifthsNum) || fifthsNum < -7 || fifthsNum > 7) return { ok: false, code: "bad_key" };
  const bars = normalizeBars(s.bars, beats);
  if (!bars) return { ok: false, code: "bad_bars" };
  if (bars.reduce((a, b) => a + b.events.length, 0) === 0) return { ok: false, code: "empty_score" };
  const tonicNum = Number(s.tonic);
  const score: ScoreJson = {
    v: 1,
    title: String(s.title ?? "").replace(/[\u0000-\u001f<>&]/g, "").trim().slice(0, 80) || "제목 없음",
    bpm: Math.round(bpmNum),
    beats,
    key: String(s.key ?? "").trim().slice(0, 8) || "C",
    fifths: fifthsNum,
    ...(Number.isInteger(tonicNum) && tonicNum >= 0 && tonicNum <= 11 ? { tonic: tonicNum } : {}),
    ...(typeof s.minor === "boolean" ? { minor: s.minor } : {}),
    bars,
    satb: null,
  };
  if (s.satb && typeof s.satb === "object") {
    const sa = s.satb as Record<string, unknown>;
    const out: Partial<ScoreSatb> = {};
    for (const k of ["S", "A", "T", "B"] as const) {
      const v = normalizeBars(sa[k], beats, bars.length);
      if (!v) return { ok: false, code: "bad_satb" };
      out[k] = v;
    }
    score.satb = out as ScoreSatb;
  }
  if (new TextEncoder().encode(JSON.stringify(score)).length > MAX_SCORE_BYTES) return { ok: false, code: "too_big_score" };
  return { ok: true, score };
}

/** 편집기에서 길이를 바꾼 뒤 그 마디만 다시 정리 */
export function withNormalizedBar(score: ScoreJson, voice: "melody" | "S" | "A" | "T" | "B", index: number, bar: ScoreBar): ScoreJson {
  const nb = normalizeBar(bar, score.beats);
  if (voice === "melody") {
    const bars = score.bars.slice();
    bars[index] = nb;
    return { ...score, bars };
  }
  if (!score.satb) return score;
  const satb = { ...score.satb, [voice]: score.satb[voice].slice() };
  satb[voice][index] = nb;
  return { ...score, satb };
}

export function getVoiceBars(score: ScoreJson, voice: "melody" | "S" | "A" | "T" | "B"): ScoreBar[] {
  if (voice === "melody") return score.bars;
  return score.satb ? score.satb[voice] ?? [] : [];
}

export const VOICE_LABEL: Record<string, string> = { melody: "멜로디", S: "소프라노", A: "알토", T: "테너", B: "베이스" };
