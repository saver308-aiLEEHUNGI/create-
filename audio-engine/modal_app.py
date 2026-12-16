"""
Modal 배포 — 같은 FastAPI 앱을 서버리스 GPU로 올린다.

  pip install modal
  modal secret create kaim-audio ENGINE_API_KEY=... WORKER_CALLBACK_SECRET=...
  modal deploy modal_app.py

배포 후 URL 예: https://<workspace>--kaim-audio-engine.modal.run
Next.js 쪽 AUDIO_ENGINE_URL 에 그 주소를 넣고 AUDIO_ENGINE_PROVIDER=modal 로 둔다.
"""
from __future__ import annotations

import modal

app = modal.App("kaim-audio-engine")

image = (
    modal.Image.from_registry("nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04", add_python="3.11")
    .apt_install("ffmpeg", "libsndfile1", "curl", "rubberband-cli")
    .pip_install(
        "fastapi==0.115.6",
        "uvicorn[standard]==0.34.0",
        "pydantic==2.10.4",
        "httpx==0.28.1",
        "numpy==1.26.4",
        "scipy==1.14.1",
        "soundfile==0.12.1",
        "pyloudnorm==0.1.1",
        "pedalboard==0.9.17",
        "pyrubberband==0.4.0",
        "demucs==4.0.1",
        "torch==2.5.1",
        "torchaudio==2.5.1",
    )
    # 로컬 모듈을 이미지에 포함
    .add_local_dir(".", remote_path="/app", copy=True)
)

# Demucs 가중치 캐시 (콜드 스타트 단축)
volume = modal.Volume.from_name("kaim-models", create_if_missing=True)


@app.function(
    image=image,
    gpu="A10G",
    timeout=1800,
    memory=16384,
    volumes={"/models": volume},
    secrets=[modal.Secret.from_name("kaim-audio")],
    env={"TORCH_HOME": "/models/torch", "STEM_SEPARATOR": "auto"},
)
@modal.concurrent(max_inputs=1)
@modal.asgi_app()
def engine():
    import sys

    sys.path.insert(0, "/app")
    from main import app as fastapi_app

    return fastapi_app
