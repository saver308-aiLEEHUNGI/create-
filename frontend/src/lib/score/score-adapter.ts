/**
 * 기존 K-AI MUSIC 로그인 확인·곡 소유 확인에 악보 기능을 연결하는 어댑터.
 * - 로그인: Authorization: Bearer <Supabase access token> 을 서버에서 검증한다 (쿠키 값을 그대로 믿지 않는다).
 * - 곡 소유: songs.id = trackId 이고 songs.user_id = 회원인 행의 R2 음원 key(wav_key)만 돌려준다.
 */
import { getServiceClient, getUserFromRequest } from "@/lib/supabase";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 로그인한 회원의 Supabase user id. 로그인하지 않았으면 null */
export async function getUserId(req: Request): Promise<string | null> {
  const authed = await getUserFromRequest(req).catch(() => null);
  return authed?.id ?? null;
}

/** 이 회원이 올린 곡이면 R2 음원 key 를 돌려주고, 남의 곡이거나 없으면 null */
export async function getOwnedAudioKey(userId: string, trackId: string): Promise<string | null> {
  if (!UUID_RE.test(trackId)) return null;
  const { data, error } = await getServiceClient()
    .from("songs")
    .select("id,wav_key")
    .eq("id", trackId)
    .eq("user_id", userId)
    .neq("status", "draft") // 업로드 검사를 통과하지 않은 임시 곡은 제외
    .maybeSingle();
  if (error || !data?.wav_key) return null;
  return String(data.wav_key);
}

export { UUID_RE };
