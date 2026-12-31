"""K-AI MUSIC 악보 엔진 단위 시험 (2026-12-29 업그레이드).
실행: python3 -m unittest engine/test_score_engine.py -v   (또는 python3 test_score_engine.py)
외부 모델(보컬 분리·SenseVoice·SwiftF0) 없이 합성 신호와 작은 score_json 으로 검증한다.
"""
import io
import copy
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

    def test_hints_do_not_stretch_syllables_over_interlude(self):
        # 줄 끝 = 다음 줄 시작(간주 포함)이어도 이미 맞은 줄은 그대로, 어긋난 줄만 시작으로 옮기고 글자 간격은 지킨다
        words = se.clean_lyrics("첫소절\n둘째줄")
        timed = [dict(start=5.0, end=20.0, text="첫소절"), dict(start=20.0, end=60.0, text="둘째줄")]
        good = np.array([5.05, 5.4, 5.8, 20.1, 20.5, 20.9], float)
        out, used = se._apply_timed_hints(good, words, timed)
        self.assertTrue(used); np.testing.assert_allclose(out, good)
        out, _ = se._apply_timed_hints(np.array([5.05, 5.4, 5.8, 26.0, 26.4, 26.8], float), words, timed)
        np.testing.assert_allclose(out, [5.05, 5.4, 5.8, 20.0, 20.4, 20.8])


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


