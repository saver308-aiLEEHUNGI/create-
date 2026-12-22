/**
 * 환경변수 접근을 한 곳에 모은다. 값이 없어도 빌드/개발 서버가 뜨도록 lazy 하게 읽는다.
 * (Vercel 빌드 단계에는 DB/스토리지 시크릿이 없을 수 있다.)
 */

const read = (key: string): string => (process.env[key] ?? "").trim();

export const env = {
  get supabaseUrl() {
    return read("NEXT_PUBLIC_SUPABASE_URL");
  },
  get supabaseAnonKey() {
    return read("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  },
  get supabaseServiceKey() {
    return read("SUPABASE_SERVICE_ROLE_KEY");
  },
  get r2AccountId() {
    return read("R2_ACCOUNT_ID");
  },
  get r2AccessKeyId() {
    return read("R2_ACCESS_KEY_ID");
  },
  get r2SecretAccessKey() {
    return read("R2_SECRET_ACCESS_KEY");
  },
  get r2Bucket() {
    return read("R2_BUCKET") || "kaim-audio";
  },
  get r2PublicBaseUrl() {
    return read("R2_PUBLIC_BASE_URL").replace(/\/$/, "");
  },
  get audioEngineUrl() {
    return (read("AUDIO_ENGINE_URL") || "").replace(/\/$/, "");
  },
  get audioEngineApiKey() {
    return read("AUDIO_ENGINE_API_KEY");
  },
  get audioEngineProvider() {
    const p = read("AUDIO_ENGINE_PROVIDER") || "self";
    return p === "runpod" || p === "modal" ? p : "self";
  },
  get runpodEndpointId() {
    return read("RUNPOD_ENDPOINT_ID");
  },
  get workerCallbackSecret() {
    return read("WORKER_CALLBACK_SECRET");
  },
  get siteUrl() {
    return (read("NEXT_PUBLIC_SITE_URL") || "http://localhost:3000").replace(/\/$/, "");
  },
  /** OpenAI API 키 — AI 맞춤 작사(/api/lyrics · GPT 공급자) 전용. 서버에서만 사용한다. */
  get openaiApiKey() {
    return read("OPENAI_API_KEY");
  },
  /** Anthropic Claude API 키 — AI 맞춤 작사(/api/lyrics · Claude 공급자) 전용. 서버에서만 사용한다. */
  get anthropicApiKey() {
    return read("ANTHROPIC_API_KEY");
  },
  /** 증빙 해시 HMAC 서명 키 — 전용 키가 없으면 워커 콜백 비밀키를 서버 비밀키로 재사용한다. */
  get proofHmacSecret() {
    return read("PROOF_HMAC_SECRET") || read("WORKER_CALLBACK_SECRET");
  },
  /** Vercel Cron 인증 헤더(Authorization: Bearer) 확인용 비밀값 */
  get cronSecret() {
    return read("CRON_SECRET");
  },
  get adminEmails() {
    return read("ADMIN_EMAILS")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  },
  get demoModeEnv() {
    return read("KAIM_DEMO_MODE");
  },
};

export function isSupabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseAnonKey && env.supabaseServiceKey);
}

export function isR2Configured(): boolean {
  return Boolean(env.r2AccountId && env.r2AccessKeyId && env.r2SecretAccessKey && env.r2Bucket);
}

export function isEngineConfigured(): boolean {
  if (!env.audioEngineUrl) return false;
  if (env.audioEngineProvider === "runpod") return Boolean(env.runpodEndpointId);
  return true;
}

/**
 * 데모 모드: Supabase 가 설정되지 않았거나 KAIM_DEMO_MODE=1 이면 켜진다.
 * 실제 배포에서는 KAIM_DEMO_MODE=0 을 넣어 어떤 경우에도 샘플 데이터가 나가지 않게 한다.
 */
export function isDemoMode(): boolean {
  if (env.demoModeEnv === "0") return false;
  if (env.demoModeEnv === "1") return true;
  return !isSupabaseConfigured();
}
