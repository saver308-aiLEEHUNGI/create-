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
