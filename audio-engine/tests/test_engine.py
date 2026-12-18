"""
audio-engine 검증 테스트.

  실행: cd audio-engine && python -m pytest tests -q
  (pytest 가 없으면: python -m pip install pytest)

검증 항목
  1) 레퍼런스 매칭(reference_match.py) 이 32밴드 톤 차이를 실제로 줄이는지
  2) 피치시프트가 rubberband(CLI 있음) / pedalboard(폴백) 로 정확히 갈라지는지
  3) /process 요청 스키마의 reference_url·match_strength·key_shift 가 파이프라인 끝까지 도달하는지
"""
from __future__ import annotations

import json
import os
import stat
import sys

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import dsp  # noqa: E402
import main  # noqa: E402
import pipeline  # noqa: E402
import reference_match  # noqa: E402

SR = 48000


# --------------------------------------------------------------------------- #
# 합성 신호 도우미
# --------------------------------------------------------------------------- #
def _synth(seed: int = 1, seconds: float = 6.0, tilt_db: float = 0.0, rms_db: float = -20.0) -> np.ndarray:
    """핑크 노이즈 + 배음 + 고역 틸트. (2, n) float32"""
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
    if tilt_db:
        spec = np.fft.rfft(y)
        y = np.fft.irfft(spec * np.where(freqs > 2000, 10 ** (tilt_db / 20), 1.0), n)
    y = y / (np.sqrt(np.mean(y**2)) + 1e-9) * 10 ** (rms_db / 20)
    return np.stack([y, y]).astype(np.float32)


def _write(path: str, x: np.ndarray) -> str:
    sf.write(path, x.T, SR, subtype="FLOAT")
    return path


@pytest.fixture()
def audio_files(tmp_path):
    mix = _write(str(tmp_path / "mix.wav"), _synth(seed=1, tilt_db=0.0, rms_db=-20))
    ref = _write(str(tmp_path / "reference.wav"), _synth(seed=2, tilt_db=+9.0, rms_db=-14))
    return mix, ref


# --------------------------------------------------------------------------- #
# 1) 레퍼런스 매칭
# --------------------------------------------------------------------------- #
def test_band_geometry_uses_32_log_bands():
    edges = reference_match.band_edges(SR)
    assert len(edges) == 32
    assert edges[0][0] == pytest.approx(reference_match.BAND_LO_HZ)
    assert edges[-1][1] == pytest.approx(reference_match.BAND_HI_HZ)
    centers = reference_match.band_centers(edges)
    assert np.all(np.diff(centers) > 0)


def test_reference_match_pulls_tilt_toward_reference(audio_files, tmp_path):
    mix_path, ref_path = audio_files
    mix, _ = sf.read(mix_path, always_2d=True, dtype="float32")
    mix = mix.T
    profile = reference_match.analyze_reference(ref_path, target_sr=SR)
    assert profile.lufs is not None
    assert profile.bands_db.size == 32
    # 밴드 커브는 평균 0 dB (음량이 아니라 밸런스만 담는다)
    assert float(np.mean(profile.bands_db)) == pytest.approx(0.0, abs=1e-9)

    out, report = reference_match.apply_reference_match(mix, SR, profile, strength=1.0)
    assert report["enabled"] is True
    assert out.shape == mix.shape
    assert report["tonal_distance_after_db"] < report["tonal_distance_before_db"] * 0.5
    assert max(abs(g) for g in report["band_gains_db"]) <= reference_match.MAX_BAND_GAIN_DB + 1e-6
    # 레퍼런스 RMS(-14dBFS) 쪽으로 올라와야 한다
    assert report["rms"]["after_trim_dbfs"] > report["rms"]["before_dbfs"]


def test_reference_match_strength_scales_and_zero_is_noop(audio_files):
    mix_path, ref_path = audio_files
    mix, _ = sf.read(mix_path, always_2d=True, dtype="float32")
    mix = mix.T
    profile = reference_match.analyze_reference(ref_path, target_sr=SR)

    _, off = reference_match.apply_reference_match(mix, SR, profile, strength=0.0)
    assert off["enabled"] is False

    _, half = reference_match.apply_reference_match(mix, SR, profile, strength=0.5)
    _, full = reference_match.apply_reference_match(mix, SR, profile, strength=1.0)
    assert half["tonal_distance_after_db"] > full["tonal_distance_after_db"]
    assert half["tonal_distance_after_db"] < half["tonal_distance_before_db"]


