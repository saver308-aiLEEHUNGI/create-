"""Modal 서버: 웹사이트의 요청을 받아 악보를 만들고, 끝나면 웹사이트에 알려준다.
배포:  modal deploy engine/modal_app.py
필요한 Secret 이름: kaimusic-score  (SCORE_SECRET = 32자 이상 임의 글자, 웹사이트와 같은 값)

함수 4개
  · submit      — 웹이 새 작업을 접수하는 서명된 엔드포인트(HTTP 200). make_score 를 spawn 하고 바로 응답.
  · make_score  — 음원+가사 → 악보 초안(CPU 4코어·8GiB, 5~6분). 끝나면 callback_url 로 서명해 결과를 알린다.
  · render      — 회원이 사이트에서 고친 score_json 을 MusicXML·PDF 로 다시 그려 R2 에 올리는 동기 엔드포인트(CPU 2코어·4GiB, 수 초).
  · lyrics_import — 가사 가져오기(전곡 ASR) 비동기 작업: POST {op:'submit',audio_url} → job_id, {op:'result',job_id} → 결과.
"""
import hashlib, hmac, json, os, re, tempfile, time, urllib.parse, urllib.request, uuid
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
# 가사 가져오기 작업 상태 저장소(job_id → {pending|ok, result, track, owner}). kaimusic-score 앱 전용.
LYRICS_JOBS = modal.Dict.from_name("kaimusic-score-lyrics-jobs", create_if_missing=True)
# 가사 가져오기 횟수 제한·재사용(회원별): h:{user}:{시각} · d:{user}:{날짜} · g:{날짜} · active:{user}:{track} · done:{user}:{track}
LYRICS_RATE = modal.Dict.from_name("kaimusic-score-lyrics-rate", create_if_missing=True)
# render(저장) 단계별 소요 시간 진단 기록
RENDER_DIAG = modal.Dict.from_name("kaimusic-score-render-diag", create_if_missing=True)
LYRICS_PER_HOUR = 4        # 회원당 시간당 (66:58 등가 — 한 건 ~2분 작업이므로 연타 방지)
LYRICS_PER_DAY = 12        # 회원당 하루(한국 시간)
LYRICS_GLOBAL_DAY = 150    # 서비스 전체 하루 상한(비용 보호)
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def _kst_stamp():
    t = time.gmtime(time.time() + 9 * 3600)
    return time.strftime("%Y%m%d", t), time.strftime("%Y%m%d%H", t)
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


@app.function(cpu=4, memory=8192, timeout=1200, max_containers=2, secrets=[secret])
def lyrics_import_job(job: dict):
    """가사 가져오기(전곡) — 음원 받기 → 보컬 분리 → SenseVoice 받아쓰기 → 줄·시각. 결과는 LYRICS_JOBS 에 쓴다."""
    from score_engine import lyrics_from_audio, ScoreError
    # 결과 모양: { ok:True(조회 성공), pending:False, job_id, track, owner, result:{ ok:True, text, lines, ... } | ok:False, error, message }
    # ⚠ track·owner 를 완료 기록에도 그대로 남겨야 op=result 의 소유 확인을 본인도 통과한다(클로드 필수 1)
    out = {"ok": True, "pending": False, "job_id": job["job_id"], "track": job.get("track"), "owner": job.get("owner"), "result": {"ok": False, "error": "server"}}
    try:
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, "song"); _download(job["audio_url"], src, MAX_BYTES)
            res = lyrics_from_audio(src, progress=print)
            out["result"] = {"ok": True, **res}
    except ScoreError as e: out["result"] = {"ok": False, "error": e.code, "message": str(e)}
    except Exception:
        import traceback; traceback.print_exc(); out["result"] = {"ok": False, "error": "server"}
    try: LYRICS_JOBS.put(job["job_id"], out)
    except Exception:
        import traceback; traceback.print_exc()
    # 같은 곡 재요청 재사용·연타 방지용 표시 갱신
    tkey = job.get("tkey") or ""
    if tkey:
        try:
            if (out.get("result") or {}).get("ok"): LYRICS_RATE.put("done:" + tkey, job["job_id"])
            LYRICS_RATE.put("active:" + tkey, "")
        except Exception:
            import traceback; traceback.print_exc()


