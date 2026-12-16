"""
공통 DSP 유틸 — EQ · 압축 · LUFS · 트루피크 리미팅 · 스테레오 처리.

모든 오디오는 내부적으로 float32, shape=(channels, samples) 로 다룬다.
(64-bit float 연산 후 마지막에 float32 로 캐스팅)
"""
from __future__ import annotations

import math
from typing import Iterable, Sequence

import numpy as np
from scipy.ndimage import maximum_filter1d
from scipy.signal import lfilter, resample_poly, sosfilt, sosfiltfilt

EPS = 1e-9


# --------------------------------------------------------------------------- #
# 기본 변환
# --------------------------------------------------------------------------- #
def ensure_stereo(x: np.ndarray) -> np.ndarray:
    """(samples,) 또는 (channels, samples) → (2, samples) float32"""
    if x.ndim == 1:
        return np.stack([x, x]).astype(np.float32)
    if x.shape[0] == 1:
        return np.repeat(x, 2, axis=0).astype(np.float32)
    if x.shape[0] > 2:
        # 서라운드 등은 앞 2채널만 사용
        return x[:2].astype(np.float32)
    return x.astype(np.float32)


def to_mono(x: np.ndarray) -> np.ndarray:
    return np.mean(x, axis=0) if x.ndim > 1 else x


def resample_audio(x: np.ndarray, sr_from: int, sr_to: int) -> np.ndarray:
    if sr_from == sr_to:
        return x
    g = math.gcd(int(sr_from), int(sr_to))
    return resample_poly(x, int(sr_to) // g, int(sr_from) // g, axis=-1).astype(np.float32)


def db_to_lin(db: float) -> float:
    return float(10 ** (db / 20.0))


def lin_to_db(v: float) -> float:
    return float(20 * np.log10(max(abs(v), EPS)))


# --------------------------------------------------------------------------- #
# RBJ biquad (파라메트릭 EQ)
# --------------------------------------------------------------------------- #
def _biquad(kind: str, freq: float, gain_db: float, q: float, sr: int) -> np.ndarray:
    """RBJ Audio EQ Cookbook 계수 → sos 1개"""
    freq = float(np.clip(freq, 10.0, sr / 2 * 0.98))
    q = max(float(q), 0.1)
    w0 = 2 * math.pi * freq / sr
    cos_w0 = math.cos(w0)
    sin_w0 = math.sin(w0)

    if kind == "high_pass":
        alpha = sin_w0 / (2 * q)
        b0 = (1 + cos_w0) / 2
        b1 = -(1 + cos_w0)
        b2 = (1 + cos_w0) / 2
        a0 = 1 + alpha
        a1 = -2 * cos_w0
        a2 = 1 - alpha
    elif kind == "low_shelf":
        A = 10 ** (gain_db / 40)
        alpha = sin_w0 / 2 * math.sqrt(2)
        sq = 2 * math.sqrt(A) * alpha
        b0 = A * ((A + 1) - (A - 1) * cos_w0 + sq)
        b1 = 2 * A * ((A - 1) - (A + 1) * cos_w0)
        b2 = A * ((A + 1) - (A - 1) * cos_w0 - sq)
        a0 = (A + 1) + (A - 1) * cos_w0 + sq
        a1 = -2 * ((A - 1) + (A + 1) * cos_w0)
        a2 = (A + 1) + (A - 1) * cos_w0 - sq
    elif kind == "high_shelf":
        A = 10 ** (gain_db / 40)
        alpha = sin_w0 / 2 * math.sqrt(2)
        sq = 2 * math.sqrt(A) * alpha
        b0 = A * ((A + 1) + (A - 1) * cos_w0 + sq)
        b1 = -2 * A * ((A - 1) + (A + 1) * cos_w0)
        b2 = A * ((A + 1) + (A - 1) * cos_w0 - sq)
        a0 = (A + 1) - (A - 1) * cos_w0 + sq
        a1 = 2 * ((A - 1) - (A + 1) * cos_w0)
        a2 = (A + 1) - (A - 1) * cos_w0 - sq
    else:  # peak
        A = 10 ** (gain_db / 40)
        alpha = sin_w0 / (2 * q)
        b0 = 1 + alpha * A
        b1 = -2 * cos_w0
        b2 = 1 - alpha * A
        a0 = 1 + alpha / A
        a1 = -2 * cos_w0
        a2 = 1 - alpha / A

    if abs(b0) < EPS and abs(b1) < EPS and abs(b2) < EPS:
        return np.array([[1.0, 0.0, 0.0, 1.0, 0.0, 0.0]])
    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]])


