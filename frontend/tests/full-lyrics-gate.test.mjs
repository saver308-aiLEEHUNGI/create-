// 전체 가사 가져오기(필수) + 순서 게이트 + AI 받아쓰기 문맥 교정 (2026-12-30 사용자 추가 지시)
// 실행: node --test tests/full-lyrics-gate.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ASR_PROOF_SYSTEM,
  isAcceptableProofreadLine,
  parseProofreadOutput,
  proofreadAsrLines,
} from "../src/lib/lyrics-proofread.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const scorePanel = read("../src/components/ScorePanel.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");
const gateBox = read("../src/components/FullLyricsImport.tsx");
const importLib = read("../src/lib/score/lyrics-import.ts");
const apiRoute = read("../src/app/api/score/lyrics/route.ts");
const scoreServer = read("../src/lib/score/score-server.ts");

test("문구 — 「필수」 배지와 필수 안내·고쳐 주세요 안내가 그대로 들어 있다", () => {
  assert.ok(gateBox.includes("전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요"));
  assert.ok(gateBox.includes("AI 받아쓰기는 틀릴 수 있으니 가져온 뒤 꼭 고쳐 주세요"));
  assert.match(gateBox, />\s*필수\s*</);
  assert.match(gateBox, /data-full-lyrics-badge/);
  assert.match(gateBox, /data-full-lyrics-required-note/);
  assert.match(gateBox, /data-full-lyrics-fix-note/);
  // 두 화면(악보 생성기·완곡 영상)에 같은 상자를 쓰고, /video 허브에도 필수 안내를 적시한다
  assert.match(scorePanel, /FullLyricsImportBox/);
  assert.match(videoPanel, /FullLyricsImportBox/);
  for (const s of ["전체 가사 가져오기는 필수 — 곡을 올린 뒤 바로 실행해 주세요", "AI 받아쓰기는 틀릴 수 있으니 가져온 뒤 꼭 고쳐 주세요", "필수"]) assert.ok(videoHub.includes(s), s);
  assert.match(videoHub, /data-full-lyrics-required="hub"/);
  assert.match(videoHub, /data-full-lyrics-badge/);
});

