import { NextResponse } from "next/server";
import { DEMO_COOKIE } from "@/lib/auth";
import { isDemoMode } from "@/lib/env";
import { fail } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 체험 로그인 — DB 연결 전 화면 검증용 쿠키.
 * KAIM_DEMO_MODE=0 인 실제 배포에서는 403 이다.
 */
export async function POST() {
  if (!isDemoMode()) return fail(403, "demo_disabled", "이 배포에서는 체험 모드가 꺼져 있습니다.");
  const res = NextResponse.json({ ok: true, demo: true });
  res.cookies.set(DEMO_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(DEMO_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