def apply_eq(x: np.ndarray, sr: int, bands: Iterable[dict], phase_mode: str = "linear") -> np.ndarray:
    """
    6-Band 파라메트릭 EQ.
    phase_mode='linear' → sosfiltfilt(제로 위상, 위상 왜곡 0)
    phase_mode='analog' → sosfilt(최소 위상, 아날로그 느낌)
    """
    y = np.asarray(x, dtype=np.float64).copy()
    for band in bands:
        gain = float(band.get("gain_db", band.get("gainDb", 0.0)))
        kind = str(band.get("type", "peak"))
        if kind != "high_pass" and abs(gain) < 0.01:
            continue
        sos = _biquad(kind, float(band.get("freq", 1000)), gain, float(band.get("q", 0.707)), sr)
        try:
            y = sosfiltfilt(sos, y, axis=-1) if phase_mode == "linear" else sosfilt(sos, y, axis=-1)
        except ValueError:
            # 트랙이 필터 차수보다 짧은 경우
            y = sosfilt(sos, y, axis=-1)
    return y.astype(np.float32)


# --------------------------------------------------------------------------- #
# 다이내믹스
# --------------------------------------------------------------------------- #
def compress(
    x: np.ndarray,
    sr: int,
    ratio: float = 3.0,
    threshold_db: float = -18.0,
    attack_ms: float = 12.0,
    release_ms: float = 120.0,
    makeup: bool = True,
) -> np.ndarray:
    """피드포워드 소프트니 컴프레서 (벡터화 구현)."""
    if ratio <= 1.01:
        return x
    ratio = float(np.clip(ratio, 1.01, 20.0))
    a_att = math.exp(-1.0 / max(sr * attack_ms / 1000.0, 1.0))
    a_rel = math.exp(-1.0 / max(sr * release_ms / 1000.0, 1.0))

    level = np.abs(x).max(axis=0).astype(np.float64)
    att = lfilter([1 - a_att], [1, -a_att], level, zi=[level[0] * a_att])[0]
    rel = lfilter([1 - a_rel], [1, -a_rel], level, zi=[level[0] * a_rel])[0]
    env = np.where(level > np.roll(att, 1), att, np.maximum(att, rel))

    env_db = 20 * np.log10(np.maximum(env, EPS))
    over = env_db - threshold_db
    gain_db = np.where(over > 0, -over * (1 - 1 / ratio), 0.0)
    gain = 10 ** (gain_db / 20.0)

    # 게인 커브 스무딩(지퍼 노이즈 방지)
    a_smooth = math.exp(-1.0 / max(sr * 0.004, 1.0))
    gain = lfilter([1 - a_smooth], [1, -a_smooth], gain)

    y = x * gain
    if makeup:
        # 자동 메이크업: 최대 감쇠량의 절반을 보상해 음량 균형을 유지
        max_reduction = float(np.max(1 - gain)) if gain.size else 0.0
        if max_reduction > 0:
            y = y * (1 + min(max_reduction, 0.6) * 0.5)
    return y.astype(np.float32)


def _sos_lowpass(sr: int, cutoff: float, order: int = 4) -> np.ndarray:
    from scipy.signal import butter

    return butter(order, cutoff / (sr / 2), btype="low", output="sos")


def multiband_compress(x: np.ndarray, sr: int, ratios: Sequence[float], thresholds=(-20.0, -18.0, -18.0)) -> np.ndarray:
    """저역(<200Hz) · 중역(200~4kHz) · 고역(>4kHz) 3밴드 컴프레서."""
    low_sos = _sos_lowpass(sr, min(200.0, sr / 4))
    mid_sos = _sos_lowpass(sr, min(4000.0, sr / 3))

    low = sosfiltfilt(low_sos, x, axis=-1) if x.shape[-1] > 64 else sosfilt(low_sos, x, axis=-1)
    below4k = sosfiltfilt(mid_sos, x, axis=-1) if x.shape[-1] > 64 else sosfilt(mid_sos, x, axis=-1)
    mid = below4k - low
    high = x - below4k

    low = compress(low, sr, ratio=ratios[0], threshold_db=thresholds[0], attack_ms=18, release_ms=160)
    mid = compress(mid, sr, ratio=ratios[1], threshold_db=thresholds[1], attack_ms=8, release_ms=90)
    high = compress(high, sr, ratio=ratios[2], threshold_db=thresholds[2], attack_ms=3, release_ms=60)
    return (low + mid + high).astype(np.float32)


