"""1단계 후속 — 콜백 없는 호출자(AI MIX MASTERING)의 결과 보장 · 빠른 믹싱의 적용 불가 제거 요청 안내."""
import os
import sys

import numpy as np
import pytest
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main  # noqa: E402
import pipeline  # noqa: E402
from test_stage1_fixes import SR, _burst_high_crest, _mr_params  # noqa: E402


@pytest.mark.parametrize("callback,uploaded,status", [(None, True, None), ("https://k-aimusic.vercel.app/cb", False, "failed")])
def test_verify_failure_never_leaves_caller_without_an_answer(tmp_path, monkeypatch, callback, uploaded, status):
    path = str(tmp_path / "hot.wav")
    sf.write(path, _burst_high_crest().T, SR, subtype="FLOAT")
    ups, sent = [], []
    monkeypatch.setattr(main, "ALLOW_FILE_URLS", True)
    monkeypatch.setattr(main, "upload_result", lambda p, u: ups.append(u) or os.path.getsize(p))
    monkeypatch.setattr(main, "post_callback", lambda url, payload: sent.append(payload) if url else None)
    main.run_job(
        main.ProcessRequest(
            job_id="11111111-2222",
            mode="simple",
            inputs=[{"url": f"file://{path}", "kind": "master"}],
            params={"target_lufs": -9.5, "dynamic_breathing": False, "adaptive_cleanup": False},
            output={"upload_url": "https://r2/x", "result_key": "k"},
            callback_url=callback,
        )
    )
    assert bool(ups) is uploaded
    assert (sent[-1]["status"] if sent else None) == status


@pytest.mark.parametrize("name", ["drums", "bass", "guitar"])
def test_quick_pro_warns_when_instrument_mute_cannot_be_applied(name):
    t = np.arange(SR) / SR
    v = np.stack([0.2 * np.sin(2 * np.pi * 1000 * t)] * 2).astype(np.float32)
    i = np.stack([0.3 * np.sin(2 * np.pi * 60 * t)] * 2).astype(np.float32)
    report: dict = {"applied": {}}
    pipeline._quick_chain(v, i, SR, {**_mr_params(), "stems": [{"name": name, "muted": True}]}, report)
    assert any("6스템" in w for w in report["applied"]["warnings"])
