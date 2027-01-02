"""
2027-01-02 회귀 방지 하드닝 — CI 가 매 푸시마다 확인하는 핵심 불변식 3가지.

  ① apply_eq("linear") 밴드 게인 오차 ≤ 0.1 dB · 2배 적용(-3 dB → -6 dB) 금지
  ② 2스템 MR(빠른 전문가 믹싱) — center_cancel 없이 반주 스템 출력, 모노(킥·베이스) 보존 RMS > 0.1
  ③ 음질 검증 실패 계약 — AUDIO_VERIFY_FAILED 오류 코드 + 한국어 메시지 + 이용 횟수 복구(quota_refund) ·
     재처리는 최대 1회

실행: cd audio-engine && python -m pytest tests/test_hardening_invariants.py -q
"""
from __future__ import annotations

import os
import sys

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import dsp  # noqa: E402
import main  # noqa: E402
import pipeline  # noqa: E402

SR = 48000


# --------------------------------------------------------------------------- #
# 공통 합성 신호
# --------------------------------------------------------------------------- #
def _tone(freq: float, seconds: float = 2.0, amp: float = 0.1, sr: int = SR) -> np.ndarray:
    t = np.arange(int(sr * seconds)) / sr
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def _band_gain_db(freq: float, band: dict, mode: str, sr: int = SR) -> float:
    x = _tone(freq, sr=sr)
    y = dsp.apply_eq(x, sr, [band], mode)
    i = int(0.5 * sr)

    def rms(a: np.ndarray) -> float:
        return float(np.sqrt(np.mean(np.asarray(a[i:], dtype=np.float64) ** 2)))

    return 20 * np.log10(max(rms(y), 1e-12)) - 20 * np.log10(max(rms(x), 1e-12))


# --------------------------------------------------------------------------- #
# ① EQ 제로 위상(linear) — 밴드 오차 ≤ 0.1 dB · 2배 적용 금지
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "label,freq,band,expected_db",
    [
        ("저역 로우셸프 +4 dB (120Hz 컷오프, 40Hz 실측)", 40.0, {"type": "low_shelf", "freq": 120.0, "gain_db": 4.0, "q": 0.7}, 4.0),
        ("400Hz 피크 -3 dB", 400.0, {"type": "peak", "freq": 400.0, "gain_db": -3.0, "q": 1.0}, -3.0),
        ("1kHz 피크 +3 dB", 1000.0, {"type": "peak", "freq": 1000.0, "gain_db": 3.0, "q": 1.0}, 3.0),
        ("2.5kHz 피크 -3 dB", 2500.0, {"type": "peak", "freq": 2500.0, "gain_db": -3.0, "q": 0.9}, -3.0),
        ("6.3kHz 피크 +3 dB", 6300.0, {"type": "peak", "freq": 6300.0, "gain_db": 3.0, "q": 1.2}, 3.0),
        ("12kHz 하이셸프 +4 dB (컷오프 공칭 +2 dB)", 12000.0, {"type": "high_shelf", "freq": 12000.0, "gain_db": 4.0, "q": 0.7}, 2.0),
        ("12kHz 피크 -3 dB", 12000.0, {"type": "peak", "freq": 12000.0, "gain_db": -3.0, "q": 1.0}, -3.0),
    ],
)
def test_eq_linear_band_error_le_0_1db(label, freq, band, expected_db):
    lin = _band_gain_db(freq, band, "linear")
    ana = _band_gain_db(freq, band, "analog")
    assert abs(lin - expected_db) <= 0.1, f"{label}: linear={lin:+.4f} dB (기대 {expected_db:+.1f})"
    assert abs(ana - expected_db) <= 0.1, f"{label}: analog={ana:+.4f} dB (기대 {expected_db:+.1f})"
    assert abs(lin - ana) <= 0.1, f"{label}: linear={lin:+.4f} analog={ana:+.4f}"


def test_eq_linear_never_doubles_gain():
    """-3 dB 밴드가 -6 dB(제로 위상 2회 적용)로 떨어지지 않는다 — 이전 버그의 정확한 회귀 표적."""
    band = {"type": "peak", "freq": 400.0, "gain_db": -3.0, "q": 1.0}
    lin = _band_gain_db(400.0, band, "linear")
    assert -3.1 <= lin <= -2.9, f"linear -3 dB 밴드 실측 {lin:+.4f} dB"
    assert abs(lin - (-6.0)) > 1.0, f"2배 적용 재발 의심: {lin:+.4f} dB"
    plus = _band_gain_db(1000.0, {"type": "peak", "freq": 1000.0, "gain_db": 3.0, "q": 1.0}, "linear")
    assert 2.9 <= plus <= 3.1, f"linear +3 dB 밴드 실측 {plus:+.4f} dB"


