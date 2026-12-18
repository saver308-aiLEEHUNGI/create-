import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import {
  SURVEY_COMMENT_MAX,
  getSurveyState,
  isSurveyPlan,
  isSurveyReason,
} from "@/lib/survey";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z
  .object({
    willing: z.boolean(),
    plan_choice: z.enum(["starter", "pro"]).nullable().optional(),
    reasons: z.array(z.string().trim().min(1).max(40)).max(6).default([]),
    comment: z.string().trim().max(SURVEY_COMMENT_MAX).optional().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.willing && !value.plan_choice) {
      ctx.addIssue({ code: "custom", path: ["plan_choice"], message: "요금제를 하나 골라 주세요." });
    }
    if (value.reasons.length === 0) {
      ctx.addIssue({ code: "custom", path: ["reasons"], message: "이유를 하나 이상 골라 주세요." });
    }
    if (new Set(value.reasons).size !== value.reasons.length) {
      ctx.addIssue({ code: "custom", path: ["reasons"], message: "같은 이유를 두 번 고를 수 없습니다." });
    }
    for (const code of value.reasons) {
      if (!isSurveyReason(value.willing, code)) {
        ctx.addIssue({ code: "custom", path: ["reasons"], message: "찬성·반대에 맞는 이유만 고를 수 있습니다." });
        break;
      }
    }
  });

/**
 * POST /api/survey — 유료 전환 의향 설문 응답 저장 (회원 1인 1회).
 * 응답 직후에는 집계를 돌려주지 않는다(응답자가 집계에 영향 받지 않도록).
 * 찬성(willing=true) 응답자는 선호 요금제(plan_choice: 'starter' | 'pro')를 반드시 고른다.
 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.demo) {
    return fail(403, "demo_readonly", "체험 모드에서는 설문 응답이 저장되지 않습니다. 로그인 후 이용해 주세요.");
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(400, "invalid_json", "요청 본문이 올바른 JSON 이 아닙니다.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.flatten();
    if (parsed.error.issues.some((issue) => issue.path[0] === "plan_choice")) {
      return fail(422, "survey_plan", "요금제를 하나 골라 주세요.", details);
    }
    return fail(422, "validation_error", "입력값을 확인해 주세요.", details);
  }
  const { willing, reasons, comment } = parsed.data;
  // 반대 응답자는 요금제를 저장하지 않는다(null).
  const planChoice = willing ? (isSurveyPlan(parsed.data.plan_choice ?? "") ? parsed.data.plan_choice : null) : null;
  if (willing && !planChoice) {
    return fail(422, "survey_plan", "요금제를 하나 골라 주세요.");
  }

  try {
    const db = getServiceClient();
    const state = await getSurveyState(db, session.user.id);
    if (state.responded) {
      return fail(409, "survey_already_answered", "이미 응답을 마쳤습니다. 한 번만 응답할 수 있습니다.", {
        answeredAt: state.answeredAt,
        willing: state.willing,
      });
    }

    const { data, error } = await db
      .from("beta_surveys")
      .insert({
        user_id: session.user.id,
        willing,
        plan_choice: planChoice,
        reasons,
        comment: comment && comment.length > 0 ? comment : null,
        usage_count: state.usageCount,
      })
      .select("created_at")
      .single();

    if (error) {
      if (error.code === "23505") {
        return fail(409, "survey_already_answered", "이미 응답을 마쳤습니다. 한 번만 응답할 수 있습니다.");
      }
      return fail(500, "survey_insert_failed", error.message);
    }

    return json(
      {
        ok: true,
        answeredAt: (data as { created_at?: string } | null)?.created_at ?? new Date().toISOString(),
        willing,
        plan_choice: planChoice,
        reasons,
      },
      { status: 201 },
    );
  } catch (err) {
    return fail(500, "survey_failed", (err as Error).message);
  }
}
