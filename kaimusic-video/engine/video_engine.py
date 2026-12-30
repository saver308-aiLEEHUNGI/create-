"""kaimusic-video — 완곡 가사 영상(16:9 1920×1080 30fps) 렌더 · 완성본 검증 · 유튜브 업로드 엔진.

이 파일은 Modal 컨테이너 안에서 실행된다. 기본은 파이썬 표준 라이브러리 + ffmpeg/ffprobe,
배경 80종 PNG 캔버스(np)와 에너지 기반 자동 싱크(np)·SenseVoice 정렬(lyric_align)만 무거운 의존성을 쓴다.
- render_video(job, workdir)  : 원곡(R2 presigned GET) + 한·영 2줄 ASS 자막 → MP4 + 썸네일 → presigned PUT
- probe_upload(src_url, ...)  : 완성본 MP4 메타·해상도·길이·오디오 트랙 검증(+썸네일)
- upload_youtube(payload, …)  : YouTube Data API v3 videos.insert (resumable) + 썸네일(선택)

자동 싱크 3단 사다리(경로 ①②):
  1단 가사 없음      → 보컬 분리 + SenseVoice 받아쓰기로 가사·시각 자동 생성(실패 시 자막 없음)
  2단 글자만 있음    → 보컬 강제 정렬(가사↔노래) → 안 되면 에너지/저음량 구간(VAD) 배분 → 안 되면 균등 배분
  3단 LRC·SRT·직접  → 적어 준 시각을 그대로 사용
"""
import hashlib
import http.client
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

from backgrounds import (
    BACKGROUNDS,
    DEFAULT_BG,
    GRADIENTS,
    H as BG_H,
    W as BG_W,
    make_background_png,
    motion_filter,
    normalize_bg_id,
)

W, H, FPS = 1920, 1080, 30
FONTS_DIR = os.environ.get("VIDEO_FONTS_DIR", "/fonts")
ALLOWED_HOSTS = ("r2.cloudflarestorage.com",)
MAX_AUDIO_BYTES = 320 * 1024 * 1024
MAX_COVER_BYTES = 20 * 1024 * 1024
MAX_VIDEO_BYTES = 500 * 1024 * 1024
MAX_YOUTUBE_BYTES = 600 * 1024 * 1024
MAX_SRC_PIXELS = 8192 * 4320      # 회원 영상 해상도 상한(8K) — 초고해상도 한 장으로 메모리를 다 쓰는 것을 막는다
ENCODE_TIMEOUT = 840              # 6분 곡 + 4K 60fps 배경까지 고려 (modal_app.py render_video timeout 보다 짧아야 한다)
SMART_SYNC_MAX_SEC = 420          # 자동 싱크(보컬 분리+받아쓰기)는 이 길이까지만 시도 — 렌더 상한 360초 + 여유
# 회원이 올린 영상은 확장자만 믿지 않는다 — MP4/MOV·WEBM 만 열고, 파일 안에서 다른 주소·파일을 불러오지 못하게 한다
SAFE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"]
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status"
YOUTUBE_THUMB_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId="

# 배경 80종(8 카테고리 × 10종, 예전 gradient1~4 포함) — backgrounds.py 가 정본
#   BACKGROUNDS[id] = {name, cat, colors, angle, glows, vignette, effects, motion, scrim}
DEFAULT_LEAD_SEC = 0.5
MAX_LEAD_SEC = 1.5
FONT_KO = {"pretendard": "Pretendard", "myeongjo": "NanumMyeongjo"}
NEXT_FONT_SIZE = 40
NEXT_STYLE_COLOR = "&H59FFFFFF"   # 다음 줄 미리보기 — 약 35% 불투명 흰색(은은하게)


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
    try:
        p = subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise VideoError("timeout", "인코딩 시간 초과")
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
    # 역슬래시는 ASS 에서 \\N(줄바꿈) 같은 명령이 되므로 전각으로 바꾼다
    return s.replace("\\", "＼").replace("{", "｛").replace("}", "｝")


