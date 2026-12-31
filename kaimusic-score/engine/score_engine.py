"""K-AI MUSIC 악보 초안 엔진.
음원 + 가사 -> 멜로디·가사·코드 악보(PDF, MusicXML), 선택 시 혼성 4부.
추가 산출물: MIDI(.mid), L/R 검산 음원(L=악보 피아노·R=원곡 보컬), 보컬/반주 스템 MP3, 가사+코드 요약 PDF.
transcribe() 하나만 밖에서 부르면 된다.
"""
import copy, io, json, os, re, subprocess, time
from dataclasses import dataclass, field
import numpy as np, soundfile as sf, librosa, onnxruntime as ort

MODEL_DIR = os.environ.get("SCORE_MODEL_DIR", "/models")
MAX_SECONDS = int(os.environ.get("SCORE_MAX_SECONDS", "360"))
NOTICE = "AI가 만든 악보 초안입니다. 음·박자·가사가 조금 틀릴 수 있으며, K-AI MUSIC에서 직접 고쳐 저장하거나 수정용 파일(MusicXML)로 고칠 수 있습니다."
NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
STYLE_MODES = ("standard", "faithful", "simple")       # 수노 창법 정리: 표준 악보형 / 원곡 충실형 / 쉬운 악보형
STYLE_LABEL = {"standard": "표준 악보형", "faithful": "원곡 충실형", "simple": "쉬운 악보형"}
ISSUES = ("ok", "pitch", "rhythm", "lyric")


class ScoreError(Exception):
    """회원에게 그대로 보여줘도 되는 오류. code 는 화면 문구 선택용."""
    def __init__(self, code, msg):
        super().__init__(msg); self.code = code


# ------------------------------------------------------------ 1. 음원 읽기
def load_audio(path):
    try:
        d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                                 capture_output=True, text=True, timeout=60).stdout.strip())
    except Exception:
        raise ScoreError("bad_audio", "음원 파일을 읽을 수 없습니다.")
    if d > MAX_SECONDS + 1: raise ScoreError("too_long", f"{MAX_SECONDS//60}분 이하의 곡만 가능합니다.")
    if d < 10: raise ScoreError("too_short", "10초보다 짧은 곡은 만들 수 없습니다.")
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-t", str(MAX_SECONDS + 1), "-f", "f32le", "-ac", "2", "-ar", "44100", "-"],
                       capture_output=True, timeout=180)
    y = np.frombuffer(p.stdout, "f4").reshape(-1, 2).T
    if y.shape[1] < 44100: raise ScoreError("bad_audio", "음원 파일을 읽을 수 없습니다.")
    return y


def load_mono(path, sr=44100, min_sec=5.0, err_code="bad_stem"):
    """회원이 직접 올린 보컬 스템(또는 저장된 보컬 MP3) — 모노 44.1kHz 로 읽는다."""
    try:
        d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                                 capture_output=True, text=True, timeout=60).stdout.strip())
    except Exception:
        raise ScoreError(err_code, "보컬 스템 파일을 읽을 수 없습니다.")
    if not np.isfinite(d) or d < min_sec: raise ScoreError(err_code, "보컬 스템 파일이 너무 짧습니다.")
    if d > MAX_SECONDS + 1: raise ScoreError("too_long", f"{MAX_SECONDS//60}분 이하의 곡만 가능합니다.")
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-t", str(MAX_SECONDS + 1), "-f", "f32le", "-ac", "1", "-ar", str(sr), "-"],
                       capture_output=True, timeout=180)
    x = np.frombuffer(p.stdout, "f4").astype("f4").copy()
    if len(x) < int(sr * min_sec * 0.5): raise ScoreError(err_code, "보컬 스템 파일을 읽을 수 없습니다.")
    return x


def _fit_len(x, n):
    if len(x) == n: return x
    if len(x) > n: return x[:n].copy()
    return np.concatenate([x, np.zeros(n - len(x), "f4")])


# ------------------------------------------------------------ 2. 목소리 분리 (UVR MDX-NET Voc_FT)
def separate(y):
    s = ort.InferenceSession(f"{MODEL_DIR}/voc.onnx", providers=ort.get_available_providers())
    N, H, F, T = 7680, 1024, 3072, 256
    chunk = H * (T - 1); trim = N // 2; gen = chunk - 2 * trim
    L = y.shape[1]; pad = gen + trim - (L % gen)
    m = np.concatenate([np.zeros((2, trim)), y, np.zeros((2, pad + trim))], 1).astype("f4"); out = np.zeros_like(m)
    name = s.get_inputs()[0].name
    for i in range(0, m.shape[1] - chunk + 1, gen):
        S = librosa.stft(m[:, i:i + chunk], n_fft=N, hop_length=H, pad_mode="reflect")
        x = np.stack([S[0].real, S[0].imag, S[1].real, S[1].imag])[None, :, :F, :T].astype("f4"); x[:, :, :3] = 0
        o = s.run(None, {name: x})[0][0]
        R = np.zeros_like(S); R[0, :F] = o[0] + 1j * o[1]; R[1, :F] = o[2] + 1j * o[3]
        out[:, i + trim:i + trim + gen] = librosa.istft(R, hop_length=H, n_fft=N, length=chunk)[:, trim:trim + gen]
    v = out[:, trim:trim + L] * 1.021
    return v.mean(0), (y - v).mean(0)