class GuitarCapoTest(unittest.TestCase):
    """기타 카포 추천 + 코드 운지 다이어그램 + 가사·코드 요약 PDF 1쪽 상단 삽입 (2026-12-29)."""

    def test_capo_examples_from_brief(self):
        b = se.recommend_capo("B")
        self.assertFalse(b["no_capo"])
        self.assertEqual((b["options"][0]["capo"], b["options"][0]["shape_key"]), (4, "G"))
        self.assertIn("Capo 4 (G폼", b["message"])
        want_bb = se.recommend_capo("Bb")
        self.assertEqual((want_bb["options"][0]["capo"], want_bb["options"][0]["shape_key"]), (3, "G"))
        self.assertIn("Capo 3 (G폼", want_bb["message"])
        c = se.recommend_capo("C")
        self.assertTrue(c["no_capo"])
        self.assertEqual(c["options"], [])
        self.assertIn("카포 없이 오픈 코드로 연주 가능", c["message"])
        gsm = se.recommend_capo("G#m")
        self.assertFalse(gsm["no_capo"])
        self.assertTrue(gsm["minor"])
        self.assertEqual((gsm["options"][0]["capo"], gsm["options"][0]["shape_key"]), (4, "Em"))

    def test_open_keys_stay_without_capo(self):
        for k in ("C", "G", "D", "A", "E", "Am", "Em", "Dm"):
            r = se.recommend_capo(k)
            self.assertTrue(r["no_capo"], k)
            self.assertIn("카포 없이 오픈 코드로 연주 가능", r["message"], k)
        # 못 읽는 조성은 추천을 건너뛴다
        self.assertFalse(se.recommend_capo("")["valid"])

    def test_second_option_and_mapping(self):
        r = se.recommend_capo("B", ["F#", "B", "E", "G#m", "D#m", "C#m"])
        self.assertEqual([o["capo"] for o in r["options"]], [4, 2])
        self.assertEqual(r["options"][1]["shape_key"], "A")
        pairs = {q["from"]: q["to"] for q in r["mapping"]}
        self.assertEqual(pairs, {"B": "G", "F#": "D", "E": "C", "G#m": "Em", "D#m": "Bm", "C#m": "Am"})
        self.assertEqual(r["mapping_text"], "B → G · F# → D · E → C · G#m → Em · D#m → Bm · C#m → Am")

    def test_chord_shapes_have_correct_tones(self):
        # 6현 표준 조율(E A D G B e)로 운지표의 모든 프렛 음이 코드 구성음 안에 있는지 검산
        open_pc = (4, 9, 2, 7, 11, 4)
        ivs = {"": (0, 4, 7), "m": (0, 3, 7), "7": (0, 4, 7, 10), "m7": (0, 3, 7, 10), "maj7": (0, 4, 7, 11),
               "sus4": (0, 5, 7), "sus2": (0, 2, 7), "dim": (0, 3, 6), "aug": (0, 4, 8)}
        for sym in ("C", "G", "D", "A", "E", "Am", "Em", "Dm", "F", "Bm", "Bb", "C#m", "G#m", "F#m7", "Gsus4", "C#sus2", "Bdim", "Eaug"):
            sh = se.chord_shape(sym)
            self.assertIsNotNone(sh, sym)
            self.assertEqual(len(sh["frets"]), 6, sym)
            mm = se.CHORD_RE.match(sym)
            root = (se.KEY_ROOT_PC[mm.group(1)] + {"#": 1, "b": -1}.get(mm.group(2), 0)) % 12
            want = {(root + i) % 12 for i in ivs[mm.group(3) or ""]}
            got = {(open_pc[i] + f) % 12 for i, f in enumerate(sh["frets"]) if f >= 0}
            self.assertTrue(want <= got, (sym, sh["frets"], sorted(want), sorted(got)))
            self.assertTrue(got <= want or sym == "C7", (sym, sh["frets"], sorted(want), sorted(got)))
            pos = [f for f in sh["frets"] if f > 0]
            if pos: self.assertLessEqual(max(pos), sh["base"] + 4, (sym, sh["base"]))
        # 바레·시작 프렛 표시
        self.assertEqual(se.chord_shape("F")["barre"], (0, 5, 1))
        self.assertEqual(se.chord_shape("Bm")["barre"], (1, 5, 2))
        self.assertEqual(se.chord_shape("C#m")["base"], 4)
        self.assertIsNone(se.chord_shape("C")["barre"])
        self.assertIsNone(se.chord_shape("N.C."))

    def test_diagram_svg_vector_content(self):
        SVG = "{http://www.w3.org/2000/svg}"
        svg = se.guitar_chord_diagram_svg("Bm", x=10, y=20, cell_w=84.8, label="Bm", sublabel="원키 D#m")
        root = ET.fromstring(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">{svg}</svg>')  # XML 로 정상 파싱
        self.assertEqual(len(list(root.iter(SVG + "line"))), 12)    # 프렛선 6(너트 포함) + 줄 6
        self.assertEqual(len(list(root.iter(SVG + "circle"))), 3)   # 바레에 가려진 두 줄을 뺀 손가락 점
        self.assertEqual(len(list(root.iter(SVG + "rect"))), 1)     # 바레 막대
        txt = "".join(root.itertext())
        for tok in ("Bm", "원키 D#m", "X"):
            self.assertIn(tok, txt)
        self.assertNotIn("O", txt)                                    # Bm 은 개방현이 없다
        self.assertIn("4fr", se.guitar_chord_diagram_svg("C#m"))      # 시작 프렛 표시
        self.assertIn("O", se.guitar_chord_diagram_svg("Em"))         # 개방현 O
        c_svg = se.guitar_chord_diagram_svg("C")
        self.assertEqual(c_svg.count(">X</text>"), 1)                  # C 는 6번줄만 뮤트
        self.assertEqual(c_svg.count(">O</text>"), 2)                  # 개방현 G·e 두 줄

    def test_sheet_page1_contains_intro_capo_and_diagrams(self):
        bars = [_bar([_note(66, 0, 4, "가")], [dict(beat=0, symbol="B"), dict(beat=2, symbol="F#")]),
                _bar([_note(68, 0, 4, "나")], [dict(beat=0, symbol="E")]),
                _bar([_note(70, 0, 4, "다")], [dict(beat=0, symbol="G#m")]),
                _bar([_note(71, 0, 4, "라")], [dict(beat=0, symbol="D#m"), dict(beat=2, symbol="C#m")])]
        sj = dict(v=1, title="기타 시험곡", bpm=110, beats=4, key="B", tonic=11, minor=False, fifths=5, bars=bars, satb=None)
        pages = se.chord_sheet_pages(sj, sj["title"])
        p0 = pages[0]
        ET.fromstring(p0)
        self.assertIn("기타 카포 추천: Capo 4 (G폼: G–D–C–Em–Bm–Am) · 또는 Capo 2 (A폼)", p0)
        self.assertIn("원키 → 연주 코드: B → G · F# → D · E → C · G#m → Em · D#m → Bm · C#m → Am", p0)
        self.assertIn("원키 B장조 (♯ 5개)", p0)
        self.assertIn("+1키 올려 C장조(조표 0개) 권장", p0)
        for tok in ("원키 B", "원키 F#", "원키 E", "원키 G#m", "원키 D#m", "원키 C#m"):
            self.assertIn(tok, p0)
        self.assertGreaterEqual(p0.count("<circle"), 6)        # 손가락 점
        self.assertEqual(p0.count('rx="2.7"'), 1)              # Bm 바레 막대 1개
        self.assertEqual(p0.count('font-size="10.4"'), 6)      # 운지표 코드 이름 6개(중복 제거)
        self.assertIn("가", p0)
        self.assertIn("라", p0)                                  # 가사 본문도 그대로
        # 운지표는 1쪽 맨 위(첫 마디 번호보다 위)에 들어간다
        self.assertLess(p0.index('font-size="10.4"'), p0.index('>1</text>'))

    def test_sheet_no_capo_and_12_chord_cap(self):
        bars = [_bar([_note(60, 0, 4, "가")], [dict(beat=0, symbol=s)]) for s in ("C", "Am", "F", "G", "Em", "Dm")]
        sj = dict(v=1, title="오픈곡", bpm=100, beats=4, key="C", tonic=0, minor=False, fifths=0, bars=bars, satb=None)
        p0 = se.chord_sheet_pages(sj, sj["title"])[0]
        self.assertIn("카포 없이 오픈 코드로 연주 가능", p0)
        self.assertNotIn("Capo", p0)
        many = [_bar([_note(60, 0, 4, "가")], [dict(beat=0, symbol=s)]) for s in ("C", "Am", "F", "G", "Em", "Dm", "C7", "D7", "E7", "G7", "A7", "B7", "Cmaj7", "Dsus4")]
        intro = se._guitar_intro_svg(dict(sj, bars=many))[0]
        self.assertEqual(intro.count('font-size="10.4"'), 12)   # 다이어그램은 최대 12개만

    def test_pdf_written_with_pages_and_size(self):
        import logging
        logging.getLogger("pypdf").setLevel(logging.ERROR)
        from pypdf import PdfReader
        sj = _sample_score(satb=False)
        sj["key"] = "B"; sj["tonic"] = 11; sj["fifths"] = 5
        sj["bars"][0]["chords"] = [dict(beat=0, symbol="B"), dict(beat=2, symbol="F#")]
        sj["bars"][1]["chords"] = [dict(beat=0, symbol="E"), dict(beat=2, symbol="G#m")]
        with tempfile.TemporaryDirectory() as d:
            p = se.write_chord_sheet_pdf(sj, os.path.join(d, "chord_sheet_guitar.pdf"), sj["title"])
            self.assertTrue(os.path.exists(p))
            self.assertGreater(os.path.getsize(p), 5000)        # 빈 파일 아님
            rd = PdfReader(p)
            self.assertGreaterEqual(len(rd.pages), 1)
            # cairosvg(운영)와 같은 쪽 크기 — 595×842 px(96dpi) = 446.25×631.5 pt
            self.assertAlmostEqual(float(rd.pages[0].mediabox.width), 446.25, delta=1)
            self.assertAlmostEqual(float(rd.pages[0].mediabox.height), 631.5, delta=1)
            txt = rd.pages[0].extract_text() or ""
            self.assertIn("Capo 4", txt)
            self.assertIn("가사·코드 요약", txt)
            # 여러 쪽 분량도 정상 생성
            bars = [_bar([_note(60, 0, 4, "가")], [dict(beat=0, symbol="B")]) for _ in range(90)]
            p2 = se.write_chord_sheet_pdf(dict(sj, bars=bars), os.path.join(d, "many.pdf"), "긴곡")
            self.assertGreaterEqual(len(PdfReader(p2).pages), 2)

    def test_instrument_tip_line(self):
        self.assertEqual(se._instrument_tip(11, False, "B"),
                         "원키 B장조 (♯ 5개) · 바이올린/플루트는 K-AI MUSIC 편집기에서 +1키 올려 C장조(조표 0개) 권장")
        self.assertIn("원키 그대로", se._instrument_tip(0, False, "C"))
        self.assertIn("원키 그대로", se._instrument_tip(5, False, "F"))   # ♭1개
        self.assertIn("내려", se._instrument_tip(2, False, "D"))          # ♯2개 → C장조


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

    def test_low_melody_single_line_lifted_one_octave(self):
        # A2~F#3 (남성 저음) — 2026-12-31 사용자 지시로 단선(솔로) 멜로디도 남성 저음이면 +1옥타브 올려
        # 높은음자리표에서 덧줄 없이 읽게 한다.
        # (2026-12-29 a45dfe7 에서 '원곡 F0 와 대조하면 1절이 한 옥타브 높게 적힌다'며 단선 이조를 꺼 두었던 것을
        #  사용자 지시 '솔로 멜로디 악보만 남성 저음일 때 자동으로 +1옥타브 올려서(덧줄 없이)'로 되살림.
        #  F0 정확도(conf·issue)는 find_notes 안에서 이조 전에 이미 계산하므로 왜곡되지 않는다.)
        pitches = [45, 47, 49, 50, 47, 49, 52, 54, 52, 49, 47, 45, 49, 52, 54, 52]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 1)
        self.assertEqual(ps, [p + 12 for p in pitches])            # 전체 +1옥타브
        self.assertEqual(info["before_median"], 49.0)
        self.assertEqual(info["after_median"], 61.0)
        self.assertEqual((info["section_notes"], info["outlier_notes"]), (0, 0))   # SATB 구간 DP는 단선에 돌지 않는다
        self.assertEqual(info["warnings"], ["낮은 남성 보컬 음역을 높은음자리표 가독성에 맞게 +1옥타브 올렸습니다."])

    def test_male_low_g3_g4_melody_lifted_to_g4_g5(self):
        # 남성 저음 G3(55)~G4(67) 곡 — 1절 저음 G3~, 후렴 E4~G4. +1옥타브 시 G4~G5, 최고음 <= G5(79)
        pitches = [55, 57, 59, 55, 57, 59, 60, 62, 64, 65, 67, 65, 64, 62, 60, 59,
                   55, 57, 59, 60, 62, 64, 65, 67, 65, 64, 62, 60, 59, 57, 55, 57]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 1)
        self.assertEqual(ps, [p + 12 for p in pitches])
        self.assertEqual(min(ps), 67)                              # G4
        self.assertEqual(max(ps), 79)                              # G5
        self.assertLessEqual(max(ps), se.MELODY_MAX_NOTE)
        self.assertIn(se.SOLO_OCTAVE_WARNING, info["warnings"])

    def test_female_mid_c4_e5_melody_untouched(self):
        # 여성/중음 C4~E5 곡 — 남성 저음이 아니므로 단선 멜로디를 건드리지 않는다(회귀 방지)
        pitches = [64, 66, 67, 69, 71, 72, 74, 76, 74, 72, 71, 69, 67, 66, 64, 62,
                   64, 66, 67, 69, 71, 72, 74, 76, 74, 72, 71, 69, 67, 66, 64, 62]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 0)
        self.assertEqual(ps, pitches)
        self.assertEqual(info["before_median"], info["after_median"])
        self.assertEqual(info["warnings"], [])

    def test_solo_lift_skipped_when_peak_would_exceed_g5(self):
        # 중앙값은 낮아도 95% 분위 최고음 + 12 가 G5(79)를 넘으면 올리지 않는다(고음부가 있는 곡 보호)
        pitches = [55, 57, 59, 59, 60] * 6 + [72, 74, 76, 77, 79]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 0)
        self.assertEqual(ps, pitches)
        self.assertEqual(info["warnings"], [])

    def test_actual_geuname_seungri_distribution_lifted(self):
        # 실제 04_그이름의_승리_mastered(2026-12-31 PDF) 음높이 분포 391음 — 중앙값 60(C4), 25% 59, 95% 67, 최고 69(A4 1음)
        # +12 후: 60(C4)~81(A5). 390음은 <= G5(79), 최고음 A4(69) 1음만 A5(81) — 원곡 최고음이 A4라 +12하면 A5다.
        # 그 1음만 되돌리면 '영원히'(C5-A4-G5) 선율 윤곽이 꺾여 원곡과 달라지므로, SATB 와 같은 p95 가드(67+12=79)로
        # 전체를 원곡 그대로 한 옥타브만 올린다.
        cnt = {48: 4, 50: 12, 52: 19, 53: 8, 55: 26, 57: 21, 59: 27, 60: 91, 62: 89, 64: 53, 65: 17, 67: 23, 69: 1}
        pitches = [p for p in sorted(cnt) for _ in range(cnt[p])]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(len(ps), 391)
        self.assertEqual(info["octaves"], 1)
        self.assertEqual(info["before_median"], 60.0)
        self.assertEqual(info["after_median"], 72.0)
        self.assertEqual(ps, [p + 12 for p in pitches])
        self.assertEqual(min(ps), 60)
        self.assertEqual(max(ps), 81)
        self.assertEqual(sum(1 for p in ps if p > se.MELODY_MAX_NOTE), 1)   # A4(69)->A5(81) 한 음
        self.assertEqual(sum(1 for p in ps if p <= se.MELODY_MAX_NOTE), 390)
        self.assertEqual(info["warnings"], [se.SOLO_OCTAVE_WARNING])

    def test_satb_true_path_identical_to_previous_behavior(self):
        # 혼성 4부(satb=True) 경로는 단선 이조 변경과 무관하게 기존 결과와 100% 동일해야 한다.
        # 기대값(octaves, section_notes, after_median, lo, hi)은 변경 전 코드(a45dfe7~) 실측이다.
        # (1) 「그 이름의 승리」 음높이 분포(391음, 음순 정렬한 고정 시험 입력) — 변경 전 코드 실측:
        #     전체 이조 없음(octaves 0), 저음 구간 43음만 +12, 중앙값 60->62, 밴드 54~70 (실제 곡 순서로는 57음 — 렌더 검증에서 확인)
        cnt = {48: 4, 50: 12, 52: 19, 53: 8, 55: 26, 57: 21, 59: 27, 60: 91, 62: 89, 64: 53, 65: 17, 67: 23, 69: 1}
        pitches = [p for p in sorted(cnt) for _ in range(cnt[p])]
        notes = self._notes(pitches)
        info = se.normalize_melody_octave(notes, satb=True)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual((info["octaves"], info["section_notes"], info["outlier_notes"]), (0, 43, 0))
        self.assertEqual((info["before_median"], info["after_median"]), (60.0, 62.0))
        self.assertEqual((info["lo"], info["hi"]), (54.0, 70.0))
        self.assertEqual(info["warnings"], ["저음으로 잡힌 주선율 43음을 한 옥타브 올려 음역에 맞췄습니다."])
        self.assertEqual((min(ps), max(ps)), (55, 69))
        # (2) A2~F#3 저음 멜로디: 전체 +1옥타브(옛 규칙 그대로)
        lo = [45, 47, 49, 50, 47, 49, 52, 54, 52, 49, 47, 45, 49, 52, 54, 52]
        notes = self._notes(lo); info = se.normalize_melody_octave(notes, satb=True)
        self.assertEqual((info["octaves"], info["section_notes"], info["after_median"]), (1, 0, 61.0))
        self.assertEqual(info["warnings"], ["낮게 잡힌 주선율을 혼성 4부 소프라노 음역에 맞게 +1옥타브 올렸습니다."])

    def test_transcribe_snapshots_soprano_before_solo_octave_lift(self):
        # transcribe() 안에서 4부·2부 소프라노 사본(S_raw)은 단선 멜로디 +12 이조보다 먼저 떠야 한다.
        # 뒤에서 뜨면 이미 +12 된 멜로디가 4부 소프라노로 들어가 화성·보이싱이 바뀐다(satb 경로 불변이어야 함).
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "score_engine.py"), encoding="utf8").read()
        i_raw = src.index("S_raw = [dict(o, n=list(o[\"n\"])) for o in g.notes] if (satb or duet) else None")
        i_lift = src.index("mel_norm = normalize_melody_octave(g.notes, satb=False)")
        self.assertLess(i_raw, i_lift)
        self.assertIn("out[\"warnings\"].append(SOLO_OCTAVE_WARNING)", src)
        self.assertIn("if not satb:", src)
        self.assertIn("SATB_S_MIN_MEDIAN", src)
        self.assertIn("min_median = SATB_S_MIN_MEDIAN", src)

    def test_name_table_avoids_double_accidentals(self):
        # B 장조 반음계 변화음(F## 등)은 겹올림표 대신 간단한 이름(G)으로 적는다
        for f in range(-7, 8):
            names = se._name_table(f)
            self.assertEqual(set(names), set(range(12)))
            for pc, nm in names.items():
                acc = nm.count("#") - nm.count("-")
                self.assertLessEqual(abs(acc), 1, (f, pc, nm))
        b = se._name_table(5)                                       # B 장조 5샵
        self.assertEqual(b[7], "G")                                 # G (예전 F##)
        self.assertEqual(b[0], "C")                                 # C (예전 B#)
        self.assertEqual(b[5], "F")                                 # F (예전 E#)
        for pc, want in ((11, "B"), (1, "C#"), (3, "D#"), (4, "E"), (6, "F#"), (8, "G#"), (10, "A#")):
            self.assertEqual(b[pc], want)                           # 조성 7음은 조표대로 그대로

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