def _width(s: str) -> float:
    """글자 폭 어림값(ASS 글자 크기 1 기준, Pretendard 실측에 여유를 더한 값)"""
    return sum(0.8 if ord(c) >= 0x1100 else 0.22 if c == " " else 0.62 if c.isupper() or c in "mw@%" else 0.46 for c in s)


def wrap_text(text: str, size: int, max_px: int = W - 300):
    """화면 폭에 맞춰 줄을 나눈다. libass 는 띄어쓰기 없는 긴 줄(일본어·붙여 쓴 한글)을 나누지 못해 화면 밖으로 잘린다."""
    limit = max_px / size
    rows, cur = [], ""
    for word in text.split(" "):
        while _width(word) > limit:   # 한 낱말이 한 줄보다 길면 글자 단위로 자른다
            if cur:
                rows.append(cur)
                cur = ""
            k = 1
            while k < len(word) and _width(word[: k + 1]) <= limit:
                k += 1
            rows.append(word[:k])
            word = word[k:]
        joined = (cur + " " + word).strip()
        if cur and _width(joined) > limit:
            rows.append(cur)
            cur = word
        else:
            cur = joined
    if cur:
        rows.append(cur)
    return rows


def fit_text(text: str, size: int, max_rows: int = 2):
    """max_rows 줄 안에 들어갈 때까지 글자를 줄인다. (줄 목록, 글자 크기)"""
    sz = size
    rows = wrap_text(text, sz)
    while len(rows) > max_rows and sz > size * 0.55:
        sz -= 2
        rows = wrap_text(text, sz)
    return rows, sz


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


def single_row(text: str, size: int, max_px: int = W - 300) -> str:
    """다음 줄 미리보기용 — 한 줄에 맞추고 넘치면 말줄임(…)."""
    rows = wrap_text(text, size, max_px)
    if len(rows) <= 1:
        return rows[0] if rows else ""
    s = rows[0].rstrip()
    if len(s) < len(text):
        return (s[:-1].rstrip() if len(s) > 1 else s) + "…"
    return s


def _lead_times(t: float, end: float, duration: float, lead: float):
    """선행 표시(lead) — 노래보다 lead 초 먼저 뜨고 lead 초 먼저 사라진다(줄 간격은 그대로)."""
    if lead <= 0:
        return t, end
    s = max(0.0, t - lead)
    e = min(float(duration), max(s + 0.25, end - lead))
    return s, e


