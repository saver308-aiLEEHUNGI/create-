"""
공통 DSP 유틸 — EQ · 압축 · LUFS · 트루피크 리미팅 · 스테레오 처리.

모든 오디오는 내부적으로 float32, shape=(channels, samples) 로 다룬다.
(64-bit float 연산 후 마지막에 float32 로 캐스팅)
"""
from __future__ import annotations

import math
import shutil
import subprocess
from typing import Iterable, Sequence

import numpy as np
from scipy.ndimage import maximum_filter1d, uniform_filter1d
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
        sosfiltfilt 는 필터를 정방향 + 역방향으로 두 번 적용한다. 진폭 응답은 |H|² 가 되어
        dB 게인이 2배가 된다(요청 -3 dB → 실제 -6 dB). 그래서 linear 모드에서는 각 밴드의
        gain_db 를 절반(/2)으로 넣어 biquad 를 설계해, 결과 진폭이 요청한 gain_db 와 같도록
        바로잡는다(주파수·Q·위상 특성은 그대로).
        · high_pass 는 게인이 아니라 차단 필터라 gain_db 를 쓰지 않는다 — 2회 적용으로
          경사가 2차(-12 dB/oct) → 4차(-24 dB/oct)로 가팔라지는 제로 위상 4차 하이패스가
          의도된 동작이다(30 Hz 서브컷이 더 단단해짐).
    phase_mode='analog' → sosfilt(최소 위상, 아날로그 느낌) — gain_db 를 그대로 사용
    """
    linear = phase_mode == "linear"
    y = np.asarray(x, dtype=np.float64).copy()
    for band in bands:
        gain = float(band.get("gain_db", band.get("gainDb", 0.0)))
        kind = str(band.get("type", "peak"))
        if kind != "high_pass" and abs(gain) < 0.01:
            continue
        # 제로 위상(2회 적용)의 |H|² 2배 게인 보상 — 호출부에서 따로 0.5 를 곱하지 말 것(이중 보정 금지)
        design_gain = gain / 2.0 if (linear and kind != "high_pass") else gain
        sos = _biquad(kind, float(band.get("freq", 1000)), design_gain, float(band.get("q", 0.707)), sr)
        try:
            y = sosfiltfilt(sos, y, axis=-1) if linear else sosfilt(sos, y, axis=-1)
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
    lookahead_ms: float = 3.0,
    release_ms: float = 80.0,
    attack_ms: float = 1.5,
    oversample: int = 4,
) -> tuple[np.ndarray, float]:
    """
    4배 오버샘플링 트루피크 리미터 (스테레오 링크 · 룩어헤드 어택 · 지수 릴리즈).

    동작:
      1) 4x 오버샘플 파형에서 천장을 넘는 샘플의 '필요 감쇠량(dB)'을 구한다.
      2) 룩어헤드(lookahead_ms)만큼 미리 같은 감쇠를 걸어 어택을 준비한다.
      3) dB 도메인의 지수 릴리즈  env[n] = max(att[n], env[n-1] - c) 를
         max-plus 닫힌 식(max_{k<=n}(att[k] + c*k) - c*n)으로 벡터화해 계산한다.
      4) 어택 구간을 짧게 평탄화(이동평균 2회)하고, 오버샘플 게인을 원래 샘플
         그리드로 최소값 다운샘플한 뒤 신호에 곱한다.

    이전 구현은 max 필터를 건 포락선에 느린 1극 저역통과(45ms)를 다시 걸어
    피크가 거의 반영되지 않았고(게인이 항상 1), 결국 남은 초과분을 신호 전체
    정적 트림으로 깎아 음압이 5~6 dB 날아갔다. 이 버전은 피크마다 정확히 필요한
    만큼만 게인을 내리고 릴리즈로 복귀한다.
    """
    x = np.asarray(x, dtype=np.float32)
    n = x.shape[-1]
    os = int(oversample)
    tp = true_peak_db(x, sr, os)
    if tp <= ceiling_db:
        return x, round(tp, 2)

    ceiling = db_to_lin(ceiling_db)
    up = resample_poly(x, os, 1, axis=-1)
    peak = np.abs(up).max(axis=0).astype(np.float32)
    del up
    m = peak.shape[0]

    # 1) 오버샘플 그리드에서 천장 초과분(dB)
    att = np.maximum(0.0, 20.0 * np.log10(np.maximum(peak, 1e-9) / ceiling)).astype(np.float32)
    del peak

    # 2) 룩어헤드: att_f[i] = max(att[i .. i+L])
    L = max(1, int(round(sr * os * lookahead_ms / 1000.0)))
    size = min(L + 1, m)
    if size > 1:
        att_f = maximum_filter1d(att, size=size, origin=-(size // 2), mode="constant", cval=0.0)
    else:
        att_f = att

    # 3) 지수 릴리즈 (dB 도메인, 정확한 max-plus 닫힌 식)
    c = np.float32((20.0 / math.log(10.0)) / max(release_ms / 1000.0 * sr * os, 1.0))
    k = np.arange(m, dtype=np.float32)
    env = np.maximum.accumulate(att_f + c * k) - c * k
    env = np.maximum(env, att)
    del att_f, k

    # 4) 어택 평탄화 — 룩어헤드 구간 안에서 게인이 급격히 꺾이지 않도록 이동평균 2회
    S = max(1, int(round(sr * os * attack_ms / 1000.0)))
    if S > 1 and m > 2 * S + 1:
        env = uniform_filter1d(env, size=2 * S + 1, mode="nearest")
        env = uniform_filter1d(env, size=2 * S + 1, mode="nearest")

    gain_up = (np.float32(10.0) ** (-env / np.float32(20.0))).astype(np.float32)
    del env

    # 오버샘플 4개 중 최소 게인을 대표값으로 사용(보수적 → 트루피크 보장)
    need = n * os
    if gain_up.shape[0] < need:
        gain_up = np.pad(gain_up, (0, need - gain_up.shape[0]), mode="edge")
    gain = gain_up[:need].reshape(n, os).min(axis=1).astype(np.float32)
    del gain_up

    y = (x * gain).astype(np.float32)

    # 5) 잔여 초과분(보통 0.05 dB 미만)만 정적 트림으로 확실히 마감
    for _ in range(3):
        tp = true_peak_db(y, sr, os)
        if tp <= ceiling_db + 0.01:
            break
        y = (y * db_to_lin(ceiling_db - tp)).astype(np.float32)
    tp = true_peak_db(y, sr, os)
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
def _rubberband_ready() -> bool:
    """pyrubberband + rubberband CLI(rubberband-cli 패키지) 가 모두 있는지."""
    if shutil.which("rubberband") is None:
        return False
    try:
        import pyrubberband  # noqa: F401  # type: ignore

        return True
    except Exception:
        return False


def available_pitch_engine() -> str:
    """현재 환경에서 쓸 수 있는 최선의 피치 엔진 이름 (/health 표기용)."""
    if _rubberband_ready():
        return "rubberband"
    try:
        import pedalboard  # noqa: F401  # type: ignore

        return "pedalboard"
    except Exception:
        return "none"


_RB_FLAGS: dict[str, str] | None = None


def _rubberband_flags() -> dict[str, str]:
    """
    설치된 rubberband CLI 가 지원하는 옵션만 골라 낸다(버전별 차이 대응).
      · 2.x (Ubuntu 22.04 기본 2.0.0) : -P/--precise → 시간 왜곡 최소화(오프라인 마스터링용)
      · 3.x 이후                      : -F/--formant(포먼트 보존), -3/--fine(R3 엔진)
    """
    global _RB_FLAGS
    if _RB_FLAGS is not None:
        return _RB_FLAGS
    flags: dict[str, str] = {}
    try:
        help_text = subprocess.run(["rubberband", "-h"], capture_output=True, text=True, timeout=15).stdout.lower()
    except Exception:
        help_text = ""
    if "--precise" in help_text:
        flags["--precise"] = ""
    if "--formant" in help_text:
        flags["--formant"] = ""
    if "--fine" in help_text:
        flags["--fine"] = ""
    _RB_FLAGS = flags
    return flags


def _rubberband_pitch_shift(x: np.ndarray, sr: int, semitones: float) -> np.ndarray | None:
    """
    Rubberband CLI 로 포먼트를 보존한 고음질 피치 시프트.
    pyrubberband 는 (samples, channels) 배열을 임시 WAV 로 넘기고 결과를 같은 형태로 돌려준다.
    """
    try:
        import pyrubberband as pyrb  # type: ignore
    except Exception:
        return None

    y: np.ndarray | None = None
    # 1차: 설치된 CLI 가 지원하는 품질 플래그, 2차: 기본 옵션(모르는 플래그로 실패하는 경우 대비)
    for extra in (_rubberband_flags(), {}):
        try:
            y = pyrb.pitch_shift(np.ascontiguousarray(x.T, dtype=np.float32), int(sr), float(semitones), rbargs=dict(extra))
            break
        except Exception:
            y = None
    if y is None:
        return None

    y = np.asarray(y, dtype=np.float32)
    if y.ndim == 1:
        y = np.stack([y, y])
    elif y.shape[0] != x.shape[0] and y.shape[-1] == x.shape[0]:
        y = y.T
    if y.shape[0] == 1:
        y = np.repeat(y, 2, axis=0)
    if y.shape[0] != x.shape[0]:
        return None

    # Rubberband 는 길이가 몇 샘플 늘거나 줄 수 있다 → 원본 길이에 정확히 맞춘다
    n = x.shape[-1]
    if y.shape[-1] > n:
        y = y[:, :n]
    elif y.shape[-1] < n:
        y = np.pad(y, ((0, 0), (0, n - y.shape[-1])))
    return np.ascontiguousarray(y, dtype=np.float32)


def pitch_shift(x: np.ndarray, sr: int, semitones: float) -> tuple[np.ndarray, bool, str]:
    """
    속도를 유지하는 피치 시프트. 반환: (출력, 적용 여부, 실제 엔진)

    엔진 우선순위
      1) rubberband  — pyrubberband + rubberband-cli. 포먼트·템포 유지, 스튜디오급
      2) pedalboard  — 순수 파이썬 폴백 (품질·속도 모두 열세)
      3) none        — 둘 다 없으면 원본을 그대로 돌려주고 ok=False
    """
    if abs(semitones) < 1e-6:
        return x, True, "none"

    if _rubberband_ready():
        shifted = _rubberband_pitch_shift(x, sr, semitones)
        if shifted is not None:
            return shifted, True, "rubberband"

    try:
        from pedalboard import PitchShift  # type: ignore

        board = PitchShift(semitones=float(semitones))
        y = np.asarray(board(x, sr), dtype=np.float32)
        if y.shape == x.shape:
            return y, True, "pedalboard"
        n = x.shape[-1]
        y = y[..., :n] if y.shape[-1] > n else np.pad(y, ((0, 0), (0, n - y.shape[-1])))
        return np.ascontiguousarray(y, dtype=np.float32), True, "pedalboard"
    except Exception:
        return x, False, "none"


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
