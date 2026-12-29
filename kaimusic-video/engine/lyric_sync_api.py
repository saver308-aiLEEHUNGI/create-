"""숏폼 MV 메이커용 — 가사·싱크 자동 추출 공개 API (kaimusic-video 앱의 lyricsync 웹 엔드포인트).

  POST <URL>/            multipart/form-data : file=<음원>  + 선택 필드 start · duration · lang · lyrics
  POST <URL>/sync        위와 동일
  POST <URL>/?start=14&duration=30&lang=ko   Content-Type: audio/* 원본 바이트 본문
  GET  <URL>/result/{job_id}  분석 작업 결과 (v1.1 — 비동기 작업)
  GET  <URL>/health      상태 확인

  v1.1 (2026-12-30) — 완곡(4~6분)은 보컬 분리(UVR)만 약 165초가 걸려 Modal 웹 요청의 150초 HTTP 상한에 걸린다.
  (150초를 넘기면 Modal 이 303 으로 돌리는데 그 응답에는 CORS 헤더가 없어 브라우저 fetch 가 막힌다.)
  그래서 POST 는 검증·레이트 리밋 뒤 무거운 분석을 Modal 함수(lyricsync_job)로 띄우고 202 parking 응답을,
  클라이언트는 GET /result/{job_id} 로 완료까지 나눠 받는다.
    POST  → 202 { ok:true, pending:true, job_id:"fc-...", status:"pending" }
    GET   → 202 { ok:true, pending:true, job_id }            (아직 분석 중)
            200 { ok:true, lines:[...], lrc, text, ... }     (완료 — 아래 성공 응답과 같음)
            200 { ok:false, code, error }                    (분석 실패 — 아래 실패 코드)
  job_spawn 이 없는 로컬 단위시험(build_app(store) 만 넘김)에서는 예전처럼 POST 가 바로 200 으로 응답한다.

  성공: { ok:true, lines:[{start,end,text}], lrc, text, duration, method, ... }
  실패: { ok:false, code, error } + HTTP 상태코드 (400·403·413·415·422·429·500)

  · 가사 없이 보내면  method="asr"   — 보컬 분리(UVR) + SenseVoice 받아쓰기로 줄·시각 자동 생성
  · lyrics 를 함께 보내면 method="align" — 그 가사를 노래에 강제 정렬해 줄마다 시작 시각 계산
  · 응답 시각은 분석 구간(자르기 시작점을 0초로 본 시점) 기준 상대 시각이다.
  · CORS: https://shortform-mv-maker.vercel.app + http://localhost:* / http://127.0.0.1:* 만 허용
  · 남용 방지: 15MB 상한, 실제 오디오 시그니처 검사, IP당 시간 10회·하루 30회, 전체 하루 300회
"""
import traceback
import email.parser
import email.policy
import json
import os
import re
import subprocess
import tempfile
import time

MAX_FILE_BYTES = 15 * 1024 * 1024              # 파일 1개 최대 15MB
MAX_BODY_BYTES = MAX_FILE_BYTES + 64 * 1024    # multipart 헤더·경계 여유
MAX_DRAIN_BYTES = 64 * 1024 * 1024             # 413을 돌려줄 때 끝까지 받아주는 상한(클라이언트 연결 끊김 방지)
MAX_SECONDS = 360.0                            # 한 번에 분석하는 최대 길이(초) — 6분(완곡 상한)
MIN_SECONDS = 1.0
MAX_LYRICS_CHARS = 8000

ALLOWED_ORIGIN = "https://shortform-mv-maker.vercel.app"
LOCAL_ORIGIN_REGEX = r"^http://(localhost|127\.0\.0\.1)(:\d+)?$"
_ORIGIN_RE = re.compile(r"^https://shortform-mv-maker\.vercel\.app$|^http://(localhost|127\.0\.0\.1)(:\d+)?$")

RATE_PER_HOUR = 10     # IP당 시간당
RATE_PER_DAY = 30      # IP당 하루
GLOBAL_PER_DAY = 300   # 전체 하루 상한 (과금 폭탄 방지)
KST_OFFSET = 9 * 3600  # 하루 한도는 한국 시간 자정(UTC 15:00)에 초기화
API_VERSION = "1.1.0"
JOB_ID_RE = re.compile(r"^fc-[A-Za-z0-9]{8,80}$")

