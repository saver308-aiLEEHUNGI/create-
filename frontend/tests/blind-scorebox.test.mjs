// 블라인드 채점 — 슬라이더 대신 항목별 1~10 정사각형 숫자 버튼 (ScoreBoxPicker)
// 실행: node --test tests/blind-scorebox.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const picker = read("../src/components/ScoreBoxPicker.tsx");
const blind = read("../src/components/BlindView.tsx");
const css = read("../src/app/globals.css");
const expert = read("../src/components/ExpertView.tsx");

test("ScoreBoxPicker — 1~10 버튼 · type=button · aria-pressed · radiogroup", () => {
  assert.match(picker, /const SCORES = \[1, 2, 3, 4, 5, 6, 7, 8, 9, 10\] as const;/);
  assert.match(picker, /role="radiogroup"/);
  assert.match(picker, /aria-label=\{`\$\{label\} 점수 \(1~10점\)`\}/);
  assert.match(picker, /aria-label=\{`\$\{label\} \$\{n\}점`\}/);
  assert.match(picker, /type="button"/);
  assert.match(picker, /aria-pressed=\{selected\}/);
  assert.match(picker, /const selected = value === n;/);
  // 슬라이더 input 이 남아 있지 않다
  assert.doesNotMatch(picker, /type="range"/);
});

test("ScoreBoxPicker — 반응형 정사각형 배치 (모바일 5열×2줄, 640px 이상 10열×1줄)", () => {
  assert.match(picker, /className="grid grid-cols-5 gap-1\.5 sm:grid-cols-10 sm:gap-1\.5"/);
  assert.match(picker, /className=\{`score-box aspect-square \$\{selected \? "is-selected" : ""\}`\}/);
});

test("ScoreBoxPicker — 미선택은 아무 버튼도 눌리지 않고(1점이 Tab 진입점), 선택 시 하나만 눌린 상태", () => {
  assert.match(picker, /const tabbable = selected \|\| \(value === undefined && n === 1\);/);
  assert.match(picker, /tabIndex=\{tabbable \? 0 : -1\}/);
  assert.match(picker, /onKeyDown=\{onKeyDown\}/);
  // value 가 undefined 이면 selected 가 절대 true 가 아니다 (기본 5점 오선택 방지)
  assert.doesNotMatch(picker, /value \?\? 5/);
});

test("점수 버튼 색 — 미선택 surface+테두리, 선택 primary 채움+대비 글자색", () => {
  const box = css.match(/\.score-box\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(box, /background:\s*var\(--surface\)/);
  assert.match(box, /color:\s*var\(--text\)/);
  assert.match(box, /border:\s*1\.5px solid/);
  assert.match(box, /font-variant-numeric:\s*tabular-nums/);
  const sel = css.match(/\.score-box\.is-selected\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(sel, /background:\s*var\(--primary\)/);
  assert.match(sel, /color:\s*var\(--surface\)/);
  assert.match(sel, /border-color:/);
});

test("BlindView — 두 채점 화면 모두 ScoreBoxPicker 사용, range 슬라이더 제거", () => {
  assert.match(blind, /import \{ ScoreBoxPicker \} from "@\/components\/ScoreBoxPicker";/);
  assert.equal((blind.match(/<ScoreBoxPicker/g) ?? []).length, 2);
  assert.doesNotMatch(blind, /type="range"/);
  // 기존 테스트 훅 유지
  assert.match(blind, /data-blind-public/);
  assert.match(blind, /data-blind-login/);
  assert.match(blind, /data-blind-example-criteria/);
});

test("실제 채점 화면 — 미선택은 '-' 표시 + value={scores[c.key]} (기본값 5 오제출 금지)", () => {
  // 실제 채점 폼: 표시는 '-' 그리고 선택 값은 undefined 그대로 전달
  assert.match(blind, /\{scores\[c\.key\] \?\? "-"\} \/ 10/);
  assert.match(blind, /label=\{c\.label\}\s+value=\{scores\[c\.key\]\}/);
  // 비로그인 예시 화면: 예시 표시(5)로 눌러볼 수 있게 유지
  assert.match(blind, /\{scores\[c\.key\] \?\? 5\} \/ 10/);
  assert.match(blind, /value=\{scores\[c\.key\] \?\? 5\}/);
  // 오제출 방지 조건 그대로
  assert.match(blind, /const allScored = \(data\?\.criteria \?\? \[\]\)\.every\(\(c\) => \(scores\[c\.key\] \?\? 0\) > 0\);/);
});

test("보조 안내 유지 — 1 별로 · 5 보통 · 10 최고 / 규칙 카드 문구 유지", () => {
  assert.match(picker, /<span>1 별로<\/span>/);
  assert.match(picker, /<span>5 보통<\/span>/);
  assert.match(picker, /<span>10 최고<\/span>/);
  assert.match(blind, /채점 기준: 1점\(별로\) · 5점\(보통\) · 10점\(최고\)/);
});

test("Card 는 data-* 속성을 그대로 전달한다 — data-blind-example-criteria 훅이 실제 DOM 에 붙는다", () => {
  const ui = read("../src/components/ui.tsx");
  assert.match(ui, /& HTMLAttributes<HTMLDivElement>/);
  assert.match(ui, /<div \{\.\.\.rest\} className=\{`card \$\{className\}`\}>/);
});

test("ExpertView.tsx 는 이번 개편 범위 밖 — ScoreBoxPicker 미사용", () => {
  assert.doesNotMatch(expert, /ScoreBoxPicker/);
});