class PitchPickTest(unittest.TestCase):
    """find_notes 음높이 선택 — 조용히/숨섞여 부른 음절(confidence 가 낮은 칸)도 직전 음을 복사하지 않고
    실제 들린 음높이를 재는지(weak 프레임 2차 사용) 검증한다."""

    class _F0:
        pass

    class _Al:
        def align(self, G, chars):
            return [0, 17, 34, 50], [0.9] * len(chars)   # 60ms 단위 -> 0.0, 1.02, 2.04, 3.0s 시작

    def _run(self, second_conf):
        sr = 16000; dur = 6.0
        T = np.arange(int(dur / 0.016)) * 0.016
        f = PitchPickTest._F0()
        f.timestamps = T
        pitch = np.full(len(T), 100.0); conf = np.zeros(len(T)); loud = np.full(len(T), -90.0)
        segs = ((0.0, 1.0, 261.63, 0.95), (1.0, 1.75, 329.63, second_conf),
                (2.0, 3.0, 293.66, 0.95), (3.0, 4.0, 261.63, 0.95))   # C4 / E4(약) / D4 / C4
        for a, b, hz, cf in segs:
            mk = (T >= a) & (T < b)
            pitch[mk] = hz; conf[mk] = cf; loud[mk] = -20.0 if cf > .5 else -25.0
        f.pitch_hz = pitch; f.confidence = conf; f.loudness_db = loud
        g = se.Song(bpm=60, beats=4, t0=0.0, u=0.25, tonic=0, minor=False, tuning=0.0, chords={})
        g.style = "standard"
        v16 = np.zeros(int(sr * dur), dtype="f4")
        se.find_notes(v16, None, PitchPickTest._Al(), se.clean_lyrics("가나다라"), f, g)
        return [o["n"][0][2] for o in g.notes], g.notes

    def test_low_confidence_syllable_uses_its_own_pitch_not_previous(self):
        ps, notes = self._run(second_conf=0.10)   # 2음절 E4(64) 를 confidence 0.1(숨섞인 약한 소리)로 부름
        self.assertEqual(ps[0], 60)               # C4
        self.assertEqual(ps[1], 64)               # 예전엔 직전 음 60 을 그대로 복사했었다
        self.assertEqual(ps[2:], [62, 60])        # D4, C4

    def test_zero_confidence_falls_back_to_previous_note(self):
        # 아예 소리가 없는 칸(weak 도 없음)은 예전처럼 직전 음을 잇는다(하위 호환)
        ps, _ = self._run(second_conf=0.0)
        self.assertEqual(ps[0], 60)
        self.assertEqual(ps[1], 60)
        self.assertEqual(ps[2:], [62, 60])


class LyricsSpacingTest(unittest.TestCase):
    """① 코드 요약 PDF 가사 띄어쓰기 복원 — 원문 lyrics 정렬 · 이벤트 space_after · 내장 띄어쓰기 복원."""

    VERSE1_BARS = ["어둠", "이깊어", "앞이보이지", "않", "고거친", "파도가발앞", "에밀려", "와도",
                   "주께서", "나를지명", "하여", "부르셨고", "내손", "을잡아이끄", "신다하셨네"]
    VERSE1_LYRICS = "어둠이 깊어 앞이 보이지 않고\n거친 파도가 발 앞에 밀려와도\n주께서 나를 지명하여 부르셨고\n내 손을 잡아 이끄신다 하셨네"

    def _score(self, bar_lyrics, lyrics_text=None, flags=None):
        bars = []
        for bi, lyr in enumerate(bar_lyrics):
            evs = []
            for ci, ch in enumerate(lyr):
                ev = dict(rest=False, step="C", alter=0, octave=4, midi=60, dur=1, pos=ci * 4, type="16th", dots=0,
                          lyric=ch, tie=None)
                if flags is not None: ev["space_after"] = bool(flags[bi][ci])
                evs.append(ev)
            bars.append(dict(events=evs, chords=[dict(beat=0, symbol="C")]))
        sj = dict(v=1, title="띄어쓰기 시험", bpm=100, beats=4, key="C", tonic=0, minor=False, fifths=0, bars=bars, satb=None)
        if lyrics_text is not None: sj["lyrics"] = lyrics_text
        return sj

    def test_chord_sheet_restores_spacing_without_lyrics_field(self):
        # 옛 score_json(원문 lyrics 없음 · space_after 없음) → 내장 띄어쓰기 복원(kiwipiepy)
        sj = self._score(self.VERSE1_BARS)
        p0 = se.chord_sheet_pages(sj, sj["title"])[0]
        ET.fromstring(p0)
        for want in ("이 깊어", "앞이 보이지", "파도가 발 앞", "나를 지명", "을 잡아 이끄"):
            self.assertIn(want, p0)
        self.assertNotIn("이깊어", p0)

    def test_chord_sheet_uses_original_lyrics_spacing_exactly(self):
        sj = self._score(self.VERSE1_BARS, lyrics_text=self.VERSE1_LYRICS)
        p0 = se.chord_sheet_pages(sj, sj["title"])[0]
        for want in ("이 깊어", "앞이 보이지", "파도가 발 앞", "나를 지명", "을 잡아 이끄"):
            self.assertIn(want, p0)
        self.assertEqual(se._lyric_spacing_flags(sj["bars"], sj["lyrics"])[2], "lyrics")

    def test_event_space_after_flags_used_when_no_lyrics_text(self):
        sj = self._score(["어둠이", "깊어"], flags=[[False, False, True], [False, True]])
        toks, fl, method = se._lyric_spacing_flags(sj["bars"], None)
        self.assertEqual(method, "event")
        self.assertEqual(fl, [False, False, True, False, True])
        self.assertEqual(se._spaced_bar_lyrics(sj["bars"], fl, toks), ["어둠이", "깊어"])
        ET.fromstring(se.chord_sheet_pages(sj, sj["title"])[0])

    def test_lyrics_text_mismatch_falls_back_to_builtin_spacing(self):
        sj = self._score(self.VERSE1_BARS, lyrics_text="전혀 다른 가사")
        self.assertEqual(se._lyric_spacing_flags(sj["bars"], sj["lyrics"])[2], "kiwi")

    def test_short_lyrics_without_context_kept_as_is(self):
        sj = self._score(["가나다"])
        toks, fl, _ = se._lyric_spacing_flags(sj["bars"], None)
        self.assertEqual("".join(toks), "가나다")
        self.assertEqual(se._spaced_bar_lyrics(sj["bars"], fl, toks), ["가나다"])

    def test_events_carry_space_after_flag_from_word_end(self):
        g = se.Song(beats=4, tonic=0, minor=False, bpm=100)
        notes = [dict(c="어", ws=True, we=False, n=[(0, 4, 60)], conf=0.9, issue="ok"),
                 dict(c="둠", ws=False, we=True, n=[(4, 8, 62)], conf=0.9, issue="ok")]
        bars = se._events_for(notes, 0, 1, g, {})
        evs = [e for e in bars[0]["events"] if not e.get("rest")]
        self.assertEqual([e["lyric"] for e in evs], ["어", "둠"])
        self.assertEqual([e["space_after"] for e in evs], [False, True])