_LANGS = ("ko", "en", "ja", "zh", "yue", "auto")

_FORMAT_ERROR = "지원하지 않는 형식입니다. MP3, WAV, M4A(MP4), OGG, WebM, FLAC 오디오 파일만 보낼 수 있습니다."
_TOO_LARGE = "파일이 너무 큽니다. 최대 15MB까지 보낼 수 있습니다."
_NO_FILE = "음원 파일이 없습니다. multipart/form-data 의 file 필드에 음원을 담아 보내 주세요."


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


# ------------------------------------------------------------------ 검사 도구 ----
def _origin_allowed(origin):
    return bool(origin and _ORIGIN_RE.match(origin.strip()))


def sniff_audio(data):
    """파일 앞부분 시그니처로 실제 오디오 형식 판별. 지원 외 형식이면 None."""
    if not data or len(data) < 12:
        return None
    if data[:3] == b"ID3":
        return "mp3"
    if data[0] == 0xFF and (data[1] & 0xE0) == 0xE0:      # MP3/ADTS 프레임 동기
        return "mp3"
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[4:8] == b"ftyp":
        return "m4a"
    if data[:4] == b"OggS":
        return "ogg"
    if data[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    if data[:4] == b"fLaC":
        return "flac"
    return None


def _mime_ok(content_type):
    ct = (content_type or "").split(";")[0].strip().lower()
    if not ct:
        return True
    if ct in ("application/octet-stream", "binary/octet-stream"):
        return True
    return ct.startswith("audio/")


def _parse_multipart(content_type, body):
    """multipart/form-data 본문 → (fields, filename, file_mime, file_bytes). 표준 email 파서 사용."""
    head = b"Content-Type: " + content_type.encode("utf-8", "replace") + b"\r\nMIME-Version: 1.0\r\n\r\n"
    msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(head + body)
    if not msg.is_multipart():
        raise ValueError("not multipart")
    fields, filename, file_mime, file_bytes = {}, "", "", None
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not name:
            continue
        fn = part.get_filename()
        payload = part.get_payload(decode=True) or b""
        if name == "file" or fn is not None:
            if file_bytes is None:
                file_bytes, filename = payload, (fn or "")
                file_mime = part.get("Content-Type") or ""
        elif isinstance(name, str):
            fields[name] = payload.decode("utf-8", "replace").strip()
    return fields, filename, file_mime, file_bytes


def _build_lrc(lines):
    out = []
    for ln in lines:
        t = max(0.0, float(ln["start"]))
        m = int(t // 60)
        s = t - 60 * m
        out.append(f"[{m:02d}:{s:05.2f}]{ln['text']}")
    return "\n".join(out)


def _probe(path):
    """ffprobe → (has_audio, duration_sec) 또는 None(읽을 수 없음)."""
    try:
        p = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type:format=duration", "-of", "json", path],
            capture_output=True, timeout=30,
        )
    except subprocess.TimeoutExpired:
        return None
    if p.returncode != 0:
        return None
    try:
        j = json.loads(p.stdout.decode("utf-8", "replace"))
    except Exception:
        return None
    streams = j.get("streams") or []
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    try:
        dur = float((j.get("format") or {}).get("duration") or 0)
    except (TypeError, ValueError):
        dur = 0.0
    return has_audio, dur


def _lyric_api_error(e):
    code = getattr(e, "code", "server")
    table = {
        "no_lyrics": (422, "보컬 가사를 인식하지 못했습니다. 보컬이 들어 있는 구간인지 확인해 주세요."),
        "bad_audio": (422, "음원 파일을 읽을 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요."),
        "audio_timeout": (422, "음원을 읽는 데 시간이 너무 오래 걸립니다. 더 짧은 구간으로 잘라 보내 주세요."),
        "bad_lyrics": (400, "가사를 읽을 수 없습니다. 줄마다 가사를 입력해 주세요."),
        "align_failed": (422, "입력하신 가사와 노래를 맞추지 못했습니다. 가사가 이 구간의 노래와 맞는지 확인해 주세요."),
        "align_low_confidence": (422, "입력하신 가사가 이 노래 구간과 잘 맞지 않습니다. 가사를 확인하거나 보컬이 있는 구간인지 확인해 주세요."),
        "no_model": (500, "음성 인식 모델을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."),
    }
    status, msg = table.get(code, (422, "가사를 추출하지 못했습니다. 다른 구간이나 파일로 다시 시도해 주세요."))
    return ApiError(status, code, msg)


# ---------------------------------------------------------------- 핵심 처리 ----
def run_job(payload):
    """비동기 작업(lyricsync_job) 본체 — payload → 응답 dict. 실패도 예외 대신 {ok:false, code, error, status} 로 돌려준다."""
    t0 = float(payload.get("t0") or time.time())
    try:
        return _process_audio(
            payload["data"], payload["ext"], payload.get("start"), payload.get("duration"),
            payload.get("lyrics") or "", payload.get("lang") or "ko", t0,
        )
    except ApiError as e:
        return {"ok": False, "code": e.code, "error": e.message, "status": e.status}
    except Exception:
        traceback.print_exc()
        return {"ok": False, "code": "server", "error": "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.", "status": 500}


def _process_audio(data, ext, start, duration, lyrics_text, lang, t0):
    """검증을 마친 음원 바이트 → 가사 줄·LRC. 실패는 ApiError 로 던진다."""
    import lyric_align as la

    with tempfile.TemporaryDirectory() as td:
        src = os.path.join(td, "input." + ext)
        with open(src, "wb") as f:
            f.write(data)
        pr = _probe(src)
        if pr is None:
            raise ApiError(422, "bad_audio", "음원 파일을 읽을 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요.")
        has_audio, total = pr
        if not has_audio or total <= 0.05:
            raise ApiError(415, "no_audio_stream", "오디오 트랙이 없는 파일입니다. 음원 파일을 올려 주세요.")

        st = 0.0 if start is None else float(start)
        if st < 0 or st >= max(0.0, total - 0.3):
            raise ApiError(400, "bad_start", f"start 값이 음원 길이({total:.1f}초) 범위를 벗어났습니다.")
        end = total if duration is None else min(total, st + float(duration))
        analyzed = min(end - st, MAX_SECONDS)
        if analyzed < 0.5:
            raise ApiError(400, "bad_duration", "분석할 구간이 너무 짧습니다. duration 을 1초 이상으로 보내 주세요.")

        # 분석 구간만 wav 로 잘라낸다 — 보컬 분리·인식 비용이 구간 길이에 비례해 줄어든다
        wav = os.path.join(td, "clip.wav")
        cmd = ["ffmpeg", "-v", "error", "-y"]
        if st > 0:
            cmd += ["-ss", f"{st:.3f}"]
        cmd += ["-t", f"{analyzed:.3f}", "-i", src, "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", wav]
        try:
            p = subprocess.run(cmd, capture_output=True, timeout=180)
        except subprocess.TimeoutExpired:
            raise ApiError(422, "bad_audio", "음원 구간을 준비하는 데 시간이 너무 오래 걸립니다. 더 짧은 파일로 시도해 주세요.")
        if p.returncode != 0 or not os.path.exists(wav) or os.path.getsize(wav) < 1024:
            raise ApiError(422, "bad_audio", "음원 구간을 준비하지 못했습니다. 파일이 손상되지 않았는지 확인해 주세요.")

        lyrics = (lyrics_text or "").strip()
        try:
            if lyrics:
                texts = [t.strip() for t in re.split(r"\r?\n", lyrics) if t.strip()][:80]
                if not texts:
                    raise ApiError(400, "bad_lyrics", "가사를 읽을 수 없습니다. 줄마다 가사를 입력해 주세요.")
                starts, _med = la.align_lines(wav, texts, analyzed, log=print, lang=lang)
                lines = []
                for i, txt in enumerate(texts):
                    s = float(starts[i])
                    e = float(starts[i + 1]) if i + 1 < len(texts) else min(analyzed, s + 4.0)
                    if e <= s + 0.2:
                        e = min(analyzed, s + 0.8)
                    lines.append({"start": round(s, 2), "end": round(min(e, analyzed), 2), "text": txt[:120]})
                method = "align"
            else:
                raw = la.transcribe_lines(wav, analyzed, log=print, lang=lang)
                lines = [
                    {
                        "start": round(max(0.0, float(x["t"])), 2),
                        "end": round(min(analyzed, float(x["end"])), 2),
                        "text": str(x["text"])[:120],
                    }
                    for x in raw
                ]
                method = "asr"
        except la.LyricError as e:
            raise _lyric_api_error(e)

        if not lines:
            raise ApiError(422, "no_lyrics", "보컬 가사를 인식하지 못했습니다. 보컬이 들어 있는 구간인지 확인해 주세요.")

        return {
            "ok": True,
            "lines": lines,
            "lrc": _build_lrc(lines),
            "text": "\n".join(ln["text"] for ln in lines),
            "duration": round(analyzed, 2),
            "method": method,
            "language": lang,
            "line_count": len(lines),
            "segment_start": round(st, 2),
            "source_duration": round(total, 2),
            "elapsed_sec": round(time.time() - t0, 2),
        }


# ------------------------------------------------------------- 레이트 리밋 ----
def _client_ip(request):
    xff = request.headers.get("x-forwarded-for", "") or ""
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _day_bucket(now):
    return int((now + KST_OFFSET) // 86400)


def _day_retry(now):
    return int(86400 - ((now + KST_OFFSET) % 86400)) + 1


def _rate_limit(store, ip, now):
    """(allowed, info). 허용된 요청만 카운트를 올린다. store: modal.Dict(또는 dict)."""
    hour_bucket = int(now // 3600)
    day_bucket = _day_bucket(now)
    hkey, gkey = f"ip:{ip}", f"global:{day_bucket}"
    try:
        rec = store.get(hkey) or {}
        gc = int(store.get(gkey) or 0)
    except Exception:
        rec, gc = {}, 0
    if not isinstance(rec, dict):
        rec = {}
    if rec.get("h") != hour_bucket:
        rec["h"], rec["hc"] = hour_bucket, 0
    if rec.get("d") != day_bucket:
        rec["d"], rec["dc"] = day_bucket, 0
    hc, dc = int(rec.get("hc", 0)), int(rec.get("dc", 0))
    retry_h = int(3600 - (now % 3600)) + 1
    retry_d = _day_retry(now)
    info = {
        "remaining_hour": max(0, RATE_PER_HOUR - hc),
        "remaining_day": max(0, RATE_PER_DAY - dc),
        "retry_after": 0,
    }
    if hc >= RATE_PER_HOUR:
        info.update(retry_after=retry_h, message=f"시간당 요청 한도({RATE_PER_HOUR}회)를 초과했습니다. 약 {max(1, retry_h // 60)}분 후 다시 시도해 주세요.")
        return False, info
    if dc >= RATE_PER_DAY:
        info.update(retry_after=retry_d, message=f"하루 요청 한도({RATE_PER_DAY}회)를 초과했습니다. 내일 다시 시도해 주세요.")
        return False, info
    if gc >= GLOBAL_PER_DAY:
        info.update(retry_after=retry_d, message="오늘 전체 무료 사용 한도를 모두 사용했어요. 내일 다시 시도해 주세요.")
        return False, info
    rec.update(hc=hc + 1, dc=dc + 1, t=now)
    try:
        store.put(hkey, rec)
        store.put(gkey, gc + 1)
    except Exception:
        pass
    info["remaining_hour"] = max(0, RATE_PER_HOUR - rec["hc"])
    info["remaining_day"] = max(0, RATE_PER_DAY - rec["dc"])
    return True, info


_last_cleanup = {"t": 0.0}


def _maybe_cleanup(store, now):
    """2일 지난 IP 기록 가끔 정리(컨테이너당 1시간에 한 번, 1000개 넘을 때만)."""
    if now - _last_cleanup["t"] < 3600:
        return
    _last_cleanup["t"] = now
    try:
        if store.len() > 1000:
            for k, v in store.items():
                if isinstance(k, str) and k.startswith("ip:") and isinstance(v, dict) and now - float(v.get("t", 0)) > 172800:
                    try:
                        store.pop(k)
                    except Exception:
                        pass
    except Exception:
        pass


# ------------------------------------------------------------------ FastAPI ----
def build_app(store, job_spawn=None, job_poll=None):
    """store: 레이트 리밋 저장소(modal.Dict 또는 dict).
    job_spawn(payload) -> job_id 가 있으면 v1.1 비동기 작업 모드 (POST 202 → GET /result/{job_id}).
    job_poll(job_id) -> (결과 dict 또는 None, 완료 여부 bool)."""
    from fastapi import FastAPI, Request
    from fastapi.responses import JSONResponse
    from starlette.concurrency import run_in_threadpool
    from starlette.middleware.cors import CORSMiddleware

    web = FastAPI(title="K-AI MUSIC lyric sync API", docs_url=None, redoc_url=None, openapi_url=None)
    web.add_middleware(
        CORSMiddleware,
        allow_origins=[ALLOWED_ORIGIN],
        allow_origin_regex=LOCAL_ORIGIN_REGEX,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "X-Requested-With"],
        max_age=600,
    )

    def fail(status, code, message, headers=None):
        return JSONResponse({"ok": False, "code": code, "error": message}, status_code=status, headers=headers)

    @web.get("/health")
    async def health():
        return {"ok": True, "service": "kaimusic-video-lyricsync", "version": API_VERSION, "time": int(time.time()),
                "mode": "async" if job_spawn is not None else "sync",
                "limits": {"max_file_mb": MAX_FILE_BYTES // (1024 * 1024), "per_hour": RATE_PER_HOUR, "per_day": RATE_PER_DAY}}

    @web.get("/result/{job_id}")
    async def result(job_id: str):
        """비동기 분석 작업 결과 폴링 — 완료 전이면 202 pending, 완료면 200 (성공 또는 {ok:false, code, error})."""
        if job_poll is None:
            return fail(404, "not_found", "이 서버는 비동기 작업 결과 조회를 쓰지 않습니다.")
        if not JOB_ID_RE.match(job_id or ""):
            return fail(400, "bad_job", "작업 번호(job_id)가 올바르지 않습니다.")
        try:
            res, done = await run_in_threadpool(job_poll, job_id)
        except Exception:
            traceback.print_exc()
            return fail(500, "server", "작업 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.")
        if not done:
            return JSONResponse({"ok": True, "pending": True, "job_id": job_id}, status_code=202)
        if isinstance(res, dict) and res.get("ok"):
            return JSONResponse(res)
        if isinstance(res, dict) and res.get("code") and res.get("error"):
            return JSONResponse({"ok": False, "code": str(res.get("code")), "error": str(res.get("error"))})
        return JSONResponse({"ok": False, "code": "server", "error": "분석 작업이 실패했습니다. 잠시 후 다시 시도해 주세요."})

    async def sync(request: Request):
        t0 = time.time()
        cl = request.headers.get("content-length")
        cl_too_big = False
        if cl:
            try:
                n = int(cl)
                if n > MAX_DRAIN_BYTES:
                    return fail(413, "too_large", _TOO_LARGE)
                cl_too_big = n > MAX_BODY_BYTES
            except ValueError:
                pass
        # 15MB 초과여도 본문을 끝까지 받아 버린 뒤 413을 돌려준다 — 도중에 끊으면 클라이언트가 응답 대신 연결 오류를 본다
        buf = bytearray()
        total = 0
        too_big = cl_too_big
        async for chunk in request.stream():
            total += len(chunk)
            if not too_big:
                buf.extend(chunk)
                if len(buf) > MAX_BODY_BYTES:
                    too_big = True
                    buf = bytearray()
            elif total > MAX_DRAIN_BYTES:
                break
        if too_big:
            return fail(413, "too_large", _TOO_LARGE)
        # 본문을 끝까지 받은 뒤 Origin 검사 — 일찍 끊으면 클라이언트가 403 대신 연결 오류를 본다
        origin = (request.headers.get("origin") or "").strip()
        if origin and not _origin_allowed(origin):
            return fail(403, "origin_not_allowed", "이 API는 숏폼 MV 메이커(https://shortform-mv-maker.vercel.app)에서만 호출할 수 있습니다.")
        raw = bytes(buf)
        if not raw:
            return fail(400, "no_file", _NO_FILE)

        ctype = request.headers.get("content-type", "") or ""
        ctype_main = ctype.split(";")[0].strip().lower()
        file_mime, lyrics_text, lang_raw = "", "", ""
        if ctype_main == "multipart/form-data":
            try:
                fields, _filename, file_mime, data = _parse_multipart(ctype, raw)
            except Exception:
                return fail(400, "bad_request", "요청 형식이 잘못되었습니다. multipart/form-data 의 file 필드에 음원을 담아 보내 주세요.")
            if not data:
                return fail(400, "no_file", _NO_FILE)
            start_raw = fields.get("start")
            dur_raw = fields.get("duration")
            lyrics_text = fields.get("lyrics") or ""
            lang_raw = fields.get("lang") or ""
        else:
            if ctype_main and not _mime_ok(ctype_main):
                return fail(415, "unsupported_type", _FORMAT_ERROR)
            data = raw
            q = request.query_params
            start_raw, dur_raw = q.get("start"), q.get("duration")
            lyrics_text = q.get("lyrics") or ""
            lang_raw = q.get("lang") or ""

        if len(data) > MAX_FILE_BYTES:
            return fail(413, "too_large", _TOO_LARGE)
        if file_mime and not _mime_ok(file_mime):
            return fail(415, "unsupported_type", _FORMAT_ERROR)
        ext = sniff_audio(data)
        if not ext:
            return fail(415, "unsupported_type", _FORMAT_ERROR)

        def _num(v, name):
            if v is None or str(v).strip() == "":
                return None
            try:
                return float(str(v).strip())
            except ValueError:
                raise ApiError(400, "bad_request", f"{name} 값은 숫자(초)로 보내 주세요.")

        try:
            start = _num(start_raw, "start")
            duration = _num(dur_raw, "duration")
        except ApiError as e:
            return fail(e.status, e.code, e.message)
        if start is not None and (start < 0 or start != start or start == float("inf")):
            return fail(400, "bad_start", "start 는 0 이상의 숫자(초)여야 합니다.")
        if duration is not None and not (MIN_SECONDS <= duration <= MAX_SECONDS):
            return fail(400, "bad_duration", f"duration 은 {int(MIN_SECONDS)}~{int(MAX_SECONDS)}초 사이로 보내 주세요.")
        lang = (lang_raw or "ko").strip().lower() or "ko"
        if lang not in _LANGS:
            return fail(400, "bad_lang", "lang 은 ko, en, ja, zh, yue, auto 중 하나만 쓸 수 있습니다.")
        if len(lyrics_text) > MAX_LYRICS_CHARS:
            return fail(413, "lyrics_too_long", f"가사가 너무 깁니다. {MAX_LYRICS_CHARS}자 이하로 보내 주세요.")

        now = time.time()
        _maybe_cleanup(store, now)
        allowed, rinfo = _rate_limit(store, _client_ip(request), now)
        rheaders = {
            "X-RateLimit-Limit-Hour": str(RATE_PER_HOUR),
            "X-RateLimit-Remaining-Hour": str(rinfo["remaining_hour"]),
            "X-RateLimit-Limit-Day": str(RATE_PER_DAY),
            "X-RateLimit-Remaining-Day": str(rinfo["remaining_day"]),
        }
        if not allowed:
            rheaders["Retry-After"] = str(rinfo["retry_after"])
            return JSONResponse(
                {"ok": False, "code": "rate_limited", "error": rinfo["message"], "retry_after_sec": rinfo["retry_after"],
                 "limit_hour": RATE_PER_HOUR, "limit_day": RATE_PER_DAY},
                status_code=429, headers=rheaders,
            )

        if job_spawn is not None:
            # v1.1 — 무거운 분석은 Modal 함수(lyricsync_job)로 띄우고 바로 202 로 답한다(150초 HTTP 상한·CORS 문제 회피)
            payload = {"data": data, "ext": ext, "start": start, "duration": duration,
                       "lyrics": lyrics_text, "lang": lang, "t0": t0}
            try:
                call = await run_in_threadpool(job_spawn, payload)
                job_id = getattr(call, "object_id", None) or str(call)
            except Exception:
                traceback.print_exc()
                return JSONResponse({"ok": False, "code": "server", "error": "분석 작업을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요."},
                                    status_code=500, headers=rheaders)
            return JSONResponse({"ok": True, "pending": True, "job_id": job_id}, status_code=202, headers=rheaders)

        try:
            out = await run_in_threadpool(_process_audio, data, ext, start, duration, lyrics_text, lang, t0)
        except ApiError as e:
            return JSONResponse({"ok": False, "code": e.code, "error": e.message}, status_code=e.status, headers=rheaders)
        except Exception:
            traceback.print_exc()
            return JSONResponse({"ok": False, "code": "server", "error": "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."},
                                status_code=500, headers=rheaders)
        return JSONResponse(out, headers=rheaders)

    web.add_api_route("/", sync, methods=["POST"])
    web.add_api_route("/sync", sync, methods=["POST"])
    return web