@app.function(secrets=[secret], max_containers=2)
@modal.fastapi_endpoint(method="POST")
async def lyrics_import(request: "Request"):
    """가사 가져오기 엔드포인트 — 서명된 요청만. op='submit' 이면 작업을 띄우고 job_id 를, op='result' 면 진행/결과를 돌려준다."""
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 100_000):
        return JSONResponse({"ok": False, "error": "auth"}, status_code=401)
    try: d = json.loads(body)
    except Exception: return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
    op = str(d.get("op") or "")
    if op == "submit":
        url = str(d.get("audio_url") or ""); track = str(d.get("track") or ""); user = str(d.get("user") or "")
        try: _check_host(url)
        except Exception: return JSONResponse({"ok": False, "error": "bad_url"}, status_code=400)
        if not (UUID_RE.match(track) and UUID_RE.match(user)):
            return JSONResponse({"ok": False, "error": "bad_request"}, status_code=400)
        tkey = f"{user}:{track}"
        # ① 끝난 결과가 있으면 그 job_id 재사용(횟수 차감 없음)
        done_job = await LYRICS_RATE.get.aio("done:" + tkey)
        def _owned(st):
            return bool(st) and st.get("owner") == user and st.get("track") == track
        if done_job:
            st = await LYRICS_JOBS.get.aio(done_job)
            if _owned(st) and (st.get("result") or {}).get("ok"): return {"ok": True, "pending": True, "job_id": done_job}
        # ② 진행 중인 같은 곡 작업이 있으면 그 job_id 를 돌려준다(연타로 작업이 쌓이지 않게)
        active = await LYRICS_RATE.get.aio("active:" + tkey)
        if active:
            st = await LYRICS_JOBS.get.aio(active)
            if _owned(st) and st.get("pending") and (time.time() - float(st.get("at") or 0)) < 1500: return {"ok": True, "pending": True, "job_id": active}  # 25분 넘은 pending 은 죽은 작업으로 보고 새로 접수
        # ③ 회원별 횟수 제한(시간 4 · 하루 12 · 전체 하루 150)
        day, hour = _kst_stamp()
        hk, dk, gk = f"h:{user}:{hour}", f"d:{user}:{day}", f"g:{day}"
        h = int(await LYRICS_RATE.get.aio(hk) or 0); dd = int(await LYRICS_RATE.get.aio(dk) or 0); gg = int(await LYRICS_RATE.get.aio(gk) or 0)
        if h >= LYRICS_PER_HOUR or dd >= LYRICS_PER_DAY or gg >= LYRICS_GLOBAL_DAY:
            return JSONResponse({"ok": False, "error": "rate_limited"}, status_code=429)
        await LYRICS_RATE.put.aio(hk, h + 1); await LYRICS_RATE.put.aio(dk, dd + 1); await LYRICS_RATE.put.aio(gk, gg + 1)
        jid = uuid.uuid4().hex
        await LYRICS_JOBS.put.aio(jid, {"ok": True, "pending": True, "job_id": jid, "track": track, "owner": user, "at": time.time()})
        await LYRICS_RATE.put.aio("active:" + tkey, jid)
        await lyrics_import_job.spawn.aio({"job_id": jid, "audio_url": url, "tkey": tkey, "track": track, "owner": user})
        return {"ok": True, "pending": True, "job_id": jid}
    if op == "result":
        jid = str(d.get("job_id") or ""); track = str(d.get("track") or ""); user = str(d.get("user") or "")
        if not re.match(r"^[0-9a-f]{32}$", jid): return JSONResponse({"ok": False, "error": "bad_job"}, status_code=400)
        st = await LYRICS_JOBS.get.aio(jid)
        if not st: return JSONResponse({"ok": False, "error": "not_found"}, status_code=200)
        # 그 회원·그 곡의 작업인지 확인(남의 job_id 로 결과를 물을 수 없게)
        if st.get("track") != track or st.get("owner") != user:
            return JSONResponse({"ok": False, "error": "not_found"}, status_code=200)
        return st
    return JSONResponse({"ok": False, "error": "bad_op"}, status_code=400)


@app.function(secrets=[secret], max_containers=2)
@modal.fastapi_endpoint(method="POST")
async def submit(request: "Request"):
    from fastapi.responses import JSONResponse
    body = await request.body()
    if not _signed_ok(request, body, 100_000):
        return JSONResponse({"ok": False}, status_code=401)
    await make_score.spawn.aio(json.loads(body))
    return {"ok": True}


@app.function(cpu=2, memory=4096, timeout=120, min_containers=1, max_containers=2, secrets=[secret])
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
            tdict = {}
            files = render_score_json(sj, os.path.join(td, "out"), str(d.get("title") or ""), timing=tdict)
            t1 = time.time(); tdict["score_json_total"] = round(t1 - t, 1); tdict["files"] = len(files)
            # 파일 22개를 하나씩 올리면 17초나 걸려 저장이 시간 초과된다 — 병렬로 올린다
            def _put(item):
                k, p = item
                u = upload_urls.get(k)
                if not u: return
                _check_host(u)
                _http.open(urllib.request.Request(u, open(p, "rb").read(), {"content-type": _ctype(k)}, method="PUT"), timeout=120).read()
            from concurrent.futures import ThreadPoolExecutor
            # 164마디 4부처럼 큰 악보는 올리기만 40초를 넘겨 웹 저장 시간(45초)을 넘겼다.
            # ① 모든 파일을 한꺼번에(작업 수만큼) 올리고 ② L/R 검산 음원 만들기는 올리기와 동시에 돌린다.
            ex = ThreadPoolExecutor(max_workers=max(16, len(files) + 1))
            t2 = time.time()
            futs = [ex.submit(_put, it) for it in list(files.items())]
            if d.get("vocal_url") and d.get("timing"):
                try:
                    vp = _download(d["vocal_url"], os.path.join(td, "vocal.mp3"), MAX_BYTES)
                    files["verify_mp3"] = make_verify_from_file(vp, sj, d["timing"], os.path.join(td, "out", "verify.mp3"))
                    futs.append(ex.submit(_put, ("verify_mp3", files["verify_mp3"])))
                except Exception:
                    import traceback; traceback.print_exc()
            t3 = time.time(); tdict["verify"] = round(t3 - t2, 1)
            for fut in futs:
                fut.result()
            ex.shutdown(wait=True)
            tdict["upload_with_verify"] = round(time.time() - t2, 1); tdict["total"] = round(time.time() - t, 1)
            try: RENDER_DIAG.put("last", tdict)
            except Exception: pass
        return {"ok": True, "files": sorted(files), "seconds": round(time.time() - t)}
    except ValueError as e:
        return JSONResponse({"ok": False, "error": "bad_score"}, status_code=200)
    except Exception as e:
        import traceback; traceback.print_exc()
        return JSONResponse({"ok": False, "error": "server"}, status_code=200)
