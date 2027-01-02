// K-AI MUSIC — 비로그인 전체 공개 · 악보 전용(/score) · 한 줄 한도 게이지 (2026-12-31 개편)
// 실행: node --test tests/public-simplify-quota.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PLANS, FREE_BETA, planOf, studioEntitlement } from "../src/lib/plans.ts";
import { VIDEO_AUTO_MIN_SEC, VIDEO_AUTO_MAX_SEC } from "../src/lib/video/video-limits.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const scorePage = read("../src/app/score/page.tsx");
const scoreStudio = read("../src/components/ScoreStudioView.tsx");
const scorePanel = read("../src/components/ScorePanel.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");
const studioView = read("../src/components/studio/StudioView.tsx");
const blind = read("../src/components/BlindView.tsx");
const expert = read("../src/components/ExpertView.tsx");
const bgm = read("../src/components/BgmView.tsx");
const room = read("../src/components/RoomView.tsx");
const home = read("../src/components/HomeView.tsx");
const shell = read("../src/components/AppShell.tsx");
const quotaBar = read("../src/components/QuotaBar.tsx");
const session = read("../src/components/SessionProvider.tsx");
const login = read("../src/components/LoginDialog.tsx");
const limitsRoute = read("../src/app/api/limits/route.ts");
const studioQuotaRoute = read("../src/app/api/studio/quota/route.ts");
const videoQuotaRoute = read("../src/app/api/video/quota/route.ts");
const lyricsBox = read("../src/components/FullLyricsImport.tsx");

test("신규 /score — 전용 페이지 + 초간단 3단계(음원 → 부수 → 가사·만들기)", () => {
  assert.match(scorePage, /<ScoreStudioView \/>/);
  assert.match(scoreStudio, /data-score-step="1"/);
  assert.match(scoreStudio, /data-score-step="2"/);
  assert.match(scoreStudio, /data-score-step="3"/);
  // 부수 3장: 1부(멜로디) · 2부(S+A) · 4부(혼성 SATB)
  for (const id of ["solo", "duet", "satb"]) {
    assert.ok(scoreStudio.includes(`id: "${id}"`), `부수 ${id}`);
    assert.match(scoreStudio, new RegExp(`data-score-part-choice=\\{p\\.id\\}`));
  }
  assert.ok(scoreStudio.includes('big: "1부"') && scoreStudio.includes('big: "2부"') && scoreStudio.includes('big: "4부"'));
  assert.ok(scoreStudio.includes("혼성 SATB"));
  // 서버 계약 — 기존 업로드·악보 API 그대로, 권리·AI 활용 확인으로 개편된 권리 서약 상자(RightsConfirmBox)를 쓴다
  assert.match(scoreStudio, /\/api\/songs\/upload/);
  assert.match(scoreStudio, /\/api\/score/);
  assert.match(scoreStudio, /satb: part === "satb"/);
  assert.match(scoreStudio, /duet: part === "duet"/);
  assert.match(scoreStudio, /purpose: "score"/);
  assert.match(scoreStudio, /rights: buildRightsPayload\(rightsAnswers, rightsConsent\)/);
  assert.match(scoreStudio, /<RightsConfirmBox/);
  const rightsBox = read("../src/components/RightsConfirmBox.tsx");
  for (const attr of ["data-rights-membership", "data-rights-agree-rights", "data-rights-agree-trust", "data-rights-agree-notice", "data-rights-agree-penalty"]) {
    assert.ok(rightsBox.includes(attr), `권리 확인 상자에 ${attr} 가 없습니다`);
  }
  // 비로그인 — 버튼을 누를 때만 로그인 창 + 안내 문구
  assert.match(scoreStudio, /openLogin\("로그인하면 무료로 악보를 만들어 볼 수 있어요"\)/);
  assert.match(scoreStudio, /data-login-cta/);
  // 로그인 — 내 방 곡 선택 + 한도 게이지 + 결과(다운로드·편집기)
  assert.match(scoreStudio, /data-score-song-select/);
  assert.match(scoreStudio, /<QuotaBar[\s\S]{0,200}kind="score"/);
  assert.match(scoreStudio, /ScoreEditor/);
  assert.match(scoreStudio, /data-score-jobs/);
});

