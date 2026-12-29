"""K-AI MUSIC 완곡 영상 — 배경 80종(8개 카테고리 × 10종).

각 배경은 고유 ID · 한글 이름 · 카테고리 · 색 팔레트(2~4색 그라데이션 + 방향) ·
은은한 빛 번짐(glow) · 비네팅 · 효과(파티클/빛줄기/수평선 …) · 움직임(Ken Burns) 파라미터로 정의한다.

· 웹 화면(`frontend/src/lib/video/video-backgrounds.ts`)이 같은 목록을 썸네일로 쓴다 —
  `test_video_engine.py` 가 두 파일의 ID·이름·카테고리가 일치하는지 대조한다.
· `make_background_png(bg_id, dest)` 가 1920×1080 PNG 캔버스를 만들고, 영상 쪽은
  `motion_filter(bg_id, frames)` 로 은은한 움직임(줌·팬·드리프트)을 붙인다.
· 하위 호환: 예전 gradient1~gradient4 ID 도 80종 안에 그대로 남아 있다.

이 모듈은 표준 라이브러리만으로 import 된다(numpy 는 PNG 를 그릴 때만 불러온다 —
Modal 의 검증(probe)·유튜브 업로드 함수는 가벼운 이미지를 그대로 쓴다).
"""
import hashlib
import struct
import zlib

W, H = 1920, 1080

# (id, 한글 이름, 이모지) — 순서가 화면 탭 순서다
BACKGROUND_CATEGORIES = [
    ("nature", "자연·계절", "🌿"),
    ("church", "교회·성가·빛", "🕊️"),
    ("ballad", "발라드·노을", "🌇"),
    ("city", "도시·야경", "🏙️"),
    ("stage", "무대·네온", "🎤"),
    ("space", "우주·몽환", "🌌"),
    ("sea", "바다·하늘", "🌊"),
    ("paper", "미니멀·종이", "📄"),
]

MOTIONS = ("zoom_in", "zoom_out", "pan_left", "pan_right", "drift_up", "drift_down", "still")
EFFECTS = ("stars", "dust", "bokeh", "petals", "rays", "prism", "clouds", "snow",
           "hills", "rain", "folds", "horizon", "skyline", "waves", "streaks")


def _bg(name, cat, colors, angle, glows, vignette, effects, motion, scrim):
    return {
        "name": name, "cat": cat, "colors": colors, "angle": angle,
        "glows": [{"x": g[0], "y": g[1], "r": g[2], "c": g[3], "a": g[4]} for g in glows],
        "vignette": vignette, "effects": list(effects), "motion": motion, "scrim": scrim,
    }


