/**
 * 기존 K-AI MUSIC 로그인 확인·곡 소유 확인을 완곡 영상 기능에 연결하는 어댑터.
 * - 로그인: Authorization: Bearer <Supabase access token> 을 서버에서 검증한다 (쿠키 값을 그대로 믿지 않는다).
 * - 곡 소유: songs.id = songId 이고 songs.user_id = 회원인 행만 돌려준다.
 */
import { getServiceClient, getUserFromRequest } from "@/lib/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getUserId(req: Request): Promise<string | null> {
  const authed = await getUserFromRequest(req).catch(() => null);
  return authed?.id ?? null;
}

export interface OwnedSong {
  id: string;
  title: string;
  artist: string;
  genre: string;
  duration_sec: number | null;
  wav_key: string;
  status: string;
}

/** 이 회원이 올린 곡(초안 제외)이면 곡 정보를 돌려주고, 남의 곡이거나 없으면 null */
export async function getOwnedSong(userId: string, songId: string): Promise<OwnedSong | null> {
  if (!UUID_RE.test(songId)) return null;
  const { data, error } = await getServiceClient()
    .from("songs")
    .select("id,title,artist_name,genre,duration_sec,wav_key,status")
    .eq("id", songId)
    .eq("user_id", userId)
    .neq("status", "draft")
    .maybeSingle();
  if (error || !data?.wav_key) return null;
  const row = data as unknown as { id: string; title: string; artist_name: string | null; genre: string | null; duration_sec: number | null; wav_key: string; status: string };
  return {
    id: row.id,
    title: row.title ?? "",
    artist: row.artist_name ?? "",
    genre: row.genre ?? "",
    duration_sec: row.duration_sec === null ? null : Number(row.duration_sec),
    wav_key: String(row.wav_key),
    status: row.status,
  };
}

export { UUID_RE };
