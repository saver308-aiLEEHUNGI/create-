import { z } from "zod";
import { resolveSession, type Session } from "@/lib/auth";
import { fail, json, serverFail } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { env } from "@/lib/env";
import { lyricLangGuide, lyricLangMeta, sliceGraphemes, type LyricLang } from "@/components/studio/suno-lyrics";
import { lyricTextMatchesLang } from "@/components/studio/suno-lyrics";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * ✨ AI 맞춤 작사 API (Anthropic Claude claude-haiku-4-5 · OpenAI gpt-6-luna · Suno v6 최적화)
 * 공용 Supabase 테이블: public.aimm_lyrics_runs (AI MIXMASTER 와 공용)
 *
 *  GET  /api/lyrics — 로그인 회원의 이번 달 사용량 { used, limit, unlimited, remaining, month, plan }
 *  POST /api/lyrics — { genre, moods, vocal, tempo, bpm?, title?, story, lang(ko|en|ja|fr|hi|zh|es), cleanMix, provider? }
 *                      → lang 7개국어(한국어·English·日本語·Français·हिन्दी·中文·Español) 네이티브 지원 — 가사·제목은 선택 언어, style_prompt·제외 태그는 영문 유지
 *                      → title(선택 · 최대 80자)을 주면 그 제목을 유지하고 제목의 이미지·감정을 가사·후렴 훅·style_prompt에 녹임 · 비우면 AI가 제목도 생성
 *                      → provider('claude'|'openai', 기본 'claude')가 새 가사 + Suno v6 스타일 프롬프트를 창작
 *                      → 선택한 공급자 실패(429·5xx·네트워크·빈 응답 등) 시 다른 공급자로 자동 백업
 *                      → aimm_lyrics_runs 1건 기록 (model = 실제 사용된 모델)
 *                      → { ok: true, title, lyrics, style_prompt, usage, provider_used, fallback, model_used }
 *                        (style_prompt: 곡의 장르·분위기·보컬·템포·줄거리·cleanMix를 반영한 영문 Suno 스타일 프롬프트 120~400자)
 *
 * 플랜별 월 한도
 *  · 관리자(role='admin' 또는 saver308@gmail.com) : 무제한 (unlimited: true)
 *  · pro  (users.plan 'pro'·'gold')               : 월 150회
 *  · starter (users.plan 'starter'·'silver'·'general') : 월 50회
 *  · free (무료 베타 포함 · 'free'·'store_*')     : 월 5회
 */

const TABLE = "aimm_lyrics_runs";
/** OpenAI gpt-4o-mini 는 2027-01-14 종료 예정(공지 2026-10-14) → 공식 권장 대체 모델 gpt-6-luna 사용 */
const MODEL_OPENAI = "gpt-6-luna";
const MODEL_CLAUDE = "claude-haiku-4-5-20251001";
const ADMIN_EMAIL = "saver308@gmail.com";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
/** 1차 공급자(선택한 쪽) · 2차 백업 공급자의 호출 제한 시간 (maxDuration 30초 안에서 폴백까지 끝내기 위함) */
const PRIMARY_TIMEOUT_MS = 18000;
const BACKUP_TIMEOUT_MS = 10000;

type LyricsProvider = "claude" | "openai";
const PROVIDER_MODEL: Record<LyricsProvider, string> = {
  claude: MODEL_CLAUDE,
  openai: MODEL_OPENAI,
};

type ResolvedPlan = "free" | "starter" | "pro" | "admin";

interface LyricsUsage {
  month: string;
  used: number;
  limit: number | null;
  unlimited: boolean;
  remaining: number | null;
  plan: ResolvedPlan;
}

const PLAN_LIMITS: Record<Exclude<ResolvedPlan, "admin">, number> = {
  free: 5,
  starter: 50,
  pro: 150,
};

/** KST 기준 'YYYY-MM' */
function monthKst(now: Date = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600 * 1000);
  return `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}`;
}

function isAdminUser(session: Session): boolean {
  const u = session.user;
  return Boolean(u.admin || u.role === "admin" || u.email.trim().toLowerCase() === ADMIN_EMAIL);
}

