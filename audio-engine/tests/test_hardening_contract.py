"""
2027-01-02 회귀 방지 하드닝 — 계약 시험(의존성 버전 고정 · /health 진단 · 패밀리 앱 호환).

  1) requirements.txt · modal_app.py · Dockerfile 의 패키지 버전이 모두 정확히 고정(==)되어 있고
     서로 같은지 — 느슨한 표기(>=, ~=, 미고정)가 새로 들어오면 즉시 실패
  2) /health — 엔진 이름·버전·커밋과 안전 플래그(bool)를 노출하되 키·시크릿 값은 절대 노출하지 않는다
  3) 패밀리 앱(AI MIX MASTERING) 호환 — gpu-params 가 만드는 워커 요청 모양을 그대로 받아들이고,
     callback_url 이 없는 호출은 strict_quality=False 로 처리해 결과를 반드시 올린다

실행: cd audio-engine && python -m pytest tests/test_hardening_contract.py -q
"""
from __future__ import annotations

import inspect
import json
import os
import re
import sys

import numpy as np
import pytest
import soundfile as sf

ENGINE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ENGINE_DIR)

import main  # noqa: E402
import pipeline  # noqa: E402
import version as engine_version  # noqa: E402

SR = 48000
FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "aimm_worker_payloads.json")


def _read(name: str) -> str:
    with open(os.path.join(ENGINE_DIR, name), encoding="utf-8") as fh:
        return fh.read()


# --------------------------------------------------------------------------- #
# 1) 의존성 버전 고정 · 삼중 일치 (requirements.txt ↔ modal_app.py ↔ Dockerfile)
# --------------------------------------------------------------------------- #
PIN_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*(?:\[[a-z0-9,_-]+\])?==[0-9][0-9A-Za-z.+!-]*$")


def _parse_requirements() -> dict[str, str]:
    pins: dict[str, str] = {}
    for raw in _read("requirements.txt").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        pins[line.lower()] = line
    return pins


def _parse_modal_pins() -> dict[str, str]:
    src = _read("modal_app.py")
    block = re.search(r"\.pip_install\((.*?)\)", src, re.S)
    assert block, "modal_app.py 에 pip_install 블록이 없습니다"
    pins: dict[str, str] = {}
    for spec in re.findall(r'"([^"]+)"', block.group(1)):
        pins[spec.lower()] = spec
    return pins


def test_requirements_all_exact_pins():
    pins = _parse_requirements()
    assert len(pins) >= 10
    for spec in pins.values():
        assert "==" in spec, f"버전 미고정: {spec}"
        assert PIN_RE.match(spec), f"느슨한 버전 표기: {spec}"
    for name in ("fastapi", "pydantic", "numpy", "scipy", "soundfile", "pedalboard", "pyrubberband", "demucs", "torch", "torchaudio"):
        assert any(k.startswith(name + "==") or k.startswith(name + "[") for k in pins), f"핵심 패키지 누락: {name}"


def test_modal_app_pins_exact_and_match_requirements():
    req = _parse_requirements()
    modal_pins = _parse_modal_pins()
    for spec in modal_pins.values():
        assert PIN_RE.match(spec), f"modal_app.py 느슨한 버전 표기: {spec}"
    assert modal_pins == req, (
        "modal_app.py 와 requirements.txt 의 고정 버전이 다릅니다: "
        f"modal 에만 {sorted(set(modal_pins) - set(req))}, requirements 에만 {sorted(set(req) - set(modal_pins))}"
    )


def test_dockerfile_torch_pins_match_requirements():
    dockerfile = _read("Dockerfile")
    req = _parse_requirements()
    assert "pip install -r requirements.txt" in dockerfile
    for pkg in ("torch", "torchaudio"):
        want = next(v for k, v in req.items() if k.startswith(pkg + "=="))
        found = set(re.findall(rf"{pkg}==([0-9][0-9A-Za-z.+!-]*)", dockerfile))
        assert found == {want.split("==", 1)[1]}, f"Dockerfile {pkg} 핀 {found} != requirements {want}"
    assert not re.search(r"(torch|torchaudio|demucs|numpy|scipy|fastapi|pydantic|httpx)\s*>=", dockerfile)


# --------------------------------------------------------------------------- #
# 2) 버전 단일 출처 · /health 진단 · 비밀값 비노출
# --------------------------------------------------------------------------- #
def test_version_single_source():
    assert engine_version.ENGINE_NAME == "kaim-audio-engine"
    assert re.fullmatch(r"\d+\.\d+\.\d+", engine_version.ENGINE_VERSION)
    assert main.APP_VERSION == engine_version.ENGINE_VERSION
    assert engine_version.engine_label() == f"kaim-audio-engine {engine_version.ENGINE_VERSION}"
    # pipeline 의 engine 문자열도 같은 단일 출처를 쓴다
    src = _read("pipeline.py")
    assert "from version import engine_label" in src
    assert '"engine": engine_label()' in src


def _health() -> dict:
    from fastapi.testclient import TestClient

    res = TestClient(main.app).get("/health")
    assert res.status_code == 200
    return res.json()


