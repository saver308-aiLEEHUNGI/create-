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
