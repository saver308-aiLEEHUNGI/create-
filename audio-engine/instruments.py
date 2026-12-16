"""
AI 세션 악기 추가 — 빈 사운드 레이어를 보강하는 절차적 신스.

실서비스에서는 샘플 기반 모델로 교체할 수 있도록 인터페이스(add_instruments(names, ...))만 고정했다.
여기서는 곡의 루트 음(chroma 추정)에 맞춰 드럼·베이스·스트링·피아노·브라스·퍼커션 레이어를
낮은 레벨(-22 ~ -14 dBFS)로 생성해 믹스에 더한다. 악기 추가는 "보강"이지 재작곡이 아니다.
"""
from __future__ import annotations

import numpy as np

from dsp import ensure_stereo, to_mono

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
SUPPORTED = ("drum", "bass", "strings", "piano", "brass", "perc")


def estimate_root(x: np.ndarray, sr: int) -> tuple[int, str, float]:
    """간단 chroma 추정 → (피치클래스 0~11, 음이름, 신뢰도)"""
    mono = to_mono(np.asarray(x, dtype=np.float32)).astype(np.float64)
    n = min(len(mono), sr * 60)
    if n < 8192:
        return 0, "C", 0.0
    win = 8192
    hop = max(win, n // 200)
    freqs = np.fft.rfftfreq(win, 1 / sr)
    mask = (freqs >= 55) & (freqs <= 2000)
    f = freqs[mask]
    chroma = np.zeros(12)
    for start in range(0, n - win, hop):
        frame = mono[start : start + win] * np.hanning(win)
        mag = np.abs(np.fft.rfft(frame))[mask]
        pcs = np.round(12 * np.log2(f / 440.0) + 9).astype(int) % 12
        np.add.at(chroma, pcs, mag)
    if chroma.sum() <= 0:
        return 0, "C", 0.0
    normalized = chroma / chroma.sum()
    pc = int(np.argmax(normalized))
    return pc, NOTE_NAMES[pc], float(normalized[pc])


def _freq(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


def _env(n: int, sr: int, attack: float, decay: float, sustain: float = 0.0) -> np.ndarray:
    a = max(1, int(sr * attack))
    d = max(1, int(sr * decay))
    env = np.ones(n, dtype=np.float32) * sustain
    env[: min(a, n)] = np.linspace(0, 1, min(a, n), dtype=np.float32)
    if n > a:
        seg = min(d, n - a)
        env[a : a + seg] *= np.linspace(1, sustain if sustain > 0 else 0, seg, dtype=np.float32)
    return env


def _tone(freq: float, dur: np.ndarray | int, sr: int, kind: str = "sine", detune: float = 0.0) -> np.ndarray:
    n = int(dur)
    t = np.arange(n, dtype=np.float32) / sr
    if kind == "sine":
        return np.sin(2 * np.pi * freq * t).astype(np.float32)
    if kind == "saw":
        # 감쇠 배음 합성 (톱니 근사)
        out = np.zeros(n, dtype=np.float32)
        for h in range(1, 9):
            out += (1.0 / h) * np.sin(2 * np.pi * freq * h * t + (detune * h))
        return out * (2 / np.pi)
    if kind == "noise":
        rng = np.random.default_rng(7)
        return rng.standard_normal(n).astype(np.float32) * 0.5
    return np.zeros(n, dtype=np.float32)


def _place(buf: np.ndarray, sig: np.ndarray, start: int, gain: float) -> None:
    if start < 0 or start >= buf.shape[-1]:
        return
    sig = np.asarray(sig)
    if sig.ndim == 1:
        sig = np.stack([sig, sig])
    end = min(buf.shape[-1], start + sig.shape[-1])
    span = end - start
    if span <= 0:
        return
    buf[:, start:end] += sig[:, :span] * gain


def render_instruments(
    names: list[str],
    duration_sec: float,
    sr: int,
    root_pc: int = 0,
    bpm: float = 90.0,
) -> tuple[np.ndarray, list[str]]:
    """선택한 악기 레이어를 담은 스테레오 버퍼를 만든다."""
    n = max(1, int(duration_sec * sr))
    out = np.zeros((2, n), dtype=np.float32)
    applied: list[str] = []
    beat = 60.0 / max(30.0, min(200.0, bpm))
    step = beat / 2  # 8분음표
    root_midi = 48 + (root_pc % 12)  # C3 기준
    third = root_midi + (4 if root_pc in (0, 2, 4, 5, 7, 9, 11) else 3)  # 장/단3도 단순화
    fifth = root_midi + 7

    for name in names:
        if name not in SUPPORTED:
            continue
        applied.append(name)

        if name == "drum":
            for i in range(int(duration_sec / beat) + 1):
                start = int(i * beat * sr)
                if i % 4 in (0, 2):  # 킥
                    kick = _tone(60, int(0.18 * sr), sr, "sine")
                    sweep = np.linspace(90, 45, kick.size, dtype=np.float32)
                    kick = kick * np.sin(2 * np.pi * np.cumsum(sweep) / sr) * _env(kick.size, sr, 0.002, 0.18)
                    _place(out, np.stack([kick, kick]), start, 0.10)
                else:  # 스네어
                    snare = _tone(0, int(0.12 * sr), sr, "noise") * _env(int(0.12 * sr), sr, 0.001, 0.12)
                    _place(out, np.stack([snare, snare * 0.9]), start, 0.05)
                hat = _tone(0, int(0.04 * sr), sr, "noise") * _env(int(0.04 * sr), sr, 0.001, 0.04)
                _place(out, np.stack([hat, hat]), start + int(step * sr), 0.02)

        elif name == "bass":
            note_len = int(beat * sr * 1.8)
            for i in range(int(duration_sec / (beat * 2)) + 1):
                start = int(i * beat * 2 * sr)
                sig = _tone(_freq(root_midi - 12), note_len, sr, "sine")
                sig += 0.35 * _tone(_freq(root_midi - 12), note_len, sr, "saw")
                sig *= _env(note_len, sr, 0.01, min(0.6, note_len / sr), 0.4)
                _place(out, np.stack([sig, sig]), start, 0.09)

        elif name == "strings":
            chord = _tone(_freq(root_midi), n, sr, "saw", 0.3)
            chord += _tone(_freq(third), n, sr, "saw", 1.1) * 0.8
            chord += _tone(_freq(fifth), n, sr, "saw", 2.0) * 0.7
            chord *= _env(n, sr, min(1.2, duration_sec / 6), 0.4, 0.85)
            _place(out, np.stack([chord, np.roll(chord, int(0.012 * sr))]), 0, 0.035)

        elif name == "piano":
            for i in range(int(duration_sec / (beat * 2)) + 1):
                start = int(i * beat * 2 * sr)
                length = int(1.4 * sr)
                sig = np.zeros(length, dtype=np.float32)
                for m in (root_midi, third, fifth):
                    sig += _tone(_freq(m), length, sr, "sine") * 0.5
                    sig += _tone(_freq(m) * 2.01, length, sr, "sine") * 0.12
                sig *= _env(length, sr, 0.004, 1.2)
                _place(out, np.stack([sig, sig * 0.92]), start, 0.05)

        elif name == "brass":
            for i in range(int(duration_sec / (beat * 4)) + 1):
                start = int(i * beat * 4 * sr)
                length = int(beat * 0.9 * sr)
                sig = _tone(_freq(third + 12), length, sr, "saw", 0.5)
                sig += _tone(_freq(fifth + 12), length, sr, "saw", 1.7) * 0.7
                sig *= _env(length, sr, 0.03, beat * 0.8, 0.5)
                _place(out, np.stack([sig, np.roll(sig, 60)]), start, 0.03)

        elif name == "perc":
            rng = np.random.default_rng(11)
            for i in range(int(duration_sec / step) + 1):
                start = int((i * step + step / 2) * sr)
                length = int(0.06 * sr)
                sig = rng.standard_normal(length).astype(np.float32)
                sig *= _env(length, sr, 0.001, 0.06)
                _place(out, np.stack([sig, -sig * 0.8]), start, 0.018)

    # 아주 낮은 레벨로 유지 + 살짝 넓게
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    if peak > 0.28:
        out *= 0.28 / peak
    return out.astype(np.float32), applied


def estimate_bpm(x: np.ndarray, sr: int) -> float:
    """온셋 엔벨로프 자기상관으로 대략적인 BPM 추정 (60~180)."""
    mono = to_mono(ensure_stereo(x)).astype(np.float64)
    if len(mono) < sr:
        return 90.0
    hop = 512
    frames = len(mono) // hop
    if frames < 16:
        return 90.0
    energy = np.array([np.sum(mono[i * hop : (i + 1) * hop] ** 2) for i in range(frames)])
    onset = np.maximum(0, np.diff(energy))
    onset -= onset.mean()
    ac = np.correlate(onset, onset, mode="full")[len(onset) - 1 :]
    fps = sr / hop
    min_lag, max_lag = int(fps * 60 / 180), int(fps * 60 / 60)
    if max_lag >= len(ac):
        return 90.0
    lag = min_lag + int(np.argmax(ac[min_lag:max_lag]))
    if lag <= 0:
        return 90.0
    return float(np.clip(60 * fps / lag, 60, 180))
