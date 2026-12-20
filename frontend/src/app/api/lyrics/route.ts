import { z } from "zod";
import { resolveSession, type Session } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { env } from "@/lib/env";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * ✨ AI 맞춤 작사 API (OpenAI gpt-4o-mini · Suno v6 최적화)
 * 공용 Supabase 테이블: public.aimm_lyrics_runs (AI MIXMASTER 와 공용)
 *
 *  GET  /api/lyrics — 로그인 회원의 이번 달 사용량 { used, limit, unlimited, remaining, month, plan }
 *  POST /api/lyrics — { genre, moods, vocal, tempo, story, lang, cleanMix }
 *                      → OpenAI 가 새 가사를 창작 → aimm_lyrics_runs 1건 기록
 *                      → { ok: true, title, lyrics, usage }
 *
 * 플랜별 월 한도
 *  · 관리자(role='admin' 또는 saver308@gmail.com) : 무제한 (unlimited: true)
 *  · pro  (users.plan 'pro'·'gold')               : 월 150회
 *  · starter (users.plan 'starter'·'silver'·'general') : 월 50회
 *  · free (무료 베타 포함 · 'free'·'store_*')     : 월 5회
 */

const TABLE = "aimm_lyrics_runs";
const MODEL = "gpt-4o-mini";
const ADMIN_EMAIL = "saver308@gmail.com";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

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
    return fail(500, "lyrics_usage_failed", (err as Error).message);
  }
}

const postSchema = z.object({
  genre: z.string().trim().max(80).optional().default(""),
  moods: z.union([z.string().trim().max(120), z.array(z.string().trim().max(60)).max(6)]).optional(),
  vocal: z.string().trim().max(60).optional().default(""),
  tempo: z.string().trim().max(40).optional().default(""),
  story: z
    .string()
    .trim()
    .min(1, "주제나 줄거리를 입력해 주세요.")
    .max(600, "주제·줄거리는 600자 이하로 입력해 주세요."),
  lang: z.enum(["ko", "en"]).optional().default("ko"),
  cleanMix: z.boolean().optional().default(true),
});

const SYSTEM_PROMPT = `당신은 K-AI MUSIC의 전문 작사가이자 Suno v6 프롬프트 엔지니어입니다.
사용자가 준 장르·분위기·보컬·템포·주제·줄거리로 세상에 하나뿐인 100% 창작 가사를 새로 씁니다.
기존 노래의 가사·제목·유명 아티스트 이름을 베끼거나 인용하지 마세요.

[반드시 지킬 Suno v6 최적화 규칙]
1. 한국어 가사는 한 줄에 8~12음절을 지키고, 숨을 쉬기 좋게 짧고 자연스러운 문장으로 씁니다. (영어 가사는 한 줄 6~10음절)
2. 겹받침(ㄺ, ㄻ, ㄼ 등)과 연속 받침 발음을 최소화하고, 열린 음절로 끝나는 부드러운 표현을 고릅니다.
3. 숫자와 약어는 한글로 풀어 씁니다. (예: 2026 → 이천이십육, OK → 오케이, TV → 티브이) 억지로 영어를 섞지 않습니다.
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
6. lang이 "en"이면 모든 가사를 자연스러운 영어로, "ko"이면 한국어로 씁니다.
7. cleanMix가 true이면 발음이 또렷하고 믹싱이 깔끔하게 들리도록 과도한 의성어·어려운 외래어·발음이 뭉개지는 표현을 피합니다.
8. 가사에는 구간 태그와 가사 줄만 넣습니다. 설명, 해설, 따옴표 감싸기는 넣지 않습니다.

[출력 형식]
오직 JSON 객체 하나만 반환합니다. 코드펜스나 설명을 덧붙이지 마세요.
{"title": "곡 제목(한 줄, 20자 이내)", "lyrics": "구간 태그와 가사를 줄바꿈으로 이은 전체 가사"}`;