def build_ass(lines, duration: float, font: str = "pretendard", lead_sec: float = 0.0, show_next: bool = False) -> str:
    """한·영 2줄 병행 자막 ASS.
    · 한글은 크게 아래쪽(위 줄), 영어는 작은 반투명(아래 줄).
    · lead_sec>0 이면 그만큼 먼저 뜬다(선행 표시).
    · show_next=True 면 현재 줄 아래에 다음에 나올 줄을 작고 은은하게 미리 보여 준다(노래방 스타일).
      한·영 2줄과 겹치지 않게 영어·미리보기·현재 줄을 아래에서 위로 차곡차곡 쌓는다.
    """
    ko_font = FONT_KO.get(font, "Pretendard")
    norm = normalize_lines(lines, duration)
    lead = max(0.0, min(MAX_LEAD_SEC, float(lead_sec or 0.0)))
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
        # 다음 줄 미리보기: 40px · 은은한 흰색(약 35%) · 가는 외곽선 2
        f"Style: Next,{ko_font},{NEXT_FONT_SIZE},{NEXT_STYLE_COLOR},&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,150,150,112,1\n"
        "\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    rows = []
    for idx, ln in enumerate(norm):
        s_t, e_t = _lead_times(ln["t"], ln["end"], duration, lead)
        s, e = fmt_ass_time(s_t), fmt_ass_time(e_t)
        if s == e:
            continue
        fade = min(300, int((e_t - s_t) * 1000 / 4))   # 짧은 줄은 페이드도 짧게
        en_rows, en_sz = fit_text(ln["text_en"], 38) if ln["text_en"] else ([], 38)
        has_en = bool(en_rows)
        nxt = norm[idx + 1]["text"] if (show_next and idx + 1 < len(norm)) else ""
        nxt_txt = single_row(nxt, NEXT_FONT_SIZE) if clean_text(nxt) else ""
        if nxt_txt:
            # 아래에서 위로: [영어] → [다음 줄 미리보기] → [현재 줄]
            en_mv = 84 if has_en else 0
            next_mv = (84 + len(en_rows) * 46 + 12) if has_en else 112
            ko_mv = next_mv + 46 + 12
            en_field = str(en_mv) if has_en else "0"
        else:
            # 미리보기 없을 때는 기존 배치 그대로(한글 195 · 영어 118)
            en_field = "0"
            next_mv = 0
            ko_mv = 195 + (len(en_rows) - 1) * 46 if len(en_rows) > 1 else 0
        if nxt_txt:
            rows.append(f"Dialogue: 0,{s},{e},Next,,0,0,{next_mv},,{{\\fad({fade},{fade})}}" + nxt_txt)
        if ln["text"]:
            ko_rows, ko_sz = fit_text(ln["text"], 62)
            tag = f"\\fad({fade},{fade})" + (f"\\fs{ko_sz}" if ko_sz != 62 else "")
            rows.append(f"Dialogue: 0,{s},{e},Ko,,0,0,{ko_mv},,{{{tag}}}" + "\\N".join(ko_rows))
        if en_rows:
            tag = f"\\fad({fade},{fade})" + (f"\\fs{en_sz}" if en_sz != 38 else "")
            rows.append(f"Dialogue: 1,{s},{e},En,,0,0,{en_field},,{{{tag}}}" + "\\N".join(en_rows))
    return head + "\n".join(rows) + ("\n" if rows else "")


# ------------------------------------------------------------- ffmpeg 렌더 ---------
def make_gradient_png(style: str, dest: str) -> None:
    """옛 이름 호환 — 이제 배경 80종 캔버스 그리기로 보낸다(같은 ID·같은 그림)."""
    make_background_png(normalize_bg_id(style), dest)


# ------------------------------------------- 자동 싱크: 에너지/침묵 구간(VAD) ----
def energy_envelope(audio_path: str, hop_sec: float = 0.05):
    """음원 → 50ms 프레임 RMS(dB) 배열(numpy). ffmpeg 로 16k 모노 PCM 만 뽑아 쓴다."""
    import numpy as np
    try:
        p = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", audio_path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
            capture_output=True, timeout=180,
        )
    except subprocess.TimeoutExpired:
        return None
    if p.returncode != 0 or len(p.stdout) < 16000 * 4:
        return None
    x = np.frombuffer(p.stdout, "f4").astype("f4")
    hop = int(16000 * hop_sec)
    n = len(x) // hop
    if n < 4:
        return None
    fr = x[: n * hop].reshape(n, hop)
    rms = np.sqrt((fr ** 2).mean(1) + 1e-12)
    return 20 * np.log10(rms)


def energy_regions(db, hop_sec: float = 0.05):
    """에너지 dB 배열 → 노래가 실제로 나오는 구간 [(start_sec, end_sec)].
    전주(인트로)·간주(브레이크)·아웃트로처럼 소리가 작은 구간을 건너뛴다."""
    import numpy as np
    if db is None or len(db) < 20:
        return []
    hi = float(np.percentile(db, 90))
    lo = float(np.percentile(db, 10))
    thr = (hi - 20.0) if (hi - lo) < 6.0 else max(lo + 0.35 * (hi - lo), hi - 22.0)
    active = db > thr
    max_gap = int(round(0.35 / hop_sec))     # 0.35초 이하 짬은 이어 붙인다
    min_len = int(round(0.5 / hop_sec))      # 0.5초 미만 짧은 소리는 버린다
    regs = []
    i, n = 0, len(active)
    while i < n:
        if not active[i]:
            i += 1
            continue
        j = i
        while j < n and active[j]:
            j += 1
        if regs and i - regs[-1][1] <= max_gap:
            regs[-1][1] = j
        else:
            regs.append([i, j])
        i = j
    regs = [r for r in regs if r[1] - r[0] >= min_len]
    return [(round(r[0] * hop_sec, 2), round(r[1] * hop_sec, 2)) for r in regs]


