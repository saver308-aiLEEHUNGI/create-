"""K-AI MUSIC 완곡 영상 — 가사 없이/시간 없이도 노래에 맞추는 자동 싱크 엔진.

이 모듈은 kaimusic-video Modal 렌더 이미지에서만 쓴다(프로브·유튜브 함수는 이 모듈을 import 하지 않는다).
  · separate_vocals_from_audio(path) : UVR MDX-NET(Voc_FT) 로 보컬만 분리 (모델 voc.onnx)
  · transcribe_lines(path, duration)  : SenseVoice CTC → 글자별 시각 → 가사 줄·시각 자동 생성 (가사가 아예 없을 때)
  · align_lines(path, texts, duration): 주어진 가사 텍스트를 SenseVoice CTC 강제 정렬(DP)로 줄마다 시작 시각 계산
  · 실패하면 LyricError(code) 를 던진다 — 부르는 쪽(video_engine)이 에너지 VAD → 균등 배분으로 내려간다.

모델 파일(Modal 이미지 빌드 때 내려받아 SHA-256 검증 — kaimusic-score 와 같은 파일):
  /models/lyric/voc.onnx
  /models/lyric/sensevoice/model.int8.onnx
  /models/lyric/sensevoice/tokens.txt
경로는 환경변수 LYRIC_MODEL_DIR 로 바꿀 수 있다(로컬 시험용).
"""
import os
import re
import subprocess

import numpy as np

MODEL_DIR = os.environ.get("LYRIC_MODEL_DIR", "/models/lyric")
FRAME_SEC = 0.06            # SenseVoice 출력 1프레임 = 960 샘플(16 kHz) = 60 ms
HOP = 160                   # 10 ms (16 kHz) — 목소리 구간 찾기 해상도
SILENCE_LOGIT = -25.0
MIN_UNITS = 2


class LyricError(Exception):
    def __init__(self, code, message=""):
        super().__init__(message or code)
        self.code = code


# ------------------------------------------------------------------ 오디오 읽기 ----
def _ffmpeg_pcm(path, sr, channels, max_sec=None, ffmpeg="ffmpeg"):
    args = [ffmpeg, "-v", "error", "-i", path]
    if max_sec:
        args += ["-t", str(int(max_sec) + 1)]
    args += ["-f", "f32le", "-ac", str(channels), "-ar", str(sr), "-"]
    try:
        p = subprocess.run(args, capture_output=True, timeout=180)
    except subprocess.TimeoutExpired:
        raise LyricError("audio_timeout", "음원을 읽는 데 너무 오래 걸립니다.")
    if p.returncode != 0 or len(p.stdout) < sr * channels * 0.5 * 4:
        raise LyricError("bad_audio", "음원 파일을 읽을 수 없습니다.")
    return np.frombuffer(p.stdout, "f4").astype("f4").copy()


def load_stereo_44k(path):
    y = _ffmpeg_pcm(path, 44100, 2)
    return y.reshape(-1, 2).T


def load_mono_16k(path):
    return _ffmpeg_pcm(path, 16000, 1)


def _resample_16k(mono44):
    """44.1k 모노 → 16k. librosa 없이 간단한 선형 보간(받아쓰기용이라 충분)."""
    n = int(round(len(mono44) * 16000 / 44100))
    if n <= 0:
        return np.zeros(0, "f4")
    idx = np.linspace(0, len(mono44) - 1, n)
    return np.interp(idx, np.arange(len(mono44)), mono44).astype("f4")


# ---------------------------------------------------------- 1) 보컬 분리 (UVR) ----
def _ort_session(model_path, threads=None):
    import onnxruntime as ort
    if not os.path.exists(model_path):
        raise LyricError("no_model", f"모델 없음: {model_path}")
    so = ort.SessionOptions()
    # 메모리 폭주 방지 — 컨테이너 8GB·로컬 2GB 어디서든 안전하게 (실측상 속도 차이는 작음)
    so.enable_cpu_mem_arena = False
    so.enable_mem_pattern = False
    th = threads or int(os.environ.get("LYRIC_THREADS", "4") or 4)
    so.intra_op_num_threads = max(1, th)
    return ort.InferenceSession(model_path, so, providers=["CPUExecutionProvider"])


