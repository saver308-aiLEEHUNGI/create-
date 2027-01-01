// 2027-01-01 로그인 실측 버그 수정 — ① 완성 WAV 실제 저장(attachment presign) ② 설문 모달 '나중에' 24시간 미루기·관리자 제외 ③ 관리자 표시
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { attachmentDisposition, studioDownloadName } from "../src/lib/download-name.ts";
import {
  SURVEY_DEFER_COOKIE,
  SURVEY_DEFER_SECONDS,
  signSurveyDefer,
  isSurveyDeferToken,
  isSurveyDeferredFor,
} from "../src/lib/survey-defer.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

/* ---------------- ① 완성된 WAV 저장 ---------------- */

test("저장용 Content-Disposition — ASCII 대체 filename + UTF-8 filename* 를 함께 보낸다", () => {
  const d = attachmentDisposition("가을이 오면 - K-AI MUSIC 마스터.wav", "K-AI_MUSIC_2f429761.wav");
  assert.match(d, /^attachment; filename="K-AI_MUSIC_2f429761\.wav"; filename\*=UTF-8''/);
  assert.ok(d.includes(encodeURIComponent("가을이 오면 - K-AI MUSIC 마스터.wav")));
  // 헤더 삽입 문자·따옴표 제거
  const bad = attachmentDisposition("a\r\n\"x.wav", "K-AI_MUSIC_x.wav");
  assert.equal(bad.includes("\r"), false);
  assert.equal(bad.includes("\n"), false);
});

test("스튜디오 저장 파일명 — 제목이 있으면 한글 제목 + K-AI MUSIC 마스터.wav, 없으면 ASCII 기본명", () => {
  assert.deepEqual(studioDownloadName("가을이 오면", "2f429761-1111-2222"), {
    name: "가을이 오면 - K-AI MUSIC 마스터.wav",
    ascii: "K-AI_MUSIC_2f429761.wav",
  });
  assert.deepEqual(studioDownloadName(null, "2f429761-1111-2222"), {
    name: "K-AI_MUSIC_2f429761.wav",
    ascii: "K-AI_MUSIC_2f429761.wav",
  });
});

test("R2 presignGetDownload — GetObjectCommand 서명에 ResponseContentDisposition(attachment) 을 묶는다", () => {
  const r2 = read("../src/lib/r2.ts");
  const body = r2.slice(r2.indexOf("export async function presignGetDownload"), r2.indexOf("readObjectPrefix"));
  assert.match(body, /ResponseContentDisposition:\s*attachmentDisposition\(filename, asciiFallback\)/);
  assert.match(body, /ResponseContentType:\s*"audio\/wav"/);
  // 재생용 presignGet 은 그대로 (attachment 를 붙이지 않는다)
  const play = r2.slice(r2.indexOf("export async function presignGet("), r2.indexOf("export async function presignGetDownload"));
  assert.equal(play.includes("ResponseContentDisposition"), false);
});

test("스튜디오 API — 재생 URL(resultUrl)과 저장 URL(downloadUrl)을 따로 내려준다", () => {
  const route = read("../src/app/api/studio/process/route.ts");
  assert.match(route, /const resultUrl = done \? await presignGet\(String\(settled\.result_key\), 3600\) : null;/);
  assert.match(route, /presignGetDownload\(String\(settled\.result_key\), dname\.name, dname\.ascii, 3600\)/);
  assert.match(route, /return json\(\{ job: mapJobRow\(settled, resultUrl, downloadUrl\), demo: false \}\);/);
  assert.match(route, /\.select\("id,song_id,mode,status,progress,target_lufs,true_peak_dbtp,result_key,result_bytes,report,error,created_at,updated_at,finished_at,params"\)/);
  const types = read("../src/lib/types.ts");
  assert.match(types, /downloadUrl: string \| null;/);
});