def energy_schedule(texts, duration: float, regions):
    """노래가 나오는 구간에만 가사 줄을 배치한다 — 구간 길이에 비례해 줄 수를 나누고, 구간 안에서는 글자 길이에 비례.
    구간과 구간 사이(간주)에는 자막이 비도록 줄 end 를 구간 끝으로 둔다. 배치가 안 되면 None(→ 균등 폴백)."""
    n = len(texts)
    if n == 0 or not regions:
        return None
    total = sum(e - s for s, e in regions)
    if total < max(4.0, n * 0.7):
        return None
    counts = [max(1, int(round(n * (e - s) / total))) for s, e in regions]
    while sum(counts) > n:
        k = max(range(len(counts)), key=lambda i: (counts[i] - n * (regions[i][1] - regions[i][0]) / total, counts[i]))
        if counts[k] > 1:
            counts[k] -= 1
        else:
            break
    while sum(counts) < n:
        k = max(range(len(counts)), key=lambda i: (regions[i][1] - regions[i][0]) / max(1, counts[i]))
        counts[k] += 1
    out, idx = [], 0
    for (s0, e0), k in zip(regions, counts):
        chunk = texts[idx: idx + k]
        idx += k
        if not chunk:
            continue
        avg = max(1.0, sum(len(t) for t in chunk) / len(chunk))
        w = [0.55 + 0.45 * (len(t) / avg) for t in chunk]
        tot = sum(w)
        span = e0 - s0
        acc = 0.0
        for j in range(len(chunk)):
            st = s0 + span * (acc / tot)
            acc += w[j]
            en = s0 + span * (acc / tot) if j < len(chunk) - 1 else e0
            out.append((round(st, 2), round(en, 2)))
    return out[:n] if len(out) >= n else None


def energy_vad_schedule(audio_path: str, texts, duration: float):
    db = energy_envelope(audio_path)
    regs = energy_regions(db)
    if not regs:
        return None
    return energy_schedule(texts, duration, regs)


def _lines_from_schedule(base_lines, sched):
    out = []
    for i, ln in enumerate(base_lines):
        t, end = sched[i]
        out.append({"t": round(float(t), 2), "end": round(float(end), 2), "text": ln.get("text", ""), "text_en": ln.get("text_en", "")})
    return out


