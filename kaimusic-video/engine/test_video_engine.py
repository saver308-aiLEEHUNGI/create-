"""kaimusic-video 엔진 로컬 단위·통합 시험 (ffmpeg 실렌더 포함).

실행:
  VIDEO_FONTS_DIR=/workspace/.work/fonts python3 -m unittest engine/test_video_engine.py -v
  (기본 폰트 경로 /fonts 가 없으면 VIDEO_FONTS_DIR 로 지정)
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(__file__))
import video_engine as ve  # noqa: E402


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
        # 결과물을 다시 '완성본'으로 검증(경로 ③) — 오디오·영상·길이 통과
        work2 = os.path.join(self.tmp, "work2"); os.makedirs(work2, exist_ok=True)
        self._patch_io({"mem://mp4": out_mp4}, {"mem://thumb2": os.path.join(self.tmp, "thumb2.jpg")})
        probe = ve.probe_upload("mem://mp4", work2, thumb_url="mem://thumb2", log=lambda *a: None)
        self.assertTrue(probe["ok"], probe)
        self.assertEqual(probe["width"], 1920)
        self.assertEqual(probe["height"], 1080)
        self.assertTrue(probe["has_audio"])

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


if __name__ == "__main__":
    unittest.main()
