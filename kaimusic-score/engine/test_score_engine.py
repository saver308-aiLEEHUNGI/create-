"""K-AI MUSIC 악보 엔진 단위 시험 (2026-12-29 업그레이드).
실행: python3 -m unittest engine/test_score_engine.py -v   (또는 python3 test_score_engine.py)
외부 모델(보컬 분리·SenseVoice·SwiftF0) 없이 합성 신호와 작은 score_json 으로 검증한다.
"""
import io
import os
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import score_engine as se  # noqa: E402


def _nm(p, fifths=0, alter=None):
    names = se._name_table(fifths)
    nm = names[p % 12]
    oc = p // 12 - 1 + (1 if nm == "C-" else -1 if nm == "B#" else 0)
    al = nm.count("#") - nm.count("-") if alter is None else alter
    return nm[0], al, oc


def _bar(events, chords=None):
    return dict(events=events, chords=chords or [])


def _note(p, pos, dur, lyric=None, tie=None, fifths=0, confidence=None, issue=None, rest=False):
    if rest:
        return dict(rest=True, dur=dur, pos=pos, lyric=None, tie=None)
    step, al, oc = _nm(p, fifths)
    ev = dict(rest=False, step=step, alter=al, octave=oc, midi=p, dur=dur, pos=pos, lyric=lyric, tie=tie)
    if confidence is not None:
        ev["confidence"] = confidence
    if issue is not None:
        ev["issue"] = issue
    return ev


def _sample_score(satb=False, nbars=2):
    bars = []
    for b in range(nbars):
        ev = []
        mel = [(72, "도"), (74, "레"), (76, "미"), (77, "파")] if b == 0 else [(79, "솔"), (76, "미"), (74, "레"), (72, "도")]
        for i, (p, ly) in enumerate(mel):
            ev.append(_note(p, i * 4, 4, ly, confidence=0.9 if i else 0.32, issue="ok" if i else "pitch"))
        bars.append(_bar(ev, [dict(beat=0, symbol="C" if b == 0 else "G")]))
    sj = dict(v=1, title="시험곡", bpm=100, beats=4, key="C", tonic=0, minor=False, fifths=0, bars=bars, satb=None)
    if satb:
        sj["satb"] = dict(S=bars, A=bars, T=bars, B=bars)
    return sj


class TimedLyricsTest(unittest.TestCase):
    def test_lrc_offset_and_end(self):
        txt = "[offset:500]\n[00:01.50] 첫소절\n[00:03.25] 둘째 줄 [00:05.00] 넷째\n"
        out = se.parse_lrc(txt)
        self.assertEqual([round(x["start"], 2) for x in out], [1.0, 2.75, 4.5])
        self.assertAlmostEqual(out[0]["end"], 2.75, places=2)
        self.assertEqual(out[0]["text"], "첫소절")
        self.assertEqual(len(out), 3)
        self.assertEqual(out[2]["text"], "둘째 줄  넷째")

    def test_srt_blocks_and_numbers(self):
        txt = "1\n00:00:01,000 --> 00:00:02,500\n첫 줄\n둘째 줄\n\n2\n00:00:03,000 --> 00:00:04,000\n다음 가사\n"
        out = se.parse_srt(txt)
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["text"], "첫 줄 둘째 줄")
        self.assertEqual(out[0]["start"], 1.0)
        self.assertEqual(out[0]["end"], 2.5)
        self.assertEqual(out[1]["text"], "다음 가사")

    def test_auto_detect(self):
        self.assertEqual(se.parse_timed_lyrics("그냥 가사\n두번째 줄"), [])
        self.assertEqual(len(se.parse_timed_lyrics("[00:01.00] 가사")), 1)
        self.assertEqual(len(se.parse_timed_lyrics("1\n00:00:01,000 --> 00:00:02,000\n가사")), 1)

    def test_char_hints_match_and_mismatch(self):
        words = se.clean_lyrics("첫소절\n둘째줄")
        timed = [dict(start=1.0, end=2.0, text="첫소절"), dict(start=2.5, end=4.0, text="둘째줄")]
        hints = se._timed_char_hints(words, timed)
        self.assertIsNotNone(hints)
        self.assertEqual(len(hints), 2)
        self.assertEqual(hints[0][:2], (0, 3))
        # 가사 글자가 다르면 힌트를 쓰지 않는다
        self.assertIsNone(se._timed_char_hints(se.clean_lyrics("다른 가사"), timed))

    def test_apply_hints_moves_times_into_window(self):
        words = se.clean_lyrics("첫소절\n둘째줄")
        sec = [c for w in words for c in w]
        ts = np.array([0.2, 0.4, 0.6, 0.8, 1.0, 1.2], float)
        timed = [dict(start=5.0, end=6.2, text="첫소절"), dict(start=7.0, end=8.0, text="둘째줄")]
        out, used = se._apply_timed_hints(ts, words, timed)
        self.assertTrue(used)
        self.assertEqual(len(sec), len(out))
        self.assertTrue(5.0 <= out[0] and out[2] <= 6.2 + 1e-6)
        self.assertTrue(7.0 <= out[3] and out[5] <= 8.0 + 1e-6)
        self.assertTrue(np.all(np.diff(out) >= 0))


