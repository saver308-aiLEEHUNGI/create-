"""Modal 서버: 웹사이트의 요청을 받아 악보를 만들고, 끝나면 웹사이트에 알려준다.
배포:  modal deploy engine/modal_app.py
필요한 Secret 이름: kaimusic-score  (SCORE_SECRET = 32자 이상 임의 글자, 웹사이트와 같은 값)

함수 3개
  · submit      — 웹이 새 작업을 접수하는 서명된 엔드포인트(HTTP 200). make_score 를 spawn 하고 바로 응답.
  · make_score  — 음원+가사 → 악보 초안(CPU 4코어·8GiB, 5~6분). 끝나면 callback_url 로 서명해 결과를 알린다.
  · render      — 회원이 사이트에서 고친 score_json 을 MusicXML·PDF 로 다시 그려 R2 에 올리는 동기 엔드포인트(CPU 2코어·4GiB, 수 초).
"""
import hashlib, hmac, json, os, tempfile, time, urllib.parse, urllib.request
from pathlib import Path
import modal

HERE = Path(__file__).parent
GH = "https://github.com"
VOC = f"{GH}/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx"
SV_DIR = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
SV = f"{GH}/k2-fsa/sherpa-onnx/releases/download/asr-models/{SV_DIR}.tar.bz2"
image = (
    modal.Image.debian_slim(python_version="3.13")
    .apt_install("ffmpeg", "curl", "bzip2", "libcairo2", "libsndfile1", "fonts-noto-cjk")
    .run_commands(
        f"mkdir -p /models/sensevoice && curl -fsSL -o /models/voc.onnx {VOC}",
        f"curl -fsSL {SV} | tar xj -C /tmp && mv /tmp/{SV_DIR}/model.int8.onnx /tmp/{SV_DIR}/tokens.txt /models/sensevoice/ && rm -rf /tmp/{SV_DIR}",
        "echo '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111  /models/voc.onnx' | sha256sum -c && echo 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51  /models/sensevoice/model.int8.onnx' | sha256sum -c && echo 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc  /models/sensevoice/tokens.txt' | sha256sum -c",
    )
    .pip_install(*[l for l in (HERE / "requirements.txt").read_text().split() if l] if (HERE / "requirements.txt").exists() else [], "fastapi[standard]")
    .add_local_file(HERE / "score_engine.py", "/root/score_engine.py")
)
app = modal.App("kaimusic-score", image=image)
try:
    from fastapi import Request                  # 서버 안에서만 필요. PC에는 없어도 배포된다
except ImportError:
    pass

secret = modal.Secret.from_name("kaimusic-score")
ALLOWED = ("r2.cloudflarestorage.com",)            # 음원·결과를 주고받는 저장소 주소
MAX_BYTES = 120 * 1024 * 1024
CTYPE = {"pdf": "application/pdf", "xml": "application/vnd.recordare.musicxml+xml", "midi": "audio/midi", "mp3": "audio/mpeg"}


def _ctype(key: str) -> str:
    return CTYPE.get(key.rsplit("_", 1)[-1], "application/octet-stream")


def _download(url: str, path: str, limit: int) -> str:
    _check_host(url); n = 0
    with _http.open(url, timeout=60) as r, open(path, "wb") as f:
        while b := r.read(1 << 20):
            n += len(b)
            if n > limit: raise ScoreError("too_big", "파일이 너무 큽니다.")
            f.write(b)
    if n == 0: raise ScoreError("bad_stem", "보컬 스템 파일을 읽을 수 없습니다.")
    return path


