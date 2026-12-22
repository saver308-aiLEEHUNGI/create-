import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { csAiModeFor, generateCsAiReply } from "@/lib/cs-ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * 공용 CS · 정책의견 · 방향제시 접수/답변 API (K-AI MUSIC)
 * 테이블: public.cs_tickets (AI MIXMASTER 와 공용, app_name = 'k-aimusic')
 *
 *  GET   /api/cs   — 회원: 본인 티켓 목록 / 관리자: 전체 목록 + 필터(status·category·app_name)
 *  POST  /api/cs   — 로그인 회원이 문의·의견 등록 { category, title, content }
 *                    → 5개국어 AI 자동응답:
 *                      · 일반 Q&A(qa, 결제·환불 민원 제외): 즉시 완결 답변, status='answered', reported_to_owner=true
 *                      · bug · policy · 환불/결제 민원: 1차 접수 안내만 달고 status='open', reported_to_owner=false 유지
 *                      · AI 실패/타임아웃 시에도 접수는 항상 성공(status='open', reported_to_owner=false)
 *  PATCH /api/cs   — 관리자 전용 답변·상태 변경 { id, admin_reply, status, reported_to_owner }
 */

const APP_NAME = "k-aimusic";
const CATEGORIES = ["qa", "policy", "bug"] as const;
const STATUSES = ["open", "answered", "closed"] as const;
const APP_NAMES = ["ai-mixmaster", "k-aimusic"] as const;

interface TicketRow {
  id: string;
  app_name: string;
  user_id: string | null;
  user_email: string;
  category: string;
  title: string;
  content: string;
  status: string;
  admin_reply: string | null;
  replied_at: string | null;
  reported_to_owner: boolean;
  created_at: string;
}

const postSchema = z.object({
  category: z.enum(["qa", "policy", "bug"]),
  title: z.string().trim().min(1, "제목을 입력해 주세요.").max(200, "제목은 200자 이하로 입력해 주세요."),
  content: z.string().trim().min(1, "내용을 입력해 주세요.").max(5000, "내용은 5000자 이하로 입력해 주세요."),
  app_name: z.string().trim().optional(),
});

const patchSchema = z.object({
  id: z.string().uuid("티켓 번호가 올바르지 않습니다."),
  admin_reply: z.string().max(5000, "답변은 5000자 이하로 입력해 주세요.").nullable().optional(),
  status: z.enum(["open", "answered", "closed"]).optional(),
  reported_to_owner: z.boolean().optional(),
});

/** GET /api/cs */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  if (session.demo) {
    return json({ tickets: [] as TicketRow[], isAdmin: false, demo: true });
  }

  const admin = Boolean(session.user.admin || session.user.role === "admin");
  const url = new URL(req.url);
  const statusParam = (url.searchParams.get("status") ?? "").trim();
  const categoryParam = (url.searchParams.get("category") ?? "").trim();
  const appParam = (url.searchParams.get("app_name") ?? "").trim();
  const onlyUnanswered = url.searchParams.get("unanswered") === "1";

  try {
    const db = getServiceClient();

    if (!admin) {
      const { data, error } = await db
        .from("cs_tickets")
        .select("*")
        .eq("user_id", session.user.id)
        .eq("app_name", APP_NAME)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) return fail(500, "cs_query_failed", error.message);
      return json({ tickets: (data ?? []) as TicketRow[], isAdmin: false });
    }

    let query = db.from("cs_tickets").select("*").order("created_at", { ascending: false }).limit(500);
    if (appParam && (APP_NAMES as readonly string[]).includes(appParam)) query = query.eq("app_name", appParam);
    if (categoryParam && (CATEGORIES as readonly string[]).includes(categoryParam)) query = query.eq("category", categoryParam);
    if (statusParam && (STATUSES as readonly string[]).includes(statusParam)) query = query.eq("status", statusParam);
    if (onlyUnanswered) query = query.eq("status", "open");
    const { data, error } = await query;
    if (error) return fail(500, "cs_query_failed", error.message);

    const { data: allRows, error: countErr } = await db.from("cs_tickets").select("status,category,app_name").limit(2000);
    if (countErr) return fail(500, "cs_query_failed", countErr.message);
    const counts: Record<string, number> = {
      total: 0,
      open: 0,
      answered: 0,
      closed: 0,
      policy: 0,
      qa: 0,
      bug: 0,
      "ai-mixmaster": 0,
      "k-aimusic": 0,
    };
    for (const r of (allRows ?? []) as { status: string; category: string; app_name: string }[]) {
      counts.total += 1;
      if (r.status in counts) counts[r.status] += 1;
      if (r.category in counts) counts[r.category] += 1;
      if (r.app_name in counts) counts[r.app_name] += 1;
    }

    return json({ tickets: (data ?? []) as TicketRow[], isAdmin: true, counts });
  } catch (err) {
    return fail(500, "cs_query_failed", (err as Error).message);
  }
}