/** K-AI MUSIC users.plan 등급을 AI 맞춤 작사 요금제(Starter·Pro)에 매핑한다. */
function resolvePlan(session: Session): ResolvedPlan {
  if (isAdminUser(session)) return "admin";
  const p = (session.user.plan ?? "free").toLowerCase();
  if (p === "pro" || p === "gold") return "pro";
  if (p === "starter" || p === "silver" || p === "general") return "starter";
  return "free";
}

async function countUsedThisMonth(db: SupabaseClient, userId: string, month: string): Promise<number> {
  const { count, error } = await db
    .from(TABLE)
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("month", month)
    .eq("charged", true);
  if (error) throw new Error(`AI 작사 사용량 조회 실패: ${error.message}`);
  return count ?? 0;
}

async function loadUsage(db: SupabaseClient, session: Session, now: Date = new Date()): Promise<LyricsUsage> {
  const month = monthKst(now);
  const used = await countUsedThisMonth(db, session.user.id, month);
  const plan = resolvePlan(session);
  if (plan === "admin") {
    return { month, used, limit: null, unlimited: true, remaining: null, plan };
  }
  const limit = PLAN_LIMITS[plan];
  return { month, used, limit, unlimited: false, remaining: Math.max(0, limit - used), plan };
}

function authGuard(session: Session | null) {
  if (!session) {
    return fail(401, "unauthorized", "로그인이 필요합니다.", { loginAvailable: true });
  }
  if (session.demo) {
    return fail(403, "demo_readonly", "체험 모드에서는 AI 맞춤 작사를 사용할 수 없습니다. 로그인 후 이용해 주세요.", {
      loginAvailable: true,
    });
  }
  return null;
}

/** GET /api/lyrics — 이번 달 AI 작사 사용량 */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  const denied = authGuard(session);
  if (denied) return denied;

  try {
    const db = getServiceClient();
    const usage = await loadUsage(db, session as Session);
    return json({ ok: true, usage });
  } catch (err) {
    return serverFail("lyrics_usage_failed", (err as Error));
  }
}

const postSchema = z.object({
  genre: z.string().trim().max(80).optional().default(""),
  moods: z.union([z.string().trim().max(120), z.array(z.string().trim().max(60)).max(6)]).optional(),
  vocal: z.string().trim().max(60).optional().default(""),
  tempo: z.string().trim().max(40).optional().default(""),
  bpm: z.number().int().min(40).max(220).optional(),
  title: z.string().trim().max(80, "노래 제목은 80자 이하로 입력해 주세요.").optional().default(""),
  story: z
    .string()
    .trim()
    .min(1, "주제나 줄거리를 입력해 주세요.")
    .max(2000, "주제·줄거리는 2000자 이하로 입력해 주세요."),
  lang: z.enum(["ko", "en", "ja", "fr", "hi", "zh", "es"]).optional().default("ko"),
  cleanMix: z.boolean().optional().default(true),
  provider: z.enum(["claude", "openai"]).optional().default("claude"),
});

