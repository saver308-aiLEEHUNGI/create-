"""
스템 분리 — Demucs htdemucs_6s (GPU/CPU).

반환하는 6스템 이름은 내부 키/DB와 동일하다(화면 표기는 다름):
  vocals, chorus, drums, bass, guitar, keys

· demucs 4.0.1 에는 demucs.api 모듈이 없다 → demucs.pretrained.get_model("htdemucs_6s") +
  demucs.apply.apply_model 로 직접 실행한다 (모델 입력 정규화도 demucs Separator 와 같게).
  htdemucs_6s 의 (drums, bass, other, vocals, guitar, piano) → keys←piano, chorus←other.
  주의: 모델의 `other` 는 코러스·화음 전용 분리가 아니라 기타 악기·신스·코러스 등 나머지 소리이고,
  `vocals` 에도 리드와 화음이 섞일 수 있다. 내부 키 `chorus` 는 기존 호환용 이름일 뿐이며,
  화면에는 정직하게 `보컬(리드·화음 포함)` / `기타 악기·신스·코러스 등` 으로 표시한다
  (frontend/src/lib/studio-params.ts STEM_LABELS).
· 분리에 실패하면 조용히 다른 방식으로 바꾸지 않고 예외를 그대로 올려 작업을 실패 처리한다.
  (리포트 applied.separation = "demucs")
· band_split_stems 는 악기 분리가 아닌 테스트·로컬 개발용 대체 모드(prefer="bandsplit")로만 남긴다.
"""
from __future__ import annotations

import os
import threading

import numpy as np
from scipy.signal import butter, sosfiltfilt

from dsp import ensure_stereo, resample_audio

STEM_ORDER = ("vocals", "chorus", "drums", "bass", "guitar", "keys")

# htdemucs_6s source 이름 → 우리 스템 이름
_DEMUCS_TO_OURS = {
    "vocals": "vocals",
    "drums": "drums",
    "bass": "bass",
    "guitar": "guitar",
    "piano": "keys",
    "other": "chorus",
}

_model = None
_model_device: str | None = None
_model_lock = threading.Lock()


def _device() -> str:
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except ImportError:
        return "cpu"


def _get_model():
    """htdemucs_6s 모델을 지연 로딩 (프로세스당 1회). 로딩 실패는 예외로 올린다."""
    global _model, _model_device
    if _model is not None:
        return _model, _model_device
    with _model_lock:
        if _model is not None:
            return _model, _model_device
        try:
            from demucs.pretrained import get_model  # type: ignore
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"demucs.pretrained 를 불러올 수 없습니다: {type(exc).__name__}: {exc}") from exc
        model = get_model("htdemucs_6s")
        device = _device()
        model.eval()
        model.to(device)
        _model = model
        _model_device = device
        return _model, _model_device


def separate_six_stems(x: np.ndarray, sr: int, prefer: str = "auto") -> tuple[dict[str, np.ndarray], str]:
    """
    x: (channels, samples) float
    반환: (stems dict, separation label). 정상 분리 label 은 "demucs".
    prefer == "bandsplit" 일 때만 테스트용 밴드 스플릿을 쓴다.
    """
    audio = ensure_stereo(x)

    if prefer == "bandsplit":
        return band_split_stems(audio, sr), "band-split"

    import torch  # torch 는 demucs 와 함께 설치된다 (없으면 예외 → 작업 실패)

    from demucs.apply import apply_model  # type: ignore

    model, device = _get_model()
    model_sr = int(getattr(model, "samplerate", 44100))
    model_channels = int(getattr(model, "audio_channels", 2))

    work = audio
    if sr != model_sr:
        work = resample_audio(work, sr, model_sr)
    work = ensure_stereo(work)
    if work.shape[0] != model_channels:
        work = work[:model_channels] if work.shape[0] > model_channels else np.vstack([work] * model_channels)

    wav = torch.from_numpy(np.ascontiguousarray(work)).float()
    if device:
        wav = wav.to(device)

    # demucs Separator 와 같은 입력 정규화
    ref = wav.mean(0)
    mean = ref.mean()
    std = ref.std()
    wav_n = (wav - mean) / (std + 1e-8)

    with torch.no_grad():
        sources = apply_model(
            model,
            wav_n[None],
            device=device,
            split=True,
            overlap=0.25,
            progress=False,
        )[0]
    sources = sources * std + mean

    available = list(getattr(model, "sources", []))
    stems: dict[str, np.ndarray] = {}
    for idx, src_name in enumerate(available):
        our_name = _DEMUCS_TO_OURS.get(src_name)
        if not our_name:
            continue
        arr = sources[idx].detach().cpu().numpy() if hasattr(sources[idx], "detach") else np.asarray(sources[idx])
        arr = ensure_stereo(arr)
        if sr != model_sr:
            arr = resample_audio(arr, model_sr, sr)
        stems[our_name] = _fit_length(arr, audio.shape[-1])

    # 매핑되는 6스템이 모두 있어야 정상 — 하나라도 비면 실패 처리
    missing = [name for name in STEM_ORDER if name not in stems]
    if missing:
        raise RuntimeError(f"Demucs 출력에서 필요한 스템을 찾지 못했습니다: {missing} (model.sources={available})")

    return stems, "demucs"


def band_split_stems(x: np.ndarray, sr: int) -> dict[str, np.ndarray]:
    """상보 밴드 6개 (합 = 원본). 악기 분리가 아닌 테스트·개발 전용 대체 모드."""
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
