import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail, INTERNAL_ERROR_MESSAGE } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { aimLegacyLyricsNoteHash, isSignedProofHash, lyricsNoteProofHash, signProofHash, verifyProofHash } from "@/lib/proof-hash";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 📝 내 가사 · 프롬프트 보관함 API (K-AI MUSIC 스튜디오 → 내 방)
 * 테이블: public.lyrics_notes (회원별 날짜별 저장 · 본인만 CRUD)
 *
 *  GET    /api/lyrics-notes          — 본인 보관함 목록 (최신순)
 *  POST   /api/lyrics-notes          — { title, lyrics, stylePrompt, excludeStyles, genre, mood, source, editRatio } 저장
 *  DELETE /api/lyrics-notes?id=<uuid> — 본인 항목 삭제 (본문 { id } 도 허용)
 *
 *  · edit_ratio : 초안 원문 대비 사용자가 직접 고친 비율(0~100%) — 창작 기여 증빙용
 */

const TABLE = "lyrics_notes";

interface NoteRow {
  id: string;
  user_id: string;
  title: string;
  lyrics: string;
  style_prompt: string;
  exclude_styles: string;
  genre: string | null;
  mood: string | null;
  source: "ai" | "template";
  edit_ratio: number | null;
  proof_hash: string | null;
  created_at: string;
}

interface LyricsNote {
  id: string;
  title: string;
  lyrics: string;
  stylePrompt: string;
  excludeStyles: string;
  genre: string | null;
  mood: string | null;
  source: "ai" | "template";
  editRatio: number;
  /** 🔐 공인용 위변조 방지 증빙 해시 (SHA-256 + 서버 비밀키 HMAC 서명) */
  proofHash: string;
  /** 저장된 해시와 현재 내용을 대조한 결과 — true 일치 · false 변조 의심 · null 확인 불가 */
  proofVerified: boolean | null;
  createdAt: string;
}

function contentHashOf(row: NoteRow): string {
  return lyricsNoteProofHash({
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    lyrics: row.lyrics ?? "",
    style_prompt: row.style_prompt ?? "",
    exclude_styles: row.exclude_styles ?? "",
    genre: row.genre,
    mood: row.mood,
    source: row.source === "ai" ? "ai" : "template",
    edit_ratio: clampEditRatio(row.edit_ratio),
    created_at: row.created_at,
  });
}

function mapNote(row: NoteRow): LyricsNote {
  const editRatio = clampEditRatio(row.edit_ratio);
  const contentHash = contentHashOf(row);
  const stored = row.proof_hash?.trim() || null;
  // 저장된 해시와 현재 내용 해시를 대조한다 — 내용이 바뀌면 불일치로 드러난다.
  // · v2: 서버 비밀키 서명 → HMAC 재계산으로 검증
  // · 구버전 K-AI SHA-256 → 내용 해시와 직접 비교
  // · AI MIXMASTER 가 공용 테이블에 남긴 구버전 지문 → 그 형식과도 비교해 호환
  let proofVerified: boolean | null;
  if (!stored) proofVerified = null;
  else if (isSignedProofHash(stored)) proofVerified = verifyProofHash(stored, contentHash);
  else if (stored === contentHash) proofVerified = true;
  else if (stored === aimLegacyLyricsNoteHash({ lyrics: row.lyrics ?? "", edit_ratio: editRatio, created_at: row.created_at })) proofVerified = true;
  else proofVerified = false;

  return {
    id: row.id,
    title: row.title,
    lyrics: row.lyrics ?? "",
    stylePrompt: row.style_prompt ?? "",
    excludeStyles: row.exclude_styles ?? "",
    genre: row.genre,
    mood: row.mood,
    source: row.source === "ai" ? "ai" : "template",
    editRatio,
    proofHash: !stored
      ? signProofHash(contentHash)
      : isSignedProofHash(stored)
        ? stored
        : proofVerified === true
          ? signProofHash(contentHash)
          : stored,
    proofVerified,
    createdAt: row.created_at,
  };
}

