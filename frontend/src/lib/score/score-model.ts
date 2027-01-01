/**
 * 악보 편집용 자료 구조(score_json) — 서버(검증·정규화)와 화면(편집기·미리보기)이 함께 쓴다.
 * 길이 단위는 16분음표(1칸)다. 한 마디 = beats * 4 칸 (4/4면 16칸, 3/4면 12칸).
 */

export type NoteStep = "C" | "D" | "E" | "F" | "G" | "A" | "B";
export type Alter = -2 | -1 | 0 | 1 | 2;
export type TieKind = "start" | "stop" | "continue";
export type NoteIssue = "ok" | "pitch" | "rhythm" | "lyric";
export type NoteGrade = "ok" | "warn" | "bad" | "neutral";

export interface ReviewSummary {
  total_notes: number;
  ok_count: number;
  warn_count: number;
  bad_count: number;
  /** 검토가 필요한 마디 번호(1부터) */
  review_bars: number[];
  pitch_suspects: number;
  rhythm_suspects: number;
  lyric_suspects: number;
}

export interface HarmonyReport {
  before_issues: number;
  after_issues: number;
  fixed_count: number;
  remaining_bars: number[];
  unison_fallbacks?: number;
  before_detail?: Record<string, number>;
  after_detail?: Record<string, number>;
}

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
  /** 엔진이 매긴 검산 신뢰도(0~1). 이전 버전 악보에는 없을 수 있다. */
  confidence?: number;
  /** 검산 의심 종류: pitch(음정) / rhythm(박자) / lyric(가사) / ok */
  issue?: NoteIssue;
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

/** 2부(S+A) — 소프라노(주선율)와 알토(AI 편곡) 2단 악보 */
export interface ScoreDuet {
  S: ScoreBar[];
  A: ScoreBar[];
}

