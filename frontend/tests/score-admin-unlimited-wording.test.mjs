// K-AI MUSIC — 악보 관리자(role='admin') 무제한 · 스튜디오 무료 곡 수 문구 · 홈 가이드 ① 파일 형식 문구 통일 (2027-01-01)
// 실행: node --test tests/score-admin-unlimited-wording.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../supabase/migrations/20270101_01_kaimusic_score_admin_unlimited.sql");
const scoreClient = read("../src/lib/score/client.ts");
const scoreStudio = read("../src/components/ScoreStudioView.tsx");
const scorePanel = read("../src/components/ScorePanel.tsx");
const quotaBar = read("../src/components/QuotaBar.tsx");
const studioView = read("../src/components/studio/StudioView.tsx");
const home = read("../src/components/HomeView.tsx");
const plans = read("../src/lib/plans.ts");

test("SQL 마이그레이션 — score_quota·score_reserve 가 관리자(role='admin')만 예외로 두고 회원 규칙은 그대로", () => {
  // 두 함수 모두 다시 정의(멱등 create or replace) · score_ 접두사만 건드린다
  assert.match(sql, /create or replace function public\.score_quota\(/);
  assert.match(sql, /create or replace function public\.score_reserve\(/);
  assert.equal(/create (or replace )?(table|function) public\.(?!score_)/.test(sql), false, "score_ 외 개체를 만들지 않는다");
  // 관리자 판정: public.users.role = 'admin' (+ saver308@gmail.com) — video_quota 와 같은 방식
  assert.match(sql, /from public\.users where id = p_user/);
  assert.match(sql, /u\.role = 'admin'/);
  assert.match(sql, /'unlimited', adm/);
  assert.match(sql, /'limit', case when adm then null else lim end/);
  assert.match(sql, /'left', case when adm then null else greatest\(0, lim - used\) end/);
  // score_reserve — 관리자만 월 한도·하루 제한을 건너뛰고 charged=false, 일반 회원 규칙 유지
  assert.match(sql, /if not adm then\s+select daily_jobs into lim/);
  assert.match(sql, /if not adm and v_charge and coalesce\(\(q->>'left'\)::int, 0\) <= 0 then/);
  assert.match(sql, /v_charge := \(not adm\) and v_charge;/);
  // 동시 1곡·동의·30분 정리는 관리자에게도 그대로
  assert.match(sql, /if p_consent is not true then return jsonb_build_object\('ok', false, 'code', 'need_consent'\)/);
  assert.match(sql, /if exists \(select 1 from public\.score_jobs where user_id = p_user and status='queued'\) then\s+return jsonb_build_object\('ok', false, 'code', 'already_running'\)/);
  assert.match(sql, /perform public\.score_sweep\(p_user\);/);
  // 권한: 브라우저(anon·authenticated)에서 못 부르게 유지
  assert.match(sql, /revoke all on function public\.score_quota/);
  assert.match(sql, /grant execute on function public\.score_quota/);
});

test("프론트 — quota.unlimited 이면 한도 비교를 건너뛰고 '무제한 · 관리자'를 보여 준다", () => {
  // 타입: 관리자는 limit·left 가 null
  assert.match(scoreClient, /limit: number \| null;/);
  assert.match(scoreClient, /left: number \| null;/);
  assert.match(scoreClient, /unlimited\?: boolean;/);
  // ScoreStudioView — null <= 0 이 true 로 읽혀 막히지 않게 unlimited 를 먼저 확인
  assert.match(scoreStudio, /!pre\.data\.quota\.unlimited && \(pre\.data\.quota\.left \?\? 0\) <= 0/);
  assert.equal(/pre\.data\.quota\.left <= 0/.test(scoreStudio), false, "무제한(null)을 0으로 오해하는 비교가 남으면 안 된다");
  assert.match(scoreStudio, /<QuotaBar[\s\S]{0,260}unlimited: quota\.unlimited/);
  // ScorePanel — 한도를 아직 모를 때(닫힌 카드)는 월 N곡을 지어내지 않고, 불러온 뒤(quota)에만 무제한·월 N곡을 보여 준다
  assert.match(scorePanel, /quota \? `무료 · \$\{quota\.unlimited \? "무제한 · 관리자" : `월 \$\{quota\.limit \?\? 5\}곡`\} · 사이트에서 직접 고쳐 저장` : "무료 · 사이트에서 직접 고쳐 저장"/);
  assert.match(scorePanel, /<QuotaBar kind="score" value=\{\{[^}]*unlimited: quota\.unlimited/);
  // QuotaBar — score 응답의 unlimited 를 그대로 받고 무제한 표시는 '무제한 · 관리자'
  assert.match(quotaBar, /setFetched\(\{ left: q\.left, limit: q\.limit, used: q\.used, label: q\.label, unlimited: q\.unlimited, resetsAt: q\.resets_at \}\)/);
  assert.match(quotaBar, /if \(v\.unlimited\) \{\s+text = "무제한 · 관리자";/);
  assert.match(quotaBar, /if \(v\.unlimited\) return "ok";/);
});

test("스튜디오 무료 곡 수 문구 — 베타 기간에는 plans.ts 의 월 5곡(FREE_BETA.monthlyUploads)으로 통일", () => {
  assert.match(plans, /monthlyUploads: 5,/);
  assert.match(studioView, /function guestFreeMixMessage\(\): string \{[\s\S]{0,260}isFreeBetaActive\(\)[\s\S]{0,160}FREE_BETA\.monthlyUploads[\s\S]{0,120}로그인하면 무료로 1곡/);
  assert.match(studioView, /openLogin\(guestFreeMixMessage\(\)\)/);
  assert.match(studioView, /\? `\$\{guestFreeMixMessage\(\)\}\.`/);
  // 예전 하드코딩 문구가 남아 있지 않다
  assert.equal(studioView.includes('openLogin("로그인하면 무료로 1곡'), false);
  assert.equal(studioView.includes('"로그인하면 무료로 1곡 믹싱·마스터링을 해 볼 수 있어요."'), false);
  // 안내 접기 문구의 베타 한도도 FREE_BETA 단일 출처
  assert.match(studioView, /무료 오픈 베타 \{FREE_BETA\.periodLabel\} — 지금은 월 \{FREE_BETA\.monthlyUploads\}곡까지 무료예요/);
});

test("홈 가이드 ① 파일 형식 — 스튜디오(변환 허용)와 내 방 심사 접수(WAV 전용)를 실제 코드 기준으로 구분", () => {
  const guideStart = home.indexOf('title: "① 어떤 파일을 올릴 수 있나요?"');
  assert.ok(guideStart > 0);
  const guide = home.slice(guideStart, guideStart + 1400);
  // 스튜디오: WAV·MP3·FLAC·M4A·OGG → 자동 WAV 변환 (StudioView 안내와 같은 형식)
  assert.match(guide, /스튜디오 믹싱·마스터링에는 WAV·MP3·FLAC·M4A·OGG/);
  assert.match(guide, /자동으로 무손실 WAV\(24-bit\)로 변환/);
  // 내 방 심사 접수: 16/24-bit PCM · 44.1/48kHz WAV만
  assert.match(guide, /내 방 심사 접수\(1차 AI 청음\)는 16\/24-bit PCM · 44\.1\/48kHz WAV만 접수/);
  // 예전 '무손실 WAV만 접수 + MP3·FLAC는 WAV로 변환해 올려 주세요' 모순 문구 제거
  assert.equal(guide.includes("무손실 WAV(16/24-bit, 44.1/48kHz)만 접수합니다"), false);
  assert.equal(guide.includes("MP3·FLAC는 무손실 WAV로 변환해 올려 주세요"), false);
  // 스튜디오가 실제로 받는 형식과 같은 목록인지 대조(드롭존 안내 문구)
  assert.match(studioView, /WAV·MP3·FLAC·M4A·OGG/);
  // 내 방 업로드는 WAV 전용(accept)이라는 실제 코드와도 일치
  const room = read("../src/components/RoomView.tsx");
  assert.match(room, /accept="audio\/wav,\.wav"/);
  assert.match(room, /16\/24-bit PCM · 44\.1\/48kHz WAV만 가능합니다/);
});
