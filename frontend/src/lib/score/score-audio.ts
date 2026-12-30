/**
 * 악보 편집기 검산 재생용 오디오 합성·음정 고정 시간 늘이기(WSOLA).
 * 화면(ScoreEditor)과 단위시험이 함께 쓴다 — DOM/React 의존 없는 순수 함수(브라우저에서만 Web Audio 타입 사용).
 *
 * 음정 고정(피치 유지) 느린 재생 두 가지 방법
 *  1) 멜로디 피아노(합성 음): 느린 배율의 빠르기(bpm × rate)로 다시 합성한다 — 음높이는 그대로, 길이만 늘어난다(정확·무손실).
 *  2) 원곡 보컬(녹음 버퍼): WSOLA(파형 유사 구간을 찾아 겹쳐 이어 붙이는 시간 축 변형)로 길이를 1/rate 배로 늘린다 —
 *     음높이는 그대로(440Hz → 440Hz). 늘인 버퍼는 playbackRate 1.0 으로 재생한다.
 * 음정 고정을 끄면 기존처럼 원래 버퍼를 playbackRate=rate(0.5/0.75)로 재생해 반음이 내려가는 소리를 들을 수 있다.
 */
import type { ScoreBar, ScoreEvent } from "./score-model";

export type SynthNote = { start: number; end: number; midi: number };

const STEP_SEMITONE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** 음표 이벤트의 MIDI 번호(저장된 midi 가 있으면 그것, 없으면 step·alter·octave 로 계산) */
function eventMidi(ev: ScoreEvent): number {
  if (typeof ev.midi === "number" && Number.isFinite(ev.midi)) return ev.midi;
  return ((ev.octave ?? 4) + 1) * 12 + (STEP_SEMITONE[ev.step ?? "C"] ?? 0) + (ev.alter ?? 0);
}

/** 악보 마디 이벤트 → 합성할 음표 목록(붙임줄로 이어진 음은 하나로 합침). 단위는 16분 칸. */
export function collectVoiceNotes(bars: ScoreBar[], beats: number): SynthNote[] {
  const B = beats * 4;
  const out: Array<SynthNote & { tie?: string | null }> = [];
  bars.forEach((bar, bi) => {
    for (const ev of bar.events) {
      if (ev.rest || !ev.step) continue;
      const dur = ev.dur || 0;
      if (dur <= 0) continue;
      const a = bi * B + (ev.pos ?? 0);
      const e = a + dur;
      const p = eventMidi(ev);
      const tie = ev.tie ?? null;
      const last = out[out.length - 1];
      if (last && last.midi === p && last.end === a && (tie === "stop" || tie === "continue") && (last.tie === "start" || last.tie === "continue")) {
        last.end = e;
        last.tie = tie;
      } else out.push({ start: a, end: e, midi: p, tie });
    }
  });
  return out.map(({ start, end, midi }) => ({ start, end, midi }));
}

/** 악보 한 성부를 엔진과 같은 피아노 음색으로 합성한다(모노 Float32Array, sr 샘플레이트). */
export function synthVoiceSamples(bars: ScoreBar[], beats: number, bpm: number, sr: number): Float32Array {
  const B = beats * 4;
  const u = 15 / Math.max(20, bpm);
  const totalSec = Math.max(0.5, bars.length * B * u + 0.4);
  const len = Math.round(totalSec * sr);
  const data = new Float32Array(len);
  for (const n of collectVoiceNotes(bars, beats)) {
    const f = 440 * Math.pow(2, (n.midi - 69) / 12);
    const t0 = n.start * u;
    const dur = (n.end - n.start) * u;
    const i0 = Math.max(0, Math.floor(t0 * sr));
    const cnt = Math.min(len - i0, Math.ceil((dur + 0.06) * sr));
    if (cnt <= 0) continue;
    const decay = 1.1 + 0.9 / Math.max(dur, 0.12);
    for (let i = 0; i < cnt; i++) {
      const t = i / sr;
      const att = Math.min(1, t / 0.006);
      const rel = Math.min(1, Math.max(0, (dur + 0.05 - t) / 0.05));
      const env = att * Math.exp(-t * decay) * rel * 0.22;
      const w = 2 * Math.PI * f * t;
      data[i0 + i] += env * (Math.sin(w) + 0.42 * Math.sin(2 * w) + 0.2 * Math.sin(3 * w) + 0.09 * Math.sin(4 * w));
    }
  }
  let pk = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(data[i]);
    if (a > pk) pk = a;
  }
  if (pk > 1e-6) {
    const g = 0.82 / pk;
    for (let i = 0; i < len; i++) data[i] *= g;
  }
  return data;
}

/** 합성 결과를 Web Audio AudioBuffer 로 만든다. */
export function synthVoiceBuffer(ctx: BaseAudioContext, bars: ScoreBar[], beats: number, bpm: number): AudioBuffer {
  const data = synthVoiceSamples(bars, beats, bpm, ctx.sampleRate);
  const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
  buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
  return buf;
}

/* ------------------------------------------------------------------ */
/* WSOLA — 음높이를 유지한 채 길이를 1/rate 배로 늘리는 시간 축 변형         */
/* ------------------------------------------------------------------ */