def test_eq_multiband_linear_single_application():
    bands = [
        {"type": "peak", "freq": 400.0, "gain_db": -1.5, "q": 1.0},
        {"type": "peak", "freq": 2500.0, "gain_db": 1.5, "q": 0.9},
        {"type": "peak", "freq": 6500.0, "gain_db": -1.5, "q": 1.2},
    ]
    x = _tone(400.0)
    i = int(0.5 * SR)
    y = dsp.apply_eq(x, SR, bands, "linear")
    rms = lambda a: float(np.sqrt(np.mean(np.asarray(a[i:], dtype=np.float64) ** 2)))
    gain = 20 * np.log10(rms(y)) - 20 * np.log10(rms(x))
    assert abs(gain - (-1.5)) <= 0.1, f"400Hz 밴드 실측 {gain:+.4f} dB (기대 -1.5)"


# --------------------------------------------------------------------------- #
# ② 2스템 MR 모노 보존 (RMS > 0.1)
# --------------------------------------------------------------------------- #
def _mr_params() -> dict:
    return {
        "genre": "그 외",
        "stems": [{"name": "vocals", "gain_db": 0.0, "muted": True, "pan": 0.0}],
        "quick_pro": {
            "vocal_gain_db": 0.0,
            "inst_gain_db": 0.0,
            "carve_db": 0.0,
            "deess_db": 0.0,
            "stereo_width_pct": 100.0,
            "low_eq_db": 0.0,
            "air_eq_db": 0.0,
            "comp_ratio": 1.5,
            "reverb_pct": 0.0,
            "gate": "off",
        },
    }


def _two_stem_fixture():
    n = SR * 2
    t = np.arange(n) / SR
    # 가운데 정위 보컬 — center_cancel 이면 통째로 사라지는 성분
    vocal = np.stack([0.3 * np.sin(2 * np.pi * 1000 * t)] * 2).astype(np.float32)
    # 반주: 가운데 정위 킥(60Hz)·베이스(110Hz) + 사이드 성분(5kHz)
    kick = 0.4 * np.sin(2 * np.pi * 60 * t)
    bass = 0.25 * np.sin(2 * np.pi * 110 * t)
    side = 0.15 * np.sin(2 * np.pi * 5000 * t)
    inst = np.stack([kick + bass + side, kick + bass - side]).astype(np.float32)
    return vocal, inst


def test_two_stem_mr_mono_preserved_rms_gt_0_1():
    vocal, inst = _two_stem_fixture()
    report: dict = {"mode": "quick_pro", "applied": {}}
    y = pipeline._quick_chain(vocal, inst, SR, _mr_params(), report)

    # 반주 스템을 그대로 출력 — center_cancel 폴백이 아니다
    assert report["applied"]["vocal_cancel"] == "instrumental-stem"
    assert not report["applied"].get("warnings")

    # 모노(L+R)/2 RMS > 0.1 — center_cancel 이었다면 0 이 된다
    mono = (y[0] + y[1]) * 0.5
    rms = float(np.sqrt(np.mean(mono.astype(np.float64) ** 2)))
    assert rms > 0.1, f"모노 신호가 상쇄되었습니다: rms={rms:.4f}"

    # 보컬(1kHz)은 빠지고 반주 저역(60·110Hz)이 남는다
    seg = y.mean(axis=0)[int(0.2 * SR) :]
    spec = np.abs(np.fft.rfft(seg)) ** 2
    f = np.fft.rfftfreq(seg.size, 1.0 / SR)

    def band(fr: float) -> float:
        return float(spec[(f > fr - 15) & (f < fr + 15)].sum())

    assert band(60) > band(1000) * 20.0
    assert band(110) > band(1000) * 10.0


