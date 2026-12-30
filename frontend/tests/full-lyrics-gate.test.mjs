// 전체 가사 가져오기(필수) + 순서 게이트 + AI 받아쓰기 문맥 교정 (2026-12-30 사용자 추가 지시)
// 실행: node --test tests/full-lyrics-gate.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ASR_PROOF_SYSTEM,
  isAcceptableProofreadLine,
  jamoSimilarity,
  parseProofreadOutput,
  proofreadAsrLines,
} from "../src/lib/lyrics-proofread.ts";
import { lyricsGateStatus, MANUAL_LYRICS_MIN_CHARS, MANUAL_LYRICS_MIN_LINES } from "../src/lib/score/lyrics-gate.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const scorePanel = read("../src/components/ScorePanel.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");
const gateBox = read("../src/components/FullLyricsImport.tsx");
const importLib = read("../src/lib/score/lyrics-import.ts");
const apiRoute = read("../src/app/api/score/lyrics/route.ts");
const scoreServer = read("../src/lib/score/score-server.ts");
const modalApp = read("../../kaimusic-score/engine/modal_app.py");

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
  // 허브 문구: 교정이 성공하면 교정본·실패하면 원본이라고 조건형으로 적는다(단정 금지)
  assert.ok(videoHub.includes("교정에 성공하면 교정본, 실패하면 받아쓰기 원본 그대로"));
});

test("가사 게이트 판정 — 한 글자로는 열리지 않고, 직접 넣은 가사는 2줄·20자 이상부터 '확인됨'", () => {
  assert.equal(MANUAL_LYRICS_MIN_LINES, 2);
  assert.equal(MANUAL_LYRICS_MIN_CHARS, 20);
  assert.equal(lyricsGateStatus("", "idle").done, false);
  assert.equal(lyricsGateStatus("가", "idle").reason, "none");
  assert.equal(lyricsGateStatus("한 줄만 길게 써 봤는데 이건 한 줄이다 정말 긴 문장", "idle").done, false); // 1줄은 안 됨
  assert.equal(lyricsGateStatus("짧은\n가사", "idle").done, false); // 2줄이어도 20자 미만
  const manual = lyricsGateStatus("어둠이 깊어 앞이 보이지 않아요\n찬바람 불어올 때", "idle");
  assert.equal(manual.done, true);
  assert.equal(manual.reason, "manual");
  // AI 가져오기 완료 — 짧은 가사여도 가져왔으면 확인됨
  const imp = lyricsGateStatus("라라라", "done");
  assert.equal(imp.done, true);
  assert.equal(imp.reason, "imported");
  // 가져온 뒤 가사 칸을 다 지우면 다시 잠김
  assert.equal(lyricsGateStatus("", "done").done, false);
  // 보컬 없는 곡은 가사 없이도 통과
  const nv = lyricsGateStatus("", "no_vocal");
  assert.equal(nv.done, true);
  assert.equal(nv.reason, "no_vocal");
});

