import { NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";

export function json<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, init);
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export function fail(status: number, code: string, message: string, details?: unknown): NextResponse {
  const body: ApiErrorBody = { error: { code, message, ...(details === undefined ? {} : { details }) } };
  return NextResponse.json(body, { status });
}

/** 내부 오류 시 클라이언트에 보내는 공통 메시지 (DB·스택 등 내부 문자열은 노출하지 않는다) */
export const INTERNAL_ERROR_MESSAGE = "일시적인 서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";

/** 500 응답 — 실제 원인은 서버 로그에만 남기고 응답 본문에는 일반 메시지를 담는다. */
export function serverFail(code: string, error: unknown, details?: unknown): NextResponse {
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error);
  console.error(`[api] ${code}: ${detail}`);
  return fail(500, code, INTERNAL_ERROR_MESSAGE, details);
}

export async function readJson<S extends ZodTypeAny>(
  req: Request,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: NextResponse }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, response: fail(400, "invalid_json", "요청 본문이 올바른 JSON 이 아닙니다.") };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: fail(422, "validation_error", "입력값을 확인해 주세요.", parsed.error.flatten()),
    };
  }
  return { ok: true, data: parsed.data };
}

/** ISO 문자열 안전 변환 */
export function iso(value: unknown): string | null {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