class AsrProofreadTest(unittest.TestCase):
    """② AI 받아쓰기(ASR) 가사 자동 맞춤법·띄어쓰기 교정 — 키 안전 · 폴백 · 직접 입력 가사 보존."""

    def _no_keys(self):
        from unittest import mock
        return mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "", "OPENAI_API_KEY": ""})

    def test_llm_response_with_same_syllables_is_applied(self):
        from unittest import mock
        fake = dict(text="어둠이 앞을 가리고 찬 바람", provider="anthropic", errors=[])
        with mock.patch.object(se, "_llm_proofread_lyrics", return_value=fake):
            r = se.proofread_asr_lyrics("어둠이아을가리고찬바람")
        self.assertTrue(r["applied"])
        self.assertEqual(r["method"], "llm:anthropic")
        self.assertEqual(r["text"], "어둠이 앞을 가리고 찬 바람")
        self.assertEqual(r["text"].replace(" ", ""), "어둠이앞을가리고찬바람")   # 음절(글자) 수 보존

    def test_llm_response_with_too_many_syllables_is_rejected(self):
        from unittest import mock
        fake = dict(text="어둠이 아주 많이 앞을 가리고 찬 바람이 불어와", provider="anthropic", errors=[])
        with mock.patch.object(se, "_llm_proofread_lyrics", return_value=fake):
            r = se.proofread_asr_lyrics("어둠이아을가리고찬바람")
        self.assertNotEqual(r["method"], "llm:anthropic")
        self.assertEqual(r["text"].replace(" ", ""), "어둠이아을가리고찬바람")   # 글자(음절)는 그대로
        if se._get_kiwi() is not None:
            self.assertEqual(r["method"], "rule:kiwi")
            self.assertIn(" ", r["text"])

    def test_llm_exception_falls_back_and_never_raises(self):
        from unittest import mock
        src = "어둠이아을가리고찬바람불러울때내영혼흔들리지않으면주약속때문이라"
        with self._no_keys(), mock.patch.object(se, "_llm_proofread_lyrics", side_effect=TimeoutError("timeout")):
            r = se.proofread_asr_lyrics(src)
        self.assertEqual(r["llm_error"], "TimeoutError")
        self.assertEqual(r["text"].replace(" ", ""), src)
        if se._get_kiwi() is not None:
            self.assertTrue(r["applied"])
            self.assertEqual(r["method"], "rule:kiwi")

    def test_llm_helper_returns_none_without_keys(self):
        with self._no_keys():
            self.assertIsNone(se._llm_proofread_lyrics("아무 가사"))
            r = se.proofread_asr_lyrics("어둠이아을가리고찬바람불러울때")
        self.assertIn(" ", r["text"])
        self.assertEqual(r["text"].replace(" ", ""), "어둠이아을가리고찬바람불러울때")
        self.assertNotEqual(r["method"], "llm:anthropic")

    def test_user_lyrics_never_modified_or_proofread(self):
        from unittest import mock
        with mock.patch.object(se, "proofread_asr_lyrics", side_effect=AssertionError("부르면 안 된다")):
            r = se.resolve_lyrics_text("이 깊어 앞이 보이지", "어둠이아을가리고")
        self.assertEqual(r["source"], "user")
        self.assertEqual(r["text"], "이 깊어 앞이 보이지")
        self.assertIsNone(r["proof"])
        self.assertEqual(r["warnings"], [])

    def test_asr_path_applies_proofread_and_reports_status(self):
        r = se.resolve_lyrics_text("", "어둠이아을가리고",
                                   proofreader=lambda t: dict(text="어둠이 앞을 가리고", applied=True, method="llm:anthropic", label="LLM 문맥 교정(Claude)"))
        self.assertEqual(r["source"], "asr")
        self.assertEqual(r["text"], "어둠이 앞을 가리고")
        self.assertIn("가사가 없어 AI가 듣고 적었습니다. 가사를 꼭 확인하세요.", r["warnings"])
        self.assertTrue(any("AI 받아쓰기 맞춤법·띄어쓰기 자동 보정 적용됨" in w for w in r["warnings"]))
        r2 = se.resolve_lyrics_text("", "어둠이아을가리고", proofreader=lambda t: dict(text=t, applied=False, method="none", label="교정 미적용"))
        self.assertTrue(any("자동 보정 미적용" in w for w in r2["warnings"]))


