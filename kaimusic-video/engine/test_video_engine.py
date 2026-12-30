"""kaimusic-video 엔진 로컬 단위·통합 시험 (ffmpeg 실렌더 포함).

실행:
  VIDEO_FONTS_DIR=/workspace/.work/fonts python3 -m unittest engine/test_video_engine.py -v
  (기본 폰트 경로 /fonts 가 없으면 VIDEO_FONTS_DIR 로 지정)
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import video_engine as ve  # noqa: E402
import backgrounds as bgmod  # noqa: E402


class AssTests(unittest.TestCase):
    def test_time_format(self):
        self.assertEqual(ve.fmt_ass_time(0), "0:00:00.00")
        self.assertEqual(ve.fmt_ass_time(12.3), "0:00:12.30")
        self.assertEqual(ve.fmt_ass_time(239.96), "0:03:59.96")

    def test_even_schedule(self):
        s = ve.even_schedule(4, 240.0)
        self.assertEqual(s[0], (0.0, 60.0))
        self.assertEqual(s[-1], (180.0, 240.0))

    def test_ass_bilingual(self):
        lines = [
            {"t": 1.0, "end": 5.0, "text": "첫 번째 가사 {괄호}", "text_en": "First line"},
            {"t": 5.0, "end": 9.0, "text": "두 번째 가사", "text_en": "Second line"},
        ]
        ass = ve.build_ass(lines, 10.0, "pretendard")
        self.assertIn("PlayResX: 1920", ass)
        self.assertIn("PlayResY: 1080", ass)
        self.assertIn("Style: Ko,Pretendard,62", ass)
        self.assertIn("Style: En,Pretendard,38", ass)
        self.assertIn("Dialogue: 0,0:00:01.00,0:00:05.00,Ko,,0,0,0,,{\\fad(300,300)}첫 번째 가사 ｛괄호｝", ass)
        self.assertIn("Dialogue: 1,0:00:01.00,0:00:05.00,En,,0,0,0,,{\\fad(300,300)}First line", ass)
        self.assertEqual(ass.count("Dialogue:"), 4)

    def test_ass_myeongjo_style(self):
        ass = ve.build_ass([{"t": 0, "end": 2, "text": "가", "text_en": "a"}], 5, "myeongjo")
        self.assertIn("Style: Ko,NanumMyeongjo,62", ass)

    def test_normalize_clamps(self):
        out = ve.normalize_lines([{"t": 99, "end": 99, "text": "끝", "text_en": ""}], 10.0)
        self.assertEqual(len(out), 1)
        self.assertLessEqual(out[0]["t"], 9.8)
        self.assertAlmostEqual(out[0]["end"], 10.0)
        self.assertEqual(ve.normalize_lines([{"t": 0, "text": "", "text_en": ""}], 10), [])


    def test_backslash_is_not_a_command(self):
        ass = ve.build_ass([{"t": 0, "end": 4, "text": "앞\\N뒤", "text_en": ""}], 10)
        self.assertIn("앞＼N뒤", ass)

    def test_long_line_without_spaces_is_wrapped(self):
        for text in ("가" * 60, "愛してる" * 15):
            rows, size = ve.fit_text(text, 62)
            self.assertEqual("".join(rows), text)
            self.assertLessEqual(len(rows), 2)
            self.assertTrue(all(ve._width(r) * size <= ve.W - 300 for r in rows))

    def test_korean_moves_up_for_two_english_rows(self):
        ass = ve.build_ass([{"t": 0, "end": 4, "text": "가사", "text_en": "word " * 32}], 10)
        self.assertIn(",Ko,,0,0,241,,", ass)

    def test_gradient_is_deterministic(self):
        with tempfile.TemporaryDirectory() as d:
            a, b = os.path.join(d, "a.png"), os.path.join(d, "b.png")
            ve.make_gradient_png("gradient2", a); ve.make_gradient_png("gradient2", b)
            self.assertEqual(ve._sha256_file(a), ve._sha256_file(b))

    def test_legacy_lead_offset_times(self):
        ass = ve.build_ass([{"t": 5.0, "end": 8.0, "text": "가사", "text_en": ""}, {"t": 8.0, "end": 12.0, "text": "다음", "text_en": ""}], 20.0, lead_sec=0.5)
        # 선행 표시 -0.5초: 5.00 → 4.50 에 뜨고 8.00 → 7.50 에 사라진다(다음 줄과 틈 없음)
        self.assertIn("Dialogue: 0,0:00:04.50,0:00:07.50,Ko", ass)
        self.assertIn("Dialogue: 0,0:00:07.50,0:00:11.50,Ko", ass)
        # 첫 줄이 0 에 가까우면 0 아래로 못 가게 잘린다
        ass0 = ve.build_ass([{"t": 0.2, "end": 3.0, "text": "처음", "text_en": ""}], 20.0, lead_sec=0.5)
        self.assertIn("Dialogue: 0,0:00:00.00,0:00:02.50,Ko", ass0)
        # lead 0 이면 예전 그대로
        ass_no = ve.build_ass([{"t": 5.0, "end": 8.0, "text": "가사", "text_en": ""}], 20.0)
        self.assertIn("Dialogue: 0,0:00:05.00,0:00:08.00,Ko", ass_no)

    def test_next_line_preview_style_and_layout(self):
        lines = [
            {"t": 1.0, "end": 4.0, "text": "첫 번째 줄", "text_en": ""},
            {"t": 4.0, "end": 7.0, "text": "두 번째 줄", "text_en": ""},
            {"t": 7.0, "end": 10.0, "text": "마지막 줄", "text_en": ""},
        ]
        ass = ve.build_ass(lines, 12.0, show_next=True)
        self.assertIn("Style: Next,Pretendard,40,&H59FFFFFF", ass)
        # 다음 줄 미리보기 2번(마지막 줄에는 없음), 현재 줄과 같은 시간대
        nxt = [l for l in ass.splitlines() if ",Next," in l]
        self.assertEqual(len(nxt), 2)
        self.assertEqual(nxt[0], "Dialogue: 0,0:00:01.00,0:00:04.00,Next,,0,0,112,,{\\fad(300,300)}두 번째 줄")
        self.assertEqual(nxt[1], "Dialogue: 0,0:00:04.00,0:00:07.00,Next,,0,0,112,,{\\fad(300,300)}마지막 줄")
        # 미리보기 있을 때: 미리보기(112) 아래 — 현재 줄은 그 위(112+46+12=170)
        ko = [l for l in ass.splitlines() if ",Ko," in l]
        self.assertEqual(ko[0], "Dialogue: 0,0:00:01.00,0:00:04.00,Ko,,0,0,170,,{\\fad(300,300)}첫 번째 줄")
        # 미리보기 끄면 예전 배치(현재 줄 margin 0 = 스타일 기본 195) 그대로
        ass_off = ve.build_ass(lines, 12.0, show_next=False)
        self.assertEqual(len([l for l in ass_off.splitlines() if ",Next," in l]), 0)
        self.assertIn("Dialogue: 0,0:00:01.00,0:00:04.00,Ko,,0,0,0,,", ass_off)

    def test_next_line_with_english_does_not_overlap(self):
        lines = [
            {"t": 1.0, "end": 4.0, "text": "첫 줄", "text_en": "First line"},
            {"t": 4.0, "end": 7.0, "text": "둘째 줄", "text_en": "Second line"},
        ]
        ass = ve.build_ass(lines, 10.0, show_next=True)
        # 영어(84) → 미리보기(84+46+12=142) → 현재 줄(142+58=200) 순으로 쌓인다
        self.assertIn(",En,,0,0,84,,", ass)
        self.assertIn(",Next,,0,0,142,,", ass)
        self.assertIn(",Ko,,0,0,200,,", ass)
        # 영어가 두 줄이면 미리보기·현재 줄이 46px 더 올라간다
        long_en = "word " * 32
        ass2 = ve.build_ass([
            {"t": 1.0, "end": 4.0, "text": "첫 줄", "text_en": long_en},
            {"t": 4.0, "end": 7.0, "text": "둘째 줄", "text_en": "short"},
        ], 10.0, show_next=True)
        self.assertIn(",Next,,0,0,188,,", ass2)
        self.assertIn(",Ko,,0,0,246,,", ass2)

    def test_single_row_truncates_long_next_line(self):
        s = ve.single_row("가" * 80, 40)
        self.assertTrue(s.endswith("…"))
        self.assertLessEqual(ve._width(s) * 40, ve.W - 300)
        self.assertEqual(ve.single_row("짧은 줄", 40), "짧은 줄")

    def test_youtube_text_limits(self):
        self.assertEqual(ve._yt_text("a<b>", max_chars=100), "a〈b〉")
        self.assertLessEqual(len(ve._yt_text("가" * 5000, max_bytes=5000).encode()), 5000)
        self.assertEqual(ve._yt_error(401, "youtubeSignupRequired"), "no_channel")
        self.assertEqual(ve._yt_error(400, "uploadLimitExceeded"), "upload_limit")

    def test_probe_duration_limit(self):
        # 경로 ③ 완성본: 5초 미만만 거절 · 위쪽 길이 제한 없음(500MB 이하)
        self.assertEqual(ve.probe_duration_error(4.9), "too_short")
        self.assertIsNone(ve.probe_duration_error(5.0))
        self.assertIsNone(ve.probe_duration_error(360.0))
        self.assertIsNone(ve.probe_duration_error(901.0))
        self.assertIsNone(ve.probe_duration_error(3601.0))


class RenderTests(unittest.TestCase):
    """짧은 30초 실곡(사인파)으로 ffmpeg 체인 전체를 실제로 돌린다."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="video-engine-test-")
        cls.audio = os.path.join(cls.tmp, "src.wav")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=30",
             "-ac", "2", "-c:a", "pcm_s24le", cls.audio], check=True,
        )
        cls.orig_download, cls.orig_put_file = ve.download, ve.put_file

    @classmethod
    def tearDownClass(cls):
        ve.download, ve.put_file = cls.orig_download, cls.orig_put_file
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def _patch_io(self, files, outs):
        def fake_download(url, dest, limit, timeout=300):
            src = files[url]
            shutil.copy(src, dest)
            return os.path.getsize(dest)
        def fake_put(url, path, ctype, timeout=600):
            shutil.copy(path, outs[url])
        ve.download, ve.put_file = fake_download, fake_put

    def test_render_gradient_and_probe(self):
        work = os.path.join(self.tmp, "work1"); os.makedirs(work, exist_ok=True)
        out_mp4 = os.path.join(self.tmp, "out.mp4"); out_thumb = os.path.join(self.tmp, "thumb.jpg")
        self._patch_io({"mem://audio": self.audio}, {"mem://mp4": out_mp4, "mem://thumb": out_thumb})
        lines = [
            {"t": 0.5, "end": 4.0, "text": "첫 번째 가사 줄입니다", "text_en": "This is the first lyric line"},
            {"t": 4.0, "end": 8.0, "text": "두 번째 가사 줄", "text_en": "Second lyric line"},
        ]
        job = {
            "job_id": "test", "title": "테스트", "duration_sec": 30.0, "lines": lines,
            "options": {"bg": "gradient2", "font": "pretendard", "watermark": True},
            "audio_url": "mem://audio", "upload_urls": {"mp4": "mem://mp4", "thumb": "mem://thumb"},
            "result_keys": {"mp4_key": "videos/test/video.mp4", "thumb_key": "videos/test/thumb.jpg"},
        }
        res = ve.render_video(job, work, log=lambda *a: None)
        self.assertEqual((res["width"], res["height"]), (1920, 1080))
        self.assertEqual(res["fps"], 30.0)
        self.assertTrue(res["has_audio"])
        self.assertEqual(res["audio_codec"], "aac")
        self.assertAlmostEqual(res["duration_sec"], 30.0, delta=0.5)
        self.assertTrue(os.path.exists(out_mp4) and os.path.getsize(out_mp4) > 100_000)
        self.assertTrue(os.path.exists(out_thumb))
        self.assertEqual(len(res["sha256"]), 64)
        # 새 기본값: 선행 표시 0.5초·다음 줄 미리보기 켜짐 · 옛 페이로드(sync_mode 없음)는 적힌 시각 그대로(manual)
        self.assertEqual(res["bg_id"], "gradient2")
        self.assertEqual(res["lead_sec"], 0.5)
        self.assertIs(res["show_next_line"], True)
        self.assertEqual(res["sync_source"], "manual")
        with open(os.path.join(work, "lyrics.ass"), encoding="utf-8") as f:
            ass_live = f.read()
        self.assertIn("Style: Next,Pretendard,40", ass_live)
        self.assertIn("Dialogue: 0,0:00:00.00,0:00:03.50,Ko", ass_live)   # 0.5초 선행
        # 결과물을 다시 '완성본'으로 검증(경로 ③) — 오디오·영상·길이 통과
        work2 = os.path.join(self.tmp, "work2"); os.makedirs(work2, exist_ok=True)
        self._patch_io({"mem://mp4": out_mp4}, {"mem://thumb2": os.path.join(self.tmp, "thumb2.jpg")})
        probe = ve.probe_upload("mem://mp4", work2, thumb_url="mem://thumb2", log=lambda *a: None)
        self.assertTrue(probe["ok"], probe)
        self.assertEqual(probe["width"], 1920)
        self.assertEqual(probe["height"], 1080)
        self.assertTrue(probe["has_audio"])

    def test_render_new_background_with_lead_next(self):
        """80종 중 새 배경 + 선행 0.8초 + 다음 줄 미리보기 — 실제 FFmpeg 렌더 체인."""
        work = os.path.join(self.tmp, "work_bg80"); os.makedirs(work, exist_ok=True)
        out_mp4 = os.path.join(self.tmp, "bg80.mp4"); out_thumb = os.path.join(self.tmp, "bg80.jpg")
        self._patch_io({"mem://audio": self.audio}, {"mem://mp4": out_mp4, "mem://thumb": out_thumb})
        lines = [
            {"t": 0.5, "end": 4.0, "text": "가을 단풍 첫 줄", "text_en": "First autumn line"},
            {"t": 4.0, "end": 8.0, "text": "둘째 줄입니다", "text_en": "Second line"},
            {"t": 8.0, "end": 12.0, "text": "마지막 줄", "text_en": "Last line"},
        ]
        job = {
            "job_id": "bg80", "title": "배경80", "duration_sec": 30.0, "lines": lines, "sync_mode": "lrc",
            "options": {"bg": "nature_autumn_maple", "font": "pretendard", "watermark": False, "lead_sec": 0.8, "show_next_line": True},
            "audio_url": "mem://audio", "upload_urls": {"mp4": "mem://mp4", "thumb": "mem://thumb"},
            "result_keys": {"mp4_key": "videos/t/video.mp4", "thumb_key": "videos/t/thumb.jpg"},
        }
        res = ve.render_video(job, work, log=lambda *a: None)
        self.assertEqual(res["bg"], "gradient")
        self.assertEqual(res["bg_id"], "nature_autumn_maple")
        self.assertEqual(res["sync_source"], "lrc")
        self.assertEqual(res["lead_sec"], 0.8)
        self.assertIs(res["show_next_line"], True)
        self.assertEqual(res["lines"], 3)
        self.assertEqual(res["english_lines"], 3)
        self.assertAlmostEqual(res["duration_sec"], 30.0, delta=0.6)
        self.assertGreater(os.path.getsize(out_mp4), 50_000)
        with open(os.path.join(work, "lyrics.ass"), encoding="utf-8") as f:
            ass = f.read()
        # 첫 줄 0.5 → 0.0(잘림), 끝 4.0-0.8=3.20 / 둘째 줄 3.20~7.20
        self.assertIn("Dialogue: 0,0:00:00.00,0:00:03.20,Ko", ass)
        self.assertIn("Dialogue: 0,0:00:03.20,0:00:07.20,Ko", ass)
        self.assertIn("Next,,0,0,", ass)
        self.assertIn("둘째 줄입니다", ass)

    def test_render_cover_bg_video(self):
        # 경로 ②: 짧은(2초) 배경 영상 → -stream_loop -1 로 30초 곡에 맞춰 반복·컷
        bg = os.path.join(self.tmp, "bg.mp4")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x1e293b:s=640x480:r=24:d=2",
             "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", bg], check=True,
        )
        cover = os.path.join(self.tmp, "cover.png")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x334455:s=800x600", "-frames:v", "1", cover],
            check=True,
        )
        cases = [
            ("bgvideo", "mem://bg", bg, "mem://audio"),
            ("cover", "mem://cover", cover, "mem://audio"),
        ]
        for name, url, src, audio_url in cases:
            work = os.path.join(self.tmp, "w_" + name); os.makedirs(work, exist_ok=True)
            out_mp4 = os.path.join(self.tmp, name + ".mp4"); out_thumb = os.path.join(self.tmp, name + ".jpg")
            files = {audio_url: self.audio, url: src}
            self._patch_io(files, {"mem://mp4": out_mp4, "mem://thumb": out_thumb})
            job = {
                "job_id": name, "title": name, "duration_sec": 30.0,
                "lines": [{"t": 0.5, "end": 4.0, "text": "가사", "text_en": "lyric"}],
                "options": {"bg": "gradient1", "font": "myeongjo", "watermark": False},
                "audio_url": audio_url, "upload_urls": {"mp4": "mem://mp4", "thumb": "mem://thumb"},
                "result_keys": {"mp4_key": "videos/x/video.mp4"},
                **({"bg_video_url": url} if name == "bgvideo" else {"cover_url": url}),
            }
            res = ve.render_video(job, work, log=lambda *a: None)
            self.assertEqual((res["width"], res["height"]), (1920, 1080), name)
            self.assertEqual(res["bg"], "video" if name == "bgvideo" else "cover")
            self.assertAlmostEqual(res["duration_sec"], 30.0, delta=0.6, msg=name)
            self.assertGreater(os.path.getsize(out_mp4), 50_000)

    def _probe(self, name, args):
        src = os.path.join(self.tmp, name)
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args, src], check=True)
        work = os.path.join(self.tmp, "p_" + name); os.makedirs(work, exist_ok=True)
        self._patch_io({"mem://s": src}, {"mem://t": os.path.join(self.tmp, name + ".jpg")})
        try:
            return ve.probe_upload("mem://s", work, thumb_url="mem://t", log=lambda *a: None)
        except ve.VideoError as e:
            return {"ok": False, "error": e.code}

    def test_probe_rejects_disguised_files(self):
        av = ["-f", "lavfi", "-i", "color=c=black:s=320x240:r=10:d=6", "-f", "lavfi", "-i", "sine=440:d=6",
              "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"]
        self.assertTrue(self._probe("real.mp4", av)["ok"])
        self.assertEqual(self._probe("avi.mp4", [*av, "-f", "avi"])["error"], "bad_file")
        self.assertEqual(self._probe("mkv.mp4", [*av, "-f", "matroska"])["error"], "bad_file")

    def test_probe_rejects_cover_art_only(self):
        art = os.path.join(self.tmp, "art.jpg")
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=600x600", "-frames:v", "1", art], check=True)
        res = self._probe("cover_only.mp4", ["-f", "lavfi", "-i", "sine=440:d=6", "-i", art, "-map", "0:a", "-map", "1:v",
                                             "-c:a", "aac", "-c:v", "copy", "-disposition:v", "attached_pic"])
        self.assertEqual(res["error"], "no_video")

    def test_probe_rejects_over_8k(self):
        # 8K fixture: x264 multi-thread frame buffers can exceed a 2GB data ulimit, so keep this fixture single-threaded.
        res = self._probe("huge.mp4", ["-f", "lavfi", "-i", "color=c=blue:s=8192x8192:r=1:d=6", "-f", "lavfi", "-i", "sine=440:d=6",
                                       "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac"])
        self.assertEqual(res["error"], "bad_video")

    def test_probe_rejects_silent_video(self):
        silent = os.path.join(self.tmp, "silent.mp4")
        subprocess.run(
            ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:r=10:d=6",
             "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", silent], check=True,
        )
        work = os.path.join(self.tmp, "work3"); os.makedirs(work, exist_ok=True)
        self._patch_io({"mem://silent": silent}, {})
        res = ve.probe_upload("mem://silent", work, log=lambda *a: None)
        self.assertFalse(res["ok"])
        self.assertEqual(res["error"], "no_audio")


