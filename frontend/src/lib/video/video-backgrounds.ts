/**
 * K-AI MUSIC 완곡 영상 — 배경 80종(8개 카테고리 × 10종) 메타데이터 · 썸네일 스타일.
 *
 * 서버(/api/video 검증)와 화면(VideoPanel 썸네일)이 함께 쓴다. 엔진(kaimusic-video/engine/backgrounds.py)과
 * 같은 목록이며, `test_video_engine.py` 가 두 파일의 ID·이름·카테고리를 대조한다(직접 고치지 말고 함께 고칠 것).
 * 기존 gradient1~gradient4 ID 는 하위 호환으로 80종 안에 그대로 남아 있다.
 */

export type BgCategoryId = "nature" | "church" | "ballad" | "city" | "stage" | "space" | "sea" | "paper";
export type BgMotion = "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "drift_up" | "drift_down" | "still";

export interface BgGlow { x: number; y: number; r: number; c: string; a: number }

export interface BgSpec {
  id: string;
  name: string;
  cat: BgCategoryId;
  colors: string[];
  angle: number;
  glows: BgGlow[];
  vignette: number;
  effects: string[];
  motion: BgMotion;
  scrim: number;
}

export interface BgCategory { id: BgCategoryId; label: string; emoji: string }

export const BG_CATEGORIES: readonly BgCategory[] = [
  { id: "nature", label: "자연·계절", emoji: "🌿" },
  { id: "church", label: "교회·성가·빛", emoji: "🕊️" },
  { id: "ballad", label: "발라드·노을", emoji: "🌇" },
  { id: "city", label: "도시·야경", emoji: "🏙️" },
  { id: "stage", label: "무대·네온", emoji: "🎤" },
  { id: "space", label: "우주·몽환", emoji: "🌌" },
  { id: "sea", label: "바다·하늘", emoji: "🌊" },
  { id: "paper", label: "미니멀·종이", emoji: "📄" },
];

