// 🎵 한 번 올리면 세 가지(🎛️ 믹싱 · 🎼 악보 · 🎬 영상) + 1→2→3 흐름 + 가사 1회 입력 재사용
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadSongLyrics, saveSongLyrics } from "../src/lib/lyrics-memory.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const hub = read("../src/components/SongHub.tsx");
const room = read("../src/components/RoomView.tsx");
const score = read("../src/components/ScoreStudioView.tsx");
const studio = read("../src/components/studio/StudioView.tsx");
const videoPanel = read("../src/components/VideoPanel.tsx");
const videoHub = read("../src/components/VideoHubView.tsx");
const studioRoute = read("../src/app/api/studio/process/route.ts");
const studioParams = read("../src/lib/studio-params.ts");
const scorePanel = read("../src/components/ScorePanel.tsx");

function withFakeStorage(fn) {
  const map = new Map();
  const prev = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  };
  try {
    fn(map);
  } finally {
    globalThis.window = prev;
  }
}

test("허브 3버튼 — 같은 songId로 믹싱·악보·영상 링크, 비로그인은 예시 + openLogin", () => {
  assert.match(hub, /\/studio\?songId=\$\{id\}/);
  assert.match(hub, /\/score\?songId=\$\{id\}/);
  assert.match(hub, /\/room\?video=1&songId=\$\{id\}#video-deeplink/);
  assert.match(hub, /data-song-hub-btn=\{h\.key\}/);
  assert.match(hub, /data-song-hub-example/);
  assert.match(hub, /openLogin\("로그인하면 곡 한 번 올려 믹싱·악보·영상으로 이어서 만들 수 있어요"\)/);
  // 3버튼은 모바일에서도 한 줄 3등분
  assert.match(hub, /grid grid-cols-3 gap-1\.5/);
  // 흐름 스텝 바 4칸: 곡 올리기 → ① 믹싱 → ② 영상 → ③ 악보
  for (const s of ["곡 올리기", "믹싱", "영상", "악보", "듣고 💾 저장", "보고 💾 저장", "수정·💾 저장"]) {
    assert.ok(hub.includes(s), `흐름 스텝에 ${s} 가 있어야 한다`);
  }
});

test("곡 카드·/score·/studio·/video 모두 같은 SongHub 와 흐름을 보여 준다", () => {
  assert.match(room, /<SongHub songId=\{song\.id\} title=\{song\.title\}/);
  assert.match(score, /<SongHub\s+songId=\{songId \|\| activeTrack\?\.id \|\| undefined\}/);
  assert.match(score, /<WorkflowSteps \/>/);
  assert.match(studio, /<SongHub songId=\{hubSong\?\.id\} title=\{hubSong\?\.title\} active="studio"/);
  assert.match(studio, /<WorkflowSteps \/>/);
  assert.match(videoHub, /<SongHub songId=\{selectedSongId \|\| undefined\}/);
  assert.match(videoHub, /<WorkflowSteps plain \/>/); // v5.9 번호순 개편: 허브에서는 번호를 빼고 흐름만
  assert.match(videoHub, /data-video-song-select/);
  // 영상 카드·③·④ CTA 도 고른 곡이 있으면 그 곡으로 (v5.9 longformHref 하나로 모음)
  assert.match(videoHub, /const longformHref = selectedSongId\s*\n?\s*\? `\/room\?video=1&songId=\$\{encodeURIComponent\(selectedSongId\)\}#video-deeplink`/);
  assert.ok(videoHub.includes("href={longformHref}"), "① 카드·③·④ 가 같은 longformHref 를 쓴다");
});

test("재업로드 0회 — /score 새 음원은 한 번만 올리고, /score?songId·/studio?songId·영상은 기존 곡을 재사용", () => {
  // /score: URL songId 를 골라 바로 이어서 만든다
  assert.match(score, /new URLSearchParams\(window\.location\.search\)\.get\("songId"\)/);
  assert.match(score, /if \(sid && songs\.some\(\(s\) => s\.id === sid\)\) pickSong\(sid\)/);
  // /score: 업로드 경로는 /api/songs/upload 하나뿐 (makeScore 안에서 파일이 있을 때만 — 개시 POST + 완료 PUT = 한 번의 업로드)
  const make = score.slice(score.indexOf("async function makeScore"), score.indexOf("const mainFiles"));
  assert.equal((make.match(/"\/api\/songs\/upload"/g) ?? []).length, 2);
  assert.equal((score.match(/"\/api\/songs\/upload"/g) ?? []).length, 2);
  // /studio: ?songId= 로 내 방 곡을 불러와 파일 없이 그 곡 그대로
  assert.match(studio, /get\("songId"\)/);
  assert.match(studio, /data-studio-song-reuse=\{reuseSong\.id\}/);
  assert.match(studio, /reuseSong \? \{ songId: reuseSong\.id \} : \{\}/);
  assert.match(studio, /if \(mode === "simple" && !simpleFile && !hubSong\) need\.push\("곡 파일"\)/);
  // 서버: inputs 없이 songId만 오면 내 곡(songs.user_id=me, status≠draft) wav_key 를 master 입력으로 — 남의 곡 차단
  assert.match(studioRoute, /reusedSongKey/);
  assert.match(studioRoute, /\.eq\("user_id", session\.user\.id\)[\s\S]{0,120}\.neq\("status", "draft"\)/);
  assert.match(studioRoute, /inputs\.push\(\{ kind: "master", key: reusedSongKey \}\)/);
  assert.match(studioRoute, /k !== reusedSongKey && \(!k\.startsWith\(ownPrefix\)/);
  // 스키마도 songId 재사용을 허용(단, quick_pro 는 두 스템 필요 그대로)
  assert.match(studioParams, /val\.mode === "simple" && !val\.inputs\.master && !val\.songId/);
  assert.match(studioParams, /val\.mode === "master_pro" && !val\.inputs\.master && !val\.inputs\.vocal && !val\.songId/);
});

test("가사 1회 입력 재사용 — 곡(songId)마다 저장·복원, 빈 가사·다른 곡과 섞이지 않는다", () => {
  withFakeStorage(() => {
    assert.equal(loadSongLyrics("song-a"), null);
    saveSongLyrics("song-a", "첫째 줄 가사\n둘째 줄 가사입니다", "idle");
    const a = loadSongLyrics("song-a");
    assert.equal(a?.lyrics, "첫째 줄 가사\n둘째 줄 가사입니다");
    assert.equal(a?.state, "idle");
    // 다른 곡은 빈 상태
    assert.equal(loadSongLyrics("song-b"), null);
    // 연주곡(no_vocal) 상태도 저장·복원
    saveSongLyrics("song-b", "", "no_vocal");
    assert.equal(loadSongLyrics("song-b")?.state, "no_vocal");
    // 가사가 있는 곡을 지우면 저장도 지워진다
    saveSongLyrics("song-a", "   ", "idle");
    assert.equal(loadSongLyrics("song-a"), null);
    // "new"(아직 곡 번호 없음)는 저장하지 않는다
    saveSongLyrics("new", "가사", "idle");
    assert.equal(loadSongLyrics("new"), null);
  });
  // 악보(/score) · 내 방 악보 카드 · 영상 — 모두 같은 저장소를 읽고 쓴다
  assert.match(score, /saveSongLyrics\(init\.songId, lyrics, lyricsImportState\);[\s\S]{0,80}lyricsSongRef\.current = init\.songId;/);
  assert.match(score, /const saved = loadSongLyrics\(songId\)/);
  assert.match(scorePanel, /const saved = loadSongLyrics\(trackId\)/);
  assert.match(scorePanel, /saveSongLyrics\(trackId, lyrics, lyricsImportState\)/);
  assert.match(videoPanel, /const saved = loadSongLyrics\(trackId\)/);
  assert.match(videoPanel, /saveSongLyrics\(trackId, lyrics, lyricsImportState\)/);
  // 새 파일을 고르면(다른 곡) 앞 곡 가사를 비운다
  assert.match(score, /function pickFile[\s\S]{0,400}lyricsSongRef\.current = "";[\s\S]{0,120}setLyrics\(""\)/);
});

test("1→2→3 이어가기 — 믹싱(저장 직후) → 영상 → 악보, 악보 완료 후 믹싱·영상으로", () => {
  // ① 믹싱 결과: 💾 저장 버튼 그대로 + 다음 영상(강조) · 악보 바로
  const saveIdx = studio.indexOf("data-studio-save");
  const nextVideoIdx = studio.indexOf("data-studio-next-video");
  const nextScoreIdx = studio.indexOf("data-studio-next-score");
  assert.ok(saveIdx > 0 && nextVideoIdx > saveIdx && nextScoreIdx > nextVideoIdx);
  assert.ok(studio.includes("다음: 🎬 쇼츠·롱폼 영상 만들기 →"));
  assert.ok(studio.includes("🎼 악보 바로 만들기"));
  assert.match(studio, /job\.songId \? `\/room\?video=1&songId=\$\{encodeURIComponent\(job\.songId\)\}#video-deeplink` : "\/video"/);
  // ② 영상 완료 카드: MP4 다운로드 · 썸네일 뒤에 다음 악보 버튼
  const vidThumb = videoPanel.indexOf("data-video-thumb");
  const vidNext = videoPanel.indexOf("data-video-next-score");
  assert.ok(vidThumb > 0 && vidNext > vidThumb);
  assert.ok(videoPanel.includes("다음: 🎼 악보 만들고 수정하기 →"));
  assert.match(videoPanel, /href=\{`\/score\?songId=\$\{encodeURIComponent\(trackId\)\}`\}/);
  // ③ 악보 완료 후: 믹싱·영상으로 돌아가기 (완료 작업이 있을 때만)
  assert.match(score, /!running && jobs\.some\(\(j\) => j\.status === "done"\)/);
  assert.match(score, /data-score-next-studio/);
  assert.match(score, /data-score-next-video/);
  assert.match(score, /href=\{`\/studio\?songId=\$\{encodeURIComponent\(activeTrack\.id\)\}`\}/);
});

test("영상은 믹싱본을 기본 음원으로 쓰고, 믹싱본이 없으면 원본으로 몰래 바꾸지 않는다", async () => {
  const { readFileSync } = await import("node:fs");
  const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  const route = src("app/api/video/route.ts");
  assert.match(route, /latestStudioMaster\(db\(\), user, song\.id\)/);
  assert.match(route, /code: "no_master"/);
  assert.match(route, /wav: audioKey/);
  assert.match(route, /presignGetVideo\(audioKey, 3600\)/);
  const master = src("lib/studio-master.ts");
  assert.match(master, /\.eq\("user_id", userId\)/);
  assert.match(master, /startsWith\(`masters\/\$\{userId\}\/`\)/);
  assert.match(src("components/VideoPanel.tsx"), /data-video-audio-source/);
});

test("곡을 바꾸면 앞 곡의 타임코드를 항상 비우고, 거절된 파일은 믹싱하지 않는다", async () => {
  const { readFileSync } = await import("node:fs");
  const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  assert.match(src("components/ScoreStudioView.tsx"), /setLyrics\(saved\?\.lyrics \?\? ""\);[\s\S]{0,200}setTimedLines\(\[\]\);/);
  assert.match(src("app/api/studio/process/route.ts"), /\.neq\("status", "rejected"\)/);
});