def separate_vocals(y):
    """스테레오 44.1k ndarray(2,N) → 모노 보컬 44.1k ndarray(N,). kaimusic-score 의 separate() 와 같은 파라미터."""
    import librosa
    if not os.path.exists(os.path.join(MODEL_DIR, "voc.onnx")):
        raise LyricError("no_model", "보컬 분리 모델이 없습니다.")
    s = _ort_session(os.path.join(MODEL_DIR, "voc.onnx"))
    N, H, F, T = 7680, 1024, 3072, 256
    chunk = H * (T - 1)
    trim = N // 2
    gen = chunk - 2 * trim
    L = y.shape[1]
    pad = gen + trim - (L % gen)
    m = np.concatenate([np.zeros((2, trim), "f4"), y.astype("f4"), np.zeros((2, pad + trim), "f4")], 1)
    out = np.zeros((2, L), "f4")
    name = s.get_inputs()[0].name
    for i in range(0, m.shape[1] - chunk + 1, gen):
        S = librosa.stft(m[:, i:i + chunk], n_fft=N, hop_length=H, pad_mode="reflect")
        x = np.stack([S[0].real, S[0].imag, S[1].real, S[1].imag])[None, :, :F, :T].astype("f4")
        x[:, :, :3] = 0
        o = s.run(None, {name: x})[0][0]
        R = np.zeros_like(S)
        R[0, :F] = o[0] + 1j * o[1]
        R[1, :F] = o[2] + 1j * o[3]
        seg = librosa.istft(R, hop_length=H, n_fft=N, length=chunk)[:, trim:trim + gen]
        n = min(seg.shape[1], L - i)
        if n > 0:
            out[:, i:i + n] = seg[:, :n]
        del S, x, o, R, seg
    return out.mean(0) * 1.021


def prepare_vocal_16k(path, log=print):
    """음원 → 보컬 16k 모노. 분리가 실패하면 원곡(모노)을 그대로 쓴다(정확도는 조금 낮아짐)."""
    try:
        y = load_stereo_44k(path)
        v44 = separate_vocals(y)
        del y
        return _resample_16k(v44), "separated"
    except LyricError:
        raise
    except Exception as e:                       # 메모리·모델 문제 등 → 원곡으로 폴백
        log("보컬 분리 실패 — 원곡으로 진행:", type(e).__name__)
        mono = load_mono_16k(path)
        return mono, "mix"