class MidiTest(unittest.TestCase):
    def test_midi_header_and_tracks(self):
        sj = _sample_score(satb=False)
        data = se.build_midi(sj)
        self.assertEqual(data[:4], b"MThd")
        self.assertEqual(int.from_bytes(data[8:10], "big"), 1)  # format 1
        ntracks = int.from_bytes(data[10:12], "big")
        self.assertEqual(ntracks, 3)  # tempo + melody + chords
        self.assertEqual(int.from_bytes(data[12:14], "big"), 480)
        self.assertEqual(data.count(b"MTrk"), 3)
        self.assertTrue(data.endswith(b"\xFF\x2F\x00"))

    def test_midi_tie_merged_and_pitches(self):
        bars = [
            _bar([_note(60, 0, 8, "도"), _note(64, 8, 8, "미", tie="start")]),
            _bar([_note(64, 0, 4, None, tie="stop"), _note(64, 4, 4, None), _note(72, 8, 8, "솔")]),
        ]
        notes = se._voice_notes(bars, 4)
        self.assertEqual(notes[1], (8, 20, 64))      # 마디를 넘은 붙임줄이 한 음으로 합쳐짐
        self.assertEqual(len(notes), 4)
        self.assertEqual(notes[2], (20, 24, 64))     # 붙임줄이 아닌 같은 높이 음은 그대로

    def test_music21_can_parse(self):
        try:
            from music21 import converter, note as m21note
        except Exception:
            self.skipTest("music21 없음")
        sj = _sample_score(satb=False)
        with tempfile.TemporaryDirectory() as d:
            mp = se.write_midi(sj, os.path.join(d, "m.mid"))
            sc = converter.parse(mp)
            ns = [n for n in sc.flatten().notes if isinstance(n, m21note.Note)]
            self.assertEqual(len(ns), 8)
            self.assertEqual([str(n.pitch) for n in ns[:4]], ["C5", "D5", "E5", "F5"])
            # 코드 트랙(ChordSymbol 아님, 음표 화음)도 함께 들어 있다
            self.assertTrue(any(not isinstance(n, m21note.Note) for n in sc.flatten().notes))

    def test_satb_adds_voices(self):
        sj = _sample_score(satb=True)
        data = se.build_midi(sj)
        self.assertEqual(int.from_bytes(data[10:12], "big"), 7)  # tempo + melody + chords + S A T B


