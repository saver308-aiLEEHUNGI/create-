"""Modal 서버: K-AI MUSIC 완곡 가사 영상(16:9 1080p MP4) 렌더 · 완성본 검증 · 유튜브 업로드.
배포:  modal deploy engine/modal_app.py   (kaimusic-video 디렉터리에서)
필요한 Secret 이름: kaimusic-video  (VIDEO_SECRET = 32자 이상 임의 글자, 웹사이트와 같은 값)

함수
  · submit        — 웹이 새 렌더 작업을 접수하는 서명된 엔드포인트(HTTP 200). render_video 를 spawn 하고 바로 응답.
  · render_video  — 원곡+가사 → ASS 자막 번인 16:9 MP4·썸네일(CPU 4코어·8GiB, 최대 1200초). 끝나면 callback_url 로 서명해 알린다.
  · probe         — 경로 ③ 완성본 영상의 메타·해상도·길이·오디오를 가볍게 검증(CPU 1·1GiB, 동기). 렌더비 0원.
  · ytsubmit      — 유튜브 업로드 작업 접수(서명). upload_youtube 를 spawn.
  · upload_youtube— R2 MP4 → YouTube videos.insert(resumable). 끝나면 callback_url 로 서명해 알린다.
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

image = (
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
    .add_local_file(HERE / "video_engine.py", "/root/video_engine.py")
)
app = modal.App("kaimusic-video", image=image)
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
            


@app.function(cpu=4, memory=8192, timeout=1200, max_containers=4, secrets=[secret])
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
