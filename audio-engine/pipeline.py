"""
믹싱·마스터링 파이프라인 — simple / quick_pro / master_pro 3모드.

simple      : 완성 WAV 1개 → 장르·출력모드 프리셋 자동 적용
quick_pro   : 보컬·반주 2스템 → 볼륨·3k 카브·디에서·폭·컴프·리버브·게이트
master_pro  : 통짜 WAV → Demucs 6스템(분리 실패 시 작업 실패, 조용한 대체 없음) → 6밴드 EQ → 멀티밴드 컴프
              → 악기 추가 → 키 조절 → LUFS → 트루피크 리미팅 → 24/48 · 32f/96 WAV

모드 체인이 끝난 뒤 공통 후처리
  1) 키 조절(dsp.pitch_shift) — rubberband 우선, pedalboard 폴백 → 리포트 pitch_engine
  2) 레퍼런스 곡 매칭(reference_match.py) — 키 조절 뒤 톤·밀도를 32밴드/RMS 로 보정
  3) 위상 모드 → 리샘플 → LUFS 노멀라이즈 → 트루피크 리미터 → 페이드
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np
import soundfile as sf

from analysis import analyze_short
from dsp import (
    add_reverb,
    analog_warmth,
    apply_eq,
    compress,
    ensure_stereo,
    fade,
    db_to_lin,
    integrated_lufs,
    limit_true_peak,
    multiband_compress,
    noise_gate,
    normalize_lufs,
    pitch_shift,
    resample_audio,
    stereo_width,
    true_peak_db,
)
from enhancements import (
    apply_adaptive_cleanup,
    apply_dynamic_breathing,
    resolve_adaptive_cleanup,
    resolve_dynamic_breathing,
)
from instruments import estimate_bpm, estimate_root, render_instruments
from separator import center_cancel, separate_six_stems

ProgressCb = Callable[[int], None]

ROOT_PC_BY_GENRE = {
    "발라드": 0,
    "트로트": 7,
    "K-POP": 9,
    "CCM": 5,
    "경음악·연주곡": 2,
}

# 프로토타입 STUDIO_GENRE_PROFILES 와 같은 취지의 장르 프리셋
GENRE_PRESETS: dict[str, dict[str, Any]] = {
    "발라드": {"low": (250, -0.8), "presence": (3200, 1.3), "air": (9500, 2.4), "comp": (-20.0, 2.5), "deess": -1.2},
    "트로트": {"low": (120, 1.2), "presence": (2600, 1.3), "air": (9000, 1.8), "comp": (-18.0, 3.0), "deess": -1.0},
    "K-POP": {"low": (90, 1.2), "presence": (3400, 1.6), "air": (9500, 2.8), "comp": (-16.0, 3.6), "deess": -1.4},
    "CCM": {"low": (300, -0.8), "presence": (2800, 1.1), "air": (10000, 2.6), "comp": (-22.0, 2.2), "deess": -1.0},
    "그 외": {"low": (300, -1.2), "presence": (3200, 0.8), "air": (10500, 1.5), "comp": (-20.0, 2.5), "deess": -1.0},
}

OUTPUT_TILT = {
    "natural": {"low": -0.3, "air": 0.0, "comp_ratio_delta": -0.2},
    "stream": {"low": 0.0, "air": 0.0, "comp_ratio_delta": 0.0},
    "loud": {"low": 0.6, "air": -0.2, "comp_ratio_delta": 0.6},
    "video": {"low": 0.2, "air": 0.6, "comp_ratio_delta": 0.2},
    "license": {"low": 0.3, "air": -0.3, "comp_ratio_delta": -0.2},
}


@dataclass
class RenderResult:
    path: str
    report: dict[str, Any] = field(default_factory=dict)


def _load(path: str) -> tuple[np.ndarray, int]:
    data, sr = sf.read(path, always_2d=True, dtype="float32")
    return ensure_stereo(data.T), int(sr)


def _fit(x: np.ndarray, n: int) -> np.ndarray:
    if x.shape[-1] == n:
        return x
    if x.shape[-1] > n:
        return x[..., :n]
    return np.pad(x, ((0, 0), (0, n - x.shape[-1])))


def _align(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    n = max(a.shape[-1], b.shape[-1])
    return _fit(a, n), _fit(b, n)


def _pan_gains(pan: float) -> tuple[float, float]:
    pan = float(np.clip(pan, -1, 1))
    angle = (pan + 1) * np.pi / 4
    return float(np.cos(angle)), float(np.sin(angle))


# #5 숨은 버그 수리 — 스템 이름 별칭(alias).
# Demucs 6스템 분리는 htdemucs 의 `other` 를 우리 이름 `chorus` 로 매핑한다(separator.py).
# 그런데 기본 프리셋/화면 설정은 4스템 시절 이름 `other`(반주)를 보내서 stems.get("other") 가
# 조용히 None 이 되고 -0.6 dB 반주 감쇄가 전혀 적용되지 않았다. 아래 별칭으로 어느 쪽 이름이
# 와도 실제 스템에 연결하고, 연결된 실제 스템 이름을 리포트에 남긴다.
STEM_ALIASES: dict[str, str] = {
    "other": "chorus",
    "accompaniment": "chorus",
    "inst": "chorus",
    "instrumental": "chorus",
    "backing": "chorus",
    "harmony": "chorus",
    "piano": "keys",
    "synth": "keys",
    "vocal": "vocals",
    "drum": "drums",
}


def _resolve_stem_name(stems: dict[str, np.ndarray], name: str) -> str | None:
    """요청 스템 이름 → stems dict 에 실제로 있는 이름(직접 이름 → 별칭 순)."""
    if name in stems:
        return name
    alias = STEM_ALIASES.get(name)
    if alias and alias in stems:
        return alias
    # 반대 방향 — 요청이 'chorus'/'keys' 인데 옛 스템 dict 가 'other'/'piano' 를 줄 때
    for req, canonical in STEM_ALIASES.items():
        if canonical == name and req in stems:
            return req
    return None


def _mix_stems(
    stems: dict[str, np.ndarray], params: list[dict]
) -> tuple[np.ndarray, list[str], list[dict], list[str]]:
    n = max((s.shape[-1] for s in stems.values()), default=0)
    out = np.zeros((2, n), dtype=np.float32)
    muted: list[str] = []
    applied: list[dict] = []
    unmatched: list[str] = []
    seen: set[str] = set()
    for p in params:
        name = str(p.get("name"))
        resolved = _resolve_stem_name(stems, name)
        if resolved is None:
            unmatched.append(name)
            continue
        seen.add(resolved)
        gain_db = float(p.get("gain_db", 0.0))
        if p.get("muted"):
            muted.append(name)
            applied.append({"name": name, "resolved": resolved, "gain_db": 0.0, "pan": p.get("pan", 0.0), "muted": True})
            continue
        gl, gr = _pan_gains(float(p.get("pan", 0.0)))
        g = float(10 ** (gain_db / 20))
        layer = _fit(stems[resolved], n)
        out[0] += layer[0] * g * gl
        out[1] += layer[1] * g * gr
        applied.append({"name": name, "resolved": resolved, "gain_db": gain_db, "pan": p.get("pan", 0.0)})
    # 4스템 UI 등에서 빠진 스템(guitar, keys 등)은 버리지 않고 원음 비율(0dB)로 유지
    for name, stem in stems.items():
        if name in seen:
            continue
        layer = _fit(stem, n)
        out[0] += layer[0]
        out[1] += layer[1]
    return out, muted, applied, unmatched


def _simple_chain(x: np.ndarray, sr: int, params: dict, report: dict) -> np.ndarray:
    genre = str(params.get("genre") or "그 외")
    preset = GENRE_PRESETS.get(genre, GENRE_PRESETS["그 외"])
    tilt = OUTPUT_TILT.get(str(params.get("output_mode")), OUTPUT_TILT["stream"])

    bands = [
        {"type": "high_pass", "freq": 30, "gain_db": 0, "q": 0.707},
        {"type": "low_shelf", "freq": preset["low"][0], "gain_db": preset["low"][1] + tilt["low"], "q": 0.7},
        {"type": "peak", "freq": 400, "gain_db": -1.0, "q": 1.0},
        {"type": "peak", "freq": preset["presence"][0], "gain_db": preset["presence"][1], "q": 0.9},
        {"type": "peak", "freq": 6500, "gain_db": preset["deess"], "q": 1.2},
        {"type": "high_shelf", "freq": preset["air"][0], "gain_db": preset["air"][1] + tilt["air"], "q": 0.7},
    ]
    x = apply_eq(x, sr, bands, phase_mode=str(params.get("phase_mode", "linear")))

    threshold, ratio = preset["comp"]
    x = compress(x, sr, ratio=ratio + tilt["comp_ratio_delta"], threshold_db=threshold)
    report["applied"]["eq_bands"] = bands
    report["applied"]["genre_preset"] = genre
    report["applied"]["compressor"] = {"threshold_db": threshold, "ratio": ratio + tilt["comp_ratio_delta"]}
    return x


def _quick_chain(vocal: np.ndarray, inst: np.ndarray, sr: int, params: dict, report: dict) -> np.ndarray:
    qp = params.get("quick_pro") or {}
    vocal_gain = float(qp.get("vocal_gain_db", 0.0))
    inst_gain = float(qp.get("inst_gain_db", 0.0))
    carve = float(qp.get("carve_db", -2.0))
    deess = float(qp.get("deess_db", -1.5))
    width = float(qp.get("stereo_width_pct", 100.0))
    low_eq = float(qp.get("low_eq_db", 0.0))
    air_eq = float(qp.get("air_eq_db", 1.5))
    comp_ratio = float(qp.get("comp_ratio", 3.0))
    reverb = float(qp.get("reverb_pct", 12.0))
    gate_mode = str(qp.get("gate", "weak"))

    # 1) 보컬: 디에서 + 게이트
    vocal = apply_eq(vocal, sr, [{"type": "peak", "freq": 6500, "gain_db": deess, "q": 1.2}], "linear")
    vocal = noise_gate(vocal, sr, gate_mode)
    vocal = vocal * float(10 ** (vocal_gain / 20))

    # 2) 반주: 3kHz 카브 + 폭 + 저역/공기 EQ
    inst = apply_eq(
        inst,
        sr,
        [
            {"type": "peak", "freq": 3000, "gain_db": carve, "q": 1.0},
            {"type": "low_shelf", "freq": 100, "gain_db": low_eq, "q": 0.7},
            {"type": "high_shelf", "freq": 10000, "gain_db": air_eq, "q": 0.7},
        ],
        "linear",
    )
    inst = stereo_width(inst, width)
    inst = inst * float(10 ** (inst_gain / 20))

    # 3) 2스템 합성 (보컬은 중앙, 반주는 그대로)
    n = max(vocal.shape[-1], inst.shape[-1])
    mix = _fit(vocal, n) + _fit(inst, n)

    # 보컬 제거(MR) 요청 시 중앙 성분 상쇄
    muted = [s for s in (params.get("stems") or []) if s.get("muted")]
    if any(s.get("name") == "vocals" for s in muted):
        mix = center_cancel(mix)
        report["applied"]["vocal_cancel"] = "center-cancel"

    mix = compress(mix, sr, ratio=comp_ratio, threshold_db=-18.0)
    mix = add_reverb(mix, sr, reverb)
    mix = apply_eq(mix, sr, [{"type": "high_pass", "freq": 30, "gain_db": 0, "q": 0.707}], "linear")

    report["applied"]["quick_pro"] = {
        "vocal_gain_db": vocal_gain,
        "inst_gain_db": inst_gain,
        "carve_db": carve,
        "deess_db": deess,
        "stereo_width_pct": width,
        "low_eq_db": low_eq,
        "air_eq_db": air_eq,
        "comp_ratio": comp_ratio,
        "reverb_pct": reverb,
        "gate": gate_mode,
    }
    return mix


def _master_chain(x: np.ndarray, sr: int, params: dict, report: dict) -> np.ndarray:
    separation = "none"
    stems: dict[str, np.ndarray] = {}
    stem_params = params.get("stems") or [
        {"name": "vocals", "gain_db": 1.2},
        {"name": "drums", "gain_db": 0.4},
        {"name": "bass", "gain_db": 0.0},
        {"name": "other", "gain_db": -0.6},
    ]
    needs_stem_mix = any(
        bool(s.get("muted")) or abs(float(s.get("gain_db", 0.0))) >= 0.05 or abs(float(s.get("pan", 0.0))) >= 0.01
        for s in stem_params
    )
    if needs_stem_mix or params.get("add_instruments"):
        prefer = os.environ.get("STEM_SEPARATOR", "auto")
        stems, separation = separate_six_stems(x, sr, prefer=prefer)
        report["applied"]["separation"] = separation

        mix, muted, applied, unmatched = _mix_stems(stems, stem_params)
        if applied or muted:
            # 스템 합이 0이 되지 않도록(전부 제거) 원본으로 대체
            if float(np.max(np.abs(mix))) < 1e-6:
                mix = x
                muted = []
            x = mix
        report["applied"]["stems"] = applied
        report["applied"]["muted_stems"] = muted
        report["applied"]["unmatched_stems"] = unmatched
        # #5: 반주(other → chorus 별칭 포함)에 실제로 적용된 게인을 리포트에 남긴다
        other_gain = 0.0
        for item in applied:
            if item.get("resolved") in ("chorus", "other") or item.get("name") in ("other", "chorus", "accompaniment", "inst", "instrumental", "backing"):
                other_gain = float(item.get("gain_db", 0.0))
                break
        report["applied"]["other_gain_db"] = round(other_gain, 2)
    else:
        report["applied"]["other_gain_db"] = 0.0

    instruments = params.get("add_instruments") or []
    if instruments:
        bpm = estimate_bpm(x, sr)
        root_pc, root_name, confidence = estimate_root(x, sr)
        layer, applied = render_instruments(instruments, x.shape[-1] / sr, sr, root_pc=root_pc, bpm=bpm)
        if applied:
            x = x + _fit(layer, x.shape[-1])
            report["applied"]["add_instruments"] = applied
            report["applied"]["instrument_key"] = {"root": root_name, "confidence": round(confidence, 3), "bpm": round(bpm, 1)}

    eq_bands = params.get("eq_bands") or []
    has_active_eq = any(abs(float(b.get("gain_db", b.get("gainDb", 0.0)))) >= 0.05 for b in eq_bands)
    if has_active_eq:
        x = apply_eq(x, sr, eq_bands, phase_mode=str(params.get("phase_mode", "linear")))
        report["applied"]["eq_bands"] = eq_bands
    else:
        # 사용자 커스텀 EQ가 비어 있을 때도 장르별 맑은 에어/저중역 정리를 기본 적용
        genre = str(params.get("genre") or "그 외")
        preset = GENRE_PRESETS.get(genre, GENRE_PRESETS["그 외"])
        default_bands = [
            {"type": "high_pass", "freq": 30, "gain_db": 0, "q": 0.707},
            {"type": "peak", "freq": preset["low"][0], "gain_db": preset["low"][1], "q": 1.0},
            {"type": "peak", "freq": preset["presence"][0], "gain_db": round(preset["presence"][1], 2), "q": 0.9},
            {"type": "peak", "freq": 6500, "gain_db": preset["deess"], "q": 1.3},
            {"type": "high_shelf", "freq": preset["air"][0], "gain_db": preset["air"][1], "q": 0.7},
        ]
        x = apply_eq(x, sr, default_bands, phase_mode=str(params.get("phase_mode", "linear")))
        x = stereo_width(x, 106.0)
        report["applied"]["eq_bands"] = default_bands
        report["applied"]["auto_polish"] = {"genre": genre, "stereo_width_pct": 106.0}

    mb = params.get("multiband") or {}
    x = multiband_compress(
        x,
        sr,
        ratios=(float(mb.get("low", 3.5)), float(mb.get("mid", 3.0)), float(mb.get("high", 2.0))),
    )
    report["applied"]["multiband"] = mb
    return x


def render(
    request: dict[str, Any],
    input_paths: dict[str, str],
    workdir: str,
    progress: ProgressCb | None = None,
    reference_path: str | None = None,
) -> RenderResult:
    params = request.get("params") or {}
    out_spec = request.get("output") or {}
    mode = request.get("mode", "simple")
    target_sr = int(out_spec.get("sample_rate", 48000))
    bit_depth = int(out_spec.get("bit_depth", 24))
    target_lufs = float(params.get("target_lufs", -14.0))
    ceiling = float(params.get("true_peak_dbtp", -1.0))

    def step(pct: int) -> None:
        if progress:
            progress(pct)

    report: dict[str, Any] = {
        "mode": mode,
        "applied": {},
        "engine": "kaim-audio-engine 0.3.0",
    }

    step(10)
    if mode == "quick_pro":
        vocal, sr_v = _load(input_paths["vocal"])
        inst, sr_i = _load(input_paths["instrumental"])
        sr = max(sr_v, sr_i)
        vocal = resample_audio(vocal, sr_v, sr)
        inst = resample_audio(inst, sr_i, sr)
        vocal, inst = _align(vocal, inst)
        input_metrics = analyze_short(vocal + inst, sr)
        step(25)
        x = _quick_chain(vocal, inst, sr, params, report)
    elif mode == "master_pro":
        x, sr = _load(input_paths.get("master") or input_paths["vocal"])
        input_metrics = analyze_short(x, sr)
        step(25)
        x = _master_chain(x, sr, params, report)
    else:  # simple
        x, sr = _load(input_paths["master"])
        input_metrics = analyze_short(x, sr)
        step(25)
        x = _simple_chain(x, sr, params, report)

    step(55)
    shifted, shift_ok, shift_engine = pitch_shift(x, sr, float(params.get("key_shift", 0.0)))
    x = shifted
    semitones = float(params.get("key_shift", 0.0))
    report["applied"]["key_shift"] = semitones
    report["applied"]["key_shift_applied"] = shift_ok
    # 계약: pitch_engine 은 "rubberband" | "fallback" (키 조절 없으면 "none")
    report["applied"]["pitch_engine"] = (
        "rubberband" if shift_engine == "rubberband" else ("none" if abs(semitones) < 1e-6 else "fallback")
    )
    report["applied"]["pitch_engine_detail"] = shift_engine

    # 레퍼런스 곡 매칭 — 6-Band EQ/멀티밴드 뒤, LUFS 리미터 앞에서 톤·밀도를 맞춘다.
    strength = float(params.get("match_strength", 0.0) or 0.0)
    if reference_path and strength > 0:
        step(62)
        try:
            from reference_match import analyze_reference, apply_reference_match

            profile = analyze_reference(reference_path, target_sr=sr)
            x, ref_report = apply_reference_match(x, sr, profile, strength)
            report["applied"]["reference_match"] = ref_report
        except Exception as exc:  # noqa: BLE001 — 레퍼런스 매칭 실패가 전체 렌더를 죽이지 않게
            report["applied"]["reference_match"] = {
                "enabled": False,
                "strength": strength,
                "error": f"{type(exc).__name__}: {exc}",
            }

    step(70)
    if str(params.get("phase_mode")) == "analog":
        x = analog_warmth(x, drive=1.08)
        report["applied"]["phase_mode"] = "analog (soft saturation)"
    else:
        report["applied"]["phase_mode"] = "linear (zero-phase EQ)"

    # ---- 품질 업그레이드 (기본 ON · 파라미터로 끌 수 있음) --------------------
    # #1 구간별 호흡 다이내믹 마스터링 → #4 Suno 하쉬니스·먹먹함 적응형 다듬기
    # 둘 다 끄면 입력 배열을 한 샘플도 바꾸지 않는다(기존 동작과 100 % 동일).
    db_enabled, db_amount, db_hints = resolve_dynamic_breathing(params)
    x, breathing_report = apply_dynamic_breathing(x, sr, enabled=db_enabled, amount=db_amount, hints=db_hints)
    cleanup_enabled, cleanup_max_db = resolve_adaptive_cleanup(params)
    x, cleanup_report = apply_adaptive_cleanup(x, sr, enabled=cleanup_enabled, max_db=cleanup_max_db)
    report["applied"]["dynamic_breathing"] = breathing_report
    report["applied"]["deharsh_db"] = cleanup_report["deharsh_db"]
    report["applied"]["mud_cut_db"] = cleanup_report["mud_cut_db"]
    report["applied"]["adaptive_cleanup"] = cleanup_report
    report["applied"].setdefault("other_gain_db", 0.0)
    # 과장 없이 투명하게 — 실제 적용된 값만 최상위 upgrades 에도 그대로 요약
    report["upgrades"] = {
        "dynamic_breathing": breathing_report,
        "deharsh_db": cleanup_report["deharsh_db"],
        "mud_cut_db": cleanup_report["mud_cut_db"],
        "other_gain_db": report["applied"]["other_gain_db"],
    }

    if sr != target_sr:
        x = resample_audio(x, sr, target_sr)
        sr = target_sr

    step(80)
    # --- 목표 음압(LUFS) · 트루피크(TP) 마감 루프 -----------------------------
    # 1) 원신호 음압을 재고, 목표까지의 게인(이미 크면 감쇠)을 구한다.
    # 2) '게인 → 4x 오버샘플 트루피크 리미터 → LUFS 실측'을 반복하며
    #    리미터가 깎은 만큼만 게인을 더한다. (dLUFS/d게인 <= 1 이라 목표를 넘지 않는다)
    # 3) 이미 목표보다 큰 곡(예: Suno 완성곡 -9~-11 LUFS)은 목표 위로 올리지 않고
    #    게인만 맞춘다(리미터가 걸리지 않아 다이내믹이 그대로 유지된다).
    measured_lufs = integrated_lufs(x, sr)
    tp = true_peak_db(x, sr)
    x_orig = x
    achieved = measured_lufs
    gain_db = 0.0
    passes = 0
    MAX_PASSES = 12
    TOL_LU = 0.08

    if measured_lufs is None:
        # 무음·초단편 파일: 기존 RMS 기반 폴백
        x, _, gain_db = normalize_lufs(x, sr, target_lufs)
        x, tp = limit_true_peak(x, sr, ceiling_db=ceiling)
        achieved = integrated_lufs(x, sr)
        passes = 1
    else:
        gain_db = target_lufs - measured_lufs
        best = (x, tp, achieved, gain_db)
        for i in range(MAX_PASSES):
            cand = (x_orig * db_to_lin(gain_db)).astype(np.float32)
            y, tp_y = limit_true_peak(cand, sr, ceiling_db=ceiling)
            lufs_y = integrated_lufs(y, sr)
            passes = i + 1
            best = (y, tp_y, lufs_y, gain_db)
            if lufs_y is None:
                break
            diff = target_lufs - lufs_y
            if abs(diff) <= TOL_LU:
                break
            if diff > 0:
                gain_db += diff          # 부족분만 추가 (목표를 넘기지 않음)
            else:
                gain_db += diff * 0.6    # 미세 초과 시 백오프
        x, tp, achieved, gain_db = best

    report["applied"]["lufs_normalize"] = {
        "measured_before": measured_lufs,
        "target": target_lufs,
        "achieved": round(achieved, 2) if achieved is not None else None,
        "gain_db": round(gain_db, 2),
        "passes": passes,
    }
    report["applied"]["true_peak_limiter"] = {"ceiling_dbtp": ceiling, "measured_dbtp": tp}
    x = fade(x, sr)

    step(92)
    out_path = os.path.join(workdir, "master.wav")
    subtype = "FLOAT" if bit_depth == 32 else ("PCM_16" if bit_depth == 16 else "PCM_24")
    sf.write(out_path, x.T, sr, subtype=subtype)

    out_metrics = analyze_short(x, sr)
    report["input"] = input_metrics
    report["output"] = {**out_metrics, "sample_rate": sr, "bit_depth": bit_depth, "duration_sec": round(x.shape[-1] / sr, 2)}
    # 음량 맞춤 A/B 클라이언트가 바로 쓰는 평탄한 음량 별칭 (input.lufs / output.lufs 와 같은 값)
    report["input_lufs"] = input_metrics.get("lufs")
    report["output_lufs"] = out_metrics.get("lufs")
    report["request"] = {
        "target_lufs": target_lufs,
        "true_peak_dbtp": ceiling,
        "output_mode": params.get("output_mode"),
        "genre": params.get("genre"),
        "match_strength": strength,
        "reference_used": bool(reference_path and strength > 0),
    }
    step(100)
    return RenderResult(path=out_path, report=report)


def verify_output(path: str, target_lufs: float, ceiling: float) -> dict[str, Any]:
    """결과물 검증 — LUFS/트루피크가 목표 범위에 들어왔는지 확인."""

    x, sr = _load(path)
    lufs = integrated_lufs(x, sr)
    tp = true_peak_db(x, sr)
    return {
        "lufs": round(lufs, 2) if lufs is not None else None,
        "true_peak_dbtp": round(tp, 2),
        "lufs_ok": lufs is not None and abs(lufs - target_lufs) <= 1.0,
        "true_peak_ok": tp <= ceiling + 0.2,
    }
