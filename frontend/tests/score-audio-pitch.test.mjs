// 0.5x·0.75x 음정 고정(피치 유지) 재생 — 440Hz 시험음이 0.5x에서 440Hz 유지(220Hz 아님),
// 0.75x에서 440Hz 유지(330Hz 아님) 임을 수치로 확인한다. (2026-12-30 리뷰 7번)
// 실행: node --test tests/score-audio-pitch.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { synthVoiceSamples, wsolaTimeStretch } from "../src/lib/score/score-audio.ts";

const SR = 22050;

function tone(freq, sec, sr = SR, amp = 0.3) {
  const out = new Float32Array(Math.round(sr * sec));
  for (let i = 0; i < out.length; i += 1) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

/** 한 주파수의 DFT 크기(구간 평균). 440 vs 220 vs 330 을 직접 비교해 우세 주파수를 판정한다. */
function magAt(x, sr, freq, startSec, sec) {
  const a = Math.floor(startSec * sr);
  const n = Math.min(Math.round(sec * sr), x.length - a);
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i += 1) {
    const ph = (2 * Math.PI * freq * i) / sr;
    re += x[a + i] * Math.cos(ph);
    im += x[a + i] * Math.sin(ph);
  }
  return Math.sqrt(re * re + im * im) / Math.max(1, n);
}

function bestOf(x, sr, freqs, startSec, sec) {
  let best = freqs[0];
  let bestM = -1;
  for (const f of freqs) {
    const m = magAt(x, sr, f, startSec, sec);
    if (m > bestM) {
      bestM = m;
      best = f;
    }
  }
  return best;
}

/** 기존 방식(playbackRate=rate)의 소리 — 원래 버퍼를 rate 배속으로 다시 샘플링하면 음이 내려간다. */
function playbackRateResample(x, rate) {
  const out = new Float32Array(Math.round(x.length / rate));
  for (let i = 0; i < out.length; i += 1) out[i] = x[Math.min(x.length - 1, Math.round(i * rate))];
  return out;
}

const CANDS = [110, 165, 220, 330, 440, 660, 880];

test("WSOLA 440Hz 시험음 — 0.5x는 길이 2배·음정 440Hz 유지 / 0.75x는 길이 1.333배·440Hz 유지", () => {
  const x = tone(440, 2.0);
  const half = wsolaTimeStretch([x], SR, 0.5)[0];
  assert.ok(Math.abs(half.length / SR - 4.0) < 0.15, `0.5x 길이 ${half.length / SR}s`);
  const f50 = bestOf(half, SR, CANDS, 0.5, 0.5);
  assert.equal(f50, 440);
  assert.ok(magAt(half, SR, 440, 0.5, 0.5) > 20 * magAt(half, SR, 220, 0.5, 0.5), "0.5x 에서 220Hz 성분이 우세하면 안 된다");

  const threeQuarter = wsolaTimeStretch([x], SR, 0.75)[0];
  assert.ok(Math.abs(threeQuarter.length / SR - 2.0 / 0.75) < 0.15, `0.75x 길이 ${threeQuarter.length / SR}s`);
  const f75 = bestOf(threeQuarter, SR, CANDS, 0.4, 0.5);
  assert.equal(f75, 440);
  assert.ok(magAt(threeQuarter, SR, 440, 0.4, 0.5) > 20 * magAt(threeQuarter, SR, 330, 0.4, 0.5), "0.75x 에서 330Hz 성분이 우세하면 안 된다");

  // 크기(에너지)가 크게 줄지 않는다(겹침 합 = 1)
  const rms = (y, a, b) => {
    let s = 0;
    const i0 = Math.floor(a * SR);
    const i1 = Math.min(y.length, Math.floor(b * SR));
    for (let i = i0; i < i1; i += 1) s += y[i] * y[i];
    return Math.sqrt(s / Math.max(1, i1 - i0));
  };
  assert.ok(rms(half, 0.6, 1.6) > 0.15, `WSOLA 출력 RMS ${rms(half, 0.6, 1.6)}`);
});

test("대조 — 음정 고정을 끈 기존 방식(playbackRate=rate)은 440Hz가 220Hz·330Hz로 내려간다(PDF 지적)", () => {
  const x = tone(440, 2.0);
  const old50 = playbackRateResample(x, 0.5);
  const old75 = playbackRateResample(x, 0.75);
  assert.equal(bestOf(old50, SR, CANDS, 0.3, 0.5), 220);
  assert.equal(bestOf(old75, SR, CANDS, 0.3, 0.5), 330);
});

