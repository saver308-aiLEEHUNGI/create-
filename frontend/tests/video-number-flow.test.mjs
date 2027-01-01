// 🎬 숏폼에서 롱폼까지 (/video 허브 · 완곡 VideoPanel) — 맨 윗줄 번호순 안내 ↔ 아래 ①~⑤ 블록 1:1 일치
// 실행: node --test tests/video-number-flow.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const hub = read("../src/components/VideoHubView.tsx");
const panel = read("../src/components/VideoPanel.tsx");
const css = read("../src/app/globals.css");

test("VideoHubView — 맨 윗줄 제작 순서 5단계(① 형식 → ② 음원 → ③ 가사·싱크 → ④ 배경·만들기 → ⑤ 저장·유튜브)", () => {
  const arr = hub.slice(hub.indexOf("const HUB_FLOW"), hub.indexOf("const LIMIT_ROWS"));
  const titles = [...arr.matchAll(/title: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(titles, ["형식 고르기", "음원·곡 준비", "전체 가사·싱크", "배경·만들기", "저장·유튜브"]);
  const ns = [...arr.matchAll(/\{ n: (\d+),/g)].map((m) => Number(m[1]));
  assert.deepEqual(ns, [1, 2, 3, 4, 5]);
  // 안내 카드가 첫 화면(제목·한도 게이지 다음)이자 카드 2장보다 위
  assert.ok(hub.indexOf("data-video-hub-flow") > 0);
  assert.ok(hub.indexOf("data-video-hub-flow") < hub.indexOf('data-video-choice="shortform"'));
  // 안내 카드 버튼은 번호를 그대로 달고 그 단계로 스크롤한다
  assert.match(hub, /data-vh-flow=\{s\.n\} onClick=\{\(\) => scrollToHubStep\(s\.n\)\}/);
  assert.match(hub, /querySelector\(`\[data-vh-step="\$\{n\}"\]`\)/);
  assert.ok(hub.includes('🎬 숏폼에서 롱폼까지 · 제작 순서'));
  // ⑤ 안내 문구 — 아직 안 되는 유튜브 업로드를 되는 것처럼 쓰지 않는다 (클로드 r1 필수 2)
  assert.ok(arr.includes('desc: "MP4 내 파일로 저장 · 유튜브 업로드는 준비 중"') && !arr.includes("본인 유튜브 비공개 업로드"));
});

test("VideoHubView — 아래 본문이 ①→⑤ 순서 그대로이고 각 번호 블록 안에 그 단계 내용이 있다", () => {
  const at = (n) => hub.indexOf(`data-vh-step="${n}"`);
  const idx = [1, 2, 3, 4, 5].map(at);
  for (let i = 0; i < idx.length; i++) assert.ok(idx[i] > 0, `data-vh-step="${i + 1}" 있어야 한다`);
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i - 1] < idx[i], `${i}번 블록이 ${i + 1}번보다 위`);
  const seg = (n, end) => hub.slice(at(n), end ? at(end) : hub.length);
  // ① 형식 고르기 — 카드 2장 + 바로 만들기
  const s1 = seg(1, 2);
  assert.ok(s1.includes('data-video-choice="shortform"') && s1.includes('data-video-choice="longform"'));
  assert.ok(s1.includes('data-video-cta="longform"'));
  // ② 음원·곡 준비 — 내 방 곡 고르기 · SongHub · WorkflowSteps · 스튜디오 링크
  const s2 = seg(2, 3);
  assert.ok(s2.includes("data-video-song-select") && s2.includes("<SongHub songId={selectedSongId || undefined}"));
  assert.ok(s2.includes("<WorkflowSteps plain />") && s2.includes("data-video-go-studio"));
  // ②에서 고른 곡을 ③·④까지 그대로 들고 간다 (클로드 r1 필수 1)
  assert.ok(hub.includes("const longformHref = selectedSongId"));
  assert.ok(hub.includes("`/room?video=1&songId=${encodeURIComponent(selectedSongId)}#video-deeplink`"));
  // ③ 전체 가사·싱크(필수) — 접이식 details
  const s3 = seg(3, 4);
  assert.match(s3, /<details[\s\S]{0,200}data-full-lyrics-required="hub"/);
  assert.ok(s3.includes("전체 가사·싱크 — 붙여넣기") && s3.includes("data-full-lyrics-badge"));
  assert.ok(!s3.includes("③ 전체 가사·싱크"), "번호 배지와 ③ 글자가 두 번 보이지 않는다");
  assert.ok(s3.includes('<Link href={longformHref} className="btn px-2.5 py-1 text-[0.74rem]" data-video-go-lyrics>'), "③ 내 방 링크가 고른 곡을 들고 간다");
  // ④ 배경·만들기 — 제작 방법 3가지 접이식 (안쪽 번호는 경로 1·2·3)
  const s4 = seg(4, 5);
  assert.match(s4, /<details[^>]*data-video-methods/);
  assert.ok(s4.includes("방법 1") && s4.includes("방법 2") && s4.includes("방법 3"));
  // ④ 에도 바로 만들기 버튼 — 고른 곡으로 연결 (클로드 r1 필수 1)
  assert.ok(s4.includes('data-video-cta="longform-step4"') && s4.includes("<Link href={longformHref}"));
  assert.ok(s4.includes("🎬 {selectedSong ? `「${selectedSong.title}」 영상 만들기` : \"바로 만들기\"}"));
  // ⑤ 저장·유튜브 — MP4 저장 · 유튜브
  const s5 = seg(5);
  assert.ok(s5.includes('data-video-save="mp4"') && s5.includes('data-video-save="youtube"'));
  assert.ok(s5.includes("data-video-store"));
  assert.ok(s5.includes("본인 유튜브 업로드는 <b>준비 중</b>이에요"));
  // 한도표는 번호 밖 참고용으로 맨 아래
  assert.match(hub.slice(at(5)), /<details[^>]*data-video-limits/);
  // 섹션 머리글은 ①②③④⑤ 글자와 같은 번호 배지를 함께 쓴다 (③ 은 details summary 안의 번호 배지)
  for (const n of [1, 2, 4, 5]) assert.ok(hub.includes(`n={${n}}`));
  assert.ok(s3.includes('className="vf-inline-no"') && s3.includes("\n              3\n"));
  // 번호 충돌 정리 — 「② 그 다음」·「맨 위 ② 자리」·「① 전체 가사 → ② 싱크」 제거
  assert.ok(s3.includes("<li>그 다음 — 붙여넣은 원본 가사는 그대로 두고"));
  assert.ok(!s3.includes("② 그 다음"));
  assert.ok(s3.includes("맨 위 가사 칸에 이 순서가 그대로 있습니다"));
  assert.ok(!hub.includes("① 전체 가사 가져오기 (필수) → ② 싱크 맞추기"));
  // 번호를 누르면 접이식도 펼치고 초점을 옮긴다 · reduced motion 존중
  assert.ok(hub.includes('el.querySelector("details")'));
  assert.ok(hub.includes("prefers-reduced-motion: reduce"));
  assert.ok(hub.includes("focus({ preventScroll: true })"));
});

test("VideoPanel — 맨 윗줄 5단계 안내 바가 ① 음원·방식 → ② 가사·싱크 → ③ 배경·자막 → ④ 만들기 → ⑤ 저장·유튜브", () => {
  const arr = panel.slice(panel.indexOf("const PANEL_FLOW"), panel.indexOf("function PanelStepHead"));
  const titles = [...arr.matchAll(/title: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(titles, ["음원·방식", "가사·싱크", "배경·자막", "만들기", "저장·유튜브"]);
  assert.ok(panel.includes("data-video-flow"));
  assert.ok(panel.includes("data-vp-flow={s.n} onClick={() => scrollToPanelStep(s.n)}"));
  // ⑤ 안내 문구 — 유튜브 업로드는 준비 중 (클로드 r1 필수 2)
  assert.ok(arr.includes('desc: "MP4 내 파일로 저장 · 유튜브 업로드는 준비 중"'));
  assert.ok(panel.includes("본인 유튜브 업로드는 준비 중이에요"));
  // 안내 바는 안내문·할당량보다 위, ① 블록보다 위
  assert.ok(panel.indexOf("data-video-flow") < panel.indexOf("data-vp-step=\"1\""));
  assert.ok(panel.indexOf("data-video-flow") < panel.indexOf("<strong>{VIDEO_NOTICE.title}</strong>"));
});

test("VideoPanel — 블록 ①→⑤ 순서와 내용(가사·싱크가 배경보다 먼저), 기존 기능·data 속성 그대로", () => {
  const at = (n) => panel.indexOf(`data-vp-step="${n}"`);
  const idx = [1, 2, 3, 4, 5].map(at);
  for (let i = 0; i < idx.length; i++) assert.ok(idx[i] > 0, `data-vp-step="${i + 1}" 있어야 한다`);
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i - 1] < idx[i], `${i}번 블록이 ${i + 1}번보다 위`);
  const seg = (n, end) => panel.slice(at(n), end ? at(end) : panel.indexOf("</section>", at(5)));
  // ① 음원·방식
  const s1 = seg(1, 2);
  assert.ok(s1.includes("data-video-audio-source") && s1.includes("data-video-path") && s1.includes("data-video-length-block"));
  assert.ok(s1.includes("경로 1 · 자동 생성") && s1.includes("경로 2 · 내 영상 + 음원·가사") && s1.includes("경로 3 · 완성본 그대로 올리기"));
  // ② 가사·싱크 — 전체 가사 상자·싱크 버튼·영어 병행
  const s2 = seg(2, 3);
  assert.ok(s2.includes('data-video-lyrics-section') && s2.includes('<FullLyricsImportBox') && s2.includes('textareaDataAttr="data-video-lyrics"'));
  assert.ok(s2.includes("data-video-even") && s2.includes("data-video-sync-toggle") && s2.includes("data-video-lyrics-en"));
  // ③ 배경·자막 — 배경 80종·커버·글꼴 + 선행 표시·다음 줄 미리보기
  const s3 = seg(3, 4);
  assert.ok(s3.includes("data-video-bg-picker") && s3.includes("data-video-bg-grid") && s3.includes("data-video-font"));
  assert.ok(s3.includes("data-video-timing-opts") && s3.includes("data-video-lead") && s3.includes("data-video-next-line"));
  // ④ 만들기 — 동의 체크·만들기 버튼·게이트 이유
  const s4 = seg(4, 5);
  assert.ok(s4.includes("data-video-consent") && s4.includes("data-video-submit"));
  // 블록 제목에는 ①~⑤ 글자를 겹쳐 쓰지 않는다(번호 배지 + SunoPromptHelper 와 같은 모양)
  assert.ok(!panel.includes('title="①') && !panel.includes(">① "));
  assert.ok(panel.includes('title="음원·방식"') && panel.includes('title="저장·유튜브"'));
  assert.ok(panel.includes("prefers-reduced-motion: reduce") && panel.includes("focus({ preventScroll: true })"));
  assert.match(s4, /data-video-lyrics-gate=\{lyricsGateOpen \? "open" : "locked"\}/);
  assert.ok(s4.includes("data-video-lyrics-gate-reason"));
  // ⑤ 저장·유튜브 — 내 완곡 영상 목록(MP4 저장) + 유튜브 자동 업로드 상자
  const s5 = seg(5);
  assert.ok(s5.includes("data-video-jobs") && s5.includes("data-video-download") && s5.includes("data-video-pick"));
  assert.ok(s5.includes("data-youtube-box") && s5.includes("data-youtube-upload") && s5.includes("data-youtube-connect"));
  // 게이트·할당량 계산 로직은 그대로
  assert.match(panel, /const lyricsGate = lyricsGateStatus\(lyrics, lyricsImportState\);/);
  assert.match(panel, /const lyricsGateExempt = path === "complete";/);
  assert.match(panel, /const lyricsGateOpen = lyricsGate\.done \|\| lyricsGateExempt;/);
  assert.match(panel, /\|\| lengthErr !== null \|\| !lyricsGateOpen;/);
  // 안내문 속 경로 표기도 ①②③ → 경로 1·2·3 으로 통일(단계 번호와 안 겹치게)
  assert.ok(!panel.includes("경로 ①") && !panel.includes("③ 완성본은 월 횟수 제외"));
});

test("번호순 안내 CSS — SunoPromptHelper(.sph-flow)와 같은 모양의 .vf-flow · .vf-step 이 있다", () => {
  assert.match(css, /\.vf-flow \{/);
  assert.match(css, /\.vf-flow-grid \{/);
  assert.match(css, /\.vf-flow-no \{/);
  assert.match(css, /\.vf-step-no \{/);
  assert.match(css, /\.vf-step-title \{/);
});
