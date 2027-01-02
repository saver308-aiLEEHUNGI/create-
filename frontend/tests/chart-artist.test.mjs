// K-AI MUSIC 순위표 🎤 아이디 → 해당 작성자의 공개 곡 전부 보기 — 시험
// 실행: node --test tests/chart-artist.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  ARTIST_KEY_RE,
  artistKeyForUser,
  artistKeyForDemo,
  resolveDemoArtistName,
  selectArtistSongIds,
  loadArtistPublicSnapshot,
  clearArtistSnapshotCache,
  ArtistSnapshotError,
} from "../src/lib/artist-key.ts";
import {
  summarizeArtistItems,
  sortArtistItems,
  artistRankLabel,
  artistGenreRankLabel,
  artistDateLabel,
  canSortArtistByDate,
} from "../src/lib/artist-songs.ts";

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const chartView = read("../src/components/ChartView.tsx");
const chartRoute = read("../src/app/api/chart/route.ts");
const artistRoute = read("../src/app/api/chart/artist/route.ts");
const artistKeySrc = read("../src/lib/artist-key.ts");
const artistSongsSrc = read("../src/lib/artist-songs.ts");
const types = read("../src/lib/types.ts");
const mappers = read("../src/lib/mappers.ts");
const demoData = read("../src/lib/demo-data.ts");

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const USER_C = "33333333-3333-4333-8333-333333333333";
const SONG_A1 = "aaaaaaaa-0000-4000-8000-000000000001";
const SONG_A2 = "aaaaaaaa-0000-4000-8000-000000000002";
const SONG_B1 = "bbbbbbbb-0000-4000-8000-000000000001";

const item = (o = {}) => ({
  songId: "s",
  rank: 1,
  title: "곡",
  artist: "MUZITONG",
  genre: "발라드",
  grade: "SELECTED",
  aiScore: 80,
  blindScore: null,
  expertScore: null,
  chartScore: 20,
  playCount: 0,
  completeRate: null,
  youtubeUrl: null,
  durationSec: 200,
  audioUrl: null,
  genreRank: 1,
  genreTotal: 5,
  overallRank: 1,
  overallTotal: 5,
  isMine: false,
  artistKey: "AbCdEfGhIjKlMnOp",
  createdAt: null,
  ...o,
});

/* ---------------- artistKey (불투명 HMAC 토큰) ---------------- */

test("artistKey — 계정마다 다른 결정적 불투명 토큰, raw user_id·이메일을 품지 않는다", () => {
  const ka = artistKeyForUser(USER_A);
  const kb = artistKeyForUser(USER_B);
  assert.equal(ka, artistKeyForUser(USER_A), "같은 계정 → 항상 같은 키");
  assert.notEqual(ka, kb, "다른 계정 → 다른 키");
  assert.match(ka, ARTIST_KEY_RE);
  assert.equal(ka.length, 16);
  assert.equal(ka.includes(USER_A), false);
  assert.equal(ka.includes(USER_A.slice(0, 8)), false);
  assert.equal(ka.toLowerCase().includes("11111111"), false);
  assert.equal(ka.includes("@"), false);

  const demo = artistKeyForDemo("MUZITONG");
  assert.match(demo, ARTIST_KEY_RE);
  assert.equal(demo, artistKeyForDemo("  MUZITONG  "), "앞뒤 공백 무시");
  assert.notEqual(demo, ka, "데모 키와 계정 키는 다른 시드");

  assert.equal(ARTIST_KEY_RE.test(""), false);
  assert.equal(ARTIST_KEY_RE.test("../etc/passwd"), false);
  assert.equal(ARTIST_KEY_RE.test("short"), false);
  assert.equal(ARTIST_KEY_RE.test("a".repeat(40)), false);
});

/* ---------------- 동명이인·비공개 곡 필터 ---------------- */