# ------------------------------------------------- 2) SenseVoice CTC (받아쓰기·정렬) ----
class SenseVoice:
    def __init__(self, lang="ko"):
        import kaldi_native_fbank as knf  # noqa: F401  (없으면 LyricError)
        model = os.path.join(MODEL_DIR, "sensevoice", "model.int8.onnx")
        tok_path = os.path.join(MODEL_DIR, "sensevoice", "tokens.txt")
        if not (os.path.exists(model) and os.path.exists(tok_path)):
            raise LyricError("no_model", "SenseVoice 모델이 없습니다.")
        self.s = _ort_session(model, threads=min(4, int(os.environ.get("LYRIC_THREADS", "4") or 4)))
        md = self.s.get_modelmeta().custom_metadata_map
        self.nm = np.array([float(q) for q in md["neg_mean"].split(",")], "f4")
        self.iv = np.array([float(q) for q in md["inv_stddev"].split(",")], "f4")
        # lang: ko(기본·기존 동작과 동일) | en | ja | zh | yue | auto — 모델 메타데이터의 lang_<x> 값을 쓴다
        self.lang = int(md.get("lang_" + str(lang or "ko"), md["lang_ko"]))
        self.itn = int(md["without_itn"])
        rows = [l.rsplit(" ", 1) for l in open(tok_path, encoding="utf8").read().split("\n") if l]
        self.tok = {a: int(b) for a, b in rows}
        self.inv = {v: k for k, v in self.tok.items()}
        self._fbank_opts = None
        self.knf = knf

    # ---- fbank + onnx 한 구간 로그확률 (T×V) ----
    def _logp(self, w):
        knf = self.knf
        if self._fbank_opts is None:
            o = knf.FbankOptions()
            o.frame_opts.dither = 0
            o.frame_opts.window_type = "hamming"
            o.frame_opts.samp_freq = 16000
            o.frame_opts.snip_edges = False
            o.mel_opts.num_bins = 80
            self._fbank_opts = o
        f = knf.OnlineFbank(self._fbank_opts)
        f.accept_waveform(16000, np.asarray(w, "f4").tolist())
        f.input_finished()
        n = f.num_frames_ready
        if n <= 0:
            return np.zeros((0, len(self.tok)), "f4")
        X = np.array([f.get_frame(i) for i in range(n)], "f4")
        X = np.concatenate([np.repeat(X[:1], 3, 0), X, np.repeat(X[-1:], 7, 0)])
        L = np.stack([X[i:i + 7].ravel() for i in range(0, len(X) - 7, 6)])
        L = (L + self.nm) * self.iv
        k = [i.name for i in self.s.get_inputs()]
        r = self.s.run(None, {k[0]: L[None].astype("f4"), k[1]: np.array([len(L)], "int32"),
                              k[2]: np.array([self.lang], "int32"), k[3]: np.array([self.itn], "int32")})[0][0]
        return (r - np.logaddexp.reduce(r, 1, keepdims=True))[4:].astype("f4")

    # ---- 노래가 나오는 구간(60ms 프레임) — kaimusic-score Aligner.song 과 같은 방식 ----
    def voice_segments(self, x):
        hop = HOP
        if len(x) < 400:
            return []
        n = (len(x) - 400) // hop
        win = np.lib.stride_tricks.sliding_window_view(x, 400)[::hop][:n]
        r = np.sqrt(win.__pow__(2).mean(1) + 1e-12)
        db = 20 * np.log10(r)
        on = np.flatnonzero(db > np.percentile(db, 95) - 28)
        if len(on) < 40:
            return []
        seg, s, p = [], on[0], on[0]
        for k in on[1:]:
            if k - p > 28:
                seg.append([int(s), int(p)])
                s = k
            p = k
        seg.append([int(s), int(p)])
        seg = [q for q in seg if q[1] - q[0] > 20]
        if not seg:
            return []
        sm = np.convolve(db, np.ones(9) / 9, "same")
        out = []

        def split(a, b):
            if b - a < 1400:
                out.append([a, b])
                return
            c = a + 300 + int(sm[a + 300:b - 300].argmin())
            split(a, c)
            split(c, b)

        for a, b in seg:
            split(a, b)
        M = [out[0]]
        for a, b in out[1:]:
            if b - M[-1][0] < 900 and a - M[-1][1] < 60:
                M[-1][1] = b
            else:
                M.append([a, b])
        return M

    def _seg_frames(self, x, seg):
        """segment [a,b](10ms 프레임) → (i0 출력프레임, lp)"""
        i0 = max(0, seg[0] * HOP - 1600) // 960
        s0 = i0 * 960
        s1 = min(len(x), seg[1] * HOP + 3200)
        if s1 - s0 < 400:
            return i0, None
        return i0, self._logp(x[s0:s1])

    def _num_frames(self, x):
        return len(x) // 960 + 2

    # ---- 3-1) 가사 없을 때: 프레임별 최고 토큰만 남긴다(거대한 T×V 행렬을 만들지 않음) ----
    def top_tokens(self, x):
        T = self._num_frames(x)
        ids = np.zeros(T, "i4")
        ps = np.ones(T, "f4")
        for seg in self.voice_segments(x):
            i0, lp = self._seg_frames(x, seg)
            if lp is None or len(lp) == 0:
                continue
            e = min(T, i0 + len(lp))
            if e <= i0:
                continue
            part = lp[:e - i0]
            ids[i0:e] = part.argmax(1)
            ps[i0:e] = np.exp(part.max(1))
        return ids, ps

    # ---- 3-2) 가사가 있을 때: 글자(음절) 순서를 CTC DP 로 프레임에 정렬 ----
    def ids_for(self, unit):
        return [self.tok[q] for q in (unit, "▁" + unit) if q in self.tok][:1]

    def align_units(self, x, units):
        """units: 글자/단어 문자열 목록(순서대로). 반환 (on_frames, hit) — units 와 같은 길이."""
        seq, own = [], []
        for k, u in enumerate(units):
            t = self.ids_for(u) or [j for z in u for j in self.ids_for(z)]
            for j in t:
                seq.append(j)
                own.append(k)
        if not seq:
            raise LyricError("bad_lyrics", "가사를 읽을 수 없습니다.")
        N = 2 * len(seq) + 1
        T = self._num_frames(x)
        lab = np.zeros(N, "i4")
        lab[1::2] = seq
        # 홀수 상태(글자)마다 토큰 후보(▁ 있음/없음) 최대 2개
        cand_a = np.full(len(seq), -1, "i4")
        cand_b = np.full(len(seq), -1, "i4")
        for j, tok_id in enumerate(seq):
            z = self.inv[int(tok_id)].lstrip("▁")
            alts = [self.tok[q] for q in (z, "▁" + z) if q in self.tok]
            if not alts:
                alts = [int(tok_id)]
            cand_a[j] = alts[0]
            cand_b[j] = alts[1] if len(alts) > 1 else -1
        E = np.full((T, N), SILENCE_LOGIT, "f4")
        E[:, 0::2] = 0.0
        bad_cols = cand_a < 0
        for seg in self.voice_segments(x):
            i0, lp = self._seg_frames(x, seg)
            if lp is None or len(lp) == 0:
                continue
            e = min(T, i0 + len(lp))
            if e <= i0:
                continue
            part = lp[:e - i0]
            E[i0:e, 0::2] = part[:, 0:1]
            ca = np.maximum(cand_a, 0)
            cb = np.maximum(cand_b, 0)
            va = part[:, ca]
            vb = part[:, cb]
            odd = np.where(cand_b >= 0, np.logaddexp(va, vb), va)
            odd[:, bad_cols] = SILENCE_LOGIT
            E[i0:e, 1::2] = odd
        # CTC Viterbi (kaimusic-score Aligner.align 과 같은 점프 규칙)
        skip = np.zeros(N, bool)
        skip[3::2] = lab[3::2] != lab[1:-2:2]
        D = np.full(N, -1e9, "f4")
        D[:2] = E[0, :2]
        B = np.zeros((T, N), "i1")
        idx = np.arange(N)
        for t in range(1, T):
            c1 = np.empty(N, "f4"); c1[0] = -1e9; c1[1:] = D[:-1]
            c2 = np.full(N, -1e9, "f4")
            z = skip[2:]
            c2[2:] = np.where(z, D[:-2], -1e9)
            Z = np.stack([D, c1, c2])
            b = Z.argmax(0)
            B[t] = b
            D = Z[b, idx] + E[t]
        i = N - 1 if D[-1] > D[-2] else N - 2
        on = [None] * len(units)
        hit = [0.0] * len(units)
        for t in range(T - 1, -1, -1):
            if i % 2:
                on[own[i // 2]] = t
                hit[own[i // 2]] = max(hit[own[i // 2]], float(np.exp(E[t, i])))
            if t:
                i -= int(B[t, i])
        return on, hit


# ------------------------------------------------------------------ 가사 정리 ----
_PUNCT_RE = re.compile(r"\[[^\]]*\]|\([^)]*\)|（[^）]*）")


def clean_units(text):
    """가사 한 줄 → 정렬 단위 목록. 한글은 글자 단위, 영문/숫자는 낱말 단위(악보 엔진과 같은 규칙)."""
    t = _PUNCT_RE.sub(" ", text or "")
    units = []
    for w in re.split(r"\s+", t):
        w = re.sub(r"[^0-9A-Za-z가-힣']", "", w)
        if not w:
            continue
        if re.search("[가-힣]", w):
            units.extend(list(w))
        else:
            units.append(w.lower())
    return units


def _clean_line_text(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


# ------------------------------------------- 1단: 가사가 아예 없을 때 받아쓰기 ----
def events_from_tokens(ids, probs, inv, dt=FRAME_SEC):
    """CTC greedy → 글자 이벤트 [{t, text, space, p}]. 특수토큰(<|ko|> 등)은 버린다."""
    out = []
    prev = 0
    for t, k in enumerate(ids):
        k = int(k)
        if k == 0:
            prev = 0
            continue
        if k == prev:
            continue
        prev = k
        s = inv.get(k)
        if not s or s.startswith("<|") or s in ("<unk>", "<s>", "</s>"):
            continue
        out.append({"t": round(t * dt, 3), "text": s, "space": s.startswith("▁"), "p": float(probs[t])})
    return out


def group_events_to_lines(events, duration, max_chars=26, pause_sec=1.15):
    """글자 이벤트 → 가사 줄 [{t, text}]. 긴 침묵(전주·간주)이나 문장부호·길이 기준으로 줄을 나눈다."""
    lines = []
    cur = {"t0": None, "t1": None, "text": "", "chars": 0}

    def flush():
        nonlocal cur
        txt = _clean_line_text(cur["text"])
        txt = re.sub(r"\s+([,.?!])", r"\1", txt)
        if txt and len(txt) >= 1 and cur["t0"] is not None:
            lines.append({"t": max(0.0, round(cur["t0"] - 0.08, 2)), "t1": round(cur["t1"], 2), "text": txt[:80]})
        cur = {"t0": None, "t1": None, "text": "", "chars": 0}

    for ev in events:
        word = ev["text"].replace("▁", "")
        if not word:
            continue
        if cur["t0"] is not None:
            gap = ev["t"] - cur["t1"]
            ends_sentence = bool(re.search(r"[.?!…]$", cur["text"]))
            if (gap >= pause_sec or (ends_sentence and (ev["space"] or gap > 0.3))
                    or (cur["chars"] >= max_chars and ev["space"]) or cur["chars"] >= max_chars + 8):
                flush()
        if cur["t0"] is None:
            cur["t0"] = ev["t"]
            cur["text"] = word
        else:
            cur["text"] += (" " if ev["space"] else "") + word
        cur["t1"] = ev["t"]
        cur["chars"] = len(cur["text"].replace(" ", ""))
    flush()
    out = []
    for k, ln in enumerate(lines):
        t = ln["t"]
        end = lines[k + 1]["t"] if k + 1 < len(lines) else min(float(duration), ln["t1"] + 1.2)
        if end <= t + 0.3:
            end = min(float(duration), t + 0.8)
        out.append({"t": round(t, 2), "end": round(end, 2), "text": ln["text"]})
    return out[:120]


def transcribe_lines(audio_path, duration, log=print, lang="ko"):
    """음원만 있을 때: 보컬 분리 → SenseVoice → 줄·시각 자동 생성. 실패 시 LyricError."""
    vocal16, src = prepare_vocal_16k(audio_path, log=log)
    log(f"가사 자동 받아쓰기 중 (보컬 {'분리' if src == 'separated' else '원곡'})")
    sv = SenseVoice(lang=lang)
    ids, ps = sv.top_tokens(vocal16)
    events = events_from_tokens(ids, ps, sv.inv)
    lines = group_events_to_lines(events, duration)
    if len(lines) < 1:
        raise LyricError("no_lyrics", "가사를 받아쓰지 못했습니다.")
    return lines


def align_lines(audio_path, texts, duration, log=print, lang="ko"):
    """가사 텍스트만 있을 때: 보컬 분리 → SenseVoice 강제 정렬 → 줄마다 시작 시각 목록."""
    texts = [_clean_line_text(t) for t in texts]
    units, line_of_unit = [], []
    for li, t in enumerate(texts):
        u = clean_units(t)
        if not u:
            continue
        units.extend(u)
        line_of_unit.extend([li] * len(u))
    if len(units) < MIN_UNITS:
        raise LyricError("bad_lyrics", "정렬할 가사 글자가 없습니다.")
    vocal16, src = prepare_vocal_16k(audio_path, log=log)
    log(f"가사 시간 자동 정렬 중 (보컬 {'분리' if src == 'separated' else '원곡'}, {len(units)}음절)")
    sv = SenseVoice(lang=lang)
    on, hit = sv.align_units(vocal16, units)
    # 줄마다: 첫 음절이 놓인 프레임 → 시작 시각
    starts = [None] * len(texts)
    conf = [[] for _ in range(len(texts))]
    for k, li in enumerate(line_of_unit):
        if on[k] is not None:
            sec = on[k] * FRAME_SEC
            if starts[li] is None:
                starts[li] = sec
            conf[li].append(hit[k])
    known = [(i, v) for i, v in enumerate(starts) if v is not None]
    if len(known) < max(1, int(len(texts) * 0.5)):
        raise LyricError("align_failed", "가사와 노래를 맞추지 못했습니다.")
    # 빈 줄은 이웃 사이 선형 보간
    for i, v in enumerate(starts):
        if v is None:
            prev = max([(j, s) for j, s in known if j < i], default=None)
            nxt = min([(j, s) for j, s in known if j > i], default=None)
            if prev and nxt:
                starts[i] = prev[1] + (nxt[1] - prev[1]) * (i - prev[0]) / (nxt[0] - prev[0])
            elif prev:
                starts[i] = prev[1] + 0.05 * (i - prev[0]) * 4
            elif nxt:
                starts[i] = max(0.0, nxt[1] - 0.05 * (nxt[0] - i) * 4)
            else:
                starts[i] = 0.0
    vals = [float(s) for s in starts]
    # 단조 증가 보정 + 곡 범위 클램프
    hi = max(0.1, float(duration) - 0.3)
    out = []
    for i, v in enumerate(vals):
        v = min(max(0.0, v), hi)
        if i > 0 and v < out[-1] + 0.15:
            v = min(hi, out[-1] + 0.15)
        out.append(round(v, 2))
    # 정렬 신뢰도가 지나치게 낮으면(가사가 곡과 다른 경우 등) 포기 → 에너지 배분으로
    all_hit = [h for c in conf for h in c]
    med = float(np.median(all_hit)) if all_hit else 0.0
    if med < 0.08:
        raise LyricError("align_low_confidence", "가사와 노래가 잘 맞지 않습니다.")
    return out, med