class DuetTest(unittest.TestCase):
    """2부(S+A) 편곡 — duet=True 만으로 소프라노+알토 성부·PDF/MusicXML/MIDI/연습 MP3 가 만들어지고,
    duet+satb 동시 요청에도 둘 다 온전하며, 기본값(False)은 기존 반환 키를 그대로 둔다."""

    def _notes(self, pitches, lyric="가"):
        return [dict(c=lyric, we=(i % 2 == 0), n=[(i * 4, i * 4 + 4, p)]) for i, p in enumerate(pitches)]

    def _chords(self, nbeats, tonic=11):
        return {i: (tonic, 0) if (i // 4) % 2 == 0 else ((tonic + 7) % 12, 0) for i in range(nbeats)}

    def _g(self, notes, nbeats=16, tonic=11):
        g = se.Song(beats=4, tonic=tonic, minor=False, bpm=100)
        g.notes = notes; g.chords = self._chords(nbeats, tonic)
        return g

    def _slots(self, bars, beats=4, nbars=4):
        B = beats * 4; out = [None] * (nbars * B)
        for bi, bar in enumerate(bars):
            for ev in bar.get("events") or []:
                if ev.get("rest"): continue
                p = int(ev.get("midi", 0)); pos = int(ev.get("pos", 0)); dur = int(ev.get("dur", 0))
                for t in range(pos, min(B, pos + dur)):
                    out[bi * B + t] = p
        return out

    def _low_pitches(self):
        return [47, 49, 51, 52, 49, 51, 54, 56, 54, 51, 49, 47, 51, 54, 56, 54]   # B2~G#3 수준의 낮게 잡힌 주선율

    def test_build_harmony_voices_duet_only_keeps_lyrics_and_zero_cross(self):
        notes = self._notes(self._low_pitches(), lyric="가")
        keep = [(o["c"], o["we"]) for o in notes]
        g = self._g(notes)
        hv = se.build_harmony_voices(g, notes, 0, 4, satb=False, duet=True)
        # 소프라노는 사본 — 가사·띄어쓰기 필드가 원문 그대로 보존된다
        self.assertEqual([(o["c"], o["we"]) for o in hv["S"]], keep)
        self.assertIsNot(hv["S"], notes); self.assertIsNot(hv["S"][0], notes[0])
        self.assertEqual([(o["c"], o["we"]) for o in notes], keep)         # 원본 불변
        self.assertEqual(len(hv["S"]), len(notes))
        self.assertTrue(all(len(o["n"]) == 1 for o in hv["S"]))
        self.assertGreaterEqual(float(np.median([p for o in hv["S"] for _, _, p in o["n"]])), 60)
        # 알토가 있고, 2부 전용 화성 요약이 붙는다
        self.assertTrue(hv["A"] and any(o["n"] for o in hv["A"]))
        rep = hv["duet_report"]
        self.assertEqual(rep["voices"], "S+A")
        for k in ("before_issues", "after_issues", "fixed_count", "remaining_bars", "before_detail", "after_detail", "alto_range", "soprano_median", "alto_median"):
            self.assertIn(k, rep)
        self.assertEqual(rep["after_detail"]["cross"], 0)
        self.assertEqual(rep["after_detail"]["clash"], 0)
        self.assertEqual(rep["after_detail"]["range"], 0)
        self.assertEqual(sum(rep["before_detail"].values()), rep["before_issues"])
        self.assertEqual(sum(rep["after_detail"].values()), rep["after_issues"])
        self.assertLessEqual(rep["after_issues"], rep["before_issues"])
        # 성부 교차 S < A 0건 (음표에서 직접 16분 칸 전수 확인)
        gs = copy.copy(g); gs.notes = hv["S"]
        S_bars = se._events_for(hv["S"], 0, 4, gs, {})
        A_bars = se._events_for(hv["A"], 0, 4, gs, {})
        ss, aa = self._slots(S_bars), self._slots(A_bars)
        both = [(s, a) for s, a in zip(ss, aa) if s is not None and a is not None]
        self.assertGreater(len(both), 0)
        self.assertEqual(sum(1 for s, a in both if s < a), 0)
        self.assertEqual(sum(1 for s, a in both if abs(s - a) % 12 in (1, 11)), 0)
        # 소프라노 가사 원문·띄어쓰기 100% 보존 (score_json bars 로 뽑아도 그대로)
        orig = se._events_for(notes, 0, 4, g, {})
        got = [e for b in S_bars for e in b["events"] if not e.get("rest") and e.get("lyric")]
        want = [e for b in orig for e in b["events"] if not e.get("rest") and e.get("lyric")]
        self.assertEqual([(e["lyric"], e.get("space_after")) for e in got], [(e["lyric"], e.get("space_after")) for e in want])

    def test_build_harmony_voices_duet_and_satb_together(self):
        notes = self._notes(self._low_pitches())
        g = self._g(notes)
        hv = se.build_harmony_voices(g, notes, 0, 4, satb=True, duet=True)
        self.assertIsNotNone(hv["satb_report"]); self.assertIsNotNone(hv["duet_report"])
        for v in ("S", "A", "T", "B"):
            self.assertTrue(hv[v] and any(o["n"] for o in hv[v]), v)
        # 4부와 2부가 같은 S/A 성부를 함께 쓴다
        self.assertTrue(len(hv["S"]) == len(hv["A"]) > 0)
        self.assertEqual(hv["duet_report"]["after_detail"]["cross"], 0)
        self.assertEqual(hv["satb_report"]["after_detail"]["cross"], 0)

    def test_render_score_json_duet_only_writes_duet_files(self):
        from unittest import mock
        beats = 4
        mel = [_bar([_note(72, 0, 16, "도")], [dict(beat=0, symbol="C")])]
        duet_notes = self._notes([72, 74, 76, 77])
        g = self._g(duet_notes, nbeats=4, tonic=0)
        hv = se.build_harmony_voices(g, duet_notes, 0, 1, satb=False, duet=True)
        sj = dict(v=1, title="시험곡", bpm=100, beats=beats, key="C", tonic=0, minor=False, fifths=0, bars=mel, satb=None,
                  duet=dict(S=se._events_for(hv["S"], 0, 1, g, {}), A=se._events_for(hv["A"], 0, 1, g, {})),
                  duet_report=hv["duet_report"])
        calls, pdf_calls = [], []
        def fake_xml(parts, path, title):
            calls.append(dict(parts=parts, path=os.path.basename(path), title=title))
            open(path + ".musicxml", "w").write("<xml/>")
        def fake_pdf(path, wide=False):
            pdf_calls.append(dict(path=os.path.basename(path), wide=wide))
            open(path + ".pdf", "wb").write(b"%PDF")
        with tempfile.TemporaryDirectory() as d, mock.patch.object(se, "_build_score_xml", side_effect=fake_xml), mock.patch.object(se, "_pdf_from_xml", side_effect=fake_pdf):
            files = se.render_score_json(sj, d)
            self.assertIn("duet_pdf", files); self.assertIn("duet_xml", files); self.assertIn("duet_midi", files)
            self.assertNotIn("satb_pdf", files); self.assertNotIn("satb_xml", files)
            for k in ("melody_pdf", "melody_xml", "chord_sheet_pdf", "midi"):
                self.assertIn(k, files)                                  # 기존 키 100% 유지
            duet_call = [c for c in calls if c["path"] == "duet"][0]
            self.assertEqual(duet_call["title"], "시험곡 (2부 · S+A)")
            self.assertEqual(len(duet_call["parts"]), 2)
            self.assertEqual([p.id for p in duet_call["parts"]], ["S", "A"])
            self.assertTrue([c for c in pdf_calls if c["path"] == "duet"][0]["wide"])
            data = open(files["duet_midi"], "rb").read()
            self.assertEqual(data[:4], b"MThd")
            self.assertEqual(int.from_bytes(data[10:12], "big"), 5)     # tempo + melody + chords + S + A
            self.assertIn(b"Soprano", data); self.assertIn(b"Alto", data)
            self.assertNotIn(b"Tenor", data); self.assertNotIn(b"Bass", data)
            # duet 이 없는 기존 악보는 예전과 똑같다
            files2 = se.render_score_json(dict(sj, duet=None, duet_report=None), d)
            self.assertNotIn("duet_pdf", files2); self.assertNotIn("duet_midi", files2)

    def test_duet_practice_files(self):
        def shifted(bars, delta):
            return [_bar([dict(ev, midi=ev["midi"] + delta, step=_nm(ev["midi"] + delta)[0], alter=_nm(ev["midi"] + delta)[1], octave=_nm(ev["midi"] + delta)[2]) if not ev.get("rest") else ev for ev in b["events"]], b["chords"]) for b in bars]
        sj = _sample_score(satb=False)
        sj["duet"] = dict(S=sj["bars"], A=shifted(sj["bars"], -4))
        with tempfile.TemporaryDirectory() as d:
            out = se.make_duet_practice_mp3s(None, sj, d)
            self.assertEqual(set(out), {"duet_S_focus_mp3", "duet_S_minus_mp3", "duet_A_focus_mp3", "duet_A_minus_mp3"})
            for k, p in out.items():
                self.assertTrue(os.path.getsize(p) > 2000, k)
                self.assertTrue(os.path.basename(p).startswith("duet_"), k)
            s_focus = subprocess.run(["ffmpeg", "-v", "error", "-i", out["duet_S_focus_mp3"], "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], capture_output=True).stdout
            s_minus = subprocess.run(["ffmpeg", "-v", "error", "-i", out["duet_S_minus_mp3"], "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], capture_output=True).stdout
            a_focus = subprocess.run(["ffmpeg", "-v", "error", "-i", out["duet_A_focus_mp3"], "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], capture_output=True).stdout
            x = np.frombuffer(s_focus, "f4"); y = np.frombuffer(s_minus, "f4"); z = np.frombuffer(a_focus, "f4")
            self.assertNotAlmostEqual(float(np.abs(x).mean()), float(np.abs(y).mean()), places=4)
            self.assertLess(abs(float(np.corrcoef(x, z)[0, 1])), 0.999)

    def test_transcribe_signature_duet_default_false(self):
        import inspect
        sig = inspect.signature(se.transcribe)
        self.assertIn("duet", sig.parameters)
        self.assertIs(sig.parameters["duet"].default, False)
        self.assertIs(sig.parameters["satb"].default, False)
        # source: satb·duet 어느 쪽만 켜도 성부 파이프라인이 돌고, 반환 키는 조건부다
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "score_engine.py"), encoding="utf8").read()
        self.assertIn("if satb or duet:", src)
        self.assertIn('files.update(duet_pdf=p + ".pdf", duet_xml=p + ".musicxml")', src)
        self.assertIn('files.update(make_duet_practice_mp3s(duet_notes, sj, out_dir))', src)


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


class ReviewFixes20261230Test(unittest.TestCase):
    """2026-12-30 외부 리뷰 버그 수정 회귀 시험 — 플랫 반음 보존(288건)·검산 MP3 누락/길이·수정본 파트 연습 MP3."""

    STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}

    def _midi_of_event(self, ev):
        return (int(ev["octave"]) + 1) * 12 + self.STEP[ev["step"]] + int(ev.get("alter", 0))

    def test_flat_accidental_roundtrip_288_keys_and_pitch_classes(self):
        """장조 12개·단조 12개 × 반음 12개 = 288건: 저장(score_json) ↔ MusicXML 변환에서 음높이·임시표가 그대로다."""
        try:
            from music21 import note as m21note, clef
        except Exception:
            self.skipTest("music21 없음")
        checked = 0; flats = 0
        for minor in (False, True):
            for tonic in range(12):
                g = se.Song(beats=4, tonic=tonic, minor=minor, bpm=100)
                for pc in range(12):
                    p = 60 + pc                                # C4 ~ B4
                    notes = [dict(c="가", we=False, n=[(0, 4, p)])]
                    bars = se._events_for(notes, 0, 1, g, {})
                    ev = bars[0]["events"][0]
                    self.assertFalse(ev["rest"])
                    self.assertEqual(self._midi_of_event(ev), p, (minor, tonic, pc, ev))
                    if ev.get("alter", 0) < 0: flats += 1
                    sj = dict(v=1, title="t", bpm=100, beats=4, key="C", fifths=g.fifths, bars=bars, satb=None)
                    part = se._part_from_json(sj["bars"], dict(bpm=100, beats=4, fifths=g.fifths), clef.TrebleClef(), "", "노래", True, True)
                    ns = [n for n in part.recurse().notes if isinstance(n, m21note.Note)]
                    self.assertEqual(len(ns), 1, (minor, tonic, pc))
                    self.assertEqual(int(ns[0].pitch.midi), p, (minor, tonic, pc, ev, str(ns[0].pitch)))
                    checked += 1
        self.assertEqual(checked, 288)                     # 장조 12 + 단조 12 = 24조 × 12반음
        self.assertGreater(flats, 0)                        # 플랫 표기가 실제로 포함된다

    def test_kpop_bar11_tenor_flat_roundtrip(self):
        """실패 샘플 재현: F장조(플랫 1개) 11번째 마디 테너 솔♭3(MIDI 54)이 저장 뒤 솔3(55)으로 올라가지 않는다."""
        try:
            from music21 import note as m21note, clef, converter
        except Exception:
            self.skipTest("music21 없음")
        g = se.Song(beats=4, tonic=5, minor=False, bpm=100)   # F장조(fifths=-1)
        self.assertEqual(g.fifths, -1)
        p = 54                                              # G♭3 = MIDI 54
        notes = [dict(c="솔", we=False, n=[(0, 4, p)])]
        bars = se._events_for(notes, 0, 1, g, {})
        ev = bars[0]["events"][0]
        self.assertEqual((ev["step"], ev["alter"], ev["octave"], ev["midi"]), ("G", -1, 3, 54))
        sj = dict(v=1, title="t", bpm=100, beats=4, key="F", fifths=-1, bars=bars, satb=None)
        part = se._part_from_json(sj["bars"], dict(bpm=100, beats=4, fifths=-1), clef.TrebleClef(), "", "노래", True, True)
        ns = [n for n in part.recurse().notes if isinstance(n, m21note.Note)]
        self.assertEqual(int(ns[0].pitch.midi), 54)
        self.assertIsNotNone(ns[0].pitch.accidental)
        self.assertEqual(ns[0].pitch.accidental.alter, -1)
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "melody.musicxml")
            part.write("musicxml", fp=path)
            parsed = converter.parse(path)
            ps = [n for n in parsed.recurse().notes if isinstance(n, m21note.Note)]
            self.assertEqual(len(ps), 1)
            self.assertEqual(int(ps[0].pitch.midi), 54)     # MusicXML 에 내림표가 그대로 남는다
            self.assertEqual(ps[0].pitch.accidental.alter, -1)
        # 2차 저장(score_json 재변환)도 54 유지
        ev2 = bars[0]["events"][0]
        self.assertEqual(self._midi_of_event(ev2), 54)

    def _decode(self, path):
        p = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], capture_output=True)
        return np.frombuffer(p.stdout, "f4").reshape(-1, 2)

    def _long_score(self, nbars, bpm, fifths=0):
        bars = []
        for i in range(nbars):
            ev = [_note(60 + (i % 5) * 2, k * 4, 4, "가" if k == 0 else None, fifths=fifths) for k in range(4)]
            bars.append(_bar(ev, [dict(beat=0, symbol="C")]))
        return dict(v=1, title="t", bpm=bpm, beats=4, key="C", fifths=fifths, bars=bars, satb=None)

    def test_verify_mp3_negative_offset_ballad_present_and_exact_length(self):
        """발라드 샘플: 악보 첫 마디가 원곡보다 앞(offset 음수)이어도 검산 MP3가 빠지지 않고 원곡 길이(22.00초)와 같다."""
        sr = 44100; sec = 22.0
        t = np.arange(int(sr * sec)) / sr
        voc = (0.28 * np.sin(2 * np.pi * 220 * t) + 0.1 * np.sin(2 * np.pi * 660 * t)).astype("f4")
        sj = self._long_score(14, 120)                       # 14마디 × 2.0초 = 28초(원곡 22초보다 길다)
        with tempfile.TemporaryDirectory() as d:
            p = se.make_verify_mp3(voc, sj, -0.8, 15 / 120, os.path.join(d, "verify.mp3"))
            self.assertTrue(os.path.getsize(p) > 2000)
            y = self._decode(p)
            self.assertAlmostEqual(len(y) / sr, sec, delta=0.08)   # 원곡 길이에 맞춰 끝을 자른다
            self.assertGreater(float(np.abs(y[:, 0]).mean()), 0.001)
            self.assertGreater(float(np.abs(y[:, 1]).mean()), 0.01)
            # offset 음수(-0.8초)여도 원곡 시작 직후부터 피아노가 들린다(앞부분 잘림)
            self.assertGreater(float(np.sqrt((y[int(0.05 * sr):int(0.3 * sr), 0].astype("f8") ** 2).mean())), 0.005)

    def test_verify_mp3_kpop_trimmed_to_original_length(self):
        """K팝 샘플: 12마디(28.8초) 악보여도 검산 MP3는 원곡 22.00초(23.60초 아님)에 맞춘다."""
        sr = 44100; sec = 22.0
        t = np.arange(int(sr * sec)) / sr
        voc = (0.3 * np.sin(2 * np.pi * 330 * t)).astype("f4")
        sj = self._long_score(12, 90)                        # 12마디 × 2.667초 = 32초
        with tempfile.TemporaryDirectory() as d:
            p = se.make_verify_mp3(voc, sj, 0.25, 15 / 90, os.path.join(d, "verify.mp3"))
            y = self._decode(p)
            self.assertAlmostEqual(len(y) / sr, sec, delta=0.08)
            self.assertEqual(y.shape[1], 2)

    def test_synth_melody_always_returns_exact_length(self):
        sj = self._long_score(3, 60)
        for off in (-1.5, -0.01, 0.0, 0.3, 5.0, 30.0):
            y = se.synth_melody(sj, 4410, 44100, offset=off, u=15 / 60)
            self.assertEqual(len(y), 4410, off)
            self.assertEqual(y.dtype, np.float32)

    def test_render_score_json_regenerates_practice_mp3s_from_revised_score(self):
        """편집 저장(render)이 파트 연습 MP3 12종(SATB 8 + duet 4)을 수정본 악보로 다시 만든다."""
        from unittest import mock
        sj = _sample_score(satb=False, nbars=2)
        def shifted(bars, delta):
            return [_bar([dict(ev, midi=ev["midi"] + delta, step=_nm(ev["midi"] + delta)[0], alter=_nm(ev["midi"] + delta)[1], octave=_nm(ev["midi"] + delta)[2]) if not ev.get("rest") else ev for ev in b["events"]], b["chords"]) for b in bars]
        sj["satb"] = dict(S=sj["bars"], A=shifted(sj["bars"], -4), T=shifted(sj["bars"], -9), B=shifted(sj["bars"], -16))
        sj["duet"] = dict(S=sj["bars"], A=shifted(sj["bars"], -4))
        def fake_save(parts, path, title, wide=False):
            open(path + ".musicxml", "w").write("<xml/>"); open(path + ".pdf", "wb").write(b"%PDF")
        def fake_pdf(path, wide=False):
            open(path + ".pdf", "wb").write(b"%PDF")
        with tempfile.TemporaryDirectory() as d, mock.patch.object(se, "_save", side_effect=fake_save), mock.patch.object(se, "_pdf_from_xml", side_effect=fake_pdf):
            files = se.render_score_json(sj, d)
            need = [f"satb_{v}_{m}_mp3" for v in "SATB" for m in ("focus", "minus")] + [f"duet_{v}_{m}_mp3" for v in "SA" for m in ("focus", "minus")]
            for k in need:
                self.assertIn(k, files, k)
                self.assertTrue(os.path.getsize(files[k]) > 2000, k)
            before = open(files["satb_T_focus_mp3"], "rb").read()
            before_s = open(files["satb_S_focus_mp3"], "rb").read()
            # 테너만 반음 올린 수정본 → 테너 연습 음원은 달라지고, 소프라노 강조 음원도 전체 합이 달라진다
            sj2 = copy.deepcopy(sj)
            sj2["satb"]["T"] = shifted(sj["satb"]["T"], 2)
            files2 = se.render_score_json(sj2, d)
            after = open(files2["satb_T_focus_mp3"], "rb").read()
            self.assertNotEqual(before, after)
            # 같은 악보를 다시 그리면 같은 결과(결정적)
            files3 = se.render_score_json(sj, d)
            self.assertEqual(before, open(files3["satb_T_focus_mp3"], "rb").read())
            # duet/ satb 가 없는 악보에는 연습 음원을 만들지 않는다
            files4 = se.render_score_json(dict(sj, satb=None, duet=None), d)
            self.assertFalse(any(k.startswith("satb_") or k.startswith("duet_") for k in files4))


class LyricsImportTest(unittest.TestCase):
    """2026-12-30 — 전체 가사 가져오기(전곡 ASR) 엔진 함수."""

    def test_asr_timed_lines_splits_by_gap_and_word_spaces(self):
        inv_map = {1: "▁어", 2: "둠", 3: "이", 4: "▁앞", 5: "을", 6: "▁보", 7: "여"}
        G = np.zeros((40, 8), "f4")
        for t, k in enumerate([1, 1, 2, 3, 3, 4, 5, 5]): G[t, k] = 1.0       # "어둠이 앞을"
        for t, k in zip(range(30, 34), [6, 6, 7, 7]): G[t, k] = 1.0           # 1.32초 침묵 뒤 "보여"
        class FakeAl: inv = inv_map
        lines = se._asr_timed_lines(FakeAl(), G)
        self.assertEqual([l["text"] for l in lines], ["어둠이 앞을", "보여"])
        self.assertAlmostEqual(lines[0]["start"], 0.0, places=2)
        self.assertAlmostEqual(lines[0]["end"], 8 * 0.06, places=2)
        self.assertAlmostEqual(lines[1]["start"], 30 * 0.06, places=2)
        self.assertEqual(se._asr_timed_lines(FakeAl(), np.zeros((0, 8), "f4")), [])

    def test_asr_timed_lines_standalone_word_marker_token(self):
        # 단독 '▁' 토큰이 나와도 다음 글자가 새 단어로 띄어쓰기된다(작은종을작은 -> 작은 종을 작은)
        inv_map = {1: "▁작은", 2: "종", 3: "을", 4: "▁", 5: "작은"}
        G = np.zeros((8, 6), "f4")
        for t, k in enumerate([1, 1, 2, 3, 4, 4, 5, 5]): G[t, k] = 1.0
        class FakeAl: inv = inv_map
        lines = se._asr_timed_lines(FakeAl(), G)
        self.assertEqual([l["text"] for l in lines], ["작은종을 작은"])

    def test_lyrics_from_audio_with_mocked_models(self):
        from unittest import mock
        class FakeAl:
            inv = {1: "▁가", 2: "나", 3: "▁다"}
            def song(self, x):
                G = np.zeros((12, 4), "f4")
                for t, k in zip(range(4), [1, 2, 2, 3]): G[t, k] = 1.0
                return G
        vocal = np.zeros(44100 * 3, "f4")
        with mock.patch.object(se, "load_audio", return_value=np.zeros((2, 44100 * 3), "f4")), \
             mock.patch.object(se, "separate", return_value=(vocal, vocal)), \
             mock.patch.object(se, "Aligner", return_value=FakeAl()):
            res = se.lyrics_from_audio("x.wav")
        self.assertEqual(res["method"], "asr")
        self.assertEqual(res["engine"], "sensevoice")
        self.assertEqual(res["text"], "가나 다")
        self.assertEqual(len(res["lines"]), 1)
        self.assertEqual(res["lines"][0]["start"], 0.0)

    def test_lyrics_from_audio_no_text_raises_score_error(self):
        from unittest import mock
        class EmptyAl:
            inv = {}
            def song(self, x): return np.zeros((5, 4), "f4")
        vocal = np.zeros(44100 * 3, "f4")
        with mock.patch.object(se, "load_audio", return_value=np.zeros((2, 44100 * 3), "f4")), \
             mock.patch.object(se, "separate", return_value=(vocal, vocal)), \
             mock.patch.object(se, "Aligner", return_value=EmptyAl()):
            with self.assertRaises(se.ScoreError) as cm:
                se.lyrics_from_audio("x.wav")
        self.assertEqual(cm.exception.code, "no_lyrics")

    def test_modal_app_has_lyrics_import_job_and_endpoint(self):
        src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "modal_app.py"), encoding="utf8").read()
        for s in ("def lyrics_import_job", "async def lyrics_import", "LYRICS_JOBS", "op == \"submit\"", "op == \"result\"", "lyrics_from_audio"):
            self.assertIn(s, src)
        # 클로드 필수 1: 완료 기록에도 track·owner 를 남기고, 재사용 조건에도 소유 확인을 건다
        self.assertIn('\"track\": job.get(\"track\"), \"owner\": job.get(\"owner\")', src)
        self.assertIn('\"track\": track, \"owner\": user})', src)
        self.assertIn('def _owned(st):', src)
        self.assertIn('if _owned(st) and (st.get(\"result\") or {}).get(\"ok\")', src)
        self.assertIn('if _owned(st) and st.get(\"pending\") and (time.time() - float(st.get(\"at\") or 0)) < 1500', src)
        self.assertIn('"at": time.time()', src)


