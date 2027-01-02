"""
Modal 배포 — 같은 FastAPI 앱을 서버리스 GPU로 올린다.

  pip install modal
  modal secret create kaim-audio ENGINE_API_KEY=... WORKER_CALLBACK_SECRET=...
  modal secret create kaim-r2 R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... \
      R2_SECRET_ACCESS_KEY=... R2_BUCKET=kaim-audio     # (선택) 워커가 R2 를 직접 읽을 때
  modal deploy modal_app.py

배포 후 URL 예: https://<workspace>--kaim-audio-engine.modal.run
Next.js 쪽 AUDIO_ENGINE_URL 에 그 주소를 넣고 AUDIO_ENGINE_PROVIDER=modal 로 둔다.

구조 (2026-12-22 분리)
  · engine      — 웹 엔드포인트(CPU). /process 는 입력 검증 후 GPU 작업을 render_job 으로 spawn 하고
                  곧바로 202 로 응답한다. /analyze(1차 청음)와 /health 도 여기서 처리한다.
  · render_job  — GPU 믹싱·마스터링 작업(최대 2컨테이너 · 작업당 1건). 웹 요청과 무관하게 큐에서 실행된다.
  GPU 2대가 모두 바빠도 세 번째·네 번째 요청은 웹 컨테이너가 즉시 접수하므로 20초 타임아웃으로
  실패하거나, 실패 처리된 작업이 나중에 Modal 에서 뒤늦게 실행되는 일이 없다.
"""
from __future__ import annotations

import os
import subprocess

import modal


def _engine_commit() -> str:
    """배포 시점의 git short SHA (이미지에 굳혀 /health engine.commit 으로 보인다).

    git 이 없는 곳(스냅샷 배포 등)에서는 "unknown". 비밀값이 아니다.
    """
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=os.path.dirname(os.path.abspath(__file__)),
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=5,
        ).strip()
        return out or "unknown"
    except Exception:
        return "unknown"


ENGINE_COMMIT = _engine_commit()

app = modal.App("kaim-audio-engine")

image = (
    modal.Image.from_registry("nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04", add_python="3.11")
    .apt_install("ffmpeg", "libsndfile1", "curl", "rubberband-cli")
    .pip_install(
        "fastapi==0.115.6",
        "uvicorn[standard]==0.34.0",
        "pydantic==2.10.4",
        "httpx==0.28.1",
        "python-multipart==0.0.20",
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
    # 배포 커밋을 이미지에 굳힌다 (/health engine.commit) — 비밀값 아님
    .env({"KAIM_ENGINE_COMMIT": ENGINE_COMMIT})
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
    # GPU 비용 상한: GPU 컨테이너는 아무리 바빠도 2개까지만 동시에 띄운다.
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
def render_job(payload: dict) -> None:
    """GPU 믹싱·마스터링 작업 1건. 웹 엔드포인트가 spawn() 으로 큐에 넣고 바로 응답한다."""
    import sys

    sys.path.insert(0, "/app")
    from main import ProcessRequest, run_job

    run_job(ProcessRequest(**payload))


@app.function(
    image=image,
    # 웹 엔드포인트는 GPU 가 필요 없다 — 입력 검증 · render_job spawn · 경량 /analyze 만 수행한다.
    timeout=300,
    memory=4096,
    max_containers=4,
    secrets=[modal.Secret.from_name("kaim-audio")],
    env={"KAIM_MODAL_SPAWN": "1"},
)
@modal.concurrent(max_inputs=8)
@modal.asgi_app()
def engine():
    import sys

    sys.path.insert(0, "/app")
    import main as engine_main

    # /process 는 GPU 작업을 render_job 으로 spawn 하고 곧바로 202 로 응답한다.
    engine_main.set_render_spawner(lambda payload: render_job.spawn(payload))
    return engine_main.app
