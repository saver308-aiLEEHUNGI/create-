// 음량 맞춤 A/B · 4대 환경 가상 청음 프리셋/그래프 시험
// 실행: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import {
  ENV_PRESETS,
  LISTEN_ENV_ORDER,
  BUTTERWORTH_Q_DB,
  FAIR_AB_NOTE,
  computeLoudnessMatchGains,
  buildEnvChain,
  getEnvPreset,
  envFilterSummary,
  isListenEnv,
} from "../src/lib/ab-env.ts";

test("4대 환경 프리셋 — 원음/스마트폰/승용차/블루투스 순서와 라벨", () => {
  assert.deepEqual(LISTEN_ENV_ORDER, ["orig", "phone", "car", "bt"]);
  assert.equal(ENV_PRESETS.orig.label, "원음 (기본)");
  assert.match(ENV_PRESETS.phone.label, /스마트폰 스피커/);
  assert.match(ENV_PRESETS.car.label, /승용차 카오디오/);
  assert.match(ENV_PRESETS.bt.label, /블루투스 이어폰/);
  assert.equal(ENV_PRESETS.orig.filters.length, 0);
  assert.equal(isListenEnv("bt"), true);
  assert.equal(isListenEnv("stream"), false);
  assert.equal(FAIR_AB_NOTE, "커져서 좋아 보이는 착각 없이 순수 음질 차이만 듣기");
});

test("환경별 필터 파라미터가 브리프 범위 안에 있다", () => {
  const phone = ENV_PRESETS.phone;
  assert.equal(phone.mono, true);
  const hp = phone.filters.find((f) => f.type === "highpass");
  assert.ok(hp && hp.freq >= 280 && hp.freq <= 340); // ~320Hz HPF
  assert.ok(Math.abs(hp.q - BUTTERWORTH_Q_DB) < 1e-6);
  const mid = phone.filters.find((f) => f.type === "peaking");
  assert.ok(mid && mid.freq >= 1500 && mid.freq <= 3000 && mid.gain > 0 && mid.gain <= 4);

  const car = ENV_PRESETS.car;
  const reso = car.filters.find((f) => f.type === "peaking" && f.freq >= 80 && f.freq <= 140);
  assert.ok(reso && reso.gain > 2); // 80~140Hz 공진 부스트
  const warm = car.filters.find((f) => f.freq >= 180 && f.freq <= 320 && f.type === "peaking");
  assert.ok(warm && warm.gain > 0 && warm.gain < 2); // 중저역 약간 웜
  const roll = car.filters.find((f) => f.type === "highshelf" && f.gain < 0);
  assert.ok(roll && roll.freq >= 5000); // 고역 롤오프

  const bt = ENV_PRESETS.bt;
  const sub = bt.filters.find((f) => f.type === "highpass");
  assert.ok(sub && sub.freq <= 40); // 초저역 정리
  const low = bt.filters.find((f) => f.type === "lowshelf" && f.gain > 0);
  const high = bt.filters.find((f) => f.type === "highshelf" && f.gain > 0);
  assert.ok(low && high); // V자형 가벼운 저/고역 부스트
});

test("음량 맞춤 A/B — 큰 쪽만 감쇠하고 부스트하지 않는다", () => {
  // 마스터가 +3 dB 크면 마스터만 -3 dB
  const g1 = computeLoudnessMatchGains(-17, -14, true);
  assert.equal(g1.applied, true);
  assert.equal(g1.before, 1);
  assert.ok(Math.abs(g1.after - Math.pow(10, -3 / 20)) < 1e-9);
  assert.equal(g1.after < 1 && g1.after > 0, true);

  // 원본이 더 크면 원본만 감쇠
  const g2 = computeLoudnessMatchGains(-11, -14, true);
  assert.equal(g2.after, 1);
  assert.ok(Math.abs(g2.before - Math.pow(10, -3 / 20)) < 1e-9);

  // 끄면 둘 다 1
  const off = computeLoudnessMatchGains(-17, -14, false);
  assert.deepEqual([off.before, off.after, off.applied, off.reason], [1, 1, false, "off"]);

  // 값이 없거나 NaN 이면 안전하게 기본 0 dB
  for (const [a, b] of [
    [null, -14],
    [-14, undefined],
    [NaN, -14],
    [Infinity, -14],
  ]) {
    const g = computeLoudnessMatchGains(a, b, true);
    assert.deepEqual([g.before, g.after, g.applied, g.reason], [1, 1, false, "no-data"]);
  }
  // 최대 감쇠 -24 dB 로 제한
  const huge = computeLoudnessMatchGains(-40, -10, true);
  assert.ok(Math.abs(huge.after - Math.pow(10, -24 / 20)) < 1e-9);
  // 거의 같으면 적용 안 함
  const eq = computeLoudnessMatchGains(-14.0, -14.02, true);
  assert.equal(eq.applied, false);
});

