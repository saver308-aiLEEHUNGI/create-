import { createHmac } from "node:crypto";

/**
 * 아티스트(작성자 계정) 공개 식별자 — artistKey.
 * 차트 응답에 raw user_id·이메일을 내보내지 않으면서도, 같은 표시명(artist_name)을 쓰는
 * 서로 다른 두 계정의 곡이 섞이지 않게 '계정' 단위로 묶어 주는 불투명 토큰이다.
 * · user_id 원문이 아니라 HMAC-SHA256(서버 비밀) 앞 12바이트(base64url 16자)라 되돌릴 수 없다.
 * · 서버 비밀(secret)이 같으면 항상 같은 값이 나온다(차트 응답 → 클릭 → 조회).
 * · 비밀은 env.ts 와 같은 순서로 환경변수에서 읽는다: ARTIST_KEY_SECRET → PROOF_HMAC_SECRET
 *   → WORKER_CALLBACK_SECRET → SUPABASE_SERVICE_ROLE_KEY. (env.ts 를 import 하면 이 파일을
 *   node --test 가 그대로 import 할 때 확장자 없는 상대 경로를 해석하지 못해 직접 읽는다)
 */
export const ARTIST_KEY_RE = /^[A-Za-z0-9_-]{12,32}$/;

const readEnv = (key: string): string => (process.env[key] ?? "").trim();

function secret(): string {
  return (
    readEnv("ARTIST_KEY_SECRET") ||
    readEnv("PROOF_HMAC_SECRET") ||
    readEnv("WORKER_CALLBACK_SECRET") ||
    readEnv("SUPABASE_SERVICE_ROLE_KEY") ||
    "kaimusic-artist-key-v1-local"
  );
}

export function artistKeyForSeed(seed: string): string {
  return createHmac("sha256", secret()).update(`artist:v1:${seed}`, "utf8").digest("base64url").slice(0, 16);
}

export function artistKeyForUser(userId: string): string {
  return artistKeyForSeed(`user:${String(userId ?? "").trim()}`);
}

export function artistKeyForDemo(artistName: string): string {
  return artistKeyForSeed(`demo:${String(artistName ?? "").trim().normalize("NFC")}`);
}

export interface SongOwnerInfo {
  userId: string;
  wavKey: string | null;
  createdAt: string | null;
}

/** 공개 차트 곡들의 작성자 목록에서 artistKey 에 해당하는 계정(user_id)을 찾는다. */
export function resolveArtistUserId(owners: Iterable<SongOwnerInfo>, artistKey: string): string | null {
  if (!ARTIST_KEY_RE.test(artistKey)) return null;
  for (const owner of owners) {
    const uid = String(owner.userId ?? "").trim();
    if (!uid) continue;
    if (artistKeyForUser(uid) === artistKey) return uid;
  }
  return null;
}

/** 체험(데모) 모드 — 계정 ID 가 없으므로 표시명(artist)으로 아티스트를 찾는다. */
export function resolveDemoArtistName(artistNames: Iterable<string>, artistKey: string): string | null {
  if (!ARTIST_KEY_RE.test(artistKey)) return null;
  for (const name of artistNames) {
    if (artistKeyForDemo(name) === artistKey) return name;
  }
  return null;
}

/**
 * 공개 차트 행들 중 artistKey 가 가리키는 계정(user_id)의 곡만 고른다.
 * 같은 표시명(artist_name)을 쓰는 다른 계정이 있어도 artistKey 가 다르면 섞이지 않는다.
 */
export function selectArtistSongIds(
  rows: { song_id?: unknown; id?: unknown }[],
  owners: Map<string, SongOwnerInfo>,
  artistKey: string,
): { userId: string | null; songIds: string[] } {
  const userId = resolveArtistUserId(owners.values(), artistKey);
  if (!userId) return { userId: null, songIds: [] };
  const songIds = rows
    .map((row) => String(row.song_id ?? row.id ?? ""))
    .filter((id) => id.length > 0 && owners.get(id)?.userId === userId);
  return { userId, songIds };
}

/* ---------------- 공개 차트 스냅샷 로더 (서버 전용 · 시험 가능) ---------------- */

export const ARTIST_SNAPSHOT_PAGE = 1000;
export const ARTIST_SNAPSHOT_MAX_ROWS = 10000;
export const ARTIST_SNAPSHOT_TTL_MS = 15_000;

export interface ArtistSnapshotQueryResult {
  data: unknown[] | null;
  error: { message?: string } | null;
}

/** Supabase 클라이언트 중 이 로더가 쓰는 부분만 추린 구조 타입(시험에서 가짜 DB 를 넣기 위해) */
export interface ArtistSnapshotDb {
  from(table: string): {
    select(columns: string): {
      order(
        column: string,
        options: { ascending: boolean },
      ): { range(from: number, to: number): PromiseLike<ArtistSnapshotQueryResult> };
      in(column: string, ids: string[]): PromiseLike<ArtistSnapshotQueryResult>;
    };
  };
}

export interface ArtistPublicSnapshot {
  at: number;
  rows: Record<string, unknown>[];
  owners: Map<string, SongOwnerInfo>;
}

