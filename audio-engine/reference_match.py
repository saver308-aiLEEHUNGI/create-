"""
레퍼런스 곡 자동 매칭 — 기준곡(레퍼런스)의 톤 밸런스로 내 곡을 당긴다.

무엇을 하나
  1) 기준곡을 FFT 평균 스펙트럼(Welch PSD)으로 분석해 32밴드(로그 간격 30Hz~16kHz)
     에너지 커브와 LUFS·RMS·크레스트 팩터를 뽑는다.
  2) 같은 방법으로 현재 믹스의 32밴드 커브를 재고, 밴드별 차이(dB)를
     match_strength(0~1) 만큼만 반영한 보정 커브를 만든다.
     · 밴드당 ±6dB 로 제한, 이웃 밴드 5점 스무딩 → 과도한 톤 변형·울림 방지
     · 보정 커브는 평균 0 dB 로 맞춰 전체 음량은 건드리지 않는다(밴런스만 이동)
  3) 보정 커브를 선형 위상 FIR(firwin2 + fftconvolve)로 적용한다.
     → 6-Band 파라메트릭 EQ 뒤에 붙는 제로 위상 스펙트럼 매칭이라 위상 왜곡이 없다.
  4) RMS 타깃 매칭: 기준곡 RMS 까지 남은 차이(match_strength 비율, ±6dB 제한)만큼
     프리 게인을 걸고, 기준곡이 더 밀도 높으면(크레스트 팩터가 낮으면) 그 차이만큼만
     가벼운 컴프레션으로 다이내믹 밀도를 맞춘다.

최종 음압은 여전히 사용자가 고른 target_lufs(LUFS 리미터 체인)가 결정한다.
레퍼런스 매칭은 "그 음압에서의 톤 밸런스·밀도" 를 기준곡 쪽으로 옮기는 역할이고,
RMS 매칭값은 그 앞단의 동작 레벨(리미터·컴프레서 구동량)을 기준곡 수준에 맞춘다.
그래서 리포트에는 기준곡/내 곡/처리 후의 LUFS·RMS·크레스트·밴드 커브를 모두 남긴다.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
import soundfile as sf
from scipy.signal import fftconvolve, firwin2, welch

from dsp import (
    EPS,
    compress,
    db_to_lin,
    ensure_stereo,
    integrated_lufs,
    lin_to_db,
    resample_audio,
    to_mono,
    true_peak_db,
)

ENGINE_NAME = "kaim-refmatch-32band-v1"

BAND_COUNT = 32
BAND_LO_HZ = 30.0
BAND_HI_HZ = 16000.0
MAX_BAND_GAIN_DB = 6.0
MAX_RMS_TRIM_DB = 6.0
MAX_CREST_RATIO = 2.5
NPERSEG = 8192

# 5점 스무딩 커널 (이웃 밴드와 급격히 어긋난 보정을 눌러 준다)
_SMOOTH = np.array([1.0, 2.0, 3.0, 2.0, 1.0], dtype=np.float64)
_SMOOTH /= _SMOOTH.sum()


# --------------------------------------------------------------------------- #
# 밴드 정의 · 스펙트럼 측정
# --------------------------------------------------------------------------- #
def band_edges(sr: int, count: int = BAND_COUNT, lo: float = BAND_LO_HZ, hi: float = BAND_HI_HZ) -> list[tuple[float, float]]:
    """로그 간격 밴드 경계. 재생 가능 대역(나이퀴스트)까지만 사용한다."""
    hi = min(float(hi), sr / 2 * 0.98)
    lo = max(float(lo), 20.0)
    if hi <= lo * 1.5:
        return [(lo, max(hi, lo * 1.5))]
    ratio = (hi / lo) ** (1.0 / count)
    edges = [(lo * ratio**i, lo * ratio ** (i + 1)) for i in range(count)]
    return edges


def band_centers(edges: list[tuple[float, float]]) -> np.ndarray:
    return np.array([np.sqrt(a * b) for a, b in edges], dtype=np.float64)


def average_spectrum(x: np.ndarray, sr: int) -> tuple[np.ndarray, np.ndarray]:
    """모노 신호의 FFT 평균 파워 스펙트럼(Welch). (freqs, psd)"""
    mono = to_mono(np.asarray(x, dtype=np.float32))
    if mono.size < 256:
        return np.zeros(2, dtype=np.float64), np.zeros(2, dtype=np.float64)
    nperseg = int(min(NPERSEG, max(256, 2 ** int(np.log2(max(256, mono.size // 8))))))
    freqs, psd = welch(mono.astype(np.float64), fs=sr, nperseg=nperseg, noverlap=nperseg // 2, detrend="constant", scaling="density")
    return freqs, np.asarray(psd, dtype=np.float64)


def band_curve(freqs: np.ndarray, psd: np.ndarray, edges: list[tuple[float, float]]) -> np.ndarray:
    """밴드별 평균 에너지(dB) — 빈 밴드는 이웃 값으로 채운다. 평균 0 dB 로 정규화."""
    values = np.full(len(edges), np.nan, dtype=np.float64)
    for i, (lo, hi) in enumerate(edges):
        mask = (freqs >= lo) & (freqs < hi)
        if not np.any(mask):
            continue
        energy = float(np.trapezoid(psd[mask], freqs[mask])) if hasattr(np, "trapezoid") else float(np.trapz(psd[mask], freqs[mask]))
        values[i] = 10.0 * np.log10(max(energy, EPS))
    values = _fill_nan(values)
    return values - float(np.mean(values))


def _fill_nan(values: np.ndarray) -> np.ndarray:
    v = np.array(values, dtype=np.float64)
    n = v.size
    if not np.any(np.isnan(v)):
        return v
    idx = np.arange(n)
    good = ~np.isnan(v)
    if not np.any(good):
        return np.zeros(n, dtype=np.float64)
    v[~good] = np.interp(idx[~good], idx[good], v[good])
    return v


def spectral_distance_db(a: np.ndarray, b: np.ndarray) -> float:
    """두 32밴드 커브의 평균 절대 차이(dB) — 매칭 품질 지표."""
    if a.size != b.size:
        return 0.0
    return float(np.mean(np.abs(np.asarray(a, dtype=np.float64) - np.asarray(b, dtype=np.float64))))


# --------------------------------------------------------------------------- #
# 기준곡 프로파일
# --------------------------------------------------------------------------- #
@dataclass
class ReferenceProfile:
    sample_rate: int
    duration_sec: float
    lufs: float | None
    rms_dbfs: float
    true_peak_dbtp: float
    crest_db: float
    centroid_hz: float
    bands_db: np.ndarray
    band_edges: list[tuple[float, float]] = field(default_factory=list)
    freqs: np.ndarray = field(default_factory=lambda: np.zeros(2))
    psd: np.ndarray = field(default_factory=lambda: np.zeros(2))

    def summary(self) -> dict[str, Any]:
        return {
            "lufs": round(self.lufs, 2) if self.lufs is not None else None,
            "rms_dbfs": round(self.rms_dbfs, 2),
            "true_peak_dbtp": round(self.true_peak_dbtp, 2),
            "crest_db": round(self.crest_db, 2),
            "centroid_hz": round(self.centroid_hz, 1),
            "duration_sec": round(self.duration_sec, 2),
            "sample_rate": self.sample_rate,
            "bands_db": [round(float(v), 2) for v in self.bands_db],
        }


def analyze_reference(path: str, target_sr: int | None = None) -> ReferenceProfile:
    """기준곡 파일(WAV/FLAC) → 프로파일. target_sr 이 주어지면 그 샘플레이트로 맞춘다."""
    data, sr = sf.read(path, always_2d=True, dtype="float32")
    x = ensure_stereo(data.T)
    sr = int(sr)
    if target_sr and int(target_sr) != sr:
        x = resample_audio(x, sr, int(target_sr))
        sr = int(target_sr)

    edges = band_edges(sr)
    freqs, psd = average_spectrum(x, sr)
    curve = band_curve(freqs, psd, edges)

    rms = float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if x.size else 0.0
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    e_sum = float(np.sum(psd)) + EPS
    centroid = float(np.sum(freqs * psd) / e_sum) if freqs.size == psd.size else 0.0

    return ReferenceProfile(
        sample_rate=sr,
        duration_sec=float(x.shape[-1] / sr) if sr else 0.0,
        lufs=integrated_lufs(x, sr),
        rms_dbfs=lin_to_db(rms),
        true_peak_dbtp=true_peak_db(x, sr),
        crest_db=lin_to_db(peak) - lin_to_db(rms) if rms > EPS else 0.0,
        centroid_hz=centroid,
        bands_db=curve,
        band_edges=edges,
        freqs=freqs,
        psd=psd,
    )


# --------------------------------------------------------------------------- #
# 보정 커브 → 제로 위상 FIR
# --------------------------------------------------------------------------- #
def design_matching_filter(sr: int, centers: np.ndarray, gains_db: np.ndarray) -> np.ndarray:
    """밴드 중심 주파수·게인(dB) → 선형 위상(대칭) FIR. 스펙트럼 매칭용."""
    nyq = sr / 2.0
    freq = [0.0]
    gain = [float(db_to_lin(gains_db[0]))]
    for f, g in zip(centers, gains_db):
        f = float(min(max(f, 1.0), nyq * 0.999))
        if f <= freq[-1] + 1e-6:
            continue
        freq.append(f)
        gain.append(float(db_to_lin(g)))
    if nyq <= freq[-1] + 1e-6:
        freq[-1] = nyq * 0.999
    else:
        freq.append(nyq)
        gain.append(float(gain[-1]))

    numtaps = 8193 if sr >= 32000 else (4097 if sr >= 16000 else 2049)
    numtaps = min(numtaps, max(65, 2 ** int(np.log2(max(65, sr)))))  # 짧은 파일 보호
    if numtaps % 2 == 0:
        numtaps += 1
    try:
        return firwin2(numtaps, freq, gain, fs=sr, window="hann")
    except Exception:
        return np.ones(numtaps, dtype=np.float64)


def _apply_fir(x: np.ndarray, taps: np.ndarray) -> np.ndarray:
    out = np.empty_like(x, dtype=np.float32)
    for ch in range(x.shape[0]):
        out[ch] = fftconvolve(x[ch], taps.astype(np.float32), mode="same").astype(np.float32)
    return out


# --------------------------------------------------------------------------- #
# 매칭 본체
# --------------------------------------------------------------------------- #
def apply_reference_match(
    x: np.ndarray,
    sr: int,
    reference: ReferenceProfile,
    strength: float = 1.0,
) -> tuple[np.ndarray, dict[str, Any]]:
    """
    현재 믹스 x(2, n) 를 기준곡 톤 밸런스/RMS/밀도 쪽으로 strength(0~1) 만큼 당긴다.
    반환: (처리된 신호, 리포트용 상세)
    """
    strength = float(np.clip(strength, 0.0, 1.0))
    report: dict[str, Any] = {"enabled": False, "engine": ENGINE_NAME, "strength": round(strength, 3)}
    if strength <= 0.0 or x.size == 0 or reference.bands_db.size == 0:
        return x, report

    edges = band_edges(sr)
    centers = band_centers(edges)

    mix_freqs, mix_psd = average_spectrum(x, sr)
    mix_db = band_curve(mix_freqs, mix_psd, edges)
    ref_db = band_curve(reference.freqs, reference.psd, edges) if reference.freqs.size == reference.psd.size else reference.bands_db
    if ref_db.size != mix_db.size:
        ref_db = np.interp(
            np.linspace(0, 1, mix_db.size),
            np.linspace(0, 1, ref_db.size),
            ref_db,
        )

    distance_before = spectral_distance_db(mix_db, ref_db)

    # 1) 32밴드 톤 밸런스 보정 (평균 0 dB 유지 → 음량은 그대로)
    delta = np.clip(ref_db - mix_db, -MAX_BAND_GAIN_DB, MAX_BAND_GAIN_DB) * strength
    delta = np.convolve(delta, _SMOOTH, mode="same")
    delta = np.clip(delta, -MAX_BAND_GAIN_DB, MAX_BAND_GAIN_DB)
    delta -= float(np.mean(delta))

    y = x
    if float(np.max(np.abs(delta))) >= 0.05:
        taps = design_matching_filter(sr, centers, delta)
        y = _apply_fir(np.ascontiguousarray(y, dtype=np.float32), taps)

    # 2) RMS 타깃 매칭 (기준곡 RMS 까지 남은 차이의 strength 비율, ±6dB)
    rms_before = lin_to_db(float(np.sqrt(np.mean(np.square(y, dtype=np.float64)))))
    rms_gain_db = float(np.clip((reference.rms_dbfs - rms_before) * strength, -MAX_RMS_TRIM_DB, MAX_RMS_TRIM_DB))
    if abs(rms_gain_db) >= 0.05:
        y = (y * db_to_lin(rms_gain_db)).astype(np.float32)

    # 3) 밀도(크레스트 팩터) 매칭 — 기준곡이 더 밀도 높을 때만, 가볍게
    crest_ratio = 1.0
    peak_after_gain = float(np.max(np.abs(y))) if y.size else 0.0
    crest_before = lin_to_db(peak_after_gain) - lin_to_db(float(np.sqrt(np.mean(np.square(y, dtype=np.float64)))))
    gap = crest_before - reference.crest_db - 1.0
    if gap > 0:
        crest_ratio = float(np.clip(1.0 + gap * 0.25 * strength, 1.0, MAX_CREST_RATIO))
        if crest_ratio > 1.02:
            # 피크 상단 6dB 만 눌러 크레스트 팩터를 기준곡 쪽으로 당긴다
            #  (RMS 게인 뒤 레벨에 관계없이 동작하도록 절대값이 아니라 현재 피크 대비로 잡는다)
            y = compress(
                y,
                sr,
                ratio=crest_ratio,
                threshold_db=lin_to_db(peak_after_gain) - 6.0,
                attack_ms=8.0,
                release_ms=140.0,
                makeup=False,
            )

    # 4) 결과 측정
    out_freqs, out_psd = average_spectrum(y, sr)
    out_db = band_curve(out_freqs, out_psd, edges)
    rms_after = lin_to_db(float(np.sqrt(np.mean(np.square(y, dtype=np.float64)))))
    crest_after = lin_to_db(float(np.max(np.abs(y)))) - rms_after

    report.update(
        {
            "enabled": True,
            "reference": reference.summary(),
            "band_hz": [round(float(c), 1) for c in centers],
            "band_gains_db": [round(float(v), 2) for v in delta],
            "tonal_distance_before_db": round(distance_before, 2),
            "tonal_distance_after_db": round(spectral_distance_db(out_db, ref_db), 2),
            "mix_bands_before_db": [round(float(v), 2) for v in mix_db],
            "mix_bands_after_db": [round(float(v), 2) for v in out_db],
            "rms": {
                "reference_dbfs": round(reference.rms_dbfs, 2),
                "before_dbfs": round(rms_before, 2),
                "trim_db": round(rms_gain_db, 2),
                "after_trim_dbfs": round(rms_after, 2),
            },
            "density": {
                "reference_crest_db": round(reference.crest_db, 2),
                "before_crest_db": round(crest_before, 2),
                "ratio": round(crest_ratio, 2),
                "after_crest_db": round(crest_after, 2),
            },
            # 최종 음압은 target_lufs 가 결정한다. 기준곡 RMS/크레스트는 톤·밀도·프리 게인 기준점으로만 쓴다.
            "absolute_loudness_from": "target_lufs",
        }
    )
    return y, report
