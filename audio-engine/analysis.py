"""
1차 AI 청음 분석 — 5~10초 내 곡의 음향 상태를 점수화한다.

프로덕션 4단계 엔진(v2.8)은 Demucs 스템 분리 + CLAP/MERT 레퍼런스 유사도 + 구조 분석 +
전문가 역학습 모델을 사용한다. 이 모듈은 그중 GPU 없이도 즉시 계산 가능한
음향 지표(LUFS·트루피크·스펙트럼 밸런스·스테레오·구조)를 담당하고,
레퍼런스 유사도 모델은 `reference_model.py`(후속)에서 같은 점수 계약으로 붙일 수 있게 분리했다.
"""
from __future__ import annotations

import math
from typing import Any

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

from dsp import (
    EPS,
    ensure_stereo,
    integrated_lufs,
    lin_to_db,
    stereo_metrics,
    to_mono,
    true_peak_db,
)

TARGET_LUFS = -14.0
FRAME = 8192
HOP = 4096


def _load(path: str) -> tuple[np.ndarray, int]:
    data, sr = sf.read(path, always_2d=True, dtype="float32")
    # soundfile: (samples, channels) → (channels, samples)
    return ensure_stereo(data.T), int(sr)


def _spectral_features(x: np.ndarray, sr: int) -> dict[str, float]:
    mono = to_mono(x)
    if sr > 24000:
        mono = resample_poly(mono, 1, 2).astype(np.float32)
        sr = sr // 2
    n = len(mono)
    if n < FRAME:
        return {"centroid_hz": 0.0, "rolloff_hz": 0.0, "low_share": 0.0, "mid_share": 0.0, "high_share": 0.0,
                "harshness": 0.0, "sibilance": 0.0, "air": 0.0}

    freqs = np.fft.rfftfreq(FRAME, 1 / sr)
    total = np.zeros_like(freqs)
    steps = max(1, (n - FRAME) // HOP + 1)
    # 최대 400 프레임만 균등 샘플링 (긴 곡 속도 보호)
    idx = np.linspace(0, max(0, n - FRAME), min(steps, 400)).astype(int)
    for start in idx:
        frame = mono[start : start + FRAME] * np.hanning(FRAME)
        total += np.abs(np.fft.rfft(frame))

    energy = total**2
    e_sum = float(energy.sum()) + EPS
    centroid = float((freqs * energy).sum() / e_sum)
    cum = np.cumsum(energy)
    rolloff = float(freqs[np.searchsorted(cum, cum[-1] * 0.85)])

    def share(lo: float, hi: float) -> float:
        m = (freqs >= lo) & (freqs < hi)
        return float(energy[m].sum() / e_sum)

    return {
        "centroid_hz": round(centroid, 1),
        "rolloff_hz": round(rolloff, 1),
        "low_share": round(share(20, 120), 4),
        "mid_share": round(share(300, 3000), 4),
        "high_share": round(share(6000, 16000), 4),
        "harshness": round(share(2000, 6000), 4),
        "sibilance": round(share(5000, 8000), 4),
        "air": round(share(10000, 20000), 4),
    }


def _structure(x: np.ndarray, sr: int) -> dict[str, float]:
    mono = to_mono(x)
    hop = max(1, sr // 4)  # 0.25초
    frames = len(mono) // hop
    if frames < 8:
        return {"sections": 0, "dynamic_range_db": 0.0, "silence_ratio": 0.0}
    rms = np.array([float(np.sqrt(np.mean(mono[i * hop : (i + 1) * hop] ** 2) + EPS)) for i in range(frames)])
    rms_db = 20 * np.log10(rms + EPS)
    active = rms_db > (np.max(rms_db) - 35)
    dynamic_range = float(np.percentile(rms_db[active], 90) - np.percentile(rms_db[active], 10)) if active.any() else 0.0
    # 3초 이상 레벨이 크게 바뀌는 지점을 섹션 경계로 단순 추정
    smooth = np.convolve(rms_db, np.ones(4) / 4, mode="same")
    diff = np.abs(np.diff(smooth))
    threshold = max(3.0, float(diff.std()) * 1.5)
    sections = int(np.sum(diff > threshold)) + 1
    return {
        "sections": min(sections, 12),
        "dynamic_range_db": round(dynamic_range, 1),
        "silence_ratio": round(float(np.mean(rms_db < np.max(rms_db) - 45)), 3),
    }


def _score(metrics: dict[str, Any]) -> tuple[float, dict[str, float], list[str]]:
    notes: list[str] = []

    # 1) 음압 (25)
    lufs = metrics.get("lufs")
    if lufs is None:
        loud_score = 50.0
        notes.append("음압(LUFS)을 측정하지 못했습니다.")
    else:
        loud_score = max(0.0, 100 - abs(lufs - TARGET_LUFS) * 9)
        if lufs > -9:
            notes.append(f"음압이 {lufs} LUFS 로 매우 높습니다. 스트리밍에서 왜곡·볼륨 노멀라이즈 손실 위험이 있습니다.")
        elif lufs < -18:
            notes.append(f"음압이 {lufs} LUFS 로 낮습니다. 마스터링에서 -14 LUFS 수준으로 올리는 것을 권장합니다.")

    # 2) 다이내믹스 (20)
    crest = metrics.get("crest_db", 0.0)
    if 8 <= crest <= 14:
        dyn_score = 100.0
    elif crest < 8:
        dyn_score = max(30.0, 100 - (8 - crest) * 12)
        notes.append(f"크레스트 팩터가 {crest}dB 로 과압축입니다. 다이나믹이 눌려 들립니다.")
    else:
        dyn_score = max(40.0, 100 - (crest - 14) * 6)

    # 3) 톤 밸런스 (20)
    low, mid, high = metrics.get("low_share", 0.0), metrics.get("mid_share", 0.0), metrics.get("high_share", 0.0)
    tone_score = 100.0
    tone_score -= abs(low - 0.18) * 180
    tone_score -= abs(mid - 0.55) * 120
    tone_score -= abs(high - 0.22) * 200
    tone_score = float(np.clip(tone_score, 0, 100))
    if low > 0.35:
        notes.append("저역(120Hz 이하) 비중이 큽니다. 킥·베이스가 보컬을 가릴 수 있습니다.")
    if high < 0.12:
        notes.append("고역 공기감이 부족합니다. 10kHz 근처를 살짝 올려 보세요.")

    # 4) 명료도 (15)
    harsh = metrics.get("harshness", 0.0)
    sib = metrics.get("sibilance", 0.0)
    clarity = 100.0
    if harsh > 0.5:
        clarity -= (harsh - 0.5) * 160
        notes.append("2~6kHz 대역이 강해 귀에 거슬릴 수 있습니다(치찰음·쏘는 소리).")
    if sib > 0.28:
        clarity -= (sib - 0.28) * 200
    clarity = float(np.clip(clarity, 0, 100))

    # 5) 스테레오 (10)
    width = metrics.get("width_pct", 0.0)
    if 12 <= width <= 65:
        stereo_score = 100.0
    elif width < 12:
        stereo_score = 55.0
        notes.append("스테레오 폭이 좁습니다(거의 모노). 반주 폭을 100~110%로 넓혀 보세요.")
    else:
        stereo_score = 65.0
        notes.append("스테레오가 과도하게 넓어 모노 재생에서 보컬이 약해질 수 있습니다.")

    # 6) 클린니스 (10)
    clip = metrics.get("clipping_ratio", 0.0)
    dc = abs(metrics.get("dc_offset", 0.0))
    clean = 100.0
    clean -= min(70.0, clip * 40000)
    clean -= min(30.0, dc * 400)
    clean = float(np.clip(clean, 0, 100))
    if clip > 0.0005:
        notes.append(f"클리핑 구간이 {clip * 100:.2f}% 있습니다. 리미터 천장을 -1.0 dBTP 로 낮춰 주세요.")

    sub = {
        "loudness": round(loud_score, 1),
        "dynamics": round(dyn_score, 1),
        "tonal_balance": round(tone_score, 1),
        "clarity": round(clarity, 1),
        "stereo": round(stereo_score, 1),
        "cleanliness": round(clean, 1),
    }
    total = (
        loud_score * 0.25
        + dyn_score * 0.20
        + tone_score * 0.20
        + clarity * 0.15
        + stereo_score * 0.10
        + clean * 0.10
    )
    return round(float(np.clip(total, 0, 100)), 2), sub, notes


def stage_label(score: float) -> str:
    if score >= 90:
        return "우수 후보 (PREMIUM 후보)"
    if score >= 80:
        return "통과 (SELECTED 후보)"
    if score >= 70:
        return "보완 권장"
    return "재생성 권장"


def suggest_output_mode(genre: str, metrics: dict[str, Any]) -> dict[str, Any]:
    if genre in ("K-POP", "EDM", "록"):
        mode, target = "loud", -9.5
    elif genre in ("발라드", "CCM", "경음악·연주곡"):
        mode, target = "natural", -16.0
    else:
        mode, target = "stream", -14.0
    if (metrics.get("crest_db") or 0) < 8:
        target = min(target, -14.0)
    return {"mode": mode, "target_lufs": target, "true_peak_dbtp": -1.0}


def analyze_file(path: str) -> dict[str, Any]:
    x, sr = _load(path)
    duration = len(x[0]) / sr

    lufs = integrated_lufs(x, sr)
    tp = true_peak_db(x, sr)
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    rms = float(np.sqrt(np.mean(x**2))) if x.size else 0.0
    crest = lin_to_db(peak) - lin_to_db(rms) if peak > EPS and rms > EPS else 0.0

    spectral = _spectral_features(x, sr)
    stereo = stereo_metrics(x)
    structure = _structure(x, sr)

    clipping = float(np.mean(np.abs(x) >= 0.999)) if x.size else 0.0
    dc = float(np.mean(x)) if x.size else 0.0

    metrics: dict[str, Any] = {
        "duration_sec": round(duration, 2),
        "sample_rate": sr,
        "channels": int(x.shape[0]),
        "lufs": round(lufs, 2) if lufs is not None else None,
        "true_peak_dbtp": round(tp, 2),
        "peak_dbfs": round(lin_to_db(peak), 2),
        "rms_dbfs": round(lin_to_db(rms), 2),
        "crest_db": round(crest, 2),
        "clipping_ratio": round(clipping, 6),
        "dc_offset": round(dc, 6),
        **spectral,
        **stereo,
        **structure,
    }

    score, sub, notes = _score(metrics)
    return {
        "score": score,
        "label": stage_label(score),
        "detail": {
            "metrics": metrics,
            "sub_scores": sub,
            "notes": notes,
            "engine": "kaim-dsp-v1",
        },
    }


def analyze_short(x: np.ndarray, sr: int) -> dict[str, float]:
    """이미 메모리에 있는 신호의 핵심 지표(리포트용)."""
    lufs = integrated_lufs(x, sr)
    return {
        "lufs": round(lufs, 2) if lufs is not None else None,
        "true_peak_dbtp": round(true_peak_db(x, sr), 2),
        "crest_db": round(lin_to_db(float(np.max(np.abs(x)) if x.size else 0.0)) - lin_to_db(float(np.sqrt(np.mean(x**2))) if x.size else 0.0), 2),
    }