function buildUserPrompt(input: {
  genre: string;
  moodText: string;
  vocal: string;
  tempo: string;
  story: string;
  lang: "ko" | "en";
  cleanMix: boolean;
}): string {
  const lines = [
    `장르: ${input.genre || "(자유)"}`,
    `분위기·감정: ${input.moodText || "(자유)"}`,
    `보컬: ${input.vocal || "(자유)"}`,
    `템포: ${input.tempo || "(장르 권장)"}`,
    `가사 언어: ${input.lang === "en" ? "English" : "한국어"}`,
    `클린 믹스: ${input.cleanMix ? "예 — 발음 또렷·깔끔한 믹싱" : "아니오"}`,
    "",
    "주제·줄거리:",
    input.story,
    "",
    "위 조건으로 Suno v6용 완편 가사를 새로 창작해 JSON으로만 반환하세요.",
  ];
  return lines.join("\n");
}

function parseModelContent(content: string): { title: string; lyrics: string } | null {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const tryParse = (text: string): { title?: unknown; lyrics?: unknown } | null => {
    try {
      const obj = JSON.parse(text);
      return obj && typeof obj === "object" ? (obj as { title?: unknown; lyrics?: unknown }) : null;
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

  // JSON 파싱에 실패했거나 lyrics 가 비어 있으면 본문 전체를 가사로 사용한다.
  if (!lyrics) {
    lyrics = cleaned;
    if (obj?.lyrics) lyrics = String(obj.lyrics).trim();
  }
  if (!lyrics) return null;

  title = title.replace(/^["'“”‘’《》「」]+|["'“”‘’《》「」]+$/g, "").trim();
  if (!title) {
    const firstLine = lyrics
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("["));
    title = (firstLine ? firstLine.slice(0, 24) : "AI 맞춤 가사").trim();
  }
  return { title: title.slice(0, 60), lyrics };
}

/** POST /api/lyrics — OpenAI로 새 맞춤 가사 생성 */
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

  if (!env.openaiApiKey) {
    return fail(503, "openai_not_configured", "AI 맞춤 작사 서버 키가 아직 설정되지 않았습니다. 잠시 후 다시 시도해 주세요.");
  }

  let db: SupabaseClient;
  try {
    db = getServiceClient();
  } catch (err) {
    return fail(500, "lyrics_server_error", (err as Error).message);
  }

  // ① 월 한도 확인
  let before: LyricsUsage;
  try {
    before = await loadUsage(db, active);
  } catch (err) {
    return fail(500, "lyrics_usage_failed", (err as Error).message);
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

  // ② OpenAI 채팅 완성 호출
  let content = "";
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.openaiApiKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.88,
        max_tokens: 1100,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: buildUserPrompt({
              genre: body.genre,
              moodText,
              vocal: body.vocal,
              tempo: body.tempo,
              story: body.story,
              lang: body.lang,
              cleanMix: body.cleanMix,
            }),
          },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      const detail = errBody?.error?.message ?? `OpenAI HTTP ${res.status}`;
      const retryable = res.status === 429 || res.status >= 500;
      return fail(
        retryable ? 503 : 502,
        "openai_error",
        `AI 작사 요청이 실패했습니다. 잠시 후 다시 시도해 주세요. (${detail.slice(0, 200)})`,
      );
    }

    const payload = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    content = payload.choices?.[0]?.message?.content ?? "";
  } catch (err) {
    return fail(502, "openai_unreachable", `AI 작사 서버에 연결하지 못했습니다: ${(err as Error).message}`);
  }

  const result = parseModelContent(content);
  if (!result) {
    return fail(502, "openai_empty", "AI가 가사를 만들지 못했습니다. 주제를 조금 바꿔 다시 시도해 주세요.");
  }

  // ③ 성공 시 aimm_lyrics_runs 에 1건 기록 (월 한도 차감)
  try {
    const { error: insertErr } = await db.from(TABLE).insert({
      user_id: active.user.id,
      month: before.month,
      genre: body.genre || null,
      mood: moodText || null,
      lang: body.lang,
      theme: body.story.slice(0, 200),
      model: MODEL,
      charged: true,
    });
    if (insertErr) return fail(500, "lyrics_record_failed", `AI 작사 기록 저장 실패: ${insertErr.message}`);
  } catch (err) {
    return fail(500, "lyrics_record_failed", `AI 작사 기록 저장 실패: ${(err as Error).message}`);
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

  return json({ ok: true, title: result.title, lyrics: result.lyrics, usage });
}