# --------------------------------------------------------------------------- #
# ③ 음질 검증 실패 계약 — AUDIO_VERIFY_FAILED + 이용 횟수 복구
# --------------------------------------------------------------------------- #
def _burst_high_crest(seconds: float = 2.5) -> np.ndarray:
    """과도한 리미팅을 유발하는 고크레스트 버스트 신호 (목표 -9.5 LUFS 에서 검증 실패)."""
    n = int(SR * seconds)
    t = np.arange(n) / SR
    rng = np.random.default_rng(3)
    env = np.zeros(n)
    for k in range(0, n, int(SR * 0.5)):
        env[k : k + int(SR * 0.03)] = 1.0
    high = np.sin(2 * np.pi * 120 * t) * env + 0.02 * rng.standard_normal(n)
    high = high / (np.sqrt(np.mean(high**2)) + 1e-9) * 10 ** (-26 / 20)
    return np.stack([high, high]).astype(np.float32)


def _write_wav(tmp_path, name: str, x: np.ndarray) -> str:
    path = str(tmp_path / name)
    sf.write(path, x.T, SR, subtype="FLOAT")
    return path


def test_quality_verify_failure_raises_audio_verify_failed_after_single_retry(tmp_path):
    assert pipeline.MAX_QUALITY_RETRIES == 1
    path = _write_wav(tmp_path, "hot.wav", _burst_high_crest())
    with pytest.raises(pipeline.QualityVerificationError) as ei:
        pipeline.render(
            {
                "mode": "simple",
                "params": {
                    "genre": "그 외",
                    "target_lufs": -9.5,
                    "true_peak_dbtp": -1.0,
                    "dynamic_breathing": False,
                    "adaptive_cleanup": False,
                },
                "output": {"sample_rate": SR, "bit_depth": 24},
            },
            {"master": path},
            str(tmp_path),
        )
    exc = ei.value
    assert exc.code == "AUDIO_VERIFY_FAILED"
    assert "음질 검증" in exc.message_ko and "이용 횟수는 차감되지 않았습니다" in exc.message_ko
    assert exc.detail["passed"] is False
    assert exc.detail["retries"] == pipeline.MAX_QUALITY_RETRIES == 1
    # 실패한 작업의 결과 파일은 남기지 않는다 (거짓 완료 방지)
    assert not os.path.exists(os.path.join(str(tmp_path), "master.wav"))


def test_quality_verify_failure_callback_carries_code_and_quota_refund(tmp_path, monkeypatch):
    path = _write_wav(tmp_path, "input.wav", _burst_high_crest(1.0))
    sent: list[dict] = []
    monkeypatch.setattr(main, "post_callback", lambda url, payload: sent.append(payload))
    monkeypatch.setattr(main, "ALLOW_FILE_URLS", True)
    uploaded: list[str] = []
    monkeypatch.setattr(main, "upload_result", lambda p, u: uploaded.append(u) or os.path.getsize(p))

    def fake_render(request, input_paths, workdir, progress=None, reference_path=None, **kw):
        assert kw.get("strict_quality") is True  # callback_url 이 있으면 엄격 검증
        raise pipeline.QualityVerificationError(
            "음질 검증(LUFS·트루피크·리미팅)을 통과하지 못해 완료 처리하지 않았습니다. 이용 횟수는 차감되지 않았습니다.",
            detail={"passed": False, "limiting_db": 9.9},
        )

    monkeypatch.setattr(main, "render", fake_render)
    req = main.ProcessRequest(
        job_id="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        mode="simple",
        inputs=[{"url": f"file://{path}", "kind": "master"}],
        params={"genre": "발라드"},
        output={"sample_rate": SR, "bit_depth": 24, "upload_url": "https://r2/should-not-upload", "result_key": "k"},
        callback_url="https://k-aimusic.vercel.app/api/studio/process/callback",
    )
    main.run_job(req)

    final = [p for p in sent if p.get("status") in ("succeeded", "failed")][-1]
    assert final["status"] == "failed"
    assert final["error_code"] == "AUDIO_VERIFY_FAILED"
    assert final["error"].startswith("[AUDIO_VERIFY_FAILED]")
    assert "이용 횟수는 차감되지 않았습니다" in final["error"]
    assert len(final["error"]) <= 1500
    assert final["report"]["error_code"] == "AUDIO_VERIFY_FAILED"
    assert final["report"]["quota_refund"]["refunded"] is True
    assert uploaded == [], "검증 실패 작업은 결과를 업로드하지 않는다"