export const VIDEO_BACKGROUNDS: readonly BgSpec[] = [
  {
    id: 'nature_spring_blossom', name: "봄꽃 바람", cat: 'nature',
    colors: ["#3b1d3f", "#8d4f7a", "#f3b7c9", "#fdf1e7"], angle: 135,
    glows: [{ x: 0.75, y: 0.25, r: 0.5, c: '#ffd9e6', a: 0.35 }],
    vignette: 0.25, effects: ["petals", "bokeh"], motion: 'zoom_in', scrim: 0.28,
  },
  {
    id: 'nature_summer_forest', name: "여름 숲", cat: 'nature',
    colors: ["#071f16", "#14532d", "#2f8f5b", "#b9e6a0"], angle: 120,
    glows: [{ x: 0.3, y: 0.15, r: 0.55, c: '#d8ffb0', a: 0.3 }, { x: 0.8, y: 0.8, r: 0.4, c: '#1f7a4d', a: 0.25 }],
    vignette: 0.4, effects: ["rays"], motion: 'drift_up', scrim: 0.3,
  },
  {
    id: 'nature_autumn_maple', name: "가을 단풍", cat: 'nature',
    colors: ["#2a0e05", "#7a2a0a", "#d95f1a", "#ffc45c"], angle: 135,
    glows: [{ x: 0.7, y: 0.2, r: 0.5, c: '#ffd27a', a: 0.32 }],
    vignette: 0.3, effects: ["bokeh"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'nature_winter_snow', name: "겨울 눈밭", cat: 'nature',
    colors: ["#dfe9f5", "#b7cfe6", "#7fa4c8", "#3f5f82"], angle: 180,
    glows: [{ x: 0.5, y: 0.1, r: 0.6, c: '#ffffff', a: 0.4 }],
    vignette: 0.18, effects: ["snow"], motion: 'drift_down', scrim: 0.35,
  },
  {
    id: 'nature_morning_mist', name: "새벽 안개", cat: 'nature',
    colors: ["#192b33", "#3e6570", "#8fb3b8", "#dfecea"], angle: 100,
    glows: [{ x: 0.5, y: 0.62, r: 0.6, c: '#e8f6f2', a: 0.35 }],
    vignette: 0.22, effects: ["clouds", "hills"], motion: 'pan_right', scrim: 0.25,
  },
  {
    id: 'nature_sunflower', name: "해바라기 밭", cat: 'nature',
    colors: ["#1c2a08", "#4d6b12", "#c9a413", "#ffe066"], angle: 120,
    glows: [{ x: 0.78, y: 0.18, r: 0.45, c: '#fff0a0', a: 0.42 }],
    vignette: 0.24, effects: ["bokeh"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'nature_rainy_window', name: "비 오는 창가", cat: 'nature',
    colors: ["#0f1b26", "#243a4d", "#4a6b82", "#9db7c9"], angle: 160,
    glows: [{ x: 0.3, y: 0.7, r: 0.5, c: '#cfe3f0', a: 0.22 }],
    vignette: 0.32, effects: ["rain", "bokeh"], motion: 'drift_down', scrim: 0.32,
  },
  {
    id: 'nature_cherry_night', name: "벚꽃 야경", cat: 'nature',
    colors: ["#150a1f", "#3d1a4a", "#8c3a77", "#f2a7c3"], angle: 140,
    glows: [{ x: 0.5, y: 0.12, r: 0.55, c: '#ffd1e3', a: 0.3 }],
    vignette: 0.35, effects: ["stars", "petals"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'nature_green_hill', name: "초록 언덕", cat: 'nature',
    colors: ["#0d2a1c", "#1f6b43", "#61b878", "#d6f2c2"], angle: 110,
    glows: [{ x: 0.25, y: 0.2, r: 0.5, c: '#f2ffd9', a: 0.3 }],
    vignette: 0.25, effects: ["hills", "clouds"], motion: 'pan_left', scrim: 0.28,
  },
  {
    id: 'nature_persimmon_dusk', name: "감나무 황혼", cat: 'nature',
    colors: ["#1f0f08", "#5c2c12", "#c0621f", "#ffb85c"], angle: 135,
    glows: [{ x: 0.72, y: 0.3, r: 0.45, c: '#ffcf87', a: 0.3 }],
    vignette: 0.3, effects: ["bokeh"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'church_stained_glass', name: "스테인드글라스", cat: 'church',
    colors: ["#150d2e", "#3b2a6b", "#8e4ec6", "#ffd166"], angle: 125,
    glows: [{ x: 0.5, y: 0.25, r: 0.6, c: '#ffe6a8', a: 0.35 }],
    vignette: 0.35, effects: ["prism", "rays", "bokeh"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'church_candle_glow', name: "촛불 성당", cat: 'church',
    colors: ["#120904", "#3a1c0a", "#8a4a12", "#ffb347"], angle: 90,
    glows: [{ x: 0.5, y: 0.68, r: 0.35, c: '#ffd27a', a: 0.5 }, { x: 0.2, y: 0.3, r: 0.4, c: '#ff9e3d', a: 0.18 }],
    vignette: 0.45, effects: ["bokeh", "dust"], motion: 'still', scrim: 0.3,
  },
  {
    id: 'church_heaven_rays', name: "천상의 빛줄기", cat: 'church',
    colors: ["#1a1305", "#4a3310", "#b5892e", "#ffe9a8"], angle: 95,
    glows: [{ x: 0.5, y: 0.0, r: 0.7, c: '#fff3c4', a: 0.5 }],
    vignette: 0.3, effects: ["rays"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'church_choir_light', name: "성가대 빛", cat: 'church',
    colors: ["#2b2214", "#6b5532", "#c8ab6e", "#fff3d6"], angle: 130,
    glows: [{ x: 0.5, y: 0.3, r: 0.6, c: '#fff8e1', a: 0.35 }],
    vignette: 0.22, effects: ["bokeh"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'church_blue_rose', name: "푸른 장미창", cat: 'church',
    colors: ["#0a1030", "#1e2f7a", "#4b5fc9", "#b7c4ff"], angle: 140,
    glows: [{ x: 0.5, y: 0.28, r: 0.55, c: '#dfe6ff', a: 0.35 }],
    vignette: 0.38, effects: ["prism", "stars"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'church_dawn_prayer', name: "새벽 기도", cat: 'church',
    colors: ["#101a3a", "#3b3a7a", "#c06a9a", "#ffd7b0"], angle: 100,
    glows: [{ x: 0.5, y: 0.7, r: 0.55, c: '#ffd9c2', a: 0.3 }],
    vignette: 0.25, effects: ["clouds"], motion: 'pan_right', scrim: 0.28,
  },
  {
    id: 'church_white_organ', name: "하얀 오르간", cat: 'church',
    colors: ["#b9c0cc", "#dfe4ec", "#f5f2ea", "#ffffff"], angle: 160,
    glows: [{ x: 0.5, y: 0.2, r: 0.6, c: '#ffffff', a: 0.4 }],
    vignette: 0.2, effects: ["folds"], motion: 'still', scrim: 0.42,
  },
  {
    id: 'church_sunset_cross', name: "십자가 노을", cat: 'church',
    colors: ["#1a0c06", "#6b2410", "#d0622a", "#ffc46b"], angle: 90,
    glows: [{ x: 0.5, y: 0.55, r: 0.4, c: '#ffd27a', a: 0.45 }],
    vignette: 0.35, effects: ["rays"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'church_starlight_dome', name: "별빛 돔", cat: 'church',
    colors: ["#070b22", "#14204f", "#31448f", "#c7b273"], angle: 110,
    glows: [{ x: 0.5, y: 0.2, r: 0.5, c: '#ffe9a8', a: 0.3 }],
    vignette: 0.4, effects: ["stars", "rays"], motion: 'drift_up', scrim: 0.3,
  },
  {
    id: 'church_pastel_glory', name: "파스텔 영광", cat: 'church',
    colors: ["#5a4a7a", "#a98fc4", "#f0c7d8", "#fff1d6"], angle: 135,
    glows: [{ x: 0.5, y: 0.3, r: 0.6, c: '#fff6e5', a: 0.4 }],
    vignette: 0.18, effects: ["rays", "bokeh"], motion: 'zoom_in', scrim: 0.34,
  },
  {
    id: 'gradient2', name: "노을 핑크", cat: 'ballad',
    colors: ["#2b1055", "#c45a6a"], angle: 135,
    glows: [{ x: 0.7, y: 0.3, r: 0.5, c: '#ffcf9e', a: 0.25 }],
    vignette: 0.3, effects: ["bokeh"], motion: 'zoom_in', scrim: 0.28,
  },
  {
    id: 'ballad_amber_dusk', name: "황혼 앰버", cat: 'ballad',
    colors: ["#241206", "#6e3315", "#c96f2a", "#ffcf87"], angle: 130,
    glows: [{ x: 0.7, y: 0.35, r: 0.45, c: '#ffd89a', a: 0.35 }],
    vignette: 0.3, effects: ["clouds"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'ballad_rose_mist', name: "장미 안개", cat: 'ballad',
    colors: ["#3a1a2c", "#8d4266", "#d68fa8", "#ffe4e6"], angle: 140,
    glows: [{ x: 0.3, y: 0.25, r: 0.55, c: '#ffe3ea', a: 0.32 }],
    vignette: 0.25, effects: ["clouds", "petals"], motion: 'pan_left', scrim: 0.3,
  },
  {
    id: 'ballad_peach_sky', name: "복숭아 하늘", cat: 'ballad',
    colors: ["#4a2434", "#b96a7a", "#f3a58f", "#ffe1c2"], angle: 110,
    glows: [{ x: 0.75, y: 0.2, r: 0.5, c: '#fff0d8', a: 0.35 }],
    vignette: 0.22, effects: ["clouds"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'ballad_violet_dusk', name: "보랏빛 저녁", cat: 'ballad',
    colors: ["#1a0d33", "#4b2a72", "#8f5fb8", "#e8b8e0"], angle: 130,
    glows: [{ x: 0.3, y: 0.3, r: 0.5, c: '#f1d3ff', a: 0.3 }],
    vignette: 0.32, effects: ["stars"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'ballad_golden_hour', name: "골든 아워", cat: 'ballad',
    colors: ["#3b2208", "#94601a", "#e0a83c", "#ffe8a3"], angle: 120,
    glows: [{ x: 0.68, y: 0.28, r: 0.5, c: '#fff2be', a: 0.4 }],
    vignette: 0.28, effects: ["bokeh"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'ballad_blue_hour', name: "블루 아워", cat: 'ballad',
    colors: ["#0c1630", "#1f3566", "#4763a8", "#a9bce4"], angle: 120,
    glows: [{ x: 0.5, y: 0.65, r: 0.5, c: '#cfe0ff', a: 0.25 }],
    vignette: 0.3, effects: ["stars"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'ballad_cafe_warm', name: "카페의 밤", cat: 'ballad',
    colors: ["#1b110a", "#4a2c18", "#9a6438", "#f0c48d"], angle: 150,
    glows: [{ x: 0.3, y: 0.4, r: 0.5, c: '#ffd9a6', a: 0.35 }],
    vignette: 0.4, effects: ["bokeh"], motion: 'still', scrim: 0.3,
  },
  {
    id: 'ballad_rainy_ballad', name: "비 내리는 발라드", cat: 'ballad',
    colors: ["#141a26", "#2e3d52", "#5b738c", "#b3c6d6"], angle: 160,
    glows: [{ x: 0.5, y: 0.4, r: 0.5, c: '#d9e6f2', a: 0.22 }],
    vignette: 0.35, effects: ["rain"], motion: 'still', scrim: 0.32,
  },
  {
    id: 'ballad_crimson_sunset', name: "진홍 노을", cat: 'ballad',
    colors: ["#1c0507", "#6b1018", "#c9323a", "#ff9a6b"], angle: 120,
    glows: [{ x: 0.62, y: 0.42, r: 0.45, c: '#ffb08a', a: 0.4 }],
    vignette: 0.34, effects: ["clouds"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'city_neon_street', name: "네온 거리", cat: 'city',
    colors: ["#0a0a18", "#1b1b3a", "#7a2b8f", "#ff5fa2"], angle: 135,
    glows: [{ x: 0.25, y: 0.65, r: 0.4, c: '#ff6fb5', a: 0.35 }, { x: 0.8, y: 0.3, r: 0.4, c: '#49d6ff', a: 0.28 }],
    vignette: 0.38, effects: ["rain", "bokeh"], motion: 'pan_right', scrim: 0.32,
  },
  {
    id: 'city_skyline_night', name: "야경 스카이라인", cat: 'city',
    colors: ["#060a16", "#101f3a", "#1f3b6b", "#5a7fbf"], angle: 180,
    glows: [{ x: 0.7, y: 0.75, r: 0.45, c: '#ffcf87', a: 0.25 }],
    vignette: 0.3, effects: ["stars", "skyline"], motion: 'still', scrim: 0.3,
  },
  {
    id: 'city_rain_lights', name: "비 오는 도시 불빛", cat: 'city',
    colors: ["#0b0f1c", "#1d2338", "#3d3a66", "#b06ab3"], angle: 160,
    glows: [{ x: 0.4, y: 0.6, r: 0.5, c: '#ffb36b', a: 0.25 }, { x: 0.75, y: 0.35, r: 0.35, c: '#7fd7ff', a: 0.22 }],
    vignette: 0.36, effects: ["rain", "bokeh"], motion: 'drift_down', scrim: 0.32,
  },
  {
    id: 'city_taxi_glow', name: "택시 불빛", cat: 'city',
    colors: ["#120a05", "#2b1a0c", "#7a4a1a", "#ffb347"], angle: 130,
    glows: [{ x: 0.6, y: 0.6, r: 0.45, c: '#ffd27a', a: 0.4 }],
    vignette: 0.4, effects: ["bokeh", "rain"], motion: 'pan_left', scrim: 0.3,
  },
  {
    id: 'city_bridge_night', name: "한강 다리 야경", cat: 'city',
    colors: ["#050914", "#0f1d3a", "#26457a", "#7fa8e0"], angle: 175,
    glows: [{ x: 0.5, y: 0.62, r: 0.5, c: '#ffe0a8', a: 0.25 }],
    vignette: 0.3, effects: ["horizon", "skyline", "stars"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'city_cafe_window', name: "카페 창가", cat: 'city',
    colors: ["#1c120c", "#3f2718", "#8a5a34", "#e6b98a"], angle: 150,
    glows: [{ x: 0.25, y: 0.35, r: 0.5, c: '#ffd9a6', a: 0.38 }],
    vignette: 0.4, effects: ["bokeh", "rain"], motion: 'still', scrim: 0.3,
  },
  {
    id: 'city_subway_blur', name: "지하철 흐름", cat: 'city',
    colors: ["#0a0d14", "#1a2433", "#334a66", "#8fb2d9"], angle: 5,
    glows: [{ x: 0.8, y: 0.5, r: 0.4, c: '#bfe0ff', a: 0.22 }],
    vignette: 0.3, effects: ["streaks"], motion: 'pan_left', scrim: 0.32,
  },
  {
    id: 'city_rooftop_dusk', name: "옥상의 저녁", cat: 'city',
    colors: ["#141026", "#3a2b5c", "#7a5a8c", "#f0a87a"], angle: 110,
    glows: [{ x: 0.7, y: 0.35, r: 0.5, c: '#ffc8a0', a: 0.32 }],
    vignette: 0.3, effects: ["skyline", "clouds"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'city_harbor_lights', name: "항구 불빛", cat: 'city',
    colors: ["#050c16", "#0f2238", "#1f4468", "#7fb4d6"], angle: 170,
    glows: [{ x: 0.5, y: 0.68, r: 0.5, c: '#ffe0a8', a: 0.3 }],
    vignette: 0.32, effects: ["horizon", "bokeh", "stars"], motion: 'pan_left', scrim: 0.3,
  },
  {
    id: 'city_purple_night', name: "보랏빛 도시", cat: 'city',
    colors: ["#0d0820", "#2a1a52", "#5a3a9a", "#c39bff"], angle: 130,
    glows: [{ x: 0.4, y: 0.4, r: 0.5, c: '#d9b8ff', a: 0.3 }],
    vignette: 0.36, effects: ["stars", "skyline"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'gradient4', name: "골드 스튜디오", cat: 'stage',
    colors: ["#1a1408", "#b08d2b"], angle: 135,
    glows: [{ x: 0.5, y: 0.25, r: 0.5, c: '#ffd97a', a: 0.3 }],
    vignette: 0.32, effects: ["bokeh"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'stage_spotlight', name: "스포트라이트", cat: 'stage',
    colors: ["#0a0a12", "#1c1c2e", "#4a4a6a", "#fff2c4"], angle: 95,
    glows: [{ x: 0.5, y: 0.08, r: 0.55, c: '#fff6d0', a: 0.5 }],
    vignette: 0.45, effects: ["rays"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'stage_neon_pink', name: "핑크 네온", cat: 'stage',
    colors: ["#12051a", "#3a0f4a", "#a01f7a", "#ff6fd8"], angle: 125,
    glows: [{ x: 0.3, y: 0.4, r: 0.45, c: '#ff7fe0', a: 0.4 }, { x: 0.8, y: 0.6, r: 0.35, c: '#6fb8ff', a: 0.25 }],
    vignette: 0.38, effects: ["bokeh", "rain"], motion: 'pan_left', scrim: 0.32,
  },
  {
    id: 'stage_cyan_laser', name: "시안 레이저", cat: 'stage',
    colors: ["#04121a", "#0a2e3a", "#0f7a8a", "#6ff0ff"], angle: 130,
    glows: [{ x: 0.5, y: 0.5, r: 0.5, c: '#8ff8ff', a: 0.35 }],
    vignette: 0.4, effects: ["rays", "streaks"], motion: 'zoom_out', scrim: 0.32,
  },
  {
    id: 'stage_concert_purple', name: "콘서트 퍼플", cat: 'stage',
    colors: ["#0e0620", "#2a1260", "#5c2bb0", "#c08cff"], angle: 140,
    glows: [{ x: 0.25, y: 0.3, r: 0.4, c: '#a06bff', a: 0.4 }, { x: 0.78, y: 0.55, r: 0.4, c: '#ff6bd0', a: 0.3 }],
    vignette: 0.38, effects: ["bokeh", "stars"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'stage_gold_mic', name: "골드 마이크", cat: 'stage',
    colors: ["#170f04", "#4a3210", "#a67c1e", "#ffdf8a"], angle: 110,
    glows: [{ x: 0.5, y: 0.3, r: 0.5, c: '#fff0b0', a: 0.42 }],
    vignette: 0.34, effects: ["rays", "bokeh"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'stage_red_curtain', name: "붉은 무대막", cat: 'stage',
    colors: ["#1a0406", "#5a0c12", "#a81b24", "#ff6b5a"], angle: 90,
    glows: [{ x: 0.5, y: 0.1, r: 0.5, c: '#ffb09a', a: 0.3 }],
    vignette: 0.4, effects: ["folds"], motion: 'still', scrim: 0.32,
  },
  {
    id: 'stage_disco_glow', name: "디스코 글로우", cat: 'stage',
    colors: ["#12051f", "#3a1560", "#7a2bb8", "#ffd166"], angle: 135,
    glows: [{ x: 0.3, y: 0.3, r: 0.4, c: '#ff6bd0', a: 0.35 }, { x: 0.7, y: 0.65, r: 0.4, c: '#5fe0ff', a: 0.3 }],
    vignette: 0.36, effects: ["bokeh", "stars"], motion: 'zoom_in', scrim: 0.32,
  },
  {
    id: 'stage_blue_beam', name: "푸른 빔", cat: 'stage',
    colors: ["#030a18", "#0a1f4a", "#1a4f9a", "#7fb8ff"], angle: 100,
    glows: [{ x: 0.5, y: 0.0, r: 0.6, c: '#9fd0ff', a: 0.5 }],
    vignette: 0.4, effects: ["rays"], motion: 'zoom_out', scrim: 0.32,
  },
  {
    id: 'stage_fire_gradient', name: "불꽃 그라데이션", cat: 'stage',
    colors: ["#150404", "#4a0f08", "#c2361a", "#ffb347"], angle: 125,
    glows: [{ x: 0.6, y: 0.7, r: 0.45, c: '#ffcf6b', a: 0.42 }],
    vignette: 0.35, effects: ["bokeh", "dust"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'gradient1', name: "미드나잇 블루", cat: 'space',
    colors: ["#0b1026", "#3a1c71"], angle: 135,
    glows: [{ x: 0.3, y: 0.25, r: 0.55, c: '#8a7dff', a: 0.28 }],
    vignette: 0.35, effects: ["stars"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'space_starry_night', name: "별이 빛나는 밤", cat: 'space',
    colors: ["#04081a", "#0c1a44", "#1e3a8a", "#93c5fd"], angle: 120,
    glows: [{ x: 0.6, y: 0.25, r: 0.5, c: '#bfdbfe', a: 0.25 }],
    vignette: 0.36, effects: ["stars", "bokeh"], motion: 'drift_up', scrim: 0.3,
  },
  {
    id: 'space_galaxy', name: "은하수", cat: 'space',
    colors: ["#070417", "#1a0f45", "#4a2a8f", "#c4a7ff"], angle: 140,
    glows: [{ x: 0.35, y: 0.45, r: 0.55, c: '#d9c4ff', a: 0.32 }],
    vignette: 0.36, effects: ["stars", "clouds"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'space_nebula_pink', name: "핑크 성운", cat: 'space',
    colors: ["#10041a", "#3f0e52", "#a02a8a", "#ffb3e6"], angle: 130,
    glows: [{ x: 0.65, y: 0.35, r: 0.5, c: '#ffc4ec', a: 0.38 }],
    vignette: 0.35, effects: ["clouds", "stars"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'space_aurora', name: "오로라", cat: 'space',
    colors: ["#030f12", "#0a2e33", "#127a6a", "#8ff0c0"], angle: 110,
    glows: [{ x: 0.4, y: 0.2, r: 0.55, c: '#b6ffd9', a: 0.35 }],
    vignette: 0.36, effects: ["rays", "stars"], motion: 'drift_up', scrim: 0.3,
  },
  {
    id: 'space_moonlight', name: "달빛", cat: 'space',
    colors: ["#0a1020", "#1c2c4a", "#4a628a", "#e6eefc"], angle: 105,
    glows: [{ x: 0.72, y: 0.25, r: 0.35, c: '#f4f8ff', a: 0.5 }],
    vignette: 0.35, effects: ["stars", "bokeh"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'space_meteor', name: "유성우", cat: 'space',
    colors: ["#050818", "#101c42", "#26387a", "#a8c4ff"], angle: 145,
    glows: [{ x: 0.3, y: 0.2, r: 0.45, c: '#c4d8ff', a: 0.28 }],
    vignette: 0.36, effects: ["stars", "streaks"], motion: 'pan_left', scrim: 0.3,
  },
  {
    id: 'space_dreamy_violet', name: "몽환 보라", cat: 'space',
    colors: ["#120b2a", "#3a2a72", "#7a5fc4", "#e4c8ff"], angle: 135,
    glows: [{ x: 0.5, y: 0.4, r: 0.6, c: '#f0e0ff', a: 0.32 }],
    vignette: 0.3, effects: ["bokeh", "clouds"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'space_cosmic_teal', name: "코스믹 틸", cat: 'space',
    colors: ["#031416", "#0a3a40", "#127a80", "#7fe6e0"], angle: 130,
    glows: [{ x: 0.4, y: 0.35, r: 0.5, c: '#a8fff4', a: 0.3 }],
    vignette: 0.36, effects: ["stars", "clouds"], motion: 'drift_up', scrim: 0.3,
  },
  {
    id: 'space_stardust', name: "스타더스트", cat: 'space',
    colors: ["#0a0618", "#24104a", "#5a3a9a", "#ffd9a8"], angle: 140,
    glows: [{ x: 0.5, y: 0.5, r: 0.55, c: '#ffe3c0', a: 0.3 }],
    vignette: 0.34, effects: ["dust", "stars"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'gradient3', name: "딥 틸 블루", cat: 'sea',
    colors: ["#051923", "#0582ca"], angle: 135,
    glows: [{ x: 0.5, y: 0.6, r: 0.5, c: '#6fd0ff', a: 0.28 }],
    vignette: 0.32, effects: ["horizon"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'sea_blue_ocean', name: "푸른 바다", cat: 'sea',
    colors: ["#04121f", "#0a3555", "#1a6b9a", "#7fd0f0"], angle: 150,
    glows: [{ x: 0.5, y: 0.35, r: 0.55, c: '#bff0ff', a: 0.3 }],
    vignette: 0.3, effects: ["horizon", "waves"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'sea_sunset_wave', name: "노을 파도", cat: 'sea',
    colors: ["#1a0820", "#5a1c4a", "#c04a5a", "#ffb07a"], angle: 120,
    glows: [{ x: 0.5, y: 0.58, r: 0.5, c: '#ffd09a', a: 0.42 }],
    vignette: 0.3, effects: ["horizon", "waves"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'sea_emerald_bay', name: "에메랄드 만", cat: 'sea',
    colors: ["#041a18", "#0a4a42", "#179a86", "#8ff0d0"], angle: 145,
    glows: [{ x: 0.6, y: 0.4, r: 0.5, c: '#c4ffe8', a: 0.3 }],
    vignette: 0.3, effects: ["horizon", "waves"], motion: 'pan_left', scrim: 0.3,
  },
  {
    id: 'sea_sky_clouds', name: "하늘 구름", cat: 'sea',
    colors: ["#2a5a9a", "#5a8fc8", "#9cc4e8", "#eaf4ff"], angle: 100,
    glows: [{ x: 0.3, y: 0.2, r: 0.5, c: '#ffffff', a: 0.4 }],
    vignette: 0.2, effects: ["clouds"], motion: 'pan_right', scrim: 0.34,
  },
  {
    id: 'sea_turquoise_lagoon', name: "청록 라군", cat: 'sea',
    colors: ["#04202a", "#0a5a66", "#1aa0a8", "#9ff0e4"], angle: 150,
    glows: [{ x: 0.4, y: 0.3, r: 0.5, c: '#d0fff8', a: 0.32 }],
    vignette: 0.28, effects: ["horizon", "waves", "bokeh"], motion: 'zoom_in', scrim: 0.3,
  },
  {
    id: 'sea_starry_horizon', name: "별빛 수평선", cat: 'sea',
    colors: ["#030814", "#0a1a3a", "#16366a", "#8fb8ff"], angle: 175,
    glows: [{ x: 0.5, y: 0.6, r: 0.45, c: '#cfe0ff', a: 0.3 }],
    vignette: 0.32, effects: ["stars", "horizon"], motion: 'drift_down', scrim: 0.3,
  },
  {
    id: 'sea_morning_glitter', name: "아침 물빛", cat: 'sea',
    colors: ["#16324a", "#3a6a8a", "#8ab8c8", "#ffe9c4"], angle: 130,
    glows: [{ x: 0.65, y: 0.4, r: 0.45, c: '#fff2d8', a: 0.4 }],
    vignette: 0.24, effects: ["horizon", "waves"], motion: 'pan_right', scrim: 0.3,
  },
  {
    id: 'sea_deep_navy', name: "깊은 바다", cat: 'sea',
    colors: ["#01060f", "#041428", "#0a2e52", "#4a86b8"], angle: 165,
    glows: [{ x: 0.5, y: 0.3, r: 0.5, c: '#6fa8d8', a: 0.22 }],
    vignette: 0.4, effects: ["waves", "dust"], motion: 'drift_down', scrim: 0.32,
  },
  {
    id: 'sea_pink_horizon', name: "분홍 수평선", cat: 'sea',
    colors: ["#2a1440", "#7a3a7a", "#d67a9a", "#ffd9c4"], angle: 110,
    glows: [{ x: 0.5, y: 0.58, r: 0.5, c: '#ffe4d0', a: 0.4 }],
    vignette: 0.26, effects: ["horizon", "clouds"], motion: 'zoom_out', scrim: 0.3,
  },
  {
    id: 'paper_ivory', name: "크림 아이보리", cat: 'paper',
    colors: ["#f5efe2", "#e8dcc6", "#d6c4a6"], angle: 145,
    glows: [{ x: 0.3, y: 0.25, r: 0.5, c: '#fffaf0', a: 0.35 }],
    vignette: 0.14, effects: [], motion: 'still', scrim: 0.5,
  },
  {
    id: 'paper_linen', name: "리넨 베이지", cat: 'paper',
    colors: ["#e9dfd0", "#d6c6b0", "#b8a488"], angle: 160,
    glows: [{ x: 0.7, y: 0.3, r: 0.5, c: '#fbf5ea', a: 0.3 }],
    vignette: 0.16, effects: ["folds"], motion: 'still', scrim: 0.5,
  },
  {
    id: 'paper_sage', name: "세이지 그린", cat: 'paper',
    colors: ["#dfe8d8", "#bfd0b4", "#8fa88a"], angle: 150,
    glows: [{ x: 0.35, y: 0.3, r: 0.5, c: '#f4faee', a: 0.32 }],
    vignette: 0.16, effects: [], motion: 'still', scrim: 0.5,
  },
  {
    id: 'paper_blush', name: "블러시 핑크", cat: 'paper',
    colors: ["#f7e3e3", "#edc9cd", "#d9a3ac"], angle: 140,
    glows: [{ x: 0.65, y: 0.3, r: 0.5, c: '#fff3f3', a: 0.32 }],
    vignette: 0.14, effects: ["petals"], motion: 'still', scrim: 0.5,
  },
  {
    id: 'paper_sky', name: "스카이 페이퍼", cat: 'paper',
    colors: ["#e2ecf7", "#c2d6ea", "#93b3d1"], angle: 155,
    glows: [{ x: 0.4, y: 0.25, r: 0.5, c: '#f8fbff', a: 0.32 }],
    vignette: 0.15, effects: ["clouds"], motion: 'pan_right', scrim: 0.5,
  },
  {
    id: 'paper_charcoal', name: "차콜 미니멀", cat: 'paper',
    colors: ["#1a1c20", "#2c3038", "#474d58", "#8a919e"], angle: 140,
    glows: [{ x: 0.5, y: 0.25, r: 0.5, c: '#aab2c0', a: 0.2 }],
    vignette: 0.3, effects: [], motion: 'zoom_in', scrim: 0.34,
  },
  {
    id: 'paper_kraft', name: "크라프트 종이", cat: 'paper',
    colors: ["#c9a97a", "#b08a58", "#8a6a3e", "#5f4726"], angle: 150,
    glows: [{ x: 0.35, y: 0.3, r: 0.5, c: '#e6c896', a: 0.32 }],
    vignette: 0.2, effects: ["folds"], motion: 'still', scrim: 0.45,
  },
  {
    id: 'paper_cloud', name: "구름 화이트", cat: 'paper',
    colors: ["#eef1f5", "#d6dde6", "#b4c0cf"], angle: 130,
    glows: [{ x: 0.5, y: 0.25, r: 0.55, c: '#ffffff', a: 0.4 }],
    vignette: 0.14, effects: ["clouds"], motion: 'drift_down', scrim: 0.5,
  },
  {
    id: 'paper_mint', name: "민트 페이퍼", cat: 'paper',
    colors: ["#e3f3ec", "#c2e4d8", "#94c7b8"], angle: 150,
    glows: [{ x: 0.65, y: 0.3, r: 0.5, c: '#f6fffb', a: 0.32 }],
    vignette: 0.14, effects: [], motion: 'still', scrim: 0.5,
  },
  {
    id: 'paper_lavender', name: "라벤더 페이퍼", cat: 'paper',
    colors: ["#ece6f5", "#d2c6e8", "#ab98cf"], angle: 145,
    glows: [{ x: 0.35, y: 0.3, r: 0.5, c: '#faf7ff', a: 0.32 }],
    vignette: 0.15, effects: ["petals"], motion: 'still', scrim: 0.5,
  },
];

export const DEFAULT_BG = 'gradient1';

const BG_BY_ID: Record<string, BgSpec> = Object.fromEntries(VIDEO_BACKGROUNDS.map((b) => [b.id, b]));

export const VIDEO_BACKGROUND_IDS: readonly string[] = VIDEO_BACKGROUNDS.map((b) => b.id);

export function getBackground(id: string | null | undefined): BgSpec | undefined {
  return id ? BG_BY_ID[id] : undefined;
}

/** 서버 검증용 — 80종 ID 중 하나인가(커버·내 영상은 별도 값 'cover' / 'video') */
export function isVideoBackground(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(BG_BY_ID, id);
}

export function backgroundsByCategory(cat: BgCategoryId): BgSpec[] {
  return VIDEO_BACKGROUNDS.filter((b) => b.cat === cat);
}

export function backgroundLabel(id: string): string {
  const b = getBackground(id);
  if (!b) return id === 'cover' ? '🖼️ 커버 이미지' : id === 'video' ? '🎬 내 배경 영상' : id;
  const c = BG_CATEGORIES.find((x) => x.id === b.cat);
  return `${c ? c.emoji + ' ' : ''}${b.name}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = String(hex || '').replace('#', '');
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

/**
 * 배경 썸네일용 CSS 배경(그라데이션 + 빛 번짐 + 비네팅) — 엔진이 그리는 PNG 캔버스와 같은 팔레트/방향/빛 위치를 쓴다.
 * 화면에서는 CSSProperties 로 캐스팅해 style={{ ...backgroundThumbStyle(bg) }} 로 쓴다.
 */
export function backgroundThumbStyle(bg: BgSpec): Record<string, string> {
  const layers: string[] = [];
  for (const g of bg.glows) {
    layers.push(`radial-gradient(circle at ${(g.x * 100).toFixed(1)}% ${(g.y * 100).toFixed(1)}%, ${rgba(g.c, g.a)} 0%, ${rgba(g.c, 0)} ${(g.r * 100).toFixed(0)}%)`);
  }
  layers.push(`radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,${(0.6 * bg.vignette).toFixed(3)}) 100%)`);
  layers.push(`linear-gradient(${bg.angle}deg, ${bg.colors.join(', ')})`);
  return { backgroundImage: layers.join(', '), backgroundColor: bg.colors[0] };
}

/** 아래쪽 자막 스크림 미리보기 농도(카드 하단 어두움) */
export function scrimAlpha(bg: BgSpec): number {
  return Math.max(0, Math.min(1, bg.scrim));
}

/** 선행 표시(lead) 선택지 — 초. 노래 시작보다 이만큼 먼저 자막이 뜬다(기본 0.5초) */
export const LEAD_OPTIONS = [0, 0.3, 0.5, 0.8, 1.2] as const;
export const DEFAULT_LEAD_SEC = 0.5;

/** 서버·엔진 공통 — 허용된 선행 값으로 보정 */
export function normalizeLeadSec(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_LEAD_SEC;
  return (LEAD_OPTIONS as readonly number[]).reduce((best, o) => (Math.abs(o - n) < Math.abs(best - n) ? o : best), DEFAULT_LEAD_SEC);
}