test("순서 게이트 — 가사가 채워지기 전에는 악보 만들기·영상 만들기 버튼이 잠기고 이유를 보여 준다", () => {
  // ScorePanel
  assert.match(scorePanel, /const \[lyricsImportState, setLyricsImportState\] = useState<LyricsImportState>\("idle"\);/);
  assert.match(scorePanel, /const lyricsGate = lyricsGateStatus\(lyrics, lyricsImportState\);/);
  assert.match(scorePanel, /const lyricsGateDone = lyricsGate\.done;/);
  assert.match(scorePanel, /disabled=\{busy \|\| running \|\| !ok1 \|\| !ok2 \|\| stem\?\.status === "uploading" \|\| !lyricsGateDone\}/);
  assert.match(scorePanel, /data-lyrics-gate=\{lyricsGateDone \? "open" : "locked"\}/);
  assert.match(scorePanel, /data-score-lyrics-gate-reason/);
  assert.match(scorePanel, /if \(!lyricsGateDone\) \{/);
  // VideoPanel — 완성본 MP4 등록(path=complete)은 가사를 쓰지 않으므로 열어 둔다
  assert.match(videoPanel, /const lyricsGate = lyricsGateStatus\(lyrics, lyricsImportState\);/);
  assert.match(videoPanel, /const lyricsGateExempt = path === "complete";/);
  assert.match(videoPanel, /const lyricsGateOpen = lyricsGate\.done \|\| lyricsGateExempt;/);
  assert.match(videoPanel, /\|\| lengthErr !== null \|\| !lyricsGateOpen;/);
  assert.match(videoPanel, /data-video-lyrics-gate=\{lyricsGateOpen \? "open" : "locked"\}/);
  assert.match(videoPanel, /data-video-lyrics-gate-reason/);
  assert.match(videoPanel, /if \(!lyricsGateOpen\) \{/);
  assert.match(videoPanel, /exempt=\{lyricsGateExempt\}/);
  // 가져오면 가사 칸을 전체 가사로 채우고 '가져옴' 상태로 → 게이트 열림
  assert.match(scorePanel, /onImported=\{\(text, lines\) => \{\s*setLyrics\(text\.slice\(0, 8000\)\);/);
  assert.match(videoPanel, /onImported=\{\(text\) => \{\s*setLyrics\(text\.slice\(0, 9000\)\);/);
  assert.match(scorePanel, /setLyricsImportState\("done"\)/);
  assert.match(videoPanel, /setLyricsImportState\("done"\)/);
  // 보컬 없는 곡이면 no_vocal 로 통과
  assert.match(scorePanel, /onNoVocal=\{\(\) => setLyricsImportState\("no_vocal"\)\}/);
  assert.match(videoPanel, /onNoVocal=\{\(\) => setLyricsImportState\("no_vocal"\)\}/);
  assert.match(gateBox, /r\.code === "no_vocal" \|\| r\.code === "no_lyrics"/);
  // 가져온 뒤 가사를 직접 고치면 옛 타임코드는 버린다(고친 글이 악보에 반영되게)
  assert.match(scorePanel, /setTimedLines\(\(prev\) => \(prev\.length && prev\.map\(\(l\) => l\.text\)\.join\(""\)\.replace\(\/\\s\+\/g, ""\) !== v\.replace\(\/\\s\+\/g, ""\) \? \[\] : prev\)\)/);
  // 가져오는 동안 가사 칸이 바뀐 경우 덮어쓰지 않는다
  assert.ok(gateBox.includes("가져오는 동안 가사 칸이 바뀌어 덮어쓰지 않았습니다"));
  // 상자 상태 문구 구분(가져옴/직접/보컬없음/잠김)
  assert.ok(gateBox.includes("✅ 가져옴/확인됨"));
  assert.ok(gateBox.includes("✅ 확인됨 — 직접 넣은 가사"));
  assert.ok(gateBox.includes("✅ 보컬이 없는 곡으로 확인됨"));
  assert.ok(gateBox.includes("완성본 MP4 등록은 가사를 가져오지 않아도 진행됩니다"));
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
  assert.match(importLib, /rate_limited: "가사 가져오기 요청이 너무 많습니다/);
  // 서버 라우트: 내 곡 확인 → 음원 서명 주소 → Modal lyrics_import(op=submit, 회원·곡 id 포함) → job_id
  assert.match(apiRoute, /const audioKey = await getOwnedAudioKey\(user, trackId\);/);
  assert.match(apiRoute, /const audioUrl = await signedGetUrl\(audioKey, 3600\);/);
  assert.match(apiRoute, /const r = await startLyricsImport\(audioUrl, trackId, user\);/);
  assert.match(apiRoute, /if \(r\.error === "rate_limited"\) return NextResponse\.json\(\{ code: "rate_limited" \}, \{ status: 429 \}\);/);
  // 결과 조회: 남의 곡 job 을 물어볼 수 없게 소유 확인 후, pending 이면 pending, 끝나면 교정본/원본
  assert.match(apiRoute, /const owned = await getOwnedAudioKey\(user, track\);/);
  assert.match(apiRoute, /const r = await lyricsImportResult\(job, track, user\);/);
  assert.match(apiRoute, /if \(r\.pending\) return NextResponse\.json\(\{ ok: true, pending: true, job_id: job \}\);/);
  assert.match(apiRoute, /const pr = await proofreadAsrLines\(rawLines\.map\(\(l\) => l\.text\)\);/);
  assert.match(apiRoute, /proof: \{ applied: true, provider: pr\.provider, label: pr\.label, changed: pr\.changed \}/);
  assert.match(apiRoute, /proof: \{ applied: false, provider: null, label: pr\.label, changed: false \}/);
  // Modal 호출은 서명(SCORE_SECRET)으로 하고 엔드포인트는 SCORE_ENGINE_URL 의 -submit → -lyrics-import
  assert.match(scoreServer, /export async function startLyricsImport\(audioUrl: string, trackId: string, userId: string\)/);
  assert.match(scoreServer, /export async function lyricsImportResult\(jobId: string, trackId: string, userId: string\)/);
  assert.match(scoreServer, /env\("SCORE_ENGINE_URL"\)\.replace\(\/-submit\(\?=\\.\)\/, "-lyrics-import"\)/);
  assert.match(scoreServer, /\{ op: "submit", audio_url: audioUrl, track: trackId, user: userId \}/);
  assert.match(scoreServer, /\{ op: "result", job_id: jobId, track: trackId, user: userId \}/);
  assert.match(scoreServer, /"x-score-ts": ts, "x-score-sig": sign\(ts, body\)/);
});

test("횟수 제한·재사용·소유 확인 — 가사 가져오기 API 남용 방지(클로드 필수 4)", () => {
  assert.match(modalApp, /LYRICS_RATE = modal\.Dict\.from_name\("kaimusic-score-lyrics-rate"/);
  assert.match(modalApp, /LYRICS_PER_HOUR = 4/);
  assert.match(modalApp, /LYRICS_PER_DAY = 12/);
  assert.match(modalApp, /LYRICS_GLOBAL_DAY = 150/);
  assert.match(modalApp, /"error": "rate_limited"\}, status_code=429\)/);
  // 끝난 결과 재사용·진행 중 작업 재사용(연타 방지)
  assert.match(modalApp, /done_job = await LYRICS_RATE\.get\.aio\("done:" \+ tkey\)/);
  assert.match(modalApp, /active = await LYRICS_RATE\.get\.aio\("active:" \+ tkey\)/);
  assert.match(modalApp, /if _owned\(st\) and st\.get\("pending"\) and \(time\.time\(\) - float\(st\.get\("at"\) or 0\)\) < 1500: return \{"ok": True, "pending": True, "job_id": active\}/);
  // 25분 넘은 pending 은 죽은 작업으로 보고 새로 접수한다
  assert.match(modalApp, /"at": time\.time\(\)/);
  // 결과 조회에서 그 회원·그 곡의 작업인지 확인
  assert.match(modalApp, /if st\.get\("track"\) != track or st\.get\("owner"\) != user:/);
  assert.match(modalApp, /await LYRICS_JOBS\.put\.aio\(jid, \{"ok": True, "pending": True, "job_id": jid, "track": track, "owner": user, "at": time\.time\(\)\}\)/);
  // 작업이 끝나면 성공 시 done 표시, 항상 active 해제
  assert.match(modalApp, /if \(out\.get\("result"\) or \{\}\)\.get\("ok"\): LYRICS_RATE\.put\("done:" \+ tkey, job\["job_id"\]\)/);
  assert.match(modalApp, /LYRICS_RATE\.put\("active:" \+ tkey, ""\)/);
});

test("AI 받아쓰기 교정 — 오타·띄어쓰기를 문맥으로 고치되 지어내기·줄 수 변경은 거부", () => {
  assert.match(ASR_PROOF_SYSTEM, /잘못 받아쓴 글자·단어/);
  assert.match(ASR_PROOF_SYSTEM, /줄 수는 입력과 똑같이 유지/);
  assert.match(ASR_PROOF_SYSTEM, /\{"lines"/);
  assert.ok(isAcceptableProofreadLine("어둠이 아을 가리고", "어둠이 앞을 가리고"));
  assert.ok(isAcceptableProofreadLine("않 고 거친 파 도가", "않고 거친 파도가"));
  assert.ok(isAcceptableProofreadLine("딸랑 딸랑 작은 좀", "딸랑 딸랑 작은 종"));
  assert.equal(isAcceptableProofreadLine("어둠이 아을 가리고", ""), false);
  assert.equal(isAcceptableProofreadLine("짧은 줄", "완전히 다른 아주 긴 문장으로 바꿔 버린 경우입니다"), false); // 글자 수 폭증
  assert.equal(isAcceptableProofreadLine("가사 123 ABC", "가사 ABC"), false); // 숫자 토큰 사라짐
  assert.equal(isAcceptableProofreadLine("[Verse] hello", "hello"), false); // 구간 태그 사라짐
  // 자모 유사도: 지어낸 문장은 거절(클로드 권장)
  assert.equal(isAcceptableProofreadLine("어둠이 앞을 가리고", "치킨이 정말 맛있다"), false);
  assert.equal(jamoSimilarity("어둠이 앞을 가리고", "어둠이 앞을 가리고"), 1);
  assert.ok(jamoSimilarity("딸랑 딸랑 작은 좀", "딸랑 딸랑 작은 종") > 0.7);
  assert.ok(jamoSimilarity("어둠이 앞을 가리고", "치킨이 정말 맛있다") < 0.4);
});

test("parseProofreadOutput — 줄 수가 다르면 null, 일부 줄만 불량이면 그 줄만 원문으로 둔다", () => {
  const exp = ["어둠이 아을 가리고", "찬바람 불러울때"];
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "찬바람 불어올 때"] }), exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.deepEqual(parseProofreadOutput('```json\n{"lines":["어둠이 앞을 가리고","찬바람 불어올 때"]}\n```', exp), ["어둠이 앞을 가리고", "찬바람 불어올 때"]);
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["한 줄만"] }), exp), null); // 줄 수 불일치
  assert.equal(parseProofreadOutput("not json at all", exp), null);
  // 한 줄이 빈 줄/불량이면 그 줄만 원문 유지
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", ""] }), exp), ["어둠이 앞을 가리고", "찬바람 불러울때"]);
  assert.deepEqual(parseProofreadOutput(JSON.stringify({ lines: ["어둠이 앞을 가리고", "전혀 다른 긴 문장으로 새로 지어낸 가사입니다 정말"] }), exp), ["어둠이 앞을 가리고", "찬바람 불러울때"]);
  // 모든 줄이 지어낸 문장이면 전체 거절(null)
  assert.equal(parseProofreadOutput(JSON.stringify({ lines: ["치킨이 정말 맛있다", "오늘 날씨 참 좋구나"] }), exp), null);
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