test("홈·내비 — 악보는 /score 로, 내 방 비로그인 바로가기 3개", () => {
  assert.match(home, /id: "score"[\s\S]{0,120}href: "\/score"/);
  assert.equal(home.includes('href: "/room?score=1"'), false);
  assert.match(shell, /prefix: "\/score", label: "🎼 악보 만들기"/);
  assert.match(shell, /href: "\/score", icon: "🎼", label: "악보 만들기"/);
  assert.match(shell, /data-nav-score-pill/);
  // 모바일 하단 탭은 5칸 유지
  assert.match(shell, /grid-cols-5/);
  assert.match(room, /data-room-public-links/);
  assert.match(room, /<Link href="\/score" className="btn-sub justify-center">/);
  assert.match(room, /<Link href="\/studio" className="btn-sub justify-center">/);
  assert.match(room, /<Link href="\/video" className="btn-sub justify-center">/);
  // 기존 /room?score=1 딥링크 유지
  assert.match(room, /params\.get\("score"\) === "1"/);
});

test("군더더기 접기 — ScorePanel · FullLyricsImportBox · VideoHubView · StudioView 는 긴 안내를 details 로", () => {
  assert.match(scorePanel, /<details[^>]*data-score-notice[\s\S]*?<summary[^>]*>ℹ️ 안내 · 한도 · 미지원 곡 · 출처/);
  assert.match(scorePanel, /data-score-arrangement/);
  // 편성 선택이 가사 상자보다 위에 온다
  assert.ok(scorePanel.indexOf("data-score-arrangement") < scorePanel.indexOf("data-score-lyrics-section"));
  assert.ok(scorePanel.indexOf("data-score-arrangement") < scorePanel.indexOf("<ScoreNotice />") + 3000);
  // 가사 상자 — 필수 배지·붙여넣기/파일 버튼·가사 칸은 위, 긴 설명은 details 안
  const lyricsMain = lyricsBox.indexOf("data-full-lyrics-main-actions");
  assert.ok(lyricsMain > 0);
  assert.ok(lyricsMain < lyricsBox.indexOf("data-full-lyrics-paste-input", lyricsMain));
  assert.ok(lyricsBox.indexOf("data-full-lyrics-paste-input", lyricsMain) < lyricsBox.indexOf("data-full-lyrics-help", lyricsMain));
  assert.match(lyricsBox, /<details[^>]*data-full-lyrics-help/);
  assert.match(lyricsBox, /data-full-lyrics-ai-fallback/);
  assert.match(lyricsBox, /data-full-lyrics-no-vocal/);
  // /video — 가사 준비·제작 방법·한도표가 모두 접이식
  assert.match(videoHub, /<details[\s\S]{0,200}data-full-lyrics-required="hub"/);
  assert.match(videoHub, /<details[^>]*data-video-methods/);
  assert.match(videoHub, /<details[^>]*data-video-limits/);
  // 첫 화면엔 카드 2장 + [바로 만들기]
  assert.match(videoHub, /data-video-choice="shortform"/);
  assert.match(videoHub, /data-video-choice="longform"/);
  assert.match(videoHub, /data-video-cta="longform"/);
  assert.match(videoHub, /바로 만들기/);
  assert.ok(videoHub.indexOf('data-video-choice="shortform"') < videoHub.indexOf('data-full-lyrics-required="hub"'));
  // /studio — 샘플·규격·베타 안내 접기
  assert.match(studioView, /<details[^>]*data-studio-demos/);
  assert.match(studioView, /<QuotaBar[\s\S]{0,160}kind="studio"/);
  // 스튜디오 시간 한도는 video-limits 단일 출처
  assert.equal(VIDEO_AUTO_MIN_SEC, 180);
  assert.equal(VIDEO_AUTO_MAX_SEC, 360);
});