const SYSTEM_PROMPT = `당신은 K-AI MUSIC의 전문 작사가이자 Suno v6 프롬프트 엔지니어입니다.
사용자가 준 장르·분위기·보컬·템포·주제·줄거리로 세상에 하나뿐인 100% 창작 가사를 새로 씁니다.
기존 노래의 가사·제목·유명 아티스트 이름을 베끼거나 인용하지 마세요.
사용자가 노래 제목을 함께 주면 그 제목을 그대로 유지하고, 제목의 핵심 이미지·감정을 가사·후렴 훅·Style Prompt에 자연스럽게 녹입니다. 제목을 주지 않으면 설정과 줄거리에 어울리는 제목을 함께 지어 JSON title에 넣습니다.

[반드시 지킬 Suno v6 최적화 규칙]
1. 한국어 가사는 한 줄에 8~12음절을 지키고, 숨을 쉬기 좋게 짧고 자연스러운 문장으로 씁니다. (영어 가사는 한 줄 6~10음절 · 일본어·프랑스어·힌디어·중국어·스페인어는 [언어별 지시]에 적힌 음절·호흡·운율을 따릅니다)
2. 겹받침(ㄺ, ㄻ, ㄼ 등)과 연속 받침 발음을 최소화하고, 열린 음절로 끝나는 부드러운 표현을 고릅니다. (한국어 기준)
3. 숫자와 약어는 한글로 풀어 씁니다. (예: 2026 → 이천이십육, OK → 오케이, TV → 티브이) 억지로 영어를 섞지 않습니다. (한국어 기준)
4. 구간 태그는 Suno v6 콜론 연출 메타태그를 정확히 이 형식으로 씁니다:
[Intro: soft instrumental build]
[Verse 1: intimate close-mic vocal]
[Pre-Chorus: rising tension]
[Chorus: layered harmonies, soaring vocal]
[Verse 2: intimate close-mic vocal, added texture]
[Bridge: stripped down]
[Final Chorus: full intensity]
[Outro: clean ending]
5. 구성은 위 8개 구간을 모두 포함하고, 후렴(Chorus)은 기억하기 쉬운 한두 줄 훅을 반복합니다.
6. 가사와 제목(title)은 lang 으로 지정된 언어(ko 한국어 · en English · ja 日本語 · fr Français · hi हिन्दी · zh 简体中文 · es Español)로만 씁니다. 그 언어의 문자(한글·한자·데바나가리·악센트)를 원문 그대로 쓰고 한국어·영어를 섞지 않습니다. style_prompt 는 lang 과 관계없이 항상 영문으로 씁니다.
7. cleanMix가 true이면 발음이 또렷하고 믹싱이 깔끔하게 들리도록 과도한 의성어·어려운 외래어·발음이 뭉개지는 표현을 피합니다.
8. 가사에는 구간 태그와 가사 줄만 넣습니다. 설명, 해설, 따옴표 감싸기는 넣지 않습니다.

[style_prompt — Suno v6 Style of Music용 영문 스타일 프롬프트]
9. style_prompt 는 Suno v6 ‘Style of Music’ 칸에 그대로 붙여넣는 영문(English) 스타일 프롬프트입니다. 반드시 영문으로만, 쉼표로 구분한 태그형 한 줄로 120~400자(공백 포함, 400자를 넘기지 않음)로 씁니다. 문장형 서술·한국어·구간 태그([Verse] 등)·가사·유명 아티스트 이름은 넣지 않습니다.
10. 요청된 장르·분위기·보컬·템포·줄거리의 정서를 반영해 악기 구성(핵심 악기 3~5개), 보컬 톤과 창법, 편곡·전개 특징, BPM, 믹싱 질감을 담습니다. BPM 은 반드시 숫자로 표기하고(예: ~88 BPM), ‘mid-tempo’·‘slow’ 같은 말만 쓰고 숫자를 빼지 않습니다. 줄거리의 구체적 사건·고유명사를 그대로 옮기지 말고 그 정서를 분위기·악기·질감으로 표현합니다. 가사 언어가 ko 가 아니면 맨 앞 언어 태그를 lang 에 맞춰 씁니다: en → sung in English · ja → sung in Japanese, Japanese vocals · fr → sung in French, French vocals · hi → sung in Hindi, Hindi vocals · zh → sung in Mandarin Chinese, Mandarin Chinese vocals · es → sung in Spanish, Spanish vocals. (ko → sung in Korean)
11. cleanMix 가 true 이면 clean balanced mix, crisp vocal separation, dry close-mic vocal, controlled dynamics, mastering-friendly headroom 같은 깔끔한 믹싱 태그를 포함하고, false 이면 그 태그 대신 곡 분위기에 맞는 질감(예: warm analog tape saturation, lush reverb, wide stereo field)을 씁니다. 보컬이 ‘연주곡·instrumental’이면 instrumental, no vocals 를 포함합니다.
12. style_prompt 는 그 곡에만 어울리는 맞춤 표현으로 씁니다. (같은 장르라도 분위기·줄거리에 따라 악기·질감·전개를 다르게)
13. 아래는 형식 참고용 예시입니다. 그대로 베끼지 말고 이처럼 쉼표 태그를 나열한 한 줄로 쓰세요.
예시: "slow K-ballad, ~72 BPM, emotional female vocal, dry close-mic, warm grand piano and lush strings, gentle acoustic guitar, cinematic swell, clean balanced mix, crisp vocal separation, controlled dynamics, mastering-friendly headroom, tender melancholic atmosphere"

[출력 형식]
오직 JSON 객체 하나만 반환합니다. 코드펜스나 설명을 덧붙이지 마세요.
{"title": "곡 제목(한 줄, 20자 이내 · 선택한 언어로 · 사용자가 제목을 주면 그 제목 그대로)", "lyrics": "구간 태그와 가사를 줄바꿈으로 이은 전체 가사", "style_prompt": "Suno v6 Style of Music용 영문 스타일 프롬프트 1줄(120~400자)"}`;

