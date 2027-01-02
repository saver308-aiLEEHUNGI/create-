"""
K-AI MUSIC · GPU 음향 워커 (FastAPI)

엔드포인트
  GET  /health   : 상태·GPU 정보
  POST /process  : 믹싱·마스터링 (비동기 202 → callback_url 로 진행/완료 통보)
  POST /analyze  : 1차 AI 청음 (동기, 5~10초)

호출 계약(Next.js /api/studio/process):
  {
    "job_id": "uuid",
    "mode": "simple | quick_pro | master_pro",
    "inputs": [{"url": "...", "kind": "master|vocal|instrumental"}],
    "params": {..., "reference_url": "...", "match_strength": 0.0~1.0},
    "output": {"sample_rate": 48000, "bit_depth": 24, "result_key": "...", "upload_url": "..."},
    "callback_url": "https://.../api/studio/process/callback"
  }

완료 시 워커가 하는 일
  1) 결과 WAV 를 output.upload_url (R2 presigned PUT) 로 업로드
  2) callback_url 로 {job_id, status, progress, result_key, result_bytes, report} POST
     - 본문 원문에 WORKER_CALLBACK_SECRET 로 HMAC-SHA256 서명(x-kaim-signature)

실행:  uvicorn main:app --host 0.0.0.0 --port 8000
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import os
import shutil
import tempfile
import time
import traceback
from typing import Any, Callable, Literal
from urllib.parse import urlparse

import httpx
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from analysis import analyze_file
from dsp import available_pitch_engine
from pipeline import (
    MAX_LIMITING_DB,
    MAX_QUALITY_RETRIES,
    QualityVerificationError,
    render,
    verify_output,
)
from version import ENGINE_NAME, ENGINE_VERSION

# 버전 문자열은 version.py 한 곳에서만 관리한다 (리포트의 engine 문자열과 같은 값).
APP_VERSION = ENGINE_VERSION
# 배포 이미지의 커밋 해시 — modal_app.py 가 배포 시점의 git short SHA 를 KAIM_ENGINE_COMMIT 으로 넣는다.
ENGINE_COMMIT = os.environ.get("KAIM_ENGINE_COMMIT", "").strip() or "unknown"
ENGINE_API_KEY = os.environ.get("ENGINE_API_KEY", "").strip()
CALLBACK_SECRET = os.environ.get("WORKER_CALLBACK_SECRET", "").strip()
MAX_INPUT_BYTES = int(os.environ.get("MAX_INPUT_BYTES", str(400 * 1024 * 1024)))
ALLOW_FILE_URLS = os.environ.get("ALLOW_FILE_URLS", "0") == "1"
RUN_SYNC = os.environ.get("RUN_SYNC", "0") == "1"
CALLBACK_ATTEMPTS = 3
# Modal 배포에서는 웹 컨테이너가 GPU 작업을 별도 함수(render_job)로 spawn 한다.
# 로컬/self 호스팅(RUN_SYNC·uvicorn)에서는 None 이고 기존 BackgroundTasks 경로를 쓴다.
_RENDER_SPAWNER: Callable[[dict[str, Any]], Any] | None = None


def set_render_spawner(spawner: Callable[[dict[str, Any]], Any] | None) -> None:
    """GPU 작업을 다른 Modal 함수로 spawn 하는 함수를 등록한다 (modal_app.engine 이 호출)."""
    global _RENDER_SPAWNER
    _RENDER_SPAWNER = spawner
# SSRF 방지 — 내려받기 허용 호스트(쉼표 구분, 앞에 점을 붙이면 서브도메인 포함)와 콜백 허용 호스트
ALLOWED_DOWNLOAD_HOSTS = os.environ.get("ALLOWED_DOWNLOAD_HOSTS", ".r2.cloudflarestorage.com")
ALLOWED_CALLBACK_HOSTS = os.environ.get(
    "ALLOWED_CALLBACK_HOSTS", "k-aimusic.vercel.app,k-aimusic.com,koreaaimusic.com,localhost,127.0.0.1"
)

app = FastAPI(title="K-AI MUSIC Audio Engine", version=APP_VERSION)


# --------------------------------------------------------------------------- #
# 스키마
# --------------------------------------------------------------------------- #
class InputFile(BaseModel):
    url: str
    kind: Literal["master", "vocal", "instrumental"]


class EqBand(BaseModel):
    id: str | None = None
    type: Literal["high_pass", "low_shelf", "peak", "high_shelf"] = "peak"
    freq: float = 1000
    gain_db: float = 0
    q: float = 0.707


class Multiband(BaseModel):
    low: float = 3.5
    mid: float = 3.0
    high: float = 2.0


class StemParam(BaseModel):
    name: str
    gain_db: float = 0
    muted: bool = False
    pan: float = 0


class QuickPro(BaseModel):
    vocal_gain_db: float = 0
    inst_gain_db: float = 0
    carve_db: float = -2
    deess_db: float = -1.5
    stereo_width_pct: float = 100
    low_eq_db: float = 0
    air_eq_db: float = 1.5
    comp_ratio: float = 3
    reverb_pct: float = 12
    gate: Literal["off", "weak", "medium", "strong"] = "weak"


class RenderParams(BaseModel):
    genre: str = "그 외"
    key_shift: float = 0
    output_mode: str = "stream"
    target_lufs: float = -14
    true_peak_dbtp: float = -1
    eq_bands: list[EqBand] = Field(default_factory=list)
    multiband: Multiband = Field(default_factory=Multiband)
    stems: list[StemParam] = Field(default_factory=list)
    quick_pro: QuickPro | None = None
    add_instruments: list[str] = Field(default_factory=list)
    phase_mode: Literal["linear", "analog"] = "linear"
    # 레퍼런스 곡 자동 매칭 (선택)
    reference_url: str | None = None  # 기준곡 WAV/FLAC presigned R2 GET URL
    match_strength: float = Field(default=0.0, ge=0.0, le=1.0)  # 0 = 끔, 1 = 기준곡에 최대한 맞춤
    # #1 구간별 호흡 다이내믹 마스터링 — 기본 ON. bool 또는 {"enabled": bool, "amount": 0~1, "sections": [...]}
    dynamic_breathing: Any = True
    # #4 Suno 메탈릭 하쉬니스 · 먹먹함 적응형 다듬기 — 기본 ON. bool 또는 {"enabled": bool, "max_db": 0~2.5}
    adaptive_cleanup: Any = True
    # 선택적 섹션 힌트 — "[Verse] … [Chorus] …" 문자열 또는 [{"label":"chorus","start":초,"end":초}]
    section_hints: Any = None


class OutputSpec(BaseModel):
    sample_rate: int = 48000
    bit_depth: int = 24
    result_key: str | None = None
    upload_url: str | None = None


class ProcessRequest(BaseModel):
    job_id: str
    mode: Literal["simple", "quick_pro", "master_pro"]
    inputs: list[InputFile]
    params: RenderParams = Field(default_factory=RenderParams)
    output: OutputSpec = Field(default_factory=OutputSpec)
    callback_url: str | None = None


class AnalyzeRequest(BaseModel):
    song_id: str
    url: str
    duration_sec: float | None = None


# --------------------------------------------------------------------------- #
# 인증
# --------------------------------------------------------------------------- #
async def require_api_key(request: Request) -> None:
    # 키가 비어 있으면 누구에게나 열리므로 아예 요청을 거부한다.
    if not ENGINE_API_KEY:
        raise HTTPException(status_code=503, detail="engine api key is not configured")
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not hmac.compare_digest(token, ENGINE_API_KEY):
        raise HTTPException(status_code=401, detail="invalid engine api key")


# --------------------------------------------------------------------------- #
# 유틸
# --------------------------------------------------------------------------- #
def _host_matches(host: str, patterns: str) -> bool:
    host = (host or "").lower()
    for raw in patterns.split(","):
        pat = raw.strip().lower()
        if not pat:
            continue
        if pat.startswith("."):
            if host.endswith(pat) and len(host) > len(pat):
                return True
        elif host == pat or host.endswith("." + pat):
            return True
    return False


def _assert_allowed_download_url(url: str) -> None:
    """SSRF 방지 — 허용된 R2 계열 https 호스트만 내려받는다 (사설/로컬 IP 불가)."""
    p = urlparse(url)
    if p.scheme != "https":
        raise HTTPException(status_code=400, detail="only https download URLs are allowed")
    host = (p.hostname or "").lower()
    if not host or not _host_matches(host, ALLOWED_DOWNLOAD_HOSTS):
        raise HTTPException(status_code=400, detail="download host is not allowed")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise HTTPException(status_code=400, detail="private address is not allowed")
    except ValueError:
        pass


def _callback_allowed(url: str | None) -> bool:
    if not url:
        return False
    try:
        p = urlparse(url)
        host = (p.hostname or "").lower()
        if p.scheme == "https" and _host_matches(host, ALLOWED_CALLBACK_HOSTS):
            return True
        if p.scheme == "http" and host in ("localhost", "127.0.0.1"):
            return True
        return False
    except Exception:
        return False


def download(url: str, dest: str) -> int:
    """presigned URL → 로컬 파일. 크기 제한을 넘으면 중단."""
    if url.startswith("file://"):
        if not ALLOW_FILE_URLS:
            raise HTTPException(status_code=400, detail="file:// URLs are disabled")
        shutil.copyfile(url[7:], dest)
        return os.path.getsize(dest)

    _assert_allowed_download_url(url)
    written = 0
    with httpx.stream("GET", url, timeout=300.0, follow_redirects=False) as res:
        res.raise_for_status()
        with open(dest, "wb") as fh:
            for chunk in res.iter_bytes(1024 * 512):
                written += len(chunk)
                if written > MAX_INPUT_BYTES:
                    raise HTTPException(status_code=413, detail="input file too large")
                fh.write(chunk)
    return written


def upload_result(path: str, url: str) -> int:
    size = os.path.getsize(path)
    with open(path, "rb") as fh:
        res = httpx.put(url, content=fh, headers={"content-type": "audio/wav"}, timeout=600.0)
    res.raise_for_status()
    return size


def post_callback(callback_url: str | None, payload: dict[str, Any]) -> None:
    if not callback_url:
        return
    if not _callback_allowed(callback_url):
        # 허용되지 않은 콜백 주소로는 보내지 않는다 (임의 요청 유도 방지).
        print(f"[callback] blocked disallowed callback url", flush=True)
        return
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    headers = {"content-type": "application/json"}
    if CALLBACK_SECRET:
        headers["x-kaim-signature"] = hmac.new(CALLBACK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    for attempt in range(1, CALLBACK_ATTEMPTS + 1):
        try:
            res = httpx.post(callback_url, content=body, headers=headers, timeout=30.0)
            if res.status_code < 300:
                return
        except Exception:
            pass
        time.sleep(min(2**attempt, 8))


def _input_map(req: ProcessRequest) -> dict[str, InputFile]:
    mapping = {i.kind: i for i in req.inputs}
    if req.mode == "quick_pro":
        for kind in ("vocal", "instrumental"):
            if kind not in mapping:
                raise HTTPException(status_code=422, detail=f"quick_pro 는 {kind} 스템이 필요합니다.")
    elif "master" not in mapping and "vocal" not in mapping:
        raise HTTPException(status_code=422, detail="master(또는 vocal) 입력이 필요합니다.")
    return mapping


def run_job(req: ProcessRequest) -> None:
    workdir = tempfile.mkdtemp(prefix=f"kaim-{req.job_id[:8]}-")
    started = time.time()
    try:
        post_callback(req.callback_url, {"job_id": req.job_id, "status": "running", "progress": 5})
        mapping = _input_map(req)
        paths: dict[str, str] = {}
        for kind, spec in mapping.items():
            if req.mode == "quick_pro" and kind not in ("vocal", "instrumental"):
                continue
            if req.mode != "quick_pro" and kind not in ("master", "vocal"):
                continue
            dest = os.path.join(workdir, f"{kind}.wav")
            download(spec.url, dest)
            paths[kind] = dest
        if "master" not in paths and "vocal" in paths:
            paths["master"] = paths["vocal"]

        # 레퍼런스 기준곡 (선택) — match_strength 가 0보다 클 때만 내려받는다
        reference_path: str | None = None
        if req.params.reference_url and float(req.params.match_strength) > 0:
            reference_path = os.path.join(workdir, "reference.wav")
            download(req.params.reference_url, reference_path)

        def progress(pct: int) -> None:
            post_callback(req.callback_url, {"job_id": req.job_id, "status": "running", "progress": pct})

        # 콜백이 없는 호출자는 실패를 통보받지 못해 15분 시간 초과로 끝나므로 결과 파일을 반드시 올린다
        strict = bool(req.callback_url)
        result = render(req.model_dump(), paths, workdir, progress=progress, reference_path=reference_path, strict_quality=strict)
        report = result.report
        quality = report.get("quality") or {}
        effective_target = float(quality.get("effective_target_lufs", req.params.target_lufs))
        verify = verify_output(result.path, effective_target, float(req.params.true_peak_dbtp))
        verify["target_used"] = round(effective_target, 2)
        verify["unmeasurable"] = bool(quality.get("unmeasurable"))
        report["verify"] = verify
        # 최종 WAV 재검증 — 파이프라인 검증을 통과했더라도 파일 기준으로 한 번 더 확인해 거짓 succeeded 를 막는다
        if strict and (not verify["true_peak_ok"] or (not verify["lufs_ok"] and not verify["unmeasurable"])):
            raise QualityVerificationError(
                "최종 WAV 검증(LUFS·트루피크)을 통과하지 못해 완료 처리하지 않았습니다. 이용 횟수는 차감되지 않았습니다. "
                f"(목표 {round(effective_target, 2)} LUFS · 실측 {verify.get('lufs')} LUFS, 트루피크 {verify.get('true_peak_dbtp')} dBTP)",
                detail={"verify": verify, **quality},
            )
        report["elapsed_sec"] = round(time.time() - started, 1)

        result_key = req.output.result_key
        result_bytes = os.path.getsize(result.path)
        if req.output.upload_url:
            result_bytes = upload_result(result.path, req.output.upload_url)

        post_callback(
            req.callback_url,
            {
                "job_id": req.job_id,
                "status": "succeeded",
                "progress": 100,
                "result_key": result_key,
                "result_bytes": result_bytes,
                "report": report,
            },
        )
    except QualityVerificationError as exc:
        # 음질 검증 최종 실패 — 명확한 오류 코드·한국어 메시지로 failed 통보(이용 횟수는 차감되지 않아 자동 복구된다)
        err_msg = f"[{exc.code}] {exc.message_ko}"
        post_callback(
            req.callback_url,
            {
                "job_id": req.job_id,
                "status": "failed",
                "progress": 0,
                # 콜백 스키마의 error 상한(2,000자)을 넘으면 실패 통보 자체가 거부되므로 1,500자로 자른다
                "error": err_msg[:1500],
                "error_code": exc.code,
                "report": {
                    "error_code": exc.code,
                    "message": exc.message_ko[:1500],
                    "quality": exc.detail,
                    "quota_refund": {
                        "refunded": True,
                        "reason": "failed 작업은 월 처리 한도·곡당 재처리 횟수 집계(dispatched·running·succeeded)에서 제외되어 차감이 복구됩니다.",
                    },
                },
            },
        )
    except Exception as exc:  # noqa: BLE001
        err_msg = f"[RENDER_FAILED] 마스터링 처리 중 오류가 발생했습니다: {type(exc).__name__}: {exc}"
        post_callback(
            req.callback_url,
            {
                "job_id": req.job_id,
                "status": "failed",
                "progress": 0,
                "error": err_msg[:1500],
                "error_code": "RENDER_FAILED",
                "report": {
                    "error_code": "RENDER_FAILED",
                    "traceback": traceback.format_exc()[-4000:],
                    "quota_refund": {
                        "refunded": True,
                        "reason": "failed 작업은 월 처리 한도·곡당 재처리 횟수 집계에서 제외되어 차감이 복구됩니다.",
                    },
                },
            },
        )
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


# --------------------------------------------------------------------------- #
# 엔드포인트
# --------------------------------------------------------------------------- #
@app.get("/health")
def health() -> dict[str, Any]:
    gpu = {"available": False, "device": None, "name": None}
    try:
        import torch

        gpu["available"] = bool(torch.cuda.is_available())
        if gpu["available"]:
            gpu["device"] = torch.cuda.current_device()
            gpu["name"] = torch.cuda.get_device_name(0)
    except Exception:
        pass
    return {
        "ok": True,
        "version": APP_VERSION,
        # 엔진 식별 — 이름·버전·배포 커밋(비밀값 아님). 파이프라인 리포트의 engine 문자열과 같은 버전.
        "engine": {
            "name": ENGINE_NAME,
            "version": ENGINE_VERSION,
            "commit": ENGINE_COMMIT,
        },
        "gpu": gpu,
        "separator": os.environ.get("STEM_SEPARATOR", "auto"),
        "api_key_required": bool(ENGINE_API_KEY),
        "allowed_download_hosts": ALLOWED_DOWNLOAD_HOSTS,
        "pitch_engine": available_pitch_engine(),
        "reference_match": "kaim-refmatch-32band-v1",
        "limiter": "lookahead-truepeak-v2",
        "quality_gate": "lufs-tp-limiting-retry-v1",
        "upgrades": "dynamic-breathing-v1,adaptive-cleanup-v1,stem-alias-v1,eq-linear-halfgain-v1,quick-mr-instrumental-v1,quality-verify-retry-v1",
        "run_sync": RUN_SYNC,
        "callback_signing": bool(CALLBACK_SECRET),
        # 안전 플래그는 켜짐/꺼짐(bool)만 노출한다 — 키·시크릿 값은 절대 담지 않는다.
        "safety": {
            "api_key_required": bool(ENGINE_API_KEY),
            "callback_signing": bool(CALLBACK_SECRET),
            "file_urls_allowed": ALLOW_FILE_URLS,
            "run_sync": RUN_SYNC,
            "render_spawner_configured": _RENDER_SPAWNER is not None,
            "download_hosts_locked": bool(ALLOWED_DOWNLOAD_HOSTS.strip()),
            "callback_hosts_locked": bool(ALLOWED_CALLBACK_HOSTS.strip()),
            "strict_quality_default": True,
            "quality_retries_max": MAX_QUALITY_RETRIES,
            "max_limiting_db": MAX_LIMITING_DB,
            "verify_error_code": "AUDIO_VERIFY_FAILED",
        },
    }


@app.post("/process", status_code=202)
def process(req: ProcessRequest, tasks: BackgroundTasks, _: None = Depends(require_api_key)) -> JSONResponse:
    _input_map(req)  # 입력 검증은 즉시
    if RUN_SYNC:
        run_job(req)
        return JSONResponse({"job_id": req.job_id, "status": "accepted", "sync": True}, status_code=202)
    if _RENDER_SPAWNER is not None:
        # GPU 작업은 별도 Modal 함수(render_job)로 spawn — GPU 2대가 모두 바빠도 웹 요청은 대기 없이 바로 응답한다.
        # spawn 자체가 실패하면 예외 → 500 (큐에 남는 작업이 없어 나중에 뒤늦게 실행되지 않는다).
        _RENDER_SPAWNER(req.model_dump())
        return JSONResponse({"job_id": req.job_id, "status": "accepted", "spawned": True}, status_code=202)
    tasks.add_task(run_job, req)
    return JSONResponse({"job_id": req.job_id, "status": "accepted"}, status_code=202)


@app.post("/analyze")
def analyze(req: AnalyzeRequest, _: None = Depends(require_api_key)) -> dict[str, Any]:
    workdir = tempfile.mkdtemp(prefix="kaim-analyze-")
    try:
        dest = os.path.join(workdir, "input.wav")
        download(req.url, dest)
        result = analyze_file(dest)
        return {"song_id": req.song_id, "score": result["score"], "label": result["label"], "detail": result["detail"]}
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"error": {"code": exc.status_code, "message": exc.detail}}, status_code=exc.status_code)