function mkConnector() {
  const n = { connects: [], connect(dest, out, inp) { n.connects.push({ dest, out, inp }); } };
  return n;
}

function mockCtx() {
  const created = { gain: [], biquad: [], splitter: [] };
  const mkNode = (tag) => {
    const node = {
      tag,
      connects: [],
      connect(dest, out, inp) {
        node.connects.push({ dest, out, inp });
      },
    };
    return node;
  };
  return {
    created,
    ctx: {
      createGain() {
        const n = mkNode("gain");
        n.gain = { value: 1 };
        created.gain.push(n);
        return n;
      },
      createBiquadFilter() {
        const n = mkNode("biquad");
        n.type = "lowpass";
        n.frequency = { value: 350 };
        n.Q = { value: 1 };
        n.gain = { value: 0 };
        created.biquad.push(n);
        return n;
      },
      createChannelSplitter(n) {
        const s = mkNode("splitter");
        s.channels = n;
        created.splitter.push(s);
        return s;
      },
    },
  };
}

test("buildEnvChain — 원음은 바이패스(필터 0개) input→dest 직결", () => {
  const { ctx, created } = mockCtx();
  const input = mkConnector();
  const dest = mkConnector();
  const built = buildEnvChain(ctx, input, dest, "orig");
  assert.equal(created.biquad.length, 0);
  assert.equal(built.filters.length, 0);
  assert.equal(input.connects.length, 1);
  assert.equal(input.connects[0].dest, dest);
});

test("buildEnvChain — 스마트폰: 모노 합산 + 320Hz HPF + 2.2kHz 피크가 실제 오디오 노드에 걸린다", () => {
  const { ctx, created } = mockCtx();
  const input = mkConnector();
  const dest = mkConnector();
  const built = buildEnvChain(ctx, input, dest, "phone");
  assert.equal(created.splitter.length, 1);
  assert.equal(created.splitter[0].channels, 2);
  // L/R → 0.5 게인 → mono gain
  const halfGains = created.gain.filter((g) => g.gain.value === 0.5);
  assert.equal(halfGains.length, 2);
  // L/R 두 반쪽 게인이 같은 mono 합산 노드로 모인다
  const monoNode = halfGains[0].connects[0].dest;
  assert.equal(halfGains[1].connects[0].dest, monoNode);
  assert.ok(monoNode.connects.some((c) => c.dest === created.biquad[0]));
  assert.equal(built.filters.length, 2);
  const [hp, pk] = created.biquad;
  assert.equal(hp.type, "highpass");
  assert.equal(hp.frequency.value, 320);
  assert.ok(Math.abs(hp.Q.value - BUTTERWORTH_Q_DB) < 1e-6);
  assert.equal(pk.type, "peaking");
  assert.equal(pk.frequency.value, 2200);
  assert.equal(pk.gain.value, 2.5);
  assert.equal(pk.Q.value, 1.0);
  // 체인 끝이 dest 에 연결됨
  assert.ok(created.biquad[created.biquad.length - 1].connects.some((c) => c.dest === dest));
});

test("buildEnvChain — 승용차 3필터 · 블루투스 3필터가 노드에 설정되고 dest 연결", () => {
  for (const env of ["car", "bt"]) {
    const { ctx, created } = mockCtx();
    const input = { connect() {}, connects: [] };
    const dest = { connect() {}, connects: [] };
    const preset = getEnvPreset(env);
    const built = buildEnvChain(ctx, input, dest, env);
    assert.equal(created.biquad.length, preset.filters.length);
    preset.filters.forEach((spec, i) => {
      assert.equal(created.biquad[i].type, spec.type);
      assert.equal(created.biquad[i].frequency.value, spec.freq);
      if (spec.gain !== undefined) assert.equal(created.biquad[i].gain.value, spec.gain);
    });
    assert.ok(created.biquad[created.biquad.length - 1].connects.some((c) => c.dest === dest));
    assert.ok(envFilterSummary(env).length > 0);
  }
});
