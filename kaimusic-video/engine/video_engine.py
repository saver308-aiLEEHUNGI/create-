"""kaimusic-video — 완곡 가사 영상(16:9 1920×1080 30fps) 렌더 · 완성본 검증 · 유튜브 업로드 엔진.

이 파일은 Modal 컨테이너 안에서 실행된다. 순수 파이썬 표준 라이브러리 + ffmpeg/ffprobe 만 쓴다.
- render_video(job, workdir)  : 원곡(R2 presigned GET) + 한·영 2줄 ASS 자막 → MP4 + 썸네일 → presigned PUT
- probe_upload(src_url, ...)  : 완성본 MP4 메타·해상도·길이·오디오 트랙 검증(+썸네일)
- upload_youtube(payload, …)  : YouTube Data API v3 videos.insert (resumable) + 썸네일(선택)
"""
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

W, H, FPS = 1920, 1080, 30
FONTS_DIR = os.environ.get("VIDEO_FONTS_DIR", "/fonts")
ALLOWED_HOSTS = ("r2.cloudflarestorage.com",)
MAX_AUDIO_BYTES = 320 * 1024 * 1024
MAX_COVER_BYTES = 20 * 1024 * 1024
MAX_VIDEO_BYTES = 500 * 1024 * 1024
MAX_YOUTUBE_BYTES = 600 * 1024 * 1024
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"
YOUTUBE_THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId="

# 단색·그라데이션 4종 (경로 ① 자동 생성 기본 배경)
GRADIENTS = {
    "gradient1": ("0x0b1026", "0x3a1c71"),   # 미드나잇 블루
    "gradient2": ("0x2b1055", "0xc45a6a"),   # 노을 핑크
    "gradient3": ("0x051923", "0x0582ca"),   # 딥 틸 블루
    "gradient4": ("0x1a1408", "0xb08d2b"),   # 골드 스튜디오
}
FONT_KO = {"pretendard": "Pretendard", "myeongjo": "NanumMyeongjo"}


class VideoError(Exception):
    """사용자/작업 사유를 code 로 남긴다 (too_big · bad_video · render_failed · auth · youtube_quota …)"""

    def __init__(self, code: str, message: str = ""):
        super().__init__(message or code)
        self.code = code


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_http = urllib.request.build_opener(_NoRedirect)


def check_host(url: str) -> None:
    u = urllib.parse.urlparse(url)
    h = u.hostname or ""
    if u.scheme != "https" or not any(h == a or h.endswith("." + a) for a in ALLOWED_HOSTS):
        raise VideoError("bad_host", "허용되지 않은 저장소 주소")


def _open(url: str, timeout: int = 120):
    check_host(url)
    return _http.open(url, timeout=timeout)