test("스튜디오 결과 화면 — 저장 버튼은 downloadUrl, A/B 듣기는 resultUrl 을 쓴다", () => {
  const view = read("../src/components/studio/StudioView.tsx");
  assert.match(view, /href=\{job\.downloadUrl \?\? job\.resultUrl \?\? undefined\}/);
  assert.match(view, /afterUrl=\{job\.resultUrl\}/);
  assert.match(view, /\{job\.downloadUrl \|\| job\.resultUrl \? \(/);
});

/* ---------------- ② 설문 모달 — 나중에 / 관리자 제외 ---------------- */

test("설문 미루기 토큰 — 같은 회원·유효기간이면 통과, 다른 회원·만료·위조는 거절", () => {
  const secret = "test-secret";
  const now = 1_800_000_000;
  const token = signSurveyDefer("user-a", now + SURVEY_DEFER_SECONDS, secret);
  assert.equal(isSurveyDeferToken(token, "user-a", now, secret), true);
  assert.equal(isSurveyDeferToken(token, "user-b", now, secret), false);
  assert.equal(isSurveyDeferToken(token, "user-a", now + SURVEY_DEFER_SECONDS, secret), false);
  const tampered = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
  assert.equal(isSurveyDeferToken(tampered, "user-a", now, secret), false);
  // 만료 시각만 늘리면 서명이 맞지 않는다
  const [expRaw, sig] = token.split(".");
  assert.equal(isSurveyDeferToken(`${Number(expRaw) + 99999}.${sig}`, "user-a", now, secret), false);
  assert.equal(isSurveyDeferToken("", "user-a", now, secret), false);
  assert.equal(signSurveyDefer("user-a", now + 10, ""), "");
  assert.equal(SURVEY_DEFER_SECONDS, 86400);
});

test("요청 쿠키로 미루기 상태를 읽는다", () => {
  const secret = "s3";
  const now = 1_800_000_000;
  const token = signSurveyDefer("u1", now + 3600, secret);
  const req = new Request("https://k-aimusic.vercel.app/api/studio/process", {
    headers: { cookie: `a=1; ${SURVEY_DEFER_COOKIE}=${token}; b=2` },
  });
  assert.equal(isSurveyDeferredFor(req, "u1", now, secret), true);
  assert.equal(isSurveyDeferredFor(req, "u2", now, secret), false);
  const none = new Request("https://k-aimusic.vercel.app/api/studio/process");
  assert.equal(isSurveyDeferredFor(none, "u1", now, secret), false);
});

test("서버 설문 가드 — 관리자 제외 + '나중에' 쿠키가 있으면 막지 않는다 (세 업로드 경로 모두 req 전달)", () => {
  const gate = read("../src/lib/survey-gate.ts");
  assert.match(gate, /session\.user\.role === "admin" \|\| session\.user\.admin\) return null;/);
  assert.match(gate, /if \(req && isSurveyDeferred\(req, session\.user\.id\)\) return null;/);
  for (const p of [
    "../src/app/api/songs/upload/route.ts",
    "../src/app/api/studio/upload/route.ts",
    "../src/app/api/studio/process/route.ts",
  ]) {
    assert.match(read(p), /await enforceSurveyGate\(session, req\);/);
  }
});

test("설문 상태 API — 관리자는 required=false, '나중에' 미룬 회원도 required=false", () => {
  const status = read("../src/app/api/survey/status/route.ts");
  assert.match(status, /const adminExempt = session\.user\.role === "admin" \|\| Boolean\(session\.user\.admin\);/);
  assert.match(status, /isSurveyDeferred\(req, session\.user\.id\)/);
  assert.match(status, /const required = adminExempt \? false : deferred \? false : state\.required;/);
});

test("설문 미루기 API — POST 가 HttpOnly 24시간 쿠키를 심는다", () => {
  const route = read("../src/app/api/survey/defer/route.ts");
  assert.match(route, /export async function POST\(req: Request\)/);
  assert.match(route, /\$\{SURVEY_DEFER_COOKIE\}=\$\{token\}; Path=\/; Max-Age=\$\{SURVEY_DEFER_SECONDS\}; HttpOnly; SameSite=Lax\$\{secure\}/);
  assert.match(route, /res\.headers\.append\(\s*"Set-Cookie"/);
});

test("스튜디오 화면 — '나중에'를 누르면 미루기를 기록하고 곧바로 실행한다 · 관리자는 모달을 띄우지 않는다", () => {
  const view = read("../src/components/studio/StudioView.tsx");
  assert.match(view, /async function deferSurveyAndRun\(\)/);
  assert.match(view, /onDefer=\{\(\) => \{[\s\S]{0,200}setSurveyOpen\(false\);\s+void deferSurveyAndRun\(\);/);
  assert.match(read("../src/components/SurveyModal.tsx"), /onClick=\{onDefer \?\? onCancel\}/);
  assert.match(view, /apiFetch<\{ ok: boolean \}>\("\/api\/survey\/defer", \{ method: "POST" \}\)/);
  assert.match(view, /setSurvey\(\(prev\) => \(prev \? \{ \.\.\.prev, required: false \} : prev\)\);\s+void run\(true\);/);
  assert.match(view, /const surveyExempt = Boolean\(user\.admin \|\| user\.role === "admin"\);/);
  assert.match(view, /if \(!skipSurveyCheck && survey\?\.required && !surveyExempt\)/);
  assert.match(read("../src/components/SurveyModal.tsx"), /나중에’를 누르면 24시간 동안 다시 묻지 않고/);
});

/* ---------------- ③ 관리자 표시 ---------------- */

test("PC 헤더·홈 히어로 — 관리자 계정이면 '무제한 · 관리자'가 보인다", () => {
  assert.match(read("../src/components/AppShell.tsx"), /\{user\.name\} · \{isAdminUser \? "무제한 · 관리자" : plan\?\.label\}/);
  const home = read("../src/components/HomeView.tsx");
  assert.match(home, /data-home-admin/);
  assert.match(home, /\{user\.name\}님 · 무제한 · 관리자/);
});