class VerifyAudioTest(unittest.TestCase):
    def _decode(self, path):
        p = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], capture_output=True)
        return np.frombuffer(p.stdout, "f4").reshape(-1, 2)

    def test_verify_stereo_channels_differ(self):
        sr = 44100
        t = np.arange(sr * 5) / sr
        voc = (0.3 * np.sin(2 * np.pi * 220 * t) + 0.12 * np.sin(2 * np.pi * 660 * t)).astype("f4")
        sj = _sample_score(satb=False)
        with tempfile.TemporaryDirectory() as d:
            p = se.make_verify_mp3(voc, sj, 0.2, 15 / 100, os.path.join(d, "verify.mp3"))
            y = self._decode(p)
            self.assertEqual(y.shape[1], 2)
            L, R = y[:, 0].astype("f8"), y[:, 1].astype("f8")
            rms = lambda x: float(np.sqrt((x * x).mean()))
            self.assertGreater(rms(L), 0.02)
            self.assertGreater(rms(R), 0.02)
            corr = float(np.corrcoef(L, R)[0, 1])
            self.assertLess(abs(corr), 0.5)          # L(피아노)과 R(보컬)이 서로 다른 소리
            self.assertGreater(abs(rms(L) - rms(R)), 1e-3)

    def test_synth_offset_puts_melody_at_offset(self):
        sj = _sample_score(satb=False)
        sr = 44100
        y = se.synth_melody(sj, sr * 4, sr, offset=1.0, u=15 / 100)
        rms = lambda a: float(np.sqrt((a.astype("f8") ** 2).mean()))
        before = rms(y[: int(0.95 * sr)])
        after = rms(y[int(1.0 * sr): int(1.2 * sr)])
        self.assertLess(before, 1e-6)
        self.assertGreater(after, 0.02)

    def test_satb_practice_files(self):
        def shifted(bars, delta):
            return [_bar([dict(ev, midi=ev["midi"] + delta, step=_nm(ev["midi"] + delta)[0], alter=_nm(ev["midi"] + delta)[1], octave=_nm(ev["midi"] + delta)[2]) if not ev.get("rest") else ev for ev in b["events"]], b["chords"]) for b in bars]
        sj = _sample_score(satb=False)
        sj["satb"] = dict(S=sj["bars"], A=shifted(sj["bars"], -4), T=shifted(sj["bars"], -9), B=shifted(sj["bars"], -16))
        with tempfile.TemporaryDirectory() as d:
            out = se.make_satb_practice_mp3s(None, sj, d)
            self.assertEqual(len(out), 8)
            for k, p in out.items():
                self.assertTrue(os.path.getsize(p) > 2000, k)
                self.assertRegex(k, r"^satb_[SATB]_(focus|minus)_mp3$")
            s_focus = self._decode(out["satb_S_focus_mp3"])[:, 0]
            s_minus = self._decode(out["satb_S_minus_mp3"])[:, 0]
            self.assertNotAlmostEqual(float(np.abs(s_focus).mean()), float(np.abs(s_minus).mean()), places=4)
            f_s, f_a = self._decode(out["satb_S_focus_mp3"])[:, 0], self._decode(out["satb_A_focus_mp3"])[:, 0]
            self.assertLess(abs(float(np.corrcoef(f_s, f_a)[0, 1])), 0.999)


class ChordSheetTest(unittest.TestCase):
    def test_svg_pages_contain_chords_lyrics_and_are_xml(self):
        sj = _sample_score(satb=False)
        pages = se.chord_sheet_pages(sj, "시험곡")
        self.assertEqual(len(pages), 1)
        root = ET.fromstring(pages[0])
        self.assertTrue(root.tag.endswith("svg"))
        self.assertIn("시험곡 — 가사·코드 요약", pages[0])
        self.assertIn("C", pages[0])
        self.assertIn("도", pages[0])
        self.assertIn("G", pages[0])

    def test_many_bars_paginate_and_escape(self):
        bars = []
        for i in range(180):
            bars.append(_bar([_note(60 + i % 12, 0, 4, "가", confidence=0.8, issue="ok")], [dict(beat=0, symbol="C")]))
        sj = dict(v=1, title="<위험&제목>", bpm=120, beats=4, key="C", fifths=0, bars=bars, satb=None)
        pages = se.chord_sheet_pages(sj, sj["title"])
        self.assertGreater(len(pages), 1)
        for pg in pages:
            ET.fromstring(pg)       # XML 로 정상 파싱
            self.assertNotIn("<위험&제목>", pg)
        self.assertIn("&lt;위험&amp;제목&gt;", pages[0])