def download(url: str, dest: str, limit: int, timeout: int = 300) -> int:
    """R2 presigned GET → 로컬 파일. 크기 상한을 넘으면 too_big."""
    check_host(url)
    n = 0
    with _http.open(url, timeout=timeout) as r, open(dest, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            n += len(b)
            if n > limit:
                raise VideoError("too_big", "파일이 너무 큽니다.")
            f.write(b)
    if n == 0:
        raise VideoError("bad_file", "빈 파일입니다.")
    return n


def put_file(url: str, path: str, ctype: str, timeout: int = 600) -> None:
    check_host(url)
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        req = urllib.request.Request(url, data=f, method="PUT", headers={"content-type": ctype, "content-length": str(size)})
        _http.open(req, timeout=timeout).read()


def put_bytes(url: str, data: bytes, ctype: str, timeout: int = 120) -> None:
    check_host(url)
    req = urllib.request.Request(url, data=data, method="PUT", headers={"content-type": ctype})
    _http.open(req, timeout=timeout).read()


def _run(args, cwd=None, timeout: int = 500) -> subprocess.CompletedProcess:
    p = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if p.returncode != 0:
        raise VideoError("ffmpeg", (p.stderr or b"").decode("utf-8", "replace")[-600:])
    return p


# ------------------------------------------------------------------ 자막(ASS) ----
def fmt_ass_time(sec: float) -> str:
    """ASS 타임스탬프 H:MM:SS.cc (1/100초)"""
    sec = max(0.0, float(sec))
    cs = int(round(sec * 100))
    h, cs = divmod(cs, 360000)
    m, cs = divmod(cs, 6000)
    s, cs = divmod(cs, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def clean_text(t) -> str:
    s = re.sub(r"\s+", " ", str(t or "")).strip()
    return s.replace("{", "｛").replace("}", "｝")


def even_schedule(count: int, duration: float):
    """가사만 있고 시간이 없을 때 균등 배분(폴백). 줄당 최소 2초 보장 시도."""
    if count <= 0:
        return []
    step = duration / count
    return [(round(i * step, 2), round(duration if i == count - 1 else (i + 1) * step, 2)) for i in range(count)]


def normalize_lines(lines, duration: float):
    """[{t,end,text,text_en}] → 시간 오름차순 · 범위 보정. 비어 있으면 []."""
    out = []
    for i, ln in enumerate(lines or []):
        if not isinstance(ln, dict):
            continue
        text = clean_text(ln.get("text"))
        text_en = clean_text(ln.get("text_en"))
        if not text and not text_en:
            continue
        try:
            t = float(ln.get("t", 0))
        except (TypeError, ValueError):
            t = 0.0
        try:
            end = float(ln.get("end")) if ln.get("end") is not None else None
        except (TypeError, ValueError):
            end = None
        t = min(max(0.0, t), max(0.0, duration - 0.2))
        out.append({"t": t, "end": end, "text": text, "text_en": text_en, "i": i})
    out.sort(key=lambda x: (x["t"], x["i"]))
    dur = max(0.5, duration)
    for k, ln in enumerate(out):
        nxt = out[k + 1]["t"] if k + 1 < len(out) else dur
        end = ln["end"] if ln["end"] is not None and ln["end"] > ln["t"] + 0.05 else nxt
        end = min(max(end, ln["t"] + 0.25), dur)
        ln["end"] = end
    return out


def build_ass(lines, duration: float, font: str = "pretendard") -> str:
    """한·영 2줄 병행 자막 ASS. 한글은 크게 아래쪽(위 줄), 영어는 작은 반투명(아래 줄)."""
    ko_font = FONT_KO.get(font, "Pretendard")
    norm = normalize_lines(lines, duration)
    head = (
        "[Script Info]\n"
        "ScriptType: v4.00+\n"
        f"PlayResX: {W}\n"
        f"PlayResY: {H}\n"
        "WrapStyle: 0\n"
        "ScaledBorderAndShadow: yes\n"
        "YCbCr Matrix: TV.709\n"
        "\n"
        "[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        # 한글 가사: 62px · 흰색 · 검정 외곽선 3 · 하단 중앙 · 화면 아래에서 195px 위
        f"Style: Ko,{ko_font},62,&H00FFFFFF,&H000000FF,&H66000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,150,150,195,1\n"
        # 영어 병행 가사: 38px · 반투명(약 69% 불투명) · 한글 아래 줄
        "Style: En,Pretendard,38,&H50FFFFFF,&H000000FF,&H66000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,150,150,118,1\n"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    rows = []
    for ln in norm:
        s, e = fmt_ass_time(ln["t"]), fmt_ass_time(ln["end"])
        if s == e:
            continue
        if ln["text"]:
            rows.append(f"Dialogue: 0,{s},{e},Ko,,0,0,0,,{{\\fad(300,300)}}{ln['text']}")
        if ln["text_en"]:
            rows.append(f"Dialogue: 1,{s},{e},En,,0,0,0,,{{\\fad(300,300)}}{ln['text_en']}")
    return head + "\n".join(rows) + ("\n" if rows else "")


# ------------------------------------------------------------- ffmpeg 렌더 ---------
def make_gradient_png(style: str, dest: str) -> None:
    c0, c1 = GRADIENTS.get(style or "", GRADIENTS["gradient1"])
    src = f"gradients=s={W}x{H}:c0={c0}:c1={c1}:x0=0:y0=0:x1={W}:y1={H}:d=1"
    _run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", src, "-frames:v", "1", dest], timeout=120)


def _sub_filter(with_subs: bool, watermark: bool) -> str:
    parts = []
    if with_subs:
        parts.append(f"subtitles=lyrics.ass:fontsdir={FONTS_DIR}")
    if watermark:
        parts.append(
            f"drawtext=fontfile={FONTS_DIR}/Pretendard-Bold.ttf:text='K-AI MUSIC':x=56:y=42:fontsize=34:"
            "fontcolor=white@0.72:borderw=2:bordercolor=black@0.35"
        )
    return ",".join(parts)


def render_video(job: dict, workdir: str, log=print) -> dict:
    """완곡 가사 영상 1곡을 렌더해 upload_urls 로 올린다. 결과 요약 dict 를 돌려준다."""
    t0 = time.time()
    dur = float(job.get("duration_sec") or 0)
    if not (30.0 <= dur <= 600.0):
        raise VideoError("bad_duration", "곡 길이가 영상 제작 범위를 벗어났습니다.")
    opts = job.get("options") or {}
    font = opts.get("font") if opts.get("font") in FONT_KO else "pretendard"
    watermark = bool(opts.get("watermark"))
    lines = job.get("lines") or []
    if not lines and job.get("lyrics"):
        texts = [clean_text(x) for x in str(job.get("lyrics")).splitlines() if clean_text(x)]
        ens = [clean_text(x) for x in str(job.get("lyrics_en") or "").splitlines() if clean_text(x)]
        sched = even_schedule(len(texts), dur)
        lines = [
            {"t": sched[i][0], "end": sched[i][1], "text": texts[i], "text_en": ens[i] if i < len(ens) else ""}
            for i in range(len(texts))
        ]

    ass_name = "lyrics.ass"
    with open(os.path.join(workdir, ass_name), "w", encoding="utf-8") as f:
        f.write(build_ass(lines, dur, font))
    has_subs = bool(normalize_lines(lines, dur))

    log("원곡 내려받는 중")
    download(job["audio_url"], os.path.join(workdir, "song.bin"), MAX_AUDIO_BYTES)

    bg_mode = "cover" if job.get("cover_url") else "gradient"
    if job.get("bg_video_url"):
        log("배경 영상 내려받는 중")
        download(job["bg_video_url"], os.path.join(workdir, "bg.bin"), MAX_VIDEO_BYTES)
        bg_mode = "video"
        inputs = ["-stream_loop", "-1", "-i", "bg.bin", "-i", "song.bin"]
        chain = (
            f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},setsar=1,format=yuv420p"
            + ("," + _sub_filter(has_subs, watermark) if _sub_filter(has_subs, watermark) else "")
            + "[v]"
        )
    elif bg_mode == "cover":
        log("커버 이미지 내려받는 중")
        download(job["cover_url"], os.path.join(workdir, "cover.bin"), MAX_COVER_BYTES)
        inputs = ["-loop", "1", "-framerate", str(FPS), "-i", "cover.bin", "-i", "song.bin"]
        chain = (
            f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
            f"zoompan=z='min(zoom+0.00012,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={W}x{H}:fps={FPS},setsar=1,format=yuv420p"
            + ("," + _sub_filter(has_subs, watermark) if _sub_filter(has_subs, watermark) else "")
            + "[v]"
        )
    else:
        log("그라데이션 배경 준비 중")
        make_gradient_png(str(opts.get("bg") or "gradient1"), os.path.join(workdir, "cover.png"))
        inputs = ["-loop", "1", "-framerate", str(FPS), "-i", "cover.png", "-i", "song.bin"]
        chain = (
            f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
            f"zoompan=z='min(zoom+0.00012,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={W}x{H}:fps={FPS},setsar=1,format=yuv420p"
            + ("," + _sub_filter(has_subs, watermark) if _sub_filter(has_subs, watermark) else "")
            + "[v]"
        )

    log("인코딩 시작 (" + bg_mode + ")")
    args = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        *inputs,
        "-filter_complex", chain,
        "-map", "[v]", "-map", "1:a:0",
        "-t", f"{dur:.3f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60",
        "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", "out.mp4",
    ]
    _run(args, cwd=workdir, timeout=540)

    info = ffprobe_file(os.path.join(workdir, "out.mp4"))
    if info["width"] != W or info["height"] != H or not info["has_audio"]:
        raise VideoError("render_failed", f"결과 확인 실패 {info}")
    if abs(info["duration"] - dur) > 2.0:
        raise VideoError("render_failed", f"길이 불일치 {info['duration']} vs {dur}")

    log("썸네일 만드는 중")
    _run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{min(3.0, max(0.0, dur / 2)):.2f}", "-i", "out.mp4",
         "-frames:v", "1", "-q:v", "3", "thumb.jpg"],
        cwd=workdir, timeout=120,
    )

    mp4_path = os.path.join(workdir, "out.mp4")
    sha = _sha256_file(mp4_path)
    size = os.path.getsize(mp4_path)
    log("결과 올리는 중 (" + f"{size / 1048576:.1f}MB)")
    uploads = job.get("upload_urls") or {}
    if uploads.get("mp4"):
        put_file(uploads["mp4"], mp4_path, "video/mp4")
    if uploads.get("thumb"):
        put_file(uploads["thumb"], os.path.join(workdir, "thumb.jpg"), "image/jpeg")

    keys = job.get("result_keys") or {}
    return {
        "mp4_key": keys.get("mp4_key"),
        "thumb_key": keys.get("thumb_key"),
        "bytes": size,
        "width": info["width"],
        "height": info["height"],
        "duration_sec": round(info["duration"], 2),
        "fps": info["fps"],
        "has_audio": info["has_audio"],
        "audio_codec": info["audio_codec"],
        "video_codec": info["video_codec"],
        "seconds": round(time.time() - t0),
        "sha256": sha,
        "bg": bg_mode,
        "font": font,
        "watermark": watermark,
        "lines": len(normalize_lines(lines, dur)),
        "english_lines": sum(1 for x in normalize_lines(lines, dur) if x["text_en"]),
    }


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def ffprobe_file(path: str) -> dict:
    p = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60,
    )
    if p.returncode != 0:
        raise VideoError("bad_file", "영상 파일을 읽을 수 없습니다.")
    try:
        d = json.loads(p.stdout.decode("utf-8", "replace"))
    except Exception:
        raise VideoError("bad_file", "영상 정보를 해석할 수 없습니다.")
    streams = d.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    fmt = d.get("format") or {}
    try:
        dur = float(fmt.get("duration") or (v or {}).get("duration") or 0)
    except (TypeError, ValueError):
        dur = 0.0
    try:
        fps_s = (v or {}).get("avg_frame_rate") or "0/1"
        num, den = fps_s.split("/")
        fps = round(float(num) / float(den), 2) if float(den) else 0.0
    except Exception:
        fps = 0.0
    return {
        "width": int((v or {}).get("width") or 0),
        "height": int((v or {}).get("height") or 0),
        "duration": round(dur, 2),
        "fps": fps,
        "has_video": v is not None,
        "has_audio": a is not None,
        "video_codec": (v or {}).get("codec_name"),
        "audio_codec": (a or {}).get("codec_name"),
        "format": fmt.get("format_name") or "",
        "bytes": int(fmt.get("size") or 0),
    }