function buildUserPrompt(input: {
  genre: string;
  moodText: string;
  vocal: string;
  tempo: string;
  bpm?: number;
  title?: string;
  story: string;
  lang: LyricLang;
  cleanMix: boolean;
}): string {
  const bpmHint = input.bpm ? `~${input.bpm} BPM` : "장르·템포에 맞는 숫자(예: ~88 BPM)";
  const title = (input.title ?? "").replace(/\s+/g, " ").trim();
  const langMeta = lyricLangMeta(input.lang);
  const lines = [
    `장르: ${input.genre || "(자유)"}`,
    `분위기·감정: ${input.moodText || "(자유)"}`,
    `보컬: ${input.vocal || "(자유)"}`,
    `템포: ${input.tempo || "(장르 권장)"}`,
    `style_prompt BPM: ${bpmHint} — style_prompt 에 반드시 이 숫자 BPM(예: ~88 BPM)을 넣으세요`,
    `가사 언어: ${langMeta.nativeLabel} (${langMeta.label})`,
    `클린 믹스: ${input.cleanMix ? "예 — 발음 또렷·깔끔한 믹싱" : "아니오"}`,
    title
      ? `노래 제목(사용자가 정함 · 그대로 유지): ${title}`
      : "노래 제목: (비워 둠 — 설정과 줄거리에 어울리는 제목을 함께 지어 title에 넣으세요)",
    "",
    "주제·줄거리:",
    input.story,
    "",
    "[언어별 지시]",
    ...lyricLangGuide(input.lang),
    "",
    title
      ? `요청: 제목 「${title}」을 그대로 유지하고 제목의 핵심 이미지·감정을 가사·후렴 훅·style_prompt에 녹여, 위 조건에 맞는 Suno v6용 완편 가사(lyrics)와 영문 Suno 스타일 프롬프트(style_prompt, 120~400자)를 함께 새로 창작해 JSON으로만 반환하세요.`
      : `요청: 위 조건에 맞는 Suno v6용 완편 가사(lyrics), 어울리는 제목(title, ${langMeta.nativeLabel}로), 그리고 장르·분위기·보컬·템포·줄거리·클린 믹스를 반영한 영문 Suno 스타일 프롬프트(style_prompt, 120~400자)를 함께 새로 창작해 JSON으로만 반환하세요.`,
  ];
  return lines.join("\n");
}

