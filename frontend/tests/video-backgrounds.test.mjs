// 완곡 영상 배경 80종(8 카테고리 × 10종) · 선행 표시 옵션 단위 시험
// 실행: node --test tests/video-backgrounds.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  BG_CATEGORIES,
  VIDEO_BACKGROUNDS,
  VIDEO_BACKGROUND_IDS,
  DEFAULT_BG,
  DEFAULT_LEAD_SEC,
  LEAD_OPTIONS,
  backgroundLabel,
  backgroundThumbStyle,
  backgroundsByCategory,
  getBackground,
  isVideoBackground,
  normalizeLeadSec,
  scrimAlpha,
} from "../src/lib/video/video-backgrounds.ts";

test("배경 80종 — 8개 카테고리 × 10종 · ID 고유 · 예전 gradient1~4 하위 호환", () => {
  assert.equal(BG_CATEGORIES.length, 8);
  assert.equal(VIDEO_BACKGROUNDS.length, 80);
  assert.equal(new Set(VIDEO_BACKGROUND_IDS).size, 80);
  for (const c of BG_CATEGORIES) {
    assert.equal(backgroundsByCategory(c.id).length, 10, c.id);
  }
  for (const legacy of ["gradient1", "gradient2", "gradient3", "gradient4"]) {
    assert.equal(isVideoBackground(legacy), true, legacy);
    assert.ok(getBackground(legacy)?.name);
  }
  assert.equal(DEFAULT_BG, "gradient1");
  assert.equal(isVideoBackground("cover"), false);
  assert.equal(isVideoBackground("없는배경"), false);
});

test("배경 스펙 — 한글 이름 · 2~4색 팔레트 · 글로우/비네팅/움직임 파라미터 범위", () => {
  const motions = new Set(["zoom_in", "zoom_out", "pan_left", "pan_right", "drift_up", "drift_down", "still"]);
  for (const b of VIDEO_BACKGROUNDS) {
    assert.match(b.name, /[가-힣]/, b.id);
    assert.ok(b.colors.length >= 2 && b.colors.length <= 4, b.id);
    for (const c of b.colors) assert.match(c, /^#[0-9a-f]{6}$/i, `${b.id} ${c}`);
    assert.ok(b.angle >= 0 && b.angle <= 360, b.id);
    assert.ok(b.vignette >= 0 && b.vignette <= 1, b.id);
    assert.ok(b.scrim >= 0 && b.scrim <= 1, b.id);
    assert.ok(motions.has(b.motion), `${b.id} ${b.motion}`);
    for (const g of b.glows) {
      assert.ok(g.x >= 0 && g.x <= 1 && g.y >= 0 && g.y <= 1, b.id);
      assert.ok(g.r > 0 && g.r <= 1, b.id);
      assert.ok(g.a >= 0 && g.a <= 1, b.id);
    }
  }
  assert.equal(new Set(VIDEO_BACKGROUNDS.map((b) => b.name)).size, 80); // 이름도 고유
});

test("썸네일 스타일 · 라벨", () => {
  const b = getBackground("nature_autumn_maple");
  assert.ok(b);
  const st = backgroundThumbStyle(b);
  assert.match(st.backgroundImage, /linear-gradient\(135deg, #2a0e05/);
  assert.match(st.backgroundImage, /radial-gradient/);
  assert.equal(st.backgroundColor, "#2a0e05");
  assert.match(backgroundLabel("nature_autumn_maple"), /가을 단풍/);
  assert.equal(backgroundLabel("cover"), "🖼️ 커버 이미지");
  assert.ok(scrimAlpha(b) > 0);
});

test("선행 표시 옵션 — 기본 0.5초 · 허용값으로 보정", () => {
  assert.equal(DEFAULT_LEAD_SEC, 0.5);
  assert.deepEqual([...LEAD_OPTIONS], [0, 0.3, 0.5, 0.8, 1.2]);
  assert.equal(normalizeLeadSec(undefined), 0.5);
  assert.equal(normalizeLeadSec(0), 0);
  assert.equal(normalizeLeadSec("0.8"), 0.8);
  assert.equal(normalizeLeadSec(0.45), 0.5);
  assert.equal(normalizeLeadSec(99), 1.2);
  assert.equal(normalizeLeadSec(-3), 0);
  assert.equal(normalizeLeadSec("abc"), 0.5);
});