# ── 80종 정의 (카테고리별 10종 · 예전 gradient1~4 포함) ─────────────────────────
_SPECS = {
    # ① 자연·계절 ────────────────────────────────────────────────────────────
    "nature_spring_blossom": _bg("봄꽃 바람", "nature", ["#3b1d3f", "#8d4f7a", "#f3b7c9", "#fdf1e7"], 135,
                                 [(0.75, 0.25, 0.50, "#ffd9e6", 0.35)], 0.25, ["petals", "bokeh"], "zoom_in", 0.28),
    "nature_summer_forest": _bg("여름 숲", "nature", ["#071f16", "#14532d", "#2f8f5b", "#b9e6a0"], 120,
                                [(0.30, 0.15, 0.55, "#d8ffb0", 0.30), (0.80, 0.80, 0.40, "#1f7a4d", 0.25)], 0.40,
                                ["rays"], "drift_up", 0.30),
    "nature_autumn_maple": _bg("가을 단풍", "nature", ["#2a0e05", "#7a2a0a", "#d95f1a", "#ffc45c"], 135,
                               [(0.70, 0.20, 0.50, "#ffd27a", 0.32)], 0.30, ["bokeh"], "zoom_out", 0.30),
    "nature_winter_snow": _bg("겨울 눈밭", "nature", ["#dfe9f5", "#b7cfe6", "#7fa4c8", "#3f5f82"], 180,
                              [(0.50, 0.10, 0.60, "#ffffff", 0.40)], 0.18, ["snow"], "drift_down", 0.35),
    "nature_morning_mist": _bg("새벽 안개", "nature", ["#192b33", "#3e6570", "#8fb3b8", "#dfecea"], 100,
                               [(0.50, 0.62, 0.60, "#e8f6f2", 0.35)], 0.22, ["clouds", "hills"], "pan_right", 0.25),
    "nature_sunflower": _bg("해바라기 밭", "nature", ["#1c2a08", "#4d6b12", "#c9a413", "#ffe066"], 120,
                            [(0.78, 0.18, 0.45, "#fff0a0", 0.42)], 0.24, ["bokeh"], "zoom_in", 0.30),
    "nature_rainy_window": _bg("비 오는 창가", "nature", ["#0f1b26", "#243a4d", "#4a6b82", "#9db7c9"], 160,
                               [(0.30, 0.70, 0.50, "#cfe3f0", 0.22)], 0.32, ["rain", "bokeh"], "drift_down", 0.32),
    "nature_cherry_night": _bg("벚꽃 야경", "nature", ["#150a1f", "#3d1a4a", "#8c3a77", "#f2a7c3"], 140,
                               [(0.50, 0.12, 0.55, "#ffd1e3", 0.30)], 0.35, ["stars", "petals"], "zoom_in", 0.30),
    "nature_green_hill": _bg("초록 언덕", "nature", ["#0d2a1c", "#1f6b43", "#61b878", "#d6f2c2"], 110,
                             [(0.25, 0.20, 0.50, "#f2ffd9", 0.30)], 0.25, ["hills", "clouds"], "pan_left", 0.28),
    "nature_persimmon_dusk": _bg("감나무 황혼", "nature", ["#1f0f08", "#5c2c12", "#c0621f", "#ffb85c"], 135,
                                 [(0.72, 0.30, 0.45, "#ffcf87", 0.30)], 0.30, ["bokeh"], "zoom_out", 0.30),

    # ② 교회·성가·빛 ─────────────────────────────────────────────────────────
    "church_stained_glass": _bg("스테인드글라스", "church", ["#150d2e", "#3b2a6b", "#8e4ec6", "#ffd166"], 125,
                                [(0.50, 0.25, 0.60, "#ffe6a8", 0.35)], 0.35, ["prism", "rays", "bokeh"], "zoom_in", 0.32),
    "church_candle_glow": _bg("촛불 성당", "church", ["#120904", "#3a1c0a", "#8a4a12", "#ffb347"], 90,
                              [(0.50, 0.68, 0.35, "#ffd27a", 0.50), (0.20, 0.30, 0.40, "#ff9e3d", 0.18)], 0.45,
                              ["bokeh", "dust"], "still", 0.30),
    "church_heaven_rays": _bg("천상의 빛줄기", "church", ["#1a1305", "#4a3310", "#b5892e", "#ffe9a8"], 95,
                              [(0.50, 0.00, 0.70, "#fff3c4", 0.50)], 0.30, ["rays"], "zoom_out", 0.30),
    "church_choir_light": _bg("성가대 빛", "church", ["#2b2214", "#6b5532", "#c8ab6e", "#fff3d6"], 130,
                              [(0.50, 0.30, 0.60, "#fff8e1", 0.35)], 0.22, ["bokeh"], "zoom_in", 0.30),
    "church_blue_rose": _bg("푸른 장미창", "church", ["#0a1030", "#1e2f7a", "#4b5fc9", "#b7c4ff"], 140,
                            [(0.50, 0.28, 0.55, "#dfe6ff", 0.35)], 0.38, ["prism", "stars"], "zoom_in", 0.32),
    "church_dawn_prayer": _bg("새벽 기도", "church", ["#101a3a", "#3b3a7a", "#c06a9a", "#ffd7b0"], 100,
                              [(0.50, 0.70, 0.55, "#ffd9c2", 0.30)], 0.25, ["clouds"], "pan_right", 0.28),
    "church_white_organ": _bg("하얀 오르간", "church", ["#b9c0cc", "#dfe4ec", "#f5f2ea", "#ffffff"], 160,
                              [(0.50, 0.20, 0.60, "#ffffff", 0.40)], 0.20, ["folds"], "still", 0.42),
    "church_sunset_cross": _bg("십자가 노을", "church", ["#1a0c06", "#6b2410", "#d0622a", "#ffc46b"], 90,
                               [(0.50, 0.55, 0.40, "#ffd27a", 0.45)], 0.35, ["rays"], "zoom_out", 0.30),
    "church_starlight_dome": _bg("별빛 돔", "church", ["#070b22", "#14204f", "#31448f", "#c7b273"], 110,
                                 [(0.50, 0.20, 0.50, "#ffe9a8", 0.30)], 0.40, ["stars", "rays"], "drift_up", 0.30),
    "church_pastel_glory": _bg("파스텔 영광", "church", ["#5a4a7a", "#a98fc4", "#f0c7d8", "#fff1d6"], 135,
                               [(0.50, 0.30, 0.60, "#fff6e5", 0.40)], 0.18, ["rays", "bokeh"], "zoom_in", 0.34),

    # ③ 발라드·노을 ─────────────────────────────────────────────────────────
    "gradient2": _bg("노을 핑크", "ballad", ["#2b1055", "#c45a6a"], 135,
                     [(0.70, 0.30, 0.50, "#ffcf9e", 0.25)], 0.30, ["bokeh"], "zoom_in", 0.28),
    "ballad_amber_dusk": _bg("황혼 앰버", "ballad", ["#241206", "#6e3315", "#c96f2a", "#ffcf87"], 130,
                             [(0.70, 0.35, 0.45, "#ffd89a", 0.35)], 0.30, ["clouds"], "zoom_out", 0.30),
    "ballad_rose_mist": _bg("장미 안개", "ballad", ["#3a1a2c", "#8d4266", "#d68fa8", "#ffe4e6"], 140,
                            [(0.30, 0.25, 0.55, "#ffe3ea", 0.32)], 0.25, ["clouds", "petals"], "pan_left", 0.30),
    "ballad_peach_sky": _bg("복숭아 하늘", "ballad", ["#4a2434", "#b96a7a", "#f3a58f", "#ffe1c2"], 110,
                            [(0.75, 0.20, 0.50, "#fff0d8", 0.35)], 0.22, ["clouds"], "pan_right", 0.30),
    "ballad_violet_dusk": _bg("보랏빛 저녁", "ballad", ["#1a0d33", "#4b2a72", "#8f5fb8", "#e8b8e0"], 130,
                              [(0.30, 0.30, 0.50, "#f1d3ff", 0.30)], 0.32, ["stars"], "zoom_in", 0.30),
    "ballad_golden_hour": _bg("골든 아워", "ballad", ["#3b2208", "#94601a", "#e0a83c", "#ffe8a3"], 120,
                              [(0.68, 0.28, 0.50, "#fff2be", 0.40)], 0.28, ["bokeh"], "zoom_out", 0.30),
    "ballad_blue_hour": _bg("블루 아워", "ballad", ["#0c1630", "#1f3566", "#4763a8", "#a9bce4"], 120,
                            [(0.50, 0.65, 0.50, "#cfe0ff", 0.25)], 0.30, ["stars"], "pan_right", 0.30),
    "ballad_cafe_warm": _bg("카페의 밤", "ballad", ["#1b110a", "#4a2c18", "#9a6438", "#f0c48d"], 150,
                            [(0.30, 0.40, 0.50, "#ffd9a6", 0.35)], 0.40, ["bokeh"], "still", 0.30),
    "ballad_rainy_ballad": _bg("비 내리는 발라드", "ballad", ["#141a26", "#2e3d52", "#5b738c", "#b3c6d6"], 160,
                               [(0.50, 0.40, 0.50, "#d9e6f2", 0.22)], 0.35, ["rain"], "still", 0.32),
    "ballad_crimson_sunset": _bg("진홍 노을", "ballad", ["#1c0507", "#6b1018", "#c9323a", "#ff9a6b"], 120,
                                 [(0.62, 0.42, 0.45, "#ffb08a", 0.40)], 0.34, ["clouds"], "zoom_in", 0.30),

    # ④ 도시·야경 ────────────────────────────────────────────────────────────
    "city_neon_street": _bg("네온 거리", "city", ["#0a0a18", "#1b1b3a", "#7a2b8f", "#ff5fa2"], 135,
                            [(0.25, 0.65, 0.40, "#ff6fb5", 0.35), (0.80, 0.30, 0.40, "#49d6ff", 0.28)], 0.38,
                            ["rain", "bokeh"], "pan_right", 0.32),
    "city_skyline_night": _bg("야경 스카이라인", "city", ["#060a16", "#101f3a", "#1f3b6b", "#5a7fbf"], 180,
                              [(0.70, 0.75, 0.45, "#ffcf87", 0.25)], 0.30, ["stars", "skyline"], "still", 0.30),
    "city_rain_lights": _bg("비 오는 도시 불빛", "city", ["#0b0f1c", "#1d2338", "#3d3a66", "#b06ab3"], 160,
                            [(0.40, 0.60, 0.50, "#ffb36b", 0.25), (0.75, 0.35, 0.35, "#7fd7ff", 0.22)], 0.36,
                            ["rain", "bokeh"], "drift_down", 0.32),
    "city_taxi_glow": _bg("택시 불빛", "city", ["#120a05", "#2b1a0c", "#7a4a1a", "#ffb347"], 130,
                          [(0.60, 0.60, 0.45, "#ffd27a", 0.40)], 0.40, ["bokeh", "rain"], "pan_left", 0.30),
    "city_bridge_night": _bg("한강 다리 야경", "city", ["#050914", "#0f1d3a", "#26457a", "#7fa8e0"], 175,
                             [(0.50, 0.62, 0.50, "#ffe0a8", 0.25)], 0.30, ["horizon", "skyline", "stars"], "pan_right", 0.30),
    "city_cafe_window": _bg("카페 창가", "city", ["#1c120c", "#3f2718", "#8a5a34", "#e6b98a"], 150,
                            [(0.25, 0.35, 0.50, "#ffd9a6", 0.38)], 0.40, ["bokeh", "rain"], "still", 0.30),
    "city_subway_blur": _bg("지하철 흐름", "city", ["#0a0d14", "#1a2433", "#334a66", "#8fb2d9"], 5,
                            [(0.80, 0.50, 0.40, "#bfe0ff", 0.22)], 0.30, ["streaks"], "pan_left", 0.32),
    "city_rooftop_dusk": _bg("옥상의 저녁", "city", ["#141026", "#3a2b5c", "#7a5a8c", "#f0a87a"], 110,
                             [(0.70, 0.35, 0.50, "#ffc8a0", 0.32)], 0.30, ["skyline", "clouds"], "zoom_out", 0.30),
    "city_harbor_lights": _bg("항구 불빛", "city", ["#050c16", "#0f2238", "#1f4468", "#7fb4d6"], 170,
                              [(0.50, 0.68, 0.50, "#ffe0a8", 0.30)], 0.32, ["horizon", "bokeh", "stars"], "pan_left", 0.30),
    "city_purple_night": _bg("보랏빛 도시", "city", ["#0d0820", "#2a1a52", "#5a3a9a", "#c39bff"], 130,
                             [(0.40, 0.40, 0.50, "#d9b8ff", 0.30)], 0.36, ["stars", "skyline"], "zoom_in", 0.32),

    # ⑤ 무대·네온 ────────────────────────────────────────────────────────────
    "gradient4": _bg("골드 스튜디오", "stage", ["#1a1408", "#b08d2b"], 135,
                     [(0.50, 0.25, 0.50, "#ffd97a", 0.30)], 0.32, ["bokeh"], "zoom_in", 0.30),
    "stage_spotlight": _bg("스포트라이트", "stage", ["#0a0a12", "#1c1c2e", "#4a4a6a", "#fff2c4"], 95,
                           [(0.50, 0.08, 0.55, "#fff6d0", 0.50)], 0.45, ["rays"], "zoom_in", 0.32),
    "stage_neon_pink": _bg("핑크 네온", "stage", ["#12051a", "#3a0f4a", "#a01f7a", "#ff6fd8"], 125,
                           [(0.30, 0.40, 0.45, "#ff7fe0", 0.40), (0.80, 0.60, 0.35, "#6fb8ff", 0.25)], 0.38,
                           ["bokeh", "rain"], "pan_left", 0.32),
    "stage_cyan_laser": _bg("시안 레이저", "stage", ["#04121a", "#0a2e3a", "#0f7a8a", "#6ff0ff"], 130,
                            [(0.50, 0.50, 0.50, "#8ff8ff", 0.35)], 0.40, ["rays", "streaks"], "zoom_out", 0.32),
    "stage_concert_purple": _bg("콘서트 퍼플", "stage", ["#0e0620", "#2a1260", "#5c2bb0", "#c08cff"], 140,
                                [(0.25, 0.30, 0.40, "#a06bff", 0.40), (0.78, 0.55, 0.40, "#ff6bd0", 0.30)], 0.38,
                                ["bokeh", "stars"], "zoom_in", 0.32),
    "stage_gold_mic": _bg("골드 마이크", "stage", ["#170f04", "#4a3210", "#a67c1e", "#ffdf8a"], 110,
                          [(0.50, 0.30, 0.50, "#fff0b0", 0.42)], 0.34, ["rays", "bokeh"], "zoom_in", 0.30),
    "stage_red_curtain": _bg("붉은 무대막", "stage", ["#1a0406", "#5a0c12", "#a81b24", "#ff6b5a"], 90,
                             [(0.50, 0.10, 0.50, "#ffb09a", 0.30)], 0.40, ["folds"], "still", 0.32),
    "stage_disco_glow": _bg("디스코 글로우", "stage", ["#12051f", "#3a1560", "#7a2bb8", "#ffd166"], 135,
                            [(0.30, 0.30, 0.40, "#ff6bd0", 0.35), (0.70, 0.65, 0.40, "#5fe0ff", 0.30)], 0.36,
                            ["bokeh", "stars"], "zoom_in", 0.32),
    "stage_blue_beam": _bg("푸른 빔", "stage", ["#030a18", "#0a1f4a", "#1a4f9a", "#7fb8ff"], 100,
                           [(0.50, 0.00, 0.60, "#9fd0ff", 0.50)], 0.40, ["rays"], "zoom_out", 0.32),
    "stage_fire_gradient": _bg("불꽃 그라데이션", "stage", ["#150404", "#4a0f08", "#c2361a", "#ffb347"], 125,
                               [(0.60, 0.70, 0.45, "#ffcf6b", 0.42)], 0.35, ["bokeh", "dust"], "zoom_in", 0.30),

    # ⑥ 우주·몽환 ────────────────────────────────────────────────────────────
    "gradient1": _bg("미드나잇 블루", "space", ["#0b1026", "#3a1c71"], 135,
                     [(0.30, 0.25, 0.55, "#8a7dff", 0.28)], 0.35, ["stars"], "zoom_in", 0.30),
    "space_starry_night": _bg("별이 빛나는 밤", "space", ["#04081a", "#0c1a44", "#1e3a8a", "#93c5fd"], 120,
                              [(0.60, 0.25, 0.50, "#bfdbfe", 0.25)], 0.36, ["stars", "bokeh"], "drift_up", 0.30),
    "space_galaxy": _bg("은하수", "space", ["#070417", "#1a0f45", "#4a2a8f", "#c4a7ff"], 140,
                        [(0.35, 0.45, 0.55, "#d9c4ff", 0.32)], 0.36, ["stars", "clouds"], "pan_right", 0.30),
    "space_nebula_pink": _bg("핑크 성운", "space", ["#10041a", "#3f0e52", "#a02a8a", "#ffb3e6"], 130,
                             [(0.65, 0.35, 0.50, "#ffc4ec", 0.38)], 0.35, ["clouds", "stars"], "zoom_in", 0.30),
    "space_aurora": _bg("오로라", "space", ["#030f12", "#0a2e33", "#127a6a", "#8ff0c0"], 110,
                        [(0.40, 0.20, 0.55, "#b6ffd9", 0.35)], 0.36, ["rays", "stars"], "drift_up", 0.30),
    "space_moonlight": _bg("달빛", "space", ["#0a1020", "#1c2c4a", "#4a628a", "#e6eefc"], 105,
                           [(0.72, 0.25, 0.35, "#f4f8ff", 0.50)], 0.35, ["stars", "bokeh"], "zoom_out", 0.30),
    "space_meteor": _bg("유성우", "space", ["#050818", "#101c42", "#26387a", "#a8c4ff"], 145,
                        [(0.30, 0.20, 0.45, "#c4d8ff", 0.28)], 0.36, ["stars", "streaks"], "pan_left", 0.30),
    "space_dreamy_violet": _bg("몽환 보라", "space", ["#120b2a", "#3a2a72", "#7a5fc4", "#e4c8ff"], 135,
                               [(0.50, 0.40, 0.60, "#f0e0ff", 0.32)], 0.30, ["bokeh", "clouds"], "zoom_in", 0.30),
    "space_cosmic_teal": _bg("코스믹 틸", "space", ["#031416", "#0a3a40", "#127a80", "#7fe6e0"], 130,
                             [(0.40, 0.35, 0.50, "#a8fff4", 0.30)], 0.36, ["stars", "clouds"], "drift_up", 0.30),
    "space_stardust": _bg("스타더스트", "space", ["#0a0618", "#24104a", "#5a3a9a", "#ffd9a8"], 140,
                          [(0.50, 0.50, 0.55, "#ffe3c0", 0.30)], 0.34, ["dust", "stars"], "zoom_out", 0.30),

    # ⑦ 바다·하늘 ────────────────────────────────────────────────────────────
    "gradient3": _bg("딥 틸 블루", "sea", ["#051923", "#0582ca"], 135,
                     [(0.50, 0.60, 0.50, "#6fd0ff", 0.28)], 0.32, ["horizon"], "zoom_in", 0.30),
    "sea_blue_ocean": _bg("푸른 바다", "sea", ["#04121f", "#0a3555", "#1a6b9a", "#7fd0f0"], 150,
                          [(0.50, 0.35, 0.55, "#bff0ff", 0.30)], 0.30, ["horizon", "waves"], "pan_right", 0.30),
    "sea_sunset_wave": _bg("노을 파도", "sea", ["#1a0820", "#5a1c4a", "#c04a5a", "#ffb07a"], 120,
                           [(0.50, 0.58, 0.50, "#ffd09a", 0.42)], 0.30, ["horizon", "waves"], "zoom_out", 0.30),
    "sea_emerald_bay": _bg("에메랄드 만", "sea", ["#041a18", "#0a4a42", "#179a86", "#8ff0d0"], 145,
                           [(0.60, 0.40, 0.50, "#c4ffe8", 0.30)], 0.30, ["horizon", "waves"], "pan_left", 0.30),
    "sea_sky_clouds": _bg("하늘 구름", "sea", ["#2a5a9a", "#5a8fc8", "#9cc4e8", "#eaf4ff"], 100,
                          [(0.30, 0.20, 0.50, "#ffffff", 0.40)], 0.20, ["clouds"], "pan_right", 0.34),
    "sea_turquoise_lagoon": _bg("청록 라군", "sea", ["#04202a", "#0a5a66", "#1aa0a8", "#9ff0e4"], 150,
                                [(0.40, 0.30, 0.50, "#d0fff8", 0.32)], 0.28, ["horizon", "waves", "bokeh"], "zoom_in", 0.30),
    "sea_starry_horizon": _bg("별빛 수평선", "sea", ["#030814", "#0a1a3a", "#16366a", "#8fb8ff"], 175,
                              [(0.50, 0.60, 0.45, "#cfe0ff", 0.30)], 0.32, ["stars", "horizon"], "drift_down", 0.30),
    "sea_morning_glitter": _bg("아침 물빛", "sea", ["#16324a", "#3a6a8a", "#8ab8c8", "#ffe9c4"], 130,
                               [(0.65, 0.40, 0.45, "#fff2d8", 0.40)], 0.24, ["horizon", "waves"], "pan_right", 0.30),
    "sea_deep_navy": _bg("깊은 바다", "sea", ["#01060f", "#041428", "#0a2e52", "#4a86b8"], 165,
                         [(0.50, 0.30, 0.50, "#6fa8d8", 0.22)], 0.40, ["waves", "dust"], "drift_down", 0.32),
    "sea_pink_horizon": _bg("분홍 수평선", "sea", ["#2a1440", "#7a3a7a", "#d67a9a", "#ffd9c4"], 110,
                            [(0.50, 0.58, 0.50, "#ffe4d0", 0.40)], 0.26, ["horizon", "clouds"], "zoom_out", 0.30),

    # ⑧ 미니멀·종이 ──────────────────────────────────────────────────────────
    "paper_ivory": _bg("크림 아이보리", "paper", ["#f5efe2", "#e8dcc6", "#d6c4a6"], 145,
                       [(0.30, 0.25, 0.50, "#fffaf0", 0.35)], 0.14, [], "still", 0.50),
    "paper_linen": _bg("리넨 베이지", "paper", ["#e9dfd0", "#d6c6b0", "#b8a488"], 160,
                       [(0.70, 0.30, 0.50, "#fbf5ea", 0.30)], 0.16, ["folds"], "still", 0.50),
    "paper_sage": _bg("세이지 그린", "paper", ["#dfe8d8", "#bfd0b4", "#8fa88a"], 150,
                      [(0.35, 0.30, 0.50, "#f4faee", 0.32)], 0.16, [], "still", 0.50),
    "paper_blush": _bg("블러시 핑크", "paper", ["#f7e3e3", "#edc9cd", "#d9a3ac"], 140,
                       [(0.65, 0.30, 0.50, "#fff3f3", 0.32)], 0.14, ["petals"], "still", 0.50),
    "paper_sky": _bg("스카이 페이퍼", "paper", ["#e2ecf7", "#c2d6ea", "#93b3d1"], 155,
                     [(0.40, 0.25, 0.50, "#f8fbff", 0.32)], 0.15, ["clouds"], "pan_right", 0.50),
    "paper_charcoal": _bg("차콜 미니멀", "paper", ["#1a1c20", "#2c3038", "#474d58", "#8a919e"], 140,
                          [(0.50, 0.25, 0.50, "#aab2c0", 0.20)], 0.30, [], "zoom_in", 0.34),
    "paper_kraft": _bg("크라프트 종이", "paper", ["#c9a97a", "#b08a58", "#8a6a3e", "#5f4726"], 150,
                       [(0.35, 0.30, 0.50, "#e6c896", 0.32)], 0.20, ["folds"], "still", 0.45),
    "paper_cloud": _bg("구름 화이트", "paper", ["#eef1f5", "#d6dde6", "#b4c0cf"], 130,
                       [(0.50, 0.25, 0.55, "#ffffff", 0.40)], 0.14, ["clouds"], "drift_down", 0.50),
    "paper_mint": _bg("민트 페이퍼", "paper", ["#e3f3ec", "#c2e4d8", "#94c7b8"], 150,
                      [(0.65, 0.30, 0.50, "#f6fffb", 0.32)], 0.14, [], "still", 0.50),
    "paper_lavender": _bg("라벤더 페이퍼", "paper", ["#ece6f5", "#d2c6e8", "#ab98cf"], 145,
                          [(0.35, 0.30, 0.50, "#faf7ff", 0.32)], 0.15, ["petals"], "still", 0.50),
}

