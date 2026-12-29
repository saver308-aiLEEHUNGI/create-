import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { isDemoMode } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const session = await resolveSession(req);
    if (!session) {
      /* 비로그인 방문은 오류가 아니다 — 200 으로 "손님"을 알려 주어 브라우저 콘솔에 401 빨간 에러가 쌓이지 않게 한다.
         (인증이 필요한 실제 작업 API 는 그대로 401 을 돌려준다) */
      return json({ user: null, demo: false, demoAvailable: isDemoMode() });
    }
    return json({ user: session.user, demo: session.demo, demoAvailable: isDemoMode() });
  } catch (err) {
    return serverFail("session_error", err, { demoAvailable: isDemoMode() });
  }
}

const patchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\- ]{9,20}$/, "전화번호 형식을 확인해 주세요.")
    .optional(),
});

/** 표시 이름·연락처 변경 (본인만). plan/role/points 는 서버 전용 컬럼이라 바꿀 수 없다. */
export async function PATCH(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (session.demo) return fail(403, "demo_readonly", "체험 모드에서는 계정 정보를 변경할 수 없습니다.");

  const parsed = await readJson(req, patchSchema);
  if (!parsed.ok) return parsed.response;

  const update: Record<string, unknown> = {};
  if (parsed.data.name) update.display_name = parsed.data.name;
  if (parsed.data.phone) update.phone = parsed.data.phone;
  if (Object.keys(update).length === 0) return fail(422, "no_fields", "변경할 값이 없습니다.");

  const db = getServiceClient();
  const { error } = await db.from("users").update(update).eq("id", session.user.id);
  if (error) return serverFail("update_failed", error);

  return json({ ok: true, user: { ...session.user, ...(parsed.data.name ? { name: parsed.data.name } : {}) } });
}
