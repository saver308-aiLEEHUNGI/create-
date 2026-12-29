// 모바일 헤더(360px) 한 줄 고정 — 로고·요금제·로그인 버튼이 두 줄로 꺾이지 않는다
// 실행: node --test tests/header-singleline.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const shell = read("../src/components/AppShell.tsx");
const css = read("../src/app/globals.css");

test("헤더 컨트롤 공통 규칙 — nowrap · flex-shrink:0 · 최소 터치 높이 40px", () => {
  const block = css.match(/\.hdr-ctrl\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(block, /white-space:\s*nowrap/);
  assert.match(block, /flex-shrink:\s*0/);
  assert.match(block, /min-height:\s*40px/);
  const logo = css.match(/\.hdr-logo\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(logo, /white-space:\s*nowrap/);
  assert.match(logo, /flex-shrink:\s*0/);
});

test("모바일(<=480px) 헤더 간격·글자 크기 축소 규칙이 있다", () => {
  const mq = css.match(/@media \(max-width: 480px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.match(mq, /\.hdr-bar\s*\{[^}]*padding:\s*8px 12px/);
  assert.match(mq, /\.hdr-logo-text\s*\{[^}]*font-size:\s*0\.98rem/);
  assert.match(mq, /\.btn-sub\.hdr-ctrl\s*\{[^}]*font-size:\s*0\.74rem/);
  assert.match(mq, /\.btn\.hdr-ctrl\s*\{[^}]*font-size:\s*0\.8rem/);
});

test("AppShell 헤더가 .hdr-bar / .hdr-logo / .hdr-ctrl 를 사용한다", () => {
  assert.match(shell, /className="hdr-bar mx-auto flex max-w-shell items-center justify-between"/);
  assert.match(shell, /className="hdr-logo flex shrink-0 items-center"/);
  assert.match(shell, /hdr-logo-text whitespace-nowrap font-black/);
  // 요금제·로그인·로그아웃·세션확인 모두 hdr-ctrl
  assert.match(shell, /btn-sub hdr-ctrl [\s\S]{0,120}?data-nav-pricing\b/);
  assert.match(shell, /className="btn hdr-ctrl" data-hdr-ctrl="login"/);
  assert.match(shell, /className="btn-sub hdr-ctrl"[\s\S]{0,80}data-hdr-ctrl="logout"/);
  assert.match(shell, /btn-sub hdr-ctrl opacity-70" aria-live="polite" data-session-loading/);
});

test("좁은 모바일에서는 헤더의 문의·의견·체험모드 태그를 숨긴다 (서브바 알약으로 대신)", () => {
  assert.match(shell, /<span className="hidden sm:inline-flex">\s*<Link href="\/cs" className=\{`btn-sub hdr-ctrl/);
  assert.match(shell, /className="tag tag-sel hdr-ctrl hidden sm:inline-flex">체험 모드/);
});

test("세션 확인 중 표시는 모바일에선 점(spinner)만 보여 가로 넘침을 만들지 않는다", () => {
  assert.match(shell, /<span className="spin-dot" aria-hidden="true" \/>\s*<span className="hidden sm:inline" aria-hidden="true">\s*세션 확인 중…/);
  assert.match(shell, /<span className="sr-only">세션 확인 중…<\/span>/);
});