class AltoSmartUnisonTest(unittest.TestCase):
    """① 알토 스마트 유니즌 (2027-01-01) — 저음 악구는 소프라노 유니즌, 안정 악구는 화음 복귀 (4부·2부 공통)."""

    def _g(self, tonic=0, minor=False, bpm=100):
        g = se.Song(beats=4, tonic=tonic, minor=minor, bpm=bpm); g.chords = {}
        return g

    def _notes(self, seq):
        # seq: [(start, dur, pitch), ...] → (start, end, pitch) 음표 사전
        return [dict(c="가", n=[(a, a + d, p)]) for a, d, p in seq]

    def _bar_notes(self, bars, start_bar=0):
        out = []; B = 16
        for bi, ps in enumerate(bars):
            n = len(ps)
            if not n: continue
            bounds = [round(i * B / n) for i in range(n + 1)]; base = (start_bar + bi) * B
            for i, p in enumerate(ps): out.append(dict(c="가", n=[(base + bounds[i], base + bounds[i + 1], int(p))]))
        return out

    def test_low_phrase_uses_soprano_unison_and_returns_to_harmony(self):
        # 2마디 저음 악구(쉼표 4칸 뒤 새 악구) → 소프라노 유니즌, 다음 2마디 안정 악구 → 기존 화음 그대로 복귀
        g = self._g()
        S = self._notes([(0,4,59),(4,4,61),(8,4,59),(12,4,62),(16,4,59),(20,4,61),(24,4,59),
                         (32,4,66),(36,4,67),(40,4,69),(44,4,71),(48,4,66),(52,4,67),(56,4,69),(60,4,71)])
        A = self._notes([(0,4,57),(4,4,56),(8,4,58),(12,4,57),(16,4,56),(20,4,58),(24,4,57),
                         (32,4,62),(36,4,63),(40,4,64),(44,4,65),(48,4,62),(52,4,63),(56,4,64),(60,4,65)])
        CH = {i: (0, False) for i in range(16)}
        A0 = [[tuple(x) for x in o["n"]] for o in A]
        res = se.apply_alto_smart_unison(S, A, g, 0, 4, CH=CH); A2, info = res["A"], res["info"]
        self.assertEqual(info["phrases"], 1)
        self.assertEqual(info["ranges"], [[1, 2]])
        self.assertEqual(info["notes"], 7)                      # 저음 악구의 소프라노 음 수
        self.assertGreater(info["before_low_notes"], 0)
        gS = se._voice_grid(S, 0, 64); gA = se._voice_grid(A, 0, 64); gN = se._voice_grid(A2, 0, 64)
        for t in range(28): self.assertEqual(gN[t], gS[t], t)    # 저음 악구 = 소프라노 유니즌
        for t in range(28, 64): self.assertEqual(gN[t], gA[t], t)  # 안정 악구 = 기존 화음 그대로(복귀)
        self.assertEqual([[tuple(x) for x in o["n"]] for o in A], A0)   # 원본 A 는 그대로
        self.assertEqual(info["after_issues"]["cross"], 0)
        self.assertEqual(info["after_issues"]["range"], 0)

    def test_single_low_note_passing_does_not_trigger_unison(self):
        # 악구 대부분이 안정 음역이면 한 음 스침(56 한 음)만으로는 유니즌으로 바꾸지 않는다
        g = self._g()
        S = self._notes([(0,4,66),(4,4,67),(8,4,69),(12,2,57),(14,2,71),(16,4,66),(20,4,67),(24,4,69),(28,4,71)])
        A = self._notes([(0,4,62),(4,4,63),(8,4,64),(12,2,56),(14,2,65),(16,4,62),(20,4,63),(24,4,64),(28,4,65)])
        res = se.apply_alto_smart_unison(S, A, g, 0, 2, CH={i: (0, False) for i in range(8)}); A2, info = res["A"], res["info"]
        self.assertEqual(info["phrases"], 0)
        self.assertIs(A2, A)

    def test_stable_high_song_keeps_all_harmony(self):
        # 전 구간 안정적인 고음 곡 → 유니즌 0곳, 기존 화성 100% 보존
        g = self._g()
        S = self._notes([(i * 4, 4, 66 + [0, 2, 4, 5, 7, 5, 4, 2][i % 8]) for i in range(16)])
        A = self._notes([(i * 4, 4, 62 + [0, 2, 4, 5, 7, 5, 4, 2][i % 8]) for i in range(16)])
        res = se.apply_alto_smart_unison(S, A, g, 0, 4, CH={i: (0, False) for i in range(16)}); A2, info = res["A"], res["info"]
        self.assertEqual(info["phrases"], 0)
        self.assertIs(A2, A)
        self.assertEqual(info["after_issues"], None)

    def test_short_phrase_inherits_previous_state_with_hysteresis(self):
        # 저음 악구1(유니즌) → 4칸짜리 짧은 저음 악구2(직전 상태 유지: 유니즌) → 안정 악구3(화음 복귀)
        g = self._g()
        S = self._notes([(0,4,59),(4,4,61),(8,4,59),(12,4,62),(16,4,59),(20,4,61),(24,4,59),
                         (36,4,59),
                         (48,4,66),(52,4,67),(56,4,69),(60,4,71)])
        A = self._notes([(0,4,56),(4,4,56),(8,4,56),(12,4,56),(16,4,56),(20,4,56),(24,4,56),
                         (36,4,56),
                         (48,4,63),(52,4,64),(56,4,65),(60,4,65)])
        res = se.apply_alto_smart_unison(S, A, g, 0, 4, CH={i: (0, False) for i in range(16)}); A2, info = res["A"], res["info"]
        self.assertEqual(info["ranges"], [[1, 2], [3, 3]])
        self.assertEqual(info["notes"], 8)
        gS = se._voice_grid(S, 0, 64); gA = se._voice_grid(A, 0, 64); gN = se._voice_grid(A2, 0, 64)
        for t in list(range(28)) + [36, 37, 38, 39]: self.assertEqual(gN[t], gS[t], t)
        for t in range(48, 64): self.assertEqual(gN[t], gA[t], t)

    JUUI_V = [[47,49],[51,51,51],[51,52,51,49,49,47,47],[47,49,49,51],[51,49,51,54],[54,56,56,56,56,56,54],[56,54,54,47],[51,54,54],[49,54,54],[54,56,56,56,59],[61,59,59],[54,54,51,51],[51,49,51],[51,51,52,52,51,51],[52,51,49,49,47,47,47,49],[49]]
    JUUI_C = [[59,61],[63,61,63,63,61,63],[64,63,61,61,59],[63,63,63],[61,63],[63,64,63,64,64,63,63],[63,64,63,61,61,61,61],[61],[64,66],[68,59,59,59,59,59,59],[70,70,70,68,66],[66],[61,63],[64,63,64,64,64,63],[63,64,64,56,56,66,66],[66],[59,63],[63,64,64,64,64,63],[63,61,59,59,63,63],[63,61],[59,61],[61,63,63,75,75,63],[63,61,61,59,61,61],[61],[63,66,66],[68,59,59,59,59,59,59],[59,61,63,61,58,59,59],[61,63,66,63,66,63,66,66],[68],[63,66],[66,66,66,66,66,59,59,59],[59,61,61,61,61,66,66],[66,66,66,59,59],[61,61,59,59,63],[61,61,63,61,63,63,63],[63,61,63,61,61,59,59,59],[63,61,63,61,63],[64,63,63,61,61,63,63,66],[66,66,66,66,66,59,59,59]]

    def test_build_harmony_voices_satb_and_duet_apply_and_keep_tenor_bass(self):
        # 실제 「주의 능력으로 (2)」 앞 55마디(1절 저음 16마디 + 후렴 39마디) 음높이 분포 — 4부·2부 모두 같은 규칙으로 작동
        g = self._g(tonic=11, bpm=142)
        S_raw = self._bar_notes(self.JUUI_V + self.JUUI_C, 0); nb = 55
        hv = se.build_harmony_voices(g, S_raw, 0, nb, satb=True)
        un = hv["alto_unison"]
        self.assertGreaterEqual(un["phrases"], 1)
        self.assertEqual(hv["satb_report"]["alto_unison"]["phrases"], un["phrases"])
        self.assertTrue(any("알토를 소프라노와 유니즌으로 배치했습니다" in w for w in hv["warnings"]))
        gS = se._voice_grid(hv["S"], 0, nb * 16); gA = se._voice_grid(hv["A"], 0, nb * 16)
        for b0_, b1_ in un["ranges"]:
            for t in range((b0_ - 1) * 16, b1_ * 16):
                if gS[t] is not None: self.assertEqual(gA[t], gS[t], (b0_, b1_, t))
        self.assertEqual(un["after_issues"]["cross"], 0)
        self.assertEqual(un["after_issues"]["range"], 0)
        # 테너·베이스는 유니즌 적용 전 화성 배치와 100% 동일(건드리지 않는다)
        g2 = self._g(tonic=11, bpm=142); S2 = [dict(o, n=list(o["n"])) for o in S_raw]
        se.normalize_melody_octave(S2, satb=True); g2.notes = S2
        (A0, T0, B0), CH = se.arrange_satb(g2, 0, nb); A1, T1, B1, _ = se.fix_satb_harmony(g2, A0, T0, B0, CH, 0, nb)
        self.assertEqual([t for o in hv["T"] for t in o["n"]], [t for o in T1 for t in o["n"]])
        self.assertEqual([t for o in hv["B"] for t in o["n"]], [t for o in B1 for t in o["n"]])
        # 2부(S+A) 단독도 같은 규칙으로 유니즌 전환
        hv2 = se.build_harmony_voices(g, S_raw, 0, nb, satb=False, duet=True)
        un2 = hv2["alto_unison"]
        self.assertGreaterEqual(un2["phrases"], 1)
        self.assertEqual(hv2["duet_report"]["alto_unison"]["phrases"], un2["phrases"])
        ap2 = [p for o in hv2["A"] for _, _, p in o["n"]]          # 2부 보고의 알토 통계는 유니즌 반영 뒤 값
        self.assertEqual(hv2["duet_report"]["alto_median"], round(float(np.median(ap2)), 1))
        self.assertEqual(hv2["duet_report"]["alto_range"], [int(min(ap2)), int(max(ap2))])
        self.assertIn("alto_median_before_unison", hv2["duet_report"])
        gS2 = se._voice_grid(hv2["S"], 0, nb * 16); gA2 = se._voice_grid(hv2["A"], 0, nb * 16)
        for b0_, b1_ in un2["ranges"]:
            for t in range((b0_ - 1) * 16, b1_ * 16):
                if gS2[t] is not None: self.assertEqual(gA2[t], gS2[t], (b0_, b1_, t))