# --------------------------------------------------------------------------- #
# 음압 (LUFS) · 트루피크
# --------------------------------------------------------------------------- #
def integrated_lufs(x: np.ndarray, sr: int) -> float | None:
    try:
        import pyloudnorm as pyln
    except ImportError:  # pragma: no cover
        return None
    meter = pyln.Meter(sr)
    # pyloudnorm 은 (samples, channels) 를 기대
    data = np.asarray(x, dtype=np.float64).T
    if data.shape[0] < int(sr * 0.4):
        return None
    try:
        value = float(meter.integrated_loudness(data))
    except Exception:
        return None
    return value if np.isfinite(value) else None


def true_peak_db(x: np.ndarray, sr: int, oversample: int = 4) -> float:
    up = resample_poly(x, oversample, 1, axis=-1)
    peak = float(np.max(np.abs(up))) if up.size else 0.0
    return lin_to_db(peak)


def normalize_lufs(x: np.ndarray, sr: int, target_lufs: float) -> tuple[np.ndarray, float | None, float]:
    """타깃 LUFS 로 정규화. (출력, 측정 전 LUFS, 적용 게인 dB)"""
    measured = integrated_lufs(x, sr)
    if measured is None:
        # LUFS 측정 실패(짧은 파일·무음) → RMS 기준 -18dBFS 로 대체
        rms = float(np.sqrt(np.mean(np.square(x)))) if x.size else 0.0
        if rms < EPS:
            return x, None, 0.0
        gain_db = float(np.clip(-18.0 - lin_to_db(rms), -24.0, 24.0))
    else:
        gain_db = float(np.clip(target_lufs - measured, -30.0, 30.0))
    return (x * db_to_lin(gain_db)).astype(np.float32), measured, round(gain_db, 2)


def limit_true_peak(
    x: np.ndarray,
    sr: int,
    ceiling_db: float = -1.0,
    lookahead_ms: float = 5.0,
    release_ms: float = 45.0,
) -> tuple[np.ndarray, float]:
    """
    4배 오버샘플링으로 트루피크를 검출하는 룩어헤드 리미터.
    천장을 넘으면 동적 게인 리덕션 → 남은 초과분은 정적 트림으로 정확히 맞춘다.
    """
    ceiling = db_to_lin(ceiling_db)
    tp = true_peak_db(x, sr)
    if tp <= ceiling_db:
        return x, tp

    os = 4
    up = resample_poly(x, os, 1, axis=-1)
    env = np.abs(up).max(axis=0)
    look = max(1, int(sr * os * lookahead_ms / 1000.0))
    env = maximum_filter1d(env, size=look, mode="nearest")
    a_rel = math.exp(-1.0 / max(sr * os * release_ms / 1000.0, 1.0))
    env = lfilter([1 - a_rel], [1, -a_rel], env)
    gain_up = np.minimum(1.0, ceiling / np.maximum(env, EPS))

    n = x.shape[-1]
    if gain_up.size < n * os:
        gain_up = np.pad(gain_up, (0, n * os - gain_up.size), mode="edge")
    gain = gain_up[: n * os].reshape(n, os).min(axis=1)
    a_s = math.exp(-1.0 / max(sr * 0.002, 1.0))
    gain = lfilter([1 - a_s], [1, -a_s], gain)

    y = (x * gain).astype(np.float32)
    for _ in range(3):
        tp = true_peak_db(y, sr)
        if tp <= ceiling_db + 0.05:
            break
        y = (y * db_to_lin(ceiling_db - tp)).astype(np.float32)
        tp = true_peak_db(y, sr)
    return y, round(tp, 2)


# --------------------------------------------------------------------------- #
# 스테레오 · 새추레이션
# --------------------------------------------------------------------------- #
def stereo_width(x: np.ndarray, pct: float) -> np.ndarray:
    """pct 100 = 원본, 0 = 모노, 140 = 넓게"""
    if x.shape[0] < 2:
        return x
    width = max(0.0, pct / 100.0)
    mid = (x[0] + x[1]) / 2
    side = (x[0] - x[1]) / 2 * width
    return np.stack([mid + side, mid - side]).astype(np.float32)


def stereo_metrics(x: np.ndarray) -> dict:
    if x.shape[0] < 2:
        return {"width_pct": 0.0, "correlation": 1.0, "side_energy": 0.0}
    mid = (x[0] + x[1]) / 2
    side = (x[0] - x[1]) / 2
    mid_e = float(np.mean(mid**2))
    side_e = float(np.mean(side**2))
    total = mid_e + side_e + EPS
    corr = float(np.corrcoef(x[0], x[1])[0, 1]) if np.std(x[0]) > EPS and np.std(x[1]) > EPS else 1.0
    return {
        "width_pct": round(side_e / total * 100, 1),
        "correlation": round(corr if np.isfinite(corr) else 1.0, 3),
        "side_energy": round(side_e, 6),
    }