test("동명이인 두 계정이 같은 표시명을 써도 artistKey 로 섞이지 않는다", () => {
  const owners = new Map([
    [SONG_A1, { userId: USER_A, wavKey: "a1.wav", createdAt: "2026-12-01T00:00:00Z" }],
    [SONG_A2, { userId: USER_A, wavKey: "a2.wav", createdAt: "2026-12-02T00:00:00Z" }],
    [SONG_B1, { userId: USER_B, wavKey: "b1.wav", createdAt: "2026-12-03T00:00:00Z" }],
  ]);
  // 세 곡 모두 표시명(artist_name)이 같다
  const rows = [
    { song_id: SONG_A1, artist_name: "MUZITONG" },
    { song_id: SONG_B1, artist_name: "MUZITONG" },
    { song_id: SONG_A2, artist_name: "MUZITONG" },
  ];
  const selA = selectArtistSongIds(rows, owners, artistKeyForUser(USER_A));
  assert.equal(selA.userId, USER_A);
  assert.deepEqual(selA.songIds, [SONG_A1, SONG_A2], "A 계정 곡만 (B 계정 동명 곡 제외)");
  const selB = selectArtistSongIds(rows, owners, artistKeyForUser(USER_B));
  assert.equal(selB.userId, USER_B);
  assert.deepEqual(selB.songIds, [SONG_B1], "B 계정 곡만 (A 계정 동명 곡 제외)");

  // 없는 계정 키·형식 오류 키 → 빈 결과
  assert.deepEqual(selectArtistSongIds(rows, owners, artistKeyForUser(USER_C)), { userId: null, songIds: [] });
  assert.deepEqual(selectArtistSongIds(rows, owners, "bad key!!"), { userId: null, songIds: [] });
  assert.deepEqual(selectArtistSongIds(rows, owners, ""), { userId: null, songIds: [] });

  // 비공개·심사 대기·거절 곡은 공개 뷰(v_chart_public)에 없으므로 owner 맵에도 없다 → 목록에 끼지 않는다
  const ownersPublicOnly = new Map([[SONG_A1, owners.get(SONG_A1)]]);
  assert.deepEqual(selectArtistSongIds(rows, ownersPublicOnly, artistKeyForUser(USER_A)).songIds, [SONG_A1]);
});

