"""
5대 퀄리티 업그레이드(#5 other 스템 별칭 · #1 구간별 호흡 · #4 적응형 다듬기) 실측 테스트.

  실행: cd audio-engine && python -m pytest tests -q
"""
from __future__ import annotations

import os
import sys

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import dsp  # noqa: E402
import enhancements  # noqa: E402
import main  # noqa: E402
import pipeline  # noqa: E402

SR = 48000


# --------------------------------------------------------------------------- #
# 신호 도우미
# --------------------------------------------------------------------------- #
def _tone(freq: float, seconds: float, amp: float = 0.1, sr: int = SR) -> np.ndarray:
    t = np.arange(int(sr * seconds)) / sr
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def _stereo(mono: np.ndarray, side: np.ndarray | None = None) -> np.ndarray:
    if side is None:
        return np.stack([mono, mono]).astype(np.float32)
    return np.stack([mono + side, mono - side]).astype(np.float32)


def _noise(seconds: float, seed: int = 1, amp: float = 0.1) -> np.ndarray:
    n = int(SR * seconds)
    rng = np.random.default_rng(seed)
    x = rng.standard_normal(n).astype(np.float32)
    x = x / (np.sqrt(np.mean(x**2)) + 1e-9) * amp
    return x


def _rms_db(x: np.ndarray) -> float:
    return float(20 * np.log10(max(float(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2))), 1e-9)))


def _song_with_verse_chorus(seconds: float = 16.0) -> np.ndarray:
    """0~5s 절(저에너지) · 5~11s 후렴(고에너지) · 11~16s 절. 좌우에 다른 성분(side)도 있다."""
    n = int(SR * seconds)
    t = np.arange(n) / SR
    # 캐리어: 여러 배음 + 노이즈 — 경계 클릭 검사용으로 매끄러운 파형
    carrier = 0.35 * np.sin(2 * np.pi * 220 * t) + 0.2 * np.sin(2 * np.pi * 660 * t) + 0.1 * np.sin(2 * np.pi * 1320 * t)
    noise = _noise(seconds, seed=11, amp=0.06)
    base = carrier + noise
    env = np.full(n, 0.20, dtype=np.float64)  # 절 레벨
    env[int(5 * SR) : int(11 * SR)] = 0.80  # 후렴 레벨 (약 +12 dB)
    mono = (base * env).astype(np.float32)
    side = (0.25 * np.sin(2 * np.pi * 330 * t) + 0.2 * _noise(seconds, seed=12, amp=0.05)) * env
    return _stereo(mono, side.astype(np.float32))


def _write_wav(tmp_path, name: str, x: np.ndarray, sr: int = SR) -> str:
    p = str(tmp_path / name)
    sf.write(p, x.T, sr, subtype="FLOAT")
    return p