def analog_warmth(x: np.ndarray, drive: float = 1.12) -> np.ndarray:
    """진공관 배음 느낌의 소프트 새추레이션 (tanh + 약한 2차 배음)"""
    y = np.tanh(x * drive) / np.tanh(drive)
    return (y * 0.985 + (y**2 - np.mean(y**2)) * 0.015).astype(np.float32)


def soft_clip(x: np.ndarray, threshold: float = 0.85, knee_ratio: float = 0.7) -> np.ndarray:
    """
    마스터 버스 소프트 클리퍼.
    knee(threshold*knee_ratio) 이하는 그대로 두고, 그 위만 tanh 로 눌러
    최대 진폭이 threshold 에 점근하도록 만든다(저레벨 왜곡 최소화).
    """
    t = float(np.clip(threshold, 0.05, 0.999))
    knee = t * float(np.clip(knee_ratio, 0.1, 0.98))
    a = np.abs(x)
    over = a > knee
    if not np.any(over):
        return x
    y = x.copy()
    span = t - knee
    y[over] = np.sign(x[over]) * (knee + span * np.tanh((a[over] - knee) / span))
    return y.astype(np.float32)


def peak_normalize(x: np.ndarray, ceiling_db: float = -0.1) -> np.ndarray:
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    if peak < EPS:
        return x
    target = db_to_lin(ceiling_db)
    if peak > target:
        x = x * (target / peak)
    return x.astype(np.float32)


def fade(x: np.ndarray, sr: int, in_ms: float = 5.0, out_ms: float = 30.0) -> np.ndarray:
    n = x.shape[-1]
    y = x.copy()
    ni = min(n, max(1, int(sr * in_ms / 1000)))
    no = min(n, max(1, int(sr * out_ms / 1000)))
    y[..., :ni] *= np.linspace(0, 1, ni, dtype=np.float32)
    y[..., -no:] *= np.linspace(1, 0, no, dtype=np.float32)
    return y


# --------------------------------------------------------------------------- #
# 키 조절 · 게이트 · 리버브
# --------------------------------------------------------------------------- #
def pitch_shift(x: np.ndarray, sr: int, semitones: float) -> tuple[np.ndarray, bool]:
    """속도를 유지하는 피치 시프트. pedalboard 미설치 시 원본 반환(적용 여부 보고)."""
    if abs(semitones) < 1e-6:
        return x, True
    try:
        from pedalboard import PitchShift  # type: ignore

        board = PitchShift(semitones=float(semitones))
        return np.asarray(board(x, sr), dtype=np.float32), True
    except Exception:
        return x, False


def noise_gate(x: np.ndarray, sr: int, strength: str = "weak") -> np.ndarray:
    if strength == "off":
        return x
    threshold_db = {"weak": -55.0, "medium": -48.0, "strong": -42.0}.get(strength, -55.0)
    thr = db_to_lin(threshold_db)
    env = np.abs(x).max(axis=0).astype(np.float64)
    a = math.exp(-1.0 / max(sr * 0.01, 1.0))
    env = lfilter([1 - a], [1, -a], env)
    gain = np.where(env < thr, 0.08, 1.0)
    a_s = math.exp(-1.0 / max(sr * 0.005, 1.0))
    gain = lfilter([1 - a_s], [1, -a_s], gain)
    return (x * gain).astype(np.float32)


def add_reverb(x: np.ndarray, sr: int, pct: float, decay_sec: float = 0.9) -> np.ndarray:
    """합성 임펄스 응답 컨볼루션 리버브 (pct 0~50 → wet 0~35%)."""
    if pct <= 0:
        return x
    from scipy.signal import fftconvolve

    rng = np.random.default_rng(20261214)
    n = int(sr * decay_sec)
    t = np.arange(n, dtype=np.float32) / sr
    wet_level = min(0.35, pct / 100.0 * 0.7)
    out = np.empty_like(x)
    for ch in range(x.shape[0]):
        ir = rng.standard_normal(n).astype(np.float32) * np.exp(-t * 5.5)
        ir[0] = 1.0
        ir /= np.sqrt(np.sum(ir**2)) + EPS
        out[ch] = fftconvolve(x[ch], ir, mode="same")[: x.shape[-1]]
    return ((1 - wet_level) * x + wet_level * out).astype(np.float32)
