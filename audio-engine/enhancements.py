"""
믹싱·마스터링 품질 업그레이드 (#1 구간별 호흡 · #4 Suno 메탈릭/먹먹함 적응형 다듬기).

· #1 apply_dynamic_breathing(x, sr, ...)
    RMS 에너지 엔벨로프(또는 선택적 섹션 힌트 [Verse]/[Chorus]/[Bridge]/[Key Up])로
    절(저에너지)과 후렴(고에너지)을 판별한다.
      - 절: 과압축 없이 담백하게 유지 (-0.35 dB)
      - 후렴 진입 직전: 미세 다이내믹 여유(마이크로 딥 0.30초, -0.75 dB, 코사인 곡선 = 클릭 없음)
      - 후렴: 음압 +0.75 dB · 스테레오 측면(Side) 폭 110 % 로 자연스럽게 확장
    모든 게인은 Hann 커널로 스무딩해 경계 클릭/아티팩트가 없다.
    실제 트루피크 보호(-1.0 dBTP)는 파이프라인 뒤쪽 트루피크 리미터가 맡는다.
    enabled=False 이면 입력 x 를 한 샘플도 바꾸지 않는다(기존 동작과 100 % 동일).

· #4 apply_adaptive_cleanup(x, sr, ...)
    스펙트럼 에너지 비율을 측정해
      - 4~8 kHz 대역 비중이 높으면(디지털 치찰·금속성) 6.3 kHz 피크를 최대 -2.5 dB까지
      - 250~400 Hz 대역 비중이 높으면(먹먹함) 320 Hz 피크를 최대 -2.5 dB까지
    비율에 비례해(min ~ max) 적응적으로, 절대 2.5 dB 를 넘기지 않게 부드럽게 정리한다.
    enabled=False 이면 입력 x 를 그대로 돌려준다.

두 함수 모두 (출력 배열, 리포트 dict) 를 돌려주고, 리포트에는 실제 적용된 값만 기록한다.
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import fftconvolve

from dsp import apply_eq

# --------------------------------------------------------------------------- #
# #4 적응형 하쉬니스·먹먹함 다듬기 상수 (실제 곡 밴드 비중 실측으로 보정)
# --------------------------------------------------------------------------- #
HARSH_LO_HZ = 4000.0
HARSH_HI_HZ = 8000.0
MUD_LO_HZ = 250.0
MUD_HI_HZ = 400.0
HARSH_FREQ = 6300.0
MUD_FREQ = 320.0

# 정상적인 곡(샘플 3곡 실측): 4~8k 비중 2.0~3.7 %, 250~400Hz 비중 5.8~12.0 %
HARSH_SHARE_THRESHOLD = 0.030  # 이 비중까지는 손대지 않음
HARSH_SHARE_FULL = 0.070       # 이 비중에서 최대 감쇄
MUD_SHARE_THRESHOLD = 0.085
MUD_SHARE_FULL = 0.200
MAX_CLEAN_DB = 2.5             # 과도 감쇄 금지 — 절대 상한

# --------------------------------------------------------------------------- #
# #1 구간별 호흡 상수 (브리프 범위 안에서 고정)
# --------------------------------------------------------------------------- #
VERSE_GAIN_DB = -0.35
CHORUS_BOOST_DB = 0.75         # +0.5 ~ +1.2 dB 범위
PRE_DIP_DB = -0.75             # -0.5 ~ -1.0 dB 범위
PRE_DIP_SEC = 0.30             # 0.2 ~ 0.4 초 범위
CHORUS_WIDTH_PCT = 110.0       # 후렴 스테레오 측면 확장
SECTION_SMOOTH_SEC = 0.15


# --------------------------------------------------------------------------- #
# 스펙트럼 분석
# --------------------------------------------------------------------------- #
def spectral_band_shares(x: np.ndarray, sr: int, max_frames: int = 180) -> dict[str, float]:
    """STFT 평균 파워 스펙트럼에서 4~8kHz·250~400Hz 대역 에너지 비중을 잰다."""
    arr = np.asarray(x, dtype=np.float64)
    mono = arr.mean(axis=0) if arr.ndim > 1 else arr
    if mono.size == 0 or not np.isfinite(mono).all():
        mono = np.nan_to_num(mono)
    n_fft = 4096
    if mono.size < n_fft:
        mono = np.pad(mono, (0, n_fft - mono.size))
    hop = n_fft // 2
    frames = 1 + (mono.size - n_fft) // hop
    if frames < 1:
        return {"harsh": 0.0, "mud": 0.0, "total": 0.0}
    idx = np.arange(frames)
    if frames > max_frames:
        idx = np.unique(np.linspace(0, frames - 1, max_frames).astype(int))
    win = np.hanning(n_fft)
    power = np.zeros(n_fft // 2 + 1, dtype=np.float64)
    for i in idx:
        seg = mono[i * hop : i * hop + n_fft] * win
        spec = np.fft.rfft(seg)
        power += np.abs(spec) ** 2
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    # 20 Hz 미만 DC/초저역 럼블은 비중 계산에서 제외
    usable = freqs >= 20.0
    total = float(power[usable].sum())
    if total <= 1e-18:
        return {"harsh": 0.0, "mud": 0.0, "total": 0.0}
    harsh = float(power[(freqs >= HARSH_LO_HZ) & (freqs < HARSH_HI_HZ)].sum()) / total
    mud = float(power[(freqs >= MUD_LO_HZ) & (freqs < MUD_HI_HZ)].sum()) / total
    return {"harsh": harsh, "mud": mud, "total": total}


def adaptive_cleanup_gains(shares: dict[str, float], max_db: float = MAX_CLEAN_DB) -> tuple[float, float]:
    """대역 에너지 비중 → (deharsh_db, mud_cut_db). 둘 다 0 ~ -max_db 사이 음수."""
    cap = float(np.clip(abs(max_db), 0.0, MAX_CLEAN_DB))

    def t(share: float, lo: float, hi: float) -> float:
        if not math.isfinite(share):
            return 0.0
        return float(np.clip((share - lo) / (hi - lo), 0.0, 1.0))

    deharsh = -cap * t(float(shares.get("harsh", 0.0)), HARSH_SHARE_THRESHOLD, HARSH_SHARE_FULL)
    mud = -cap * t(float(shares.get("mud", 0.0)), MUD_SHARE_THRESHOLD, MUD_SHARE_FULL)
    # 0.05 dB 미만의 미세값은 적용하지 않음
    if abs(deharsh) < 0.05:
        deharsh = 0.0
    if abs(mud) < 0.05:
        mud = 0.0
    return round(deharsh, 2), round(mud, 2)


def apply_adaptive_cleanup(
    x: np.ndarray,
    sr: int,
    enabled: bool = True,
    max_db: float = MAX_CLEAN_DB,
) -> tuple[np.ndarray, dict[str, Any]]:
    """4~8kHz 하쉬니스 · 250~400Hz 먹먹함을 스펙트럼 비율에 따라 적응적으로 정리."""
    empty = {
        "enabled": False,
        "deharsh_db": 0.0,
        "mud_cut_db": 0.0,
        "harsh_share": None,
        "mud_share": None,
        "harsh_share_after": None,
        "mud_share_after": None,
        "bands": [],
        "note": "off — 입력을 변경하지 않음",
    }
    if not enabled:
        return x, empty

    shares = spectral_band_shares(x, sr)
    deharsh_db, mud_cut_db = adaptive_cleanup_gains(shares, max_db)
    bands: list[dict[str, Any]] = []
    if abs(deharsh_db) >= 0.05:
        bands.append({"type": "peak", "freq": HARSH_FREQ, "gain_db": deharsh_db, "q": 1.3})
    if abs(mud_cut_db) >= 0.05:
        bands.append({"type": "peak", "freq": MUD_FREQ, "gain_db": mud_cut_db, "q": 1.0})

    # dsp.apply_eq 의 phase_mode='linear' 는 sosfiltfilt(정방향+역방향) 이라
    # 진폭 응답이 |H|² 로 두 배가 된다(요청 -2.5 dB → 실제 -5.0 dB).
    # "최대 -2.5 dB" 상한을 정확히 지키기 위해 필터 계수에는 절반 게인을 넣어
    # 결과 진폭이 요청한 deharsh_db / mud_cut_db 와 같도록 보정한다(제로 위상 유지).
    eq_bands = [
        {**b, "gain_db": b["gain_db"] * 0.5} for b in bands
    ]
    y = apply_eq(x, sr, eq_bands, phase_mode="linear") if bands else x
    after = spectral_band_shares(y, sr) if bands else shares
    report = {
        "enabled": True,
        "deharsh_db": deharsh_db,
        "mud_cut_db": mud_cut_db,
        "harsh_share": round(shares["harsh"], 4),
        "mud_share": round(shares["mud"], 4),
        "harsh_share_after": round(after["harsh"], 4),
        "mud_share_after": round(after["mud"], 4),
        "bands": bands,
        "linear_phase_compensation": 0.5,
        "max_clean_db": float(np.clip(abs(max_db), 0.0, MAX_CLEAN_DB)),
    }
    return y, report


# --------------------------------------------------------------------------- #
# #1 구간 감지 — 선택적 섹션 힌트 + RMS 엔벨로프
# --------------------------------------------------------------------------- #
_LABEL_TO_KIND = {
    "verse": "verse",
    "prechorus": "verse",
    "pre-chorus": "verse",
    "pre chorus": "verse",
    "intro": "verse",
    "outro": "verse",
    "bridge": "verse",
    "breakdown": "verse",
    "chorus": "chorus",
    "postchorus": "chorus",
    "post-chorus": "chorus",
    "hook": "chorus",
    "keyup": "chorus",
    "key up": "chorus",
    "key-up": "chorus",
    "refrain": "chorus",
    "drop": "chorus",
}


def _kind_of(label: Any) -> str:
    s = str(label or "").strip().strip("[]").lower()
    s = re.sub(r"[\s:_\-/]+", " ", s).strip()
    # "[Chorus: layered harmonies]" 처럼 뒤 설명이 붙으면 앞 단어로 판별
    head = s.split(":")[0].strip()
    for cand in (s, head.replace(" ", ""), head):
        if cand in _LABEL_TO_KIND:
            return _LABEL_TO_KIND[cand]
    if "chorus" in s or "key up" in s or "keyup" in s or "hook" in s:
        return "chorus"
    return "verse"


def _normalize_sections(raw: Any, duration: float) -> list[dict[str, Any]] | None:
    """[{label|kind, start, end}] (초 또는 0~1 비율) → [{start, end, kind}]."""
    if not isinstance(raw, list) or not raw or duration <= 0:
        return None
    out: list[dict[str, Any]] = []
    use_ratio = all(
        isinstance(it, dict)
        and isinstance(it.get("start"), (int, float))
        and isinstance(it.get("end"), (int, float))
        and 0.0 <= float(it["start"]) < float(it["end"]) <= 1.0001
        for it in raw
    )
    for it in raw:
        if not isinstance(it, dict):
            continue
        try:
            start = float(it.get("start", 0.0))
            end = float(it.get("end", 0.0))
        except Exception:
            continue
        if use_ratio:
            start *= duration
            end *= duration
        start = float(np.clip(start, 0.0, duration))
        end = float(np.clip(end, 0.0, duration))
        if end - start < 0.2:
            continue
        kind = it.get("kind") or it.get("label") or it.get("name") or "verse"
        out.append({"start": round(start, 3), "end": round(end, 3), "kind": "chorus" if _kind_of(kind) == "chorus" else "verse"})
    if not out:
        return None
    out.sort(key=lambda s: s["start"])
    # 겹치지 않게 끝을 다음 섹션 시작에 맞춘다
    for i in range(len(out) - 1):
        if out[i]["end"] > out[i + 1]["start"]:
            out[i]["end"] = out[i + 1]["start"]
    return [s for s in out if s["end"] - s["start"] >= 0.2]


_TAG_RE = re.compile(r"\[([^\[\]]{1,40})\]")


def _parse_hint_text(text: str, duration: float) -> list[dict[str, Any]] | None:
    """'[Verse]\\n가사...\\n[Chorus]\\n...' → 줄 수 비례(최소 1줄)로 시간 배분."""
    matches = list(_TAG_RE.finditer(text))
    if not matches:
        return None
    blocks: list[tuple[str, int]] = []
    for i, m in enumerate(matches):
        label = m.group(1).strip()
        # 알려진 섹션 태그만 섹션 경계로 인정 ([Chorus: ...], [Key Up] 포함)
        s = label.split(":")[0].strip().lower()
        if not (
            s in _LABEL_TO_KIND
            or "chorus" in s
            or "verse" in s
            or "bridge" in s
            or "key up" in s
            or "keyup" in s
            or "hook" in s
            or "intro" in s
            or "outro" in s
            or "pre" in s
        ):
            continue
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        body = text[m.end() : end]
        lines = [ln.strip() for ln in body.splitlines() if ln.strip() and not _TAG_RE.fullmatch(ln.strip())]
        blocks.append((_kind_of(label), max(1, len(lines))))
    if not blocks:
        return None
    total_lines = sum(n for _, n in blocks)
    out: list[dict[str, Any]] = []
    t = 0.0
    for kind, n in blocks:
        seg = duration * n / total_lines
        if seg >= 0.2:
            out.append({"start": round(t, 3), "end": round(t + seg, 3), "kind": kind})
        t += seg
    return out or None


def parse_section_hints(hints: Any, duration: float) -> list[dict[str, Any]] | None:
    """섹션 힌트(문자열 가사 태그 / 목록 / dict) → [{start, end, kind}] 또는 None."""
    if hints is None or duration <= 0:
        return None
    if isinstance(hints, dict):
        for key in ("sections", "hints", "timeline"):
            if key in hints:
                return parse_section_hints(hints[key], duration)
        return None
    if isinstance(hints, str):
        return _parse_hint_text(hints, duration)
    if isinstance(hints, list):
        if not hints:
            return None
        if all(isinstance(x, str) for x in hints):
            # ["Verse","Chorus","Bridge","Chorus"] → 균등 시간 배분
            n = len(hints)
            seg = duration / n
            out = []
            for i, lab in enumerate(hints):
                out.append({"start": round(i * seg, 3), "end": round((i + 1) * seg, 3), "kind": _kind_of(lab)})
            return out
        if all(isinstance(x, dict) for x in hints):
            return _normalize_sections(hints, duration)
        # 문자열과 dict 혼용 목록 → 문자열은 라벨 목록으로 처리
        if all(isinstance(x, str) for x in hints if not isinstance(x, dict)):
            dicts = [x for x in hints if isinstance(x, dict)]
            norm = _normalize_sections(dicts, duration) if dicts else None
            return norm
    return None


def _rms_envelope_db(x: np.ndarray, sr: int, hop_sec: float = 0.05) -> tuple[np.ndarray, float]:
    arr = np.asarray(x, dtype=np.float64)
    mono = arr.mean(axis=0) if arr.ndim > 1 else arr
    hop = max(1, int(round(sr * hop_sec)))
    frames = max(1, int(math.ceil(mono.size / hop)))
    env = np.empty(frames, dtype=np.float64)
    for i in range(frames):
        seg = mono[i * hop : (i + 1) * hop]
        if seg.size == 0:
            env[i] = -120.0
            continue
        rms = float(np.sqrt(np.mean(seg * seg)))
        env[i] = 20.0 * math.log10(max(rms, 1e-6))
    return env, hop / sr


def detect_sections(
    x: np.ndarray,
    sr: int,
    hints: Any = None,
) -> tuple[list[dict[str, Any]], str]:
    """섹션 목록 [{start, end, kind}] 과 감지 방식('hints'|'auto'|'none')을 돌려준다."""
    arr = np.asarray(x)
    duration = float(arr.shape[-1]) / float(sr) if arr.size else 0.0
    if duration < 3.0:
        return [], "none"

    hinted = parse_section_hints(hints, duration)
    if hinted and any(s["kind"] == "chorus" for s in hinted) and any(s["kind"] == "verse" for s in hinted):
        return hinted, "hints"

    env_db, hop_sec = _rms_envelope_db(arr, sr)
    if env_db.size < 8:
        return [], "none"
    # 1초 이동평균으로 흔들림 제거
    smooth_n = max(3, int(round(1.0 / hop_sec)) | 1)
    smooth = uniform_filter1d(env_db, size=min(smooth_n, env_db.size), mode="nearest")
    p20, p80 = np.percentile(smooth, [20, 80])
    if p80 - p20 < 2.0:
        # 에너지 대비가 거의 없는 곡 — 억지로 구간을 만들지 않는다
        return [], "auto"
    threshold = 0.5 * (p20 + p80)
    high = smooth > threshold

    # 2초 다수결 필터로 짧은 튐 제거
    maj_n = max(3, int(round(2.0 / hop_sec)) | 1)
    high_f = uniform_filter1d(high.astype(np.float64), size=min(maj_n, high.size), mode="nearest") > 0.5

    # 변경 지점 → 구간
    raw: list[dict[str, Any]] = []
    start_i = 0
    for i in range(1, high_f.size + 1):
        if i == high_f.size or high_f[i] != high_f[start_i]:
            raw.append(
                {
                    "start": start_i * hop_sec,
                    "end": min(duration, i * hop_sec),
                    "kind": "chorus" if bool(high_f[start_i]) else "verse",
                }
            )
            start_i = i

    # 너무 짧은 구간(1.5초 미만)은 이웃에 붙인다
    min_len = min(1.5, duration * 0.08)
    merged: list[dict[str, Any]] = []
    for seg in raw:
        if seg["end"] - seg["start"] < 0.1:
            continue
        if merged and abs(merged[-1]["end"] - seg["start"]) >= 0.05:
            # 빈틈 없음 처리 (연속)
            pass
        if merged and merged[-1]["kind"] == seg["kind"]:
            merged[-1]["end"] = seg["end"]
            continue
        if seg["end"] - seg["start"] < min_len and merged:
            merged[-1]["end"] = seg["end"]
            continue
        merged.append(dict(seg))
    if len(merged) >= 2 and merged[0]["end"] - merged[0]["start"] < min_len:
        merged[1]["start"] = merged[0]["start"]
        merged.pop(0)
    if len(merged) >= 2 and merged[-1]["end"] - merged[-1]["start"] < min_len:
        merged[-2]["end"] = merged[-1]["end"]
        merged.pop()

    # 절·후렴이 둘 다 있어야 구간별 호흡으로 본다
    kinds = {s["kind"] for s in merged}
    if "chorus" not in kinds or "verse" not in kinds:
        return [], "auto"
    out = [
        {"start": round(float(s["start"]), 3), "end": round(float(s["end"]), 3), "kind": s["kind"]}
        for s in merged
        if s["end"] - s["start"] >= 0.2
    ]
    return out, "auto"


# --------------------------------------------------------------------------- #
# #1 적용
# --------------------------------------------------------------------------- #
def resolve_dynamic_breathing(params: dict[str, Any]) -> tuple[bool, float, Any]:
    """params 의 dynamic_breathing / section_hints → (enabled, amount, hints)."""
    raw = params.get("dynamic_breathing", True)
    enabled = True
    amount = 1.0
    hints = params.get("section_hints")
    if isinstance(raw, bool):
        enabled = raw
    elif isinstance(raw, (int, float)):
        enabled = bool(raw)
    elif isinstance(raw, dict):
        enabled = bool(raw.get("enabled", True))
        try:
            amount = float(raw.get("amount", 1.0))
        except Exception:
            amount = 1.0
        if raw.get("sections") is not None:
            hints = raw.get("sections")
        elif raw.get("section_hints") is not None:
            hints = raw.get("section_hints")
    elif raw is None:
        enabled = True
    return enabled, float(np.clip(amount, 0.0, 1.0)), hints


def resolve_adaptive_cleanup(params: dict[str, Any]) -> tuple[bool, float]:
    raw = params.get("adaptive_cleanup", params.get("suno_cleanup", True))
    enabled = True
    max_db = MAX_CLEAN_DB
    if isinstance(raw, bool):
        enabled = raw
    elif isinstance(raw, (int, float)):
        enabled = bool(raw)
    elif isinstance(raw, dict):
        enabled = bool(raw.get("enabled", True))
        try:
            max_db = float(np.clip(abs(float(raw.get("max_db", MAX_CLEAN_DB))), 0.0, MAX_CLEAN_DB))
        except Exception:
            max_db = MAX_CLEAN_DB
    return enabled, max_db


def _smooth_curve(curve: np.ndarray, sr: int, sec: float = SECTION_SMOOTH_SEC) -> np.ndarray:
    """Hann 커널로 0위상 스무딩 — 경계에서도 미분이 연속(클릭 없음)."""
    n = curve.size
    k = max(3, int(round(sr * sec)) | 1)
    if n < k or k <= 3:
        return curve
    kernel = np.hanning(k)
    kernel /= kernel.sum()
    return fftconvolve(curve, kernel, mode="same")


def apply_dynamic_breathing(
    x: np.ndarray,
    sr: int,
    enabled: bool = True,
    amount: float = 1.0,
    hints: Any = None,
) -> tuple[np.ndarray, dict[str, Any]]:
    """구간별 호흡 다이내믹 마스터링 — 절 담백 유지 · 후렴 직전 마이크로 딥 · 후렴 확장."""
    off_report: dict[str, Any] = {
        "enabled": False,
        "applied": False,
        "mode": "off",
        "verse_gain_db": 0.0,
        "chorus_boost_db": 0.0,
        "pre_dip_db": 0.0,
        "pre_dip_sec": 0.0,
        "chorus_width_pct": 100.0,
        "chorus_sections": 0,
        "verse_sections": 0,
        "sections": [],
        "note": "off — 입력을 변경하지 않음",
    }
    if not enabled:
        return x, off_report

    arr = np.asarray(x)
    sr = int(sr)
    n = int(arr.shape[-1])
    if n < int(sr * 3.0):
        return x, {**off_report, "enabled": True, "mode": "none", "note": "3초 미만 — 구간 감지 생략"}

    sections, mode = detect_sections(arr, sr, hints=hints)
    chorus = [s for s in sections if s["kind"] == "chorus"]
    verse = [s for s in sections if s["kind"] == "verse"]
    if not chorus or not verse:
        return x, {
            **off_report,
            "enabled": True,
            "mode": mode,
            "note": "뚜렷한 절·후렴 에너지 대비 없음 — 게인 변화 없음",
        }

    amt = float(np.clip(amount, 0.0, 1.0))
    if amt <= 1e-4:
        return x, {
            **off_report,
            "enabled": True,
            "mode": mode,
            "note": "amount=0 — 게인 변화 없음",
        }

    verse_gain = float(np.clip(VERSE_GAIN_DB * amt, -0.6, 0.0))
    chorus_boost = float(np.clip(CHORUS_BOOST_DB * amt, 0.5 * amt, 1.2))
    pre_dip = float(np.clip(PRE_DIP_DB * amt, -1.0, -0.5 * amt))
    pre_sec = float(np.clip(PRE_DIP_SEC, 0.2, 0.4))
    width_pct = float(np.clip(100.0 + (CHORUS_WIDTH_PCT - 100.0) * amt, 100.0, 112.0))

    target_db = np.zeros(n, dtype=np.float64)
    chorus_mask = np.zeros(n, dtype=np.float64)
    for s in sections:
        a = int(np.clip(round(s["start"] * sr), 0, n))
        b = int(np.clip(round(s["end"] * sr), 0, n))
        if b <= a:
            continue
        if s["kind"] == "chorus":
            target_db[a:b] = chorus_boost
            chorus_mask[a:b] = 1.0
        else:
            target_db[a:b] = verse_gain

    target_db = _smooth_curve(target_db, sr)
    chorus_mask = np.clip(_smooth_curve(chorus_mask, sr), 0.0, 1.0)

    # 후렴 진입 직전 마이크로 딥 — 0.30초 코사인 창(양 끝 0 → 가운데 -0.75 dB)
    dip_len = max(1, int(round(pre_sec * sr)))
    dip_curve = pre_dip * 0.5 * (1.0 - np.cos(2.0 * np.pi * np.linspace(0.0, 1.0, dip_len)))
    applied_dips: list[float] = []
    for s in chorus:
        start_n = int(round(s["start"] * sr))
        if start_n <= dip_len + int(0.05 * sr):
            continue
        a = start_n - dip_len
        if a < 0:
            continue
        # dip 이전 구간에도 자연스럽게 이어지도록 창 양 끝이 0
        target_db[a:start_n] += dip_curve
        applied_dips.append(round(s["start"], 3))
    target_db = _smooth_curve(target_db, sr, sec=0.02) if applied_dips else target_db

    gain = np.power(10.0, target_db / 20.0)
    y = np.asarray(arr, dtype=np.float64) * gain

    stereo_done = bool(arr.ndim > 1 and arr.shape[0] >= 2 and width_pct > 100.0)
    if stereo_done:
        mid = (y[0] + y[1]) * 0.5
        side = (y[0] - y[1]) * 0.5
        side = side * (1.0 + (width_pct / 100.0 - 1.0) * chorus_mask)
        y = np.stack([mid + side, mid - side])
    y_out = y.astype(np.float32 if arr.dtype == np.float32 else arr.dtype)

    report = {
        "enabled": True,
        "applied": True,
        "mode": mode,
        "verse_gain_db": round(verse_gain, 2),
        "chorus_boost_db": round(chorus_boost, 2),
        "pre_dip_db": round(pre_dip, 2),
        "pre_dip_sec": round(pre_sec, 2),
        "pre_dip_starts_sec": applied_dips,
        "chorus_width_pct": round(width_pct, 1),
        "stereo_width_applied": stereo_done,
        "chorus_sections": len(chorus),
        "verse_sections": len(verse),
        "sections": sections,
        "max_gain_step_db": round(float(np.max(np.abs(np.diff(target_db)))) if n > 1 else 0.0, 4),
    }
    return y_out, report
