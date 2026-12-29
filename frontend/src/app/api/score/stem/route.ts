/**
 * POST /api/score/stem — 회원이 직접 분리한 보컬 스템(WAV/MP3)을 R2 에 바로 올릴 수 있게 서명된 주소를 준다.
 * 본문: { name: "vocal.wav", size: 12345678 }  →  { ok, key, putUrl, contentType, maxBytes }
 * 올린 key 는 새 악보 작업 POST(/api/score)의 vocalStemKey 로 넘긴다. 자기 폴더(score-stems/{user}/)의 키만 허용한다.
 */
import { NextResponse } from "next/server";
import { getUserId } from "@/lib/score/score-adapter";
import { newStemKey, stemPutUrl } from "@/lib/score/score-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const STEM_MAX_BYTES = 80 * 1024 * 1024;

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 2000) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  let b: { name?: unknown; size?: unknown } | null = null;
  try {
    b = JSON.parse(raw) as { name?: unknown; size?: unknown };
  } catch {
    b = null;
  }
  if (!b || typeof b.name !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const ext = /\.([A-Za-z0-9]+)\s*$/.exec(b.name)?.[1]?.toLowerCase();
  if (ext !== "wav" && ext !== "mp3") return NextResponse.json({ code: "bad_stem_type" }, { status: 415 });
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0 || size > STEM_MAX_BYTES) return NextResponse.json({ code: "too_big_stem" }, { status: 413 });
  const key = newStemKey(user, ext);
  const contentType = ext === "wav" ? "audio/wav" : "audio/mpeg";
  const putUrl = await stemPutUrl(key, contentType, size);
  return NextResponse.json({ ok: true, key, putUrl, contentType, maxBytes: STEM_MAX_BYTES });
}
