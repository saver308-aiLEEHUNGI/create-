// K-AI MUSIC 고객 눈높이 체험(2027-01-01) — 매장 BGM · 헤더 중복 · 숏폼 카드 안내
// 실행: node --test tests/customer-walk-20270101.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const bgm = read("../src/components/BgmView.tsx");
const shell = read("../src/components/AppShell.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");

test("/bgm — 되는 장르를 먼저, 안 되는 업종·시간대는 ‘준비 중’이라고 그 자리에서 알려 준다", () => {
  // 장르 칩 줄이 업종·시간대 줄보다 위에 온다
  const genreIdx = bgm.indexOf("GENRES.map((g) => (");
  const industryIdx = bgm.indexOf("INDUSTRIES.map((i) => (");
  const timeIdx = bgm.indexOf("TIMES.map((t) => (");
  assert.ok(genreIdx > 0 && industryIdx > genreIdx && timeIdx > industryIdx, "장르 → 업종 → 시간대 순서");
  assert.ok(bgm.includes("🎵 장르 — 누르면 바로 곡이 바뀌어요"));
  assert.ok(bgm.includes("(준비 중 — 지금은 눌러도 곡이 바뀌지 않아요)"));
  // 눌렀을 때 왜 그대로인지 안내
  assert.match(bgm, /const \[filterNotice, setFilterNotice\] = useState<string \| null>\(null\);/);
  assert.equal((bgm.match(/업종·시간대별 곡 편성은 아직 준비 중이에요 — 지금은 위 \[🎵 장르\]로 골라 주세요\./g) || []).length, 2);
  assert.match(bgm, /data-bgm-filter-notice role="status"/);
  // 업종·시간대를 눌러도 장르 필터 요청은 그대로 나간다(회귀 방지)
  assert.match(bgm, /\/api\/bgm\/tracks\?industry=\$\{industry\}&timeSlot=\$\{timeSlot\}&genre=\$\{encodeURIComponent\(genre\)\}/);
});

test("헤더 — 모바일 보조 메뉴의 중복 💳 요금제 알약 제거 · /studio?sph=1 화면 이름은 가사·프롬프트 도우미", () => {
  assert.ok(!shell.includes("data-nav-pricing-pill"));
  assert.match(shell, /data-nav-pricing\b/);
  assert.match(shell, /data-nav-pricing-side/);
  // ?sph=1 이면 데스크톱 화면 이름을 바꾼다
  assert.match(shell, /const \[helperOnlyView, setHelperOnlyView\] = useState\(false\);/);
  assert.match(shell, /pathname \|\| ""\)\.startsWith\("\/studio"\) && params\.get\("sph"\) === "1"/);
  assert.match(shell, /\{helperOnlyView \? "✍️ 가사·프롬프트 도우미" : pageLabelOf\(pathname \|\| "\/"\)\}/);
  assert.match(shell, /window\.addEventListener\("kaim:location-label", read\)/);
  // 화면 이름이 바뀌면(sphOnly) StudioView 가 kaim:location-label 로 알려 준다
  const studio = read("../src/components/studio/StudioView.tsx");
  assert.match(studio, /window\.dispatchEvent\(new Event\("kaim:location-label"\)\);\s*\n\s*\}, \[sphOnly\]\);/);
});

test("/video — 숏폼 카드는 ‘다른 앱 · 새 탭’이라고 밝히고, 완곡 영상 카드는 그대로 ‘바로 만들기’", () => {
  assert.ok(videoHub.includes("🎬 K-AI MUSIC 숏폼 MV 메이커(별도 앱) — 새 탭에서 열려요. 아래 완곡 가사 영상은 이 화면 안에서 바로 만들어요."));
  assert.ok(videoHub.includes("🎬 숏폼 MV 메이커 열기 (새 탭) ↗"));
  assert.ok(videoHub.includes("🎬 바로 만들기"));
  assert.match(videoHub, /data-shortform-app-note/);
  // 숏폼 링크는 새 탭 + noopener noreferrer 그대로
  const card = videoHub.slice(videoHub.indexOf('data-video-choice="shortform"'), videoHub.indexOf('data-video-choice="longform"'));
  assert.ok(card.includes('target="_blank"'));
  assert.ok(card.includes('rel="noopener noreferrer"'));
});

test("/bgm — 준비 중인 업종·시간대 버튼은 선택 색이 바뀌지 않는다 (눌러도 적용되지 않는 걸 색으로 속이지 않기)", () => {
  const ind = bgm.slice(bgm.indexOf("INDUSTRIES.map((i) => ("), bgm.indexOf("TIMES.map((t) => ("));
  const tim = bgm.slice(bgm.indexOf("TIMES.map((t) => ("), bgm.indexOf("filterNotice ? ("));
  for (const block of [ind, tim]) {
    assert.ok(block.includes('aria-disabled="true"'));
    assert.ok(block.includes("cursor-not-allowed"));
    assert.ok(!block.includes("border-primary bg-primary-soft text-primary"), "눌러도 안 되는 필터가 선택된 척하면 안 된다");
    assert.ok(block.includes("setFilterNotice("));
  }
  assert.ok(!bgm.includes("setIndustry(i.id)"));
  assert.ok(!bgm.includes("setTimeSlot(t.id)"));
});