test("데모 모드 — 표시명으로 아티스트를 찾고 같은 이름의 곡을 전부 모은다", () => {
  const key = artistKeyForDemo("MUZITONG");
  const names = ["MUZITONG", "이안", "서윤", "MUZITONG"];
  assert.equal(resolveDemoArtistName(names, key), "MUZITONG");
  // 계정 키로는 데모 아티스트를 찾지 못하고, 없는 키·형식 오류 키도 null
  assert.equal(resolveDemoArtistName(names, artistKeyForUser(USER_A)), null);
  assert.equal(resolveDemoArtistName(names, "bad key!!"), null);
  // demo-data 데모 차트에는 같은 아티스트의 곡이 여러 장르에 걸쳐 여러 곡 있어야
  // '장르 필터 무관 전곡' 을 체험 모드에서도 확인할 수 있다.
  const muziRows = demoData.split("\n").filter((line) => line.includes('artist: "MUZITONG"'));
  assert.ok(muziRows.length >= 4, `데모 MUZITONG 곡 ${muziRows.length}곡`);
  const genres = new Set(muziRows.map((line) => line.match(/genre: "([^"]+)"/)?.[1]).filter(Boolean));
  assert.ok(genres.size >= 2, "데모 MUZITONG 은 2개 이상 장르");
});

/* ---------------- 요약·정렬·뱃지 ---------------- */

test("summarizeArtistItems — 총 재생수 합계·대표 장르·장르 수", () => {
  const songs = [
    item({ songId: "1", genre: "발라드", playCount: 120, chartScore: 25 }),
    item({ songId: "2", genre: "발라드", playCount: 30, chartScore: 22 }),
    item({ songId: "3", genre: "CCM", playCount: 50, chartScore: 24 }),
    item({ songId: "4", genre: "발라드", playCount: 0, chartScore: 10 }),
  ];
  assert.deepEqual(summarizeArtistItems(songs), { playTotal: 200, topGenre: "발라드", genreCount: 2 });
  assert.deepEqual(summarizeArtistItems([]), { playTotal: 0, topGenre: null, genreCount: 0 });
  // 곡 수 동률이면 점수 합이 큰 장르가 대표 장르
  const tie = [item({ songId: "a", genre: "록", chartScore: 10 }), item({ songId: "b", genre: "힙합", chartScore: 30 })];
  assert.equal(summarizeArtistItems(tie).topGenre, "힙합");
});

test("sortArtistItems — 순위순(차트 밖은 뒤)·최신순(날짜 없으면 뒤), 원본 불변", () => {
  const base = [
    item({ songId: "c", rank: 0, overallRank: 0, genreRank: null, chartScore: 5, createdAt: "2026-12-03T00:00:00Z" }),
    item({ songId: "a", rank: 12, overallRank: 12, genreRank: 4, createdAt: "2026-12-01T00:00:00Z" }),
    item({ songId: "b", rank: 3, overallRank: 3, genreRank: 1, createdAt: "2026-12-04T00:00:00Z" }),
  ];
  const byRank = sortArtistItems(base, "rank");
  assert.deepEqual(
    byRank.map((s) => s.songId),
    ["b", "a", "c"],
  );
  const byRecent = sortArtistItems(base, "recent");
  assert.deepEqual(
    byRecent.map((s) => s.songId),
    ["b", "c", "a"],
  );
  assert.deepEqual(
    base.map((s) => s.songId),
    ["c", "a", "b"],
    "원본 배열 순서 유지",
  );
  // createdAt 이 모두 없는 데모 목록은 최신순에서도 순위순 그대로
  const noDate = [item({ songId: "x", rank: 9 }), item({ songId: "y", rank: 2 })];
  assert.deepEqual(
    sortArtistItems(noDate, "recent").map((s) => s.songId),
    ["y", "x"],
  );
});

test("순위 뱃지 문구 — 전체 n위 / 장르 m위 / 차트 밖", () => {
  assert.equal(artistRankLabel(item({ rank: 12, overallRank: 12 })), "전체 12위");
  assert.equal(artistRankLabel(item({ rank: 0 })), "차트 밖");
  assert.equal(artistGenreRankLabel(item({ genre: "발라드", genreRank: 3 })), "발라드 3위");
  assert.equal(artistGenreRankLabel(item({ rank: 0, genreRank: null })), null);
  assert.equal(artistGenreRankLabel(item({ genreRank: null })), null);
});

test("등록일 표시 — 한국시간(Asia/Seoul) 기준 날짜, 자정~오전 9시 곡이 전날로 보이지 않는다", () => {
  // 한국시간 2026-12-19 00:30 = UTC 2026-12-18 15:30 → UTC 날을 자르면 12-18 로 하루 빠진다
  assert.equal(artistDateLabel("2026-12-18T15:30:00.000Z"), "2026-12-19");
  assert.equal(artistDateLabel("2026-12-18T16:30:00.000Z"), "2026-12-19");
  assert.equal(artistDateLabel("2026-12-19T02:00:28.830677+00:00"), "2026-12-19");
  assert.equal(artistDateLabel("2026-12-31T15:00:00.000Z"), "2027-01-01");
  assert.equal(artistDateLabel(null), "");
  assert.equal(artistDateLabel("not-a-date"), "");
});

test("canSortArtistByDate — 등록일이 곡마다 달라야 최신순 버튼을 보인다", () => {
  // 운영 23곡처럼 createdAt 이 모두 같으면(일괄 등록) 최신순이 아무것도 바꾸지 않으므로 버튼을 숨긴다
  assert.equal(
    canSortArtistByDate([
      item({ songId: "a", createdAt: "2026-12-19T02:00:28.830677+00:00" }),
      item({ songId: "b", createdAt: "2026-12-19T02:00:28.830677+00:00" }),
    ]),
    false,
  );
  assert.equal(
    canSortArtistByDate([
      item({ songId: "a", createdAt: "2026-12-01T00:00:00Z" }),
      item({ songId: "b", createdAt: "2026-12-05T00:00:00Z" }),
    ]),
    true,
  );
  // 날짜가 하나도 없으면(데모) 숨김
  assert.equal(canSortArtistByDate([item({ createdAt: null }), item({ createdAt: undefined })]), false);
});

/* ---------------- 응답 계약·화면 계약 (소스 검사) ---------------- */

test("ChartItem 타입·매퍼·데모 데이터에 artistKey 가 있다", () => {
  assert.match(types, /artistKey:\s*string;/);
  assert.match(types, /export interface ArtistChartResponse/);
  assert.match(types, /export interface ArtistChartSummary/);
  assert.match(mappers, /artistKey:\s*""/);
  assert.match(demoData, /artistKey:\s*""/);
  // artist-songs.ts 는 클라이언트에서도 import 하므로 서버 전용 모듈을 가져오지 않는다
  assert.equal(/from\s+"node:crypto"/.test(artistSongsSrc), false);
  assert.equal(/from\s+"\.\/env"/.test(artistSongsSrc), false);
});

test("GET /api/chart — 곡마다 artistKey 를 싣고 raw user_id·이메일을 내보내지 않는다", () => {
  assert.match(chartRoute, /select\("id,wav_key,user_id,contrib_detail"\)/);
  assert.match(chartRoute, /artistKeyForUser\(/);
  assert.match(chartRoute, /artistKey: artistKeyOf\(/);
  assert.match(chartRoute, /artistKey: artistKeyForDemo\(item\.artist\)/);
  assert.equal(chartRoute.includes("email"), false);
  assert.equal(/user_id\s*:/.test(chartRoute), false, "응답 객체에 user_id 키 없음");
  assert.equal(/ownerId\s*:.*email/.test(chartRoute), false);
});

test("GET /api/chart/artist — 공개 차트 뷰만 읽고 artistKey 로 계정을 골라 전곡을 돌려준다", () => {
  // 뷰·작성자 조회는 공유 로더(artist-key.ts)가 한다: 공개 차트 뷰 v_chart_public + songs(id,wav_key,user_id,created_at)
  assert.match(artistKeySrc, /from\("v_chart_public"\)/);
  assert.match(artistKeySrc, /select\("id,wav_key,user_id,created_at"\)/);
  assert.equal(/from\("songs"\)[\s\S]{0,120}status/.test(artistKeySrc), false, "곡 상태 필터는 뷰가 담당");
  assert.match(artistRoute, /selectArtistSongIds\(rows, owners, key\)/);
  assert.match(artistRoute, /artistKey:\s*key/);
  assert.match(artistRoute, /total:\s*items\.length/);
  assert.match(artistRoute, /summary:\s*summarizeArtistItems\(items\)/);
  assert.equal(artistRoute.includes("email"), false);
  assert.equal(artistKeySrc.includes("email"), false);
  assert.equal(/user_id\s*:/.test(artistRoute), false, "응답 객체에 user_id 키 없음");
  // 장르 필터·limit 없이 뷰 전체를 읽는다(장르 무관·전곡)
  assert.equal(/genre\s*!==\s*"all"/.test(artistRoute), false);
  assert.equal(/\.limit\(/.test(artistRoute), false);
  assert.equal(/\.limit\(/.test(artistKeySrc), false);
  // 재생 URL 정책은 기존 차트와 동일 — 회원 완곡 presign, 비회원 60초 미리듣기 스트림
  assert.match(artistRoute, /presignGet\(wavKey, 3600\)/);
  assert.match(artistRoute, /chartPreviewUrl\(songId\)/);
  assert.match(artistRoute, /if \(authed\)/);
  // 데모 모드 지원
  assert.match(artistRoute, /resolveDemoArtistName/);
  assert.match(artistRoute, /demo:\s*true/);
  // 없는 키는 404
  assert.match(artistRoute, /fail\(404, "artist_not_found"/);
  // 조회 실패를 조용히 넘기지 않는다 — 일부 묶음이라도 실패하면 500 으로 끝내고 화면의 '다시 시도'가 받는다
  assert.equal(/if \(lookup\.error\) continue/.test(artistRoute), false);
  assert.equal(/if \(lookup\.error\) continue/.test(artistKeySrc), false);
  assert.match(artistKeySrc, /artist_owner_lookup_failed/);
  // 1만 곡 초과로 조용히 잘리지 않게 오류로 알린다
  assert.match(artistKeySrc, /chart_too_large/);
  // 아무 키나 넣어도 매번 전체 뷰를 다시 읽지 않도록 짧은 스냅샷 캐시를 쓴다
  assert.match(artistKeySrc, /snapshotCache/);
  assert.match(artistKeySrc, /ARTIST_SNAPSHOT_TTL_MS/);
  assert.match(artistRoute, /loadArtistPublicSnapshot/);
});

/* ---------------- 공개 차트 스냅샷 로더 (가짜 DB 로 실제 동작 시험) ---------------- */

function makeFakeDb({ rows, owners = {}, lookupFail = () => false, viewFail = false, moreAfterMax = false }) {
  const calls = { view: 0, lookup: 0 };
  const db = {
    from(table) {
      if (table === "v_chart_public") {
        return {
          select(columns) {
            return {
              order() {
                return {
                  async range(from, to) {
                    calls.view += 1;
                    if (viewFail) return { data: null, error: { message: "view boom" } };
                    if (columns === "song_id") {
                      return { data: moreAfterMax ? [{ song_id: "overflow" }] : [], error: null };
                    }
                    return { data: rows.slice(from, to + 1).slice(0, 1000), error: null };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "songs") {
        return {
          select() {
            return {
              async in(_column, ids) {
                const idx = calls.lookup++;
                if (lookupFail(idx)) return { data: null, error: { message: "lookup boom" } };
                return { data: ids.map((id) => owners[id]).filter(Boolean), error: null };
              },
            };
          },
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
  };
  return { db, calls };
}

const makeRows = (n, prefix = "s") =>
  Array.from({ length: n }, (_, i) => ({ song_id: `${prefix}${i}`, rank: i + 1, genre: "발라드" }));
const makeOwners = (rows, userId = USER_A) =>
  Object.fromEntries(rows.map((r) => [r.song_id, { id: r.song_id, wav_key: `${r.song_id}.wav`, user_id: userId, created_at: "2026-12-19T02:00:28.830677+00:00" }]));

const expectSnapshotError = async (promise, status, code) => {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof ArtistSnapshotError, `ArtistSnapshotError 가 아님: ${err}`);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
};

test("작성자 조회 묶음이 하나라도 실패하면 '일부만 총 N곡'(200)이 아니라 500 오류", async () => {
  clearArtistSnapshotCache();
  const rows = makeRows(125); // 100 + 25 → 조회 묶음 2개
  const owners = makeOwners(rows);
  // 첫 묶음(idx 0)은 성공, 두 번째 묶음(idx 1)만 실패
  const { db, calls } = makeFakeDb({ rows, owners, lookupFail: (i) => i === 1 });
  await expectSnapshotError(loadArtistPublicSnapshot(db, () => 1000), 500, "artist_owner_lookup_failed");
  assert.equal(calls.lookup, 2, "두 묶음 모두 조회를 시도했어야 함");
  // 실패한 결과는 캐시되지 않는다 — 다음 요청은 다시 조회한다
  const retry = makeFakeDb({ rows, owners });
  const snap = await loadArtistPublicSnapshot(retry.db, () => 1000);
  assert.equal(snap.owners.size, 125);
  clearArtistSnapshotCache();
});

test("모든 작성자 조회가 실패해도 500(404·빈 목록으로 속이지 않는다) + 뷰 조회 실패도 500", async () => {
  clearArtistSnapshotCache();
  const rows = makeRows(30, "allfail");
  const { db } = makeFakeDb({ rows, owners: {}, lookupFail: () => true });
  await expectSnapshotError(loadArtistPublicSnapshot(db, () => 1000), 500, "artist_owner_lookup_failed");
  clearArtistSnapshotCache();
  const { db: viewErrDb } = makeFakeDb({ rows, viewFail: true });
  await expectSnapshotError(loadArtistPublicSnapshot(viewErrDb, () => 1000), 500, "artist_query_failed");
  clearArtistSnapshotCache();
});

test("공개 차트 스냅샷 — 성공 시 행·작성자 반환, 15초 캐시(같은 기간 두 번째 호출은 DB 조회 없음)", async () => {
  clearArtistSnapshotCache();
  const rows = makeRows(150);
  const owners = makeOwners(rows);
  const { db, calls } = makeFakeDb({ rows, owners });
  let t = 100000;
  const snap1 = await loadArtistPublicSnapshot(db, () => t);
  assert.equal(snap1.rows.length, 150);
  assert.equal(snap1.owners.size, 150);
  assert.equal(calls.view, 1);
  assert.equal(calls.lookup, 2);
  t += 14_000; // 15초 안
  await loadArtistPublicSnapshot(db, () => t);
  assert.equal(calls.view, 1, "캐시 중에는 뷰를 다시 읽지 않는다");
  t += 2_000; // 15초 경과
  await loadArtistPublicSnapshot(db, () => t);
  assert.equal(calls.view, 2, "TTL 이 지나면 다시 읽는다");
  clearArtistSnapshotCache();
});

test("공개 곡이 상한(1만 곡)을 넘으면 503 chart_too_large, 정확히 1만 곡이면 정상", async () => {
  clearArtistSnapshotCache();
  const rows = makeRows(10000);
  const owners = makeOwners(rows);
  const over = makeFakeDb({ rows, owners, moreAfterMax: true });
  await expectSnapshotError(loadArtistPublicSnapshot(over.db, () => 1000), 503, "chart_too_large");
  assert.equal(over.calls.view, 11, "10페이지 + 상한 확인 1행");
  clearArtistSnapshotCache();
  const exact = makeFakeDb({ rows, owners, moreAfterMax: false });
  const snap = await loadArtistPublicSnapshot(exact.db, () => 1000);
  assert.equal(snap.rows.length, 10000);
  clearArtistSnapshotCache();
});

test("ChartView — 아이디 클릭 시 서버에서 전체 곡을 불러오고 로딩·오류 재시도·빈 상태·정렬을 갖춘다", () => {
  // 기존: 화면에 불러온 차트 조각(items)만 거르던 코드는 제거됐다
  assert.equal(chartView.includes("items.filter((t) => t.artist === artist)"), false);
  // 서버 호출
  assert.match(chartView, /\/api\/chart\/artist\?key=\$\{encodeURIComponent\(artistSel\.key\)\}/);
  // 모달·총 곡 수·안내 문구
  assert.match(chartView, /data-artist-modal/);
  assert.match(chartView, /data-artist-total/);
  assert.match(chartView, /총 \$\{artistData\.total\}곡/);
  assert.match(chartView, /차트 전체 · 장르 무관/);
  // 로딩·오류 재시도·빈 상태
  assert.match(chartView, /전체 곡을 불러오는 중/);
  assert.match(chartView, /data-artist-error/);
  assert.match(chartView, /data-artist-retry/);
  assert.match(chartView, /다시 시도/);
  assert.match(chartView, /이 아티스트의 공개된 차트 곡이 없습니다/);
  // 아이디 버튼·곡 행·재생 버튼·재생 중 표시
  assert.match(chartView, /data-artist-link=\{item\.songId\}/);
  assert.match(chartView, /data-artist-song=\{item\.songId\}/);
  assert.match(chartView, /data-listen-modal=\{item\.songId\}/);
  assert.match(chartView, /isCurrent\(item\.songId\)/);
  // 순위·장르 뱃지 + 정렬 전환 + 1줄 요약
  assert.match(chartView, /artistRankLabel\(item\)/);
  assert.match(chartView, /artistGenreRankLabel\(item\)/);
  assert.match(chartView, /data-artist-sort="rank"/);
  assert.match(chartView, /data-artist-sort="recent"/);
  // 최신순은 등록일이 곡마다 다를 때만 보인다(운영 23곡은 날짜가 모두 같아 숨김)
  assert.match(chartView, /canSortArtistByDate\(artistData\.items\)/);
  // 등록일은 한국시간 기준으로 표시
  assert.match(chartView, /artistDateLabel\(item\.createdAt\)/);
  assert.equal(chartView.includes("item.createdAt.slice(0, 10)"), false);
  assert.match(chartView, /총 재생수/);
  assert.match(chartView, /대표 장르/);
  // 닫기 3종: ESC · 브라우저 뒤로가기(popstate) · 닫기/이전 버튼
  assert.match(chartView, /e\.key === "Escape"/);
  assert.match(chartView, /addEventListener\("popstate"/);
  assert.match(chartView, /window\.history\.pushState/);
  assert.match(chartView, /ModalNav onBack=\{closeArtist\}/);
  assert.match(chartView, /onClick=\{closeArtist\}/);
  // 재생을 시작한 목록을 기억해 다음 곡을 찾는다(모달에서 시작한 목록 유지)
  assert.match(chartView, /setQueueSnapshot\(fromQueue/);
  assert.match(chartView, /togglePlay\(item, artistSongs\)/);
  assert.match(chartView, /togglePlay\(next, playbackQueue\)/);
  assert.match(chartView, /togglePlay\(nextTrack, playbackQueue\)/);
  assert.match(chartView, /artistData\?\.items\.find/);
});