class ReviewSummaryTest(unittest.TestCase):
    def test_grade_thresholds(self):
        self.assertEqual(se._grade(None, None), "neutral")
        self.assertEqual(se._grade(0.9, "ok"), "ok")
        self.assertEqual(se._grade(0.58, "pitch"), "warn")
        self.assertEqual(se._grade(0.5, "ok"), "warn")
        self.assertEqual(se._grade(0.39, "ok"), "bad")

    def test_compute_review_summary(self):
        sj = _sample_score(satb=False)
        r = se.compute_review_summary(sj)
        self.assertEqual(r["total_notes"], 8)
        self.assertEqual(r["bad_count"], 2)      # 각 마디 첫 음 confidence 0.32
        self.assertEqual(r["warn_count"], 0)
        self.assertEqual(r["ok_count"], 6)
        self.assertEqual(r["review_bars"], [1, 2])
        self.assertEqual(r["pitch_suspects"], 2)

    def test_legacy_score_without_confidence_is_neutral(self):
        bars = [_bar([_note(60, 0, 4, "도"), _note(62, 4, 4, "레")])]
        r = se.compute_review_summary(dict(bars=bars))
        self.assertEqual(r["total_notes"], 2)
        self.assertEqual(r["ok_count"] + r["warn_count"] + r["bad_count"], 0)
        self.assertEqual(r["review_bars"], [])


class HarmonyFixTest(unittest.TestCase):
    def _g(self, S, bpm=100):
        g = se.Song(beats=4, tonic=0, minor=False, bpm=bpm)
        g.notes = S
        return g

    def test_injected_violations_are_reduced_and_soprano_preserved(self):
        # 2마디(32칸) 인위적 위반: S-A 반음 충돌 + 성부 교차(A>S) + 음역 이탈(B=30) + S·B 병행 5도
        S = [dict(n=[(0, 4, 72), (4, 8, 74), (8, 12, 76), (12, 16, 79)]), dict(n=[(16, 20, 77), (20, 24, 76), (24, 28, 74), (28, 32, 72)])]
        A = [dict(n=[(0, 4, 73)]), dict(n=[(4, 8, 60)]), dict(n=[(8, 12, 64)]), dict(n=[(12, 16, 67)]),
             dict(n=[(16, 20, 65)]), dict(n=[(20, 24, 64)]), dict(n=[(24, 28, 62)]), dict(n=[(28, 32, 60)])]
        T = [dict(n=[(0, 4, 60)]), dict(n=[(4, 8, 59)]), dict(n=[(8, 12, 59)]), dict(n=[(12, 16, 60)]),
             dict(n=[(16, 20, 57)]), dict(n=[(20, 24, 60)]), dict(n=[(24, 28, 60)]), dict(n=[(28, 32, 60)])]
        Bv = [dict(n=[(0, 4, 53)]), dict(n=[(4, 8, 55)]),  # S 72→74, B 53→55 : 병행 5도
              dict(n=[(8, 12, 53)]), dict(n=[(12, 16, 55)]),
              dict(n=[(16, 20, 52)]), dict(n=[(20, 24, 55)]), dict(n=[(24, 28, 53)]), dict(n=[(28, 32, 30)])]  # 마지막 음 음역 이탈
        CH = {0: (0, False), 1: (0, False), 2: (0, False), 3: (0, False), 4: (7, False), 5: (7, False), 6: (7, False), 7: (7, False)}
        g = self._g(S)
        before_s = [[tuple(x) for x in o["n"]] for o in S]
        A2, T2, B2, rep = se.fix_satb_harmony(g, A, T, Bv, CH, 0, 2, max_rounds=3)
        self.assertLess(rep["after_issues"], rep["before_issues"])
        self.assertGreater(rep["fixed_count"], 0)
        self.assertEqual(rep["before_detail"]["range"] > 0, True)
        self.assertEqual(rep["before_detail"]["cross"] > 0, True)
        self.assertEqual(rep["before_detail"]["clash"] > 0, True)
        self.assertEqual(rep["before_detail"]["parallel"] > 0, True)
        self.assertEqual([[tuple(x) for x in o["n"]] for o in g.notes], before_s)  # 소프라노 100% 보존
        for k in ("before_issues", "after_issues", "fixed_count", "remaining_bars", "unison_fallbacks"):
            self.assertIn(k, rep)
        # 음역 보호 — 고친 뒤 A/T/B 가 음역 안에 있다
        for v, notes in (("A", A2), ("T", T2), ("B", B2)):
            lo, hi = se.SATB_RANGE[v]
            for o in notes:
                for _, _, p in o["n"]:
                    self.assertTrue(lo <= p <= hi, (v, p))

    def test_unison_fallback_when_rounds_disabled(self):
        S = [dict(n=[(0, 4, 72)])]
        A = [dict(n=[(0, 4, 73)])]
        T = [dict(n=[(0, 4, 61)])]
        Bv = [dict(n=[(0, 4, 48)])]
        g = self._g(S)
        A2, T2, B2, rep = se.fix_satb_harmony(g, A, T, Bv, {i: (0, False) for i in range(4)}, 0, 1, max_rounds=0)
        self.assertGreater(rep["unison_fallbacks"], 0)
        self.assertEqual(rep["after_issues"], 0)
        self.assertEqual(g.notes[0]["n"], [(0, 4, 72)])
        self.assertEqual(A2[0]["n"][0][2] % 12, 72 % 12)
        self.assertEqual(T2[0]["n"][0][2] % 12, 72 % 12)