class BackgroundTests(unittest.TestCase):
    """배경 80종(8 카테고리 × 10종) — 목록·고유성·TS 미러 일치·실제 PNG 렌더."""

    def test_80_backgrounds_valid(self):
        bgs = bgmod.BACKGROUNDS
        self.assertEqual(len(bgs), 80)
        self.assertEqual(len(set(bgs)), 80)
        self.assertEqual(len(bgmod.BACKGROUND_CATEGORIES), 8)
        for cid, label, emoji in bgmod.BACKGROUND_CATEGORIES:
            self.assertRegex(label, "[가-힣]", cid)
            self.assertTrue(emoji)
            self.assertEqual(len(bgmod.BACKGROUND_IDS_BY_CAT[cid]), 10, cid)
        names = set()
        for bid, spec in bgs.items():
            self.assertRegex(bid, r"^[a-z0-9_]+$")
            self.assertRegex(spec["name"], "[가-힣]")
            names.add(spec["name"])
            self.assertIn(spec["cat"], bgmod.CATEGORY_IDS)
            self.assertTrue(2 <= len(spec["colors"]) <= 4, bid)
            for c in spec["colors"]:
                self.assertRegex(c, r"^#[0-9a-fA-F]{6}$")
            self.assertTrue(0 <= spec["vignette"] <= 1)
            self.assertTrue(0 <= spec["scrim"] <= 1)
            self.assertIn(spec["motion"], bgmod.MOTIONS)
            for e in spec["effects"]:
                self.assertIn(e, bgmod.EFFECTS, f"{bid} {e}")
            for g in spec["glows"]:
                self.assertTrue(0 <= g["x"] <= 1 and 0 <= g["y"] <= 1 and 0 < g["r"] <= 1 and 0 <= g["a"] <= 1)
        self.assertEqual(len(names), 80)   # 이름도 고유
        # 예전 gradient1~4 하위 호환
        for legacy in ("gradient1", "gradient2", "gradient3", "gradient4"):
            self.assertIn(legacy, bgs)
        self.assertEqual(bgmod.normalize_bg_id("없는배경"), "gradient1")
        self.assertEqual(bgmod.normalize_bg_id("nature_autumn_maple"), "nature_autumn_maple")

    def test_frontend_ts_mirror_matches(self):
        ts_path = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "src", "lib", "video", "video-backgrounds.ts"))
        if not os.path.exists(ts_path):
            self.skipTest("frontend video-backgrounds.ts 없음")
        with open(ts_path, encoding="utf-8") as f:
            src = f.read()
        pairs = re.findall(r"id: '([a-z0-9_]+)', name: \"([^\"]+)\", cat: '([a-z]+)'", src)
        self.assertEqual(len(pairs), 80, "TS VIDEO_BACKGROUNDS 항목 수")
        for bid, name, cat in pairs:
            self.assertIn(bid, bgmod.BACKGROUNDS, f"TS 에만 있는 ID {bid}")
            self.assertEqual(bgmod.BACKGROUNDS[bid]["name"], name, bid)
            self.assertEqual(bgmod.BACKGROUNDS[bid]["cat"], cat, bid)
        self.assertEqual({p[0] for p in pairs}, set(bgmod.BACKGROUNDS), "TS ID 집합")

    def test_background_png_all_categories_ffmpeg(self):
        import numpy as np
        with tempfile.TemporaryDirectory() as d:
            for cid in bgmod.CATEGORY_IDS:
                bid = bgmod.BACKGROUND_IDS_BY_CAT[cid][0]
                p = os.path.join(d, bid + ".png")
                bgmod.make_background_png(bid, p)
                self.assertGreater(os.path.getsize(p), 30_000, bid)
                info = subprocess.run(
                    ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", p],
                    capture_output=True, text=True, check=True,
                ).stdout.strip()
                self.assertEqual(info, "1920,1080", bid)
                raw = subprocess.run(
                    ["ffmpeg", "-v", "error", "-i", p, "-vf", "scale=64:36", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                    capture_output=True, check=True,
                ).stdout
                arr = np.frombuffer(raw, "u1").reshape(-1, 3)
                uniq = len({tuple(int(x) for x in row) for row in arr})
                self.assertGreater(uniq, 25, f"{bid} 색이 너무 단조로움")
                self.assertGreater(float(arr.std()), 4.0, bid)
            # 결정적 — 같은 ID 는 항상 같은 그림, 다른 ID 는 다른 그림
            a, b = os.path.join(d, "a.png"), os.path.join(d, "b.png")
            bgmod.make_background_png("nature_autumn_maple", a)
            bgmod.make_background_png("nature_autumn_maple", b)
            self.assertEqual(ve._sha256_file(a), ve._sha256_file(b))
            c = os.path.join(d, "c.png")
            bgmod.make_background_png("paper_ivory", c)
            self.assertNotEqual(ve._sha256_file(a), ve._sha256_file(c))
            # 옛 이름 호환
            d2 = os.path.join(d, "legacy.png")
            ve.make_gradient_png("gradient2", d2)
            self.assertGreater(os.path.getsize(d2), 30_000)

    def test_motion_filter(self):
        for m in bgmod.MOTIONS:
            bid = next(k for k, v in bgmod.BACKGROUNDS.items() if v["motion"] == m)
            f = bgmod.motion_filter(bid, 900)
            if m == "still":
                self.assertEqual(f, "", bid)
            else:
                self.assertIn("zoompan=", f, bid)
                self.assertIn("/900", f, bid)
        self.assertIn("1+0.06*on/", bgmod.motion_filter("gradient1", 100))          # zoom_in
        self.assertIn("1.06-0.06*on/", bgmod.motion_filter("nature_autumn_maple", 100))  # zoom_out
        self.assertIn("(iw-iw/zoom)*(1-on/", bgmod.motion_filter("nature_green_hill", 100))  # pan_left
        self.assertIn("(ih-ih/zoom)*(1-on/", bgmod.motion_filter("nature_summer_forest", 100))  # drift_up


class EnergySyncTests(unittest.TestCase):
    """에너지/침묵 구간(VAD) 스마트 배분 — 전주·간주·아웃트로를 건너뛴다."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="video-energy-test-")
        cls.wav = os.path.join(cls.tmp, "synth30.wav")
        subprocess.run([
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=5",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=8",
            "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=4",
            "-f", "lavfi", "-i", "sine=frequency=523:sample_rate=44100:duration=8",
            "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=5",
            "-filter_complex", "[0][1][2][3][4]concat=n=5:v=0:a=1", "-ac", "2", cls.wav,
        ], check=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_energy_regions_skip_intro_interlude_outro(self):
        db = ve.energy_envelope(self.wav)
        self.assertIsNotNone(db)
        regs = ve.energy_regions(db)
        self.assertEqual(len(regs), 2, regs)
        for got, want in zip(regs, [(5.0, 13.0), (17.0, 25.0)]):
            self.assertAlmostEqual(got[0], want[0], delta=0.2)
            self.assertAlmostEqual(got[1], want[1], delta=0.2)

    def test_energy_schedule_places_lines_only_in_active_regions(self):
        regs = ve.energy_regions(ve.energy_envelope(self.wav))
        texts = ["봄바람 불어오면", "그대가 떠올라", "꽃잎이 흩날리네", "다시 그 길에 서서", "너를 기다린다", "긴 밤이 지나가고", "새벽이 밝아오면", "우리 다시 만나"]
        sched = ve.energy_schedule(texts, 30.0, regs)
        self.assertIsNotNone(sched)
        self.assertEqual(len(sched), 8)
        # 모든 줄이 노래 구간 [5,13] 또는 [17,25] 안에만
        for t, e in sched:
            self.assertTrue(any(t >= s - 0.02 and e <= en + 0.02 for s, en in regs), (t, e))
        # 전주(0~5)·간주(13~17)·아웃트로(25~30)에는 자막이 없다
        for bad in [(0, 5), (13.1, 16.9), (25.1, 30)]:
            for t, e in sched:
                self.assertFalse(t < bad[1] and e > bad[0], (t, e, bad))
        # 각 구간에 줄이 나뉘어 들어갔다(4+4 또는 5+3 등)
        first = [x for x in sched if x[0] < 13]
        self.assertGreaterEqual(len(first), 1)
        self.assertLess(len(first), 8)
        # 시간 순·줄 간격 양수
        for i in range(1, len(sched)):
            self.assertGreaterEqual(sched[i][0], sched[i - 1][0])
            self.assertGreater(sched[i - 0][1], sched[i - 0][0])

    def test_energy_schedule_rejects_when_no_room(self):
        self.assertIsNone(ve.energy_schedule(["가"], 30.0, []))
        self.assertIsNone(ve.energy_schedule(["가"] * 8, 30.0, [(0.0, 3.0)]))
        self.assertIsNone(ve.energy_schedule([], 30.0, [(0.0, 20.0)]))

    def _plan(self, **job):
        base = {"duration_sec": 30.0, "sync_mode": "lrc", "lyrics": "", "lines": [
            {"t": 1.0, "end": 4.0, "text": "첫 줄", "text_en": "a"},
            {"t": 4.0, "end": 8.0, "text": "둘째 줄", "text_en": "b"},
        ]}
        base.update(job)
        return ve.plan_lyric_sync(base, self.wav, 30.0, log=lambda *a: None)

    def test_plan_lrc_and_manual_keep_times_untouched(self):
        lines, src, auto = self._plan(sync_mode="lrc")
        self.assertEqual(src, "lrc")
        self.assertEqual([x["t"] for x in lines], [1.0, 4.0])
        self.assertIsNone(auto)
        lines, src, _ = self._plan(sync_mode="manual")
        self.assertEqual(src, "manual")
        lines, src, _ = self._plan(sync_mode=None)   # 옛 페이로드 — 적힌 시각 그대로
        self.assertEqual(src, "manual")
        self.assertEqual([x["t"] for x in lines], [1.0, 4.0])

    def test_plan_even_uses_energy_when_models_missing(self):
        try:
            import lyric_align as la
        except Exception:
            self.skipTest("lyric_align(numpy 등) 없음 — 에너지 경로만 시험")
        old_dir, old_max = la.MODEL_DIR, ve.SMART_SYNC_MAX_SEC
        la.MODEL_DIR = os.path.join(self.tmp, "no-models")   # 모델 없는 환경 강제
        ve.SMART_SYNC_MAX_SEC = 60
        try:
            texts = ["봄바람 불어오면", "그대가 떠올라", "꽃잎이 흩날리네", "다시 그 길에 서서", "너를 기다린다", "긴 밤이 지나가고", "새벽이 밝아오면", "우리 다시 만나"]
            lines_in = [{"t": round(i * 30 / 8, 2), "end": round((i + 1) * 30 / 8, 2), "text": t, "text_en": ""} for i, t in enumerate(texts)]
            lines, src, auto = self._plan(sync_mode="even", lines=lines_in)
            self.assertEqual(src, "energy")
            self.assertEqual([x["text"] for x in lines], texts)
            # 전주·간주·아웃트로에 자막이 없다
            for t, e in [(x["t"], x["end"]) for x in lines]:
                self.assertFalse(t < 4.8 and e <= 5.5, (t, e))
                self.assertFalse(t < 13.0 and e > 13.05, (t, e))
            self.assertIsNone(auto)
            # 가사가 아예 없으면(모델 없음) 자막 없음으로 정직하게 내려온다 — 예외 없이
            lines, src, auto = self._plan(sync_mode="even", lines=[], lyrics="")
            self.assertEqual(src, "none")
            self.assertEqual(lines, [])
            self.assertIsNone(auto)
        finally:
            la.MODEL_DIR, ve.SMART_SYNC_MAX_SEC = old_dir, old_max

    def test_plan_no_vocal_skips_asr(self):
        # 연주곡 / 가사 없음(options.no_vocal)은 가사가 비어 있어도 AI 받아쓰기(transcribe_lines)를 부르지 않는다 (클로드 1차 필수 2)
        import lyric_align as la
        calls = []
        orig = la.transcribe_lines
        la.transcribe_lines = lambda *a, **k: calls.append(1) or []
        try:
            lines, src, auto = self._plan(sync_mode="even", lines=[], lyrics="", options={"no_vocal": True})
            self.assertEqual((lines, src, auto), ([], "none", None))
            self.assertEqual(calls, [])
        finally:
            la.transcribe_lines = orig


if __name__ == "__main__":
    unittest.main()