/** 2부(S+A) 전용 화성 규칙 자동 교정 요약 */
export interface DuetReport {
  voices: "S+A";
  before_issues: number;
  after_issues: number;
  fixed_count: number;
  remaining_bars: number[];
  unison_fallbacks?: number;
  before_detail?: Record<string, number>;
  after_detail?: Record<string, number>;
  soprano_octave_lift?: number;
  soprano_median?: number | null;
  alto_median?: number | null;
  alto_range?: [number, number] | null;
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
  /** 2부(S+A) 편곡 — duet=True 로 만든 악보에만 있다 */
  duet?: ScoreDuet | null;
  /** 엔진이 붙인 AI 자체 검산 요약(음표 신호등 집계) */
  review_summary?: ReviewSummary;
  /** 혼성 4부 화성학 규칙 자동 교정 결과 */
  harmony_report?: HarmonyReport;
  /** 2부(S+A) 전용 화성 요약 */
  duet_report?: DuetReport;
  /** 수노 창법 정리 모드(standard/faithful/simple) */
  style_mode?: string;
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
/** 짧은 길이 이름 — 편집기 안내문·버튼에 쓴다(칸 수 없이) */
export const DUR_NAME: Record<number, string> = {
  16: "온음표",
  12: "점2분음표",
  8: "2분음표",
  6: "점4분음표",
  4: "4분음표",
  3: "점8분음표",
  2: "8분음표",
  1: "16분음표",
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

/**
 * 임시표 값 정규화 — 숫자(-2..2)뿐 아니라 문자열 표기("-1", "b", "♭", "Bb", "+1", "#", "♯", "##", "𝄪")도
 * 안전하게 Alter 로 바꾼다. 저장 데이터에 'b' 표기가 섞여 들어와도 내림표가 0(제자리)으로 사라지지 않게 한다.
 */
export function parseAlter(v: unknown): Alter {
  const clamp = (n: number): Alter => (n <= -2 ? -2 : n >= 2 ? 2 : n >= 1 ? 1 : n <= -1 ? -1 : 0);
  if (typeof v === "number" && Number.isFinite(v)) return clamp(Math.trunc(v));
  if (typeof v !== "string") return 0;
  const s = v.trim().replace(/♭/g, "b").replace(/♯/g, "#").replace(/𝄪/g, "##").replace(/𝄫/g, "bb");
  if (!s) return 0;
  if (/^[+-]?\d+$/.test(s)) return clamp(parseInt(s, 10));
  const numAcc = /^([+-]?\d+)\s*([b#])$/.exec(s);
  if (numAcc) { const nn = Math.abs(parseInt(numAcc[1], 10)); return clamp(numAcc[2] === "b" ? -nn : nn); } // "1b"·"-1b"·"1#"
  if (/^b+$/.test(s)) return clamp(-s.length); // 소문자 "b"·"bb" = 내림·겹내림
  if (s === "B") return -1; // 예전 데이터의 'B' 단독 표기도 내림표
  if (/^#+$/.test(s)) return clamp(s.length);
  if (/^[+-]?(b+|#+)\d*$/.test(s)) { // "b1"·"-bb"·"##1" 처럼 기호가 먼저 오는 형태
    const neg = s.startsWith("-");
    const marks = (s.match(/[b#]/g) ?? []).length;
    const marksNeg = (s.match(/b/g) ?? []).length > 0;
    return clamp((neg || marksNeg ? -1 : 1) * marks);
  }
  const noteAcc = /^[A-Ga-g](b+|#+)$/.exec(s); // "Bb"(B♭=-1)·"F#" 같은 음이름+임시표 표기
  if (noteAcc) return clamp(s[1] === "b" ? -noteAcc[1].length : noteAcc[1].length);
  if (/^(flat|f)$/i.test(s)) return -1;
  if (/^(sharp|s)$/i.test(s)) return 1;
  if (/^x$/i.test(s)) return 2; // 겹올림표(char x)
  if (/^(natural|n)$/i.test(s)) return 0;
  return 0;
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

/**
 * 마디 안 음표 길이의 합(gap 은 쉼표로 채워짐)이 한 마디(beats*4칸)를 넘는지 살핀다.
 * 넘치는 편집은 저장·적용을 막기 위한 것으로, normalizeScore 는 이 경우 bar_overflow 로 거절한다(음·가사를 조용히 버리지 않는다).
 */
export function barOverflowInfo(events: unknown, beats: number): { overflow: boolean; total: number; limit: number; index?: number } {
  // 쉼표(rest)는 normalizeBar 가 남은 자리에 자동으로 다시 채우므로 세지 않는다 — 음표끼리 한 마디를 넘칠 때만 막는다.
  // (음표의 pos 는 그대로 살려서 앞 음을 늘리면 뒤의 쉼표가 줄어드는 '흡수'가 된다)
  const B = beats * 4;
  const list = Array.isArray(events) ? events : [];
  let pos = 0;
  let total = 0;
  let overflow = false;
  let index: number | undefined;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (e.rest === true) continue;
    const dur = isDur(e.dur) ? (e.dur as number) : NaN;
    if (!Number.isFinite(dur)) continue;
    const p = typeof e.pos === "number" && Number.isInteger(e.pos) && e.pos > pos && e.pos < B ? e.pos : pos;
    if (pos >= B || p + dur > B) {
      overflow = true;
      if (index === undefined) index = i;
    }
    pos = p + dur;
    total = Math.max(total, pos);
  }
  return { overflow, total, limit: B, ...(index !== undefined ? { index } : {}) };
}

/** 한 마디를 정리한다: 유효하지 않은 값을 버리고, 빈틈은 쉼표로 채우고, 넘치면 자른다. 합이 항상 beats*4 가 된다.
 * (넘치는 입력은 normalizeScore 가 먼저 bar_overflow 로 거절하므로, 저장 경로에서 음표가 조용히 잘리지 않는다) */
export function normalizeBar(input: unknown, beats: number): ScoreBar {
  const B = beats * 4;
  const raw = (input && typeof input === "object" ? (input as { events?: unknown; chords?: unknown }) : {}) as {
    events?: unknown;
    chords?: unknown;
  };
  // 쉼표(rest)는 장식일 뿐이다: 버리고, 음표 사이/뒤의 빈 자리는 아래에서 쉼표로 다시 채운다.
  // (엔진·저장 악보의 음표는 모두 pos 가 있어 앞 음을 늘리면 뒤 쉼표가 흡수되고 음표는 제자리를 지킨다)
  const rawList = Array.isArray(raw.events) ? raw.events : [];
  const list = rawList.filter((x) => !(x && typeof x === "object" && (x as { rest?: unknown }).rest === true)).slice(0, MAX_EVENTS_PER_BAR * 2);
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
    const alter = parseAlter(e.alter);
    const octRaw = Number(e.octave);
    const octave = Number.isInteger(octRaw) && octRaw >= 0 && octRaw <= 9 ? octRaw : 4;
    const tie = e.tie === "start" || e.tie === "stop" || e.tie === "continue" ? (e.tie as TieKind) : null;
    const confRaw = Number(e.confidence);
    const confidence = typeof e.confidence === "number" && Number.isFinite(confRaw) ? Math.max(0, Math.min(1, Math.round(confRaw * 100) / 100)) : undefined;
    const issue = e.issue === "pitch" || e.issue === "rhythm" || e.issue === "lyric" || e.issue === "ok" ? (e.issue as NoteIssue) : undefined;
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
      ...(confidence !== undefined ? { confidence } : {}),
      ...(issue !== undefined ? { issue } : {}),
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

/* ------------------------------------------------------------ 음표 쪼개기 · 합치기 (쉬운 악보 고치기)
 * 편집기에서 고른 음표를 반으로 나누거나 이웃한 음표와 하나로 합친다.
 * 두 동작 모두 길이의 합을 그대로 두므로 한 마디 총 길이(beats*4칸)는 바뀌지 않는다.
 * 원래 events 배열은 건드리지 않고 새 배열을 돌려준다(되돌리기는 편집기 historyRef 가 맡는다). */

/** 반으로 나눌 수 있는 길이면 그 반(半)을, 아니면 null — 짝수이고 반도 허용 길이(16·12·8·6·4·3·2·1)일 때만 */
export function halfDurOf(d: number): number | null {
  if (!isDur(d) || d % 2 !== 0) return null;
  const h = d / 2;
  return isDur(h) ? h : null;
}

export type SplitCode = "no_event" | "rest" | "bad_dur" | "too_many";
export type SplitOutcome = { ok: true; events: ScoreEvent[]; front: number; back: number } | { ok: false; code: SplitCode };

/**
 * 고른 음표(EVENT 하나)를 같은 높이의 반쪽 음표 둘로 나눈다.
 * 앞 음이 원래 높이·가사·검산 표시를 그대로 갖고, 새로 생기는 뒷음은 같은 높이·빈 가사(""=null)·검산 표시 없음.
 * 붙임줄: start → 앞 start·뒤 continue / stop → 앞 continue·뒤 stop / continue → 둘 다 continue — 나눠도 두 음이 이어져 한 음처럼 들린다.
 * 쉼표는 normalizeBar 가 남은 자리로 다시 채우므로 나뉜 쉼표가 남지 않는다(편집기에서 안내).
 */
export function splitEventAt(events: ScoreEvent[], ei: number): SplitOutcome {
  const ev = events[ei];
  if (!ev) return { ok: false, code: "no_event" };
  if (ev.rest) return { ok: false, code: "rest" };
  const h = halfDurOf(ev.dur);
  if (h === null) return { ok: false, code: "bad_dur" };
  if (events.length >= MAX_EVENTS_PER_BAR - 1) return { ok: false, code: "too_many" };
  const pos = ev.pos ?? 0;
  const type = DUR_TYPE[h].type;
  const dots = DUR_TYPE[h].dots;
  const inTie = ev.tie === "stop" || ev.tie === "continue";
  const outTie = ev.tie === "start" || ev.tie === "continue";
  const step = ev.step ?? "C";
  const alter = ev.alter ?? 0;
  const octave = ev.octave ?? 4;
  // 붙임줄이 있던 음을 나누면 두 음도 서로 붙임줄로 이어 한 음처럼 들리게 한다(앞·뒤 이웃과의 붙임줄도 그대로)
  // start→앞 start·뒤 continue / stop→앞 continue·뒤 stop / continue→둘 다 continue / 없음→둘 다 없음
  const front: ScoreEvent = { ...ev, rest: false, dur: h, pos, type, dots, tie: inTie ? "continue" : outTie ? "start" : null };
  const back: ScoreEvent = {
    rest: false,
    step,
    alter,
    octave,
    midi: ev.midi ?? midiOf(step, alter, octave),
    dur: h,
    pos: pos + h,
    type,
    dots,
    lyric: null,
    tie: outTie ? "continue" : inTie ? "stop" : null,
  };
  const next = events.slice();
  next.splice(ei, 1, front, back);
  return { ok: true, events: next, front: ei, back: ei + 1 };
}

export type MergeCode = "no_pair" | "rest" | "bad_sum";
export type MergeOutcome = { ok: true; events: ScoreEvent[]; index: number; droppedLyric: string | null } | { ok: false; code: MergeCode };

/**
 * 이웃한 두 음표 events[a] 와 events[a+1] 을 하나로 합친다(한 마디 안에서만).
 * keep "a" = 앞 음의 높이·가사 유지(◀ 앞 음으로 합치기), "b" = 뒤 음의 높이·가사 유지(뒤 음으로 합치기 ▶).
 * 길이 = 두 길이의 합(허용 길이 16·12·8·6·4·3·2·1 일 때만). 앞·뒤 음이 이어지던 붙임줄/이음줄 표시는 새 음에서 정리한다.
 * 한쪽 가사가 비어 있으면 다른 쪽 가사를 살리고, 둘 다 다르게 있으면 keep 쪽을 남기고 버린 가사를 droppedLyric 으로 알린다.
 */
export function mergePairAt(events: ScoreEvent[], a: number, keep: "a" | "b" = "a"): MergeOutcome {
  const A = events[a];
  const B = events[a + 1];
  if (!A || !B) return { ok: false, code: "no_pair" };
  if (A.rest || B.rest) return { ok: false, code: "rest" };
  const dur = A.dur + B.dur;
  if (!isDur(dur)) return { ok: false, code: "bad_sum" };
  const src = keep === "a" ? A : B;
  const other = keep === "a" ? B : A;
  const inTie = A.tie === "stop" || A.tie === "continue";
  const outTie = B.tie === "start" || B.tie === "continue";
  const own = (src.lyric ?? "").trim();
  const oth = (other.lyric ?? "").trim();
  const lyric = own || oth || null;
  const droppedLyric = own && oth && own !== oth ? oth : null;
  const confidence = src.confidence ?? other.confidence;
  const issue = src.issue ?? other.issue;
  const step = src.step ?? "C";
  const alter = src.alter ?? 0;
  const octave = src.octave ?? 4;
  const merged: ScoreEvent = {
    rest: false,
    step,
    alter,
    octave,
    midi: src.midi ?? midiOf(step, alter, octave),
    dur,
    pos: A.pos ?? 0,
    type: DUR_TYPE[dur].type,
    dots: DUR_TYPE[dur].dots,
    lyric,
    tie: inTie && outTie ? "continue" : inTie ? "stop" : outTie ? "start" : null,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(issue !== undefined ? { issue } : {}),
  };
  const next = events.slice();
  next.splice(a, 2, merged);
  return { ok: true, events: next, index: a, droppedLyric };
}

/** 한 마디 안에서 같은 높이 붙임줄(tie)로 나뉜 이웃 음표 쌍 — 합칠 수 있는 것만. 다른 높이 이음줄은 넣지 않는다.
 *  두 음에 서로 다른 가사가 따로 적혀 있으면 자동으로 합치지 않는다(가사가 말없이 지워지지 않게) — sameTieLyricConflicts 가 그 자리를 알려 준다. */
export function sameTiePairs(events: ScoreEvent[]): Array<{ index: number; dur: number }> {
  const out: Array<{ index: number; dur: number }> = [];
  for (let i = 0; i + 1 < events.length; i += 1) {
    const A = events[i];
    const B = events[i + 1];
    if (A.rest || B.rest) continue;
    if ((A.midi ?? Number.NaN) !== (B.midi ?? Number.NaN)) continue;
    if (!(A.tie === "start" || A.tie === "continue")) continue;
    if (!(B.tie === "stop" || B.tie === "continue")) continue;
    const r = mergePairAt(events, i, "a");
    if (r.ok && !r.droppedLyric) out.push({ index: i, dur: A.dur + B.dur });
  }
  return out;
}

/** 같은 높이 붙임줄 쌍인데 두 음에 서로 다른 가사가 따로 적혀 있어 자동으로 합치지 않은 자리(앞 음 인덱스) — 사람이 확인해야 한다 */
export function sameTieLyricConflicts(events: ScoreEvent[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < events.length; i += 1) {
    const A = events[i];
    const B = events[i + 1];
    if (A.rest || B.rest) continue;
    if ((A.midi ?? Number.NaN) !== (B.midi ?? Number.NaN)) continue;
    if (!(A.tie === "start" || A.tie === "continue")) continue;
    if (!(B.tie === "stop" || B.tie === "continue")) continue;
    const r = mergePairAt(events, i, "a");
    if (r.ok && r.droppedLyric) out.push(i);
  }
  return out;
}

/** 같은 높이 붙임줄 쌍을 한 마디 안에서 모두 하나로 정리한다(다른 높이 이음줄은 사람이 판단하므로 두고, 사람이 고를 수 있는 쌍도 아직 남는다) */
export function mergeSameTiePairs(events: ScoreEvent[]): { events: ScoreEvent[]; count: number; firstIndex: number | null } {
  let cur = events.slice();
  let count = 0;
  let firstIndex: number | null = null;
  for (let step = 0; step < MAX_EVENTS_PER_BAR; step += 1) {
    const pairs = sameTiePairs(cur);
    if (!pairs.length) break;
    const r = mergePairAt(cur, pairs[0].index, "a");
    if (!r.ok) break;
    if (firstIndex === null) firstIndex = r.index;
    cur = r.events;
    count += 1;
  }
  return { events: cur, count, firstIndex };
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

export type VoiceName = "melody" | "S" | "A" | "T" | "B";
export type NormalizeResult = { ok: true; score: ScoreJson } | { ok: false; code: string; bar?: number; voice?: VoiceName };

/** 마디 배열에서 처음 넘치는 마디를 찾는다(장기 악보 보호: 자르지 않고 거절). */
function findOverflow(bars: unknown, beats: number, voice: VoiceName): { bar: number; voice: VoiceName; total: number; limit: number } | null {
  if (!Array.isArray(bars)) return null;
  for (let i = 0; i < bars.length; i += 1) {
    const b = bars[i];
    if (!b || typeof b !== "object") continue;
    const info = barOverflowInfo((b as { events?: unknown }).events, beats);
    if (info.overflow) return { bar: i + 1, voice, total: info.total, limit: info.limit };
  }
  return null;
}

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
  // 한 마디를 넘치는 악보는 자르지 않고 거절한다 — 음·가사가 조용히 사라지지 않게(편집 화면에서 먼저 막는다).
  const ov0 = findOverflow(s.bars, beats, "melody");
  if (ov0) return { ok: false, code: "bar_overflow", bar: ov0.bar, voice: ov0.voice };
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
    duet: null,
  };
  if (s.satb && typeof s.satb === "object") {
    const sa = s.satb as Record<string, unknown>;
    const out: Partial<ScoreSatb> = {};
    for (const k of ["S", "A", "T", "B"] as const) {
      const ov = findOverflow(sa[k], beats, k);
      if (ov) return { ok: false, code: "bar_overflow", bar: ov.bar, voice: ov.voice };
      const v = normalizeBars(sa[k], beats, bars.length);
      if (!v) return { ok: false, code: "bad_satb" };
      out[k] = v;
    }
    score.satb = out as ScoreSatb;
  }
  if (s.duet && typeof s.duet === "object") {
    const du = s.duet as Record<string, unknown>;
    const out: Partial<ScoreDuet> = {};
    for (const k of ["S", "A"] as const) {
      const ov = findOverflow(du[k], beats, k);
      if (ov) return { ok: false, code: "bar_overflow", bar: ov.bar, voice: ov.voice };
      const v = normalizeBars(du[k], beats, bars.length);
      if (!v) return { ok: false, code: "bad_duet" };
      out[k] = v;
    }
    score.duet = out as ScoreDuet;
  }
  if (typeof s.style_mode === "string" && ["standard", "faithful", "simple"].includes(s.style_mode)) score.style_mode = s.style_mode;
  const dr = s.duet_report;
  if (dr && typeof dr === "object" && !Array.isArray(dr)) {
    const h = dr as Record<string, unknown>;
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0);
    const detail = (x: unknown): Record<string, number> | undefined => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return undefined;
      const o: Record<string, number> = {};
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) if (typeof v === "number" && Number.isFinite(v)) o[k] = Math.max(0, Math.round(v));
      return o;
    };
    const bd = detail(h.before_detail);
    const ad = detail(h.after_detail);
    const ar = Array.isArray(h.alto_range) && h.alto_range.length === 2 && h.alto_range.every((x) => typeof x === "number" && Number.isFinite(x)) ? ([h.alto_range[0], h.alto_range[1]] as [number, number]) : null;
    score.duet_report = {
      voices: "S+A",
      before_issues: num(h.before_issues),
      after_issues: num(h.after_issues),
      fixed_count: num(h.fixed_count),
      remaining_bars: Array.isArray(h.remaining_bars) ? h.remaining_bars.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(0, 400) : [],
      ...(typeof h.unison_fallbacks === "number" ? { unison_fallbacks: num(h.unison_fallbacks) } : {}),
      ...(bd ? { before_detail: bd } : {}),
      ...(ad ? { after_detail: ad } : {}),
      ...(typeof h.soprano_octave_lift === "number" ? { soprano_octave_lift: num(h.soprano_octave_lift) } : {}),
      ...(typeof h.soprano_median === "number" && Number.isFinite(h.soprano_median) ? { soprano_median: h.soprano_median } : {}),
      ...(typeof h.alto_median === "number" && Number.isFinite(h.alto_median) ? { alto_median: h.alto_median } : {}),
      ...(ar ? { alto_range: ar } : {}),
    };
  }
  const hr = s.harmony_report;
  if (hr && typeof hr === "object" && !Array.isArray(hr)) {
    const h = hr as Record<string, unknown>;
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0);
    score.harmony_report = {
      before_issues: num(h.before_issues),
      after_issues: num(h.after_issues),
      fixed_count: num(h.fixed_count),
      remaining_bars: Array.isArray(h.remaining_bars) ? h.remaining_bars.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(0, 400) : [],
      ...(typeof h.unison_fallbacks === "number" ? { unison_fallbacks: num(h.unison_fallbacks) } : {}),
    };
  }
  score.review_summary = computeReviewSummary(score);
  if (new TextEncoder().encode(JSON.stringify(score)).length > MAX_SCORE_BYTES) return { ok: false, code: "too_big_score" };
  return { ok: true, score };
}

/** 편집기가 한 마디를 정규화해 넣는 목소리 — "DS"·"DA" 는 2부(S+A)의 소프라노·알토 */
export type EditableVoice = "melody" | "S" | "A" | "T" | "B" | "DS" | "DA";

/** 편집기에서 한 마디를 정규화해 넣는다(1부 멜로디 · 4부 SATB · 2부 듀엣 모두). */
export function setVoiceBar(score: ScoreJson, voice: EditableVoice, index: number, bar: ScoreBar): ScoreJson {
  const nb = normalizeBar(bar, score.beats);
  if (voice === "melody") {
    const bars = score.bars.slice();
    bars[index] = nb;
    return { ...score, bars };
  }
  if (voice === "DS" || voice === "DA") {
    if (!score.duet) return score;
    const key = voice === "DS" ? "S" : "A";
    const duet = { ...score.duet, [key]: score.duet[key].slice() };
    duet[key][index] = nb;
    return { ...score, duet };
  }
  if (!score.satb) return score;
  const satb = { ...score.satb, [voice]: score.satb[voice].slice() };
  satb[voice][index] = nb;
  return { ...score, satb };
}

/** 편집기에서 길이를 바꾼 뒤 그 마디만 다시 정리 */
export function withNormalizedBar(score: ScoreJson, voice: "melody" | "S" | "A" | "T" | "B", index: number, bar: ScoreBar): ScoreJson {
  return setVoiceBar(score, voice, index, bar);
}

/* ------------------------------------------------------------ 1부 멜로디 ↔ 소프라노(4부 S · 2부 S) 함께 고치기 */
/** 두 마디의 음(높이·길이·가사·붙임줄)이 같은지 — 신뢰도·issue 같은 메타는 견주지 않는다 */
export function sameNoteList(a: ScoreEvent[], b: ScoreEvent[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (Boolean(x.rest) !== Boolean(y.rest)) return false;
    if (x.rest) {
      if ((x.pos ?? 0) !== (y.pos ?? 0) || x.dur !== y.dur) return false;
      continue;
    }
    if (x.step !== y.step || (x.alter ?? 0) !== (y.alter ?? 0) || (x.octave ?? 4) !== (y.octave ?? 4)) return false;
    if ((x.lyric ?? "") !== (y.lyric ?? "")) return false;
    if (x.dur !== y.dur || (x.pos ?? 0) !== (y.pos ?? 0) || (x.tie ?? null) !== (y.tie ?? null)) return false;
  }
  return true;
}

/** 같은 소프라노 자리(4부 S · 2부 S · 1부 멜로디)에 바뀐 마디의 음을 그대로 옮긴다 — 그 자리의 코드는 그대로 둔다.
 *  normalizeBar 를 거치지 않고(입력 중인 멜로디 가사·공백까지 그대로) 옮긴 뒤, 붙임줄은 한 번만 다시 맞춘다
 *  (마디를 넘는 붙임줄이 한 마디씩 맞추느라 끊기지 않게).
 *  따로 고쳐 둔 성부(수정 전에 원본과 달랐던 마디)는 건드리지 않는다. */
export function syncSopranoTwins(prev: ScoreJson, next: ScoreJson, voice: "melody" | "S" | "A" | "T" | "B"): ScoreJson {
  if (voice !== "melody" && voice !== "S") return next;
  const src0 = voice === "melody" ? prev.bars : prev.satb?.S;
  const src1 = voice === "melody" ? next.bars : next.satb?.S;
  if (!src0 || !src1) return next;
  const mirror = (before: ScoreBar[] | undefined, after: ScoreBar[] | undefined): ScoreBar[] | undefined => {
    if (!before || !after) return after;
    let out: ScoreBar[] | null = null;
    for (let k = 0; k < src1.length; k += 1) {
      if (!before[k] || !after[k]) continue;
      if (sameNoteList(src0[k].events, src1[k].events)) continue; // 이번 수정으로 바뀐 마디만
      if (!sameNoteList(src0[k].events, before[k].events)) continue; // 따로 고친 성부 보존
      if (!out) out = after.slice();
      out[k] = { ...after[k], events: src1[k].events };
    }
    return out ? fixTies(out) : after;
  };
  let out = next;
  if (voice === "S") out = { ...out, bars: mirror(prev.bars, out.bars) ?? out.bars };
  if (voice === "melody" && out.satb) out = { ...out, satb: { ...out.satb, S: mirror(prev.satb?.S, out.satb.S) ?? out.satb.S } };
  if (out.duet) out = { ...out, duet: { ...out.duet, S: mirror(prev.duet?.S, out.duet.S) ?? out.duet.S } };
  return out;
}

export function getVoiceBars(score: ScoreJson, voice: "melody" | "S" | "A" | "T" | "B"): ScoreBar[] {
  if (voice === "melody") return score.bars;
  return score.satb ? score.satb[voice] ?? [] : [];
}

export const VOICE_LABEL: Record<string, string> = { melody: "멜로디", S: "소프라노", A: "알토", T: "테너", B: "베이스" };
/** 혼성 4부 안내 — 소프라노는 원곡 추출, 알토·테너·베이스는 AI 편곡(시험 기능) */
export const SATB_ORIGIN_NOTE = "소프라노(주선율)는 원곡에서 추출하고, 알토·테너·베이스는 AI가 새로 붙인 편곡(시험 기능)입니다.";
/** 2부·4부 편성 안내 (간결 문구) */
export const DUET_ORIGIN_NOTE = "2부·4부의 알토·테너·베이스는 AI 편곡 · 시험 기능";

/** 음표 하나의 신호등 등급. confidence 가 없는 이전 버전 악보는 neutral(중립). 엔진 규칙과 같은 기준. */
export function noteGrade(ev: Pick<ScoreEvent, "confidence" | "issue">): NoteGrade {
  if (typeof ev.confidence !== "number" || !Number.isFinite(ev.confidence)) return "neutral";
  if (ev.confidence < 0.4) return "bad";
  if (ev.confidence < 0.55 || (ev.issue && ev.issue !== "ok")) return "warn";
  return "ok";
}

export const ISSUE_LABEL: Record<string, string> = { pitch: "음정", rhythm: "박자", lyric: "가사", ok: "정상" };

/** 엔진의 review_summary 와 같은 규칙으로 집계한다(저장 시 서버가 다시 계산). */
export function computeReviewSummary(score: Pick<ScoreJson, "bars">): ReviewSummary {
  let total = 0, ok = 0, warn = 0, bad = 0, p = 0, r = 0, l = 0;
  const bars = new Set<number>();
  score.bars.forEach((bar, bi) => {
    for (const ev of bar.events) {
      if (ev.rest) continue;
      total += 1;
      const gd = noteGrade(ev);
      if (gd === "neutral") continue;
      if (gd === "ok") {
        ok += 1;
        continue;
      }
      if (gd === "bad") bad += 1;
      else warn += 1;
      bars.add(bi + 1);
      if (ev.issue === "pitch") p += 1;
      else if (ev.issue === "rhythm") r += 1;
      else if (ev.issue === "lyric") l += 1;
    }
  });
  return { total_notes: total, ok_count: ok, warn_count: warn, bad_count: bad, review_bars: [...bars].sort((a, b) => a - b), pitch_suspects: p, rhythm_suspects: r, lyric_suspects: l };
}

const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
const MINOR_FIFTHS = [-3, 4, -1, -6, 1, -4, 3, -2, 5, 0, -5, 2];
const MAJOR_NAME = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_NAME = ["Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm"];
const SHARP_PC = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_PC = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export type TransposeResult = { ok: true; score: ScoreJson; key: string } | { ok: false; code: "range" | "bad_semitones" };

/** 원클릭 조옮김(-12~+12 반음): 음표·코드·조표를 함께 옮긴다. 음역(24~96)을 벗어나면 통째로 거절한다. */
export function transposeScore(score: ScoreJson, semitones: number): TransposeResult {
  if (!Number.isInteger(semitones) || semitones < -12 || semitones > 12) return { ok: false, code: "bad_semitones" };
  if (semitones === 0) return { ok: true, score, key: score.key };
  const shiftBars = (bars: ScoreBar[]): ScoreBar[] | null => {
    const out: ScoreBar[] = [];
    for (const bar of bars) {
      const events: ScoreEvent[] = [];
      for (const ev of bar.events) {
        if (ev.rest || !ev.step) {
          events.push({ ...ev });
          continue;
        }
        const midi = midiOf(ev.step, ev.alter ?? 0, ev.octave ?? 4) + semitones;
        if (midi < 24 || midi > 96) return null;
        const n = fromMidi(midi);
        events.push({ ...ev, step: n.step, alter: n.alter, octave: n.octave, midi });
      }
      out.push({ ...bar, events });
    }
    return out;
  };
  const bars = shiftBars(score.bars);
  if (!bars) return { ok: false, code: "range" };
  let satb: ScoreSatb | null = null;
  if (score.satb) {
    const next: Partial<ScoreSatb> = {};
    for (const k of ["S", "A", "T", "B"] as const) {
      const v = shiftBars(score.satb[k]);
      if (!v) return { ok: false, code: "range" };
      next[k] = v;
    }
    satb = next as ScoreSatb;
  }
  let duet: ScoreDuet | null = null;
  if (score.duet) {
    const S = shiftBars(score.duet.S);
    const A = shiftBars(score.duet.A);
    if (!S || !A) return { ok: false, code: "range" };
    duet = { S, A };
  }
  const baseTonic = Number.isInteger(score.tonic) ? (score.tonic as number) : 0;
  const newTonic = (((baseTonic + semitones) % 12) + 12) % 12;
  const minor = Boolean(score.minor);
  const fifths = minor ? MINOR_FIFTHS[newTonic] : MAJOR_FIFTHS[newTonic];
  const key = minor ? MINOR_NAME[newTonic] : MAJOR_NAME[newTonic];
  const names = fifths < 0 ? FLAT_PC : SHARP_PC;
  const shiftSymbol = (sym: string): string => {
    const m = /^([A-G])([#b]?)(.*)$/.exec(sym);
    if (!m) return sym;
    const pc = (STEP_SEMITONE[m[1] as NoteStep] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + semitones + 12) % 12;
    return names[pc] + m[3];
  };
  const shiftChords = (b: ScoreBar[]): ScoreBar[] => b.map((bar) => ({ ...bar, chords: bar.chords.map((c) => ({ ...c, symbol: shiftSymbol(c.symbol) })) }));
  const outScore: ScoreJson = {
    ...score,
    key,
    fifths,
    tonic: newTonic,
    minor,
    bars: shiftChords(bars),
    satb: satb ? { S: shiftChords(satb.S), A: satb.A, T: satb.T, B: satb.B } : null,
    duet: duet ? { S: shiftChords(duet.S), A: duet.A } : null,
  };
  outScore.review_summary = computeReviewSummary(outScore);
  return { ok: true, score: outScore, key };
}

/**
 * 솔로 멜로디의 옥타브만 옮긴다(±1옥타브) — 음이름·임시표·조표·코드는 그대로 두고 오선 위 아래로 한 옥타브만 이동.
 *   · 화면 미리보기·사진(PNG)의 `옥타브 -1 / 원음 / +1` 버튼과 편집기의 옥타브 빠른 선택이 같은 함수를 쓴다.
 *   · 반음 조옮김(transposeScore)과 달리 음역 거절이 없다(표시용). 단 옥타브가 0~9 밖으로 가는 음은 그 자리에 둔다.
 *   · 4부·2부는 이미 사람이 부를 수 있는 성부 음역에 맞춰져 있어 건드리지 않는다(올리면 소프라노가 부를 수 없는 높이가 된다).
 *   · 붙임줄로 이어진 음도 같은 간격으로 함께 옮겨져 붙임줄이 유지된다.
 */
export function transposeOctave(score: ScoreJson, octaves: number): ScoreJson {
  const off = Number.isFinite(octaves) ? Math.trunc(octaves) : 0;
  if (off === 0) return score;
  const shiftBars = (bars: ScoreBar[]): ScoreBar[] =>
    bars.map((bar) => ({
      ...bar,
      events: bar.events.map((ev) => {
        if (ev.rest || !ev.step) return { ...ev };
        const octave = (ev.octave ?? 4) + off;
        if (octave < 0 || octave > 9) return { ...ev };
        return { ...ev, octave, midi: midiOf(ev.step, ev.alter ?? 0, octave) };
      }),
    }));
  return {
    ...score,
    bars: shiftBars(score.bars),
  };
}

export interface LowRegisterInfo {
  /** 멜로디 음표 수(쉼표 제외) */
  total: number;
  /** 덧줄 2개 이상인 낮은 음(G3=55 이하) 개수 */
  lowG3: number;
  /** 낮은음자리표 부근(C4=60 미만) 개수 */
  belowC4: number;
  /** 악보가 한 옥타브 낮게 만들어졌을 수 있는지 — 낮은 음이 많거나 중앙값이 C4 이하이고 아래쪽 25%가 C4 미만 */
  low: boolean;
}

/**
 * 멜로디의 낮은 음 분포를 센다 — 완성 악보 미리보기에서 "한 옥타브 낮게 나온 것 같아요" 안내를 강조할지 판단.
 *   · G3(55) 이하(높은음자리표 오선 아래 덧줄 2개 이상)가 3개 이상이고 전체의 15% 이상이면 낮음
 *   · 또는 중앙값이 C4(60) 이하이면서 아래쪽 25%가 C4 미만이면 낮음(엔진의 저음 +1옥타브 보정 기준과 같은 취지)
 */
export function analyzeLowRegister(score: ScoreJson): LowRegisterInfo {
  const midis: number[] = [];
  for (const bar of score.bars ?? []) {
    for (const ev of bar.events ?? []) {
      if (ev.rest || !ev.step) continue;
      const m = typeof ev.midi === "number" && Number.isFinite(ev.midi) ? ev.midi : midiOf(ev.step, ev.alter ?? 0, ev.octave ?? 4);
      if (Number.isFinite(m)) midis.push(m);
    }
  }
  const total = midis.length;
  const lowG3 = midis.filter((m) => m <= 55).length;
  const belowC4 = midis.filter((m) => m < 60).length;
  if (total < 4) return { total, lowG3, belowC4, low: false };
  const sorted = [...midis].sort((a, b) => a - b);
  const median = sorted[Math.floor(total / 2)];
  const p25 = sorted[Math.floor(total / 4)];
  const low = (lowG3 >= 3 && lowG3 / total >= 0.15) || (median <= 60 && p25 < 60);
  return { total, lowG3, belowC4, low };
}