# --------------------------------------------------------------------------- #
# 2) 피치시프트 엔진 선택
# --------------------------------------------------------------------------- #
def _fake_rubberband(tmp_path, monkeypatch, help_text: str = "") -> str:
    """rubberband CLI 대역 — -h 면 help_text 를, 아니면 argv 기록 후 입력을 그대로 복사한다."""
    log = tmp_path / "argv.json"
    script = tmp_path / "rubberband"
    script.write_text(
        "#!/usr/bin/env python3\n"
        "import json, os, shutil, sys\n"
        "args = sys.argv[1:]\n"
        "if args and args[0] in ('-h', '--help'):\n"
        "    print(os.environ.get('FAKE_RB_HELP', ''))\n"
        "    sys.exit(0)\n"
        "json.dump(args, open(os.environ['FAKE_RB_LOG'], 'w'))\n"
        "shutil.copyfile(args[-2], args[-1])\n"
    )
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv("PATH", f"{tmp_path}{os.pathsep}{os.environ.get('PATH', '')}")
    monkeypatch.setenv("FAKE_RB_LOG", str(log))
    monkeypatch.setenv("FAKE_RB_HELP", help_text)
    monkeypatch.setattr(dsp, "_RB_FLAGS", None)  # 옵션 탐지 캐시 초기화
    return str(log)


RB3_HELP = """
  -p, --pitch SEMITONES   Raise pitch by X semitones
  -P, --precise           Aim for minimal time distortion
  -F, --formant           Enable formant preservation when pitch shifting
  -3, --fine              Use the R3 (finer) engine
"""

RB2_HELP = """
  -p, --pitch X           Raise pitch by X semitones
  -P, --precise           Aim for minimal time distortion
  -n, --crisp N           Crispness (N = 0,1,2,3,4,5)
"""


def test_pitch_shift_uses_rubberband_when_cli_present(tmp_path, monkeypatch):
    log_path = _fake_rubberband(tmp_path, monkeypatch, RB3_HELP)
    x = _synth(seconds=2.0)
    y, ok, engine = dsp.pitch_shift(x, SR, 1.5)

    assert ok is True
    assert engine == "rubberband"
    assert y.shape == x.shape
    argv = json.loads(open(log_path).read())
    assert "--pitch" in argv
    assert float(argv[argv.index("--pitch") + 1]) == pytest.approx(1.5)
    # 3.x CLI: 포먼트 보존 + R3 엔진을 실제로 넘긴다
    assert "--formant" in argv
    assert "--fine" in argv
    assert "--precise" in argv


def test_pitch_shift_rubberband_v2_skips_unsupported_flags(tmp_path, monkeypatch):
    """Ubuntu 22.04 기본 rubberband 2.0.0 — --formant/--fine 이 없다. 지원 플래그만 넘겨야 한다."""
    log_path = _fake_rubberband(tmp_path, monkeypatch, RB2_HELP)
    x = _synth(seconds=2.0)
    y, ok, engine = dsp.pitch_shift(x, SR, -2.0)

    assert ok is True and engine == "rubberband"
    assert y.shape == x.shape
    argv = json.loads(open(log_path).read())
    assert "--precise" in argv
    assert "--formant" not in argv
    assert "--fine" not in argv


def test_pitch_shift_falls_back_to_pedalboard_without_cli(tmp_path, monkeypatch):
    empty = tmp_path / "empty-bin"
    empty.mkdir()
    monkeypatch.setenv("PATH", str(empty))
    monkeypatch.setattr(dsp, "_RB_FLAGS", None)
    x = _synth(seconds=2.0)
    y, ok, engine = dsp.pitch_shift(x, SR, -2.0)

    assert ok is True
    assert engine == "pedalboard"
    assert y.shape == x.shape


def test_pitch_shift_zero_is_passthrough():
    x = _synth(seconds=1.0)
    y, ok, engine = dsp.pitch_shift(x, SR, 0.0)
    assert ok is True and engine == "none"
    assert np.array_equal(y, x)