class SoloLowSectionTest(unittest.TestCase):
    """② 솔로 멜로디 저음 구간 +1옥타브 보정 (2027-01-01) — 전체 이조에 안 걸린 곡의 저음 악구/절만 보수적으로."""

    V = AltoSmartUnisonTest.JUUI_V
    C = AltoSmartUnisonTest.JUUI_C

    def _notes_from_bars(self, bar_pitches, start_bar=0):
        notes = []; B = 16
        for bi, ps in enumerate(bar_pitches):
            n = len(ps)
            if not n: continue
            bounds = [round(i * B / n) for i in range(n + 1)]; base = (start_bar + bi) * B
            for i, p in enumerate(ps): notes.append(dict(c="가", n=[(base + bounds[i], base + bounds[i + 1], int(p))]))
        return notes

    def test_juui_chapter1_lifted_chorus_kept(self):
        # 「주의 능력으로 (2)」 실제 분포 — 1절(1~16마디) B2~C#4(47~61), 후렴(17~55마디) B4~D#5(71~75 중심, 중앙값 63), 전체 중앙값 61(C#4)
        notes = self._notes_from_bars(self.V) + self._notes_from_bars(self.C, 16)
        before = [t for o in notes for t in o["n"]]
        self.assertEqual(len(before), 251)
        self.assertEqual(float(np.median([p for _, _, p in before])), 61.0)   # 전체 이조 조건(<=60)에서 딱 1반음 위 — 기존 코드가 놓치던 곡
        info = se.normalize_melody_octave(notes, satb=False)
        after = [t for o in notes for t in o["n"]]
        self.assertEqual(info["octaves"], 0)                 # 전체 곡 이조는 아니다
        self.assertEqual(info["section_notes"], 67)          # 1절 67음만
        self.assertEqual(info["before_median"], 61.0)
        self.assertEqual(info["after_median"], 63.0)
        self.assertEqual(info["warnings"], ["저음 악구(절)의 주선율 67음을 높은음자리표 가독성에 맞게 +1옥타브 올렸습니다."])
        self.assertEqual([p for _, _, p in after[:67]], [p + 12 for _, _, p in before[:67]])   # 1~16마디 +12 → B3~C#5(59~73)
        self.assertEqual(after[67:], before[67:])                                               # 17~55마디 후렴은 그대로
        v = [p for a, e, p in after if a < 16 * 16]
        self.assertEqual((min(v), max(v)), (59, 73))
        self.assertEqual(min(p for _, _, p in after), 56)        # 후렴의 낮은 음(56/58)도 건드리지 않는다
        self.assertEqual(max(p for _, _, p in after), 75)

    def test_verse_not_broken_by_short_island(self):
        # 1절 중간(10~11마디)의 B3·C#4 몇 음만 낮게 남아 G#4→B3→F#4 로 끊기던 문제 — 앞뒤와 함께 올린다
        seq = [(0, 54), (4, 56), (8, 56), (12, 56), (16, 54), (20, 54), (24, 51), (28, 51),
               (32, 56), (36, 59), (40, 61), (44, 59), (48, 59), (56, 59), (68, 54), (72, 54), (76, 51), (80, 51), (88, 49), (92, 51)]
        chorus = [(128 + i * 4, p) for i, p in enumerate([63, 64, 66, 63, 61, 63, 64, 66] * 6)]
        notes = [dict(c="가", n=[(a, a + 4, p)]) for a, p in seq + chorus]
        se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(ps[:len(seq)], [p + 12 for _, p in seq])      # 절 전체가 한 덩어리로 +12
        self.assertEqual(ps[len(seq):], [p for _, p in chorus])        # 후렴은 그대로

    def test_smooth_octave_lift_rules(self):
        f = lambda ps: [(i * 4, i * 4 + 4, i, 0, p) for i, p in enumerate(ps)]
        T, F = True, False
        self.assertEqual(se._smooth_octave_lift(f([54, 56, 59, 61, 54, 51]), [T, T, F, F, T, T]), [T] * 6)            # 끼인 음은 함께 올린다
        self.assertEqual(se._smooth_octave_lift(f([51, 51, 63, 66, 63, 51]), [T, T, F, F, F, T]), [T, T, F, F, F, T])  # 원래 높은 구간은 그대로
        self.assertEqual(se._smooth_octave_lift(f([61, 59, 57, 58, 59, 61]), [F, F, T, T, F, F]), [F] * 6)            # 혼자 튀는 올림은 되돌린다
        self.assertEqual(se._smooth_octave_lift(f([54, 56, 69, 54]), [T, T, F, T]), [T, T, F, T])                     # G5 를 넘으면 올리지 않는다

    def test_verse_chorus_boundary_moves_to_natural_leap(self):
        f = lambda ps: [(i * 4, i * 4 + 4, i, 0, p) for i, p in enumerate(ps)]
        T, F = True, False
        self.assertEqual(se._smooth_octave_lift(f([51, 49, 47, 49, 59, 61, 63, 61, 63]), [T, T, T, T, T, T, F, F, F]), [T] * 4 + [F] * 5)
        self.assertEqual(se._smooth_octave_lift(f([51, 49, 47, 49, 59, 61, 63, 61, 63]), [T, T, T, F, F, F, F, F, F]), [T] * 4 + [F] * 5)

    def test_geuname_solo_whole_lift_identical_to_56f4c22(self):
        # 04_그이름의_승리_mastered 음높이 분포(391음) — 기존 커밋 56f4c22 의 전체 +1옥타브 결과 그대로(저음 구간 보정은 돌지 않는다)
        cnt = {48: 4, 50: 12, 52: 19, 53: 8, 55: 26, 57: 21, 59: 27, 60: 91, 62: 89, 64: 53, 65: 17, 67: 23, 69: 1}
        pitches = [p for p in sorted(cnt) for _ in range(cnt[p])]
        notes = [dict(c="가", n=[(i * 4, i * 4 + 4, p)]) for i, p in enumerate(pitches)]
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["octaves"], 1)
        self.assertEqual((info["section_notes"], info["outlier_notes"]), (0, 0))
        self.assertEqual(info["warnings"], [se.SOLO_OCTAVE_WARNING])
        self.assertEqual(ps, [p + 12 for p in pitches])

    def test_female_mid_with_single_low_note_unchanged(self):
        # 여성/중음 곡(이미 오선 안) + 한 음 스침 — 변경 0 (회귀 방지)
        pitches = [64, 66, 67, 69, 71, 72, 74, 76, 74, 72, 71, 69, 67, 66, 64, 62,
                   64, 66, 67, 57, 71, 72, 74, 76, 74, 72, 71, 69, 67, 66, 64, 62]
        notes = [dict(c="가", n=[(i * 4, i * 4 + 4, p)]) for i, p in enumerate(pitches)]
        before = [t for o in notes for t in o["n"]]
        info = se.normalize_melody_octave(notes, satb=False)
        self.assertEqual(info["octaves"], 0)
        self.assertEqual(info["section_notes"], 0)
        self.assertEqual([t for o in notes for t in o["n"]], before)
        self.assertEqual(info["warnings"], [])

    def test_section_hysteresis_short_phrase_inherits_and_returns(self):
        # 저음 악구(0~32칸, 47~51) → +1옥타브; 4칸 짧은 저음 악구는 직전 상태 유지로 +1옥타브; 안정 악구(63~66) → 그대로
        notes = []
        for a, p in ((0, 47), (8, 49), (16, 51), (24, 51)): notes.append(dict(c="가", n=[(a, a + 8, p)]))
        notes.append(dict(c="가", n=[(36, 40, 51)]))                      # 짧은 악구 (반 마디 미만)
        for a, p in ((44, 63), (48, 66), (52, 64), (56, 66), (60, 63), (64, 66), (68, 64), (72, 66)): notes.append(dict(c="가", n=[(a, a + 4, p)]))
        info = se.normalize_melody_octave(notes, satb=False)
        ps = [p for o in notes for _, _, p in o["n"]]
        self.assertEqual(info["section_notes"], 5)            # 저음 4음 + 짧은 악구 1음
        self.assertEqual(ps, [59, 61, 63, 63, 63, 63, 66, 64, 66, 63, 66, 64, 66])
        self.assertEqual(info["warnings"], ["저음 악구(절)의 주선율 5음을 높은음자리표 가독성에 맞게 +1옥타브 올렸습니다."])

    def test_section_lift_skipped_when_high_peak_would_exceed_g5(self):
        # 고음부(72~79)가 있어 전체 이조·구간 이조 모두 G5(79)를 넘게 되면 올리지 않는다 (기존 고음 가드 회귀 0)
        pitches = [55, 57, 59, 59, 60] * 6 + [72, 74, 76, 77, 79]
        notes = [dict(c="가", n=[(i * 4, i * 4 + 4, p)]) for i, p in enumerate(pitches)]
        info = se.normalize_melody_octave(notes, satb=False)
        self.assertEqual(info["octaves"], 0)
        self.assertEqual(info["section_notes"], 0)
        self.assertEqual([p for o in notes for _, _, p in o["n"]], pitches)
        self.assertEqual(info["warnings"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
