"""
2027-01-02 1단계 치명 버그·불일치 5건 회귀 테스트.

  1) EQ 제로 위상(linear) 모드 2배 적용 버그 — 설정값 = 실측값(±0.2 dB) · high_pass 2차→4차 경사 문서화
  2) 2스템 MR — center_cancel 대신 '보컬만 뺀 반주(instrumental)' 출력, 모노(킥·베이스) 보존
  3) 6스템 명칭은 프런트 테스트(tests/stage1-stem-pricing.test.mjs)에서 확인
  4) 요금 문구는 프런트 테스트에서 확인
  5) 음질 검증 안전장치 — 검증 실패 시 자동 재처리(최대 1회) · 최종 실패 시 명확한 오류 코드/한국어 메시지·
     이용 횟수 복구(환불) · 키 조절/레퍼런스 매칭 실패 경고 노출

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
import separator  # noqa: E402

SR = 48000


# --------------------------------------------------------------------------- #
# 합성 신호 도우미
# --------------------------------------------------------------------------- #
def _tone(freq: float, seconds: float = 2.0, amp: float = 0.1, sr: int = SR) -> np.ndarray:
    t = np.arange(int(sr * seconds)) / sr
    return (amp * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def _stereo(mono: np.ndarray) -> np.ndarray:
    return np.stack([mono, mono]).astype(np.float32)


def _tone_gain_db(freq: float, band: dict, mode: str, sr: int = SR, seconds: float = 2.0) -> float:
    """사인파에 apply_eq 를 걸고 정상 구간(0.5초 이후) RMS 증감(dB)을 잰다."""
    x = _tone(freq, seconds=seconds, sr=sr)
    y = dsp.apply_eq(x, sr, [band], mode)
    i = int(0.5 * sr)

    def rms(a: np.ndarray) -> float:
        return float(np.sqrt(np.mean(np.asarray(a[i:], dtype=np.float64) ** 2)))

    return 20 * np.log10(max(rms(y), 1e-12)) - 20 * np.log10(max(rms(x), 1e-12))


def _write_wav(tmp_path, name: str, x: np.ndarray) -> str:
    path = str(tmp_path / name)
    sf.write(path, x.T, SR, subtype="FLOAT")
    return path


def _pink_like(seed: int = 5, seconds: float = 4.0, rms_db: float = -20.0) -> np.ndarray:
    n = int(SR * seconds)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    noise = rng.standard_normal(n)
    spec = np.fft.rfft(noise)
    freqs = np.fft.rfftfreq(n, 1 / SR)
    spec[1:] /= np.sqrt(freqs[1:])
    spec[0] = 0.0
    y = np.fft.irfft(spec, n)
    y /= np.max(np.abs(y)) + 1e-9
    for hz in (110.0, 220.0, 440.0, 880.0, 1760.0):
        y += 0.12 * np.sin(2 * np.pi * hz * t)
    y = y / (np.sqrt(np.mean(y**2)) + 1e-9) * 10 ** (rms_db / 20)
    return np.stack([y, y]).astype(np.float32)


# --------------------------------------------------------------------------- #
# 1) EQ — 제로 위상(linear) vs 아날로그(analog) 실측 ±0.2 dB
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "label,freq,band,expected",
    [
        # 로우셸프는 컷오프(120Hz) 아래 40Hz 에서 설정값(+4 dB)에 닿는다
        ("저역(로우셸프 120Hz +4dB, 40Hz 실측)", 40.0, {"type": "low_shelf", "freq": 120.0, "gain_db": 4.0, "q": 0.7}, 4.0),
        ("400Hz 피크 -3dB", 400.0, {"type": "peak", "freq": 400.0, "gain_db": -3.0, "q": 1.0}, -3.0),
        ("1kHz 피크 +3dB", 1000.0, {"type": "peak", "freq": 1000.0, "gain_db": 3.0, "q": 1.0}, 3.0),
        ("2.5kHz 피크 -3dB", 2500.0, {"type": "peak", "freq": 2500.0, "gain_db": -3.0, "q": 0.9}, -3.0),
        ("6.3kHz 피크 +3dB", 6300.0, {"type": "peak", "freq": 6300.0, "gain_db": 3.0, "q": 1.2}, 3.0),
        # 하이셸프는 컷오프(12kHz)에서 설정값의 절반(+2 dB)이 공칭 응답이다
        ("12kHz 하이셸프 +4dB(12kHz 실측)", 12000.0, {"type": "high_shelf", "freq": 12000.0, "gain_db": 4.0, "q": 0.7}, 2.0),
        ("12kHz 피크 -3dB", 12000.0, {"type": "peak", "freq": 12000.0, "gain_db": -3.0, "q": 1.0}, -3.0),
    ],
)
def test_eq_linear_matches_analog_within_0_2db(label, freq, band, expected):
    lin = _tone_gain_db(freq, band, "linear")
    ana = _tone_gain_db(freq, band, "analog")
    # linear(제로 위상)와 analog(최소 위상) 실측이 ±0.2 dB 이내로 같아야 한다
    assert abs(lin - ana) <= 0.2, f"{label}: linear={lin:+.3f} analog={ana:+.3f}"
    # 설정값(또는 셸프 공칭 응답)과 실측이 ±0.2 dB 이내 — 이전엔 linear 가 2배(-3 → -6 dB)로 적용됐다
    assert abs(lin - expected) <= 0.2, f"{label}: 기대 {expected:+.1f} linear={lin:+.3f}"
    assert abs(ana - expected) <= 0.2, f"{label}: 기대 {expected:+.1f} analog={ana:+.3f}"


def test_eq_multiple_bands_linear_no_double_gain():
    """6밴드 기본 EQ(프리셋과 같은 구성)를 한 번에 걸어도 각 밴드가 설정값대로 적용된다."""
    bands = [
        {"type": "peak", "freq": 400.0, "gain_db": -1.5, "q": 1.0},
        {"type": "peak", "freq": 2500.0, "gain_db": 1.5, "q": 0.9},
        {"type": "peak", "freq": 6500.0, "gain_db": -1.5, "q": 1.2},
    ]
    x = _tone(400.0, seconds=2.0)
    i = int(0.5 * SR)
    y = dsp.apply_eq(x, SR, bands, "linear")
    rms = lambda a: float(np.sqrt(np.mean(np.asarray(a[i:], dtype=np.float64) ** 2)))
    # 400Hz 밴드는 다른 밴드(2.5k·6.5k)의 영향이 거의 없어 -1.5 dB 그대로여야 한다
    gain = 20 * np.log10(rms(y)) - 20 * np.log10(rms(x))
    assert gain == pytest.approx(-1.5, abs=0.2), gain


def test_high_pass_zero_phase_doubles_slope_2nd_to_4th_order():
    """high_pass 는 게인이 아니라 차단 필터 — zero-phase(2회 적용)로 경사가 2차→4차(-12→-24 dB/oct)가 된다(의도)."""
    hp = {"type": "high_pass", "freq": 30.0, "gain_db": 0.0, "q": 0.707}
    # 컷오프 아래 7.5Hz·15Hz 두 점의 감쇠 차이 = 1옥타브 경사
    for mode, lo, hi in (("analog", 9.5, 13.5), ("linear", 21.0, 26.0)):
        g7 = _tone_gain_db(7.5, hp, mode)
        g15 = _tone_gain_db(15.0, hp, mode)
        slope = g15 - g7  # 15Hz → 7.5Hz 한 옥타브 더 내려가며 추가로 깎이는 양(+)의 dB
        assert lo <= slope <= hi, f"{mode}: 1옥타브 경사 {slope:.2f} dB/oct"
    # linear 가 analog 보다 최소 9 dB/oct 더 가파르다(4차 제로 위상)
    lin_slope = _tone_gain_db(15.0, hp, "linear") - _tone_gain_db(7.5, hp, "linear")
    ana_slope = _tone_gain_db(15.0, hp, "analog") - _tone_gain_db(7.5, hp, "analog")
    assert lin_slope - ana_slope >= 9.0


def test_adaptive_cleanup_no_double_compensation():
    """enhancements 의 임시 0.5 보정 제거 후 — 요청 감쇄(-2.5 dB)가 정확히 6300Hz 피크에 적용된다."""
    n = SR * 2
    t = np.arange(n) / SR
    mono = (0.1 * np.sin(2 * np.pi * 6300 * t) + 0.001 * np.random.default_rng(1).standard_normal(n)).astype(np.float32)
    x = np.stack([mono, mono])
    y, rep = enhancements.apply_adaptive_cleanup(x, SR, enabled=True)
    assert rep["deharsh_db"] == pytest.approx(-2.5, abs=0.01)

    i = int(0.5 * SR)

    def band_db(a: np.ndarray) -> float:
        m = a.mean(axis=0)[i:]
        s = np.abs(np.fft.rfft(m)) ** 2
        f = np.fft.rfftfreq(m.size, 1.0 / SR)
        return float(10 * np.log10(max(float(s[(f > 6100) & (f < 6500)].sum()), 1e-18)))

    cut = band_db(y) - band_db(x)
    # 이중 보정이 남아 있으면 -1.25 dB 로 밀린다 — 정확히 -2.5 dB 근처여야 한다
    assert cut == pytest.approx(-2.5, abs=0.2), cut


# --------------------------------------------------------------------------- #
# 2) 2스템 MR — 모노(킥·베이스) 보존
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


def test_quick_pro_mr_excludes_vocal_stem_without_center_cancel():
    """보컬만 뮤트하면 center_cancel 없이 반주(instrumental) 스템 그대로 — 모노 합이 0이 되지 않는다."""
    n = SR * 2
    t = np.arange(n) / SR
    # 가운데 정위 보컬(1kHz) — center_cancel 이면 통째로 사라지는 성분
    vocal = np.stack([0.3 * np.sin(2 * np.pi * 1000 * t)] * 2).astype(np.float32)
    # 반주: 가운데 정위 킥(60Hz) + 베이스(110Hz) + 사이드 성분(고역)
    kick = 0.4 * np.sin(2 * np.pi * 60 * t)
    bass = 0.25 * np.sin(2 * np.pi * 110 * t)
    side = 0.15 * np.sin(2 * np.pi * 5000 * t)
    inst = np.stack([kick + bass + side, kick + bass - side]).astype(np.float32)

    report: dict = {"mode": "quick_pro", "applied": {}}
    y = pipeline._quick_chain(vocal, inst, SR, _mr_params(), report)

    # 1) center_cancel 미사용 · instrumental 스템 출력으로 기록
    assert report["applied"]["vocal_cancel"] == "instrumental-stem"

    # 2) 모노(L+R)/2 가 살아 있어야 한다 — center_cancel 이면 (L+R)=0 이 된다
    mono = (y[0] + y[1]) * 0.5
    rms = float(np.sqrt(np.mean(mono.astype(np.float64) ** 2)))
    assert rms > 0.05, f"모노 신호가 사라졌습니다: rms={rms}"

    # 3) 보컬(1kHz)은 빠지고 반주 저역(60·110Hz)이 남았는지 스펙트럼으로 확인
    spec = np.abs(np.fft.rfft(y.mean(axis=0)[int(0.2 * SR) :])) ** 2
    f = np.fft.rfftfreq(y.shape[-1] - int(0.2 * SR), 1.0 / SR)

    def band(fr: float) -> float:
        return float(spec[(f > fr - 15) & (f < fr + 15)].sum())

    assert band(60) > band(1000) * 20.0
    assert band(110) > band(1000) * 10.0

    # 4) 대조군: 보컬 입력이 0이어도 같은 반주가 나와야 한다(보컬 미혼입)
    report2: dict = {"mode": "quick_pro", "applied": {}}
    y2 = pipeline._quick_chain(np.zeros_like(vocal), inst, SR, _mr_params(), report2)
    np.testing.assert_allclose(y, y2, atol=1e-5)


def test_quick_pro_mr_center_cancel_only_as_warned_fallback():
    """반주 스템이 비어 있을 때만 center_cancel 폴백 + 경고를 남긴다(모노 상쇄 결과 확인)."""
    n = SR
    t = np.arange(n) / SR
    vocal = np.stack([0.3 * np.sin(2 * np.pi * 1000 * t)] * 2).astype(np.float32)
    inst = np.zeros((2, n), dtype=np.float32)
    report: dict = {"mode": "quick_pro", "applied": {}}
    y = pipeline._quick_chain(vocal, inst, SR, _mr_params(), report)
    assert report["applied"]["vocal_cancel"] == "center-cancel"
    assert report["applied"].get("warnings"), "폴백 경고가 없습니다"
    assert any("중앙 위상 상쇄" in w for w in report["applied"]["warnings"])
    # center_cancel 은 가운데 성분(보컬)을 L-R 차로 상쇄 — 모노 합이 0 임을 문서화
    mono = (y[0] + y[1]) * 0.5
    assert float(np.max(np.abs(mono))) < 1e-6
    # center_cancel 자체도 같은 특성을 가진다
    cancelled = separator.center_cancel(vocal)
    assert float(np.max(np.abs((cancelled[0] + cancelled[1]) * 0.5))) < 1e-6


# --------------------------------------------------------------------------- #
# 5) 음질 검증 안전장치
# --------------------------------------------------------------------------- #
def _burst_high_crest(seconds: float = 2.5) -> np.ndarray:
    """짧은 고에너지 버스트 위주의 고크레스트 신호 — 강한 음압 목표에서 과도한 리미팅을 유발한다."""
    n = int(SR * seconds)
    t = np.arange(n) / SR
    rng = np.random.default_rng(3)
    env = np.zeros(n)
    for k in range(0, n, int(SR * 0.5)):
        env[k : k + int(SR * 0.03)] = 1.0
    high = np.sin(2 * np.pi * 120 * t) * env + 0.02 * rng.standard_normal(n)
    high = high / (np.sqrt(np.mean(high**2)) + 1e-9) * 10 ** (-26 / 20)
    return np.stack([high, high]).astype(np.float32)


def test_quality_check_flags_lufs_tp_and_limiting():
    ok = pipeline._quality_check(-14.0, -1.1, 0.5, -14.0, -1.0)
    assert ok["passed"] is True
    miss = pipeline._quality_check(-16.5, -1.1, 0.5, -14.0, -1.0)
    assert miss["passed"] is False and miss["lufs_ok"] is False
    tp = pipeline._quality_check(-14.0, -0.3, 0.5, -14.0, -1.0)
    assert tp["passed"] is False and tp["true_peak_ok"] is False
    heavy = pipeline._quality_check(-14.0, -1.1, 4.5, -14.0, -1.0)
    assert heavy["passed"] is False and heavy["limiting_ok"] is False
    # 무음·초단편(측정 불가)은 LUFS 미달로 실패시키지 않는다
    unmeas = pipeline._quality_check(None, -1.1, 0.0, -14.0, -1.0, unmeasurable=True)
    assert unmeas["passed"] is True


def test_pipeline_auto_retries_once_with_adjusted_target_and_warns(tmp_path):
    """목표가 불가능하게 강한 곡 — 1회 자동 재처리(목표 -1.5 dB, 더 부드러운 리미터) 후 통과 + 경고."""
    x = _burst_high_crest()
    path = _write_wav(tmp_path, "burst.wav", x)
    res = pipeline.render(
        {
            "mode": "simple",
            "params": {
                "genre": "그 외",
                "target_lufs": -14.0,
                "true_peak_dbtp": -1.0,
                "dynamic_breathing": False,
                "adaptive_cleanup": False,
            },
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": path},
        str(tmp_path),
    )
    q = res.report["quality"]
    assert q["passed"] is True
    assert q["retries"] == 1 and q["retry_adjusted"] is True
    assert q["requested_target_lufs"] == pytest.approx(-14.0)
    assert abs(q["effective_target_lufs"] - (-14.0)) <= pipeline.RETRY_TARGET_MAX_SHIFT_DB + 1e-6
    assert q["limiting_db"] <= pipeline.MAX_LIMITING_DB
    assert any("자동 재처리" in w for w in res.report["warnings"])
    verify = pipeline.verify_output(res.path, q["effective_target_lufs"], -1.0)
    assert verify["lufs_ok"] is True and verify["true_peak_ok"] is True


def test_pipeline_final_quality_failure_raises_with_korean_message(tmp_path):
    """재처리 1회 후에도 과도한 리미팅이면 거짓 성공 대신 QualityVerificationError + 한국어 안내."""
    x = _burst_high_crest()
    path = _write_wav(tmp_path, "burst_hot.wav", x)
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
    assert exc.detail["passed"] is False and exc.detail["retries"] == 1
    assert exc.detail["limiting_ok"] is False
    assert not os.path.exists(os.path.join(str(tmp_path), "master.wav"))


def test_key_shift_and_reference_failure_are_surfaced_as_warnings(tmp_path, monkeypatch):
    x = _pink_like(seconds=2.0)
    path = _write_wav(tmp_path, "warn.wav", x)
    # 키 조절 엔진이 없는 상황을 흉내낸다(적용 실패 → 원음 유지)
    monkeypatch.setattr(pipeline, "pitch_shift", lambda arr, sr, semitones: (arr, False, "none"))
    res = pipeline.render(
        {
            "mode": "simple",
            "params": {
                "genre": "발라드",
                "key_shift": 1.0,
                "match_strength": 0.7,
                "target_lufs": -14.0,
                "true_peak_dbtp": -1.0,
                "dynamic_breathing": False,
                "adaptive_cleanup": False,
            },
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": path},
        str(tmp_path),
        reference_path=str(tmp_path / "missing_reference.wav"),
    )
    applied = res.report["applied"]
    assert applied["key_shift_applied"] is False
    assert applied["pitch_engine"] == "fallback"
    assert "키 조절" in applied["key_shift_warning"]
    assert applied["reference_match"]["enabled"] is False
    assert "error" in applied["reference_match"]
    warnings = res.report["warnings"]
    assert any("키 조절" in w and "적용하지 못했습니다" in w for w in warnings)
    assert any("레퍼런스 곡 매칭에 실패" in w for w in warnings)


def test_health_reports_stage1_capabilities():
    from fastapi.testclient import TestClient

    body = TestClient(main.app).get("/health").json()
    for tag in ("eq-linear-halfgain-v1", "quick-mr-instrumental-v1", "quality-verify-retry-v1"):
        assert tag in body["upgrades"], tag
    assert body["quality_gate"] == "lufs-tp-limiting-retry-v1"


def test_run_job_verification_failure_sends_failed_callback_with_code_and_refund(tmp_path, monkeypatch):
    """최종 검증 실패 시 서버는 failed 콜백 + 명확한 오류 코드·한국어 메시지 + 이용 횟수 복구(환불)를 남긴다."""
    x = _pink_like(seconds=1.0)
    path = _write_wav(tmp_path, "input.wav", x)
    sent: list[dict] = []
    monkeypatch.setattr(main, "post_callback", lambda url, payload: sent.append(payload))
    monkeypatch.setattr(main, "ALLOW_FILE_URLS", True)

    def fake_render(request, input_paths, workdir, progress=None, reference_path=None, **_kw):
        raise pipeline.QualityVerificationError(
            "음질 검증(LUFS·트루피크·리미팅)을 통과하지 못해 마스터링을 완성하지 못했습니다 — 과도한 리미팅. 이용 횟수는 차감되지 않았습니다.",
            detail={"passed": False, "limiting_db": 9.9},
        )

    monkeypatch.setattr(main, "render", fake_render)
    req = main.ProcessRequest(
        job_id="11111111-2222-3333-4444-888888888888",
        mode="simple",
        inputs=[{"url": f"file://{path}", "kind": "master"}],
        params={"genre": "발라드"},
        output={"sample_rate": SR, "bit_depth": 24},
        callback_url=None,
    )
    main.run_job(req)
    done = [p for p in sent if p.get("status") in ("succeeded", "failed")]
    assert done, "완료 콜백이 없습니다"
    final = done[-1]
    assert final["status"] == "failed"
    assert final["error_code"] == "AUDIO_VERIFY_FAILED"
    assert final["error"].startswith("[AUDIO_VERIFY_FAILED]")
    assert "음질 검증" in final["error"] and "이용 횟수는 차감되지 않았습니다" in final["error"]
    assert final["report"]["error_code"] == "AUDIO_VERIFY_FAILED"
    assert final["report"]["quota_refund"]["refunded"] is True