/** edit_ratio(0~100 정수) 안전 변환 — 컬럼이 없거나 null 이어도 0 */
function clampEditRatio(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

const NOTE_COLUMNS = "id,user_id,title,lyrics,style_prompt,exclude_styles,genre,mood,source,edit_ratio,proof_hash,created_at";

const postSchema = z.object({
  title: z.string().trim().min(1, "곡 제목을 입력해 주세요.").max(120, "제목은 120자 이하로 입력해 주세요."),
  lyrics: z.string().trim().min(1, "가사를 먼저 만들어 주세요.").max(12000, "가사는 12000자 이하로 입력해 주세요."),
  stylePrompt: z.string().trim().max(2000, "스타일 프롬프트는 2000자 이하로 입력해 주세요.").optional().default(""),
  excludeStyles: z.string().trim().max(1000, "제외 태그는 1000자 이하로 입력해 주세요.").optional().default(""),
  genre: z.string().trim().max(80).optional().default(""),
  mood: z.string().trim().max(120).optional().default(""),
  source: z.enum(["ai", "template"]).optional().default("template"),
  editRatio: z.number().int().min(0).max(100).optional().default(0),
});

function authGuard(session: Awaited<ReturnType<typeof resolveSession>>) {
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.", { loginAvailable: true });
  if (session.demo) {
    return fail(403, "demo_readonly", "체험 모드에서는 보관함을 저장·삭제할 수 없습니다. 로그인 후 이용해 주세요.", {
      loginAvailable: true,
    });
  }
  return null;
}

/** GET /api/lyrics-notes — 본인 보관함 목록 */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.", { loginAvailable: true });
  if (session.demo) return json({ ok: true, notes: [] as LyricsNote[], demo: true });

  try {
    const db = getServiceClient();
    const { data, error } = await db
      .from(TABLE)
      .select(NOTE_COLUMNS)
      .eq("user_id", session.user.id)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return serverFail("notes_query_failed", error);
    const rows = (data ?? []) as NoteRow[];
    // 기존 기록 중 증빙 해시가 비어 있거나 구버전(서명 없음)인 행은 서명된 해시로 저장해 둔다(최선 노력 — 실패해도 조회는 계속)
    const notes: LyricsNote[] = [];
    for (const row of rows) {
      const mapped = mapNote(row);
      notes.push(mapped);
      if (!row.proof_hash || (!isSignedProofHash(row.proof_hash) && mapped.proofVerified === true)) {
        await db.from(TABLE).update({ proof_hash: signProofHash(contentHashOf(row)) }).eq("id", row.id).then(() => undefined, () => undefined);
      }
    }
    return json({ ok: true, notes, demo: false });
  } catch (err) {
    return serverFail("notes_query_failed", (err as Error));
  }
}

/** POST /api/lyrics-notes — 제목·가사·프롬프트 저장 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  const denied = authGuard(session);
  if (denied) return denied;

  const parsed = await readJson(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {
    const db = getServiceClient();
    const userId = (session as NonNullable<typeof session>).user.id;
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const proofHash = signProofHash(
      lyricsNoteProofHash({
        id,
        user_id: userId,
        title: body.title,
        lyrics: body.lyrics,
        style_prompt: body.stylePrompt,
        exclude_styles: body.excludeStyles,
        genre: body.genre || null,
        mood: body.mood || null,
        source: body.source,
        edit_ratio: body.editRatio,
        created_at: createdAt,
      }),
    );
    const { data, error } = await db
      .from(TABLE)
      .insert({
        id,
        user_id: userId,
        title: body.title,
        lyrics: body.lyrics,
        style_prompt: body.stylePrompt,
        exclude_styles: body.excludeStyles,
        genre: body.genre || null,
        mood: body.mood || null,
        source: body.source,
        edit_ratio: body.editRatio,
        proof_hash: proofHash,
        created_at: createdAt,
      })
      .select(NOTE_COLUMNS)
      .single();
    if (error) return serverFail("notes_insert_failed", error);
    return json({ ok: true, note: mapNote(data as NoteRow) }, { status: 201 });
  } catch (err) {
    return serverFail("notes_insert_failed", (err as Error));
  }
}

async function deleteNote(db: SupabaseClient, userId: string, id: string) {
  const { data, error } = await db
    .from(TABLE)
    .delete()
    .eq("id", id)
    .eq("user_id", userId)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("[api] notes_delete_failed:", error.message);
    return { ok: false as const, status: 500, code: "notes_delete_failed", message: INTERNAL_ERROR_MESSAGE };
  }
  if (!data) return { ok: false as const, status: 404, code: "notes_not_found", message: "보관함에서 해당 항목을 찾을 수 없습니다." };
  return { ok: true as const, id: (data as { id: string }).id };
}

/** DELETE /api/lyrics-notes?id=<uuid> (또는 JSON { id }) — 본인 항목 삭제 */
export async function DELETE(req: Request) {
  const session = await resolveSession(req);
  const denied = authGuard(session);
  if (denied) return denied;

  const url = new URL(req.url);
  let id = (url.searchParams.get("id") ?? "").trim();
  if (!id) {
    const raw = (await req.json().catch(() => null)) as { id?: unknown } | null;
    if (raw && typeof raw.id === "string") id = raw.id.trim();
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return fail(422, "validation_error", "삭제할 항목 번호가 올바르지 않습니다.");
  }

  try {
    const db = getServiceClient();
    const result = await deleteNote(db, (session as NonNullable<typeof session>).user.id, id);
    if (!result.ok) return fail(result.status, result.code, result.message);
    return json({ ok: true, deletedId: result.id });
  } catch (err) {
    return serverFail("notes_delete_failed", (err as Error));
  }
}