def sign(ts: str, body: bytes) -> str:
    return hmac.new(os.environ["SCORE_SECRET"].encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()


def _check_host(url: str):
    u = urllib.parse.urlparse(url); h = u.hostname or ""
    if u.scheme != "https" or not any(h == a or h.endswith("." + a) for a in ALLOWED): raise ValueError("허용되지 않은 저장소 주소")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None


_http = urllib.request.build_opener(_NoRedirect)


def _signed_ok(request, body: bytes, limit: int) -> bool:
    ts = request.headers.get("x-score-ts", "")
    return bool(ts.isdigit() and abs(time.time() - int(ts)) <= 300 and len(body) <= limit
                and hmac.compare_digest(sign(ts, body), request.headers.get("x-score-sig", "")))


def _report(url: str, data: dict):
    body = json.dumps(data, ensure_ascii=False).encode()
    for i in range(4):
        try:
            ts = str(int(time.time()))
            _http.open(urllib.request.Request(url, body, {"content-type": "application/json", "x-score-ts": ts, "x-score-sig": sign(ts, body)}), timeout=20).read(); return
        except Exception as e:
            print("알림 실패", i + 1, type(e).__name__); time.sleep(3 * (i + 1))


@app.function(cpu=4, memory=8192, timeout=1500, max_containers=3, secrets=[secret])
def make_score(job: dict):
    from score_engine import transcribe, ScoreError
    out = {"job_id": job["job_id"], "ok": False}
    try:
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, "song"); _download(job["audio_url"], src, MAX_BYTES)
            o = job.get("options") or {}; t = time.time()
            stem_path = None
            if o.get("vocal_stem_url") or job.get("vocal_stem_url"):
                stem_path = _download(o.get("vocal_stem_url") or job["vocal_stem_url"], os.path.join(d, "vocal_stem"), MAX_BYTES)
            res = transcribe(src, job.get("lyrics", ""), job.get("title", ""), os.path.join(d, "out"),
                             bpm=o.get("bpm"), key=o.get("key"), feel=o.get("feel"), satb=bool(o.get("satb")), progress=print,
                             vocal_stem_path=stem_path, bpm_hint=o.get("bpm"), meter_hint=o.get("meter"), key_hint=o.get("key"),
                             lyrics_timed=o.get("lyrics_timed"), style_mode=o.get("style_mode"), duet=bool(o.get("duet")))
            files = res.pop("files")
            for k, p in files.items():
                u = (job.get("upload_urls") or {}).get(k)
                if not u: continue
                _check_host(u)
                _http.open(urllib.request.Request(u, open(p, "rb").read(), {"content-type": _ctype(k)}, method="PUT"), timeout=120).read()
            out.update(ok=True, result={**res, "files": list(files), "seconds": round(time.time() - t)})
    except ScoreError as e: out.update(error=e.code)
    except Exception as e:
        import traceback; traceback.print_exc(); out.update(error="server")
    _report(job["callback_url"], out)


@app.function(secrets=[secret], max_containers=2)
@modal.fastapi_endpoint(method="POST")
async def submit(request: "Request"):
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 100_000):
        return JSONResponse({"ok": False}, status_code=401)
    await make_score.spawn.aio(json.loads(body))
    return {"ok": True}


@app.function(cpu=2, memory=4096, timeout=60, max_containers=2, secrets=[secret])
@modal.fastapi_endpoint(method="POST")
async def render(request: "Request"):
    """편집한 score_json 을 MusicXML·PDF·요약 PDF·MIDI 로 다시 그리고(보컬 스템이 있으면 L/R 검산 MP3 도) upload_urls 로 올린다(동기)."""
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 2_000_000):
        return JSONResponse({"ok": False, "error": "auth"}, status_code=401)
    try:
        d = json.loads(body)
        sj = d["score_json"]; upload_urls = d.get("upload_urls") or {}
        t = time.time()
        with tempfile.TemporaryDirectory() as td:
            from score_engine import render_score_json, make_verify_from_file
            files = render_score_json(sj, os.path.join(td, "out"), str(d.get("title") or ""))
            if d.get("vocal_url") and d.get("timing"):
                try:
                    vp = _download(d["vocal_url"], os.path.join(td, "vocal.mp3"), MAX_BYTES)
                    files["verify_mp3"] = make_verify_from_file(vp, sj, d["timing"], os.path.join(td, "out", "verify.mp3"))
                except Exception:
                    import traceback; traceback.print_exc()
            for k, p in files.items():
                u = upload_urls.get(k)
                if not u: continue
                _check_host(u)
                _http.open(urllib.request.Request(u, open(p, "rb").read(), {"content-type": _ctype(k)}, method="PUT"), timeout=120).read()
        return {"ok": True, "files": sorted(files), "seconds": round(time.time() - t)}
    except ValueError as e:
        return JSONResponse({"ok": False, "error": "bad_score"}, status_code=200)
    except Exception as e:
        import traceback; traceback.print_exc()
        return JSONResponse({"ok": False, "error": "server"}, status_code=200)