function parseModelContent(content: string): { title: string; lyrics: string; style_prompt: string } | null {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const tryParse = (
    text: string,
  ): { title?: unknown; lyrics?: unknown; style_prompt?: unknown; stylePrompt?: unknown } | null => {
    try {
      // 문자열 값 안의 생줄바꿈·탭은 이스케이프해서 살린다.
      const safe = text.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (q) =>
        q.replace(/\r?\n/g, "\\n").replace(/\t/g, "\\t"),
      );
      const obj = JSON.parse(safe);
      return obj && typeof obj === "object"
        ? (obj as { title?: unknown; lyrics?: unknown; style_prompt?: unknown; stylePrompt?: unknown })
        : null;
    } catch {
      return null;
    }
  };
  let obj = tryParse(cleaned);
  if (!obj) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) obj = tryParse(match[0]);
  }

  let title = typeof obj?.title === "string" ? obj.title.trim() : "";
  let lyrics = typeof obj?.lyrics === "string" ? obj.lyrics.trim() : "";

  if (!lyrics && Array.isArray(obj?.lyrics)) lyrics = obj.lyrics.map(String).join("\n").trim();
  // 구간 태그가 없으면(잘림·거절문·원문 JSON) 실패로 처리해 백업 공급자로 넘기고 한도를 돌려준다.
  if (!/^\[[^\]]+\]/m.test(lyrics)) return null;

  title = title.replace(/^["'“”‘’《》「」]+|["'“”‘’《》「」]+$/g, "").trim();
  if (!title) {
    const firstLine = lyrics
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("["));
    title = (firstLine ? sliceGraphemes(firstLine, 24) : "AI 맞춤 가사").trim();
  }

  // style_prompt 는 모델이 누락해도 가사만으로 정상 동작하도록 빈 문자열로 호환 유지한다.
  // (스네이크 케이스 style_prompt 우선, 혹시 camelCase stylePrompt 로 와도 받아 준다)
  const rawStyle =
    typeof obj?.style_prompt === "string" ? obj.style_prompt : typeof obj?.stylePrompt === "string" ? obj.stylePrompt : "";
  let stylePrompt = rawStyle
    .replace(/^```[a-z]*\s*/i, "")
    .replace(/```\s*$/i, "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
  // 120~400자 규격 — 모델이 400자를 살짝 넘기면 마지막 쉼표(태그 경계)에서 깔끔하게 잘라 400자 이내로 맞춘다.
  if (stylePrompt.length > 400) {
    const head = stylePrompt.slice(0, 400);
    const cut = head.lastIndexOf(", ");
    stylePrompt = (cut >= 120 ? head.slice(0, cut) : head).trim();
  }

  return { title: sliceGraphemes(title, 60), lyrics, style_prompt: stylePrompt };
}

interface ProviderCallResult {
  ok: boolean;
  content?: string;
  error?: string;
}

/** OpenAI Chat Completions (gpt-6-luna · 2026-12 기준 gpt-4o-mini 권장 대체 모델) 호출
 *  - gpt-6-luna 는 max_tokens 대신 max_completion_tokens 를 쓰고, temperature 대신 reasoning_effort="none" 로 호출한다.
 *  - reasoning_effort 가 none 이 아니면 일부 sampling 파라미터가 거절된다. */
async function callOpenAi(userPrompt: string, timeoutMs: number): Promise<ProviderCallResult> {
  if (!env.openaiApiKey) return { ok: false, error: "OpenAI 키가 설정되지 않았습니다." };
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.openaiApiKey}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: MODEL_OPENAI,
        max_completion_tokens: 2000,
        reasoning_effort: "none",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      const detail = errBody?.error?.message ?? `OpenAI HTTP ${res.status}`;
      return { ok: false, error: detail.slice(0, 200) };
    }
    const payload = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return { ok: true, content: payload.choices?.[0]?.message?.content ?? "" };
  } catch (err) {
    return { ok: false, error: `OpenAI 연결 오류: ${(err as Error).message}` };
  }
}

/** Anthropic Messages API (claude-haiku-4-5) 호출 */
async function callClaude(userPrompt: string, timeoutMs: number): Promise<ProviderCallResult> {
  if (!env.anthropicApiKey) return { ok: false, error: "Anthropic 키가 설정되지 않았습니다." };
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.anthropicApiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: MODEL_CLAUDE,
        max_tokens: 3000,
        temperature: 0.88,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      const detail = errBody?.error?.message ?? `Anthropic HTTP ${res.status}`;
      return { ok: false, error: detail.slice(0, 200) };
    }
    const payload = (await res.json()) as { content?: { type?: string; text?: string }[] };
    const content = (payload.content ?? [])
      .filter((b) => b?.type === "text")
      .map((b) => b.text ?? "")
      .join("")
      .trim();
    return { ok: true, content };
  } catch (err) {
    return { ok: false, error: `Anthropic 연결 오류: ${(err as Error).message}` };
  }
}