test("비로그인 전체 공개 — /blind · /expert 는 예시 화면을 보여 주고 조작할 때만 로그인", () => {
  assert.match(blind, /data-blind-public/);
  assert.match(blind, /data-blind-example/);
  assert.match(blind, />예시</);
  assert.match(blind, /data-blind-example-submit/);
  assert.match(blind, /openLogin\("로그인하면 채점을 제출하고 곡당 100P를 받을 수 있어요"\)/);
  assert.equal(/if \(!user\) \{\s*return \(\s*<Card>\s*<SectionTitle title="🎧 블라인드 평가단" \/>\s*<p/.test(blind), false, "옛 빈 로그인 카드만 남으면 안 된다");
  assert.match(expert, /data-expert-public/);
  assert.match(expert, /data-expert-example/);
  assert.match(expert, /data-expert-example-submit/);
  assert.match(expert, /openLogin\("로그인하고 청취 인증 후 심사를 제출해 보세요"\)/);
  // 로그인 모달이 화면이 건넨 짧은 안내를 보여 준다
  assert.match(session, /setLoginMessage\(typeof message === "string"/);
  assert.match(login, /data-auth-message/);
  // BGM — 비로그인 그대로 두고 긴 설명은 접기
  assert.match(bgm, /<details className="mt-1\.5 text-\[0\.68rem\] leading-relaxed text-muted">/);
});

test("한 줄 한도 게이지 — 단일 출처(/api/limits · /api/studio/quota · /api/video/quota) + 색상 규칙", () => {
  // QuotaBar — guest / ok / warn / danger 규칙
  assert.match(quotaBar, /if \(left <= 0\) return "danger";/);
  assert.match(quotaBar, /if \(left <= 1\) return "warn";/);
  assert.match(quotaBar, /return "ok";/);
  assert.match(quotaBar, /로그인 시 무료 월 \$\{lim\}곡/);
  assert.match(quotaBar, /이번 달/);
  assert.match(quotaBar, /data-quota-bar=\{kind\}/);
  assert.match(quotaBar, /data-quota-tone=\{tone\}/);
  assert.match(quotaBar, /role=\{ariaNow !== null \? "progressbar" : undefined\}/);
  assert.match(quotaBar, /href="\/pricing"[\s\S]{0,220}data-quota-pricing/);
  assert.match(quotaBar, /var\(--green\)/);
  assert.match(quotaBar, /var\(--gold\)/);
  assert.match(quotaBar, /var\(--danger\)/);
  // 공개 한도 API — DB 표(score_plans · video_plans)와 plans.ts 를 그대로 읽는다
  assert.match(limitsRoute, /from\("score_plans"\)/);
  assert.match(limitsRoute, /from\("video_plans"\)/);
  assert.match(limitsRoute, /planOf\("free"\)/);
  assert.match(limitsRoute, /in\("plan", \["free", "general", "silver", "gold"\]\)/);
  // 스튜디오 한도 — planOf(user.plan).monthlyUploads + studio_jobs(dispatched·running·succeeded)
  assert.match(studioQuotaRoute, /planOf\(session\.user\.plan\)/);
  assert.match(studioQuotaRoute, /\.in\("status", \["dispatched", "running", "succeeded"\]\)/);
  assert.match(studioQuotaRoute, /unlimited: true/);
  // 영상 한도 — 서버 video_quota RPC 그대로
  assert.match(videoQuotaRoute, /rpc\("video_quota", \{ p_user: user \}\)/);
  // 영상 허브 한도표는 하드코딩 대신 /api/limits 에서 읽는다
  assert.match(videoHub, /fetch\("\/api\/limits"/);
  assert.equal(videoHub.includes('value: "무료 월 1곡 · 일반 5 · 실버 10 · 골드 15"'), false);
  // 숫자·베타 정책은 단일 출처 그대로
  assert.equal(FREE_BETA.periodLabel, "2026-12-16 ~ 2027-02-28");
  assert.equal(planOf("free", new Date("2027-01-01T00:00:00+09:00")).monthlyUploads, 5);
  assert.equal(planOf("general").monthlyUploads, PLANS.general.monthlyUploads);
  assert.equal(planOf("silver").monthlyUploads, PLANS.silver.monthlyUploads);
  assert.equal(planOf("gold").monthlyUploads, PLANS.gold.monthlyUploads);
  // 2027-01-02 법무 차단선 — 6스템(master_pro)은 요금제와 무관하게 신규 실행 불가(라이선스 검토 중)
  const stem6Blocked = studioEntitlement("silver", "master_pro");
  assert.equal(stem6Blocked.allowed, false);
  assert.equal(stem6Blocked.previewOnly, false);
  assert.ok(stem6Blocked.reason && stem6Blocked.reason.includes("6스템 분리는 라이선스 검토 중"));
  assert.equal(studioEntitlement("general", "quick_pro").previewOnly, true);
  assert.equal(studioEntitlement("silver", "quick_pro").allowed, true);
});
