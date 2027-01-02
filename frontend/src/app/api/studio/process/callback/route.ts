import { z } from "zod";
import { fail, json, serverFail } from "@/lib/http";
import { env } from "@/lib/env";
import { getServiceClient } from "@/lib/supabase";
import { verifyBodySignature } from "@/lib/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GPU 워커 → API 콜백.
 * 워커(audio-engine/main.py)가 작업 진행/완료를 알릴 때 호출한다.
 * 본문 원문(raw)에 대한 HMAC-SHA256 서명(x-kaim-signature)을 WORKER_CALLBACK_SECRET 으로 검증한다.
 */

const callbackSchema = z.object({
  job_id: z.string().min(1),
  status: z.enum(["running", "succeeded", "failed"]),
  progress: z.number().min(0).max(100).optional(),
  result_key: z.string().min(1).nullish(),
  result_bytes: z.number().int().nonnegative().nullish(),
  report: z.record(z.unknown()).nullish(),
  error: z.string().max(2000).nullish(),
  /** 구조화된 오류 코드(예: AUDIO_VERIFY_FAILED · RENDER_FAILED) — error 문구 앞에도 붙지만 별도로 보관한다 */
  error_code: z.string().max(64).nullish(),
});

export async function POST(req: Request) {
  const raw = await req.text();
  const signature = req.headers.get("x-kaim-signature");

  if (!env.workerCallbackSecret) {
    return fail(503, "callback_not_configured", "WORKER_CALLBACK_SECRET 이 설정되지 않았습니다.");
  }
  if (!verifyBodySignature(raw, signature, env.workerCallbackSecret)) {
    return fail(401, "bad_signature", "콜백 서명이 올바르지 않습니다.");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return fail(400, "invalid_json", "콜백 본문이 JSON 이 아닙니다.");
  }
  const parsed = callbackSchema.safeParse(payload);
  if (!parsed.success) return fail(422, "validation_error", "콜백 형식 오류", parsed.error.flatten());

  const db = getServiceClient();

  // 상태 역행·재전송 방지: 이미 끝난 작업(succeeded/failed/canceled)은 늦게 도착한 콜백이 덮어쓰지 않는다.
  const { data: existing, error: queryError } = await db
    .from("studio_jobs")
    .select("id,status")
    .eq("id", parsed.data.job_id)
    .maybeSingle();
  if (queryError) return serverFail("callback_update_failed", queryError);
  if (!existing) return fail(404, "job_not_found", "작업을 찾을 수 없습니다.");
  if (["succeeded", "failed", "canceled"].includes(String(existing.status))) {
    return json({ ok: true, ignored: true, status: existing.status });
  }

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: parsed.data.status,
    progress: parsed.data.progress ?? (parsed.data.status === "succeeded" ? 100 : undefined),
    updated_at: now,
  };
  if (parsed.data.result_key) patch.result_key = parsed.data.result_key;
  if (parsed.data.result_bytes != null) patch.result_bytes = parsed.data.result_bytes;
  if (parsed.data.report) patch.report = parsed.data.report;
  if (parsed.data.error_code) {
    patch.report = { ...((parsed.data.report as Record<string, unknown> | null) ?? {}), error_code: parsed.data.error_code };
  }
  if (parsed.data.error) patch.error = parsed.data.error;
  if (parsed.data.status === "succeeded" || parsed.data.status === "failed") patch.finished_at = now;
  // failed 작업은 월 한도 집계(dispatched·running·succeeded)에서 빠져 이용 횟수가 자동 복구(환불)된다.
  if (parsed.data.status === "failed") {
    patch.report = {
      ...((patch.report as Record<string, unknown> | undefined) ?? {}),
      quota_refund: {
        refunded: true,
        reason: "failed 작업은 월 처리 한도·곡당 재처리 횟수 집계에서 제외되어 이용 횟수가 차감되지 않습니다.",
      },
    };
  }

  Object.keys(patch).forEach((k) => patch[k] === undefined && delete patch[k]);

  const { data: updatedRows, error } = await db
    .from("studio_jobs")
    .update(patch)
    .eq("id", parsed.data.job_id)
    .in("status", ["queued", "dispatched", "running"])
    .select("id");
  if (error) return serverFail("callback_update_failed", error);
  if (!updatedRows || updatedRows.length === 0) {
    return json({ ok: true, ignored: true });
  }

  return json({ ok: true });
}
