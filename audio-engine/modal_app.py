"""
Modal 배포 — 같은 FastAPI 앱을 서버리스 GPU로 올린다.

  pip install modal
  modal secret create kaim-audio ENGINE_API_KEY=... WORKER_CALLBACK_SECRET=...
  modal secret create kaim-r2 R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... \
      R2_SECRET_ACCESS_KEY=... R2_BUCKET=kaim-audio     # (선택) 워커가 R2 를 직접 읽을 때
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
    # GPU 비용 상한: 컨테이너는 아무리 바빠도 2개까지만 동시에 띄운다.
    # 작업당 1건(modal.concurrent max_inputs=1)이므로 동시 처리도 최대 2건이다.
    # (워크스페이스 지출 한도는 Modal 콘솔 Settings > Billing > Spending limit 에서 설정한다)
    max_containers=2,
    volumes={"/models": volume},
    secrets=[
        modal.Secret.from_name("kaim-audio"),
        # 입력·결과는 presigned URL 로 주고받으므로 지금은 필수가 아니다.
        # 워커가 R2 객체를 직접 list/get 해야 하는 작업이 생겼을 때 쓴다.
        modal.Secret.from_name("kaim-r2"),
    ],
    env={"TORCH_HOME": "/models/torch", "STEM_SEPARATOR": "auto"},
)
@modal.concurrent(max_inputs=1)
@modal.asgi_app()
def engine():
    import sys

    sys.path.insert(0, "/app")
    from main import app as fastapi_app

    return fastapi_app
