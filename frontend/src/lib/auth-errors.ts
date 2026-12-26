/**
 * Supabase Auth 오류를 회원이 읽을 수 있는 한국어로 바꾼다.
 * 계정 존재 여부를 단정하는 문구는 쓰지 않는다.
 */
const BY_CODE: Record<string, string> = {
  invalid_credentials: "이메일 또는 비밀번호가 맞지 않아요. 다시 확인해 주세요.",
  email_not_confirmed: "아직 이메일 확인이 끝나지 않았어요. 가입할 때 받은 메일의 링크를 먼저 눌러 주세요(스팸함도 확인).",
  user_already_exists: "가입을 마치지 못했어요. 전에 가입한 적이 있다면 로그인하거나 비밀번호 찾기를 이용해 주세요.",
  email_exists: "가입을 마치지 못했어요. 전에 가입한 적이 있다면 로그인하거나 비밀번호 찾기를 이용해 주세요.",
  email_address_invalid: "사용할 수 없는 이메일 주소예요. 다른 주소로 시도해 주세요.",
  weak_password: "비밀번호가 너무 쉬워요. 8자 이상으로 영문·숫자·특수문자를 섞어 주세요.",
  same_password: "지금 쓰는 비밀번호와 같아요. 다른 비밀번호로 정해 주세요.",
  over_email_send_rate_limit: "메일 요청이 많아 잠시 멈췄어요. 잠시 뒤 다시 시도해 주세요.",
  over_request_rate_limit: "요청이 너무 많아요. 잠시 뒤 다시 시도해 주세요.",
  signup_disabled: "지금은 회원가입을 받지 않고 있어요. 문의 · 의견으로 알려 주세요.",
  session_not_found: "로그인 시간이 끝났어요. 처음부터 다시 진행해 주세요.",
  session_expired: "로그인 시간이 끝났어요. 처음부터 다시 진행해 주세요.",
  reauthentication_needed: "안전을 위해 비밀번호 찾기 메일로 다시 들어와 주세요.",
};

/** 인터넷 연결 실패처럼 이메일과 상관없는 오류인지 */
export function isAuthNetworkError(err: unknown): boolean {
  const e = err as { name?: string; status?: number } | null;
  return e?.name === "AuthRetryableFetchError" && !e.status;
}

export function authErrorMessage(err: unknown): string {
  if (isAuthNetworkError(err)) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
  const e = err as { code?: string; status?: number } | null;
  if (e?.code && BY_CODE[e.code]) return BY_CODE[e.code];
  if (e?.status === 429) return BY_CODE.over_request_rate_limit;
  return "처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
}