# ------------------------------------------------------- 경로 ③ 완성본 검증 --------
def probe_upload(src_url: str, workdir: str, thumb_url: str = None, log=print) -> dict:
    """이미 완성된 본인 영상(MP4 등)을 받아 메타·해상도·길이·오디오를 가볍게 검증한다(렌더 0원)."""
    path = os.path.join(workdir, "source.bin")
    log("완성본 내려받는 중")
    download(src_url, path, MAX_VIDEO_BYTES)
    info = ffprobe_file(path)
    out = {
        "ok": False, "width": info["width"], "height": info["height"], "duration_sec": info["duration"],
        "fps": info["fps"], "has_video": info["has_video"], "has_audio": info["has_audio"],
        "video_codec": info["video_codec"], "audio_codec": info["audio_codec"],
        "format": info["format"], "bytes": os.path.getsize(path),
    }
    if not info["has_video"]:
        out["error"] = "no_video"
        return out
    if not info["has_audio"]:
        out["error"] = "no_audio"
        return out
    if info["duration"] < 5:
        out["error"] = "too_short"
        return out
    if info["duration"] > 900:
        out["error"] = "too_long"
        return out
    if info["width"] < 240 or info["height"] < 180:
        out["error"] = "bad_video"
        return out
    if thumb_url:
        try:
            _run(
                ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{min(2.0, info['duration'] / 2):.2f}",
                 "-i", path, "-frames:v", "1", "-q:v", "3", "thumb.jpg"],
                cwd=workdir, timeout=120,
            )
            put_file(thumb_url, os.path.join(workdir, "thumb.jpg"), "image/jpeg")
            out["thumb_uploaded"] = True
        except Exception as e:  # 썸네일 실패는 검증 결과에 영향 없음
            log("썸네일 실패", type(e).__name__)
    out["ok"] = True
    return out


