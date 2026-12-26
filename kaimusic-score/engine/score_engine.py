"""K-AI MUSIC 악보 초안 엔진.
음원 + 가사 -> 멜로디·가사·코드 악보(PDF, MusicXML), 선택 시 혼성 4부.
transcribe() 하나만 밖에서 부르면 된다.
"""
import io, json, os, re, subprocess
from dataclasses import dataclass, field
import numpy as np, soundfile as sf, librosa, onnxruntime as ort

MODEL_DIR = os.environ.get("SCORE_MODEL_DIR", "/models")
MAX_SECONDS = int(os.environ.get("SCORE_MAX_SECONDS", "360"))
NOTICE = "AI가 만든 악보 초안입니다. 음·박자·가사가 조금 틀릴 수 있으며, K-AI MUSIC에서 직접 고쳐 저장하거나 수정용 파일(MusicXML)로 고칠 수 있습니다."
NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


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


def clean_lyrics(t):
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)|（[^）]*）", " ", t or "")
    words = []
    for w in re.split(r"\s+", t):
        w = re.sub(r"[^0-9A-Za-z가-힣']", "", w)
        if not w: continue
        words.append(list(w) if re.search("[가-힣]", w) else [w.lower()])
    return words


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


def beat_grid(inst, g, bpm=None, feel=None):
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


# ------------------------------------------------------------ 5. 음표 만들기
def find_notes(v16, G, al, words, f0, g):
    T = f0.timestamps; m = 69 + 12 * np.log2(np.maximum(f0.pitch_hz, 1) / 440) - g.tuning
    fast = g.bpm >= 96; coarse = 2 if fast else 1; u = g.u
    voiced = (f0.confidence > (.5 if fast else .75)) & (f0.loudness_db > np.percentile(f0.loudness_db, 90) - 27)
    syl = [dict(c=c, ws=i == 0, we=i == len(w) - 1) for w in words for i, c in enumerate(w)]
    on, hit = al.align(G, [s["c"] for s in syl]); known = [i for i, o in enumerate(on) if o is not None]
    if len(known) < 4: raise ScoreError("bad_lyrics", "가사와 노래가 맞지 않습니다. 가사를 확인해 주세요.")
    ts = np.interp(np.arange(len(on)), known, [on[i] * .06 for i in known])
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
    pen = (3.2 if fast else 3.6) * .45
    def seg(s0, s1):
        F = [m[voiced & (T >= g.t0 + s * u + (.03 if s == s0 else 0)) & (T < g.t0 + (s + 1) * u)] for s in range(s0, s1)]
        A = np.concatenate(F)
        if not len(A): return None
        ps = range(int(np.percentile(A, 3)) - 1, int(np.percentile(A, 97)) + 3); best = {0: (0, [])}
        for e in range(1, s1 - s0 + 1):
            b = None
            for st in range(e):
                if st not in best or (st and (e - st < coarse or (fast and (s0 + st) % 2))): continue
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
        if (nx - end) * u < .47: end = nx
        elif coarse == 2 and end % 2: end += 1
        if coarse == 2: end = max(end, s0 + 2)
        end = min(max(end, s0 + 1), nx)
        out.append(dict(sy, n=seg(s0, end) or [(s0, end, out[-1]["n"][-1][2] if out else 60)]))
    med = np.array([o["n"][0][2] for o in out])
    for i, o in enumerate(out):                    # 옥타브 오류 정리
        M = np.median(med[max(0, i - 9):i + 10]); z = []
        for a, e, p in o["n"]:
            p = p - 12 if p - M > 13 else p + 12 if p - M < -13 else p
            if z and abs(p - z[-1][2]) == 12: p = z[-1][2]
            if z and z[-1][2] == p: z[-1] = (z[-1][0], e, p)
            else: z.append((a, e, int(p)))
        o["n"] = z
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
    names = {}
    for i in range(fifths - 3, fifths + 9):
        L = "FCGDAEB"[(i + 1) % 7]; a = (i + 1) // 7
        names[(i * 7) % 12] = L + ("#" * a if a > 0 else "-" * -a)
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
                                  lyric=o["c"] if (j == 0 and k == 0) else None, tie=tie))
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
    B = g.bar; f = g.fifths; names = {}
    for i in range(f - 3, f + 9):
        L = "FCGDAEB"[(i + 1) % 7]; a = (i + 1) // 7; names[(i * 7) % 12] = L + ("#" * a if a > 0 else "-" * -a)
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