test("멜로디 피아노 — 느린 빠르기(bpm×rate)로 다시 합성해도 A4(440Hz)는 그대로다(0.5x·0.75x)", () => {
  const bar = {
    events: [{ rest: false, step: "A", alter: 0, octave: 4, midi: 69, dur: 16, pos: 0, lyric: "라", tie: null }],
    chords: [],
  };
  const bars = [bar];
  const base = synthVoiceSamples(bars, 4, 120, SR);
  assert.equal(bestOf(base, SR, CANDS, 0.05, 0.2), 440);

  const slow50 = synthVoiceSamples(bars, 4, 120 * 0.5, SR);
  const slow75 = synthVoiceSamples(bars, 4, 120 * 0.75, SR);
  // 길이: 한 마디 2.0초가 0.5x → 4.0초, 0.75x → 2.67초로 늘어난다(+꼬리 0.4초)
  assert.ok(Math.abs(base.length / SR - 2.4) < 0.02, `원래 길이 ${base.length / SR}`);
  assert.ok(Math.abs(slow50.length / SR - 4.4) < 0.02, `0.5x 길이 ${slow50.length / SR}`);
  assert.ok(Math.abs(slow75.length / SR - 3.0667) < 0.02, `0.75x 길이 ${slow75.length / SR}`);
  // 음정은 440Hz 유지 — 220Hz·330Hz 로 내려가지 않는다
  assert.equal(bestOf(slow50, SR, CANDS, 0.1, 0.3), 440);
  assert.equal(bestOf(slow75, SR, CANDS, 0.08, 0.25), 440);
  assert.ok(magAt(slow50, SR, 440, 0.1, 0.3) > 20 * magAt(slow50, SR, 220, 0.1, 0.3));
  assert.ok(magAt(slow75, SR, 440, 0.08, 0.25) > 20 * magAt(slow75, SR, 330, 0.08, 0.25));
  // 대조: 기존 방식(원래 버퍼를 playbackRate 0.5/0.75 로 재생)은 음이 내려간다
  assert.equal(bestOf(playbackRateResample(base, 0.5), SR, CANDS, 0.05, 0.2), 220);
  assert.equal(bestOf(playbackRateResample(base, 0.75), SR, CANDS, 0.05, 0.2), 330);
});

test("ScoreEditor — 음정 고정 토글(기본 켬)이 멜로디·보컬·L/R 검산·4부 연습 모든 소스에 적용된다", () => {
  const src = fs.readFileSync(new URL("../src/components/ScoreEditor.tsx", import.meta.url), "utf8");
  assert.match(src, /const \[pitchLock, setPitchLock\] = useState\(true\);/); // 기본 켬
  assert.match(src, /data-score-pitch-lock/);
  assert.match(src, /const stretch = pitchLock && rate < 1;/);
  assert.match(src, /const effBpm = stretch \? score\.bpm \* rate : score\.bpm;/);
  assert.match(src, /const pbRate = stretch \? 1 : rate;/);
  // 피아노·4부 합성 모두 느린 빠르기(effBpm), 보컬은 WSOLA 스트레치 + pbRate
  assert.match(src, /synthVoiceBuffer\(ctx, score\.bars, beats, effBpm\)/);
  assert.match(src, /synthVoiceBuffer\(ctx, getVoiceBars\(score, v\), beats, effBpm\)/);
  assert.match(src, /vPlayBuf = stretch \? getStretchedVocal\(ctx, vocalBuf, rate as 0\.5 \| 0\.75\) : vocalBuf;/);
  // 클로드 필수 2: 보컬 시간 늘이기 계산은 피아노를 출발시키기 전(now 를 정하기 전)에 끝나야 한다
  assert.ok(src.indexOf("vPlayBuf = stretch ? getStretchedVocal") < src.indexOf("const now = ctx.currentTime + 0.04;"));
  // 시작점이 음수인 곡 보컬 지연 출발
  assert.match(src, /if \(vOff < 0\) vs\.start\(now \+ -vOff \/ rate, 0\);/);
  // 0.75x 는 단3도(3반음)가 아니라 완전4도(약 5반음)
  assert.ok(src.includes("완전4도"));
  assert.ok(!src.includes("\"단3도\""));
  assert.match(src, /ps\.playbackRate\.value = pbRate;/);
  assert.match(src, /vs\.playbackRate\.value = pbRate;/);
  assert.match(src, /s\.playbackRate\.value = pbRate;/);
  // 토글을 바꾸면 재생 중 다시 시작(설정 변경 감지에 pitchLock 포함)
  assert.match(src, /prev\.pitchLock === pitchLock/);
  // lib 모듈: WSOLA + 스트레치 AudioBuffer
  assert.match(fs.readFileSync(new URL("../src/lib/score/score-audio.ts", import.meta.url), "utf8"), /export function stretchAudioBuffer/);
});