/** 상태 코드가 있는 스냅샷 오류 — route 가 HTTP 응답으로 그대로 옮긴다 */
export class ArtistSnapshotError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const INTERNAL_ERR_MESSAGE = "일시적인 서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";

// 공개 차트 스냅샷의 짧은 서버 메모리 캐시(15초).
// 아무 키나 넣어도 보기 전체를 매번 다시 읽지 않게 하는 용도이며,
// 사용자별 요소(audioUrl·isMine)는 캐시하지 않고 요청마다 계산한다.
let snapshotCache: ArtistPublicSnapshot | null = null;
let snapshotInflight: Promise<ArtistPublicSnapshot> | null = null;

export function clearArtistSnapshotCache(): void {
  snapshotCache = null;
  snapshotInflight = null;
}

/**
 * 공개 차트 뷰(v_chart_public) 전체 + 곡별 작성자 정보(wav_key·user_id·created_at)를 읽는다.
 * - 뷰 페이지나 작성자 조회 묶음이 하나라도 실패하면 '일부 곡만 총 N곡'으로 보여 주지 않고
 *   오류(500)로 끝낸다 — 이 기능의 약속이 '전부'이므로 화면의 '다시 시도'가 다시 받게 한다.
 * - 상한(ARTIST_SNAPSHOT_MAX_ROWS)을 넘어 잘리는 경우도 503 오류로 알린다(조용한 누락 금지).
 */
export async function loadArtistPublicSnapshot(
  db: ArtistSnapshotDb,
  now: () => number = Date.now,
): Promise<ArtistPublicSnapshot> {
  if (snapshotCache && now() - snapshotCache.at < ARTIST_SNAPSHOT_TTL_MS) return snapshotCache;
  if (snapshotInflight) return snapshotInflight;

  const task = (async (): Promise<ArtistPublicSnapshot> => {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; from < ARTIST_SNAPSHOT_MAX_ROWS; from += ARTIST_SNAPSHOT_PAGE) {
      const { data, error } = await db
        .from("v_chart_public")
        .select("*")
        .order("rank", { ascending: true })
        .range(from, from + ARTIST_SNAPSHOT_PAGE - 1);
      if (error) {
        console.error(`[api] artist_query_failed: ${error.message ?? "unknown"}`);
        throw new ArtistSnapshotError(500, "artist_query_failed", INTERNAL_ERR_MESSAGE);
      }
      const chunk = (data ?? []) as Record<string, unknown>[];
      rows.push(...chunk);
      if (chunk.length < ARTIST_SNAPSHOT_PAGE) break;
    }
    if (rows.length >= ARTIST_SNAPSHOT_MAX_ROWS) {
      // 상한을 넘는 공개 곡이 실제로 있는지 한 줄 더 확인 — 없으면(정확히 상한) 그대로 진행.
      const { data: more, error: moreError } = await db
        .from("v_chart_public")
        .select("song_id")
        .order("rank", { ascending: true })
        .range(ARTIST_SNAPSHOT_MAX_ROWS, ARTIST_SNAPSHOT_MAX_ROWS);
      if (moreError) {
        console.error(`[api] artist_query_failed: ${moreError.message ?? "unknown"}`);
        throw new ArtistSnapshotError(500, "artist_query_failed", INTERNAL_ERR_MESSAGE);
      }
      if ((more ?? []).length > 0) {
        throw new ArtistSnapshotError(
          503,
          "chart_too_large",
          "공개 차트가 너무 커서 지금은 전체 곡 목록을 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.",
        );
      }
    }

    const songIds = rows.map((row) => String(row.song_id ?? row.id ?? "")).filter((id) => id.length > 0);
    const owners = new Map<string, SongOwnerInfo>();
    const idChunks: string[][] = [];
    for (let i = 0; i < songIds.length; i += 100) idChunks.push(songIds.slice(i, i + 100));
    const lookups = await Promise.all(
      idChunks.map((ids) => db.from("songs").select("id,wav_key,user_id,created_at").in("id", ids)),
    );
    for (const lookup of lookups) {
      if (lookup.error) {
        console.error(`[api] artist_owner_lookup_failed: ${lookup.error.message ?? "unknown"}`);
        throw new ArtistSnapshotError(500, "artist_owner_lookup_failed", INTERNAL_ERR_MESSAGE);
      }
      for (const row of lookup.data ?? []) {
        const r = row as { id?: unknown; wav_key?: unknown; user_id?: unknown; created_at?: unknown };
        const id = String(r.id ?? "");
        if (!id) continue;
        owners.set(id, {
          userId: String(r.user_id ?? ""),
          wavKey: r.wav_key ? String(r.wav_key) : null,
          createdAt: r.created_at ? String(r.created_at) : null,
        });
      }
    }

    const snap: ArtistPublicSnapshot = { at: now(), rows, owners };
    snapshotCache = snap;
    return snap;
  })();

  snapshotInflight = task;
  try {
    return await task;
  } finally {
    snapshotInflight = null;
  }
}