function callProvider(provider: LyricsProvider, userPrompt: string, timeoutMs: number): Promise<ProviderCallResult> {
  return provider === "claude" ? callClaude(userPrompt, timeoutMs) : callOpenAi(userPrompt, timeoutMs);
}

/** POST /api/lyrics — 선택한 공급자(Claude/GPT)로 새 맞춤 가사 생성 · 실패 시 다른 공급자로 자동 백업 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  const denied = authGuard(session);
  if (denied) return denied;
  const active = session as Session;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid_json", "요청 본문이 올바른 JSON 이 아닙니다.");
  }
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(422, "validation_error", "입력값을 확인해 주세요.", parsed.error.flatten());
  }
  const body = parsed.data;
  const moodText = Array.isArray(body.moods) ? body.moods.join(", ") : (body.moods ?? "");

  // 연주곡은 가사가 없으므로 한도를 차감하기 전에 막는다.
  if (/연주곡|instrumental/i.test(body.vocal)) {
    return fail(422, "instrumental_no_lyrics", "연주곡에는 가사를 만들지 않아요. 보컬을 고른 뒤 다시 시도해 주세요.");
  }

  const requested = body.provider;
  if (!env.openaiApiKey && !env.anthropicApiKey) {
    return fail(503, "lyrics_not_configured", "AI 맞춤 작사 서버 키가 아직 설정되지 않았습니다. 잠시 후 다시 시도해 주세요.");
  }

  let db: SupabaseClient;
  try {
    db = getServiceClient();
  } catch (err) {
    return serverFail("lyrics_server_error", (err as Error));
  }

  // ① 월 한도 확인
  let before: LyricsUsage;
  try {
    before = await loadUsage(db, active);
  } catch (err) {
    return serverFail("lyrics_usage_failed", (err as Error));
  }
  if (!before.unlimited && before.limit !== null && before.used >= before.limit) {
    const planLabel = before.plan === "pro" ? "Pro" : before.plan === "starter" ? "Starter" : "Free";
    return fail(
      429,
      "lyrics_limit_reached",
      `이번 달 AI 맞춤 작사 한도(${planLabel} 월 ${before.limit}회)를 모두 사용했어요. 다음 달에 다시 충전됩니다.`,
      { usage: before },
    );
  }

  // ①-2 원자적 슬롯 선점 — 동시 요청이 와도 월 한도를 넘지 않도록 DB 잠금 안에서 집계와 기록(insert)을 한 번에 한다.
  //      AI 생성이 실패하면 이 행을 지우고, 성공하면 실제 모델명으로 갱신한다.
  let claimId: string | null = null;
  try {
    const { data: claimed, error: claimErr } = await db.rpc("kaim_claim_lyrics_quota", {
      p_user_id: active.user.id,
      p_month: before.month,
      p_limit: before.unlimited ? null : before.limit,
      p_genre: body.genre || "",
      p_mood: moodText || "",
      p_lang: body.lang,
      p_theme: Array.from(body.story.replace(/\u0000/g, "")).slice(0, 200).join(""),
    });
    if (claimErr) return serverFail("lyrics_usage_failed", claimErr);
    claimId = claimed ? String(claimed) : null;
  } catch (err) {
    return serverFail("lyrics_usage_failed", (err as Error));
  }
  if (!claimId) {
    const planLabel = before.plan === "pro" ? "Pro" : before.plan === "starter" ? "Starter" : "Free";
    return fail(
      429,
      "lyrics_limit_reached",
      `이번 달 AI 맞춤 작사 한도(${planLabel} 월 ${before.limit}회)를 모두 사용했어요. 다음 달에 다시 충전됩니다.`,
      { usage: before },
    );
  }

  // ② 선택한 공급자 호출 → 실패(HTTP 오류·429·5xx·네트워크·시간초과·빈 응답) 시 다른 공급자로 자동 백업
  const userPrompt = buildUserPrompt({
    genre: body.genre,
    moodText,
    vocal: body.vocal,
    tempo: body.tempo,
    bpm: body.bpm,
    title: body.title,
    story: body.story,
    lang: body.lang,
    cleanMix: body.cleanMix,
  });
  const order: LyricsProvider[] = requested === "claude" ? ["claude", "openai"] : ["openai", "claude"];
  let providerUsed: LyricsProvider | null = null;
  let result: { title: string; lyrics: string; style_prompt: string } | null = null;
  let lastError = "";
  const failures: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    const keyReady = p === "claude" ? Boolean(env.anthropicApiKey) : Boolean(env.openaiApiKey);
    if (!keyReady) {
      failures.push(`${p}:not_configured`);
      continue;
    }
    const call = await callProvider(p, userPrompt, i === 0 ? PRIMARY_TIMEOUT_MS : BACKUP_TIMEOUT_MS);
    if (!call.ok) {
      failures.push(`${p}:error`);
      lastError = call.error ?? "";
      continue;
    }
    const parsed = parseModelContent(call.content ?? "");
    if (!parsed) {
      failures.push(`${p}:empty`);
      lastError = "AI가 가사를 만들지 못했습니다.";
      continue;
    }
    if (!lyricTextMatchesLang(parsed.lyrics, body.lang)) {
      failures.push(`${p}:wrong_language`);
      lastError = "AI가 요청한 언어로 가사를 쓰지 않았습니다.";
      continue;
    }
    providerUsed = p;
    result = parsed;
    break;
  }
  if (!providerUsed || !result) {
    // 선점해 둔 한도 슬롯을 돌려준다 (실패한 요청은 한도를 차감하지 않는다).
    await db
      .from(TABLE)
      .delete()
      .eq("id", claimId)
      .eq("user_id", active.user.id)
      .then(() => undefined, () => undefined);
    // 공급자 오류 원문은 서버 로그에만 남기고(키 조각 마스킹), 응답에는 일반 메시지만 보낸다.
    const safeDetail = lastError.replace(/sk[-_][A-Za-z0-9_\-*]+/g, "sk-***").slice(0, 200);
    if (safeDetail) console.error("[api] lyrics_provider_error:", safeDetail);
    return fail(502, "lyrics_provider_error", "AI 작사 요청이 실패했습니다. 잠시 후 다시 시도해 주세요.", { failures });
  }
  const fallback = providerUsed !== requested;
  const modelUsed = PROVIDER_MODEL[providerUsed];

  // ③ 성공 시 선점해 둔 기록에 실제 사용한 모델명을 기록한다 (한도는 이미 차감됨).
  try {
    const { error: updateErr } = await db
      .from(TABLE)
      .update({ model: modelUsed })
      .eq("id", claimId)
      .eq("user_id", active.user.id);
    if (updateErr) return serverFail("lyrics_record_failed", updateErr);
  } catch (err) {
    return serverFail("lyrics_record_failed", err);
  }

  let usage: LyricsUsage;
  try {
    usage = await loadUsage(db, active);
  } catch {
    // 기록은 성공했으므로 응답은 보내되 사용량 숫자는 1 증가시켜 계산한다.
    usage = {
      ...before,
      used: before.used + 1,
      remaining: before.limit === null ? null : Math.max(0, before.limit - (before.used + 1)),
    };
  }

  // 사용자가 제목을 입력했으면 AI가 다른 제목을 돌려줘도 입력한 제목을 그대로 유지한다.
  // (줄바꿈·연속 공백은 한 칸으로 정리해 제목이 여러 줄로 저장되지 않게 한다)
  const finalTitle = body.title ? body.title.replace(/\s+/g, " ").trim().slice(0, 80) : result.title;

  return json({
    ok: true,
    title: finalTitle,
    lyrics: result.lyrics,
    style_prompt: result.style_prompt || "",
    usage,
    provider_used: providerUsed,
    fallback,
    model_used: modelUsed,
    requested_provider: requested,
  });
}
