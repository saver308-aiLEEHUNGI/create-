"""
스템 분리 — Demucs htdemucs_6s (GPU) 우선, 없으면 밴드 스플릿 대체 모드.

반환하는 6스템 이름은 UI/DB와 동일하다:
  vocals, chorus, drums, bass, guitar, keys

· demucs 모드      : htdemucs_6s 의 (vocals, drums, bass, guitar, piano, other) →
                     keys←piano, chorus←other 로 매핑
· band-split 모드  : 저역부터 6개 상보 밴드로 나눠 합이 원본과 같게 만든다.
                     악기 분리는 아니므로 리포트에 separation 값을 남겨 UI/운영에서 구분한다.
"""
from __future__ import annotations

import os
import tempfile
import threading

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

from dsp import ensure_stereo, resample_audio

STEM_ORDER = ("vocals", "chorus", "drums", "bass", "guitar", "keys")

_separator = None
_separator_lock = threading.Lock()


def _device() -> str:
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except ImportError:
        return "cpu"


def _get_separator(prefer: str = "auto"):
    """demucs.api.Separator 를 지연 로딩 (모델은 프로세스당 1회)."""
    global _separator
    if prefer == "bandsplit":
        return None
    with _separator_lock:
        if _separator is not None:
            return _separator
        try:
            from demucs.api import Separator  # type: ignore

            _separator = Separator(model="htdemucs_6s", device=_device(), progress=False)
            return _separator
        except Exception:
            return None


def separate_six_stems(x: np.ndarray, sr: int, prefer: str = "auto") -> tuple[dict[str, np.ndarray], str]:
    audio = ensure_stereo(x)
    sep = _get_separator(prefer) if prefer in ("auto", "demucs") else None

    if sep is not None:
        try:
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                sf.write(tmp.name, audio.T, sr, subtype="FLOAT")
                path = tmp.name
            try:
                _origin, separated = sep.separate_audio_file(path)
            finally:
                os.unlink(path)

            stems: dict[str, np.ndarray] = {}
            mapping = {"vocals": "vocals", "drums": "drums", "bass": "bass", "guitar": "guitar", "piano": "keys", "other": "chorus"}
            for demucs_name, our_name in mapping.items():
                tensor = separated.get(demucs_name)
                if tensor is None:
                    stems[our_name] = np.zeros_like(audio)
                    continue
                arr = tensor.detach().cpu().numpy() if hasattr(tensor, "detach") else np.asarray(tensor)
                arr = ensure_stereo(arr)
                if arr.shape[-1] != audio.shape[-1] or True:
                    # demucs 는 44.1kHz 고정 → 요청 샘플레이트로 리샘플
                    arr = resample_audio(arr, 44100, sr)
                stems[our_name] = _fit_length(arr, audio.shape[-1])
            return stems, "demucs-htdemucs-6s"
        except Exception:
            # 모델 다운로드 실패·메모리 부족 등 → 대체 모드
            pass

    return band_split_stems(audio, sr), "band-split"


def band_split_stems(x: np.ndarray, sr: int) -> dict[str, np.ndarray]:
    """상보 밴드 6개 (합 = 원본). 악기 분리가 아닌 스펙트럴 대체 모드."""
    audio = ensure_stereo(x)

    def lp(fc: float) -> np.ndarray:
        sos = butter(4, min(fc, sr / 2 * 0.95) / (sr / 2), btype="low", output="sos")
        return sosfiltfilt(sos, audio, axis=-1).astype(np.float32)

    b120, b400, b1500, b5000, b9000 = lp(120), lp(400), lp(1500), lp(5000), lp(9000)
    return {
        "bass": b120,
        "drums": b400 - b120,
        "guitar": b1500 - b400,
        "keys": b5000 - b1500,
        "vocals": b9000 - b5000,
        "chorus": audio - b9000,
    }


def _fit_length(x: np.ndarray, n: int) -> np.ndarray:
    if x.shape[-1] == n:
        return x.astype(np.float32)
    if x.shape[-1] > n:
        return x[..., :n].astype(np.float32)
    pad = n - x.shape[-1]
    return np.pad(x, ((0, 0), (0, pad))).astype(np.float32)


def center_cancel(x: np.ndarray) -> np.ndarray:
    """
    보컬 제거(MR) — 정위가 가운데인 보컬을 L-R 차 신호로 상쇄.
    완전 분리는 아니지만 즉시 동작하는 전통적 카라오케 기법.
    """
    audio = ensure_stereo(x)
    if audio.shape[0] < 2:
        return audio
    side = (audio[0] - audio[1]) * 0.5
    return np.stack([side, -side]).astype(np.float32)