def plan_lyric_sync(job: dict, audio_path: str, dur: float, log=print):
    """가사 자동 싱크 3단 사다리 — 자막 줄과 시각, 어떤 방법을 썼는지(sync_source)를 돌려준다.
    반환: (lines, sync_source, auto_lyrics)
      sync_source: 'lrc' | 'manual' | 'align'(보컬 강제 정렬) | 'energy'(에너지 VAD) | 'even' | 'asr'(자동 받아쓰기) | 'none'
    """
    raw_lines = job.get("lines") or []
    lyrics = str(job.get("lyrics") or "").strip()
    sync_mode = job.get("sync_mode")
    lines = []
    for ln in raw_lines:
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
        end = ln.get("end")
        try:
            end = float(end) if end is not None else None
        except (TypeError, ValueError):
            end = None
        lines.append({"t": t, "end": end, "text": text, "text_en": text_en})

    if not lines and job.get("lyrics"):
        texts = [clean_text(x) for x in str(job.get("lyrics")).splitlines() if clean_text(x)]
        ens = [clean_text(x) for x in str(job.get("lyrics_en") or "").splitlines() if clean_text(x)]
        sched = even_schedule(len(texts), dur)
        lines = [
            {"t": sched[i][0], "end": sched[i][1], "text": texts[i], "text_en": ens[i] if i < len(ens) else ""}
            for i in range(len(texts))
        ]
        if sync_mode is None:
            sync_mode = "even"

    # 3단 — LRC·직접 입력 시각은 손대지 않는다
    if lines and sync_mode in ("lrc", "manual"):
        return lines, sync_mode, None

    # 0단 — 연주곡 / 가사 없음으로 명시한 곡: 가사가 비어 있어도 AI 받아쓰기(ASR)를 자동 실행하지 않는다
    if not lines and not lyrics and (job.get("options") or {}).get("no_vocal"):
        return [], "none", None

    # 1단 — 가사가 아예 없다: 보컬 분리 + SenseVoice 받아쓰기
    if not lines and not lyrics:
        if dur <= SMART_SYNC_MAX_SEC:
            try:
                from lyric_align import transcribe_lines
                gen = transcribe_lines(audio_path, dur, log=log)
                if gen:
                    log(f"가사 자동 받아쓰기 {len(gen)}줄")
                    out = [{"t": g["t"], "end": g["end"], "text": clean_text(g["text"]), "text_en": ""} for g in gen]
                    return out, "asr", [{"t": g["t"], "text": clean_text(g["text"])} for g in gen]
            except Exception as e:   # 모델·메모리·시간 문제 → 가사 없는 영상으로 정직하게
                log("가사 자동 받아쓰기 실패:", type(e).__name__, str(e)[:140])
        return [], "none", None

    if not lines:
        return [], sync_mode or "none", None

    # 옛 페이로드(sync_mode 없음)는 적힌 시각을 그대로 믿는다
    if sync_mode is None:
        return lines, "manual", None
    if sync_mode != "even":
        return lines, sync_mode, None

    # 2단 — 글자만 있는 가사(even): 보컬 강제 정렬 → 에너지 VAD → 균등
    texts = [ln["text"] for ln in lines]
    if dur <= SMART_SYNC_MAX_SEC:
        try:
            from lyric_align import align_lines
            starts, med = align_lines(audio_path, texts, dur, log=log)
            sched = [(starts[i], (starts[i + 1] if i + 1 < len(starts) else dur)) for i in range(len(starts))]
            out = _lines_from_schedule(lines, sched)
            log(f"가사 자동 정렬 완료 {len(out)}줄 (신뢰도 {med:.2f})")
            return out, "align", None
        except Exception as e:
            log("가사 자동 정렬 실패 — 에너지 배분으로:", type(e).__name__, str(e)[:140])
    try:
        sched = energy_vad_schedule(audio_path, texts, dur)
        if sched:
            out = _lines_from_schedule(lines, sched)
            log(f"에너지 기반 자동 배분 완료 {len(out)}줄")
            return out, "energy", None
    except Exception as e:
        log("에너지 배분 실패 — 균등 배분으로:", type(e).__name__)
    return lines, "even", None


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
    try:
        lead_sec = float(opts.get("lead_sec", DEFAULT_LEAD_SEC))
    except (TypeError, ValueError):
        lead_sec = DEFAULT_LEAD_SEC
    lead_sec = max(0.0, min(MAX_LEAD_SEC, lead_sec))
    show_next = opts.get("show_next_line")
    show_next = True if show_next is None else bool(show_next)
    bg_id = normalize_bg_id(str(opts.get("bg") or DEFAULT_BG))

    log("원곡 내려받는 중")
    audio_path = os.path.join(workdir, "song.bin")
    download(job["audio_url"], audio_path, MAX_AUDIO_BYTES)

    lines, sync_source, auto_lyrics = plan_lyric_sync(job, audio_path, dur, log=log)

    ass_name = "lyrics.ass"
    with open(os.path.join(workdir, ass_name), "w", encoding="utf-8") as f:
        f.write(build_ass(lines, dur, font, lead_sec=lead_sec, show_next=show_next))
    has_subs = bool(normalize_lines(lines, dur))

    bg_mode = "cover" if job.get("cover_url") else "gradient"
    if job.get("bg_video_url"):
        log("배경 영상 내려받는 중")
        download(job["bg_video_url"], os.path.join(workdir, "bg.bin"), MAX_VIDEO_BYTES)
        bg_info = ffprobe_file(os.path.join(workdir, "bg.bin"))
        if not bg_info["has_video"]:
            raise VideoError("no_video", "배경 영상에 영상 트랙이 없습니다.")
        if bg_info["width"] * bg_info["height"] > MAX_SRC_PIXELS:
            raise VideoError("bad_video", "배경 영상 해상도가 너무 큽니다.")
        bg_mode = "video"
        inputs = [*SAFE_INPUT, "-stream_loop", "-1", "-i", "bg.bin", "-i", "song.bin"]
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
        log(f"배경 준비 중 ({bg_id} · {BACKGROUNDS.get(bg_id, {}).get('name', '')})")
        make_background_png(bg_id, os.path.join(workdir, "cover.png"))
        inputs = ["-loop", "1", "-framerate", str(FPS), "-i", "cover.png", "-i", "song.bin"]
        mf = motion_filter(bg_id, int(round(dur * FPS)))
        base = f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}"
        if mf:
            base += "," + mf + f",setsar=1,format=yuv420p"
        else:
            base += f",fps={FPS},setsar=1,format=yuv420p"
        chain = base + ("," + _sub_filter(has_subs, watermark) if _sub_filter(has_subs, watermark) else "") + "[v]"

    log("인코딩 시작 (" + bg_mode + ")")
    args = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        *inputs,
        "-filter_complex", chain,
        "-map", "[v]", "-map", "1:a:0",
        "-t", f"{dur:.3f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-maxrate", "12M", "-bufsize", "24M", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60",
        "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", "out.mp4",
    ]
    _run(args, cwd=workdir, timeout=ENCODE_TIMEOUT)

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
    norm = normalize_lines(lines, dur)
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
        "bg_id": bg_id if bg_mode == "gradient" else None,
        "font": font,
        "watermark": watermark,
        "lead_sec": lead_sec,
        "show_next_line": show_next,
        "sync_source": sync_source,
        "auto_lyrics": auto_lyrics,
        "lines": len(norm),
        "english_lines": sum(1 for x in norm if x["text_en"]),
    }