# ------------------------------------------------------------ 3. 가사를 시간에 맞추기 (SenseVoice CTC)
class Aligner:
    def __init__(self):
        self.s = ort.InferenceSession(f"{MODEL_DIR}/sensevoice/model.int8.onnx", providers=["CPUExecutionProvider"])
        md = self.s.get_modelmeta().custom_metadata_map
        self.nm = np.array([float(q) for q in md["neg_mean"].split(",")], "f4")
        self.iv = np.array([float(q) for q in md["inv_stddev"].split(",")], "f4")
        self.lang = int(md["lang_ko"]); self.itn = int(md["without_itn"])
        rows = [l.rsplit(" ", 1) for l in open(f"{MODEL_DIR}/sensevoice/tokens.txt", encoding="utf8").read().split("\n") if l]
        self.tok = {a: int(b) for a, b in rows}; self.inv = {v: k for k, v in self.tok.items()}

    def logp(self, w):
        import kaldi_native_fbank as knf
        o = knf.FbankOptions(); o.frame_opts.dither = 0; o.frame_opts.window_type = "hamming"
        o.frame_opts.samp_freq = 16000; o.frame_opts.snip_edges = False; o.mel_opts.num_bins = 80
        f = knf.OnlineFbank(o); f.accept_waveform(16000, (w * 32768).tolist()); f.input_finished()
        X = np.array([f.get_frame(i) for i in range(f.num_frames_ready)], "f4")
        X = np.concatenate([np.repeat(X[:1], 3, 0), X, np.repeat(X[-1:], 7, 0)])
        L = np.stack([X[i:i + 7].ravel() for i in range(0, len(X) - 7, 6)]); L = (L + self.nm) * self.iv
        k = [i.name for i in self.s.get_inputs()]
        r = self.s.run(None, {k[0]: L[None].astype("f4"), k[1]: np.array([len(L)], "int32"),
                              k[2]: np.array([self.lang], "int32"), k[3]: np.array([self.itn], "int32")})[0][0]
        return (r - np.logaddexp.reduce(r, 1, keepdims=True))[4:]

    def song(self, x):
        """곡 전체의 60ms 단위 글자 확률. 노래가 없는 곳은 '빈칸'으로 둔다."""
        hop = 160; n = (len(x) - 400) // hop
        r = np.sqrt(np.lib.stride_tricks.sliding_window_view(x, 400)[::hop][:n].__pow__(2).mean(1) + 1e-12)
        db = 20 * np.log10(r); on = np.flatnonzero(db > np.percentile(db, 95) - 28)
        if len(on) < 200: raise ScoreError("no_vocal", "노래하는 목소리를 찾지 못했습니다. 연주곡은 아직 지원하지 않습니다.")
        seg = []; s = p = on[0]
        for k in on[1:]:
            if k - p > 28: seg.append([s, p]); s = k
            p = k
        seg.append([s, p]); seg = [q for q in seg if q[1] - q[0] > 20]; sm = np.convolve(db, np.ones(9) / 9, "same"); out = []
        def split(a, b):
            if b - a < 1400: out.append([a, b]); return
            c = a + 300 + int(sm[a + 300:b - 300].argmin()); split(a, c); split(c, b)
        for a, b in seg: split(a, b)
        M = [out[0]]
        for a, b in out[1:]:
            if b - M[-1][0] < 900 and a - M[-1][1] < 60: M[-1][1] = b
            else: M.append([a, b])
        T = len(x) // 960 + 2; V = len(self.tok); G = np.full((T, V), -25.0, "f4"); G[:, 0] = 0
        for a, b in M:
            i0 = max(0, a * hop - 1600) // 960; lp = self.logp(x[i0 * 960:b * hop + 3200])
            e = min(T, i0 + len(lp)); G[i0:e] = lp[:e - i0]
        return G

    def ids(self, c):
        return [self.tok[q] for q in (c, "▁" + c) if q in self.tok][:1]

    def align(self, G, syl):
        seq, own = [], []
        for k, c in enumerate(syl):
            t = self.ids(c) or [j for z in c for j in self.ids(z)]
            for j in t: seq.append(j); own.append(k)
        if not seq: raise ScoreError("bad_lyrics", "가사를 읽을 수 없습니다.")
        N = 2 * len(seq) + 1; T = len(G); lab = np.zeros(N, int); lab[1::2] = seq; E = G[:, lab].copy()
        for i in range(1, N, 2):
            z = self.inv[lab[i]].lstrip("▁"); alt = [self.tok[q] for q in {z, "▁" + z} if q in self.tok]
            E[:, i] = np.logaddexp.reduce(G[:, alt], 1)
        skip = np.zeros(N, bool); skip[3::2] = lab[3::2] != lab[1:-2:2]
        D = np.full(N, -1e9); D[:2] = E[0, :2]; B = np.zeros((T, N), "i1")
        for t in range(1, T):
            c1 = np.r_[-1e9, D[:-1]]; c2 = np.where(skip, np.r_[-1e9, -1e9, D[:-2]], -1e9)
            Z = np.stack([D, c1, c2]); b = Z.argmax(0); B[t] = b; D = Z[b, np.arange(N)] + E[t]
        i = N - 1 if D[-1] > D[-2] else N - 2; on = [None] * len(syl); hit = [0.0] * len(syl)
        for t in range(T - 1, -1, -1):
            if i % 2: on[own[i // 2]] = t; hit[own[i // 2]] = max(hit[own[i // 2]], float(np.exp(E[t, i])))
            if t: i -= int(B[t, i])
        return on, hit

    def greedy(self, G):
        a = G.argmax(1); t = "".join(self.inv[k] for k, p in zip(a, np.r_[-1, a[:-1]]) if k and k != p)
        return re.sub(r"<\|.*?\|>", "", t).replace("▁", " ").strip()


def _asr_timed_lines(al, G, frame_sec=0.06, gap_split=1.1, max_chars=36):
    """Aligner.song() 의 프레임별 글자 확률 G → 가사 줄 [{start,end,text}] (초).
    토큰을 시간순으로 읽어 '▁' 로 새 단어를 구분하고, 소리가 끊긴 시간(gap_split 초 이상)이나
    한 줄이 너무 길어질 때(max_chars 글자 이상 + 새 단어) 줄을 나눈다.
    글자를 새로 만들지 않고 ASR 토큰을 그대로 읽기만 한다(교정은 뒤 단계에서 별도로)."""
    if G is None or len(G) == 0: return []
    a = G.argmax(1); toks = []; prev = -1
    for t, k in enumerate(a):
        k = int(k)
        if not k:
            prev = 0; continue
        if k == prev:
            if toks: toks[-1][2] = round((t + 1) * frame_sec, 2)
            continue
        tok = re.sub(r"<\|.*?\|>", "", str(al.inv.get(k, "")))
        if tok: toks.append([tok, round(t * frame_sec, 2), round((t + 1) * frame_sec, 2)])
        prev = k
    lines = []; cur = None; pending_start = False
    for tok, s, e in toks:
        word_start = tok.startswith("▁") or pending_start
        word = tok.replace("▁", "").strip()
        if not word:
            if tok.startswith("▁"): pending_start = True  # 단독 '▁' 토큰 = 다음 토큰이 새 단어 시작
            continue
        pending_start = False
        if cur is not None and (s - cur["end"] > gap_split or (word_start and len(cur["text"]) >= max_chars)):
            lines.append(cur); cur = None
        if cur is None: cur = dict(start=s, end=e, text="")
        if word_start and cur["text"] and not cur["text"].endswith(" "): cur["text"] += " "
        cur["text"] += word; cur["end"] = e
    if cur is not None: lines.append(cur)
    for l in lines: l["text"] = re.sub(r"\s+", " ", l["text"]).strip()
    return [l for l in lines if l["text"]]


def lyrics_from_audio(audio_path, progress=lambda s: None):
    """가사 가져오기 전용 — 곡 전체에서 보컬을 분리해 SenseVoice 로 받아쓰고 줄·시각을 돌려준다.
    (악보 만들기 전체 파이프라인과 달리 빠진 반주자리·박자·음높이 분석을 건너뛴다)
    반환: dict(text, lines=[dict(start,end,text)], method='asr', engine='sensevoice', seconds=float). 회원용 오류는 ScoreError."""
    t0 = time.time()
    y = load_audio(audio_path)
    progress("목소리 분리"); vocal44, _inst44 = separate(y)
    del y
    v16 = librosa.resample(np.asarray(vocal44, "f4"), orig_sr=44100, target_sr=16000).astype("f4")
    del vocal44
    progress("가사 받아쓰기"); al = Aligner(); G = al.song(v16)
    lines = _asr_timed_lines(al, G)
    text = "\n".join(l["text"] for l in lines).strip()
    if not text: raise ScoreError("no_lyrics", "가사를 인식하지 못했습니다. 보컬이 있는 곡인지 확인해 주세요.")
    return dict(text=text, lines=lines, method="asr", engine="sensevoice", seconds=round(time.time() - t0, 1))


def clean_lyrics(t):
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)|（[^）]*）", " ", t or "")
    words = []
    for w in re.split(r"\s+", t):
        w = re.sub(r"[^0-9A-Za-z가-힣']", "", w)
        if not w: continue
        words.append(list(w) if re.search("[가-힣]", w) else [w.lower()])
    return words


# ------------------------------------------------------------ 3-1. 가사 띄어쓰기 복원 · AI 받아쓰기(ASR) 맞춤법 보정
_KIWI = None
_KIWI_TRIED = False
ASR_PROOF_MODEL_CLAUDE = "claude-haiku-4-5-20251001"
ASR_PROOF_MODEL_OPENAI = "gpt-6-luna"
ASR_PROOF_SYSTEM = (
    "당신은 한국어 찬양(CCM) 노래 가사의 받아쓰기(ASR) 결과를 교정하는 편집자입니다. "
    "규칙: (1) 문맥상 명백히 잘못 들린 글자만 비슷한 발음의 올바른 단어로 고치고, 확실하지 않으면 원래 글자를 그대로 둡니다. "
    "(2) 띄어쓰기를 한국어 맞춤법에 맞게 복원합니다. "
    "(3) 노래 가사는 음절 수가 악보와 맞아야 하므로, 공백을 뺀 전체 글자 수를 원문과 똑같이 유지하세요(글자를 더하거나 빼지 마세요). "
    "(4) 없는 내용을 지어내거나 줄을 추가·삭제하지 마세요. "
    "(5) [Verse]·[Chorus] 같은 구간 태그와 영어·숫자는 그대로 둡니다. "
    "(6) 설명이나 따옴표 없이, 교정한 가사 본문만 한 줄로 출력하세요.\n"
    "예) 입력 '어둠이아을가리고찬바람불러울때' → 출력 '어둠이 앞을 가리고 찬바람 불러올 때'\n"
    "예) 입력 '예수이름으로선포할때경고한지무너지네' → 출력 '예수 이름으로 선포할 때 경배한 지 무너지네'"
)


def _get_kiwi():
    """한국어 띄어쓰기 교정기 kiwipiepy(Kiwi) 를 한 번만 불러온다. 없으면 None(예외 금지)."""
    global _KIWI, _KIWI_TRIED
    if not _KIWI_TRIED:
        _KIWI_TRIED = True
        try:
            from kiwipiepy import Kiwi
            _KIWI = Kiwi()
        except Exception:
            _KIWI = None
    return _KIWI


def _kiwi_space_recursive(kiwi, text, depth=0):
    """Kiwi.space 로 띄어쓰기를 복원한다. 긴 글에서 일부가 통째로 붙어 나오면 그 구간을 반으로 나눠 다시 시도한다."""
    out = kiwi.space(text)
    if not out or out.replace(" ", "") != text.replace(" ", ""):
        return text
    runs = out.split(" ")
    longest, pos, best = 0, 0, (0, 0)
    for r in runs:
        if len(r) > longest: longest, best = len(r), (len(r), pos)
        pos += len(r) + 1
    if longest > 18 and len(text) > 18 and depth < 8:
        mid = best[1] + best[0] // 2
        mid = min(max(mid, 1), len(text) - 1)
        return _kiwi_space_recursive(kiwi, text[:mid], depth + 1) + _kiwi_space_recursive(kiwi, text[mid:], depth + 1)
    return out


def restore_lyrics_spacing(text):
    """붙어 있는 한국어 가사에 띄어쓰기를 복원한다. 글자(공백 제외 문자)는 절대 바꾸지 않는다.
    이미 공백이 있거나 한글이 없으면 그대로 돌려준다. kiwipiepy 가 없으면 원문 그대로. 예외를 던지지 않는다."""
    s = str(text or "").strip()
    if not s or not re.search(r"[가-힣]", s) or re.search(r"\s", s):
        return str(text or "")
    kiwi = _get_kiwi()
    if kiwi is None:
        return str(text or "")
    try:
        out = _kiwi_space_recursive(kiwi, s)
        if out.replace(" ", "") != s.replace(" ", ""):
            return str(text or "")
        return out
    except Exception:
        return str(text or "")


def _clean_llm_lyrics(out):
    t = str(out or "").strip()
    t = re.sub(r"^```[a-zA-Z]*\s*", "", t); t = re.sub(r"\s*```$", "", t)
    t = t.strip().strip("\"'“”‘’").strip()
    return re.sub(r"\s+", " ", t)


def _llm_lyrics_acceptable(old, new):
    """LLM 교정문 검증: 음절(공백 제외 글자) 수가 거의 같고, 구간 태그·영문/숫자는 그대로여야 한다."""
    if not new: return False
    a = re.sub(r"\s+", "", str(old or "")); b = re.sub(r"\s+", "", str(new or ""))
    if not b: return False
    if abs(len(b) - len(a)) > max(2, int(round(len(a) * 0.05))): return False
    for tag in re.findall(r"\[[^\]]*\]", str(old or "")):
        if tag not in new: return False
    for tok in re.findall(r"[0-9A-Za-z]+", str(old or "")):
        if tok.lower() not in new.lower(): return False
    return True


def _post_json(url, payload, headers, timeout):
    import urllib.request
    req = urllib.request.Request(url, json.dumps(payload).encode("utf-8"), headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _llm_proofread_lyrics(text, timeout=10.0):
    """LLM(Anthropic Claude → OpenAI)으로 ASR 가사를 문맥 교정한다. 키가 없으면 None.
    타임아웃은 짧게(기본 10초) — 실패는 호출부(proofread_asr_lyrics)에서 내장 규칙으로 폴백한다."""
    anth = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    oai = (os.environ.get("OPENAI_API_KEY") or "").strip()
    errs = []
    if anth:
        try:
            d = _post_json("https://api.anthropic.com/v1/messages",
                           {"model": os.environ.get("SCORE_PROOF_MODEL_CLAUDE") or ASR_PROOF_MODEL_CLAUDE, "max_tokens": 2000,
                            "system": ASR_PROOF_SYSTEM, "messages": [{"role": "user", "content": text}]},
                           {"content-type": "application/json", "x-api-key": anth, "anthropic-version": "2023-06-01"}, timeout)
            t = "".join(str(p.get("text") or "") for p in (d.get("content") or []) if isinstance(p, dict))
            if t.strip(): return dict(text=_clean_llm_lyrics(t), provider="anthropic", errors=errs)
            errs.append("anthropic:empty")
        except Exception as e:
            errs.append("anthropic:" + type(e).__name__)
    if oai:
        try:
            d = _post_json("https://api.openai.com/v1/chat/completions",
                           {"model": os.environ.get("SCORE_PROOF_MODEL_OPENAI") or ASR_PROOF_MODEL_OPENAI, "reasoning_effort": "none", "max_completion_tokens": 2000,
                            "messages": [{"role": "system", "content": ASR_PROOF_SYSTEM}, {"role": "user", "content": text}]},
                           {"content-type": "application/json", "authorization": "Bearer " + oai}, timeout)
            t = str(((d.get("choices") or [{}])[0].get("message") or {}).get("content") or "")
            if t.strip(): return dict(text=_clean_llm_lyrics(t), provider="openai", errors=errs)
            errs.append("openai:empty")
        except Exception as e:
            errs.append("openai:" + type(e).__name__)
    return None if not errs else dict(text="", provider=None, errors=errs)


def proofread_asr_lyrics(text, timeout=10.0):
    """AI 받아쓰기(ASR) 가사의 문맥 기반 맞춤법·띄어쓰기 교정. 절대 예외를 던지지 않는다.
    ① 환경에 ANTHROPIC_API_KEY / OPENAI_API_KEY 가 있으면 LLM 으로 교정(타임아웃 10초, 음절 수 거의 유지).
    ② 키가 없거나 실패하면 내장 띄어쓰기 규칙(kiwipiepy)으로 폴백 — 글자는 그대로 두고 공백만 넣는다.
    ③ 그것도 안 되면 원본 ASR 텍스트 그대로.
    반환: dict(text, applied, method('llm:anthropic'|'llm:openai'|'rule:kiwi'|'none'), label, llm_error)"""
    raw = str(text or "").strip()
    res = dict(text=raw, applied=False, method="none", label="교정 미적용", llm_error=None)
    if not raw: return res
    llm = None
    try:
        llm = _llm_proofread_lyrics(raw, timeout=timeout)
    except Exception as e:
        res["llm_error"] = type(e).__name__
    if isinstance(llm, dict):
        if llm.get("text") and _llm_lyrics_acceptable(raw, llm["text"]):
            prov = str(llm.get("provider") or "anthropic")
            res.update(text=llm["text"], applied=True, method="llm:" + prov,
                       label="LLM 문맥 교정(" + ("Claude" if prov == "anthropic" else "OpenAI") + ")")
            return res
        res["llm_error"] = ";".join(llm.get("errors") or []) or "음절 수·형식 검증 탈락"
    try:
        spaced = restore_lyrics_spacing(raw)
    except Exception:
        spaced = raw
    if spaced and spaced != raw:
        res.update(text=spaced, applied=True, method="rule:kiwi", label="내장 띄어쓰기 규칙")
    return res


def resolve_lyrics_text(lyrics, asr_text=None, proofreader=None):
    """회원이 입력한 가사는 100% 원문 그대로 쓴다(자동 교정 금지).
    가사가 비어 있을 때만 AI 받아쓰기(asr_text)를 proofread_asr_lyrics 로 교정해 쓴다.
    반환: dict(text, source='user'|'asr'|'none', proof=dict|None, warnings=[...])"""
    if clean_lyrics(lyrics):
        return dict(text=lyrics, source="user", proof=None, warnings=[])
    if not asr_text or not str(asr_text).strip():
        return dict(text="", source="none", proof=None, warnings=[])
    pr = (proofreader or proofread_asr_lyrics)(str(asr_text)) or {}
    t = str(pr.get("text") or asr_text)
    w = ["가사가 없어 AI가 듣고 적었습니다. 가사를 꼭 확인하세요."]
    if pr.get("applied"):
        w.append("AI 받아쓰기 맞춤법·띄어쓰기 자동 보정 적용됨 (" + str(pr.get("label") or pr.get("method") or "내장 규칙") + ")")
    else:
        w.append("AI 받아쓰기 자동 보정 미적용 — 원본 받아쓰기 그대로입니다.")
    return dict(text=t, source="asr", proof=pr, warnings=w)


# ------------------------------------------------------------ 4. 박자·조·코드
MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


@dataclass
class Song:
    bpm: float = 0; beats: int = 4; t0: float = 0; u: float = 0
    tonic: int = 0; minor: bool = False; tuning: float = 0
    notes: list = field(default_factory=list); chords: dict = field(default_factory=dict)
    warnings: list = field(default_factory=list); low: float = 0
    @property
    def bar(self): return 4 * self.beats
    @property
    def fifths(self):
        f = ((self.tonic + (3 if self.minor else 0)) * 7) % 12
        return f - 12 if f > 6 else f


def beat_grid(inst, g, bpm=None, feel=None, meter=None):
    oe = librosa.onset.onset_strength(y=inst, sr=22050, hop_length=256)
    kw = dict(bpm=float(bpm)) if bpm else dict(start_bpm=72 if feel == "slow" else 120)
    def track(**kw):
        _, b = librosa.beat.beat_track(onset_envelope=oe, sr=22050, hop_length=256, tightness=200, **kw)
        return librosa.frames_to_time(b, sr=22050, hop_length=256)
    bt = track(**kw)
    if len(bt) >= 16 and not bpm:                # 같은 곡을 68로도 136으로도 셀 수 있어 회원의 선택을 따른다
        c0 = 60 / np.median(np.diff(bt))
        if feel == "slow" and c0 > 100: bt = track(bpm=c0 / 2)
        if feel == "fast" and c0 < 90: bt = track(bpm=c0 * 2)
    if len(bt) < 16: raise ScoreError("no_beat", "박자를 찾지 못했습니다.")
    c0 = 60 / np.median(np.diff(bt)); r, g.bpm = max((abs(np.exp(2j * np.pi * bt * q / 60).mean()), q) for q in np.arange(c0 - 1.5, c0 + 1.5, .005))
    P = 60 / g.bpm; t0 = (np.angle(np.exp(2j * np.pi * bt / P).mean()) / (2 * np.pi) * P) % P
    if r < .6: g.warnings.append("박자가 일정하지 않아 마디가 밀릴 수 있습니다.")
    h = librosa.effects.harmonic(inst)
    kw = dict(y=h, sr=22050, hop_length=512, bins_per_octave=36)
    C = librosa.feature.chroma_cqt(**kw); B = librosa.feature.chroma_cqt(fmin=librosa.note_to_hz("C1"), n_octaves=3, **kw)
    nb = int((len(inst) / 22050 - t0) / P) - 1; ix = lambda i: int((t0 + i * P) * 22050 / 512)
    bm = lambda M: np.array([M[:, ix(i):max(ix(i) + 1, ix(i + 1))].mean(1) for i in range(nb)])
    nz = lambda a: a / (np.linalg.norm(a, axis=1, keepdims=True) + 1e-9); raw = bm(C); c, b = nz(raw), nz(bm(B))
    d = np.r_[0, 1 - (c[1:] * c[:-1]).sum(1) + 1 - (b[1:] * b[:-1]).sum(1)]
    sc = {}
    for m in (4, 3):
        q = np.array([d[p::m].mean() for p in range(m)]); sc[m] = (np.sort(q)[-1] - np.median(q), int(q.argmax()))
    g.beats = 3 if sc[3][0] > 1.4 * sc[4][0] else 4; ph = sc[g.beats][1]
    if meter in ("4/4", "3/4", "6/8"):           # 회원이 고른 박자표가 있으면 자동 추정 대신 그 박자로 적는다
        g.beats = 4 if meter == "4/4" else 3
        ph = sc[g.beats][1]
        if meter == "6/8":
            g.warnings.append("6/8박자는 아직 3/4 박자(한 마디 3박) 묶음으로 대신 적었습니다. 6/8 고유의 둘째 박(셋잇단) 묶음은 악보에서 다르게 보일 수 있습니다.")
    g.u = P / 4; g.t0 = t0 + ph * P
    while g.t0 > 0: g.t0 -= g.beats * P          # 첫 마디는 항상 노래보다 앞에서 시작
    first = round((t0 - g.t0) / P)               # c[0] 이 악보 위 몇 번째 박인지
    return c, b, raw.mean(0), first


def find_key(chroma, midi, g, key=None):
    if key:
        m = re.fullmatch(r"\s*([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|단조|maj|major|장조)?\s*", key)
        if m:
            g.tonic = (dict(c=0, d=2, e=4, f=5, g=7, a=9, b=11)[m[1].lower()] + {"#": 1, "♯": 1, "b": -1, "♭": -1}.get(m[2], 0)) % 12
            g.minor = (m[3] or "") in ("m", "min", "minor", "단조"); return
    h = np.bincount(np.round(midi).astype(int) % 12, minlength=12).astype(float)
    h /= h.sum(); fit = lambda k, mi: sum(h[(k + z) % 12] for z in ((0, 2, 3, 5, 7, 8, 10, 11) if mi else (0, 2, 4, 5, 7, 9, 11)))
    best = max((4 * fit(k, mi) - (.12 if mi else 0) + np.corrcoef(np.roll(p, k), chroma)[0, 1] + np.corrcoef(np.roll(p, k), h)[0, 1], k, mi) for p, mi in ((MAJ, False), (MIN, True)) for k in range(12))
    g.tonic, g.minor = int(best[1]), best[2]


def triad(ch):
    r, q = ch; return r, (r + (3 if q else 4)) % 12, (r + 7) % 12


def diatonic(g):
    t = (g.tonic + 3) % 12 if g.minor else g.tonic
    d = [(t, 0), ((t + 2) % 12, 1), ((t + 4) % 12, 1), ((t + 5) % 12, 0), ((t + 7) % 12, 0), ((t + 9) % 12, 1)]
    return d + ([((t + 4) % 12, 0)] if g.minor else [])


def find_chords(c, b, first, g):
    dia = diatonic(g); t = (g.tonic + 3) % 12 if g.minor else g.tonic
    S = dia + [q for q in [((t + 2) % 12, 0), ((t + 4) % 12, 0)] if q not in dia]
    c = np.maximum(c - .6 * np.median(c, 1, keepdims=True), 0); c /= np.linalg.norm(c, axis=1, keepdims=True) + 1e-9
    TM = []
    for s in S:
        r, th, f = triad(s); v = np.zeros(12); v[r] = 1; v[th] = .85; v[f] = .9; TM.append(v / np.linalg.norm(v))
    E = (c @ np.array(TM).T + .55 * b[:, [s[0] for s in S]] + np.array([.05 if s in dia else -.08 for s in S])) * 3
    D = E[0]; Bk = []
    for i in range(1, len(E)):
        pos = (i + first) % g.beats; pen = .5 if pos == 0 else (1.1 if g.beats == 4 and pos == 2 else 2.6)
        j = int(D.argmax()); stay = D >= D[j] - pen; Bk.append(np.where(stay, np.arange(len(S)), j)); D = np.where(stay, D, D[j] - pen) + E[i]
    p = [int(D.argmax())]
    for x in Bk[::-1]: p.append(int(x[p[-1]]))
    g.chords = {i + first: S[k] for i, k in enumerate(p[::-1])}


# ------------------------------------------------------------ 4-1. 타임코드 가사(.lrc / .srt) 파싱
_LRC_STAMP = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")


def parse_lrc(text):
    """[mm:ss.xx] 가사 형식. 한 줄에 여러 타임스탬프가 있으면 그만큼 나눠 담고, [offset:+/-ms] 도 반영한다."""
    out = []
    m_off = re.search(r"^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$", text or "", re.I | re.M)
    offset = int(m_off.group(1)) / 1000.0 if m_off else 0.0
    for line in (text or "").splitlines():
        if re.match(r"^\s*\[offset:", line, re.I): continue
        stamps = _LRC_STAMP.findall(line)
        if not stamps: continue
        body = _LRC_STAMP.sub("", line).strip()
        if not body: continue
        for mm, ss, frac in stamps:
            t = int(mm) * 60 + int(ss) + (int(frac.ljust(3, "0")[:3]) / 1000.0 if frac else 0.0)
            out.append(dict(start=round(max(0.0, t - offset), 3), text=body))
    out.sort(key=lambda x: x["start"])
    for i, l in enumerate(out):
        if i + 1 < len(out): l["end"] = round(max(l["start"] + 0.05, out[i + 1]["start"]), 3)
    return out


def _srt_time(s):
    m = re.match(r"\s*(\d{1,2}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})", s or "")
    if not m: return None
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + int(m.group(4).ljust(3, "0")[:3]) / 1000.0


def parse_srt(text):
    """00:00:01,000 --> 00:00:04,000 형식. 자막 번호 줄과 빈 줄로 구분한다."""
    out, cur = [], []
    for line in (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if "-->" in line:
            if cur: out.append(cur); cur = []
            a, b = line.split("-->")
            s, e = _srt_time(a), _srt_time(b)
            if s is None: continue
            cur = [dict(start=round(s, 3), end=round(e, 3) if e is not None else None, lines=[])]
            continue
        if not cur:
            continue
        if not line.strip():
            out.append(cur); cur = []; continue
        if len(cur[0]["lines"]) == 0 and re.fullmatch(r"\d+", line.strip()): continue   # 자막 번호
        cur[0]["lines"].append(line.strip())
    if cur: out.append(cur)
    res = []
    for block in out:
        for d in block:
            txt = " ".join(x for x in d["lines"] if x).strip()
            if txt: res.append(dict(start=d["start"], end=d["end"], text=txt))
    res.sort(key=lambda x: x["start"])
    return res


def parse_timed_lyrics(text):
    """가사 글에 타임코드가 들어 있으면( .lrc 또는 .srt ) 파싱해 [{start,end,text}] 로 돌려준다. 없으면 []."""
    t = text or ""
    if "-->" in t and re.search(r"\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}", t): return parse_srt(t)
    if _LRC_STAMP.search(t): return parse_lrc(t)
    return []


def _timed_char_hints(words, timed):
    """타임코드 가사의 글자가 실제 가사와 순서·내용이 같을 때만 글자별 시간 창(힌트)을 만든다."""
    if not timed or not words: return None
    wchars = [c for w in words for c in w]
    hints, chars = [], []
    for line in timed:
        if not isinstance(line, dict): return None
        lw = clean_lyrics(str(line.get("text") or "")); lc = [c for w in lw for c in w]
        if not lc: continue
        try:
            s = float(line.get("start")); e = line.get("end")
            e = float(e) if e is not None else None
        except (TypeError, ValueError):
            return None
        if not np.isfinite(s) or s < 0 or s > MAX_SECONDS + 5: return None
        hints.append((len(chars), len(chars) + len(lc), s, e if (e is not None and np.isfinite(e) and e > s) else None))
        chars.extend(lc)
    if chars != wchars: return None
    return hints


def _apply_timed_hints(ts, words, timed):
    """타임코드와 어긋난 줄만 그 줄의 시작 시각으로 옮긴다(타임코드 가사가 맞을 때만). 이미 맞은 줄은 건드리지 않는다."""
    hints = _timed_char_hints(words, timed)
    if not hints: return ts, False
    ts = np.asarray(ts, float).copy()
    for ci, cj, s, e in hints:
        seg = ts[ci:cj]; n = len(seg)
        if n == 0: continue
        a = float(s); b = e if e is not None else a + max(0.6, 0.18 * n)
        b = max(b, a + 0.12 * n)
        o0, o1 = float(seg[0]), float(seg[-1])
        # 줄 끝 시각은 보통 '다음 줄 시작'이라 간주·쉼까지 들어 있다 — 노래와 이미 맞은 줄은 그대로 두고,
        # 어긋난 줄만 시작 시각으로 옮긴다. 글자를 줄 끝까지 억지로 늘리지 않는다(마지막 글자가 간주 끝에 놓이던 문제).
        if abs(o0 - a) <= 0.6 and o1 <= b + 0.3 and (n == 1 or o1 - o0 >= 0.06 * n): continue
        span = min(b - a, 0.6 * n, (o1 - o0) if o1 - o0 >= 0.12 * n else 0.25 * n)
        rel = np.linspace(0.0, 1.0, n) if o1 - o0 < 1e-3 else np.clip((seg - o0) / (o1 - o0), 0.0, 1.0)
        ts[ci:cj] = a + rel * span
    return np.maximum.accumulate(ts), True


# ------------------------------------------------------------ 5. 음표 만들기
def find_notes(v16, G, al, words, f0, g, timed=None):
    T = f0.timestamps; m = 69 + 12 * np.log2(np.maximum(f0.pitch_hz, 1) / 440) - g.tuning
    fast = g.bpm >= 96; u = g.u
    style = getattr(g, "style", "standard")
    # 수노 창법 3모드: 
    #   standard 표준 악보형 — 96bpm 이상은 8분음표 칸
    #   faithful 원곡 충실형 — 항상 16분음표 칸, 쪽지음·장식음 잘림과 분할 억제 둔감
    #   simple   쉬운 악보형   — 항상 8분음표 칸, 장식음·비브라토 흔들림 병합
    coarse = 1 if style == "faithful" else 2 if style == "simple" else (2 if fast else 1)
    voiced = (f0.confidence > (.5 if fast else .75)) & (f0.loudness_db > np.percentile(f0.loudness_db, 90) - 27)
    # 느슨한(weak) 프레임 — 숨섞여/조용히 불러 confidence 가 낮은 음절도 직전 음을 복사하지 않고
    # 실제로 들린 음높이를 재도록, voiced 가 비는 칸에서만 2차로 쓰는 프레임 집합.
    weak = (f0.confidence > .05) & (f0.loudness_db > np.percentile(f0.loudness_db, 90) - 40)
    syl = [dict(c=c, ws=i == 0, we=i == len(w) - 1) for w in words for i, c in enumerate(w)]
    on, hit = al.align(G, [s["c"] for s in syl]); known = [i for i, o in enumerate(on) if o is not None]
    if len(known) < 4: raise ScoreError("bad_lyrics", "가사와 노래가 맞지 않습니다. 가사를 확인해 주세요.")
    ts = np.interp(np.arange(len(on)), known, [on[i] * .06 for i in known])
    ts, timed_used = _apply_timed_hints(ts, words, timed)
    g.timed_used = bool(timed_used)
    low = float(np.mean([hit[i] < .02 for i in known]))
    g.low = low
    if low > .5: raise ScoreError("bad_lyrics", "가사와 노래가 맞지 않습니다. 가사를 확인해 주세요.")
    if low > .35: g.warnings.append("가사와 노래가 다른 곳이 있습니다. 가사 위치를 확인하세요.")
    # 글자 시작 시각을 실제 소리가 시작되는 곳으로 옮긴다
    Sm = librosa.power_to_db(librosa.feature.melspectrogram(y=v16, sr=16000, n_fft=512, hop_length=80, n_mels=64, fmin=80), top_db=60)
    d = np.maximum(0, Sm[:, 4:] - Sm[:, :-4]).mean(0); d = np.r_[0, 0, d, 0, 0]; mu = -.04; r = ts
    for _ in range(3):
        r = []
        for t in ts:
            a = np.arange(int((t - .2) * 200), int((t + .12) * 200)); a = a[(a >= 0) & (a < len(d))]
            r.append(a[((d[a] + .3) * np.exp(-.5 * ((a / 200 - t - mu) / .07) ** 2)).argmax()] / 200 if len(a) else t)
        r = np.array(r); mu = float(np.median(r - ts))
    ts = np.maximum.accumulate(r)
    lag = min((np.abs(((ts - l - g.t0) / (u * coarse) + .5) % 1 - .5).mean(), l) for l in np.arange(-.12, .13, .005))[1]
    if abs(lag) > .1: lag = 0
    q = (ts - lag - g.t0) / u; n = len(q)
    # 박자 칸에 배치 (순서가 뒤바뀌지 않게)
    def cost(z, s): e = abs(z - s) + (.9 if coarse == 2 and s % 2 else 0); return e * e + .15 * e
    cand = [[int(np.floor(z)) + k for k in range(-2, 5)] for z in q]; D = [{s: (cost(q[0], s), None) for s in cand[0]}]
    for i in range(1, n):
        D.append({s: min(((D[-1][p][0] + cost(q[i], s), p) for p in D[-1] if p < s), default=(1e9, None)) for s in cand[i]})
    s = min(D[-1], key=lambda k: D[-1][k][0]); sl = [s]
    for i in range(n - 1, 0, -1):
        s = D[i][s][1]
        if s is None: s = sl[-1] - 1
        sl.append(s)
    sl = sl[::-1]
    for i in range(1, n): sl[i] = max(sl[i], sl[i - 1] + 1)
    if coarse == 2:
        for i, z in enumerate(sl):
            if z % 2:
                o = [w for w in (z - 1, z + 1) if (sl[i - 1] if i else -9) < w < (sl[i + 1] if i + 1 < n else 10 ** 9)]
                if o: sl[i] = min(o, key=lambda w: abs(q[i] - w))
    t = (g.tonic + 3) % 12 if g.minor else g.tonic; sc = {(t + k) % 12 for k in (0, 2, 4, 5, 7, 9, 11)} | ({(t + 8) % 12} if g.minor else set())
    pen = (3.2 if fast else 3.6) * (.24 if style == "faithful" else .75 if style == "simple" else .45)
    def seg(s0, s1):
        win = lambda s: (T >= g.t0 + s * u + (.03 if s == s0 else 0)) & (T < g.t0 + (s + 1) * u)
        F = [m[win(s) & voiced] for s in range(s0, s1)]
        A = np.concatenate(F)
        if not len(A):                              # voiced 가 하나도 없는 음절(숨섞인 약한 소리)만 느슨한 프레임으로 다시 (직전 음 복사 방지)
            F = [m[win(s) & weak] for s in range(s0, s1)]
            A = np.concatenate(F)
            if not len(A): return None
        ps = range(int(np.percentile(A, 3)) - 1, int(np.percentile(A, 97)) + 3); best = {0: (0, [])}
        for e in range(1, s1 - s0 + 1):
            b = None
            for st in range(e):
                if st not in best or (st and (e - st < coarse or (coarse == 2 and fast and (s0 + st) % 2))): continue
                Z = np.concatenate(F[st:e]); pr = best[st][1][-1][2] if best[st][1] else None
                if not len(Z):
                    if not st: continue
                    co = (0, pr)
                else:
                    co = min((np.minimum(abs(Z - p), 2.5).mean() * (e - st) + (0 if p % 12 in sc else .45 * (e - st)), p) for p in ps)
                    if pr == co[1]: continue
                x = (best[st][0] + co[0] + (pen if st else 0), best[st][1] + [(st, e, co[1])])
                if b is None or x[0] < b[0]: b = x
            if b: best[e] = b
        N = s1 - s0
        return [(s0 + a, s0 + b, p) for a, b, p in best[N][1]] if N in best else None
    out = []
    for i, (sy, s0) in enumerate(zip(syl, sl)):
        nx = sl[i + 1] if i + 1 < n else s0 + 4 * g.bar; end = s0 + 1; gap = 0
        for s in range(s0, nx):
            w = (T >= g.t0 + s * u) & (T < g.t0 + (s + 1) * u)
            if w.any() and voiced[w].mean() > .45: end = s + 1; gap = 0
            else:
                gap += 1
                if gap * u > .3: break
        thr = .28 if style == "faithful" else .55 if style == "simple" else .47
        if (nx - end) * u < thr: end = nx
        elif coarse == 2 and end % 2: end += 1
        if coarse == 2: end = max(end, s0 + 2)
        end = min(max(end, s0 + 1), nx)
        out.append(dict(sy, n=seg(s0, end) or [(s0, end, out[-1]["n"][-1][2] if out else 60)]))
    med = np.array([o["n"][0][2] for o in out])
    owin = 5 if style == "faithful" else 15 if style == "simple" else 9
    for i, o in enumerate(out):                    # 옥타브 오류 정리
        M = np.median(med[max(0, i - owin):i + owin + 1]); z = []
        for a, e, p in o["n"]:
            p = p - 12 if p - M > 13 else p + 12 if p - M < -13 else p
            if z and abs(p - z[-1][2]) == 12: p = z[-1][2]
            if z and z[-1][2] == p: z[-1] = (z[-1][0], e, p)
            else: z.append((a, e, int(p)))
        o["n"] = z
    # 수노 창법 모드별 뒤정리 — 실제로 음표가 달라진다
    if style == "simple":                          # 쉬운 악보형: 8분음표 이하 장식음과 반음 이하 비브라토 흔들림을 한 음으로 합친다
        for o in out:
            z = o["n"]; res = []
            for a, e, p in z:
                if res and abs(res[-1][2] - p) <= 1 and (e - a) <= 1: res[-1] = (res[-1][0], e, res[-1][2]); continue
                if (e - a) <= 2:                         # 8분음표 이하 장식음은 앞 음에 붙인다
                    if res: res[-1] = (res[-1][0], e, res[-1][2]); continue
                if res and res[-1][2] == p: res[-1] = (res[-1][0], e, p)
                else: res.append((a, e, p))
            if not res: res = [max(z, key=lambda q: q[1] - q[0])]
            res[0] = (z[0][0], res[0][1], res[0][2]); res[-1] = (res[-1][0], z[-1][1], res[-1][2])
            o["n"] = res
    elif style == "faithful":                      # 원곡 충실형: 같은 높이로 붙은 음만 잇고 짧은 장식음을 그대로 둔다
        for o in out:
            z = o["n"]; res = []
            for a, e, p in z:
                if res and res[-1][2] == p: res[-1] = (res[-1][0], e, p)
                else: res.append((a, e, p))
            o["n"] = res
    # --- 검산(신뢰도): 추출한 음높이(F0)·박자 이탈·가사 정렬 확률을 견줘 음표마다 conf(0~1)와 issue 를 붙인다
    hit_arr = np.array([hit[i] for i in range(len(syl))], float)
    med_hit = float(np.median([hit_arr[i] for i in known])) if known else 1.0
    med_hit = max(med_hit, 1e-6)
    for i, o in enumerate(out):
        s0 = sl[i]; note_on = g.t0 + s0 * u
        onset_dev = abs(float(ts[i]) - note_on)
        devs = []; inside = 0; total = 0
        for a, e, p in o["n"]:
            mask = (T >= g.t0 + a * u) & (T < g.t0 + e * u)
            total += int(mask.sum())
            if total:
                vv = mask & voiced
                inside += int(vv.sum())
                if vv.any(): devs.append(np.abs(m[vv] - p))
        mean_dev = float(np.concatenate(devs).mean()) if devs else 9.0
        step = u * coarse                              # 박자 눈금 한 칸(16분음표 또는 8분음표)의 길이(초)
        pitch_f = float(np.clip(1.0 - max(0.0, mean_dev - 0.6) / 1.3, 0.0, 1.0))
        align_f = float(np.clip(0.8 + 0.2 * min(1.0, hit_arr[i] / (med_hit * 0.7 + 1e-9)), 0.0, 1.0))
        voiced_ratio = inside / max(1, total)
        onset_term = float(np.clip(1.0 - max(0.0, onset_dev - 0.3 * step) / (0.9 * step), 0.0, 1.0))
        rhythm_f = onset_term * (1.0 if voiced_ratio >= 0.15 else 0.7 + 2.0 * voiced_ratio)
        conf = float(np.clip(pitch_f * align_f * rhythm_f, 0.0, 1.0))
        if mean_dev > 1.2: issue = "pitch"
        elif onset_dev > 0.7 * step or voiced_ratio < 0.1: issue = "rhythm"
        elif med_hit > 0.02 and hit_arr[i] < 0.015: issue = "lyric"
        elif conf < 0.55: issue = "pitch" if mean_dev > 0.9 else "rhythm"
        else: issue = "ok"
        o["conf"] = round(conf, 3); o["issue"] = issue
    g.notes = out


# ------------------------------------------------------------ 6. 혼성 4부 편곡 (선택)
def arrange_satb(g, b0, b1):
    B = g.bar; CH = dict(g.chords); last = None
    for i in range(b0 * g.beats, b1 * g.beats): last = CH.setdefault(i, last or (g.tonic, int(g.minor)))
    SL = [(i, a, min(e, b1 * B), p) for i, o in enumerate(g.notes) for a, e, p in o["n"] if b0 * B <= a < b1 * B]
    t = (g.tonic + 3) % 12 if g.minor else g.tonic; dia = diatonic(g); home = (g.tonic, int(g.minor))
    pref = [home, ((t + 7) % 12, 0), ((t + 5) % 12, 0)] + dia
    for i, a, e, p in SL:                           # 길게 끄는 음은 화음에 들어 있어야 한다
        for k in range((a + 1) // 4 if a % 4 < 3 else a // 4 + 1, (e + 3) // 4):
            if e - a >= 6 and p % 12 not in triad(CH.get(k, home)):
                f = [c for c in pref if p % 12 in triad(c)]
                if f: CH[k] = f[0]
    seq = []
    for i, a, e, p in SL:
        c0 = a
        while c0 < e:
            nx = min(e, (c0 // 4 + 1) * 4)
            while nx < e and CH[nx // 4] == CH[c0 // 4]: nx = min(e, nx + 4)
            seq.append((i, c0, nx, p, CH[c0 // 4])); c0 = nx
    def opts(p, c):
        r, th, f = triad(c); P = {r, th, f}; o = []
        for al in range(55, 74):
            if al % 12 not in P or al > p or p - al > 14: continue
            for te in range(47, 69):
                if te % 12 not in P or te > al or al - te > 12: continue
                for ba in range(40, 61):
                    if ba % 12 not in (r, th) or ba >= te: continue
                    s = [p % 12, al % 12, te % 12, ba % 12]; k = 0
                    if th not in s: k += 6
                    if ba % 12 != r: k += 2.5 + (6 if r not in s else 0)
                    if s.count(th) > 1: k += 2
                    if f not in s and p % 12 in P: k += .8
                    k += 4 * (al == p) + 2 * (al == te) + .12 * abs(al - 64) + .12 * abs(te - 58) + .1 * abs(ba - 49); o.append((k, al, te, ba))
        return sorted(o)[:100] or [(50, min(p, 64), 57, 45)]
    def mv(x, y, sp, sq, same):
        k = sum(w * abs(a - b) + (3 if abs(a - b) > 7 else 0) for a, b, w in zip(x[1:], y[1:], (.5, .5, .22))) * (2.2 if same else 1)
        X = (sp,) + x[1:]; Y = (sq,) + y[1:]
        for a in range(4):
            for b in range(a + 1, 4):
                if (X[a] - X[b]) % 12 == (Y[a] - Y[b]) % 12 and (X[a] - X[b]) % 12 in (0, 7) and X[a] != Y[a] and X[b] != Y[b]: k += 9
        return k + (1.5 if Y[1] > X[0] or Y[2] > X[1] or Y[3] > X[2] else 0)
    O = [opts(q[3], q[4]) for q in seq]; D = [o[0] for o in O[0]]; Bk = []
    for n in range(1, len(seq)):
        d, bk = [], []
        for y in O[n]:
            z = min((D[m] + mv(x, y, seq[n - 1][3], seq[n][3], seq[n - 1][4] == seq[n][4]), m) for m, x in enumerate(O[n - 1])); d.append(z[0] + y[0]); bk.append(z[1])
        D = d; Bk.append(bk)
    k = int(np.argmin(D)); path = [k]
    for bk in Bk[::-1]: k = bk[k]; path.append(k)
    V = [O[n][k] for n, k in enumerate(path[::-1])]; parts = []
    for ix in (1, 2, 3):
        N = []
        for (i, a, e, p, c), v in zip(seq, V):
            if N and N[-1]["i"] == i:
                z = N[-1]["n"]
                if z[-1][2] == v[ix]: z[-1] = (z[-1][0], e, v[ix])
                else: z.append((a, e, v[ix]))
            else: N.append(dict(g.notes[i], i=i, n=[(a, e, v[ix])]))
        parts.append(N)
    return parts, CH


# ------------------------------------------------------------ 6-1. 혼성 4부 화성 규칙 자동 검사·교정
SATB_RANGE = {"S": (60, 79), "A": (55, 74), "T": (48, 67), "B": (40, 60)}   # S C4~G5, A G3~D5, T C3~G4, B E2~C4


# ------------------------------------------------------------ 6-0. 주선율 옥타브 정규화 (혼성 4부 소프라노 음역 / 단선 멜로디는 남성 저음이면 +1옥타브)
MELODY_MIN_MEDIAN = 60        # 단선 멜로디: 전체 중앙값이 C4(60) 이하이고 아래 1/4이 C4 미만이면 +1옥타브 (높은음자리표 가독성 — 남성 저음)
MELODY_LOW_QUARTER = 60       # 단선 멜로디: 25% 분위가 C4(60) 미만이어야 '남성 저음'으로 본다 (덧줄이 생기는 저음이 실제로 있는 곡만 올린다)
SATB_S_MIN_MEDIAN = 60        # 혼성 4부 소프라노: C4(60) 미만이면 +1옥타브 (C4~G5)
MELODY_MAX_NOTE = 79          # G5 — 옥타브를 올린 뒤 최고음이 이 높이를 넘지 않게 제한
OCTAVE_BELOW_BAND = 6         # 테시투라(중앙값)보다 이만큼(반음) 넘게 낮은 구간은 한 옥타브 하향 오류로 본다
OCTAVE_ABOVE_BAND = 10
OCTAVE_SWITCH_PENALTY = 9.0   # 구간 옥타브 전환 벌점 (동적 계획법)
SOLO_OCTAVE_WARNING = "낮은 남성 보컬 음역을 높은음자리표 가독성에 맞게 +1옥타브 올렸습니다."
# ② 단선(솔로) 멜로디 저음 구간 +1옥타브 — 전체 곡 이조(위 SOLO_OCTAVE_WARNING)에 안 걸린 곡에서
#    덧줄 2~3개 이상으로 낮은 악구/절만 보수적으로 올린다 (예: 「주의 능력으로 (2)」 1절 B2~C#4).
SOLO_SECTION_FLOOR = 59        # B3 — 이 미만 음이 '저음' (실측: B3=59 로 두면 주의 능력으로 (2)·그 이름의 승리 양쪽 저음 악구가 잡히고 A3=57 은 놓친다)
SOLO_SECTION_LOW_SHARE = 0.5   # 악구 슬롯의 절반 이상이 하한 미만이면 그 악구를 +1옥타브
SOLO_SECTION_KEEP_SHARE = 0.25 # 이미 올린 구간을 이어 갈 최소 저음 비율 (히스테리시스 — 들쑥날쑥 방지)
SOLO_SECTION_GAP = 4           # 1박(16분음표 4칸) 이상 쉬면 악구 경계
SOLO_SECTION_MAX_LEN = 32      # 2마디(32칸)를 넘는 무쉼표 구간은 음 시작점에서 잘라 악구로 판단
SOLO_SECTION_MIN_LEN = 8       # 반 마디(8칸) 미만 짧은 악구는 판단 보류 — 직전 상태 유지
SOLO_SECTION_CEIL_MARGIN = 10  # +1옥타브 뒤 악구 중앙값이 곡 중앙값보다 이만큼(반음) 넘게 높으면 올리지 않는다(과잉 이조 방지)
SOLO_SECTION_ISLAND = 64       # 4마디(64칸) 이하로 짧게 끼인 구간은 앞뒤와 이어 본다 — 한 절 중간에서 옥타브가 끊기지 않게
SOLO_SECTION_WARNING = "저음 악구(절)의 주선율 {n}음을 높은음자리표 가독성에 맞게 +1옥타브 올렸습니다."
# ① 알토 스마트 유니즌 — 화성 배치 뒤 악구 단위로 알토가 편안한 저음 하한(B3=59) 미만이면 소프라노와 유니즌
ALTO_UNISON_FLOOR = 59          # B3 — 편안한 알토 저음 하한 (실측: 59 미만=덧줄 2개 저음 악구가 양곡에서 깔끔히 잡힘)
ALTO_UNISON_LOW_SHARE = 0.5     # 악구 알토 슬롯의 절반 이상이 하한 미만이면 유니즌으로 전환
ALTO_UNISON_KEEP_SHARE = 0.25   # 유니즌을 이어 갈 최소 저음 비율 (이 미만으로 내려가면 다음 악구부터 화음 복귀)
ALTO_UNISON_GAP = 4             # 소프라노가 1박(4칸) 이상 쉬면 악구 경계
ALTO_UNISON_MAX_LEN = 32        # 2마디(32칸)를 넘는 무쉼표 구간은 음 시작점에서 잘라 악구로 판단
ALTO_UNISON_MIN_LEN = 8         # 반 마디(8칸) 미만 짧은 악구는 판단 보류 — 직전 상태 유지
ALTO_UNISON_WARNING = "저음 악구 {p}곳(총 {n}음)에서 알토를 소프라노와 유니즌으로 배치했습니다."


def _phrase_spans(sound, t0, gap=4, max_len=32, onsets=None):
    """sound(불리언 목록, index = t - t0)에서 소리가 이어지는 구간을 악구(phrase)로 나눈다.
    · gap 칸 이상 쉬면 악구 경계 (기본 4칸 = 1박)
    · max_len 칸을 넘는 무쉼표 구간은 그 안의 마지막 음 시작점(없으면 max_len)에서 잘라 최대 2마디 단위로 판단
    반환: 절대 시각(16분음표 칸) 기준 [(s, e), ...]. ① 알토 유니즌·② 솔로 저음 구간이 함께 쓴다."""
    runs = []; s = None; last = None
    for i, v in enumerate(sound):
        if not v: continue
        if s is None: s = i
        elif i - last - 1 >= gap: runs.append((s, last + 1)); s = i
        last = i
    if s is not None: runs.append((s, last + 1))
    on = sorted(set(int(t) - t0 for t in (onsets or [])))
    out = []
    for s, e in runs:
        while e - s > max_len:
            cand = [t for t in on if s < t <= s + max_len]
            cut = max(cand) if cand else s + max_len
            if cut <= s: cut = s + max_len
            out.append((s + t0, cut + t0)); s = cut
        out.append((s + t0, e + t0))
    return out


def _smooth_octave_lift(flat, up):
    """악구별로 정한 '올림' 표시(up)를 선율의 이어짐으로 다듬는다. flat = [(a, e, .., .., p), ...] 시간순.
    ① 올린 구간 사이에 짧게(4마디 이하) 끼인 안 올린 음들: 함께 올리는 편이 앞뒤 도약의 합이 작으면 같이 올린다(최고음 G5 이하일 때만).
    ② 안 올린 구간 사이에 짧게 끼인 올린 음들: 그대로 두는 편이 앞뒤 도약의 합이 작으면 올리지 않는다.
    ③ 절이 바뀌는 경계는 앞뒤 1마디 안에서 원래 크게 뛰던 자리로 맞춘다."""
    up = list(up)
    def runs(v):
        i = 0
        while i < len(up):
            if up[i] != v: i += 1; continue
            j = i
            while j < len(up) and up[j] == v: j += 1
            yield i, j; i = j
    def jumps(i, j, lift):
        k = 12 if lift else 0
        L = flat[i - 1][4] + (12 if up[i - 1] else 0); R = flat[j][4] + (12 if up[j] else 0)
        return abs(flat[i][4] + k - L) + abs(flat[j - 1][4] + k - R)
    for v in (False, True):
        for i, j in list(runs(v)):
            if i == 0 or j == len(up) or flat[j - 1][1] - flat[i][0] > SOLO_SECTION_ISLAND: continue
            if not v and max(f[4] for f in flat[i:j]) + 12 > MELODY_MAX_NOTE: continue
            if jumps(i, j, not v) < jumps(i, j, v): up[i:j] = [not v] * (j - i)
    # ③ 올린 구간과 안 올린 구간의 경계는 앞뒤 1마디 안에서 원래 크게 뛰는 자리(절과 후렴 사이)로 맞춘다
    for i in range(1, len(up)):
        if up[i] == up[i - 1]: continue
        sg = 12 if up[i - 1] else -12
        lo = hi = i
        while lo > 1 and up[lo - 2] == up[i - 1] and flat[i][0] - flat[lo - 1][0] <= 16: lo -= 1
        while hi + 1 < len(up) and up[hi + 1] == up[i] and flat[hi + 1][0] - flat[i][0] <= 16: hi += 1
        def gain(k):
            d = flat[k][4] - flat[k - 1][4]; return abs(d - sg) - abs(d)
        k = min(range(lo, hi + 1), key=lambda k: (gain(k), abs(k - i)))
        a0, a1, v = (k, i, up[i]) if k < i else (i, k, up[i - 1])
        if k == i or (v and max(f[4] for f in flat[a0:a1]) + 12 > MELODY_MAX_NOTE): continue
        up[a0:a1] = [v] * (a1 - a0)
    return up


def normalize_melody_octave(notes, satb=False):
    """주선율(notes=[{'n': [(a, e, p), ...]}, ...])의 옥타브를 다듬는다. notes 의 n 을 직접 바꾼다.
    · 단선(솔로) 멜로디(satb=False): 남성 저음 곡이면 높은음자리표에서 덧줄 없이 읽기 쉽도록 주선율 전체를 +1옥타브 올린다.
      기준: ① 전체 중앙 음높이가 C4(60) 이하이고 ② 25% 분위가 C4(60) 미만(덧줄이 생기는 저음이 실제로 있는 곡)이며
      ③ 95% 분위 최고음 + 12 가 G5(79)를 넘지 않을 때. 여성·고음 곡(이미 C4 이상)은 그대로 둔다. 올렸을 때만 warnings 에 안내를 붙인다.
      (2026-12-29 a45dfe7 에서 '원곡 F0 와 대조하면 1절이 한 옥타브 높게 적힌다'며 꺼 두었던 것을 2026-12-31 사용자 지시
       '솔로 멜로디 악보만 남성 저음일 때 자동으로 +1옥타브 올려서(덧줄 없이) 나오게'로 되살림.
       F0 대조 신뢰도(conf·issue)는 find_notes 안에서 이조 전에 이미 계산해 두므로 이 함수가 그것을 왜곡하지 않는다.)
      전체 곡 이조에 안 걸린 곡(예: 「주의 능력으로 (2)」 — 전체 중앙값 61(C#4)이라 전체 이조는 빠지지만 1절이 덧줄 2~3개 저음)은
      악구(쉼표·최대 2마디 경계) 단위로 검사해, 그 악구 슬롯의 절반 이상이 B3(59) 미만이고 악구 중앙값도 B3 미만이며
      +1옥타브 뒤 최고음이 G5 이하이고 올린 중앙값이 곡 전체 중앙값보다 10반음 넘게 높지 않을 때만 그 악구만 +1옥타브 올린다
      (히스테리시스로 들쑥날쑥 방지).
      ② 단선 구간 보정은 satb=True 소프라노의 저음 구간 검출(아래 ②)과 달리 훨씬 보수적인 규칙(최소 반 마디·저음 비율 50%·근접도)을 쓴다.
    · 혼성 4부(satb=True): 소프라노 음역(C4~G5)에 맞게 (기존 그대로 — 단선 멜로디 이조와 무관)
      ① 전체 중앙 음높이가 C4(60)보다 낮으면 주선율 전체를 +12 반음 올린다(최고음이 G5(79)를 넘지 않는 만큼만 반복).
      ② 남성 저음 절·F0 옥타브 하향처럼 테시투라보다 한 옥타브 가까이 낮게 이어지는 저음 구간은 동적 계획법(상태 0 / +1옥타브, 전환 벌점)으로 구간째 한 옥타브 올린다.
      ③ 밴드 아래에 남은 고립된 저음 음(앞뒤 음 중앙값에 +1옥타브 쪽이 더 가까움)도 한 옥타브 올린다.
    반환: dict(octaves, section_notes, outlier_notes, before_median, after_median, lo, hi, warnings=[...])
    """
    out = dict(octaves=0, section_notes=0, outlier_notes=0, before_median=0.0, after_median=0.0, lo=None, hi=None, warnings=[])
    if not notes: return out
    pitches = lambda: [int(p) for o in notes for _, _, p in (o.get("n") or [])]
    ps = pitches()
    if not ps: return out
    out["before_median"] = float(np.median(ps))
    if not satb:                                  # 단선(솔로) 멜로디 — 남성 저음이면 +1옥타브 (satb=True 경로와 분리)
        if (float(np.median(ps)) <= MELODY_MIN_MEDIAN and float(np.percentile(ps, 25)) < MELODY_LOW_QUARTER
                and float(np.percentile(ps, 95)) + 12 <= MELODY_MAX_NOTE):
            for o in notes: o["n"] = [(a, e, p + 12) for a, e, p in o["n"]]
            out["octaves"] = 1
            out["warnings"].append(SOLO_OCTAVE_WARNING)
            out["after_median"] = float(np.median(pitches()))
            return out
        # ② 전체 곡 이조에 안 걸린 곡 — 덧줄 2~3개 이상 저음 악구(절)만 보수적으로 +1옥타브
        M = float(np.median(ps))
        flat = sorted(((int(a), int(e), oi, ji, int(p)) for oi, o in enumerate(notes) for ji, (a, e, p) in enumerate(o.get("n") or [])), key=lambda x: x[0])
        if flat:
            t0 = flat[0][0]; t1 = max(f[1] for f in flat); n = t1 - t0
            grid = [None] * n
            for a, e, oi, ji, p in flat:
                for t in range(max(a, t0), min(e, t1)): grid[t - t0] = p
            sound = [x is not None for x in grid]
            spans = _phrase_spans(sound, t0, gap=SOLO_SECTION_GAP, max_len=SOLO_SECTION_MAX_LEN, onsets=[f[0] for f in flat])
            state = 0; lifted_spans = []
            for (s, e) in spans:
                seg = [grid[t - t0] for t in range(max(s, t0), min(e, t1)) if grid[t - t0] is not None]
                if not seg: continue
                length = min(e, t1) - max(s, t0)
                low = sum(1 for p in seg if p < SOLO_SECTION_FLOOR) / len(seg)
                med = float(np.median(seg)); ok_peak = max(seg) + 12 <= MELODY_MAX_NOTE
                good = med < SOLO_SECTION_FLOOR and ok_peak and med + 12 <= M + SOLO_SECTION_CEIL_MARGIN   # 악구가 저음이고, 올린 뒤에도 곡 중앙값 근처
                if length < SOLO_SECTION_MIN_LEN: dec = state            # 짧은 악구는 판단 보류 — 직전 상태 유지
                elif state == 0: dec = 1 if (low >= SOLO_SECTION_LOW_SHARE and good) else 0
                else: dec = 1 if (low >= SOLO_SECTION_KEEP_SHARE and good) else 0
                state = dec
                if dec: lifted_spans.append((s, e))
            if lifted_spans:                                          # 악구 경계에 걸친 음은 절반 이상이 올린 구간에 속하면 통째로 올린다
                up = [sum(max(0, min(e, le) - max(a, ls)) for ls, le in lifted_spans) * 2 >= (e - a) for a, e, oi, ji, p in flat]
                up = _smooth_octave_lift(flat, up)                    # 한 절 중간에 낀 몇 음만 낮게 남아 선율이 끊기는 것을 막는다
                for (a, e, oi, ji, p), u in zip(flat, up):
                    if u:
                        old = notes[oi]["n"][ji]; notes[oi]["n"][ji] = (old[0], old[1], int(old[2]) + 12); out["section_notes"] += 1
                if out["section_notes"]: out["warnings"].append(SOLO_SECTION_WARNING.format(n=out["section_notes"]))
        out["after_median"] = float(np.median(pitches()))
        return out
    min_median = SATB_S_MIN_MEDIAN
    while out["octaves"] < 2 and float(np.median(ps)) < min_median:   # ① 전체 옥타브 올림
        if float(np.percentile(ps, 95)) + 12 > MELODY_MAX_NOTE: break  # 최고음이 G5를 크게 넘어갈 만큼은 올리지 않는다
        for o in notes: o["n"] = [(a, e, p + 12) for a, e, p in o["n"]]
        ps = pitches(); out["octaves"] += 1
    if out["octaves"]:
        out["warnings"].append("낮게 잡힌 주선율을 혼성 4부 소프라노 음역에 맞게 +1옥타브 올렸습니다.")
    # ② 저음 구간 되돌림 — 동적 계획법(상태 0: 그대로, 상태 1: +1옥타브)
    M = float(np.median(ps)); lo = M - OCTAVE_BELOW_BAND; hi = M + OCTAVE_ABOVE_BAND
    out["lo"], out["hi"] = lo, hi
    n = len(notes); T = OCTAVE_SWITCH_PENALTY; INF = 1e18
    def cost(o, k):
        c = 0.0
        for _, _, p in o["n"]:
            q = p + 12 * k
            if q > MELODY_MAX_NOTE: return INF
            if q < lo: c += (lo - q) ** 2
            elif q > hi: c += (q - hi) ** 2
        return c
    D = [cost(notes[0], 0), cost(notes[0], 1)]; back = []
    for i in range(1, n):
        row = []
        for k in (0, 1):
            a0 = D[0] + (T if k else 0.0); a1 = D[1] + (T if not k else 0.0)
            row.append((a0, 0) if a0 <= a1 else (a1, 1))
        back.append([r[1] for r in row]); D = [row[0][0] + cost(notes[i], 0), row[1][0] + cost(notes[i], 1)]
    k = 0 if D[0] <= D[1] else 1; path = [k]
    for bk in back[::-1]:
        k = bk[k]; path.append(k)
    path.reverse()
    for i, k_ in enumerate(path):
        if k_:
            notes[i]["n"] = [(a, e, p + 12) for a, e, p in notes[i]["n"]]; out["section_notes"] += len(notes[i]["n"])
    # ③ 밴드 아래에 남은 고립 저음 — 앞뒤 음 중앙값에 +1옥타브 쪽이 더 가까우면 올린다
    flat = sorted(((a, i, j, p) for i, o in enumerate(notes) for j, (a, e, p) in enumerate(o["n"])), key=lambda x: x[0])
    idx = 0
    while idx < len(flat):
        if flat[idx][3] < lo:
            j = idx
            while j < len(flat) and flat[j][3] < lo: j += 1
            ctx = ([flat[idx - 1][3]] if idx > 0 else []) + ([flat[j][3]] if j < len(flat) else [])
            if ctx:
                nmed = float(np.median(ctx)); rp = float(np.median([x[3] for x in flat[idx:j]]))
                if rp + 12 <= min(MELODY_MAX_NOTE, hi) and abs(rp + 12 - nmed) <= abs(rp - nmed) - 2:
                    for (a, i, jj, p) in flat[idx:j]:
                        notes[i]["n"][jj] = (a, notes[i]["n"][jj][1], p + 12); out["outlier_notes"] += 1
            idx = j
        else: idx += 1
    if out["section_notes"]:
        out["warnings"].append(f"저음으로 잡힌 주선율 {out['section_notes']}음을 한 옥타브 올려 음역에 맞췄습니다.")
    if out["outlier_notes"]:
        out["warnings"].append(f"옥타브가 낮게 잡힌 주선율 {out['outlier_notes']}음을 한 옥타브 올렸습니다.")
    out["after_median"] = float(np.median(pitches()))
    return out


def _chord_pcs(ch):
    r = int(ch[0]) % 12; mi = bool(ch[1])
    return {r, (r + (3 if mi else 4)) % 12, (r + 7) % 12}


def _voice_grid(notes, lo, hi, with_owner=False):
    n = hi - lo; grid = [None] * n; owner = [None] * n if with_owner else None
    for oi, o in enumerate(notes):
        for si, (a, e, p) in enumerate(o.get("n") or []):
            for t in range(max(a, lo), min(e, hi)):
                grid[t - lo] = int(p)
                if owner is not None: owner[t - lo] = (oi, si)
    return (grid, owner) if with_owner else grid


def _chord_slot_map(CH, g, b0, b1):
    lo, hi = b0 * g.bar, b1 * g.bar; out = [None] * (hi - lo)
    last = (int(g.tonic), int(g.minor))
    for i in range(b0 * g.beats, b1 * g.beats):
        c = CH.get(i)
        if c: last = c
        for q in range(4):
            s = i * 4 + q
            if lo <= s < hi: out[s - lo] = last
    for k in range(len(out)):
        if out[k] is None: out[k] = last
    return out


def _clash_pair(p, q):
    """두 음이 날카롭게 부딪히는지: 단2도·장7도·단9도(반음 클래스 1/11)."""
    if p is None or q is None: return False
    return abs(int(p) - int(q)) % 12 in (1, 11)


def _harmony_scan(grids, chord_slots, B, ranges=SATB_RANGE):
    """모든 동시 울림 시점(16분 칸)을 전수 검사해 규칙별 위반 수와 의심 마디(1-based)를 돌려준다."""
    n = len(chord_slots); cnt = {"range": 0, "cross": 0, "clash": 0, "parallel": 0}; bars = set(); voices = ("S", "A", "T", "B")
    for t in range(n):
        p = {v: (grids[v][t] if grids.get(v) is not None else None) for v in voices}
        pcs = _chord_pcs(chord_slots[t]); bar = t // B + 1
        for v in ("A", "T", "B"):
            if p[v] is not None and not (ranges[v][0] <= p[v] <= ranges[v][1]): cnt["range"] += 1; bars.add(bar)
        for hi_v, lo_v in (("S", "A"), ("A", "T"), ("T", "B")):
            if p[hi_v] is not None and p[lo_v] is not None and p[hi_v] < p[lo_v]: cnt["cross"] += 1; bars.add(bar)
        for i, a in enumerate(voices):
            for b in voices[i + 1:]:
                if p[a] is None or p[b] is None: continue
                d = abs(p[a] - p[b]) % 12
                if d in (1, 11) or (d == 6 and (p[a] % 12 not in pcs or p[b] % 12 not in pcs)):
                    cnt["clash"] += 1; bars.add(bar)
        if t > 0:
            for i, a in enumerate(voices):
                for b in voices[i + 1:]:
                    ga, gb = grids.get(a), grids.get(b)
                    if ga is None or gb is None: continue
                    pa0, pb0, pa1, pb1 = ga[t - 1], gb[t - 1], ga[t], gb[t]
                    if None in (pa0, pb0, pa1, pb1): continue
                    da, db = pa1 - pa0, pb1 - pb0
                    if da == 0 or db == 0 or (da > 0) != (db > 0): continue
                    i0, i1 = abs(pa0 - pb0) % 12, abs(pa1 - pb1) % 12
                    if (i0 == 7 and i1 == 7) or (i0 == 0 and i1 == 0): cnt["parallel"] += 1; bars.add(bar)
    return cnt, sorted(bars)


def fix_satb_harmony(g, A, T, Bs, CH, b0, b1, max_rounds=3):
    """혼성 4부(A/T/B)를 화성학 규칙으로 자동 검사·교정한다. 소프라노(원곡 멜로디, g.notes)는 옥타브 정규화(낮을 때만) 밖에는 건드리지 않는다.
    규칙: 음역 보호 · 성부 교차 금지 · 반음/장7도 불협화음 회피 · 병행 5도·8도 완화 → 안 풀리면 S 유니즌/옥타브 폴백.
    (규칙 기반 충돌·교차·병행 자동 교정이며 바흐급 예술적 대위법이 아니다.)
    반환: (A, T, Bs, harmony_report)."""
    # 소프라노 음역 검증(안전망) — 호출부에서 옥타브를 맞추지 못한 낮은 주선율(중앙값 < C4)이 있으면 여기서 한 옥타브 올린다
    sp_now = [p for o in g.notes for _, _, p in (o.get("n") or [])]
    soprano_octave_lift = 0
    while sp_now and float(np.median(sp_now)) < SATB_RANGE["S"][0] and float(np.percentile(sp_now, 95)) + 12 <= MELODY_MAX_NOTE:
        for o in g.notes: o["n"] = [(a, e, p + 12) for a, e, p in o["n"]]
        sp_now = [p + 12 for p in sp_now]; soprano_octave_lift += 1
    lo, hi = b0 * g.bar, b1 * g.bar; B = g.bar
    chord_slots = _chord_slot_map(CH, g, b0, b1)
    notes_ref = {"A": A, "T": T, "B": Bs}
    grids = {"S": _voice_grid(g.notes, lo, hi)}; owners = {}
    for v in ("A", "T", "B"): grids[v], owners[v] = _voice_grid(notes_ref[v], lo, hi, True)
    n = hi - lo

    before_cnt, _ = _harmony_scan(grids, chord_slots, B); before_issues = sum(before_cnt.values())

    def set_pitch(v, t, newp):
        own = owners[v][t]
        if own is None: return False
        oi, si = own; a, e, old = notes_ref[v][oi]["n"][si]
        if int(newp) == int(old): return False
        notes_ref[v][oi]["n"][si] = (a, e, int(newp))
        for k in range(max(0, a - lo), min(n, e - lo)):
            if owners[v][k] == own: grids[v][k] = int(newp)
        return True

    def bounds(v, t):
        rlo, rhi = SATB_RANGE[v]
        if v == "A":
            s, t_ = grids["S"][t], grids["T"][t]
            if s is not None: rhi = min(rhi, s)
            if t_ is not None: rlo = max(rlo, t_)
        elif v == "T":
            s, a_, b_ = grids["S"][t], grids["A"][t], grids["B"][t]
            if a_ is not None: rhi = min(rhi, a_)
            if s is not None: rhi = min(rhi, s)
            if b_ is not None: rlo = max(rlo, b_)
        elif v == "B":
            t_ = grids["T"][t]
            if t_ is not None: rhi = min(rhi, t_)
        return rlo, rhi

    def clashes_with_others(v, t, cand):
        return any(_clash_pair(cand, grids[u][t]) for u in ("S", "A", "T", "B") if u != v and grids[u][t] is not None)

    def creates_parallel(v, t, prev_p, cand):
        if t <= 0: return False
        for u in ("S", "A", "T", "B"):
            if u == v: continue
            q0, q1 = grids[u][t - 1], grids[u][t]
            if None in (prev_p, q0, q1): continue
            dv, dq = cand - prev_p, q1 - q0
            if dv == 0 or dq == 0 or (dv > 0) != (dq > 0): continue
            i0, i1 = abs(prev_p - q0) % 12, abs(cand - q1) % 12
            if (i0 == 7 and i1 == 7) or (i0 == 0 and i1 == 0): return True
        return False

    def try_fix(v, t, mode):
        cur = grids[v][t]
        if cur is None: return False
        ch = chord_slots[t]; pcs = _chord_pcs(ch) | {(int(ch[0]) + 10) % 12}; rlo, rhi = SATB_RANGE[v]
        if mode == "range":
            adj = cur
            while adj < rlo: adj += 12
            while adj > rhi: adj -= 12
            if not (rlo <= adj <= rhi): return False
            cands = sorted([p for p in range(rlo, rhi + 1) if p % 12 in pcs], key=lambda p: (abs(p - adj), abs(p - cur)))
        else:
            blo, bhi = bounds(v, t)
            if blo > bhi: return False
            cands = [p for p in range(blo, bhi + 1) if p % 12 in pcs and p != cur]
            if mode == "parallel":
                prev = grids[v][t - 1] if t > 0 else cur
                cands.sort(key=lambda p: (abs(p - cur), abs(p - prev)))
            else:
                cands.sort(key=lambda p: (abs(p - cur), p))
        for p in cands:
            if mode != "range" and abs(p - cur) > 7: continue
            if clashes_with_others(v, t, p): continue
            if mode == "parallel" and creates_parallel(v, t, grids[v][t - 1] if t > 0 else cur, p): continue
            if not set_pitch(v, t, p): continue
            return True
        return False

    for _round in range(max_rounds):
        cnt, _ = _harmony_scan(grids, chord_slots, B)
        if sum(cnt.values()) == 0: break
        changed = False
        # 1) 음역 이탈 → 옥타브 조정 뒤 코드음 스냅
        for t in range(n):
            for v in ("A", "T", "B"):
                p = grids[v][t]
                if p is not None and not (SATB_RANGE[v][0] <= p <= SATB_RANGE[v][1]) and try_fix(v, t, "range"): changed = True
        # 2) 성부 교차 → 아래 성부를 위 성부 아래 코드음으로
        for t in range(n):
            for hi_v, lo_v in (("S", "A"), ("A", "T"), ("T", "B")):
                a_, b_ = grids[hi_v][t], grids[lo_v][t]
                if a_ is not None and b_ is not None and a_ < b_ and try_fix(lo_v, t, "cross"): changed = True
        # 3) 불협화음 충돌 → 소프라노 고정, A/T/B 쪽을 가까운 코드음으로
        for t in range(n):
            for _g in range(4):
                here = False; p = {v: grids[v][t] for v in ("S", "A", "T", "B")}
                for i, a in enumerate(("S", "A", "T", "B")):
                    for b in ("S", "A", "T", "B")[i + 1:]:
                        if p[a] is None or p[b] is None or not _clash_pair(p[a], p[b]): continue
                        movers = [v for v in (a, b) if v != "S"]
                        movers.sort(key=lambda v: (grids[v][t] % 12 in _chord_pcs(chord_slots[t]), abs(grids[v][t] - (p[b] if v == a else p[a]))))
                        for v in movers:
                            if try_fix(v, t, "clash"):
                                p = {w: grids[w][t] for w in ("S", "A", "T", "B")}; changed = True; here = True; break
                        if here: break
                    if here: break
                if not here: break
        # 4) 병행 5도·병행 8도 → 이동이 적은 쪽을 다른 코드음으로 교체(유효할 때만)
        for t in range(1, n):
            for i, a in enumerate(("S", "A", "T", "B")):
                for b in ("S", "A", "T", "B")[i + 1:]:
                    pa0, pb0, pa1, pb1 = grids[a][t - 1], grids[b][t - 1], grids[a][t], grids[b][t]
                    if None in (pa0, pb0, pa1, pb1): continue
                    da, db = pa1 - pa0, pb1 - pb0
                    if da == 0 or db == 0 or (da > 0) != (db > 0): continue
                    i0, i1 = abs(pa0 - pb0) % 12, abs(pa1 - pb1) % 12
                    if not ((i0 == 7 and i1 == 7) or (i0 == 0 and i1 == 0)): continue
                    movers = sorted([v for v in (a, b) if v != "S"], key=lambda v: abs(grids[v][t] - grids[v][t - 1]))
                    if movers and try_fix(movers[0], t, "parallel"): changed = True
        if not changed: break
    # 안전 폴백: 그래도 남은 반음·장7도·단9도 충돌이 있으면 A/T/B를 멜로디(S) 유니즌/옥타브 아래로
    unison_fallbacks = 0
    for t in range(n):
        sp = grids["S"][t]
        if sp is None: continue
        for _g in range(6):
            p = {v: grids[v][t] for v in ("S", "A", "T", "B")}; moved = False
            for i, a in enumerate(("S", "A", "T", "B")):
                for b in ("S", "A", "T", "B")[i + 1:]:
                    if p[a] is None or p[b] is None or not _clash_pair(p[a], p[b]): continue
                    for v in (x for x in (a, b) if x != "S"):
                        blo, bhi = bounds(v, t)
                        cands = [q for q in range(blo, bhi + 1) if q % 12 == sp % 12 and q != grids[v][t]]
                        if cands:
                            q = min(cands, key=lambda q: abs(q - grids[v][t]))
                            if set_pitch(v, t, q):
                                unison_fallbacks += 1; moved = True; break
                    if moved: break
                if moved: break
            if not moved: break
    after_cnt, after_bars = _harmony_scan(grids, chord_slots, B); after_issues = sum(after_cnt.values())
    sp_now = [p for o in g.notes for _, _, p in o["n"]]
    report = dict(before_issues=int(before_issues), after_issues=int(after_issues), fixed_count=int(max(0, before_issues - after_issues)),
                  remaining_bars=[int(x) for x in after_bars], unison_fallbacks=int(unison_fallbacks),
                  before_detail={k: int(v) for k, v in before_cnt.items()}, after_detail={k: int(v) for k, v in after_cnt.items()},
                  soprano_octave_lift=int(soprano_octave_lift), soprano_median=round(float(np.median(sp_now)), 1) if sp_now else None)
    return A, T, Bs, report


# ------------------------------------------------------------ 6-2. 2부(S+A) 편곡·화성 검사 (선택)
DUET_VOICES = ("S", "A")


def _duet_scan(g, S_notes, A, CH, b0, b1):
    """2부(S+A) 짝만 전수 검사한다(16분 칸). 반환: (cnt dict, sorted bars)."""
    lo, hi = b0 * g.bar, b1 * g.bar
    slots = _chord_slot_map(CH, g, b0, b1)
    grids = {"S": _voice_grid(S_notes, lo, hi), "A": _voice_grid(A, lo, hi)}
    return _harmony_scan(grids, slots, g.bar)


def fix_duet_harmony(g, A, CH, b0, b1, max_rounds=3):
    """2부(S+A)의 알토(A)를 화성학 규칙으로 자동 검사·교정한다. 소프라노(g.notes)는 건드리지 않는다.
    규칙: 알토 음역 · S<A 성부 교차 금지 · S-A 반음/장7도·트라이턴 충돌 회피 · 병행 5도·8도 완화.
    그래도 남으면 알토를 소프라노 유니즌으로 내려 확실히 없앤다.
    반환: (A, report)."""
    lo, hi = b0 * g.bar, b1 * g.bar; B = g.bar
    slots = _chord_slot_map(CH, g, b0, b1)
    n = hi - lo
    gridS = _voice_grid(g.notes, lo, hi); gridA, ownerA = _voice_grid(A, lo, hi, True)
    before_cnt, _ = _harmony_scan({"S": gridS, "A": gridA}, slots, B); before_issues = sum(before_cnt.values())

    def set_pitch(t, newp):
        own = ownerA[t]
        if own is None: return False
        oi, si = own; a, e, old = A[oi]["n"][si]
        if int(newp) == int(old): return False
        A[oi]["n"][si] = (a, e, int(newp))
        for k in range(max(0, a - lo), min(n, e - lo)):
            if ownerA[k] == own: gridA[k] = int(newp)
        return True

    def hard_bad(t, p):
        """교차·음역·불협화음 — 병행 5·8도보다 먼저 없애야 하는 위반."""
        sp = gridS[t]
        if not (SATB_RANGE["A"][0] <= p <= SATB_RANGE["A"][1]): return True
        if sp is not None:
            if sp < p: return True
            d = abs(sp - p) % 12; pcs = _chord_pcs(slots[t])
            if d in (1, 11) or (d == 6 and (sp % 12 not in pcs or p % 12 not in pcs)): return True
        return False

    def bad_at(t, p):
        if hard_bad(t, p): return True
        sp = gridS[t]
        if t > 0 and sp is not None and gridS[t - 1] is not None and gridA[t - 1] is not None:
            dv, dq = p - gridA[t - 1], sp - gridS[t - 1]
            if dv != 0 and dq != 0 and (dv > 0) == (dq > 0):
                i0, i1 = abs(gridS[t - 1] - gridA[t - 1]) % 12, abs(sp - p) % 12
                if (i0 == 7 and i1 == 7) or (i0 == 0 and i1 == 0): return True
        return False

    for _ in range(max_rounds):
        cnt, _ = _harmony_scan({"S": gridS, "A": gridA}, slots, B)
        if sum(cnt.values()) == 0: break
        changed = False
        for t in range(n):
            cur = gridA[t]
            if cur is None or not bad_at(t, cur): continue
            sp = gridS[t]; pcs = _chord_pcs(slots[t]) | {(int(slots[t][0]) + 10) % 12}
            top = min(SATB_RANGE["A"][1], sp) if sp is not None else SATB_RANGE["A"][1]
            if top < SATB_RANGE["A"][0]: top = SATB_RANGE["A"][1]
            cands = sorted([p for p in range(SATB_RANGE["A"][0], top + 1) if p % 12 in pcs and p != cur], key=lambda p: (abs(p - cur), -p))
            pick = next((p for p in cands if not bad_at(t, p)), None)
            if pick is None:
                prev = gridA[t - 1] if t > 0 else None
                if prev is not None and not hard_bad(t, prev): pick = int(prev)      # 제자리(움직임 0) → 병행 없음
                else: pick = next((p for p in cands if not hard_bad(t, p)), None)
            if pick is None and sp is not None and SATB_RANGE["A"][0] <= sp <= SATB_RANGE["A"][1]:
                pick = int(sp)                                   # 소프라노 유니즌(교차·충돌 0)
            if pick is not None and set_pitch(t, pick): changed = True
        if not changed: break
    # 안전 폴백 — 남은 교차·반음/장7도 충돌은 알토를 소프라노 유니즌으로
    unison_fallbacks = 0
    for t in range(n):
        sp, ap = gridS[t], gridA[t]
        if sp is None or ap is None: continue
        d = abs(sp - ap) % 12; pcs = _chord_pcs(slots[t])
        bad = sp < ap or d in (1, 11) or (d == 6 and (sp % 12 not in pcs or ap % 12 not in pcs))
        if bad and SATB_RANGE["A"][0] <= sp <= SATB_RANGE["A"][1] and set_pitch(t, sp): unison_fallbacks += 1
    after_cnt, after_bars = _harmony_scan({"S": gridS, "A": gridA}, slots, B)
    report = dict(before_issues=int(before_issues), after_issues=int(sum(after_cnt.values())),
                  fixed_count=int(max(0, before_issues - sum(after_cnt.values()))),
                  remaining_bars=[int(x) for x in after_bars], unison_fallbacks=int(unison_fallbacks),
                  before_detail={k: int(v) for k, v in before_cnt.items()}, after_detail={k: int(v) for k, v in after_cnt.items()})
    return A, report


def _unison_safe_scan(grids, chord_slots, B):
    """알토 유니즌 배치 뒤 화성 안전 점검 — S-A 가 같은 음(유니즌)일 때의 병행 1도는 허용하고
    교차·불협화음·그 밖의 병행 5·8도만 센다. grids 는 {'S','A'(,'T','B')} (16분 칸)."""
    voices = [v for v in ("S", "A", "T", "B") if grids.get(v) is not None]
    n = len(chord_slots); cnt = {"range": 0, "cross": 0, "clash": 0, "parallel": 0}
    for t in range(n):
        p = {v: grids[v][t] for v in voices}; pcs = _chord_pcs(chord_slots[t])
        for v in ("A", "T", "B"):
            if p.get(v) is not None and not (SATB_RANGE[v][0] <= p[v] <= SATB_RANGE[v][1]): cnt["range"] += 1
        for hi_v, lo_v in (("S", "A"), ("A", "T"), ("T", "B")):
            if p.get(hi_v) is not None and p.get(lo_v) is not None and p[hi_v] < p[lo_v]: cnt["cross"] += 1
        for i, a in enumerate(voices):
            for b in voices[i + 1:]:
                if p.get(a) is None or p.get(b) is None: continue
                d = abs(p[a] - p[b]) % 12
                if d in (1, 11) or (d == 6 and (p[a] % 12 not in pcs or p[b] % 12 not in pcs)): cnt["clash"] += 1
        if t > 0:
            for i, a in enumerate(voices):
                for b in voices[i + 1:]:
                    pa0, pb0, pa1, pb1 = grids[a][t - 1], grids[b][t - 1], grids[a][t], grids[b][t]
                    if None in (pa0, pb0, pa1, pb1): continue
                    if (a, b) == ("S", "A") and pa0 == pb0 and pa1 == pb1: continue   # S-A 유니즌 병행 1도는 허용
                    da, db = pa1 - pa0, pb1 - pb0
                    if da == 0 or db == 0 or (da > 0) != (db > 0): continue
                    i0, i1 = abs(pa0 - pb0) % 12, abs(pa1 - pb1) % 12
                    if (i0 == 7 and i1 == 7) or (i0 == 0 and i1 == 0): cnt["parallel"] += 1
    return cnt


def apply_alto_smart_unison(S_notes, A, g, b0, b1, T=None, B=None, CH=None):
    """① 알토 스마트 유니즌 — 화성 배치(fix_satb_harmony·fix_duet_harmony)가 끝난 알토 A 를 악구 단위로 검사한다.
    악구 알토 슬롯의 절반 이상이 편안한 저음 하한(ALTO_UNISON_FLOOR = B3=59) 미만이면(한 음 스침이 아니라 악구 전체가 저음)
    그 악구 전체의 알토를 소프라노 S 와 같은 음(유니즌)으로 바꾼다. 저음 비율이 25% 미만인 악구(안정 음역)로 돌아오면
    다음 악구부터 다시 화음(3도/6도)을 낸다. 반 마디(8칸) 미만 짧은 악구는 판단 보류 — 직전 상태를 따른다(히스테리시스).
    T·B(4부)가 있으면 바꾼 뒤 테너·베이스와의 교차·불협화음·병행 5·8도를 다시 세어 info 에 담는다(S-A 유니즌 병행 1도는 허용).
    A 원본은 바꾸지 않고 새 알토 목록을 돌려준다. 반환: dict(A, info)."""
    lo, hi = b0 * g.bar, b1 * g.bar; n = hi - lo
    info = dict(floor=int(ALTO_UNISON_FLOOR), phrases=0, notes=0, bars=[], ranges=[], before_low_notes=0, before_issues=None, after_issues=None)
    if n <= 0 or not S_notes or not A: return dict(A=A, info=info)
    gridS = _voice_grid(S_notes, lo, hi); gridA = _voice_grid(A, lo, hi)
    onsets = sorted({int(a) for o in S_notes for a, e, p in (o.get("n") or [])})
    spans = _phrase_spans([gridS[t] is not None for t in range(n)], lo, gap=ALTO_UNISON_GAP, max_len=ALTO_UNISON_MAX_LEN, onsets=onsets)
    info["before_low_notes"] = int(sum(1 for t in range(n) if gridA[t] is not None and gridA[t] < ALTO_UNISON_FLOOR))
    state = 0; chosen = []
    for (s, e) in spans:
        av = [gridA[t - lo] for t in range(s, e) if gridA[t - lo] is not None]
        if not av: continue
        low = sum(1 for p in av if p < ALTO_UNISON_FLOOR) / len(av)
        if e - s < ALTO_UNISON_MIN_LEN: dec = state
        elif state == 0: dec = 1 if low >= ALTO_UNISON_LOW_SHARE else 0
        else: dec = 1 if low >= ALTO_UNISON_KEEP_SHARE else 0
        state = dec
        if dec: chosen.append((s, e))
    if not chosen:                                           # 안정 고음 곡 — 화성 100% 보존
        return dict(A=A, info=info)
    merged = []
    for s, e in chosen:                                      # 맞붙은 유니즌 악구는 한 곳으로 센다
        if merged and s <= merged[-1][1]: merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else: merged.append((s, e))
    def clip(notes, a0, a1):
        ev = []
        for o in notes:
            c = o.get("c") or ""; we = bool(o.get("we"))
            for j, (a, e, p) in enumerate(o.get("n") or []):
                if e <= a0 or a >= a1: continue
                s2 = max(int(a), a0); e2 = min(int(e), a1)
                ev.append((s2, e2, int(p), c if (j == 0 and s2 == int(a)) else "", we if (j == 0 and s2 == int(a)) else False))
        ev.sort(key=lambda x: (x[0], x[1])); return ev
    newA = []; cur = lo; copied = 0
    for (s, e) in merged:
        if s > cur: newA.extend(clip(A, cur, s))
        sev = clip(S_notes, s, e); copied += len(sev); newA.extend(sev)
        cur = e
    if cur < hi: newA.extend(clip(A, cur, hi))
    notes_out = []
    for a, e, p, c, we in newA:
        d = dict(c=c, n=[(a, e, p)])
        if we: d["we"] = True
        notes_out.append(d)
    info["phrases"] = len(merged); info["notes"] = int(copied)
    info["bars"] = sorted({(s - lo) // g.bar + 1 for s, e in merged} | {((e - 1) - lo) // g.bar + 1 for s, e in merged})
    info["ranges"] = [[int((s - lo) // g.bar) + 1, int(((e - 1) - lo) // g.bar) + 1] for s, e in merged]
    slots = _chord_slot_map(CH, g, b0, b1) if CH is not None else None
    if slots is not None:                                    # 유니즌으로 바꾼 뒤 성부 교차·불협화음·병행 5·8도
        grids_after = {"S": gridS, "A": _voice_grid(notes_out, lo, hi)}
        grids_before = {"S": gridS, "A": gridA}
        if T is not None: grids_after["T"] = grids_before["T"] = _voice_grid(T, lo, hi)
        if B is not None: grids_after["B"] = grids_before["B"] = _voice_grid(B, lo, hi)
        info["before_issues"] = {k: int(v) for k, v in _unison_safe_scan(grids_before, slots, g.bar).items()}
        info["after_issues"] = {k: int(v) for k, v in _unison_safe_scan(grids_after, slots, g.bar).items()}
    return dict(A=notes_out, info=info)


def build_harmony_voices(g, notes, b0, b1, satb=False, duet=False):
    """주선율 notes 사본으로 화성 성부를 만든다.
    satb=True → 소프라노(S)+알토(A)+테너(T)+베이스(B) 4부, duet=True → 소프라노(S)+알토(A) 2부.
    둘 다 True 면 한 번 편곡한 S/A/T/B 를 4부·2부 결과에 함께 쓴다(2부는 그중 S+A 만).
    소프라노는 normalize_melody_octave(..., satb=True) 로 음역 정규화, A/T/B 는 arrange_satb → fix_satb_harmony(4부 검사·교정)
    → 2부는 fix_duet_harmony(S+A 전용 재검사) → 마지막으로 알토 스마트 유니즌(apply_alto_smart_unison: 저음 악구 알토를 S 와 유니즌으로,
    안정 악구는 화음 복귀)을 4부·2부 공통 A 에 적용한다. 소프라노의 가사·띄어쓰기 필드(o['c'], o['we'])는 복사로 그대로 보존한다.
    반환: dict(S, A, T, B, CH, soprano_norm, satb_report, duet_report, alto_unison, warnings)."""
    S_notes = [dict(o, n=list(o["n"])) for o in notes]
    out = dict(S=S_notes, A=None, T=None, B=None, CH=None, soprano_norm=None, satb_report=None, duet_report=None, warnings=[])
    if not (satb or duet): return out
    sop_norm = normalize_melody_octave(S_notes, satb=True)
    out["soprano_norm"] = sop_norm; out["warnings"].extend(sop_norm["warnings"])
    gs = copy.copy(g); gs.notes = S_notes
    (A0, T0, B0), CH = arrange_satb(gs, b0, b1)
    pre = _duet_scan(gs, S_notes, A0, CH, b0, b1) if duet else None     # 2부 전용 '교정 전' S+A 상태
    A, T, Bs, satb_report = fix_satb_harmony(gs, A0, T0, B0, CH, b0, b1)
    out.update(A=A, T=T, B=Bs, CH=CH, satb_report=satb_report)
    if duet:
        A, d_rep = fix_duet_harmony(gs, A, CH, b0, b1)
        out["A"] = A
        pre_cnt, _ = pre
        after_cnt, after_bars = _duet_scan(gs, S_notes, A, CH, b0, b1)
        sp = [p for o in S_notes for _, _, p in o["n"]]; ap = [p for o in A for _, _, p in o["n"]]
        out["duet_report"] = dict(
            voices="S+A", before_issues=int(sum(pre_cnt.values())), after_issues=int(sum(after_cnt.values())),
            fixed_count=int(max(0, sum(pre_cnt.values()) - sum(after_cnt.values()))),
            remaining_bars=[int(x) for x in after_bars], unison_fallbacks=int(d_rep["unison_fallbacks"]),
            before_detail={k: int(v) for k, v in pre_cnt.items()}, after_detail={k: int(v) for k, v in after_cnt.items()},
            soprano_octave_lift=int(satb_report.get("soprano_octave_lift", 0)),
            soprano_median=round(float(np.median(sp)), 1) if sp else None,
            alto_median=round(float(np.median(ap)), 1) if ap else None,
            alto_range=[int(min(ap)), int(max(ap))] if ap else None)
    # 알토 스마트 유니즌 — 화성 교정이 끝난 알토에 악구 단위로 적용 (4부·2부 공용 A)
    #   4부 검사(T·B)는 satb=True 일 때만 넘긴다 — 2부(S+A) 결과에는 테너·베이스가 없다
    un = apply_alto_smart_unison(S_notes, A, gs, b0, b1, T=(T if satb else None), B=(Bs if satb else None), CH=CH)
    out["alto_unison"] = un["info"]
    out["satb_report"]["alto_unison"] = un["info"]
    if out["duet_report"] is not None: out["duet_report"]["alto_unison"] = un["info"]
    if un["info"]["phrases"]:
        out["A"] = un["A"]
        out["warnings"].append(ALTO_UNISON_WARNING.format(p=un["info"]["phrases"], n=un["info"]["notes"]))
        if out["duet_report"] is not None:                # 유니즌 반영 뒤 알토 통계로 갱신(전에는 바꾸기 전 값이 남았다)
            ap2 = [p for o in out["A"] for _, _, p in o["n"]]
            out["duet_report"]["alto_median_before_unison"] = out["duet_report"]["alto_median"]
            out["duet_report"]["alto_range_before_unison"] = out["duet_report"]["alto_range"]
            out["duet_report"]["alto_median"] = round(float(np.median(ap2)), 1) if ap2 else None
            out["duet_report"]["alto_range"] = [int(min(ap2)), int(max(ap2))] if ap2 else None
    return out


# ------------------------------------------------------------ 7. 악보 그리기
def _pieces(p, L, B):
    r = []
    while L > 0:
        for d in (16, 12, 8, 6, 4, 3, 2, 1):
            if d > L: continue
            if (d == 16 and p) or (d == 12 and p not in ((0, 4) if B == 16 else (0,))) or (d == 8 and p not in (0, 4, 8)) or (d == 6 and p not in (0, 4, 8, 2, 10)): continue
            if (d == 4 and (p % 2 or p % 8 == 6)) or (d == 3 and p % 4 not in (0, 1)) or (d == 2 and p % 4 == 3): continue
            break
        r.append((p, d)); p += d; L -= d
    return r


def _spans(s, e, B):
    while s < e:
        b = s // B; x = min(e, (b + 1) * B)
        for q, d in _pieces(s % B, x - s, B): yield b, q, d
        s = x


# ------------------------------------------------------------ 7-1. 편집용 score_json
def _name_table(fifths):
    """조표(fifths)에 맞는 음이름 표. 조성 안의 7음은 조표대로(예: B장조 F#·C#·D#·G#·A#),
    조성 밖 반음(반음계 변화음)은 겹올림표(F##)·겹내림표를 피하고 가장 간단한 이름(자연음 우선)으로 적는다."""
    names = {}
    for i in range(fifths - 1, fifths + 6):                     # 조성의 7음 (단일 임시표까지만)
        L = "FCGDAEB"[(i + 1) % 7]; a = (i + 1) // 7
        names[(i * 7) % 12] = L + ("#" * a if a > 0 else "-" * -a)
    # 반음계 이름은 모두 임시표 표기('#', '-')로 통일한다 — 'b' 를 섞으면 _events_for 의 alter 계산과
    # MusicXML 변환기(music21 은 플랫을 '-' 로 읽는다)에서 내림표가 사라진다(솔♭3 → 솔3, MIDI 54→55 회귀).
    simple = (["C", "D-", "D", "E-", "E", "F", "G-", "G", "A-", "A", "B-", "B"] if fifths < 0
              else ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"])
    for pc in range(12):
        if pc not in names: names[pc] = simple[pc]
    return names


def _dur_info(d):
    """16분음표 단위 길이 -> (음표 종류, 점 개수)"""
    return {16: ("whole", 0), 12: ("half", 1), 8: ("half", 0), 6: ("quarter", 1), 4: ("quarter", 0),
            3: ("eighth", 1), 2: ("eighth", 0), 1: ("16th", 0)}.get(d, (None, 0))


def _sym(nm, minor):
    return nm.replace("-", "b") + ("m" if minor else "")


def _events_for(notes, b0, b1, g, chords):
    """_part 와 같은 배치 규칙으로 마디별 편집용 음표 목록(score_json의 bars)을 만든다."""
    B = g.bar; names = _name_table(g.fifths)
    bars = [dict(events=[], chords=[]) for _ in range(b1 - b0)]
    def add(m, q, d, ev):
        ev = dict(ev); ev["pos"] = q; ev["dur"] = d
        tp, dots = _dur_info(d); ev["type"] = tp; ev["dots"] = dots
        bars[m - b0]["events"].append(ev)
    def rest(a, b):
        s = a
        while s < b:
            m = s // B; x = min(b, (m + 1) * B)
            for q, d in _pieces(s % B, x - s, B): add(m, q, d, dict(rest=True, lyric=None, tie=None))
            s = x
    cur = b0 * B
    for o in notes:
        for j, (a, e, p) in enumerate(o["n"]):
            if a >= b1 * B or a < b0 * B: continue
            e = min(e, b1 * B)
            if a > cur: rest(cur, a)
            sp = list(_spans(a, e, B))
            for k, (m, q, d) in enumerate(sp):
                nm = names[p % 12]
                oc = p // 12 - 1 + (1 if nm == "C-" else -1 if nm == "B#" else 0)
                tie = None
                if len(sp) > 1: tie = "start" if k == 0 else "stop" if k == len(sp) - 1 else "continue"
                add(m, q, d, dict(rest=False, step=nm[0], alter=nm.count("#") - nm.count("-"), octave=oc, midi=int(p),
                                  lyric=o["c"] if (j == 0 and k == 0) else None, tie=tie,
                                  **({'space_after': bool(o.get("we"))} if (j == 0 and k == 0) else {}),
                                  **({'confidence': round(float(o['conf']), 3), 'issue': o.get('issue', 'ok')} if o.get('conf') is not None else {})))
            cur = e
    if cur < b1 * B: rest(cur, b1 * B)
    last = None
    for i in range(b0 * g.beats, b1 * g.beats):
        c = chords.get(i)
        if c and c != last:
            bars[i // g.beats - b0]["chords"].append(dict(beat=i % g.beats, symbol=_sym(names[c[0]], c[1]))); last = c
    return bars


def _part(notes, b0, b1, g, cl, name, ch=None, first=True, voice="노래"):
    from music21 import stream, note, meter, key, tempo, harmony, tie, instrument, bar
    B = g.bar; f = g.fifths; names = _name_table(f)
    P = stream.Part(id=name or "V"); P.partName = voice; P.partAbbreviation = name; M = [stream.Measure(number=i + 1) for i in range(b1 - b0)]
    ins = instrument.Vocalist(); ins.partName = voice; ins.partAbbreviation = name; ins.instrumentName = voice; ins.midiProgram = 52; M[0].insert(0, ins)
    M[0].append([cl, key.KeySignature(f), meter.TimeSignature(f"{g.beats}/4")])
    if first: M[0].insert(0, tempo.MetronomeMark(number=round(g.bpm)))
    def spans(s, e):
        while s < e:
            b = s // B; x = min(e, (b + 1) * B)
            for q, d in _pieces(s % B, x - s, B): yield b, q, d
            s = x
    def rest(a, b):
        for m, q, d in spans(a, b):
            r = note.Rest(quarterLength=d / 4)
            if d == B: r.fullMeasure = True
            M[m - b0].insert(q / 4, r)
    cur = b0 * B
    for o in notes:
        for j, (a, e, p) in enumerate(o["n"]):
            if a >= b1 * B or a < b0 * B: continue
            e = min(e, b1 * B)
            if a > cur: rest(cur, a)
            sp = list(spans(a, e))
            for k, (m, q, d) in enumerate(sp):
                nm = names[p % 12]; oc = p // 12 - 1 + (1 if nm == "C-" else -1 if nm == "B#" else 0)
                n = note.Note(f"{nm}{oc}", quarterLength=d / 4)
                if len(sp) > 1: n.tie = tie.Tie("start" if k == 0 else "stop" if k == len(sp) - 1 else "continue")
                if j == 0 and k == 0: n.lyrics.append(note.Lyric(text=o["c"], syllabic="single"))
                M[m - b0].insert(q / 4, n)
            cur = e
    if cur < b1 * B: rest(cur, b1 * B)
    last = None
    for i in range(b0 * g.beats, b1 * g.beats) if ch else ():
        c = ch.get(i)
        if c and c != last:
            h = harmony.ChordSymbol(names[c[0]] + ("m" if c[1] else "")); h.writeAsChord = False; M[i // g.beats - b0].insert(i % g.beats, h); last = c
    M[-1].rightBarline = bar.Barline("final"); P.append(M); return P


def _build_score_xml(parts, path, title):
    """music21 로 MusicXML 만 쓴다(순서대로 — music21 전역 상태를 건드릴 수 있어 병렬로 돌리지 않는다)."""
    from music21 import stream, metadata, layout
    sc = stream.Score(); [sc.append(p) for p in parts]
    if len(parts) > 1: sc.insert(0, layout.StaffGroup(parts, symbol="bracket", barTogether=False))
    sc.metadata = metadata.Metadata(title=title, composer="AI 악보 초안"); sc.write("musicxml", path + ".musicxml")


def _pdf_from_xml(path, wide=False):
    """MusicXML → verovio 로 SVG 쪽을 그리고 cairosvg 로 PDF. 파일마다 독립된 도구 객체를 쓰므로 여러 개를 병렬로 돌려도 된다."""
    import verovio, cairosvg
    from pypdf import PdfReader, PdfWriter
    tk = verovio.toolkit(); w = 2000 if wide else 1700
    tk.setOptions(dict(pageWidth=w, pageHeight=int(w * 1.4142), scale=100, pageMarginLeft=170 if wide else 90, pageMarginRight=90, pageMarginTop=80, pageMarginBottom=110, breaks="auto",
                       footer="none", header="auto", lyricSize=4.6, spacingSystem=9, lyricWordSpace=1.6, spacingLinear=.29, spacingNonLinear=.55))
    if not tk.loadData(open(path + ".musicxml", encoding="utf8").read()): raise RuntimeError("악보 그리기 실패")
    pdf = lambda s: PdfReader(io.BytesIO(cairosvg.svg2pdf(bytestring=s.encode(), output_width=595, output_height=842))).pages[0]
    foot = pdf(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595 842" width="595" height="842"><text x="297" y="826" text-anchor="middle" font-family="Noto Sans CJK KR" font-size="7.5" fill="#555">{NOTICE}</text></svg>')
    out = PdfWriter()
    for i in range(1, tk.getPageCount() + 1):
        s = tk.renderToSVG(i); s = s.replace("Times, serif", "Noto Serif CJK KR"); s = re.sub(r'font-family="Times[^"]*"', 'font-family="Noto Serif CJK KR"', s)
        for q, z in (("\uED62", "♯"), ("\uED60", "♭"), ("\uE262", "♯"), ("\uE260", "♭"), ("\uEA66", "♯"), ("\uEA64", "♭"), ("\uECA5", "♩"), ("\uE1D5", "♩")): s = s.replace(q, z)
        s = re.sub("[\U0001D100-\U0001D1FF]", "♩", s); s = re.sub("[\uE000-\uF8FF]", "", s)
        s = re.sub('font-family="(Leipzig|Bravura|VerovioText)"', 'font-family="Noto Serif CJK KR"', s); s = re.sub('font-size="720px">([♯♭])', r'font-size="430px">\1', s)
        pg = pdf(s); pg.merge_page(foot); out.add_page(pg)
    out.write(path + ".pdf")


def _save(parts, path, title, wide=False):
    _build_score_xml(parts, path, title)
    _pdf_from_xml(path, wide)


def _chord_sheet_job(sj, path, title):
    """병렬 PDF 프로세스에서 부를 수 있게 인자만 받는 껍데기(최상위 함수 — pickle 가능)."""
    return write_chord_sheet_pdf(sj, path, title)


# ------------------------------------------------------------ 밖에서 부르는 함수
def transcribe(audio, lyrics, title, out_dir, bpm=None, key=None, feel=None, satb=False, progress=lambda s: None,
               vocal_stem_path=None, bpm_hint=None, meter_hint=None, key_hint=None, lyrics_timed=None, style_mode=None, duet=False):
    """feel: "slow"(발라드) / "fast" / None(자동), meter_hint: "4/4"|"3/4"|"6/8"|None, style_mode: standard|faithful|simple.
    vocal_stem_path: 회원이 직접 올린 보컬 스템 파일(있으면 목소리 재분리를 건너뛴다).
    lyrics_timed: [{start,end,text}] 타임코드 가사(.lrc/.srt). 가사 글에 타임코드가 들어 있으면 자동으로 읽는다.
    satb=True → 혼성 4부(SATB) 문서 추가, duet=True → 2부(S+A: 소프라노+알토) 문서·연습 MP3 추가(기본 False — 기존 반환 키 그대로).
    반환값: {'files': {...}, 'bpm':, 'key':, 'warnings': [...]}. 회원용 오류는 ScoreError."""
    import swift_f0
    from music21 import clef
    os.makedirs(out_dir, exist_ok=True); g = Song(); title = re.sub(r"[\x00-\x1f<>&]", "", title or "").strip()[:80] or "제목 없음"
    if not bpm and bpm_hint: bpm = bpm_hint
    if bpm:
        try: bpm = float(bpm)
        except (TypeError, ValueError): bpm = None
        if bpm is not None and not (40 <= bpm <= 240): bpm = None
    if not key and key_hint: key = key_hint
    if meter_hint not in ("4/4", "3/4", "6/8"): meter_hint = None
    style_mode = style_mode if style_mode in STYLE_MODES else "standard"; g.style = style_mode
    if not lyrics_timed:                                  # 가사 글 안에 타임코드가 있으면 읽는다
        auto_timed = parse_timed_lyrics(lyrics or "")
        if auto_timed: lyrics_timed = auto_timed; lyrics = "\n".join(l["text"] for l in auto_timed)
    progress("목소리와 반주 나누기"); y = load_audio(audio)
    if vocal_stem_path:
        progress("보컬 스템 불러오기"); vocal44 = _fit_len(load_mono(vocal_stem_path), y.shape[1])
        orig = y.mean(0); vv = float(np.dot(vocal44, vocal44))
        a = float(np.dot(orig, vocal44) / vv) if vv > 1e-6 else 0.0
        if not (0.2 <= a <= 2.5): a = 1.0
        inst44 = (orig - a * vocal44).astype("f4")
        g.warnings.append("직접 올린 보컬 스템을 사용해 목소리 재분리를 건너뛰었습니다. 반주는 원곡에서 보컬 스템을 뺀 소리로 만듭니다.")
    else:
        vocal44, inst44 = separate(y)
    del y
    v16 = librosa.resample(vocal44, orig_sr=44100, target_sr=16000).astype("f4"); inst = librosa.resample(inst44, orig_sr=44100, target_sr=22050)
    progress("가사 맞추기"); al = Aligner(); G = al.song(v16); words = clean_lyrics(lyrics); lyric_text = lyrics
    if not words:                                         # 가사가 없을 때만 AI 받아쓰기 → 맞춤법·띄어쓰기 교정
        lyr = resolve_lyrics_text(lyrics, al.greedy(G))
        words = clean_lyrics(lyr["text"]); lyric_text = lyr["text"]; g.warnings.extend(lyr["warnings"])
    if not 4 <= sum(map(len, words)) <= 1500: raise ScoreError("bad_lyrics", "가사가 너무 짧거나 깁니다.")
    progress("음 높이와 박자 찾기"); f0 = swift_f0.SwiftF0().detect(v16, 16000); m = 69 + 12 * np.log2(np.maximum(f0.pitch_hz, 1) / 440); ok = f0.confidence > .9
    if ok.sum() < 200: raise ScoreError("no_vocal", "노래하는 목소리를 찾지 못했습니다.")
    g.tuning = float(np.angle(np.exp(2j * np.pi * m[ok]).mean()) / (2 * np.pi))
    c, b, chroma, first = beat_grid(inst, g, bpm, feel, meter=meter_hint); find_key(chroma, m[ok] - g.tuning, g, key); find_chords(c, b, first, g)
    find_notes(v16, G, al, words, f0, g, timed=lyrics_timed)
    if lyrics_timed and getattr(g, "timed_used", False): g.warnings.append("타임코드 가사(.lrc/.srt)의 시각을 가사 위치에 함께 반영했습니다.")
    # 주선율 옥타브 — 단선(솔로) 멜로디는 남성 저음이면 높은음자리표 가독성을 위해 +1옥타브 올린다(표시용).
    # 혼성 4부·2부의 소프라노(S)는 이 이조 전 원본에서 따로 소프라노 음역(C4~G5) 기준으로 정규화한다(기존 결과 그대로).
    # S_raw 는 반드시 멜로디 이조보다 먼저 떠 둔다 — 나중에 뜨면 이미 +12 된 멜로디가 4부 소프라노로 들어가 화성·보이싱이 달라진다.
    S_raw = [dict(o, n=list(o["n"])) for o in g.notes] if (satb or duet) else None
    mel_norm = normalize_melody_octave(g.notes, satb=False)
    g.warnings.extend(w for w in mel_norm["warnings"] if w not in g.warnings)
    progress("악보 그리기"); B = g.bar; b0 = g.notes[0]["n"][0][0] // B; b1 = (g.notes[-1]["n"][-1][1] + B - 1) // B
    p = os.path.join(out_dir, "melody"); _save([_part(g.notes, b0, b1, g, clef.TrebleClef(), "", g.chords)], p, title)
    files = {"melody_pdf": p + ".pdf", "melody_xml": p + ".musicxml"}
    sj = dict(v=1, title=title, bpm=round(g.bpm), beats=g.beats, key=NN[g.tonic] + ("m" if g.minor else ""), tonic=g.tonic, minor=g.minor,
              fifths=g.fifths, bars=_events_for(g.notes, b0, b1, g, g.chords), satb=None, style_mode=style_mode,
              lyrics=lyric_text)
    satb_notes = None
    duet_notes = None
    if satb or duet:
        # 소프라노는 멜로디와 별도 사본 — 기준이 다르다(소프라노 C4=60 미만이면 +1옥타브, C4~G5)
        # 4부(SATB)와 2부(S+A)는 같은 검증 파이프라인(normalize_melody_octave(satb=True) → arrange_satb → fix_satb_harmony)을 쓰고,
        # 2부는 그중 S·A 만 뽑아 fix_duet_harmony(S+A 전용 검사)를 한 번 더 거친다.
        hv = build_harmony_voices(g, S_raw, b0, b1, satb=satb, duet=duet)
        S_notes, A, T, Bs, CH = hv["S"], hv["A"], hv["T"], hv["B"], hv["CH"]
        g.warnings.extend(w for w in hv["warnings"] if w not in g.warnings)
        harmony_report = hv["satb_report"]; duet_report = hv["duet_report"]
        if satb:
            p = os.path.join(out_dir, "satb")
            _save([_part(S_notes, b0, b1, g, clef.TrebleClef(), "S", CH, voice="소프라노"), _part(A, b0, b1, g, clef.TrebleClef(), "A", first=False, voice="알토"),
                   _part(T, b0, b1, g, clef.Treble8vbClef(), "T", first=False, voice="테너"), _part(Bs, b0, b1, g, clef.BassClef(), "B", first=False, voice="베이스")], p, title + " (혼성 4부)", True)
            files.update(satb_pdf=p + ".pdf", satb_xml=p + ".musicxml"); g.warnings.append("4부의 알토·테너·베이스는 AI가 새로 붙인 편곡입니다.")
            sj["satb"] = dict(S=_events_for(S_notes, b0, b1, g, CH), A=_events_for(A, b0, b1, g, {}), T=_events_for(T, b0, b1, g, {}), B=_events_for(Bs, b0, b1, g, {}))
            sj["harmony_report"] = harmony_report
            if harmony_report.get("fixed_count", 0) > 0:
                g.warnings.append(f"4부 화성 자동 검사로 {harmony_report['fixed_count']}곳을 고쳤습니다(화성학 규칙 기반 · 예술적 대위법 아님). 남은 확인 {len(harmony_report.get('remaining_bars', []))}마디.")
            satb_notes = dict(S=S_notes, A=A, T=T, B=Bs)
        if duet:
            # 2부(S+A) — 2단 오선(소프라노·알토), 별도 PDF·MusicXML·MIDI·파트별 연습 MP3
            p = os.path.join(out_dir, "duet")
            _save([_part(S_notes, b0, b1, g, clef.TrebleClef(), "S", CH, voice="소프라노"), _part(A, b0, b1, g, clef.TrebleClef(), "A", first=False, voice="알토")], p, title + " (2부 · S+A)", True)
            files.update(duet_pdf=p + ".pdf", duet_xml=p + ".musicxml"); g.warnings.append("2부의 알토는 AI가 새로 붙인 편곡입니다(시험 기능).")
            sj["duet"] = dict(S=_events_for(S_notes, b0, b1, g, CH), A=_events_for(A, b0, b1, g, {}))
            sj["duet_report"] = duet_report
            if duet_report.get("fixed_count", 0) > 0:
                g.warnings.append(f"2부 화성 자동 검사로 {duet_report['fixed_count']}곳을 고쳤습니다(화성학 규칙 기반). 남은 확인 {len(duet_report.get('remaining_bars', []))}마디.")
            duet_notes = dict(S=S_notes, A=A)
    sj["review_summary"] = compute_review_summary(sj)
    # 추가 산출물 — 하나가 실패해도 악보 본체는 성공시킨다
    offset = float(g.t0 + b0 * B * g.u); u = float(g.u)
    progress("검산 음원·MIDI·요약 PDF 만들기")
    extra_files = []
    if duet_notes:
        extra_files.append(("duet_midi", lambda: write_duet_midi(sj, os.path.join(out_dir, "duet.mid"))))
    for key_, fn in (
        ("midi", lambda: write_midi(sj, os.path.join(out_dir, "melody.mid"))),
        ("chord_sheet_pdf", lambda: write_chord_sheet_pdf(sj, os.path.join(out_dir, "chord_sheet.pdf"), title)),
        ("vocal_mp3", lambda: write_mp3(vocal44, os.path.join(out_dir, "vocal.mp3"))),
        ("inst_mp3", lambda: write_mp3(inst44, os.path.join(out_dir, "inst.mp3"))),
        ("verify_mp3", lambda: make_verify_mp3(vocal44, sj, offset, u, os.path.join(out_dir, "verify.mp3"))),
    ) + tuple(extra_files):
        try: files[key_] = fn()
        except Exception:
            import traceback; traceback.print_exc()
    if satb_notes:                                    # 혼성 4부 파트별 연습 음원(내 파트 강조 + 내 파트 빼고)
        try: files.update(make_satb_practice_mp3s(satb_notes, sj, out_dir))
        except Exception:
            import traceback; traceback.print_exc()
    if duet_notes:                                    # 2부(S+A) 파트별 연습 음원
        try: files.update(make_duet_practice_mp3s(duet_notes, sj, out_dir))
        except Exception:
            import traceback; traceback.print_exc()
    return dict(files=files, bpm=round(g.bpm), beats=g.beats, key=NN[g.tonic] + ("m" if g.minor else ""), bars=b1 - b0, warnings=g.warnings, notice=NOTICE,
                score_json=sj, review_summary=sj["review_summary"], style_mode=style_mode,
                verify=dict(offset=round(offset, 4), u=round(u, 6), total_sec=round(len(vocal44) / 44100.0, 3)),
                timing=[dict(c=o["c"], start=round(g.t0 + o["n"][0][0] * g.u, 3), end=round(g.t0 + o["n"][-1][1] * g.u, 3)) for o in g.notes])


# ------------------------------------------------------------ 8. 수정본 다시 그리기 (score_json -> MusicXML/PDF)
CHORD_RE = re.compile(r"^([A-G])([#b]?)(m|maj7|m7|7|sus4|sus2|dim|aug)?$")
DUR_OK = {16, 12, 8, 6, 4, 3, 2, 1}


def _part_from_json(bars, meta, cl, name, voice, first=True, with_chords=False):
    from music21 import stream, note, meter, key, tempo, harmony, tie, instrument, bar
    P = stream.Part(id=name or "V"); P.partName = voice; P.partAbbreviation = name
    M = [stream.Measure(number=i + 1) for i in range(len(bars))]
    B = int(meta["beats"]) * 4
    if M:
        ins = instrument.Vocalist(); ins.partName = voice; ins.partAbbreviation = name; ins.instrumentName = voice; ins.midiProgram = 52
        M[0].insert(0, ins); M[0].append([cl, key.KeySignature(int(meta["fifths"])), meter.TimeSignature(f"{int(meta['beats'])}/4")])
        if first: M[0].insert(0, tempo.MetronomeMark(number=int(meta["bpm"])))
    for mi, bd in enumerate(bars):
        m = M[mi]; pos = 0
        for ev in bd.get("events") or []:
            d = ev.get("dur")
            if d not in DUR_OK: continue
            q = int(ev.get("pos", pos))
            if q < 0 or q + d > B: continue
            if ev.get("rest"):
                r = note.Rest(quarterLength=d / 4)
                if d == B and q == 0: r.fullMeasure = True
                m.insert(q / 4, r)
            else:
                step = str(ev.get("step", "C")); alter = int(ev.get("alter", 0)); oc = int(ev.get("octave", 4))
                if step not in "ABCDEFG" or alter not in (-2, -1, 0, 1, 2) or not 0 <= oc <= 9: continue
                nm = step + ("#" * alter if alter > 0 else "-" * -alter) + str(oc)
                n = note.Note(nm, quarterLength=d / 4)
                t = ev.get("tie")
                if t in ("start", "stop", "continue"): n.tie = tie.Tie(t)
                ly = re.sub(r"[\x00-\x1f\x7f\ud800-\udfff\ufffe\uffff]", " ", str(ev.get("lyric") or "")).strip()
                if ly: n.lyrics.append(note.Lyric(text=str(ly)[:20], syllabic="single"))
                m.insert(q / 4, n)
            pos = q + d
        if with_chords:
            for c in bd.get("chords") or []:
                mm = CHORD_RE.match(str(c.get("symbol", "")))
                if not mm: continue
                beat = int(c.get("beat", 0))
                if beat < 0 or beat >= int(meta["beats"]): continue
                sym = mm.group(1) + ("-" if mm.group(2) == "b" else mm.group(2)) + (mm.group(3) or "")
                try:
                    h = harmony.ChordSymbol(sym); h.writeAsChord = False; m.insert(beat, h)
                except Exception: pass
    if M: M[-1].rightBarline = bar.Barline("final")
    P.append(M); return P


def render_score_json(sj, out_dir, fallback_title="", timing=None):
    """편집된 score_json 으로 MusicXML 과 PDF 를 다시 만든다. 파일 경로 dict 반환.
    timing 을 dict 로 넘기면 단계별 걸린 시간(초)을 기록한다(진단용).
    MusicXML 은 순서대로 쓰고, 무거운 악보 PDF·요약 PDF·파트 연습 MP3 는 서로 독립이라 병렬로 그린다
    (저장 요청 45초 제한 안에 90마디 4부+2부 곡도 들어오게 — 클로드 필수 2)."""
    from music21 import clef
    from concurrent.futures import ThreadPoolExecutor
    _t0 = time.time(); _tm = timing if isinstance(timing, dict) else None
    def _mark(k):
        nonlocal _t0
        if _tm is not None: _tm[k] = round(time.time() - _t0, 1); _t0 = time.time()
    os.makedirs(out_dir, exist_ok=True)
    title = re.sub(r"[\x00-\x1f<>&]", "", str(sj.get("title") or fallback_title or "")).strip()[:80] or "제목 없음"
    bars = sj.get("bars") or []
    if not isinstance(bars, list) or not 1 <= len(bars) <= 400: raise ValueError("bars")
    bpm = int(sj.get("bpm") or 100); beats = int(sj.get("beats") or 4); fifths = int(sj.get("fifths") or 0)
    if beats not in (3, 4) or not 30 <= bpm <= 260 or not -7 <= fifths <= 7: raise ValueError("meta")
    meta = dict(bpm=bpm, beats=beats, fifths=fifths)
    files = {}
    # ---- 1) MusicXML (순서대로 — 빠름) ----
    p = os.path.join(out_dir, "melody")
    _build_score_xml([_part_from_json(bars, meta, clef.TrebleClef(), "", "노래", True, True)], p, title)
    files.update(melody_pdf=p + ".pdf", melody_xml=p + ".musicxml")
    satb = sj.get("satb"); duet = sj.get("duet"); sp = dp = None
    if isinstance(satb, dict) and satb.get("S"):
        P = lambda k, c, nm, vo, fi: _part_from_json(satb.get(k) or [], meta, c, nm, vo, fi, k == "S")
        sp = os.path.join(out_dir, "satb")
        _build_score_xml([P("S", clef.TrebleClef(), "S", "소프라노", True), P("A", clef.TrebleClef(), "A", "알토", False),
                          P("T", clef.Treble8vbClef(), "T", "테너", False), P("B", clef.BassClef(), "B", "베이스", False)], sp, title + " (혼성 4부)")
        files.update(satb_pdf=sp + ".pdf", satb_xml=sp + ".musicxml")
    if isinstance(duet, dict) and duet.get("S"):
        P2 = lambda k, c, nm, vo, fi: _part_from_json(duet.get(k) or [], meta, c, nm, vo, fi, k == "S")
        dp = os.path.join(out_dir, "duet")
        _build_score_xml([P2("S", clef.TrebleClef(), "S", "소프라노", True), P2("A", clef.TrebleClef(), "A", "알토", False)], dp, title + " (2부 · S+A)")
        files.update(duet_pdf=dp + ".pdf", duet_xml=dp + ".musicxml")
    _mark("xml")
    # ---- 2) 무거운 것들 병렬 ----
    # verovio·cairosvg 는 한 프로세스 안에서 여러 스레드가 동시에 쓰면 loadData 가 실패한다(실측)
    #   → 악보 PDF·요약 PDF 는 프로세스 병렬(ProcessPoolExecutor)로, 파트 연습 MP3 는 스레드로 동시에 만든다.
    chord_path = os.path.join(out_dir, "chord_sheet.pdf")
    pdf_jobs = {"melody_pdf": (_pdf_from_xml, (p, False))}
    if sp: pdf_jobs["satb_pdf"] = (_pdf_from_xml, (sp, True))
    if dp: pdf_jobs["duet_pdf"] = (_pdf_from_xml, (dp, True))
    pdf_jobs["chord_sheet_pdf"] = (_chord_sheet_job, (sj, chord_path, title))
    practice_jobs = {}
    if sp: practice_jobs["practice_satb"] = lambda: make_satb_practice_mp3s(None, sj, out_dir)
    if dp: practice_jobs["practice_duet"] = lambda: make_duet_practice_mp3s(None, sj, out_dir)
    required_keys = {"melody_pdf", "satb_pdf", "duet_pdf"}
    optional_keys = {"chord_sheet_pdf", "practice_satb", "practice_duet"}
    results, errors = {}, {}
    try:
        # 포크 전에 부모에서 verovio/cairosvg 를 한 번 불러 둔다 — 컨테이너 첫 호출 때 여러 자식이 동시에 초기화하며 loadData 가 실패하던 것 방지
        import verovio as _verovio, cairosvg as _cairosvg  # noqa: F401
        _verovio.toolkit()
    except Exception:
        pass
    try:
        from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
        with ProcessPoolExecutor(max_workers=len(pdf_jobs)) as pex:
            pf = {k: pex.submit(fn, *args) for k, (fn, args) in pdf_jobs.items()}
            with ThreadPoolExecutor(max_workers=max(1, len(practice_jobs))) as tex:
                tf = {k: tex.submit(fn) for k, fn in practice_jobs.items()}
                for k, fu in pf.items():
                    try: results[k] = fu.result()
                    except Exception as e: errors[k] = e
                for k, fu in tf.items():
                    try: results[k] = fu.result()
                    except Exception as e: errors[k] = e
    except Exception as e:
        # 프로세스 풀을 못 쓰는 환경(예: 시험에서 _pdf_from_xml 를 가짜로 바꿔치기) → 순서대로 실행
        print("render parallel fallback:", type(e).__name__, str(e)[:120])
        for k, (fn, args) in pdf_jobs.items():
            if k in results: continue
            try: results[k] = fn(*args)
            except Exception as e2: errors[k] = e2
        for k, fn in practice_jobs.items():
            if k in results: continue
            try: results[k] = fn()
            except Exception as e2: errors[k] = e2
    # 선택 산출물(요약 PDF·연습 MP3)은 실패해도 메인 저장을 막지 않는다 — 실패한 것만 순서대로 다시 시도
    for k in list(optional_keys):
        if k in errors:
            import traceback; traceback.print_exc()
            try:
                results[k] = pdf_jobs[k][0](*pdf_jobs[k][1]) if k in pdf_jobs else practice_jobs[k]()
            except Exception:
                import traceback; traceback.print_exc(); results.pop(k, None)
    # 필수 악보 PDF 는 실패하면 오류로 올린다(병렬 중 실패 → 순서대로 다시 시도)
    for k in list(required_keys):
        if k in errors and k in pdf_jobs:
            try: results[k] = pdf_jobs[k][0](*pdf_jobs[k][1])
            except Exception: raise errors[k]
    if results.get("chord_sheet_pdf"): files["chord_sheet_pdf"] = results["chord_sheet_pdf"]
    if results.get("practice_satb"): files.update(results["practice_satb"])
    if results.get("practice_duet"): files.update(results["practice_duet"])
    _mark("pdf_parallel")
    # ---- 3) MIDI (가벼움) ----
    try: files["midi"] = write_midi(sj, os.path.join(out_dir, "melody.mid"))
    except Exception:
        import traceback; traceback.print_exc()
    if dp:
        try: files["duet_midi"] = write_duet_midi(sj, os.path.join(out_dir, "duet.mid"))
        except Exception:
            import traceback; traceback.print_exc()
    _mark("midi")
    return files


# ------------------------------------------------------------ 9. MIDI(.mid) — 추가 패키지 없이 표준 MIDI 파일 생성
def _vlq(n):
    n = int(max(0, n)); out = [n & 0x7F]; n >>= 7
    while n: out.append((n & 0x7F) | 0x80); n >>= 7
    return bytes(reversed(out))


def _meta_ev(kind, data):
    return b"\xFF" + bytes([kind]) + _vlq(len(data)) + data


CHORD_INTERVALS = {"": (0, 4, 7), "m": (0, 3, 7), "maj7": (0, 4, 7, 11), "m7": (0, 3, 7, 10), "7": (0, 4, 7, 10),
                   "sus4": (0, 5, 7), "sus2": (0, 2, 7), "dim": (0, 3, 6), "aug": (0, 4, 8)}
ROOT_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def _ev_midi(ev):
    if ev.get("midi") is not None:
        try: return int(ev["midi"])
        except (TypeError, ValueError): pass
    step = str(ev.get("step") or "C")[:1].upper(); pc = ROOT_PC.get(step, 0)
    return (int(ev.get("octave", 4)) + 1) * 12 + pc + int(ev.get("alter", 0) or 0)


def _voice_notes(bars, beats):
    """마디별 events -> [(시작16분칸, 끝16분칸, midi)]. 붙임줄(tie)로 이어진 음은 하나로 합친다."""
    B = beats * 4; out = []
    for bi, bar in enumerate(bars or []):
        for ev in bar.get("events") or []:
            if ev.get("rest"): continue
            d = int(ev.get("dur") or 0)
            if d <= 0: continue
            a = bi * B + int(ev.get("pos") or 0); e = a + d; p = _ev_midi(ev); tie = ev.get("tie")
            if out and out[-1][2] == p and out[-1][1] == a and tie in ("stop", "continue") and out[-1][3] in ("start", "continue"):
                out[-1] = (out[-1][0], e, p, tie)
            else:
                out.append((a, e, p, tie))
    return [(a, e, p) for a, e, p, _ in out]


def _midi_track(events, name=None, program=None, channel=0):
    ev = []
    if name: ev.append((0, 0, _meta_ev(0x03, name.encode("utf-8"))))
    if program is not None: ev.append((0, 1, bytes([0xC0 | (channel & 0x0F), int(program) & 0x7F])))
    ev.extend(events)
    ev.sort(key=lambda x: (x[0], x[1]))
    body = bytearray(); prev = 0
    for tick, _, data in ev:
        body += _vlq(tick - prev) + data; prev = tick
    body += _vlq(0) + _meta_ev(0x2F, b"")
    return b"MTrk" + len(body).to_bytes(4, "big") + bytes(body)


def _note_events(notes16, ppq=480, channel=0, vel=96):
    q = ppq // 4; ev = []
    for a, e, p in notes16:
        t0 = int(a) * q; t1 = max(t0 + q // 2, int(e) * q)
        ev.append((t0, 2, bytes([0x90 | (channel & 0x0F), int(p) & 127, vel])))
        ev.append((t1, 1, bytes([0x80 | (channel & 0x0F), int(p) & 127, 0])))
    return ev


def build_midi(sj):
    beats = int(sj.get("beats") or 4); bpm = int(sj.get("bpm") or 100); bars = sj.get("bars") or []
    ppq = 480; B = beats * 4; tracks = []
    # 0번 트랙: 빠르기 · 박자표 · 조표
    tempo = int(round(60_000_000 / max(20, bpm))).to_bytes(3, "big")
    tracks.append(_midi_track([(0, 0, _meta_ev(0x51, tempo)), (0, 0, _meta_ev(0x58, bytes([beats, 2, 24, 8]))),
                               (0, 0, _meta_ev(0x59, bytes([int(sj.get("fifths") or 0) & 0xFF, 1 if sj.get("minor") else 0])))]))
    # 1번: 멜로디(피아노)
    tracks.append(_midi_track(_note_events(_voice_notes(bars, beats), ppq, 0, 96), "Melody", 0, 0))
    # 2번: 코드(트라이아드 화음)
    chord_notes = []
    for bi, bar in enumerate(bars):
        cs = sorted([c for c in (bar.get("chords") or []) if CHORD_RE.match(str(c.get("symbol", "")))], key=lambda c: int(c.get("beat", 0)))
        for k, c in enumerate(cs):
            mm = CHORD_RE.match(str(c["symbol"])); pc = (ROOT_PC[mm.group(1)] + {"#": 1, "b": -1}.get(mm.group(2), 0)) % 12
            ivs = CHORD_INTERVALS.get(mm.group(3) or "", (0, 4, 7))
            b0 = bi * B + int(c.get("beat", 0)) * 4
            b1 = (bi * B + int(cs[k + 1].get("beat", 0)) * 4) if k + 1 < len(cs) else (bi + 1) * B
            for iv in ivs: chord_notes.append((b0, max(b0 + 4, b1), 48 + pc + iv))
    tracks.append(_midi_track(_note_events(chord_notes, ppq, 1, 70), "Chords", 0, 1))
    # 3~6번: 혼성 4부(있을 때만)
    satb = sj.get("satb") if isinstance(sj.get("satb"), dict) else None
    if satb and satb.get("S"):
        for ci, (k, nm) in enumerate((("S", "Soprano"), ("A", "Alto"), ("T", "Tenor"), ("B", "Bass"))):
            if not satb.get(k): continue
            tracks.append(_midi_track(_note_events(_voice_notes(satb[k], beats), ppq, 2 + ci, 84 if k == "S" else 76), nm, 52, 2 + ci))
    hdr = b"MThd" + (6).to_bytes(4, "big") + (1).to_bytes(2, "big") + len(tracks).to_bytes(2, "big") + ppq.to_bytes(2, "big")
    return hdr + b"".join(tracks)


def write_midi(sj, path):
    open(path, "wb").write(build_midi(sj)); return path


def write_duet_midi(sj, path):
    """2부(S+A) MIDI — 멜로디·코드 트랙 + 소프라노(S)·알토(A) 트랙. (satb 없이 duet 만 있어도 만든다)"""
    d = dict(sj); du = sj.get("duet") if isinstance(sj.get("duet"), dict) else {}
    d["satb"] = {"S": du.get("S"), "A": du.get("A")}
    with open(path, "wb") as f: f.write(build_midi(d))
    return path


# ------------------------------------------------------------ 10. L/R 검산 음원 · 파트별 연습 음원 · MP3 쓰기
def _piano_tone(f, dur, sr, amp=0.22):
    n = max(1, int((dur + 0.06) * sr)); t = np.arange(n, dtype="f8") / sr
    w = 2 * np.pi * f * t
    tone = np.sin(w) + 0.42 * np.sin(2 * w) + 0.2 * np.sin(3 * w) + 0.09 * np.sin(4 * w)
    att = np.minimum(1.0, t / 0.006)
    rel = np.minimum(1.0, np.maximum(0.0, (dur + 0.05 - t) / 0.05))
    env = att * np.exp(-t * (1.1 + 0.9 / max(dur, 0.12))) * rel
    return (amp * tone * env).astype("f4")


def _synth_bars(bars, beats, u, total_len, sr=44100):
    B = beats * 4
    end = len(bars or []) * B * u + 0.6
    n = max(int(total_len), int(end * sr))
    y = np.zeros(n, "f4"); chain = []
    for bi, bar in enumerate(bars or []):
        for ev in bar.get("events") or []:
            if ev.get("rest"): continue
            p = _ev_midi(ev); d = int(ev.get("dur") or 0)
            if d <= 0: continue
            t0 = (bi * B + int(ev.get("pos") or 0)) * u; dur = d * u; tie = ev.get("tie")
            if chain and chain[-1][2] == p and tie in ("stop", "continue") and chain[-1][3] in ("start", "continue") and abs(chain[-1][1] - t0) < 0.03:
                chain[-1][1] = t0 + dur; chain[-1][3] = tie
            else: chain.append([t0, t0 + dur, p, tie])
    for t0, t1, p, _ in chain:
        i0 = max(0, int(t0 * sr)); tone = _piano_tone(440.0 * 2 ** ((p - 69) / 12.0), max(0.05, t1 - t0), sr)
        e = min(n, i0 + len(tone))
        if e > i0: y[i0:e] += tone[:e - i0]
    pk = float(np.abs(y).max())
    if pk > 1e-6: y *= 0.82 / pk
    return y


def synth_melody(sj, total_len, sr=44100, offset=0.0, u=None):
    """악보 멜로디 피아노를 정확히 total_len 샘플 길이로 합성한다.
    offset(초)은 악보 0마디 0칸이 원곡의 몇 초 지점인지다. 첫 마디가 노래보다 앞에서 시작하면
    offset 이 음수가 될 수 있다(g.t0 보정) — 그때는 악보 앞부분을 잘라내고 원곡 시작부터 맞춘다.
    반환 배열 길이는 항상 total_len 이다(길이가 넘쳐도 끝을 자른다)."""
    beats = int(sj.get("beats") or 4)
    if not u: u = 15.0 / float(sj.get("bpm") or 100)
    total_len = max(0, int(total_len))
    y = np.zeros(total_len, "f4")
    if total_len == 0: return y
    off_s = float(offset)
    core = _synth_bars(sj.get("bars") or [], beats, u, max(0, total_len - int(round(off_s * sr))), sr)
    off = int(round(off_s * sr))                     # 악보 0초가 들어갈 y 위치
    src0 = max(0, -off)                              # offset 음수 → 악보 앞부분을 건너뛴다
    dst0 = max(0, off)
    n_copy = min(len(core) - src0, total_len - dst0)
    if n_copy > 0: y[dst0:dst0 + n_copy] = core[src0:src0 + n_copy]
    return y


def make_verify_mp3(vocal_mono, sj, offset, u, path, sr=44100, bitrate="160k"):
    """왼쪽(L)=악보 멜로디 피아노, 오른쪽(R)=원곡 보컬. 원곡 길이에 정확히 맞춘 스테레오 MP3.
    (악보 마디가 원곡보다 길게 잡혀도 두 채널 모두 원곡 길이에서 끝을 자른다.)"""
    voc = np.asarray(vocal_mono, "f4")
    if voc.ndim > 1: voc = voc.mean(1)
    n = len(voc)
    L = synth_melody(sj, n, sr, float(offset), float(u))
    if len(L) < n: L = np.pad(L, (0, n - len(L)))
    L = np.asarray(L[:n], "f4"); R = np.zeros(n, "f4"); k = min(n, len(voc)); R[:k] = voc[:k]
    pk = float(np.abs(R).max())
    if pk > 1e-3: R *= 0.82 / pk
    write_mp3(np.stack([L, R], 1), path, sr=sr, bitrate=bitrate)
    return path


def make_verify_from_file(vocal_path, sj, timing, out_path, sr=44100):
    voc = load_mono(vocal_path, sr=sr, min_sec=1.0)
    u = timing.get("u") if isinstance(timing, dict) else None
    off = float(timing.get("offset", 0.0)) if isinstance(timing, dict) else 0.0
    if not u: u = 15.0 / float(sj.get("bpm") or 100)
    return make_verify_mp3(voc, sj, off, float(u), out_path, sr=sr, bitrate="160k")


def _make_practice_mp3s(prefix, voice_bars, sj, out_dir, sr=44100):
    """파트별 연습 음원 공통 생성기: {prefix}_{v}_focus_mp3(내 파트 1.0 · 나머지 0.28) / {prefix}_{v}_minus_mp3(내 파트 빼고)."""
    beats = int(sj.get("beats") or 4); u = 15.0 / float(sj.get("bpm") or 100); B = beats * 4
    total = int((len(sj.get("bars") or []) * B * u + 0.6) * sr)
    voices = list(voice_bars)
    parts = {v: _fit_len(_synth_bars(voice_bars.get(v) or [], beats, u, total, sr), total) for v in voices}
    jobs = []
    for v in voices:
        focus = np.zeros(total, "f4"); minus = np.zeros(total, "f4")
        for w in voices:
            focus += parts[w] * (1.0 if w == v else 0.28)
            if w != v: minus += parts[w] * 0.9
        pk = float(np.abs(focus).max()); focus = focus * (0.85 / pk) if pk > 1e-6 else focus
        pk = float(np.abs(minus).max()); minus = minus * (0.85 / pk) if pk > 1e-6 else minus
        jobs.append((f"{prefix}_{v}_focus_mp3", focus, os.path.join(out_dir, f"{prefix}_{v}_focus.mp3")))
        jobs.append((f"{prefix}_{v}_minus_mp3", minus, os.path.join(out_dir, f"{prefix}_{v}_minus.mp3")))
    # ffmpeg 인코딩은 파일마다 따로라 병렬로 돌린다 — 저장(render) 요청이 오래 걸려 시간 초과되는 것을 막는다
    from concurrent.futures import ThreadPoolExecutor
    out = {}
    with ThreadPoolExecutor(max_workers=min(8, len(jobs) or 1)) as ex:
        futs = {k: ex.submit(write_mp3, x, p, sr=sr, bitrate="96k") for k, x, p in jobs}
        for k, fu in futs.items(): out[k] = fu.result()
    return out


def make_satb_practice_mp3s(notes, sj, out_dir, sr=44100):
    """혼성 4부 파트별 연습 음원: satb_{S,A,T,B}_focus_mp3(내 파트 1.0 · 나머지 0.28) / satb_{}_minus_mp3(내 파트 빼고)."""
    satb = sj.get("satb") or {}
    return _make_practice_mp3s("satb", {v: satb.get(v) for v in ("S", "A", "T", "B")}, sj, out_dir, sr)


def make_duet_practice_mp3s(notes, sj, out_dir, sr=44100):
    """2부(S+A) 파트별 연습 음원: duet_{S,A}_focus_mp3(내 파트 1.0 · 나머지 0.28) / duet_{S,A}_minus_mp3(내 파트 빼고 MR)."""
    duet = sj.get("duet") or {}
    return _make_practice_mp3s("duet", {v: duet.get(v) for v in ("S", "A")}, sj, out_dir, sr)


def write_mp3(samples, path, sr=44100, bitrate="160k"):
    x = np.asarray(samples, "f4")
    pk = float(np.abs(x).max())
    if pk > 0.98: x = x * (0.98 / pk)
    wav = path + ".wav"
    sf.write(wav, x, sr, subtype="PCM_16")
    try:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-codec:a", "libmp3lame", "-b:a", bitrate, path], check=True, capture_output=True, timeout=300)
    finally:
        try: os.remove(wav)
        except OSError: pass
    return path


# ------------------------------------------------------------ 11. 가사+코드 요약 PDF (마디별 코드·가사만)
def _unit_len(ch):
    return 0.55 if ord(ch) < 0x2E80 else 1.0


def _wrap_units(text, max_units):
    lines, cur, w = [], "", 0.0
    for ch in text:
        cw = _unit_len(ch)
        if w + cw > max_units and cur:
            lines.append(cur); cur, w = "", 0.0
        cur += ch; w += cw
    if cur: lines.append(cur)
    return lines or [""]


def _wrap_list(prefix, items, sep, max_units):
    """항목(예: 'B → G')을 통째로 유지한 채 구분자(sep) 자리에서만 줄을 바꾼다."""
    lines, cur, w = [], prefix, sum(_unit_len(c) for c in prefix)
    for it in items:
        iw = sum(_unit_len(c) for c in it)
        at_start = cur == prefix                      # 첫 항목은 prefix 뒤에 구분자 없이 붙인다
        sw = 0.0 if at_start else sum(_unit_len(c) for c in sep)
        if cur and w + sw + iw > max_units:
            lines.append(cur); cur, w = it, iw
        elif cur: cur += ("" if at_start else sep) + it; w += sw + iw
        else: cur, w = it, iw
    if cur: lines.append(cur)
    return lines or [""]


def _svg_esc(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


# ------------------------------------------------------------ 11-1. 기타 카포 추천 · 코드 운지 다이어그램
KEY_ROOT_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_KEY_NAMES_MAJOR = ("C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
_KEY_NAMES_MINOR = ("Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm")
# 키별 '오픈 코드 폼으로 치기 쉬운 정도' (0 = 아주 쉬움 … 5 = 바레 필수)
_KEY_EASE_MAJOR = {0: 0.0, 7: 0.0, 2: 0.5, 9: 0.5, 4: 1.2, 5: 2.6, 10: 3.8, 11: 4.2, 6: 4.2, 1: 4.6, 3: 4.4, 8: 4.8}
_KEY_EASE_MINOR = {9: 0.0, 4: 0.0, 2: 0.4, 11: 1.8, 6: 1.8, 1: 2.3, 7: 2.4, 5: 2.8, 0: 2.9, 10: 3.4, 3: 3.8, 8: 4.2}
_CAPO_FRET_PENALTY = 0.15      # 카포를 한 프렛 높일 때마다 붙는 약간의 불리함
_NO_CAPO_BONUS = 0.8           # 이미 오픈 키면 카포 없이 치는 쪽을 우선
_CAPO_SECOND_GAP = 0.5         # 2순위 카포는 1순위와 이만큼 가까울 때만 함께 보여 준다
_CAPO_MAX_FRET = 7
_CAPO_FUNC_MAJOR = (0, 7, 5, 9, 4, 2, 11, 1, 3, 6, 8, 10)   # I V IV vi iii ii (그 밖은 반음계 순)
_CAPO_FUNC_MINOR = (0, 10, 8, 3, 7, 5, 2, 11, 1, 4, 6, 9)   # i VII VI III v iv ii° (그 밖은 반음계 순)
_SHARP_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


def parse_key_name(key):
    """'B', 'Bb', 'F#m', 'G#m', 'C#min' → (tonic_pc, minor, tonic_text). 읽지 못하면 None."""
    m = re.fullmatch(r"\s*([A-Ga-g])([#b♯♭]?)\s*(m|min|minor|단조|maj|major|장조)?\s*", str(key or ""))
    if not m: return None
    acc = {"#": 1, "♯": 1, "b": -1, "♭": -1}.get(m.group(2), 0)
    pc = (KEY_ROOT_PC[m.group(1).upper()] + acc) % 12
    minor = (m.group(3) or "") in ("m", "min", "minor", "단조")
    txt = m.group(1).upper() + ("" if acc == 0 else ("#" if acc > 0 else "b"))
    return pc, minor, txt


def _key_fifths(pc, minor):
    f = ((pc + (3 if minor else 0)) * 7) % 12
    return f - 12 if f > 6 else f


def key_name(pc, minor, prefer=None):
    if prefer: return prefer + ("m" if minor else "")
    return _KEY_NAMES_MINOR[pc] if minor else _KEY_NAMES_MAJOR[pc]


def key_korean(pc, minor, prefer=None):
    nm = key_name(pc, minor, prefer)
    return (nm[:-1] if minor else nm) + ("단조" if minor else "장조")


def _key_spelling(pc, minor):
    nm = _name_table(_key_fifths(pc, minor))
    return [nm[i].replace("-", "b") for i in range(12)]


def _chord_root_pc(symbol):
    m = CHORD_RE.match(str(symbol or ""))
    if not m: return None
    return (KEY_ROOT_PC[m.group(1)] + {"#": 1, "b": -1}.get(m.group(2), 0)) % 12


def transpose_chord(symbol, semitones, spelling=None):
    """코드 이름을 반음 수만큼 옮긴다(예: B를 -4 → G, G#m을 -4 → Em). 품질(m·7·sus4 등)은 그대로."""
    m = CHORD_RE.match(str(symbol or ""))
    if not m: return str(symbol or "")
    pc = (KEY_ROOT_PC[m.group(1)] + {"#": 1, "b": -1}.get(m.group(2), 0) + int(semitones)) % 12
    root = spelling[pc] if spelling else _SHARP_NAMES[pc]
    return root + (m.group(3) or "")


def _diatonic_chords(pc, minor):
    """조성의 기본 삼화음 6개를 기능 순서(I–V–IV–vi–iii–ii / i–v–VI–III–VII–iv)로."""
    sp = _key_spelling(pc, minor)
    degs = ((0, ""), (7, ""), (5, ""), (9, "m"), (4, "m"), (2, "m")) if not minor else ((0, "m"), (7, "m"), (8, ""), (3, ""), (10, ""), (5, "m"))
    return [sp[(pc + d) % 12] + q for d, q in degs]


def _ordered_used_chords(sj, pc=None, minor=False):
    """곡에서 실제 쓰인 코드(중복 제거)를 기능 순서(I → V → IV → vi → iii → ii …)로. 쓰인 코드가 없으면 조성의 기본 삼화음."""
    seen, out = set(), []
    for bar in sj.get("bars") or []:
        for c in bar.get("chords") or []:
            s = str(c.get("symbol") or "").strip()
            if s and s not in seen and CHORD_RE.match(s):
                seen.add(s); out.append(s)
    if not out and pc is not None:
        out = _diatonic_chords(pc, minor)
    if pc is not None:
        order = _CAPO_FUNC_MINOR if minor else _CAPO_FUNC_MAJOR
        rank = {d: i for i, d in enumerate(order)}
        out.sort(key=lambda s: rank.get((_chord_root_pc(s) - pc) % 12, 99))
    return out


def recommend_capo(key, chords=None):
    """곡 조성으로 기타 카포 프렛(1~7)을 고른다.
    · 이미 C/G/D/A/E·Am/Em/Dm 같은 오픈 키면 no_capo=True — '카포 없이 오픈 코드로 연주 가능'.
    · 아니면 카포를 끼워 가장 쉬운 오픈 폼(shape_key)으로 칠 수 있는 프렛 1~2개(options)와
      원키 → 연주 코드 대응표(mapping)를 돌려준다.
    반환: dict(valid, key, key_label, tonic, minor, fifths, no_capo, options=[dict(capo, shape_key, shape_label,
          shape_pc, open_chords, mapping, mapping_text, score)], mapping=[{'from','to'}], mapping_text, message)
    """
    parsed = parse_key_name(key)
    if not parsed:
        return dict(valid=False, key=str(key or ""), key_label=str(key or ""), tonic=None, minor=False, fifths=None,
                    no_capo=True, options=[], mapping=[], mapping_text="", message="")
    pc, minor, txt = parsed
    used, seen = [], set()
    for c in (chords or []):
        s = str(c or "").strip()
        if CHORD_RE.match(s) and s not in seen:
            seen.add(s); used.append(s)
    if not used: used = _diatonic_chords(pc, minor)
    order = _CAPO_FUNC_MINOR if minor else _CAPO_FUNC_MAJOR
    rank = {d: i for i, d in enumerate(order)}
    used.sort(key=lambda c: rank.get((_chord_root_pc(c) - pc) % 12, 99))
    ease = _KEY_EASE_MINOR if minor else _KEY_EASE_MAJOR
    scored = []
    for n in range(0, _CAPO_MAX_FRET + 1):
        sh = (pc - n) % 12
        sc = ease[sh] + _CAPO_FRET_PENALTY * n - (_NO_CAPO_BONUS if n == 0 else 0.0)
        scored.append((round(sc, 3), n, sh))
    scored.sort()
    no_capo = scored[0][1] == 0

    def option(sc, n, sh):
        sp = _key_spelling(sh, minor)
        mapping = [{"from": c, "to": transpose_chord(c, -n, sp)} for c in used]
        sh_names = [q["to"] for q in mapping]
        return dict(capo=n, shape_key=key_name(sh, minor), shape_label=key_name(sh, minor) + "폼", shape_pc=sh,
                    open_chords=sh_names, mapping=mapping,
                    mapping_text=" · ".join(f"{q['from']} → {q['to']}" for q in mapping), score=sc)

    options = []
    if not no_capo:
        best_sc = scored[0][0]
        for sc, n, sh in scored:
            if n == 0: continue
            if options and sc > best_sc + _CAPO_SECOND_GAP: break
            options.append(option(sc, n, sh))
            if len(options) >= 2: break
    if no_capo or not options:
        used_txt = " · ".join(used)
        no_capo = True
        mapping = [{"from": c, "to": c} for c in used]
        message = f"카포 없이 오픈 코드로 연주 가능 (원키 {key_korean(pc, minor, txt)}: {used_txt})"
        mapping_text = "사용 코드: " + used_txt
    else:
        b = options[0]
        message = f"Capo {b['capo']} ({b['shape_label']}: {'–'.join(b['open_chords'])})"
        if len(options) > 1: message += f" · 또는 Capo {options[1]['capo']} ({options[1]['shape_label']}: {'–'.join(options[1]['open_chords'])})"
        mapping, mapping_text = b["mapping"], b["mapping_text"]
    return dict(valid=True, key=key_name(pc, minor, txt), key_label=key_korean(pc, minor, txt), tonic=pc, minor=minor,
                fifths=_key_fifths(pc, minor), no_capo=no_capo, options=options, mapping=mapping,
                mapping_text=mapping_text, message=message)


# 기타 6현 운지표: [6번줄(저음 E) → 1번줄(고음 e)], x=뮤트(-1) · 0=개방 · 숫자=프렛
_OPEN_GUITAR_SHAPES = {
    "C": "x32010", "Cmaj7": "x32000", "C7": "x32310", "Csus4": "x33011", "Cm": "x35543", "Cm7": "x35343",
    "D": "xx0232", "Dm": "xx0231", "D7": "xx0212", "Dmaj7": "xx0222", "Dsus4": "xx0233", "Dsus2": "xx0230", "Dm7": "xx0211",
    "E": "022100", "Em": "022000", "E7": "020100", "Em7": "020000", "Emaj7": "021100", "Esus4": "022200", "Esus2": "024400",
    "F": "133211", "Fm": "133111", "F7": "131211", "Fmaj7": "xx3210", "Fm7": "131111",
    "G": "320003", "Gm": "355333", "G7": "320001", "Gmaj7": "320002", "Gm7": "353333",
    "A": "x02220", "Am": "x02210", "A7": "x02020", "Am7": "x02010", "Amaj7": "x02120", "Asus4": "x02230", "Asus2": "x02200",
    "B": "x24442", "Bm": "x24432", "B7": "x21202", "Bm7": "x24232", "Bmaj7": "x24342",
    "Bb": "x13331", "Bbm": "x13321", "Bb7": "x13131", "Bbmaj7": "x13231", "Bbm7": "x13121",
    "C#": "x46664", "C#m": "x46654", "C#7": "x46464", "C#m7": "x46454", "C#maj7": "x46564",
    "F#": "244322", "F#m": "244222", "F#7": "242322", "F#m7": "242222", "F#maj7": "243322",
    "G#": "466544", "G#m": "466444", "G#7": "464544", "G#m7": "464444", "G#maj7": "465544",
    "Eb": "x68886", "Ebm": "x68876", "Ebm7": "x68676", "Ebmaj7": "x68786",
}
# 이동 폼: None = 그 줄 뮤트(-1), 숫자 = 기준 프렛(f)에서 더 누르는 프렛
_GUITAR_E_FORM = {"": (0, 2, 2, 1, 0, 0), "m": (0, 2, 2, 0, 0, 0), "7": (0, 2, 0, 1, 0, 0), "m7": (0, 2, 0, 0, 0, 0),
                  "maj7": (0, 2, 1, 1, 0, 0), "sus4": (0, 2, 2, 2, 0, 0), "sus2": (0, 2, 4, 4, 0, 0), "dim": (0, 1, 2, 0, None, 0), "aug": (0, 3, 2, 1, 1, 0)}
_GUITAR_A_FORM = {"": (0, 2, 2, 2, 0), "m": (0, 2, 2, 1, 0), "7": (0, 2, 0, 2, 0), "m7": (0, 2, 0, 1, 0),
                  "maj7": (0, 2, 1, 2, 0), "sus4": (0, 2, 2, 3, 0), "sus2": (0, 2, 2, 0, 0), "dim": (0, 1, 2, 1, None), "aug": (0, 3, 2, 2, 1)}
_GUITAR_DIAG_ROWS = 5          # 운지표 프렛 칸 수(고정)
_GUITAR_DIAG_H = 90.0          # 한 칸(이름 + 운지표 + 원키 이름) 높이


def _parse_shape(text):
    return tuple(-1 if ch in ("x", "X") else int(ch) for ch in text)


def _detect_barre(frets):
    """가장 낮은 프렛이 세 줄 이상을 가로지르면 바레 막대로 그린다(예: F 133211 → 1프렛 0~5줄)."""
    pos = [f for f in frets if f > 0]
    if not pos: return None
    lo = min(pos); idx = [i for i, f in enumerate(frets) if f == lo]
    if len(idx) < 2: return None
    i0, i1 = idx[0], idx[-1]
    if i1 - i0 < 3: return None                       # 세 줄 이하(A 코드 222 등)는 손가락 점으로
    if all(frets[i] >= lo for i in range(i0, i1 + 1)): return (i0, i1, lo)
    return None


def chord_shape(symbol):
    """기타 6현 운지 하나. dict(symbol, frets=(6개, -1=뮤트·0=개방·프렛), base=그림 시작 프렛, barre=(i0,i1,fret)|None).
    흔한 오픈 코드는 표에서, 나머지(예: Gsus4·C#sus2)는 E·A 폼 이동 바레 코드로 만든다. 기호를 읽지 못하면 None."""
    m = CHORD_RE.match(str(symbol or ""))
    if not m: return None
    sym = m.group(1) + (m.group(2) or "") + (m.group(3) or "")
    q = m.group(3) or ""
    if sym in _OPEN_GUITAR_SHAPES:
        frets = _parse_shape(_OPEN_GUITAR_SHAPES[sym])
    else:
        pc = (KEY_ROOT_PC[m.group(1)] + {"#": 1, "b": -1}.get(m.group(2), 0)) % 12
        f6 = (pc - 4) % 12 or 12; f5 = (pc - 9) % 12 or 12
        if f6 <= f5: frets = tuple(-1 if d is None else f6 + d for d in _GUITAR_E_FORM[q])
        else: frets = (-1,) + tuple(-1 if d is None else f5 + d for d in _GUITAR_A_FORM[q])
    pos = [f for f in frets if f > 0]
    base = 1 if (not pos or (min(pos) <= 2 and max(pos) <= 4)) else min(pos)
    return dict(symbol=sym, frets=frets, base=base, barre=_detect_barre(frets))


def guitar_chord_diagram_svg(symbol, shape=None, x=0.0, y=0.0, cell_w=84.8, label=None, sublabel=None,
                             ink="#1c1a17", accent="#8a5a00", muted="#9a8f7a"):
    """한 코드의 기타 6현 운지 다이어그램(SVG 조각). (x, y)는 칸 왼쪽 위, 칸 높이 88pt.
    프렛선 5칸 · 줄 6개 · 뮤트 X / 개방 O · 손가락 점 · 바레 막대 · 시작 프렛(2fr) 표시."""
    sh = shape if shape is not None else chord_shape(symbol)
    if sh is None: return ""
    frets, base, barre = sh["frets"], sh["base"], sh["barre"]
    GW, FG, ROWS = 44.0, 9.9, _GUITAR_DIAG_ROWS
    TOP = y + 27.0
    sx0 = x + (cell_w - GW) / 2.0
    sx = lambda i: sx0 + i * GW / 5.0
    out = [f'<text x="{x + cell_w / 2:.1f}" y="{y + 11.5:.1f}" text-anchor="middle" font-family="Noto Sans CJK KR" font-size="10.4" font-weight="700" fill="{accent}">{_svg_esc(label or sh["symbol"])}</text>']
    out.append(f'<line x1="{sx0:.1f}" y1="{TOP:.1f}" x2="{sx(5):.1f}" y2="{TOP:.1f}" stroke="{ink}" stroke-width="{2.0 if base == 1 else 0.9}"/>')
    for k in range(1, ROWS + 1):
        yy = TOP + k * FG
        out.append(f'<line x1="{sx0:.1f}" y1="{yy:.1f}" x2="{sx(5):.1f}" y2="{yy:.1f}" stroke="{ink}" stroke-width="0.6"/>')
    for i in range(6):
        out.append(f'<line x1="{sx(i):.1f}" y1="{TOP:.1f}" x2="{sx(i):.1f}" y2="{TOP + ROWS * FG:.1f}" stroke="{ink}" stroke-width="{0.9 if i < 3 else 0.6}"/>')
    if base > 1:
        out.append(f'<text x="{sx0 - 3.2:.1f}" y="{TOP + 6.4:.1f}" text-anchor="end" font-family="Noto Sans CJK KR" font-size="6.2" fill="{muted}">{base}fr</text>')
    if barre:
        i0, i1, bf = barre
        cy = TOP + (bf - base + 0.5) * FG
        out.append(f'<rect x="{sx(i0) - 3.2:.1f}" y="{cy - 2.7:.1f}" width="{sx(i1) - sx(i0) + 6.4:.1f}" height="5.4" rx="2.7" fill="{ink}"/>')
    for i, f in enumerate(frets):
        cx = sx(i)
        if f == -1:
            out.append(f'<text x="{cx:.1f}" y="{TOP - 3.8:.1f}" text-anchor="middle" font-family="Noto Sans CJK KR" font-size="7.4" font-weight="700" fill="{ink}">X</text>')
        elif f == 0:
            out.append(f'<text x="{cx:.1f}" y="{TOP - 3.8:.1f}" text-anchor="middle" font-family="Noto Sans CJK KR" font-size="7.4" font-weight="700" fill="{ink}">O</text>')
        else:
            if barre and barre[0] <= i <= barre[1] and f == barre[2]: continue
            cy = TOP + (f - base + 0.5) * FG
            out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="2.9" fill="{ink}"/>')
    if sublabel:
        out.append(f'<text x="{x + cell_w / 2:.1f}" y="{y + 86.5:.1f}" text-anchor="middle" font-family="Noto Sans CJK KR" font-size="6.6" fill="{muted}">{_svg_esc(sublabel)}</text>')
    return "".join(out)


def _instrument_tip(pc, minor, prefer=None):
    """현악기·관악기 참고 한 줄: 원키와 조표 개수 + 바이올린/플루트 등이 옮겨 연주하기 좋은 키."""
    f = _key_fifths(pc, minor)
    cur = f"원키 {key_korean(pc, minor, prefer)} (" + ("조표 없음" if f == 0 else f"{'♯' if f > 0 else '♭'} {abs(f)}개") + ")"
    if abs(f) <= 1:
        return cur + " · 바이올린/플루트도 원키 그대로 연주하기 좋습니다 (조표 " + ("0개" if f == 0 else f"{'♯' if f > 0 else '♭'} {abs(f)}개") + ")"
    best = None
    for d in range(-6, 7):
        if d == 0: continue
        tpc = (pc + d) % 12; tf = _key_fifths(tpc, minor)
        if abs(tf) > 1: continue
        sc = abs(tf) + 0.4 * abs(d)
        if best is None or sc < best[0]: best = (sc, d, tpc, tf)
    if best is None: return cur
    _, d, tpc, tf = best
    mv = f"+{d}키 올려" if d > 0 else f"{d}키 내려"
    acc = "조표 0개" if tf == 0 else f"조표 {'♯' if tf > 0 else '♭'} {abs(tf)}개"
    return f"{cur} · 바이올린/플루트는 K-AI MUSIC 편집기에서 {mv} {key_korean(tpc, minor)}({acc}) 권장"


def _guitar_intro_svg(sj, W=595, ML=34, MR=34):
    """1쪽 맨 위(제목 바로 아래·가사 전) 박스: 기타 카포 추천 + 원키→연주 코드 대응 + 코드 운지 다이어그램 + 다른 악기 1줄.
    반환: (SVG 조각 문자열, 박스 아래 y). 조성을 읽지 못하면 ("", 54)."""
    parsed = parse_key_name(sj.get("key"))
    if parsed: pc, minor, ktxt = parsed
    else:
        t = sj.get("tonic")
        if not (isinstance(t, int) and 0 <= t <= 11): return "", 54
        pc, minor, ktxt = t, bool(sj.get("minor")), None
    used = _ordered_used_chords(sj, pc, minor)
    rec = recommend_capo(key_name(pc, minor, ktxt), used or None)
    pairs = rec["mapping"][:12]
    tip = _instrument_tip(pc, minor, ktxt)
    bx, bw = ML, W - ML - MR
    pad = 9.0; inner = bw - 2 * pad
    top = 54.0
    out, cur = [], top + pad
    if rec["no_capo"]:
        head = f"기타: 카포 없이 오픈 코드로 연주 가능 — 원키 {key_korean(pc, minor, ktxt)}"
        sub = f"원키 {key_korean(pc, minor, ktxt)} — 아래 운지 그대로 연주하세요."
        prefix = "사용 코드: "; mitems = [q["from"] for q in pairs]
    else:
        b = rec["options"][0]
        head = f"기타 카포 추천: Capo {b['capo']} ({b['shape_label']}: {'–'.join(b['open_chords'])})"
        if len(rec["options"]) > 1:
            o2 = rec["options"][1]
            head += f" · 또는 Capo {o2['capo']} ({o2['shape_label']})"
        sub = f"{b['capo']}번 프렛에 카포를 끼우고 아래 운지로 잡으면 원키 {key_korean(pc, minor, ktxt)}로 들립니다."
        prefix = "원키 → 연주 코드: "; mitems = [f"{q['from']} → {q['to']}" for q in pairs]
    for ln in _wrap_list("", head.split(" · "), " · ", inner / 10.2):
        out.append(f'<text x="{bx + pad:.1f}" y="{cur + 9.5:.1f}" font-family="Noto Sans CJK KR" font-size="10.2" font-weight="800" fill="#8a5a00">{_svg_esc(ln)}</text>'); cur += 13.2
    out.append(f'<text x="{bx + pad:.1f}" y="{cur + 7:.1f}" font-family="Noto Sans CJK KR" font-size="8.0" fill="#6b6255">{_svg_esc(sub)}</text>'); cur += 11.5
    for ln in _wrap_list(prefix, mitems, " · ", inner / 7.9):
        out.append(f'<text x="{bx + pad:.1f}" y="{cur + 7.5:.1f}" font-family="Noto Sans CJK KR" font-size="7.9" fill="#1c1a17">{_svg_esc(ln)}</text>'); cur += 10.6
    cur += 2.5
    if pairs:
        cell_w = inner / 6.0
        for ri in range(0, len(pairs), 6):
            for ci, q in enumerate(pairs[ri:ri + 6]):
                to_, from_ = q["to"], q["from"]
                out.append(guitar_chord_diagram_svg(to_, x=bx + pad + ci * cell_w, y=cur, cell_w=cell_w, label=to_,
                                                    sublabel=(f"원키 {from_}" if from_ != to_ else None)))
            cur += _GUITAR_DIAG_H
        cur += 1.0
    if tip:
        for ln in _wrap_units(tip, inner / 7.8):
            out.append(f'<text x="{bx + pad:.1f}" y="{cur + 7.5:.1f}" font-family="Noto Sans CJK KR" font-size="7.8" fill="#6b6255">{_svg_esc(ln)}</text>'); cur += 10.4
    cur += pad - 2.0
    box = f'<rect x="{bx:.1f}" y="{top:.1f}" width="{bw:.1f}" height="{cur - top:.1f}" rx="5" fill="#fbf7ec" stroke="#e3dccb" stroke-width="0.8"/>'
    return box + "".join(out), cur + 6.0


def _wrap_lyric_units(text, max_units):
    """띄어쓰기된 가사 한 줄을 어절(공백) 우선으로 줄바꿈한다. 어절 하나가 칸보다 길면 글자 단위로 나눈다."""
    if not text: return [""]
    lines, cur, w = [], "", 0.0
    for word in str(text).split(" "):
        if not word: continue
        ww = sum(_unit_len(c) for c in word)
        if ww > max_units:
            if cur: lines.append(cur); cur, w = "", 0.0
            lines.extend(_wrap_units(word, max_units)); continue
        sw = 1.0 if cur else 0.0
        if cur and w + sw + ww > max_units:
            lines.append(cur); cur, w = word, ww
        elif cur: cur += " " + word; w += sw + ww
        else: cur, w = word, ww
    if cur: lines.append(cur)
    return lines or [""]


def _token_spacing_from_spaced(tokens, spaced):
    """토큰(음절 또는 영문 단어) 목록 뒤에 공백이 있는지 → list[bool]. spaced 의 비공백 문자열이 tokens 과 같을 때만."""
    if spaced.replace(" ", "") != "".join(tokens): return None
    after, ci = set(), 0
    for ch in spaced:
        if ch == " ": after.add(ci - 1)
        else: ci += 1
    flags, idx = [], 0
    for t in tokens:
        idx += len(t)
        flags.append((idx - 1) in after)
    return flags


def _lyric_spacing_flags(bars, lyrics_text=None):
    """가사 토큰 목록과 토큰 뒤 공백 여부(flags)를 만든다.
    우선순위: ① score_json.lyrics 원문 정렬(원문 공백 그대로) ② 이벤트 space_after 플래그
              ③ 내장 띄어쓰기 복원(kiwipiepy) ④ 없음(붙여 씀)
    반환: (tokens, flags, method) — method 는 'lyrics' | 'event' | 'kiwi' | 'none'"""
    evs = [ev for bar in (bars or []) for ev in (bar.get("events") or [])]
    tokens = [str(ev.get("lyric")) for ev in evs if ev.get("lyric")]
    if not tokens: return [], [], "none"
    # ① 원문 가사 문자열에 정렬 — 원문의 공백을 그대로 복원
    words = clean_lyrics(lyrics_text or "")
    if words:
        seq = [c for w in words for c in w]
        if seq == tokens:
            flags = []
            for w in words: flags.extend([False] * (len(w) - 1) + [True])
            return tokens, flags, "lyrics"
    # ② 엔진이 음표에 붙인 이벤트 플래그(새 score_json)
    raw = [ev.get("space_after") for ev in evs if ev.get("lyric")]
    if len(raw) == len(tokens) and all(isinstance(x, bool) for x in raw):
        return tokens, raw, "event"
    # ③ 붙은 가사에서 띄어쓰기 복원(옛 score_json · 원문이 없을 때)
    spaced = restore_lyrics_spacing("".join(tokens))
    fl = _token_spacing_from_spaced(tokens, spaced) if spaced else None
    if fl is not None and any(fl):
        return tokens, fl, "kiwi"
    return tokens, [False] * len(tokens), "none"


def _spaced_bar_lyrics(bars, flags, tokens):
    """마디마다 가사 문자열을 만든다. flags[k] 가 참이면 k번째 가사 토큰 뒤에 공백을 넣는다."""
    k, out = 0, []
    for bar in bars or []:
        parts = []
        for ev in bar.get("events") or []:
            ly = ev.get("lyric")
            if not ly: continue
            parts.append(str(ly))
            if k < len(flags) and flags[k] and k < len(tokens) - 1: parts.append(" ")
            k += 1
        out.append(re.sub(r"\s+", " ", "".join(parts)).strip())
    return out


def chord_sheet_pages(sj, title):
    """마디별 가사·코드만 뽑은 A4 페이지 SVG 목록(2단 흐름). 1쪽 맨 위에는 기타 카포 추천·운지 다이어그램.
    가사는 원문 lyrics 정렬 → 이벤트 space_after → 내장 띄어쓰기 복원 순으로 공백을 살린다."""
    bars = sj.get("bars") or []; beats = int(sj.get("beats") or 4)
    W, H = 595, 842; ML, MR, MB = 34, 34, 30; GAP = 14; COLW = (W - ML - MR - GAP) / 2.0; X = [ML, ML + COLW + GAP]
    meta = f"♩={int(sj.get('bpm') or 100)} · {beats}/4 · 조 {sj.get('key') or '-'} · {len(bars)}마디"
    head_h = 54; intro_svg, page1_top = _guitar_intro_svg(sj, W, ML, MR); max_units = (COLW - 6) / 8.4
    tokens, flags, _spacing_method = _lyric_spacing_flags(bars, sj.get("lyrics"))
    bar_lyrics = _spaced_bar_lyrics(bars, flags, tokens)
    cells = []
    for bi, bar in enumerate(bars):
        chs = [f"{c.get('symbol', '')}" + ("" if int(c.get("beat", 0)) == 0 else f"({int(c.get('beat', 0)) + 1}박)") for c in (bar.get("chords") or []) if c.get("symbol")]
        cells.append((bi + 1, "  ".join(chs), bar_lyrics[bi] if bi < len(bar_lyrics) else ""))
    pages, state = [], dict(col=0, y=page1_top, body=[])
    def flush():
        pages.append(state["body"]); state["body"] = []; state["col"] = 0; state["y"] = head_h
    for num, chs, lyr in cells:
        lw = _wrap_lyric_units(lyr, max_units)[:5] if lyr else []
        cell_h = 15 + (12 if chs else 0) + len(lw) * 11 + 7
        if state["y"] + cell_h > H - MB:
            state["col"] += 1
            if state["col"] >= 2: flush()
            else: state["y"] = page1_top if not pages else head_h
        x0 = X[state["col"]]
        parts = [f'<text x="{x0:.1f}" y="{state["y"] + 9:.1f}" font-family="Noto Sans CJK KR" font-size="7.2" fill="#9a8f7a">{num}</text>']
        ny = state["y"] + (14 if chs else 8)
        if chs:
            parts.append(f'<text x="{x0 + 16:.1f}" y="{ny:.1f}" font-family="Noto Sans CJK KR" font-size="9.6" font-weight="700" fill="#8a5a00">{_svg_esc(chs)[:80]}</text>'); ny += 12
        for ln in lw:
            parts.append(f'<text x="{x0 + 16:.1f}" y="{ny:.1f}" font-family="Noto Sans CJK KR" font-size="8.8" fill="#1c1a17">{_svg_esc(ln)}</text>'); ny += 11
        parts.append(f'<line x1="{x0:.1f}" y1="{state["y"] + cell_h - 3:.1f}" x2="{x0 + COLW:.1f}" y2="{state["y"] + cell_h - 3:.1f}" stroke="#e3dccb" stroke-width="0.7"/>')
        state["body"].append("".join(parts)); state["y"] += cell_h
    if state["body"] or not pages: pages.append(state["body"])
    out = []
    for pi, body in enumerate(pages):
        head = [f'<text x="{ML}" y="30" font-family="Noto Sans CJK KR" font-size="15" font-weight="800" fill="#1c1a17">{_svg_esc(title)} — 가사·코드 요약</text>',
                f'<text x="{ML}" y="45" font-family="Noto Sans CJK KR" font-size="8.4" fill="#6b6255">{_svg_esc(meta)} · {pi + 1}/{len(pages)}쪽</text>']
        intro = intro_svg if pi == 0 else ""
        out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">' + f'<rect width="{W}" height="{H}" fill="#fffdf8"/>' + "".join(head) + intro + "".join(body) + "</svg>")
    return out


def _svg_to_pdf_bytes(svg):
    """SVG → PDF 1쪽. Modal 이미지에는 cairosvg(libcairo)가 있고, 로컬처럼 카이로가 없으면 PyMuPDF 로 대체한다."""
    try:
        import cairosvg
        return cairosvg.svg2pdf(bytestring=svg.encode("utf-8"), output_width=595, output_height=842)
    except Exception:
        import pymupdf
        # cairosvg 는 595×842 px 를 96dpi 로 읽어 446.25×631.5 pt 로 내보낸다 — 로컬 대체 경로도 같은 쪽 크기로
        s = re.sub(r'width="595" height="842"', 'width="446.25" height="631.5"', svg, count=1)
        d = pymupdf.open(stream=s.encode("utf-8"), filetype="svg")
        try: return d.convert_to_pdf()
        finally: d.close()


def write_chord_sheet_pdf(sj, path, title):
    from pypdf import PdfReader, PdfWriter
    w = PdfWriter()
    for svg in chord_sheet_pages(sj, title or sj.get("title") or "제목 없음"):
        w.add_page(PdfReader(io.BytesIO(_svg_to_pdf_bytes(svg))).pages[0])
    with open(path, "wb") as f: w.write(f)
    return path


# ------------------------------------------------------------ 12. AI 자체 검산 요약 (음표 신호등)
def _grade(conf, issue):
    if conf is None: return "neutral"
    try: conf = float(conf)
    except (TypeError, ValueError): return "neutral"
    if conf < 0.4: return "bad"
    if conf < 0.55 or (issue and issue not in (None, "", "ok")): return "warn"
    return "ok"


def compute_review_summary(sj):
    total = ok = warn = bad = 0; bars = set(); p = r = l = 0
    for bi, bar in enumerate(sj.get("bars") or []):
        for ev in (bar.get("events") or []):
            if ev.get("rest"): continue
            total += 1
            grade = _grade(ev.get("confidence"), ev.get("issue") or "ok")
            if grade == "neutral": continue
            if grade == "ok": ok += 1; continue
            if grade == "bad": bad += 1
            else: warn += 1
            bars.add(bi + 1)
            issue = ev.get("issue") or ""
            if issue == "pitch": p += 1
            elif issue == "rhythm": r += 1
            elif issue == "lyric": l += 1
    return dict(total_notes=total, ok_count=ok, warn_count=warn, bad_count=bad, review_bars=sorted(bars),
                pitch_suspects=p, rhythm_suspects=r, lyric_suspects=l)


if __name__ == "__main__":
    import argparse
    a = argparse.ArgumentParser(); a.add_argument("audio"); a.add_argument("--lyrics"); a.add_argument("--title", default="제목 없음"); a.add_argument("--out", default="out")
    a.add_argument("--bpm", type=float); a.add_argument("--key"); a.add_argument("--feel", choices=["slow", "fast"]); a.add_argument("--satb", action="store_true")
    a.add_argument("--meter", choices=["4/4", "3/4", "6/8"]); a.add_argument("--style", choices=list(STYLE_MODES)); a.add_argument("--vocal-stem") ; a = a.parse_args()
    r = transcribe(a.audio, open(a.lyrics, encoding="utf8").read() if a.lyrics else "", a.title, a.out, a.bpm, a.key, a.feel, a.satb, lambda s: print("·", s, flush=True),
                   vocal_stem_path=a.vocal_stem, meter_hint=a.meter, style_mode=a.style)
    json.dump(r, open(os.path.join(a.out, "result.json"), "w", encoding="utf8"), ensure_ascii=False, indent=1); print({k: v for k, v in r.items() if k != "timing"})