/** POST /api/cs — 로그인 회원 문의·정책의견 접수 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.demo) {
    return fail(403, "demo_readonly", "체험 모드에서는 문의·의견이 저장되지 않습니다. 로그인 후 이용해 주세요.");
  }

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
  const { category, title, content, app_name } = parsed.data;
  if (app_name && app_name !== APP_NAME) {
    return fail(400, "cs_app_mismatch", "이 문의는 K-AI MUSIC 앱에서 접수할 수 없습니다.");
  }

  try {
    const db = getServiceClient();
    const { data, error } = await db
      .from("cs_tickets")
      .insert({
        app_name: APP_NAME,
        user_id: session.user.id,
        user_email: session.user.email,
        category,
        title,
        content,
        status: "open",
        reported_to_owner: false,
      })
      .select("*")
      .single();
    if (error) return fail(500, "cs_insert_failed", error.message);

    let ticket = data as TicketRow;
    const mode = csAiModeFor(category, title, content);
    let aiInfo: { mode: string; generated: boolean; provider?: string | null; model?: string | null } = {
      mode,
      generated: false,
    };

    // 회원별 시간당 AI 자동응답 호출 제한 — 문의 접수는 항상 받되, 짧은 시간에 같은 회원이
    // 반복 접수해 AI 비용이 무제한으로 나가지 않게 한다 (초과 시 AI 답변만 생략).
    const CS_AI_HOURLY_LIMIT = 5;
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count: aiRepliesLastHour } = await db
      .from("cs_tickets")
      .select("id", { count: "exact", head: true })
      .eq("user_id", session.user.id)
      .gte("created_at", hourAgo)
      .like("admin_reply", "🤖%");
    const aiAllowed = (aiRepliesLastHour ?? 0) < CS_AI_HOURLY_LIMIT;

    // 5개국어 AI 자동응답 — 실패해도 접수는 항상 201 로 성공 반환한다.
    try {
      if (!aiAllowed) {
        console.warn("[cs-ai] hourly limit reached, auto reply skipped");
        return json({ ticket, ai: aiInfo }, { status: 201 });
      }
      const ai = await generateCsAiReply({ mode, category, title, content });
      if (ai.ok && ai.adminReply) {
        const nowIso = new Date().toISOString();
        const updates =
          mode === "answer"
            ? { admin_reply: ai.adminReply, replied_at: nowIso, status: "answered", reported_to_owner: true }
            : { admin_reply: ai.adminReply, replied_at: nowIso, status: "open", reported_to_owner: false };
        const { data: updated, error: updErr } = await db
          .from("cs_tickets")
          .update(updates)
          .eq("id", ticket.id)
          .select("*")
          .maybeSingle();
        if (!updErr && updated) ticket = updated as TicketRow;
        aiInfo = { mode, generated: true, provider: ai.provider, model: ai.model };
      } else {
        console.warn("[cs-ai] auto reply skipped:", ai.error ?? "empty");
      }
    } catch (aiErr) {
      console.warn("[cs-ai] auto reply failed:", (aiErr as Error).message);
    }

    return json({ ticket, ai: aiInfo }, { status: 201 });
  } catch (err) {
    return fail(500, "cs_insert_failed", (err as Error).message);
  }
}

/** PATCH /api/cs — 관리자 전용 답변 작성 · 상태 변경 */
export async function PATCH(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.demo) {
    return fail(403, "demo_readonly", "체험 모드에서는 답변을 저장할 수 없습니다.");
  }
  if (!(session.user.admin || session.user.role === "admin")) {
    return fail(403, "admin_only", "관리자만 답변할 수 있습니다.");
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid_json", "요청 본문이 올바른 JSON 이 아닙니다.");
  }
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(422, "validation_error", "입력값을 확인해 주세요.", parsed.error.flatten());
  }
  const body = parsed.data;

  const updates: Record<string, unknown> = {};
  let replyText: string | null = null;
  const hasReply = Object.prototype.hasOwnProperty.call(raw, "admin_reply");
  if (hasReply) {
    replyText = (body.admin_reply ?? "").trim();
    updates.admin_reply = replyText || null;
    updates.replied_at = replyText ? new Date().toISOString() : null;
  }
  if (body.status !== undefined) {
    updates.status = body.status;
  } else if (hasReply) {
    updates.status = replyText ? "answered" : "open";
  }
  if (body.reported_to_owner !== undefined) updates.reported_to_owner = body.reported_to_owner;

  if (Object.keys(updates).length === 0) {
    return fail(400, "cs_empty", "변경할 내용이 없습니다.");
  }

  try {
    const db = getServiceClient();
    if (updates.status === "answered") {
      let reply = typeof updates.admin_reply === "string" ? updates.admin_reply : null;
      if (reply === null) {
        const { data: existing, error: re } = await db
          .from("cs_tickets")
          .select("admin_reply")
          .eq("id", body.id)
          .maybeSingle();
        if (re) return fail(500, "cs_update_failed", re.message);
        reply = ((existing as { admin_reply?: string | null } | null)?.admin_reply ?? "").trim() || null;
      }
      if (!reply) return fail(400, "cs_reply_required", "답변 내용을 입력해 주세요.");
      if (!updates.replied_at) updates.replied_at = new Date().toISOString();
    }

    const { data, error } = await db
      .from("cs_tickets")
      .update(updates)
      .eq("id", body.id)
      .select("*")
      .maybeSingle();
    if (error) return fail(500, "cs_update_failed", error.message);
    if (!data) return fail(404, "cs_not_found", "티켓을 찾을 수 없습니다.");
    return json({ ticket: data as TicketRow });
  } catch (err) {
    return fail(500, "cs_update_failed", (err as Error).message);
  }
}