def _sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def ffprobe_file(path: str) -> dict:
    try:
        p = subprocess.run(
            ["ffprobe", "-v", "error", *SAFE_INPUT, "-print_format", "json", "-show_format", "-show_streams", path],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60,
        )
    except subprocess.TimeoutExpired:
        raise VideoError("bad_file", "영상 정보를 읽는 데 너무 오래 걸립니다.")
    if p.returncode != 0:
        raise VideoError("bad_file", "영상 파일을 읽을 수 없습니다.")
    try:
        d = json.loads(p.stdout.decode("utf-8", "replace"))
    except Exception:
        raise VideoError("bad_file", "영상 정보를 해석할 수 없습니다.")
    streams = d.get("streams") or []
    # 앨범 표지 그림(attached_pic)은 영상이 아니다 — 표지만 붙은 음원 파일이 '영상'으로 통과하지 않게 뺀다
    v = next((s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")), None)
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
COMPLETE_MIN_SEC = 5.0   # 경로 ③ 완성본 최소 길이 — 이보다 짧으면 영상 확인 불가로 거절


def probe_duration_error(duration: float):
    """경로 ③ 완성본 길이 검사 — 5초 미만만 거절한다. 위쪽 길이 제한은 없다(500MB 이하 · 2026-12-27)."""
    if float(duration) < COMPLETE_MIN_SEC:
        return "too_short"
    return None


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
    if "mp4" not in info["format"].split(","):   # 이름만 .mp4 인 MKV·WEBM 은 내려받기·유튜브에 video/mp4 로 나가므로 거절
        out["error"] = "bad_file"
        return out
    if not info["has_video"]:
        out["error"] = "no_video"
        return out
    if not info["has_audio"]:
        out["error"] = "no_audio"
        return out
    err = probe_duration_error(info["duration"])
    if err:
        out["error"] = err
        return out
    if info["width"] < 240 or info["height"] < 180 or info["width"] * info["height"] > MAX_SRC_PIXELS:
        out["error"] = "bad_video"
        return out
    if thumb_url:
        try:
            _run(
                ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *SAFE_INPUT, "-ss", f"{min(2.0, info['duration'] / 2):.2f}",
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
    if "youtubeSignupRequired" in body:
        return "no_channel"          # 구글 계정에 유튜브 채널이 없음
    if "uploadLimitExceeded" in body:
        return "upload_limit"        # 채널 자체의 하루 업로드 한도
    if "quotaExceeded" in body or "rateLimitExceeded" in body:
        return "youtube_quota"
    return {400: "bad_request", 401: "auth", 403: "forbidden"}.get(code, "server")


def _yt_text(t, max_chars: int = 0, max_bytes: int = 0) -> str:
    """유튜브는 제목·설명에 < > 를 받지 않고, 설명은 글자가 아니라 5,000바이트까지다(한글 1자 = 3바이트)."""
    s = str(t or "").replace("<", "〈").replace(">", "〉")
    if max_chars:
        s = s[:max_chars]
    if max_bytes:
        s = s.encode("utf-8")[:max_bytes].decode("utf-8", "ignore")
    return s


def _yt_put(location: str, token: str, data: bytes, content_range: str, timeout: int):
    """resumable PUT 1회 → (상태코드, Range 헤더, 본문). 연결이 끊기면 상태코드 0."""
    req = urllib.request.Request(location, data=data, method="PUT", headers={
        "Authorization": f"Bearer {token}", "Content-Type": "video/mp4",
        "Content-Length": str(len(data)), "Content-Range": content_range,
    })
    try:
        with _http.open(req, timeout=timeout) as r:
            return r.status, r.headers.get("Range") or "", r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Range") or "", e.read().decode("utf-8", "replace")
    except (OSError, http.client.HTTPException):   # URLError·시간 초과·연결 끊김
        return 0, "", ""


def _yt_send(location: str, token: str, path: str, size: int, log=print):
    """8MB 씩 이어 올린다. 끊기면 '어디까지 받았는지' 먼저 물어본다. (결과 JSON 또는 None, 오류 코드)"""
    chunk_size, offset, fails, ask = 8 * 1024 * 1024, 0, 0, False
    with open(path, "rb") as f:
        while fails < 8:
            if ask:
                code, rng, body = _yt_put(location, token, b"", f"bytes */{size}", 60)
            else:
                f.seek(offset)
                data = f.read(chunk_size)
                code, rng, body = _yt_put(location, token, data, f"bytes {offset}-{offset + len(data) - 1}/{size}", 300)
            if code in (200, 201):
                try:
                    return json.loads(body), None
                except ValueError:
                    return None, "server"
            if code == 308:
                m = re.search(r"-(\d+)$", rng)
                got = int(m.group(1)) + 1 if m else 0
                if got > offset:
                    fails = 0
                elif not ask:
                    fails += 1                 # 받았다는 표시가 없으면 무한 반복하지 않는다
                offset, ask = min(got, size), got >= size
                if ask:
                    fails += 1
                    time.sleep(2)
                continue
            if code in (0, 429, 500, 502, 503, 504):
                fails += 1
                ask = True
                time.sleep(min(16, 2 ** fails))
                continue
            log("YouTube 업로드 실패", code)
            return None, _yt_error(code, body)
    return None, "server"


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
            "title": _yt_text(payload.get("title"), max_chars=100),
            "description": _yt_text(payload.get("description"), max_bytes=5000),
            "tags": [_yt_text(t, max_chars=100) for t in (payload.get("tags") or [])][:30],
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

    result_json, err = _yt_send(location, token, path, size, log)
    if not result_json or not result_json.get("id"):
        return {"ok": False, "upload_id": payload.get("upload_id"), "error": err or "server"}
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
        # 요청값이 아니라 유튜브가 돌려준 실제 공개 범위를 알린다
        "privacy_status": (result_json.get("status") or {}).get("privacyStatus") or privacy, "bytes": size, "title": meta["snippet"]["title"],
    }