function corr(x: Float32Array, a: number, y: Float32Array, b: number, len: number, stride: number): number {
  const n = Math.min(len, y.length - b, x.length - a);
  let s = 0;
  let ea = 0;
  let eb = 0;
  for (let i = 0; i < n; i += stride) {
    const xv = x[a + i];
    const yv = y[b + i];
    s += xv * yv;
    ea += xv * xv;
    eb += yv * yv;
  }
  const den = Math.sqrt(ea * eb);
  return den > 1e-9 ? s / den : 0;
}

/** 후보 위치 nom±S 에서 '자연스러운 이어짐(cont)'과 가장 닮은 프레임 위치를 찾는다(거친 탐색 → 정밀 탐색). */
function searchBestPosition(x: Float32Array, nom: number, cont: number, S: number, W: number, L: number): number {
  const inLen = x.length;
  const lo = Math.max(-S, -nom);
  const hi = Math.min(S, inLen - W - nom);
  if (lo > hi) return Math.max(0, Math.min(inLen - W, nom));
  const t0 = Math.max(0, Math.min(inLen - L, cont));
  let best = lo;
  let bestScore = -Infinity;
  for (let d = lo; d <= hi; d += 4) {
    const sc = corr(x, nom + d, x, t0, L, 4);
    if (sc > bestScore) {
      bestScore = sc;
      best = d;
    }
  }
  const c0 = Math.max(lo, best - 4);
  const c1 = Math.min(hi, best + 4);
  for (let d = c0; d <= c1; d += 1) {
    const sc = corr(x, nom + d, x, t0, L, 2);
    if (sc > bestScore) {
      bestScore = sc;
      best = d;
    }
  }
  return nom + best;
}

/**
 * 채널별 Float32Array 를 rate 배속(0.5 → 2배 길이, 0.75 → 1.333배 길이)으로 늘린다. 음높이는 그대로다.
 * 프레임 W=1024(약 46ms @22.05kHz), 합성 홉 Hs=W/2(50% 겹침, Hann 창 합 = 1), 분석 홉 Ha=Hs×rate.
 * 정렬(δ)은 0번 채널에서 한 번만 구해 모든 채널에 같은 위치를 적용한다(스테레오 위상 유지).
 */
export function wsolaTimeStretch(channels: Float32Array[], sampleRate: number, rate: number): Float32Array[] {
  const chCount = channels.length;
  const inLen = chCount ? channels[0].length : 0;
  const outLen = Math.max(1, Math.round(inLen / rate));
  const W = Math.min(1024, Math.max(64, Math.floor(inLen / 4)));
  const Hs = Math.max(1, Math.floor(W / 2));
  const out = channels.map(() => new Float32Array(outLen));
  if (inLen === 0) return out;
  if (rate >= 1 || inLen < W * 3) {
    // 아주 짧거나 늘릴 필요 없는 소리 — 선형 보간으로 길이만 맞춘다(시험용 저수준 폴백)
    for (let c = 0; c < chCount; c++) {
      const src = channels[c];
      const dst = out[c];
      for (let i = 0; i < outLen; i++) {
        const p = i * rate;
        const i0 = Math.floor(p);
        const f = p - i0;
        dst[i] = (src[i0] ?? 0) * (1 - f) + (src[Math.min(inLen - 1, i0 + 1)] ?? 0) * f;
      }
    }
    return out;
  }
  const Ha = Hs * rate; // 입력 분석 홉(실수 샘플): rate<1 이면 Hs 보다 작다
  const S = Math.max(32, Math.min(160, Math.round(sampleRate * 0.0073))); // 탐색 범위 약 ±7ms
  const L = W >> 1;
  const win = new Float32Array(W);
  for (let n = 0; n < W; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / W);
  const ref = channels[0];
  let prevPos = 0;
  let outPos = 0;
  for (let f = 0; outPos < outLen; f += 1) {
    let pos: number;
    if (f === 0) pos = 0;
    else pos = searchBestPosition(ref, Math.round(f * Ha), prevPos + Hs, S, W, L);
    pos = Math.max(0, Math.min(inLen - W, pos));
    const nMax = Math.min(W, outLen - outPos);
    for (let c = 0; c < chCount; c++) {
      const src = channels[c];
      const dst = out[c];
      for (let n = 0; n < nMax; n++) dst[outPos + n] += src[pos + n] * win[n];
    }
    prevPos = pos;
    outPos += Hs;
  }
  return out;
}

/** 원곡 보컬 AudioBuffer 를 음정 그대로 rate 배속(0.5·0.75)으로 늘린 새 AudioBuffer. */
export function stretchAudioBuffer(ctx: BaseAudioContext, buf: AudioBuffer, rate: number): AudioBuffer {
  const chans: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c += 1) chans.push(buf.getChannelData(c));
  const out = wsolaTimeStretch(chans, buf.sampleRate, rate);
  const res = ctx.createBuffer(buf.numberOfChannels, out[0]?.length ?? 1, buf.sampleRate);
  for (let c = 0; c < out.length; c += 1) res.copyToChannel(out[c] as Float32Array<ArrayBuffer>, c);
  return res;
}
