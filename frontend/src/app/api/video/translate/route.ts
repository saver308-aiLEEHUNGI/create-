/**
 * POST /api/video/translate — 한글 가사 줄 목록 → 영어 병행 가사 줄 목록 (AI 번역)
 * 기존 앱에 연결된 OpenAI gpt-6-luna · Anthropic claude-haiku-4-5 키를 재사용한다.
 * 키가 없으면 503 { code: 'no_api_key' } 로 안내하고, 화면은 영어 병행 열을 직접 편집할 수 있게 둔다.
 */
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { getUserId } from "@/lib/video/video-adapter";
import { db } from "@/lib/video/video-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45;

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MODEL_OPENAI = "gpt-6-luna";
const MODEL_CLAUDE = "claude-haiku-4-5-20251001";

const SYSTEM_PROMPT = [
  "You translate Korean song lyrics into natural, singable English subtitle lines.",
  "Translate line by line: keep the same number of lines, in the same order, one English line for each input line.",
  "Keep the meaning, imagery and emotional tone. Keep each line short and clear enough to read as a subtitle (ideally under 64 characters).",
  "Do not merge, split, add or drop lines. Do not add explanations.",
  'Return ONLY a JSON object with one key "lines": {"lines":["...","..."]}.',
].join(" ");

function extractLines(content: string, count: number): string[] | null {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const tryParse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  let obj = tryParse(cleaned);
  if (!obj) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) obj = tryParse(m[0]);
  }
  let arr: unknown = obj && typeof obj === "object" ? (obj as { lines?: unknown }).lines : null;
  if (!Array.isArray(arr)) {
    const m = cleaned.match(/\[[\s\S]*\]/);
    if (m) arr = tryParse(m[0]);
  }
  if (!Array.isArray(arr)) {
    if (/^[{[]/.test(cleaned)) return null; // 중간에 잘린 JSON 을 가사로 넣지 않는다
    // JSON 이 아니면 줄 단위 텍스트로 폴백
    arr = cleaned.split("\n").map((l) => l.replace(/^\s*\d+[.)]\s*/, "").replace(/^["']|["'],?$/g, "").trim());
  }
  const out = (arr as unknown[]).map((x) => String(x ?? "").replace(/\s+/g, " ").trim());
  // 줄 수가 다르면 어느 줄이 빠졌는지 알 수 없다 — 어긋난 자막을 만들지 않고 실패로 알린다
  return out.length === count ? out : null;
}

async function callOpenAi(lines: string[], timeoutMs: number): Promise<{ ok: boolean; content?: string; error?: string }> {
  const key = env.openaiApiKey;
  if (!key) return { ok: false, error: "no_key" };
  try {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: MODEL_OPENAI,
        max_completion_tokens: 6000,
        reasoning_effort: "none",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify({ count: lines.length, lines }) },
        ],
      }),
    });
    if (!res.ok) return { ok: false, error: `openai_${res.status}` };
    const d = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return { ok: true, content: d.choices?.[0]?.message?.content ?? "" };
  } catch (e) {
    return { ok: false, error: `openai_${(e as Error).name}` };
  }
}

async function callClaude(lines: string[], timeoutMs: number): Promise<{ ok: boolean; content?: string; error?: string }> {
  const key = env.anthropicApiKey;
  if (!key) return { ok: false, error: "no_key" };
  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: MODEL_CLAUDE,
        max_tokens: 6000,
        temperature: 0.3,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: JSON.stringify({ count: lines.length, lines }) }],
      }),
    });
    if (!res.ok) return { ok: false, error: `claude_${res.status}` };
    const d = (await res.json()) as { content?: { type?: string; text?: string }[] };
    const content = (d.content ?? []).filter((b) => b?.type === "text").map((b) => b.text ?? "").join("").trim();
    return { ok: true, content };
  } catch (e) {
    return { ok: false, error: `claude_${(e as Error).name}` };
  }
}

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 20_000) return NextResponse.json({ code: "too_big_request" }, { status: 413 });
  let b: { lines?: unknown; provider?: string } | null = null;
  try {
    b = JSON.parse(raw) as { lines?: unknown; provider?: string };
  } catch {
    b = null;
  }
  const lines = Array.isArray(b?.lines) ? (b!.lines as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : [];
  if (!lines.length || lines.length > 120 || lines.some((l) => Array.from(l).length > 200)) {
    return NextResponse.json({ code: "bad_lines" }, { status: 400 });
  }
  const hasOpenAi = Boolean(env.openaiApiKey);
  const hasClaude = Boolean(env.anthropicApiKey);
  if (!hasOpenAi && !hasClaude) {
    return NextResponse.json(
      { code: "no_api_key", message: "AI 번역 API 키가 설정되지 않아 자동 번역을 쓸 수 없습니다. 영어 병행 가사를 직접 입력해 주세요." },
      { status: 503 },
    );
  }
  const claim = await db().rpc("video_translate_claim", { p_user: user });
  if (claim.error) return NextResponse.json({ code: "server" }, { status: 500 });
  if (claim.data !== true) {
    return NextResponse.json({ code: "too_many", message: "AI 번역은 하루 30번까지입니다. 영어 가사를 직접 입력하거나 내일 다시 시도해 주세요." }, { status: 429 });
  }
  const preferClaude = b?.provider === "claude";
  const order: Array<"openai" | "claude"> = [];
  if (preferClaude) {
    if (hasClaude) order.push("claude");
    if (hasOpenAi) order.push("openai");
  } else {
    if (hasOpenAi) order.push("openai");
    if (hasClaude) order.push("claude");
  }
  let lastError = "translate_failed";
  for (const p of order) {
    const r = p === "claude" ? await callClaude(lines, 19_000) : await callOpenAi(lines, 19_000);
    if (r.ok && r.content) {
      const parsed = extractLines(r.content, lines.length);
      if (parsed && parsed.some((x) => x.length > 0)) {
        return NextResponse.json({ ok: true, lines: parsed, provider: p, model: p === "claude" ? MODEL_CLAUDE : MODEL_OPENAI });
      }
      lastError = "empty_response";
    } else {
      lastError = r.error ?? "translate_failed";
    }
  }
  console.error("[api/video/translate] failed", lastError);
  return NextResponse.json({ code: "translate_failed", message: "AI 번역에 실패했습니다. 잠시 뒤 다시 시도하거나 영어 가사를 직접 입력해 주세요." }, { status: 502 });
}