def _band_energy_db(x: np.ndarray, sr: int, lo: float, hi: float) -> float:
    mono = np.mean(np.asarray(x, dtype=np.float64), axis=0) if np.ndim(x) > 1 else np.asarray(x, dtype=np.float64)
    n = 4096
    if mono.size < n:
        mono = np.pad(mono, (0, n - mono.size))
    hop = n // 2
    frames = 1 + (mono.size - n) // hop
    idx = np.unique(np.linspace(0, frames - 1, min(frames, 120)).astype(int))
    win = np.hanning(n)
    P = np.zeros(n // 2 + 1)
    for i in idx:
        seg = mono[i * hop : i * hop + n] * win
        P += np.abs(np.fft.rfft(seg)) ** 2
    f = np.fft.rfftfreq(n, 1.0 / sr)
    return float(10 * np.log10(max(float(P[(f >= lo) & (f < hi)].sum()), 1e-18)))


# --------------------------------------------------------------------------- #
# #5 숨은 버그 — other ↔ chorus 스템 이름 불일치
# --------------------------------------------------------------------------- #
def test_other_stem_gain_now_applies_via_alias():
    """기본 프리셋의 other -0.6 dB 가 실제 Demucs 스템 chorus 에 적용되는지 실측."""
    n = SR  # 1초
    chorus = _tone(500.0, 1.0, amp=0.2)
    zeros = np.zeros(n, dtype=np.float32)
    stems = {
        "vocals": zeros,
        "chorus": _stereo(chorus),
        "drums": zeros,
        "bass": zeros,
        "guitar": zeros,
        "keys": zeros,
    }
    params = [
        {"name": "vocals", "gain_db": 1.2},
        {"name": "drums", "gain_db": 0.4},
        {"name": "bass", "gain_db": 0.0},
        {"name": "other", "gain_db": -0.6},
    ]
    mix, muted, applied, unmatched = pipeline._mix_stems(stems, params)
    assert unmatched == []
    other = [a for a in applied if a["name"] == "other"][0]
    assert other["resolved"] == "chorus" and other["gain_db"] == pytest.approx(-0.6)

    # 같은 조건에서 other=0.0 dB 로 섞은 대조군보다 정확히 -0.6 dB 낮아야 한다
    # (수정 전에는 other 가 통째로 무시돼 0.0 dB 차이였고, chorus 는 그대로 통과했다)
    base_params = [
        {"name": "vocals", "gain_db": 1.2},
        {"name": "drums", "gain_db": 0.4},
        {"name": "bass", "gain_db": 0.0},
        {"name": "other", "gain_db": 0.0},
    ]
    mix_zero, _, applied_zero, _ = pipeline._mix_stems(stems, base_params)
    assert [a for a in applied_zero if a["name"] == "other"][0]["gain_db"] == 0.0
    gain_db = _rms_db(mix) - _rms_db(mix_zero)
    assert gain_db == pytest.approx(-0.6, abs=0.05), gain_db
    # 패닝(-3.01 dB)은 양쪽에 똑같이 걸리므로 전체 레벨 -3.61 dB = 팬 -3.01 + other -0.60
    assert _rms_db(mix) - _rms_db(stems["chorus"]) == pytest.approx(-3.61, abs=0.08)


def test_other_gain_applies_end_to_end_in_master_chain(monkeypatch):
    """_master_chain 전체 경로 — 리포트에 other_gain_db=-0.6 이 남고 반주가 실제로 0.6 dB 낮아진다."""
    n = SR * 2
    t = np.arange(n) / SR
    vocal = np.stack([0.15 * np.sin(2 * np.pi * 440 * t)] * 2).astype(np.float32)
    chorus = np.stack([0.15 * np.sin(2 * np.pi * 660 * t)] * 2).astype(np.float32)
    z = np.zeros((2, n), dtype=np.float32)
    stems = {"vocals": vocal, "chorus": chorus, "drums": z, "bass": z, "guitar": z, "keys": z}

    monkeypatch.setattr(pipeline, "separate_six_stems", lambda x, sr, prefer="auto": (stems, "demucs"))
    x = (vocal + chorus).astype(np.float32)
    params = {"genre": "그 외", "multiband": {"low": 1.0, "mid": 1.0, "high": 1.0}, "phase_mode": "linear"}
    report: dict = {"mode": "master_pro", "applied": {}, "engine": "test"}
    y = pipeline._master_chain(x, SR, params, report)
    assert report["applied"]["other_gain_db"] == pytest.approx(-0.6)
    assert report["applied"]["stems"][3]["name"] == "other"
    assert report["applied"]["stems"][3]["resolved"] == "chorus"

    # 대조군: other 를 0.0 dB 로 보낸 같은 마스터 체인 — 반주/보컬 밴드 비율이 1.8 dB 높아야 한다
    report0: dict = {"mode": "master_pro", "applied": {}, "engine": "test"}
    params0 = {
        **params,
        "stems": [
            {"name": "vocals", "gain_db": 1.2},
            {"name": "drums", "gain_db": 0.4},
            {"name": "bass", "gain_db": 0.0},
            {"name": "other", "gain_db": 0.0},
        ],
    }
    y0 = pipeline._master_chain(x, SR, params0, report0)
    ratio = _band_energy_db(y, SR, 630, 690) - _band_energy_db(y, SR, 410, 470)
    ratio0 = _band_energy_db(y0, SR, 630, 690) - _band_energy_db(y0, SR, 410, 470)
    assert ratio - ratio0 == pytest.approx(-0.6, abs=0.05), (ratio, ratio0)
    # 입력 대비로는 보컬 +1.2 / 반주 -0.6 → 차이 -1.8 dB (기본 EQ 의 300Hz 감쇄가 더해져 -0.87)
    input_ratio = _band_energy_db(x, SR, 630, 690) - _band_energy_db(x, SR, 410, 470)
    assert (ratio - input_ratio) - (ratio0 - input_ratio) == pytest.approx(-0.6, abs=0.05)


def test_alias_reverse_direction_and_unmatched_recorded():
    z = np.zeros((2, SR), dtype=np.float32)
    stems = {"other": z, "vocals": z, "drums": z, "bass": z}
    mix, muted, applied, unmatched = pipeline._mix_stems(stems, [{"name": "chorus", "gain_db": -1.5}, {"name": "harmonica", "gain_db": 2}])
    assert applied and applied[0]["resolved"] == "other" and applied[0]["gain_db"] == pytest.approx(-1.5)
    assert unmatched == ["harmonica"]
    assert np.allclose(mix, 0.0)


# --------------------------------------------------------------------------- #
# #1 구간별 호흡 다이내믹 마스터링
# --------------------------------------------------------------------------- #
def test_detect_sections_finds_verse_and_chorus():
    x = _song_with_verse_chorus()
    sections, mode = enhancements.detect_sections(x, SR)
    assert mode == "auto"
    chorus = [s for s in sections if s["kind"] == "chorus"]
    verse = [s for s in sections if s["kind"] == "verse"]
    assert len(chorus) == 1 and len(verse) >= 1
    # 후렴은 5~11초 부근
    assert chorus[0]["start"] == pytest.approx(5.0, abs=1.2)
    assert chorus[0]["end"] == pytest.approx(11.0, abs=1.2)


def test_dynamic_breathing_gain_difference_and_micro_dip():
    x = _song_with_verse_chorus()
    y, rep = enhancements.apply_dynamic_breathing(x, SR, enabled=True)
    assert rep["enabled"] is True and rep["applied"] is True and rep["mode"] == "auto"
    assert rep["chorus_boost_db"] == pytest.approx(0.75, abs=1e-6)
    assert rep["verse_gain_db"] == pytest.approx(-0.35, abs=1e-6)
    assert -1.0 <= rep["pre_dip_db"] <= -0.5 and 0.2 <= rep["pre_dip_sec"] <= 0.4
    assert rep["chorus_width_pct"] == pytest.approx(110.0)

    def _mid(arr: np.ndarray) -> np.ndarray:
        return (arr[0] + arr[1]) * 0.5

    def seg_gain_db(a: float, b: float) -> float:
        # 스테레오 확장(side) 영향을 빼고 Mid(중앙) 성분의 게인만 측정
        i, j = int(a * SR), int(b * SR)
        return _rms_db(_mid(y)[i:j]) - _rms_db(_mid(x)[i:j])

    g_verse = seg_gain_db(1.0, 3.5)
    g_chorus = seg_gain_db(7.0, 9.5)
    assert g_verse == pytest.approx(-0.35, abs=0.12), g_verse
    assert g_chorus == pytest.approx(0.75, abs=0.12), g_chorus
    # 후렴/절 상대 게인 차이 +1.10 dB (0.5~1.2 dB 범위의 후렴 확장)
    assert g_chorus - g_verse == pytest.approx(1.10, abs=0.15)

    # 후렴 진입(5.0초) 직전 마이크로 딥 — 0.3초 창 가운데(약 4.85초)가 절보다 0.5~1.0 dB 아래
    i = int(4.82 * SR)
    j = int(4.88 * SR)
    g_dip = _rms_db(_mid(y)[i:j]) - _rms_db(_mid(x)[i:j])
    assert g_verse - g_dip >= 0.5, (g_verse, g_dip)
    assert g_verse - g_dip <= 1.05, (g_verse, g_dip)
    # 딥 창 밖(4.4초)은 다시 절 레벨 — 0.2~0.4초 범위 확인
    assert seg_gain_db(4.3, 4.55) == pytest.approx(g_verse, abs=0.12)

    # 스테레오 폭 — 후렴의 Side 성분이 약 1.10배(+0.8 dB)로 확장
    def side_rms(arr: np.ndarray, a: float, b: float) -> float:
        s = (arr[0, int(a * SR) : int(b * SR)] - arr[1, int(a * SR) : int(b * SR)]) * 0.5
        return float(np.sqrt(np.mean(s.astype(np.float64) ** 2)))

    def side_over_mid(arr: np.ndarray, a: float, b: float) -> float:
        mid_rms = float(np.sqrt(np.mean(_mid(arr)[int(a * SR) : int(b * SR)].astype(np.float64) ** 2)))
        return side_rms(arr, a, b) / mid_rms

    # 후렴 Side/Mid 비율이 정확히 1.10배(폭 110 %) — 전체 게인(+0.75 dB)은 나눠서 제거
    assert side_over_mid(y, 7.0, 9.5) / side_over_mid(x, 7.0, 9.5) == pytest.approx(1.10, abs=0.04)
    # 절은 폭 확장 없음(1.0배)
    assert side_over_mid(y, 1.0, 3.5) / side_over_mid(x, 1.0, 3.5) == pytest.approx(1.0, abs=0.02)

    # 클릭/아티팩트 0 — 게인 곡선의 샘플 간 최대 변화가 0.01 dB 미만
    assert rep["max_gain_step_db"] < 0.01
    # 경계(5초) 부근 출력 샘플 간 최대 점프가 파형 최대 기울기의 1.5배를 넘지 않음
    b0 = int(5.0 * SR)
    seg = y[:, b0 - 240 : b0 + 240]
    max_step = float(np.max(np.abs(np.diff(seg, axis=-1))))
    ref_step = float(np.max(np.abs(np.diff(x[:, b0 - 240 : b0 + 240], axis=-1)))) * 1.5
    assert max_step <= ref_step


def test_dynamic_breathing_off_is_identical_and_flat_is_noop():
    x = _song_with_verse_chorus()
    y, rep = enhancements.apply_dynamic_breathing(x, SR, enabled=False)
    assert rep["enabled"] is False and rep["applied"] is False
    assert np.array_equal(y, x)
    assert rep["chorus_boost_db"] == 0.0 and rep["verse_gain_db"] == 0.0 and rep["pre_dip_db"] == 0.0

    # 에너지 대비 없는 평평한 곡 → 억지로 구간을 만들지 않고 그대로
    flat = _stereo(_noise(8.0, seed=3, amp=0.1))
    y2, rep2 = enhancements.apply_dynamic_breathing(flat, SR, enabled=True)
    assert rep2["applied"] is False and np.array_equal(y2, flat)


def test_section_hints_verse_chorus_bridge_keyup():
    text = (
        "[Verse]\nline one\nline two\n"
        "[Chorus]\nline one\nline two\n"
        "[Bridge]\nline one\n"
        "[Key Up]\nline one\nline two\n"
    )
    parsed = enhancements.parse_section_hints(text, 24.0)
    assert parsed is not None
    kinds = [s["kind"] for s in parsed]
    assert kinds == ["verse", "chorus", "verse", "chorus"]
    assert parsed[0]["start"] == 0.0 and parsed[-1]["end"] == pytest.approx(24.0, abs=0.01)

    # 목록 형식(초 단위)도 지원 — 힌트가 있으면 자동 감지 대신 힌트를 사용
    hints = [
        {"label": "verse", "start": 0, "end": 5},
        {"label": "chorus", "start": 5, "end": 11},
        {"label": "verse", "start": 11, "end": 16},
    ]
    x = _song_with_verse_chorus()
    sections, mode = enhancements.detect_sections(x, SR, hints=hints)
    assert mode == "hints"
    assert [s["kind"] for s in sections] == ["verse", "chorus", "verse"]


def test_dynamic_breathing_keeps_true_peak_safe_in_render(tmp_path):
    """호흡 업그레이드가 켜져도 파이프라인 트루피크 -1.0 dBTP · 클리핑 0 을 지킨다."""
    x = _song_with_verse_chorus()
    # 피크를 키운 곡을 -9.5 LUFS 목표로 강하게 올려도 안전한지
    path = _write_wav(tmp_path, "dynamic.wav", x)
    res = pipeline.render(
        {
            "mode": "simple",
            "params": {
                "genre": "K-POP",
                "key_shift": 0,
                "target_lufs": -9.5,
                "true_peak_dbtp": -1.0,
                "dynamic_breathing": True,
                "adaptive_cleanup": True,
            },
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": path},
        str(tmp_path),
    )
    applied = res.report["applied"]
    assert applied["dynamic_breathing"]["applied"] is True
    assert applied["true_peak_limiter"]["measured_dbtp"] <= -0.95
    out, sr = sf.read(res.path, always_2d=True, dtype="float32")
    assert float(np.max(np.abs(out))) < 1.0  # 하드 클리핑 없음
    verify = pipeline.verify_output(res.path, -9.5, -1.0)
    assert verify["true_peak_ok"] is True


# --------------------------------------------------------------------------- #
# #4 Suno 메탈릭 하쉬니스 · 먹먹함 적응형 다듬기
# --------------------------------------------------------------------------- #
def _white_noise(seconds: float = 4.0, seed: int = 5, amp: float = 0.1) -> np.ndarray:
    return _stereo(_noise(seconds, seed=seed, amp=amp))


def _mud_noise(seconds: float = 4.0, amp: float = 0.1) -> np.ndarray:
    n = int(SR * seconds)
    rng = np.random.default_rng(8)
    x = rng.standard_normal(n)
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    # 250~400Hz 위주 + 아주 약한 나머지 대역(4~8kHz 비중 < 1%)
    mask = np.where((f >= 250) & (f <= 400), 1.0, 0.01)
    y = np.fft.irfft(spec * mask, n)
    y = y / (np.sqrt(np.mean(y**2)) + 1e-9) * amp
    return _stereo(y.astype(np.float32))


def test_adaptive_cleanup_caps_and_reduces_harsh_band():
    x = _white_noise()
    shares_before = enhancements.spectral_band_shares(x, SR)
    assert shares_before["harsh"] > 0.12  # 백색소음 4~8kHz 비중

    y, rep = enhancements.apply_adaptive_cleanup(x, SR, enabled=True)
    assert rep["enabled"] is True
    assert rep["deharsh_db"] == pytest.approx(-2.5, abs=0.01)  # 과도 감쇄 금지 상한
    assert abs(rep["deharsh_db"]) <= 2.5 + 1e-9 and abs(rep["mud_cut_db"]) <= 2.5 + 1e-9
    assert rep["mud_cut_db"] == 0.0
    # 4~8kHz 밴드 실측 감쇄는 과하지 않아야 한다 (정점 정확히 -2.5 dB, 밴드 평균 약 -1.9 dB)
    cut_db = _band_energy_db(y, SR, 4000, 8000) - _band_energy_db(x, SR, 4000, 8000)
    assert -2.8 < cut_db < -0.5, cut_db
    assert abs(rep["deharsh_db"]) <= 2.5 and abs(rep["mud_cut_db"]) <= 2.5
    assert rep["harsh_share_after"] < rep["harsh_share"]


def test_adaptive_cleanup_handles_mud_and_is_monotonic():
    x = _mud_noise()
    shares = enhancements.spectral_band_shares(x, SR)
    assert shares["mud"] > 0.25
    y, rep = enhancements.apply_adaptive_cleanup(x, SR, enabled=True)
    assert rep["mud_cut_db"] == pytest.approx(-2.5, abs=0.01)
    assert rep["deharsh_db"] == 0.0, rep["harsh_share"]
    cut_db = _band_energy_db(y, SR, 250, 400) - _band_energy_db(x, SR, 250, 400)
    assert -2.8 < cut_db < -0.5, cut_db

    # 비율이 클수록 감쇄가 크다(적응형) — 중간 비중은 0 과 상한 사이
    low = enhancements.adaptive_cleanup_gains({"harsh": 0.032, "mud": 0.09})
    mid = enhancements.adaptive_cleanup_gains({"harsh": 0.050, "mud": 0.14})
    high = enhancements.adaptive_cleanup_gains({"harsh": 0.090, "mud": 0.30})
    assert low[0] == 0.0 or abs(low[0]) < 0.2
    assert abs(mid[0]) > abs(low[0]) and abs(high[0]) >= abs(mid[0])
    assert high[0] == pytest.approx(-2.5) and high[1] == pytest.approx(-2.5)
    # 정상 곡(샘플 실측 수준: harsh 2.5%, mud 6%)은 건드리지 않는다
    assert enhancements.adaptive_cleanup_gains({"harsh": 0.025, "mud": 0.060}) == (0.0, 0.0)


def test_adaptive_cleanup_off_is_identical():
    x = _white_noise()
    y, rep = enhancements.apply_adaptive_cleanup(x, SR, enabled=False)
    assert rep["enabled"] is False and rep["deharsh_db"] == 0.0 and rep["mud_cut_db"] == 0.0
    assert np.array_equal(y, x)


# --------------------------------------------------------------------------- #
# 리포트 JSON · 옵션 토글 · 기존 동작 동일성
# --------------------------------------------------------------------------- #
def test_render_report_contains_upgrade_fields(tmp_path):
    x = _song_with_verse_chorus()
    path = _write_wav(tmp_path, "report.wav", x)
    res = pipeline.render(
        {"mode": "simple", "params": {"genre": "발라드", "key_shift": 0, "target_lufs": -14.0, "true_peak_dbtp": -1.0},
         "output": {"sample_rate": SR, "bit_depth": 24}},
        {"master": path},
        str(tmp_path),
    )
    r = res.report
    for key in ("dynamic_breathing", "deharsh_db", "mud_cut_db", "other_gain_db"):
        assert key in r["applied"], key
        assert key in r["upgrades"], key
    assert r["upgrades"]["deharsh_db"] == r["applied"]["deharsh_db"]
    assert r["applied"]["other_gain_db"] == 0.0  # simple 모드는 스템 감쇄 없음
    assert r["applied"]["dynamic_breathing"]["applied"] is True
    from version import engine_label

    assert r["engine"] == engine_label()
    # 음량 맞춤 A/B 용 평탄한 서버 리포트 필드 (input.lufs / output.lufs 와 동일)
    assert r["input_lufs"] == r["input"]["lufs"] and r["input_lufs"] is not None
    assert r["output_lufs"] == r["output"]["lufs"] and r["output_lufs"] is not None


def test_disabling_upgrades_matches_legacy_behaviour_100pct(tmp_path, monkeypatch):
    """두 옵션을 끄면 업그레이드 함수가 없는 기존 파이프라인과 어레이가 정확히 같다."""
    x = _song_with_verse_chorus(12.0)
    path = _write_wav(tmp_path, "legacy.wav", x)
    base_params = {
        "genre": "발라드",
        "key_shift": 0,
        "target_lufs": -14.0,
        "true_peak_dbtp": -1.0,
        "dynamic_breathing": False,
        "adaptive_cleanup": False,
    }
    out_off = str(tmp_path / "out_off")
    os.makedirs(out_off, exist_ok=True)
    res_off = pipeline.render({"mode": "simple", "params": base_params, "output": {"sample_rate": SR, "bit_depth": 24}}, {"master": path}, out_off)
    y_off, _ = sf.read(res_off.path, always_2d=True, dtype="float32")

    # 기존 동작 대조군 — 업그레이드 단계를 항등함수로 우회
    monkeypatch.setattr(pipeline, "apply_dynamic_breathing", lambda x, sr, enabled=True, amount=1.0, hints=None: (x, {"enabled": False}))
    monkeypatch.setattr(pipeline, "apply_adaptive_cleanup", lambda x, sr, enabled=True, max_db=2.5: (x, {"enabled": False, "deharsh_db": 0.0, "mud_cut_db": 0.0}))
    out_legacy = str(tmp_path / "out_legacy")
    os.makedirs(out_legacy, exist_ok=True)
    res_legacy = pipeline.render({"mode": "simple", "params": base_params, "output": {"sample_rate": SR, "bit_depth": 24}}, {"master": path}, out_legacy)
    y_legacy, _ = sf.read(res_legacy.path, always_2d=True, dtype="float32")
    np.testing.assert_array_equal(y_off, y_legacy)
    assert res_off.report["applied"]["deharsh_db"] == 0.0
    assert res_off.report["applied"]["mud_cut_db"] == 0.0
    assert res_off.report["applied"]["dynamic_breathing"]["enabled"] is False


def test_render_params_accept_upgrade_options():
    p = main.RenderParams(dynamic_breathing={"enabled": True, "amount": 0.8}, adaptive_cleanup=True, section_hints="[Verse]\na\n[Chorus]\nb")
    d = p.model_dump()
    assert d["dynamic_breathing"]["amount"] == 0.8
    assert d["adaptive_cleanup"] is True
    assert d["section_hints"].startswith("[Verse]")
    p2 = main.RenderParams(dynamic_breathing=False)
    assert p2.dynamic_breathing is False
    # 기본값은 둘 다 ON
    p3 = main.RenderParams()
    assert p3.dynamic_breathing is True and p3.adaptive_cleanup is True


def test_health_reports_upgrades_and_version():
    from fastapi.testclient import TestClient

    body = TestClient(main.app).get("/health").json()
    from version import ENGINE_VERSION

    assert body["version"] == ENGINE_VERSION
    assert "dynamic-breathing-v1" in body["upgrades"]
    assert "stem-alias-v1" in body["upgrades"]