def test_health_reports_engine_version_commit_and_safety_flags(monkeypatch):
    monkeypatch.setattr(main, "ENGINE_COMMIT", "abc1234")
    monkeypatch.setattr(main, "ENGINE_API_KEY", "k" * 16)
    monkeypatch.setattr(main, "CALLBACK_SECRET", "s" * 16)
    body = _health()

    assert body["ok"] is True
    assert body["version"] == engine_version.ENGINE_VERSION
    assert body["engine"] == {
        "name": "kaim-audio-engine",
        "version": engine_version.ENGINE_VERSION,
        "commit": "abc1234",
    }
    safety = body["safety"]
    assert safety["api_key_required"] is True
    assert safety["callback_signing"] is True
    assert safety["file_urls_allowed"] is False
    assert safety["strict_quality_default"] is True
    assert safety["verify_error_code"] == "AUDIO_VERIFY_FAILED"
    assert safety["quality_retries_max"] == pipeline.MAX_QUALITY_RETRIES == 1
    assert safety["max_limiting_db"] == pipeline.MAX_LIMITING_DB
    for key in ("run_sync", "render_spawner_configured", "download_hosts_locked", "callback_hosts_locked"):
        assert isinstance(safety[key], bool), key
    assert isinstance(body["gpu"], dict) and "available" in body["gpu"]


def test_health_never_exposes_secret_values(monkeypatch):
    api_key = "sk-engine-SUPER-SECRET-123456"
    cb_secret = "cb-SUPER-SECRET-abcdef"
    monkeypatch.setattr(main, "ENGINE_API_KEY", api_key)
    monkeypatch.setattr(main, "CALLBACK_SECRET", cb_secret)
    body = _health()
    dumped = json.dumps(body, ensure_ascii=False)
    assert api_key not in dumped
    assert cb_secret not in dumped
    # 안전 플래그 값은 bool/숫자/짧은 코드 문자열만 — 시크릿 문자열이 값으로 들어갈 자리가 없다
    for key, value in body["safety"].items():
        assert isinstance(value, (bool, int, float)) or (isinstance(value, str) and len(value) <= 32), key
    # 키가 비어 있으면 꺼짐(bool)으로 정직하게 표시된다
    monkeypatch.setattr(main, "ENGINE_API_KEY", "")
    monkeypatch.setattr(main, "CALLBACK_SECRET", "")
    body2 = _health()
    assert body2["safety"]["api_key_required"] is False
    assert body2["safety"]["callback_signing"] is False


# --------------------------------------------------------------------------- #
# 3) 패밀리 앱(AI MIX MASTERING) 호환 계약
# --------------------------------------------------------------------------- #
with open(FIXTURE, encoding="utf-8") as _fh:
    AIMM_PAYLOADS = json.load(_fh)


@pytest.mark.parametrize("case", ["preset", "settings", "standard"])
def test_aimm_worker_payload_is_accepted_by_engine_schema(case):
    worker = AIMM_PAYLOADS[case]
    assert worker["mode"] in ("simple", "master_pro")
    params = main.RenderParams(**worker["params"])
    assert params.quick_pro is None
    assert params.phase_mode in ("linear", "analog")
    assert params.reference_url is None and params.match_strength == 0.0
    # ai-mixmaster-web /api/dispatch 가 보내는 것과 같은 모양 (callback_url 없음 · master 입력 · presigned PUT)
    req = main.ProcessRequest(
        job_id="11111111-2222-3333-4444-555555555555",
        mode=worker["mode"],
        inputs=[{"url": "https://x.r2.cloudflarestorage.com/kaim-audio/in.wav?sig=1", "kind": "master"}],
        params=params.model_dump(),
        output={"sample_rate": 48000, "bit_depth": 24, "result_key": "ai-mixmaster/u/out.wav", "upload_url": "https://r2/put"},
        callback_url=None,
    )
    assert req.callback_url is None
    assert req.params.eq_bands, "EQ 밴드가 비어 있으면 안 된다"


def test_render_strict_quality_defaults_true():
    sig = inspect.signature(pipeline.render)
    assert sig.parameters["strict_quality"].default is True


def _write_tone(path: str, seconds: float = 1.0) -> str:
    n = int(SR * seconds)
    t = np.arange(n) / SR
    tone = (0.1 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    sf.write(path, np.stack([tone, tone]).T, SR, subtype="FLOAT")
    return path


def test_callbackless_aimm_call_is_non_strict_and_uploads_result(tmp_path, monkeypatch):
    """AI MIX MASTERING 처럼 callback_url 없이 부르면 strict_quality=False · 결과를 반드시 업로드한다."""
    src = _write_tone(str(tmp_path / "in.wav"))
    seen: dict = {}
    sent: list = []
    ups: list = []

    def fake_render(request, input_paths, workdir, progress=None, reference_path=None, **kw):
        seen["strict_quality"] = kw.get("strict_quality")
        out = _write_tone(os.path.join(workdir, "out.wav"))
        return pipeline.RenderResult(
            path=out,
            report={"quality": {"effective_target_lufs": -14.0, "unmeasurable": True}, "applied": {}},
        )

    monkeypatch.setattr(main, "render", fake_render)
    monkeypatch.setattr(main, "ALLOW_FILE_URLS", True)
    monkeypatch.setattr(main, "upload_result", lambda p, u: ups.append(u) or os.path.getsize(p))
    monkeypatch.setattr(main, "post_callback", lambda url, payload: sent.append(payload) if url else None)

    req = main.ProcessRequest(
        job_id="99999999-2222-3333-4444-555555555555",
        mode="master_pro",
        inputs=[{"url": f"file://{src}", "kind": "master"}],
        params=AIMM_PAYLOADS["settings"]["params"],
        output={"sample_rate": 48000, "bit_depth": 24, "result_key": "ai-mixmaster/u/out.wav", "upload_url": "https://r2/put"},
        callback_url=None,
    )
    main.run_job(req)

    assert seen["strict_quality"] is False
    assert ups == ["https://r2/put"]
    assert sent == []