# ----------------------------------------------------------- YouTube 업로드 -------
def _yt_error(code: int, body: str) -> str:
    if code == 401:
        return "auth"
    if code == 403:
        return "youtube_quota" if "quotaExceeded" in body else "forbidden"
    if code == 400:
        return "bad_request"
    return "server"


def upload_youtube(payload: dict, workdir: str, log=print) -> dict:
    """R2 의 MP4 를 YouTube Data API v3 videos.insert(resumable) 로 회원 본인 채널에 올린다.

    payload: {video_url, access_token, title, description, tags[], privacy_status,
              category_id('10'), made_for_kids(false), contains_synthetic_media(true),
              thumb_url(선택), upload_id}
    """
    token = str(payload.get("access_token") or "")
    if not token:
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": "auth"}
    path = os.path.join(workdir, "video.mp4")
    log("올릴 영상 내려받는 중")
    try:
        download(payload["video_url"], path, MAX_YOUTUBE_BYTES)
    except VideoError as e:
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": e.code}
    size = os.path.getsize(path)

    privacy = payload.get("privacy_status") if payload.get("privacy_status") in ("private", "unlisted", "public") else "private"
    meta = {
        "snippet": {
            "title": str(payload.get("title") or "")[:100],
            "description": str(payload.get("description") or "")[:5000],
            "tags": [str(t)[:100] for t in (payload.get("tags") or [])][:30],
            "categoryId": str(payload.get("category_id") or "10"),
            "defaultLanguage": "ko",
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": bool(payload.get("made_for_kids", False)),
            # AI 생성 음악 고지 — 항상 true 로 전송한다
            "containsSyntheticMedia": True,
        },
    }
    init_req = urllib.request.Request(
        YOUTUBE_UPLOAD_URL,
        data=json.dumps(meta, ensure_ascii=False).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Length": str(size),
            "X-Upload-Content-Type": "video/mp4",
        },
    )
    try:
        r = _http.open(init_req, timeout=60)
        location = r.headers.get("Location") or r.headers.get("location")
        r.read()
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        log("YouTube 세션 실패", e.code)
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": _yt_error(e.code, body)}
    except Exception as e:
        log("YouTube 세션 오류", type(e).__name__)
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": "server"}
    if not location:
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": "server"}

    # ── resumable 청크 업로드 (8MB = 256KB 배수) ───────────────────────────────
    CHUNK = 8 * 1024 * 1024
    offset = 0
    result_json = None
    attempts = 0
    f = open(path, "rb")
    try:
        while offset < size and attempts < 8:
            f.seek(offset)
            chunk = f.read(CHUNK)
            end = offset + len(chunk) - 1
            req = urllib.request.Request(
                location,
                data=chunk,
                method="PUT",
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "video/mp4",
                    "Content-Length": str(len(chunk)),
                    "Content-Range": f"bytes {offset}-{end}/{size}",
                },
            )
            try:
                resp = _http.open(req, timeout=300)
                code = resp.status
                raw = resp.read()
            except urllib.error.HTTPError as e:
                code = e.code
                raw = e.read()
                if code == 308:
                    rng = e.headers.get("Range") or e.headers.get("range")
                    if rng and "-" in rng:
                        try:
                            offset = int(rng.split("-")[1]) + 1
                        except ValueError:
                            pass
                    continue
                if code in (429, 500, 502, 503, 504):
                    attempts += 1
                    time.sleep(min(16, 2 ** attempts))
                    # 업로드 상태 조회(빈 PUT + Content-Range */size) 로 이어 올릴 위치를 확인
                    try:
                        q = urllib.request.Request(
                            location, data=b"", method="PUT",
                            headers={"Authorization": f"Bearer {token}", "Content-Length": "0", "Content-Range": f"bytes */{size}"},
                        )
                        qr = _http.open(q, timeout=60)
                        offset = int(qr.headers.get("Range", "bytes=0--1").split("-")[1]) + 1 if qr.headers.get("Range") else 0
                    except urllib.error.HTTPError as qe:
                        if qe.code == 308:
                            rng = qe.headers.get("Range") or ""
                            if "-" in rng:
                                try:
                                    offset = int(rng.split("-")[1]) + 1
                                except ValueError:
                                    pass
                        elif qe.code in (200, 201):
                            result_json = json.loads(qe.read().decode("utf-8", "replace"))
                            break
                    continue
                body = raw.decode("utf-8", "replace")
                log("YouTube 업로드 실패", code)
                return {"ok": False, "upload_id": payload.get("upload_id"), "error": _yt_error(code, body)}
            if code in (200, 201):
                result_json = json.loads(raw.decode("utf-8", "replace") or "{}")
                break
            if code == 308:
                rng = resp.headers.get("Range") or resp.headers.get("range")
                if rng and "-" in rng:
                    offset = int(rng.split("-")[1]) + 1
                else:
                    offset = end + 1
                continue
            return {"ok": False, "upload_id": payload.get("upload_id"), "error": "server"}
    finally:
        f.close()

    if not result_json or not result_json.get("id"):
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": "server"}
    video_id = result_json["id"]

    # 썸네일 설정(같은 youtube.upload 스코프) — 실패해도 업로드 결과에는 영향 없음
    thumb_url = payload.get("thumb_url")
    if thumb_url:
        try:
            tpath = os.path.join(workdir, "thumb.jpg")
            download(thumb_url, tpath, 4 * 1024 * 1024)
            tdata = open(tpath, "rb").read()
            treq = urllib.request.Request(
                YOUTUBE_THUMB_URL + urllib.parse.quote(video_id),
                data=tdata, method="POST",
                headers={"Authorization": f"Bearer {token}", "Content-Type": "image/jpeg", "Content-Length": str(len(tdata))},
            )
            _http.open(treq, timeout=60).read()
        except Exception as e:
            log("썸네일 설정 실패", type(e).__name__)

    return {
        "ok": True, "upload_id": payload.get("upload_id"), "video_id": video_id,
        "privacy_status": privacy, "bytes": size, "title": meta["snippet"]["title"],
    }