def _save(parts, path, title, wide=False):
    from music21 import stream, metadata, layout
    import verovio, cairosvg
    from pypdf import PdfReader, PdfWriter
    sc = stream.Score(); [sc.append(p) for p in parts]
    if len(parts) > 1: sc.insert(0, layout.StaffGroup(parts, symbol="bracket", barTogether=False))
    sc.metadata = metadata.Metadata(title=title, composer="AI 악보 초안"); sc.write("musicxml", path + ".musicxml")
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


# ------------------------------------------------------------ 밖에서 부르는 함수
def transcribe(audio, lyrics, title, out_dir, bpm=None, key=None, feel=None, satb=False, progress=lambda s: None):
    """feel: "slow"(발라드) / "fast" / None(자동).
    반환값: {'files': {...}, 'bpm':, 'key':, 'warnings': [...]}. 회원용 오류는 ScoreError."""
    import swift_f0
    from music21 import clef
    os.makedirs(out_dir, exist_ok=True); g = Song(); title = re.sub(r"[\x00-\x1f<>&]", "", title or "").strip()[:80] or "제목 없음"
    progress("목소리와 반주 나누기"); y = load_audio(audio); voc, inst = separate(y); del y
    v16 = librosa.resample(voc, orig_sr=44100, target_sr=16000).astype("f4"); inst = librosa.resample(inst, orig_sr=44100, target_sr=22050); del voc
    progress("가사 맞추기"); al = Aligner(); G = al.song(v16); words = clean_lyrics(lyrics)
    if not words:
        words = clean_lyrics(al.greedy(G)); g.warnings.append("가사가 없어 AI가 듣고 적었습니다. 가사를 꼭 확인하세요.")
    if not 4 <= sum(map(len, words)) <= 1500: raise ScoreError("bad_lyrics", "가사가 너무 짧거나 깁니다.")
    progress("음 높이와 박자 찾기"); f0 = swift_f0.SwiftF0().detect(v16, 16000); m = 69 + 12 * np.log2(np.maximum(f0.pitch_hz, 1) / 440); ok = f0.confidence > .9
    if ok.sum() < 200: raise ScoreError("no_vocal", "노래하는 목소리를 찾지 못했습니다.")
    g.tuning = float(np.angle(np.exp(2j * np.pi * m[ok]).mean()) / (2 * np.pi))
    c, b, chroma, first = beat_grid(inst, g, bpm, feel); find_key(chroma, m[ok] - g.tuning, g, key); find_chords(c, b, first, g)
    find_notes(v16, G, al, words, f0, g)
    if np.median([o["n"][0][2] for o in g.notes]) < 59:
        for o in g.notes: o["n"] = [(a, e, p + 12) for a, e, p in o["n"]]
        g.warnings.append("낮은 목소리라 실제보다 한 옥타브 높게 적었습니다.")
    progress("악보 그리기"); B = g.bar; b0 = g.notes[0]["n"][0][0] // B; b1 = (g.notes[-1]["n"][-1][1] + B - 1) // B
    p = os.path.join(out_dir, "melody"); _save([_part(g.notes, b0, b1, g, clef.TrebleClef(), "", g.chords)], p, title)
    files = {"melody_pdf": p + ".pdf", "melody_xml": p + ".musicxml"}
    sj = dict(v=1, title=title, bpm=round(g.bpm), beats=g.beats, key=NN[g.tonic] + ("m" if g.minor else ""), tonic=g.tonic, minor=g.minor,
              fifths=g.fifths, bars=_events_for(g.notes, b0, b1, g, g.chords), satb=None)
    if satb:
        (A, T, Bs), CH = arrange_satb(g, b0, b1); p = os.path.join(out_dir, "satb")
        _save([_part(g.notes, b0, b1, g, clef.TrebleClef(), "S", CH, voice="소프라노"), _part(A, b0, b1, g, clef.TrebleClef(), "A", first=False, voice="알토"),
               _part(T, b0, b1, g, clef.Treble8vbClef(), "T", first=False, voice="테너"), _part(Bs, b0, b1, g, clef.BassClef(), "B", first=False, voice="베이스")], p, title + " (혼성 4부)", True)
        files.update(satb_pdf=p + ".pdf", satb_xml=p + ".musicxml"); g.warnings.append("4부의 알토·테너·베이스는 AI가 새로 붙인 편곡입니다.")
        sj["satb"] = dict(S=_events_for(g.notes, b0, b1, g, CH), A=_events_for(A, b0, b1, g, {}), T=_events_for(T, b0, b1, g, {}), B=_events_for(Bs, b0, b1, g, {}))
    return dict(files=files, bpm=round(g.bpm), beats=g.beats, key=NN[g.tonic] + ("m" if g.minor else ""), bars=b1 - b0, warnings=g.warnings, notice=NOTICE, score_json=sj,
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


def render_score_json(sj, out_dir, fallback_title=""):
    """편집된 score_json 으로 MusicXML 과 PDF 를 다시 만든다. 파일 경로 dict 반환."""
    from music21 import clef
    os.makedirs(out_dir, exist_ok=True)
    title = re.sub(r"[\x00-\x1f<>&]", "", str(sj.get("title") or fallback_title or "")).strip()[:80] or "제목 없음"
    bars = sj.get("bars") or []
    if not isinstance(bars, list) or not 1 <= len(bars) <= 400: raise ValueError("bars")
    bpm = int(sj.get("bpm") or 100); beats = int(sj.get("beats") or 4); fifths = int(sj.get("fifths") or 0)
    if beats not in (3, 4) or not 30 <= bpm <= 260 or not -7 <= fifths <= 7: raise ValueError("meta")
    meta = dict(bpm=bpm, beats=beats, fifths=fifths)
    p = os.path.join(out_dir, "melody")
    _save([_part_from_json(bars, meta, clef.TrebleClef(), "", "노래", True, True)], p, title)
    files = {"melody_pdf": p + ".pdf", "melody_xml": p + ".musicxml"}
    satb = sj.get("satb")
    if isinstance(satb, dict) and satb.get("S"):
        P = lambda k, c, nm, vo, fi: _part_from_json(satb.get(k) or [], meta, c, nm, vo, fi, k == "S")
        p = os.path.join(out_dir, "satb")
        _save([P("S", clef.TrebleClef(), "S", "소프라노", True), P("A", clef.TrebleClef(), "A", "알토", False),
               P("T", clef.Treble8vbClef(), "T", "테너", False), P("B", clef.BassClef(), "B", "베이스", False)], p, title + " (혼성 4부)", True)
        files.update(satb_pdf=p + ".pdf", satb_xml=p + ".musicxml")
    return files


if __name__ == "__main__":
    import argparse
    a = argparse.ArgumentParser(); a.add_argument("audio"); a.add_argument("--lyrics"); a.add_argument("--title", default="제목 없음"); a.add_argument("--out", default="out")
    a.add_argument("--bpm", type=float); a.add_argument("--key"); a.add_argument("--feel", choices=["slow", "fast"]); a.add_argument("--satb", action="store_true"); a = a.parse_args()
    r = transcribe(a.audio, open(a.lyrics, encoding="utf8").read() if a.lyrics else "", a.title, a.out, a.bpm, a.key, a.feel, a.satb, lambda s: print("·", s, flush=True))
    json.dump(r, open(os.path.join(a.out, "result.json"), "w", encoding="utf8"), ensure_ascii=False, indent=1); print({k: v for k, v in r.items() if k != "timing"})