class MelodyOctaveTest(unittest.TestCase):
    """주선율 옥타브 정규화 — 낮게 잡힌 멜로디(소프라노·단선 악보)를 높은음자리표/소프라노 음역으로 올린다."""

    def _notes(self, pitches):
        return [dict(c="가", n=[(i * 4, i * 4 + 4, p)]) for i, p in enumerate(pitches)]

    def _chords(self, nbeats, tonic=11):
        # B(11) / F#(6) 두 화음을 번갈아 4박씩
        return {i: (tonic, 0) if (i // 4) % 2 == 0 else ((tonic + 7) % 12, 0) for i in range(nbeats)}

    def test_low_satb_melody_lifted_and_cross_reduced(self):
        # B2~G#3 수준의 낮게 잡힌 주선율 4마디 (B 장조)
        pitches = [47, 49, 51, 52, 49, 51, 54, 56, 54, 51, 49, 47, 51, 54, 56, 54]
        # (a) 옥타브를 그대로 둔 채 편곡하면 소프라노가 알토 아래로 내려가 성부 교차가 생긴다
        g0 = se.Song(beats=4, tonic=11, minor=False, bpm=100)
        g0.notes = self._notes(pitches); g0.chords = self._chords(16)
        (A0, T0, B0), CH0 = se.arrange_satb(g0, 0, 4)
        slots0 = se._chord_slot_map(CH0, g0, 0, 4)
        grids0 = {v: se._voice_grid(n, 0, 64) for v, n in (("S", g0.notes), ("A", A0), ("T", T0), ("B", B0))}
        cnt0, _ = se._harmony_scan(grids0, slots0, g0.bar)
        self.assertGreater(cnt0["cross"], 0)
        # (b) 혼성 4부 소프라노 정규화 → 중앙값이 C4(60) 이상으로 올라간다
        g = se.Song(beats=4, tonic=11, minor=False, bpm=100)
        g.notes = self._notes(pitches); g.chords = self._chords(16)
        info = se.normalize_melody_octave(g.notes, satb=True)
        ps = [p for o in g.notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 1)
        self.assertGreaterEqual(float(np.median(ps)), 60)             # 정상 소프라노 음역
        self.assertLessEqual(max(ps), se.MELODY_MAX_NOTE)             # G5(79) 이탈 방어
        self.assertEqual(ps, [p + 12 for p in pitches])
        self.assertIn("낮게 잡힌 주선율을 혼성 4부 소프라노 음역에 맞게 +1옥타브 올렸습니다.", info["warnings"])
        # (c) 옥타브를 올린 뒤 편곡·화성 교정 → S < A 성부 교차 0건
        (A, T, Bs), CH = se.arrange_satb(g, 0, 4)
        A, T, Bs, rep = se.fix_satb_harmony(g, A, T, Bs, CH, 0, 4)
        self.assertEqual(rep["soprano_octave_lift"], 0)              # 이미 올라가 있으니 추가 이조 없음
        self.assertGreaterEqual(rep["soprano_median"], 60)
        self.assertEqual(rep["after_detail"]["cross"], 0)
        self.assertLess(rep["after_detail"]["cross"], cnt0["cross"])

    def test_low_melody_single_line_lifted_with_warning(self):
        # A2~F#3 — 단선 멜로디가 높은음자리표 아래 덧줄로 계속 내려가는 경우
        pitches = [45, 47, 49, 50, 47, 49, 52, 54, 52, 49, 47, 45, 49, 52, 54, 52]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 1)
        self.assertEqual(ps, [p + 12 for p in pitches])
        self.assertGreaterEqual(float(np.median(ps)), se.MELODY_MIN_MEDIAN)   # A3(57) 이상
        self.assertIn("낮게 잡힌 주선율을 높은음자리표에 맞게 +1옥타브 올려 표기했습니다.", info["warnings"])

    def test_normal_range_melody_untouched(self):
        # E4~C#5 정상 음역(중앙값 68.5) — 단선·혼성 4부 어느 쪽도 절대 건드리지 않는다
        pitches = [64, 66, 68, 69, 66, 68, 71, 73, 71, 68, 66, 64, 68, 71, 73, 71]
        for satb in (False, True):
            notes = self._notes(pitches)
            before = [tuple(x) for o in notes for x in o["n"]]
            info = se.normalize_melody_octave(notes, satb=satb)
            self.assertEqual([tuple(x) for o in notes for x in o["n"]], before)
            self.assertEqual((info["octaves"], info["section_notes"], info["outlier_notes"]), (0, 0, 0))
            self.assertEqual(info["warnings"], [])
            self.assertEqual(info["before_median"], info["after_median"])

    def test_low_section_lifted_while_normal_part_kept(self):
        # 「주의 능력으로」처럼 절만 한 옥타브 낮게 잡힌 곡: 전체 중앙값은 60 이상이라 전체 이조는 안 하되 저음 절만 올린다
        hi = [59, 61, 63, 61, 63, 66, 64, 63, 61, 59, 63, 61, 66, 63, 61, 59]   # B3~F#4
        lo = [p - 12 for p in hi]                                               # B2~F#3 (한 옥타브 낮은 절)
        pitches = lo * 2 + hi * 4
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=True)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 0)                       # 전체 중앙값 >= 60 이므로 전체 이조 없음
        self.assertGreater(info["section_notes"], 0)
        self.assertGreaterEqual(float(np.median(ps)), 60)
        self.assertEqual(ps[:32], [p + 12 for p in pitches[:32]])   # 저음 절은 한 옥타브 위로
        self.assertEqual(ps[32:], pitches[32:])                     # 정상 파트는 그대로
        self.assertTrue(any("저음으로 잡힌 주선율" in w for w in info["warnings"]))


class ApiCompatTest(unittest.TestCase):
    def test_transcribe_signature_keeps_old_args_and_adds_new(self):
        import inspect
        sig = inspect.signature(se.transcribe)
        params = list(sig.parameters)
        for name in ("audio", "lyrics", "title", "out_dir", "bpm", "key", "feel", "satb", "progress"):
            self.assertIn(name, params)
        for name in ("vocal_stem_path", "bpm_hint", "meter_hint", "key_hint", "lyrics_timed", "style_mode"):
            self.assertIn(name, params)
            self.assertIsNone(sig.parameters[name].default)
        self.assertEqual(se.STYLE_MODES, ("standard", "faithful", "simple"))

    def test_style_mode_changes_real_params(self):
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "score_engine.py"), encoding="utf8").read()
        self.assertIn('coarse = 1 if style == "faithful"', src)
        self.assertIn('if style == "simple":', src)
        self.assertIn('g.style = style_mode', src)


if __name__ == "__main__":
    unittest.main(verbosity=2)