BACKGROUNDS = {}
for _id, _spec in _SPECS.items():
    _spec = dict(_spec)
    _spec["id"] = _id
    _spec["seed"] = int(hashlib.sha256(_id.encode("utf-8")).hexdigest()[:8], 16)
    BACKGROUNDS[_id] = _spec

DEFAULT_BG = "gradient1"
CATEGORY_IDS = [c[0] for c in BACKGROUND_CATEGORIES]
BACKGROUND_IDS_BY_CAT = {cid: [k for k, v in BACKGROUNDS.items() if v["cat"] == cid] for cid in CATEGORY_IDS}
# 기존 gradient1~4 하위 호환 별칭
GRADIENTS = {k: tuple(v["colors"]) for k, v in BACKGROUNDS.items() if k.startswith("gradient")}


def normalize_bg_id(bg_id) -> str:
    """모르는 ID 는 기본 배경으로. (기존 gradient1~4 는 그대로 유효)"""
    return bg_id if bg_id in BACKGROUNDS else DEFAULT_BG


def _hex_rgb(c: str):
    import numpy as np
    c = c.lstrip("#")
    return np.array([int(c[i:i + 2], 16) for i in (0, 2, 4)], "f4") / 255.0


def _add_dot(img, cx, cy, r, color, a, W, H, power=2.0):
    import numpy as np
    R = int(np.ceil(r * 3.2)) + 1
    x0, x1 = max(0, int(cx) - R), min(W, int(cx) + R + 1)
    y0, y1 = max(0, int(cy) - R), min(H, int(cy) + R + 1)
    if x1 <= x0 or y1 <= y0:
        return
    yy, xx = np.mgrid[y0:y1, x0:x1].astype("f4")
    d2 = ((xx - cx) ** 2 + (yy - cy) ** 2) / max(1e-6, r * r)
    f = np.exp(-d2 * power) * a
    patch = img[y0:y1, x0:x1]
    patch[:] = patch + (1.0 - patch) * f[..., None] * color