test("순서 게이트 — 가사가 채워지기 전에는 악보 만들기·영상 만들기 버튼이 잠기고 이유를 보여 준다", () => {
  // ScorePanel
  assert.match(scorePanel, /const lyricsGateDone = lyrics\.trim\(\)\.length > 0;/);
  assert.match(scorePanel, /disabled=\{busy \|\| running \|\| !ok1 \|\| !ok2 \|\| stem\?\.status === "uploading" \|\| !lyricsGateDone\}/);
  assert.match(scorePanel, /data-lyrics-gate=\{lyricsGateDone \? "open" : "locked"\}/);
  assert.match(scorePanel, /data-score-lyrics-gate-reason/);
  assert.match(scorePanel, /if \(!lyricsGateDone\) \{/);
  // VideoPanel
  assert.match(videoPanel, /const lyricsGateDone = lyrics\.trim\(\)\.length > 0;/);
  assert.match(videoPanel, /\|\| lengthErr !== null \|\| !lyricsGateDone;/);
  assert.match(videoPanel, /data-video-lyrics-gate=\{lyricsGateDone \? "open" : "locked"\}/);
  assert.match(videoPanel, /data-video-lyrics-gate-reason/);
  assert.match(videoPanel, /if \(!lyricsGateDone\) \{/);
  // 가져오면 가사 칸을 전체 가사로 채운다(부모의 lyrics 상태를 채워 gate 가 열림)
  assert.match(scorePanel, /onImported=\{\(text, lines\) => \{\s*setLyrics\(text\.slice\(0, 8000\)\);/);
  assert.match(videoPanel, /onImported=\{\(text\) => \{\s*setLyrics\(text\.slice\(0, 9000\)\);/);
  // 이미 가사가 있으면 실행 없이도 확인됨(hasLyrics), 다른 곡은 카드마다 패널 state 가 따로라 다시 잠김
  assert.match(gateBox, /const done = hasLyrics && !busy;/);
  assert.match(gateBox, /가져옴\/확인됨/);
  // 곡마다 다른 trackId 로 상자를 그린다
  assert.match(scorePanel, /<FullLyricsImportBox\s+trackId=\{trackId\}/);
  assert.match(videoPanel, /<FullLyricsImportBox\s+trackId=\{trackId\}/);
});

test("동작 — POST 로 작업을 띄우고 2.5초마다 결과를 물어 전곡 가사를 받는다", () => {
  assert.match(importLib, /scoreFetch<\{ ok\?: boolean; job_id\?: string; code\?: string \}>\("\/api\/score\/lyrics"/);
  assert.match(importLib, /method: "POST"/);
  assert.match(importLib, /\/api\/score\/lyrics\?job=\$\{encodeURIComponent\(job\)\}&track=\$\{encodeURIComponent\(trackId\)\}/);
  assert.match(importLib, /pollMs = opts\?\.pollMs \?\? 2500/);
  assert.match(importLib, /if \(p\.data\.pending\) continue;/);
  // 서버 라우트: 내 곡 확인 → 음원 서명 주소 → Modal lyrics_import(op=submit) → job_id
  assert.match(apiRoute, /const audioKey = await getOwnedAudioKey\(user, trackId\);/);
  assert.match(apiRoute, /const audioUrl = await signedGetUrl\(audioKey, 3600\);/);
  assert.match(apiRoute, /const r = await startLyricsImport\(audioUrl\);/);
  // 결과 조회: 남의 곡 job 을 물어볼 수 없게 소유 확인 후, pending 이면 pending, 끝나면 교정본/원본
  assert.match(apiRoute, /const owned = await getOwnedAudioKey\(user, track\);/);
  assert.match(apiRoute, /if \(r\.pending\) return NextResponse\.json\(\{ ok: true, pending: true, job_id: job \}\);/);
  assert.match(apiRoute, /const pr = await proofreadAsrLines\(rawLines\.map\(\(l\) => l\.text\)\);/);
  assert.match(apiRoute, /proof: \{ applied: true, provider: pr\.provider, label: pr\.label, changed: pr\.changed \}/);
  assert.match(apiRoute, /proof: \{ applied: false, provider: null, label: pr\.label, changed: false \}/);
  // Modal 호출은 서명(SCORE_SECRET)으로 하고 엔드포인트는 SCORE_ENGINE_URL 의 -submit → -lyrics-import
  assert.match(scoreServer, /export async function startLyricsImport/);
  assert.match(scoreServer, /export async function lyricsImportResult/);
  assert.match(scoreServer, /env\("SCORE_ENGINE_URL"\)\.replace\(\/-submit\(\?=\\.\)\/, "-lyrics-import"\)/);
  assert.match(scoreServer, /\{ op: "submit", audio_url: audioUrl \}/);
  assert.match(scoreServer, /\{ op: "result", job_id: jobId \}/);
  assert.match(scoreServer, /"x-score-ts": ts, "x-score-sig": sign\(ts, body\)/);
});

test("AI 받아쓰기 교정 — 오타·띄어쓰기를 문맥으로 고치되 줄 수·글자 수·숫자영문이 바뀌면 거부", () => {
  assert.match(ASR_PROOF_SYSTEM, /잘못 받아쓴 글자·단어/);
  assert.match(ASR_PROOF_SYSTEM, /줄 수는 입력과 똑같이 유지/);
  assert.match(ASR_PROOF_SYSTEM, /\{"lines"/);
  assert.ok(isAcceptableProofreadLine("어둠이 아을 가리고", "어둠이 앞을 가리고"));
  assert.ok(isAcceptableProofreadLine("않 고 거친 파 도가", "않고 거친 파도가"));
  assert.equal(isAcceptableProofreadLine("어둠이 아을 가리고", ""), false);
  assert.equal(isAcceptableProofreadLine("짧은 줄", "완전히 다른 아주 긴 문장으로 바꿔 버린 경우입니다"), false); // 글자 수 폭증
  assert.equal(isAcceptableProofreadLine("가사 123 ABC", "가사 ABC"), false); // 숫자 토큰 사라짐
  assert.equal(isAcceptableProofreadLine("[Verse] hello", "hello"), false); // 구간 태그 사라짐);
});

test("parseProofreadOutput — JSON(lines)만 받고 줄 수가 다르거나 검증 탈락이면 null", () => {
  const exp = ["어둠이 아을 가리고", "찬바람 불러울때"];
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }), exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.deepEqual(parseProofreadOutput('```json\n{"lines":["어둠이 앞을 가리고","찬바람 불어올 때"]}\n```', exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["한 줄만"] }), exp), null); // 줄 수 불일치
  assert.equal(parseProofreadOutput("not json at all", exp), null);
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", ""] }), exp), null); // 빈 줄
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "전혀 다른 긴 문장으로 새로 지어낸 가사입니다 정말"] }), exp), null);
});

test("proofreadAsrLines — Claude 실패/탈락 시 OpenAI 로 넘어가고, 둘 다 실패면 미교정으로 표시한다", async () => {
  const lines = ["어둠이 아을 가리고", "찬바람 불러울때"];
  // Claude ok
  const ok = await proofreadAsrLines(lines, async (_s, _u, provider) => (provider === "claude" ? JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }) : null));
  assert.equal(ok.ok, true);
  assert.equal(ok.provider, "claude");
  assert.equal(ok.changed, true);
  assert.deepEqual(ok.lines, ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.match(ok.label, /Claude/);
  // Claude 응답이 검증 탈락(줄 수 다름) → OpenAI 로 폴백
  const fb = await proofreadAsrLines(lines, async (_s, _u, provider) =>
    provider === "claude" ? JSON.stringify({ lines: ["한 줄"] }) : JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }),
  );
  assert.equal(fb.ok, true);
  assert.equal(fb.provider, "openai");
  assert.match(fb.label, /GPT/);
  // 둘 다 실패 → 원본 그대로 + applied=false 로 표시할 수 있는 결과
  const bad = await proofreadAsrLines(lines, async () => null);
  assert.equal(bad.ok, false);
  assert.equal(bad.provider, null);
  assert.deepEqual(bad.lines, lines);
  assert.match(bad.label, /원본 받아쓰기/);
  assert.equal(bad.changed, false);
  // 입력과 같은 교정문이면 changed=false
  const same = await proofreadAsrLines(["가나다"], async () => JSON.stringify({ lines: ["가나다"] }));
  assert.equal(same.ok, true);
  assert.equal(same.changed, false);
});
