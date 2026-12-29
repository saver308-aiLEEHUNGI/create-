"""Modal 서버: K-AI MUSIC 완곡 가사 영상(16:9 1080p MP4) 렌더 · 완성본 검증 · 유튜브 업로드.
배포:  modal deploy engine/modal_app.py   (kaimusic-video 디렉터리에서)
필요한 Secret 이름: kaimusic-video  (VIDEO_SECRET = 32자 이상 임의 글자, 웹사이트와 같은 값)

함수
  · submit        — 웹이 새 렌더 작업을 접수하는 서명된 엔드포인트(HTTP 200). render_video 를 spawn 하고 바로 응답.
  · render_video  — 원곡+가사 → ASS 자막 번인 16:9 MP4·썸네일(CPU 4코어·8GiB, 최대 1500초).
                    배경 80종 PNG 캔버스 + 가사 자동 싱크(보컬 분리·SenseVoice·에너지 VAD)는 render_image 에서만 쓴다.
                    끝나면 callback_url 로 서명해 알린다.
  · probe         — 경로 ③ 완성본 영상의 메타·해상도·길이·오디오를 가볍게 검증(CPU 1·1GiB, 동기, 가벼운 이미지). 렌더비 0원.
  · ytsubmit      — 유튜브 업로드 작업 접수(서명). upload_youtube 를 spawn.
  · upload_youtube— R2 MP4 → YouTube videos.insert(resumable). 끝나면 callback_url 로 서명해 알린다.
  · lyricsync     — 숏폼 MV 메이커용 가사·싱크 자동 추출 공개 API(FastAPI ASGI, CORS 제한·15MB·IP 레이트 리밋).
                    lyric_align(보컬 분리 UVR + SenseVoice)으로 가사 줄·타임코드(LRC/JSON)를 돌려준다.
                    v1.1: POST 는 lyricsync_job 을 spawn 해 202 job_id 만 주고, GET /result/{job_id} 로 결과를 받는다.
                    (완곡 4~6분은 보컬 분리만 ~165초 — Modal 웹 요청 150초 HTTP 상한을 넘지 않게 한다.)
  · lyricsync_job — lyricsync 가 띄우는 무거운 분석 작업(보컬 분리+SenseVoice, timeout 600초).
"""
import hashlib, hmac, json, os, tempfile, time, urllib.parse, urllib.request
from pathlib import Path
import modal

HERE = Path(__file__).parent
FONTS = [
    "/fonts/Pretendard-Bold.ttf",
    "/fonts/Pretendard-SemiBold.ttf",
    "/fonts/NanumMyeongjo-Bold.ttf",
    "/fonts/NanumMyeongjo-Regular.ttf",
]
SHA = {
    "Pretendard-Bold.ttf": "c16b88c670d23e83fa1170c954cbc4822d3b8dad3c3cde15d798a94b43d97985",
    "Pretendard-SemiBold.ttf": "5e1c548732af70873103066c16e1369b9a8a871f0b38c321a1d5bc73e43cea2d",
    "NanumMyeongjo-Bold.ttf": "bc9ed8e60d93fe6db054b8fb988481b625f2eef8cb2317ad0e9834681b8fe3f3",
    "NanumMyeongjo-Regular.ttf": "7ed9e8653a8ed04285d51dc343ffea6eb3d9c73afc27383ea8929ee4ffd03205",
}
PRETENDARD_ZIP = "https://github.com/orioncactus/pretendard/releases/download/v1.3.9/Pretendard-1.3.9.zip"
NANUM_BOLD = "https://raw.githubusercontent.com/google/fonts/main/ofl/nanummyeongjo/NanumMyeongjo-Bold.ttf"
NANUM_REG = "https://raw.githubusercontent.com/google/fonts/main/ofl/nanummyeongjo/NanumMyeongjo-Regular.ttf"
# 가사 자동 싱크 모델 — kaimusic-score 와 같은 파일·같은 SHA-256
VOC_URL = "https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx"
SV_DIR = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
SV_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{SV_DIR}.tar.bz2"
VOC_SHA = "534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111"
SV_MODEL_SHA = "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"
SV_TOK_SHA = "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"