def _add_rect(img, x0, y0, x1, y1, color, a):
    x0, y0 = max(0, int(x0)), max(0, int(y0))
    x1, y1 = min(img.shape[1], int(x1)), min(img.shape[0], int(y1))
    if x1 <= x0 or y1 <= y0:
        return
    patch = img[y0:y1, x0:x1]
    patch[:] = patch * (1.0 - a) + color * a


def make_background_png(bg_id: str, dest: str, W: int = W, H: int = H) -> str:
    """배경 1종을 1920×1080 PNG 로 그린다(결정적 — 같은 ID 는 항상 같은 그림)."""
    import numpy as np
    spec = BACKGROUNDS.get(bg_id) or BACKGROUNDS[DEFAULT_BG]
    rng = np.random.default_rng(spec["seed"])
    asp = W / H
    yy, xx = np.mgrid[0:H, 0:W].astype("f4")
    x = xx / (W - 1)
    y = yy / (H - 1)
    del xx, yy

    # 1) 다색 그라데이션(방향 angle)
    ang = np.deg2rad(float(spec["angle"]))
    dx, dy = float(np.cos(ang)), float(np.sin(ang))
    proj = x * dx + y * dy
    lo = min(0.0, dx) + min(0.0, dy)
    hi = max(0.0, dx) + max(0.0, dy)
    t = np.clip((proj - lo) / max(1e-6, hi - lo), 0.0, 1.0)
    del proj
    cols = np.stack([_hex_rgb(c) for c in spec["colors"]])
    stops = np.linspace(0.0, 1.0, len(cols))
    img = np.empty((H, W, 3), "f4")
    for ch in range(3):
        img[..., ch] = np.interp(t, stops, cols[:, ch])
    del t

    # 2) 은은한 빛 번짐(스크린 합성)
    for g in spec["glows"]:
        gc = _hex_rgb(g["c"])
        d = np.sqrt((x - g["x"]) ** 2 + ((y - g["y"]) / asp) ** 2) / max(1e-3, g["r"])
        f = np.exp(-(d * d) * 2.4) * g["a"]
        img += (1.0 - img) * f[..., None] * gc
        del d, f

    # 3) 효과들
    for eff in spec["effects"]:
        if eff == "stars":
            for _ in range(170):
                cx, cy = rng.uniform(0, W), rng.uniform(0, H * 0.85)
                r = float(rng.uniform(0.9, 2.3))
                a = float(rng.uniform(0.35, 0.95))
                _add_dot(img, cx, cy, r, np.array([1.0, 0.98, 0.92], "f4") * float(rng.uniform(0.75, 1.0)), a, W, H, 1.8)
        elif eff == "dust":
            for _ in range(360):
                cx, cy = rng.uniform(0, W), rng.uniform(0, H)
                r = float(rng.uniform(0.6, 1.4))
                _add_dot(img, cx, cy, r, np.array([1.0, 0.98, 0.94], "f4"), float(rng.uniform(0.08, 0.26)), W, H, 2.2)
        elif eff == "bokeh":
            for _ in range(16):
                cx, cy = rng.uniform(0, W), rng.uniform(0, H * 0.9)
                r = float(rng.uniform(26, 95))
                cc = cols[int(rng.integers(0, len(cols)))] * 0.55 + 0.45
                _add_dot(img, cx, cy, r, cc, float(rng.uniform(0.04, 0.12)), W, H, 1.5)
        elif eff == "petals":
            for _ in range(42):
                cx, cy = rng.uniform(0, W), rng.uniform(0, H)
                r = float(rng.uniform(6, 17))
                cc = np.array([1.0, 0.82, 0.88], "f4") * float(rng.uniform(0.85, 1.0))
                _add_dot(img, cx, cy, r, cc, float(rng.uniform(0.10, 0.26)), W, H, 1.4)
        elif eff == "snow":
            for _ in range(240):
                cx, cy = rng.uniform(0, W), rng.uniform(0, H)
                r = float(rng.uniform(1.6, 4.4))
                _add_dot(img, cx, cy, r, np.array([1.0, 1.0, 1.0], "f4"), float(rng.uniform(0.25, 0.7)), W, H, 1.8)
        elif eff == "rays":
            fr = float(rng.uniform(9.0, 13.0))
            ph = float(rng.uniform(0, 6.28))
            beam = np.clip(np.sin((x * 0.85 + y * 0.35) * fr + ph), 0.0, 1.0) ** 5
            beam *= np.clip(1.0 - y * 0.9, 0.0, 1.0) ** 1.3
            cc = np.array([1.0, 0.96, 0.86], "f4")
            img += (1.0 - img) * (beam * 0.30)[..., None] * cc
            del beam
        elif eff == "prism":
            fr = float(rng.uniform(11.0, 15.0))
            ph = float(rng.uniform(0, 6.28))
            u = (x * 0.9 + y * 0.3) * fr + ph
            mask = np.clip(np.sin(u), 0.0, 1.0) ** 2 * 0.22
            for ch, off in enumerate((0.0, 2.094, 4.189)):
                img[..., ch] += (1.0 - img[..., ch]) * mask * (0.5 + 0.5 * np.sin(u + off))
            del u, mask
        elif eff == "clouds":
            fr = float(rng.uniform(4.5, 7.5))
            n = (np.sin(x * fr + y * 2.1) + np.sin(x * fr * 0.45 - y * 1.3 + 1.2)
                 + 0.5 * np.sin(x * fr * 1.7 + y * 5.0 + 2.2)) / 2.5
            m = np.clip(n, 0.0, 1.0) ** 3 * 0.30
            cc = np.array([1.0, 0.99, 0.97], "f4")
            img += (1.0 - img) * m[..., None] * cc
            del n, m
        elif eff == "hills":
            c_dark = cols[-1] * 0.32
            h1 = 0.70 + 0.05 * np.sin(x * 5.0 + 0.7) + 0.02 * np.sin(x * 11.0)
            m1 = np.clip((y - h1) / 0.008, 0.0, 1.0) * 0.50
            img *= (1.0 - m1[..., None] * (1.0 - c_dark[None, None, :]))
            h2 = 0.81 + 0.04 * np.sin(x * 3.4 + 2.1) + 0.015 * np.sin(x * 9.0 + 1.0)
            m2 = np.clip((y - h2) / 0.008, 0.0, 1.0) * 0.72
            img *= (1.0 - m2[..., None] * (1.0 - c_dark[None, None, :] * 0.55))
            del h1, m1, h2, m2
        elif eff == "rain":
            for _ in range(72):
                cx = float(rng.uniform(0, W))
                y0 = float(rng.uniform(0, H))
                ln = float(rng.uniform(60, 190))
                a = float(rng.uniform(0.07, 0.18))
                x0i, x1i = max(0, int(cx - 2)), min(W, int(cx + 3))
                if x1i <= x0i:
                    continue
                ys = np.arange(max(0, int(y0)), min(H, int(y0 + ln)))
                if len(ys) == 0:
                    continue
                fade = np.linspace(0.0, 1.0, len(ys)) * np.linspace(1.0, 0.0, len(ys)) * 4.0 * a
                img[ys, x0i:x1i] += (1.0 - img[ys, x0i:x1i]) * fade[:, None, None] * np.array([0.85, 0.92, 1.0], "f4")
        elif eff == "folds":
            fold = (0.5 + 0.5 * np.cos(x * 2 * np.pi * 7.0 + 0.6 * np.sin(y * 3.0))) ** 1.6
            img *= (1.0 - 0.16 * fold)[..., None]
            del fold
        elif eff == "horizon":
            y0 = 0.60
            band = np.exp(-((y - y0) / 0.055) ** 2) * 0.34
            cc = np.array([1.0, 0.95, 0.82], "f4")
            img += (1.0 - img) * band[..., None] * cc
            below = np.clip((y - y0) / 0.4, 0.0, 1.0)
            img *= (1.0 - 0.16 * below)[..., None]
            for _ in range(90):  # 수면 반짝임
                gx = float(rng.uniform(0, W))
                gy = float(y0 * H + rng.uniform(8, H * 0.36))
                _add_dot(img, gx, gy, float(rng.uniform(2.0, 7.0)), cc, float(rng.uniform(0.05, 0.18)), W, H, 1.6)
            del band, below
        elif eff == "waves":
            for k in range(3):
                base = 0.63 + 0.10 * k
                wl = np.exp(-((y - (base + 0.016 * np.sin(x * (6.0 + 2.0 * k) + k * 1.7))) / 0.004) ** 2) * (0.30 - 0.06 * k)
                img += (1.0 - img) * wl[..., None] * np.array([0.9, 0.97, 1.0], "f4")
                del wl
        elif eff == "skyline":
            dark = cols[0] * 0.55
            vx = 0
            while vx < W:
                bw = int(rng.uniform(42, 108))
                bh = int(rng.uniform(120, 430))
                bx0, bx1 = vx, min(W, vx + bw - 4)
                by0 = H - bh
                _add_rect(img, bx0, by0, bx1, H, dark, 0.62)
                for wy in range(by0 + 16, H - 16, 26):        # 창문 불빛
                    for wx in range(bx0 + 8, bx1 - 8, 20):
                        if rng.random() < 0.42:
                            cc = np.array([1.0, 0.85, 0.55], "f4") if rng.random() < 0.75 else np.array([0.7, 0.9, 1.0], "f4")
                            _add_rect(img, wx, wy, wx + 8, wy + 12, cc, float(rng.uniform(0.35, 0.8)))
                vx += bw
        elif eff == "streaks":
            fr = float(rng.uniform(5.0, 8.0))
            ph = float(rng.uniform(0, 6.28))
            v = x * 0.85 - y * 0.40
            s = np.clip(np.cos(v * fr * 6.283 + ph), 0.0, 1.0) ** 26
            img += (1.0 - img) * (s * 0.42)[..., None] * np.array([0.85, 0.94, 1.0], "f4")
            del v, s

    # 4) 비네팅(가장자리 어둡게)
    rr = np.sqrt(((x - 0.5) * 2.0) ** 2 + ((y - 0.5) * 2.0) ** 2) / 1.4142
    img *= (1.0 - float(spec["vignette"]) * np.clip(rr ** 1.8, 0.0, 1.0))[..., None]
    del rr

    # 5) 아래쪽 자막 가독성 스크림
    sc = float(spec.get("scrim", 0.25))
    if sc > 0:
        s = np.clip((y - 0.55) / 0.45, 0.0, 1.0) ** 1.5 * sc
        img *= (1.0 - s)[..., None]
        del s

    np.clip(img, 0.0, 1.0, out=img)
    rgb = (img * 255.0 + 0.5).astype("u1")
    _write_png(dest, rgb)
    return dest


