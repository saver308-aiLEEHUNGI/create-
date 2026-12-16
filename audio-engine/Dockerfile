# ============================================================================
#  K-AI MUSIC · GPU 음향 워커 이미지 (RunPod / Modal / 자체 GPU 서버 공용)
#
#  build: docker build -t kaim-audio-engine:0.1.0 .
#  run  : docker run --gpus all -p 8000:8000 \
#           -e ENGINE_API_KEY=... -e WORKER_CALLBACK_SECRET=... \
#           kaim-audio-engine:0.1.0
#
#  · CUDA 12.4 + cuDNN 런타임 (PyTorch cu124 휠과 일치)
#  · Demucs 가 첫 실행 시 htdemucs_6s 가중치를 내려받는다 → 이미지 빌드 단계에서 미리 받아 둔다
#  · rubberband-cli + pyrubberband → 정밀 피치시프트 (미설치·실패 시 pedalboard 폴백)
#    · Ubuntu 22.04 패키지는 2.0.0 → dsp._rubberband_flags() 가 --precise 만 넘김
#      (3.x 를 넣으면 --formant/--fine 이 자동으로 추가되어 포먼트 보존까지 적용)
# ============================================================================
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    TORCH_HOME=/models/torch \
    HF_HOME=/models/hf

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3.11 python3.11-venv python3-pip \
      ffmpeg libsndfile1 libgomp1 curl ca-certificates \
      rubberband-cli \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/python3.11 /usr/local/bin/python \
    && ln -sf /usr/bin/python3.11 /usr/local/bin/python3

WORKDIR /app

COPY requirements.txt .

# 1) CUDA 빌드 torch 먼저 (requirements 의 torch 핀은 이미 충족됨)
RUN pip install --upgrade pip setuptools wheel \
    && pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124 \
    && pip install -r requirements.txt

COPY . .

# 2) Demucs htdemucs_6s 가중치를 이미지에 포함 (콜드 스타트 단축)
RUN python -c "from demucs.pretrained import get_model; get_model('htdemucs_6s'); print('demucs weights cached')"

# 3) 정밀 피치시프트 엔진(Rubberband CLI + pyrubberband) 이 실제로 동작하는지 빌드 단계에서 확인
RUN rubberband -h >/dev/null 2>&1; \
    python -c "import shutil, pyrubberband; assert shutil.which('rubberband'); print('rubberband + pyrubberband ready')"

ENV ENGINE_PORT=8000 \
    STEM_SEPARATOR=auto \
    MAX_INPUT_BYTES=419430400

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/health || exit 1

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${ENGINE_PORT} --workers 1 --timeout-keep-alive 75"]