# 기본 빌드 단계 — 모든 함수 공통(가볍게)
base = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "curl", "ca-certificates", "fonts-noto-cjk")   # 기본 글꼴에 없는 한자·가나 대체용
    .run_commands(
        "mkdir -p /fonts",
        f"curl -fsSL -o /tmp/pretendard.zip {PRETENDARD_ZIP}",
        "python3 -c \"import zipfile; z=zipfile.ZipFile('/tmp/pretendard.zip'); "
        "open('/fonts/Pretendard-Bold.ttf','wb').write(z.read('public/static/alternative/Pretendard-Bold.ttf')); "
        "open('/fonts/Pretendard-SemiBold.ttf','wb').write(z.read('public/static/alternative/Pretendard-SemiBold.ttf'))\""
        " && rm -f /tmp/pretendard.zip",
        f"curl -fsSL -o /fonts/NanumMyeongjo-Bold.ttf {NANUM_BOLD}",
        f"curl -fsSL -o /fonts/NanumMyeongjo-Regular.ttf {NANUM_REG}",
        " && ".join(f"echo '{h}  /fonts/{n}' | sha256sum -c" for n, h in SHA.items()),
        "ffmpeg -hide_banner -filters | grep -q ' subtitles ' && ffmpeg -hide_banner -encoders | grep -q libx264",
    )
    .pip_install("fastapi[standard]")
    .env({"VIDEO_FONTS_DIR": "/fonts"})
)
# 기본 이미지 — 모든 함수(가볍게 유지): ffmpeg + 글꼴 + video_engine · backgrounds  (add_local_* 는 항상 마지막에)
image = (
    base
    .add_local_file(HERE / "video_engine.py", "/root/video_engine.py")
    .add_local_file(HERE / "backgrounds.py", "/root/backgrounds.py")
)
# 렌더 전용 이미지 — 배경 80종 캔버스(numpy) + 가사 자동 싱크(보컬 분리 UVR · SenseVoice · librosa·onnxruntime)
render_image = (
    base.apt_install("bzip2")
    .run_commands(
        "mkdir -p /models/lyric/sensevoice",
        f"curl -fsSL -o /models/lyric/voc.onnx {VOC_URL}",
        f"curl -fsSL {SV_URL} | tar xj -C /tmp && mv /tmp/{SV_DIR}/model.int8.onnx /tmp/{SV_DIR}/tokens.txt /models/lyric/sensevoice/ && rm -rf /tmp/{SV_DIR}",
        f"echo '{VOC_SHA}  /models/lyric/voc.onnx' | sha256sum -c && echo '{SV_MODEL_SHA}  /models/lyric/sensevoice/model.int8.onnx' | sha256sum -c && echo '{SV_TOK_SHA}  /models/lyric/sensevoice/tokens.txt' | sha256sum -c",
    )
    .pip_install("numpy", "librosa", "onnxruntime", "kaldi_native_fbank")
    .env({"LYRIC_MODEL_DIR": "/models/lyric"})
    .add_local_file(HERE / "video_engine.py", "/root/video_engine.py")
    .add_local_file(HERE / "backgrounds.py", "/root/backgrounds.py")
    .add_local_file(HERE / "lyric_align.py", "/root/lyric_align.py")
)
app = modal.App("kaimusic-video", image=image)
# 숏폼 MV 메이커 가사·싱크 API 전용 이미지 — render_image 위에 lyric_sync_api.py 한 겹만 얹는다(기존 캐시 그대로)
sync_image = render_image.add_local_file(HERE / "lyric_sync_api.py", "/root/lyric_sync_api.py")
# 가사·싱크 API 레이트 리밋 저장소(IP당 시간 10·하루 30, 전체 하루 300)
LIMITS = modal.Dict.from_name("kaimusic-video-lyricsync-limits", create_if_missing=True)
try:
    from fastapi import Request                  # 서버 안에서만 필요. PC에는 없어도 배포된다
except ImportError:
    pass

secret = modal.Secret.from_name("kaimusic-video")


def sign(ts: str, body: bytes) -> str:
    return hmac.new(os.environ["VIDEO_SECRET"].encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()


def _signed_ok(request, body: bytes, limit: int) -> bool:
    ts = request.headers.get("x-video-ts", "")
    return bool(
        ts.isdigit()
        and abs(time.time() - int(ts)) <= 300
        and len(body) <= limit
        and hmac.compare_digest(sign(ts, body), request.headers.get("x-video-sig", ""))
    )


def _report(url: str, data: dict):
    """결과를 웹사이트 콜백으로 알린다(4회 재시도 · 서명은 본문에 붙인다)."""
    body = json.dumps(data, ensure_ascii=False).encode()
    for i in range(4):
        try:
            ts = str(int(time.time()))
            req = urllib.request.Request(
                url, body,
                {"content-type": "application/json", "x-video-ts": ts, "x-video-sig": sign(ts, body)},
            )
            urllib.request.urlopen(req, timeout=20).read()
            return
        except Exception as e:
            print("알림 실패", i + 1, type(e).__name__)
            time.sleep(3 * (i + 1))
            # 콜백 주소가 R2 가 아니므로 리다이렉트 허용 기본 opener 사용
            


@app.function(image=render_image, cpu=4, memory=8192, timeout=1500, max_containers=4, secrets=[secret])
def render_video(job: dict):
    from video_engine import render_video as _render, VideoError
    out = {"job_id": job["job_id"], "type": "render", "ok": False}
    try:
        with tempfile.TemporaryDirectory() as d:
            res = _render(job, d, log=print)
            out.update(ok=True, result=res)
    except VideoError as e:
        out.update(error=e.code)
        print("렌더 실패 코드:", e.code, str(e)[:300])
    except Exception as e:
        import traceback
        traceback.print_exc()
        out.update(error="server")
    _report(job["callback_url"], out)


@app.function(secrets=[secret], max_containers=4)
@modal.fastapi_endpoint(method="POST")
async def submit(request: "Request"):
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 200_000):
        return JSONResponse({"ok": False}, status_code=401)
    await render_video.spawn.aio(json.loads(body))
    return {"ok": True}