def _write_png(path: str, rgb) -> None:
    """(H,W,3) uint8 → PNG(RGB8) — zlib·struct 만 쓴다."""
    h, w, _ = rgb.shape
    raw = bytearray(h * (w * 3 + 1))
    buf = rgb.tobytes() if hasattr(rgb, "tobytes") else bytes(rgb)
    stride = w * 3
    for row in range(h):
        o = row * (stride + 1)
        raw[o] = 0
        raw[o + 1:o + 1 + stride] = buf[row * stride:(row + 1) * stride]

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = (b"\x89PNG\r\n\x1a\n"
           + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(bytes(raw), 3))
           + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)


def motion_filter(bg_id: str, n_frames: int) -> str:
    """배경 움직임(Ken Burns) filtergraph — zoompan 표현식. still 이면 빈 문자열(정지)."""
    spec = BACKGROUNDS.get(bg_id) or BACKGROUNDS[DEFAULT_BG]
    motion = spec.get("motion", "zoom_in")
    n = max(1, int(n_frames))
    cx, cy = "iw/2-(iw/zoom/2)", "ih/2-(ih/zoom/2)"
    if motion == "zoom_in":
        return f"zoompan=z='min(1+0.06*on/{n},1.06)':x='{cx}':y='{cy}':d=1:s={W}x{H}:fps=30"
    if motion == "zoom_out":
        return f"zoompan=z='max(1.06-0.06*on/{n},1.0)':x='{cx}':y='{cy}':d=1:s={W}x{H}:fps=30"
    if motion == "pan_left":
        return f"zoompan=z='1.08':x='(iw-iw/zoom)*(1-on/{n})':y='{cy}':d=1:s={W}x{H}:fps=30"
    if motion == "pan_right":
        return f"zoompan=z='1.08':x='(iw-iw/zoom)*(on/{n})':y='{cy}':d=1:s={W}x{H}:fps=30"
    if motion == "drift_up":
        return f"zoompan=z='1.06':x='{cx}':y='(ih-ih/zoom)*(1-on/{n})':d=1:s={W}x{H}:fps=30"
    if motion == "drift_down":
        return f"zoompan=z='1.06':x='{cx}':y='(ih-ih/zoom)*(on/{n})':d=1:s={W}x{H}:fps=30"
    return ""


if __name__ == "__main__":
    import sys, time
    out = sys.argv[1] if len(sys.argv) > 1 else "bg_preview"
    import os
    os.makedirs(out, exist_ok=True)
    only = sys.argv[2] if len(sys.argv) > 2 else None
    t0 = time.time()
    ids = [only] if only else list(BACKGROUNDS)
    for i in ids:
        make_background_png(i, os.path.join(out, f"{i}.png"))
    print(f"{len(ids)} backgrounds → {out} in {time.time() - t0:.1f}s; total {len(BACKGROUNDS)}")