# --------------------------------------------------------------------------- #
# 3) 파이프라인 · FastAPI 계약
# --------------------------------------------------------------------------- #
def test_pipeline_reports_reference_and_pitch_engine(audio_files, tmp_path):
    mix_path, ref_path = audio_files
    result = pipeline.render(
        {
            "mode": "simple",
            "params": {"genre": "발라드", "key_shift": 2.0, "match_strength": 0.7, "target_lufs": -14.0, "true_peak_dbtp": -1.0},
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": mix_path},
        str(tmp_path),
        reference_path=ref_path,
    )
    applied = result.report["applied"]
    assert applied["pitch_engine"] in ("rubberband", "fallback")
    assert applied["key_shift_applied"] is True
    assert applied["reference_match"]["enabled"] is True
    assert applied["reference_match"]["strength"] == pytest.approx(0.7)
    assert os.path.exists(result.path)
    verify = pipeline.verify_output(result.path, -14.0, -1.0)
    assert verify["true_peak_ok"] is True
    assert verify["lufs_ok"] is True


def test_process_endpoint_accepts_reference_url_and_key_shift(audio_files, monkeypatch):
    from fastapi.testclient import TestClient

    mix_path, ref_path = audio_files
    sent: list[dict] = []
    monkeypatch.setattr(main, "post_callback", lambda url, payload: sent.append(payload))
    monkeypatch.setattr(main, "RUN_SYNC", True)
    monkeypatch.setattr(main, "ALLOW_FILE_URLS", True)
    monkeypatch.setattr(main, "ENGINE_API_KEY", "")

    client = TestClient(main.app)
    body = {
        "job_id": "11111111-2222-3333-4444-555555555555",
        "mode": "simple",
        "inputs": [{"url": f"file://{mix_path}", "kind": "master"}],
        "params": {
            "genre": "K-POP",
            "key_shift": -1.5,
            "target_lufs": -14,
            "true_peak_dbtp": -1,
            "reference_url": f"file://{ref_path}",
            "match_strength": 0.8,
        },
        "output": {"sample_rate": SR, "bit_depth": 24},
        "callback_url": None,
    }
    res = client.post("/process", json=body)
    assert res.status_code == 202

    done = [p for p in sent if p.get("status") in ("succeeded", "failed")]
    assert done, "완료 콜백이 없습니다"
    final = done[-1]
    assert final["status"] == "succeeded", final.get("error")
    report = final["report"]
    assert report["applied"]["reference_match"]["enabled"] is True
    assert report["applied"]["key_shift"] == pytest.approx(-1.5)
    assert report["request"]["match_strength"] == pytest.approx(0.8)
    assert report["verify"]["true_peak_ok"] is True


def test_match_strength_bounds_rejected():
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        main.RenderParams(match_strength=1.5)


def test_health_reports_engines():
    from fastapi.testclient import TestClient

    res = TestClient(main.app).get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["pitch_engine"] in ("rubberband", "pedalboard", "none")
    assert body["reference_match"] == reference_match.ENGINE_NAME


# --------------------------------------------------------------------------- #
# 4) 트루피크 리미터 · 목표 음압(LUFS) 마감
# --------------------------------------------------------------------------- #
def test_limiter_limits_peaks_without_dropping_loudness():
    """천장 위로 8 dB 올린 고다이내믹 신호 — 리미터는 피크만 깎고 음압을 지켜야 한다.

    (이전 구현은 게인이 1로 남아 신호 전체를 정적 트림해 음압이 5~6 dB 날아갔다.)
    """
    x = _synth(seed=3, seconds=4.0, rms_db=-20.0)
    hot = (x * dsp.db_to_lin(8.0)).astype(np.float32)
    assert dsp.true_peak_db(hot, SR) > 0.0
    y, tp = dsp.limit_true_peak(hot, SR, ceiling_db=-1.0)
    assert tp <= -0.95
    assert dsp.true_peak_db(y, SR) <= -0.9
    # 피크만 깎였으므로 음압은 트림 전보다 거의 그대로여야 한다 (정적 트림이면 6 dB 이상 손실)
    lufs_in = dsp.integrated_lufs(hot, SR)
    lufs_out = dsp.integrated_lufs(y, SR)
    assert lufs_out > lufs_in - 2.0


def test_pipeline_reaches_low_target_lufs_with_true_peak_ceiling(tmp_path):
    """고다이내믹 신호를 -11 LUFS 로 — 목표 근접 + 트루피크 -1 dBTP 준수."""
    x = _synth(seed=5, seconds=6.0, rms_db=-22.0)
    path = _write(str(tmp_path / "quiet.wav"), x)
    result = pipeline.render(
        {
            "mode": "master_pro",
            "params": {
                "genre": "K-POP",
                "key_shift": 0,
                "target_lufs": -11.0,
                "true_peak_dbtp": -1.0,
                "eq_bands": [],
                "multiband": {"low": 2.75, "mid": 3.25, "high": 2.25},
                "stems": [],
                "add_instruments": [],
                "phase_mode": "linear",
            },
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": path},
        str(tmp_path),
    )
    applied = result.report["applied"]
    achieved = applied["lufs_normalize"]["achieved"]
    assert abs(achieved - (-11.0)) <= 0.5, achieved
    assert applied["true_peak_limiter"]["measured_dbtp"] <= -0.95
    verify = pipeline.verify_output(result.path, -11.0, -1.0)
    assert verify["lufs_ok"] is True and verify["true_peak_ok"] is True


def test_pipeline_does_not_raise_already_loud_song(tmp_path):
    """이미 목표보다 큰 곡은 목표 위로 올리지 않는다 (리미팅/증폭 없이 게인만)."""
    x = _synth(seed=7, seconds=5.0, rms_db=-12.0)
    path = _write(str(tmp_path / "loud.wav"), x)
    result = pipeline.render(
        {
            "mode": "simple",
            "params": {"genre": "K-POP", "key_shift": 0, "target_lufs": -14.0, "true_peak_dbtp": -1.0},
            "output": {"sample_rate": SR, "bit_depth": 24},
        },
        {"master": path},
        str(tmp_path),
    )
    applied = result.report["applied"]
    assert applied["lufs_normalize"]["achieved"] <= -14.0 + 0.15
    assert applied["lufs_normalize"]["gain_db"] <= 0.0
    assert applied["true_peak_limiter"]["measured_dbtp"] <= -0.95