@app.function(cpu=1, memory=1024, timeout=600, max_containers=4, secrets=[secret])
def probe_job(job: dict):
    """경로 ③: 완성본 영상 검증 — R2 업로드본을 내려받아 메타·해상도·길이·오디오 확인(렌더 0원) → 콜백."""
    from video_engine import probe_upload, VideoError
    t0 = time.time()
    out = {"job_id": job["job_id"], "type": "probe", "ok": False}
    keys = job.get("result_keys") or {}
    try:
        with tempfile.TemporaryDirectory() as td:
            try:
                res = probe_upload(job["url"], td, job.get("thumb_url"), log=print)
            except VideoError as e:
                res = {"ok": False, "error": e.code}
            if res.get("ok"):
                out.update(ok=True, result={
                    "mp4_key": keys.get("mp4_key"),
                    "thumb_key": keys.get("thumb_key") if res.get("thumb_uploaded") else None,
                    "bytes": res.get("bytes"), "width": res.get("width"), "height": res.get("height"),
                    "duration_sec": res.get("duration_sec"), "fps": res.get("fps"),
                    "has_audio": res.get("has_audio"), "video_codec": res.get("video_codec"),
                    "audio_codec": res.get("audio_codec"), "seconds": round(time.time() - t0), "probe": True,
                })
            else:
                out.update(error=res.get("error") or "bad_video")
    except Exception:
        import traceback
        traceback.print_exc()
        out.update(error="server")
    _report(job["callback_url"], out)


@app.function(secrets=[secret], max_containers=4)
@modal.fastapi_endpoint(method="POST")
async def probesubmit(request: "Request"):
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 20_000):
        return JSONResponse({"ok": False}, status_code=401)
    await probe_job.spawn.aio(json.loads(body))
    return {"ok": True}


# nonpreemptible: 선점되면 Modal 이 같은 입력을 처음부터 다시 돌려 영상이 두 번 올라갈 수 있다 (modal 1.2.3 이상 필요)
@app.function(cpu=1, memory=1024, timeout=1500, max_containers=4, secrets=[secret], nonpreemptible=True)
def upload_youtube(job: dict):
    from video_engine import upload_youtube as _upload
    out = {"upload_id": job.get("upload_id"), "type": "youtube", "ok": False}
    try:
        with tempfile.TemporaryDirectory() as d:
            res = _upload(job, d, log=print)
            out.update(res)
            out["type"] = "youtube"
    except Exception:
        import traceback
        traceback.print_exc()
        out.update(ok=False, error="server")
    _report(job["callback_url"], out)


@app.function(secrets=[secret], max_containers=4)
@modal.fastapi_endpoint(method="POST")
async def ytsubmit(request: "Request"):
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 200_000):
        return JSONResponse({"ok": False}, status_code=401)
    await upload_youtube.spawn.aio(json.loads(body))
    return {"ok": True}


@app.function(image=sync_image, cpu=4, memory=8192, timeout=600, max_containers=4)
def lyricsync_job(payload: dict):
    """숏폼 MV 메이커 ✨ 가사·싱크 자동 추출 — 실제 분석 작업(비동기).
    POST / 가 검증·레이트 리밋 뒤 이 함수를 spawn 하고 job_id 를 돌려주며,
    GET /result/{job_id} 가 FunctionCall.from_id(job_id).get(timeout=0) 으로 결과를 받아간다."""
    from lyric_sync_api import run_job
    return run_job(payload)


def _lyricsync_poll(job_id: str):
    """(결과 dict 또는 None, 완료 여부). 완료 전이면 TimeoutError → (None, False)."""
    try:
        call = modal.FunctionCall.from_id(job_id)
        return call.get(timeout=0), True
    except TimeoutError:
        return None, False
    except Exception as e:                       # 작업이 예외로 죽었거나 잘못된 job_id
        print("lyricsync poll 실패:", type(e).__name__, str(e)[:200])
        return {"ok": False, "code": "server", "error": "분석 작업이 실패했습니다. 잠시 후 다시 시도해 주세요."}, True


@app.function(image=sync_image, cpu=4, memory=8192, timeout=600, max_containers=4)
@modal.asgi_app(label="lyricsync")
def lyricsync():
    """숏폼 MV 메이커용 — 음원 → 가사 줄·타임코드(LRC·JSON) 공개 API.
    URL: https://saver308-aileehungi--lyricsync.us-east.modal.run
    (CORS·15MB·레이트 리밋·오디오 시그니처 검사는 lyric_sync_api.py 안에서 한다)"""
    from lyric_sync_api import build_app
    return build_app(LIMITS, job_spawn=lyricsync_job.spawn, job_poll=_lyricsync_poll)
