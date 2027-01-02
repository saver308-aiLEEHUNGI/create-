import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { getServiceClient } from "@/lib/supabase";
import { isMembershipHold, type Membership } from "@/lib/rights-confirm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 🟡 권리 확인 공개 보류(rights hold) — 관리자 전용 (2027-01-02)
 *
 *  · 회원·가입 예정·다른 단체·모름으로 답한 곡은 "업로드는 저장, 공개(심사·차트·매장)는 보류" 상태다.
 *    보류를 푸는 기준(대표님 확정):
 *      - '모름'·'가입 예정'으로 답한 곡이 "비회원"으로 확인된 경우에만 해제한다.
 *        → songs.contrib_detail.rightsDeclaration 에 membershipClearedAt · membershipClearedBy · membershipConfirmedAs="none" 을 더한다.
 *        → 처음 답(membership)은 지우지 않는다(무엇을 답했는지 이력으로 남긴다).
 *      - '음저협(KOMCA) 회원'·'함저협(KOSCAP) 회원'·'다른 단체 계약 있음'으로 답한 곡은 해제하지 않는다(이용 조건이 정해질 때까지 보류).
 *  · 1월 4일 전에는 관리자 화면 없이 이 API(관리자 세션)로 수동 해제한다.
 *  · DB 스키마 변경 없음 — 기존 songs.contrib_detail JSONB 만 갱신한다.
 */

const bodySchema = z.object({
  songId: z.string().uuid(),
  /** "none" = 비회원으로 확인되어 해제 · "member" = 회원 확인(해제하지 않고 보류 유지) */
  confirmedAs: z.enum(["none", "member"]),
  /** 해제·회원 확인의 근거 메모 — 필수(무엇을 보고 확인했는지 남긴다) */
  note: z.string().trim().min(1).max(300),
});

type AdminSession = { user: { role: string; admin?: boolean; email?: string | null } };
const isAdmin = (s: AdminSession) => s.user.role === "admin" || Boolean(s.user.admin);

type RightsDecl = {
  membership?: Membership | string;
  membershipClearedAt?: string;
  membershipConfirmedAs?: string;
  purpose?: string;
} & Record<string, unknown>;

function rightsDeclOf(contribDetail: unknown): RightsDecl | null {
  if (!contribDetail || typeof contribDetail !== "object") return null;
  const rd = (contribDetail as { rightsDeclaration?: unknown }).rightsDeclaration;
  return rd && typeof rd === "object" ? (rd as RightsDecl) : null;
}

/* GET /api/admin/rights-hold — 보류 중인 곡 목록(관리자만) */
export async function GET(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (!isAdmin(session as AdminSession)) return fail(403, "forbidden", "관리자만 볼 수 있습니다.");
  try {
    const db = getServiceClient();
    const { data, error } = await db
      .from("songs")
      .select("id,title,status,stage,created_at,contrib_detail")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) return serverFail("hold_list_failed", error);
    const items = ((data ?? []) as Array<Record<string, unknown>>)
      .filter((r) => isMembershipHold(r.contrib_detail))
      .map((r) => {
        const rd = rightsDeclOf(r.contrib_detail);
        return {
          songId: String(r.id),
          title: String(r.title ?? ""),
          status: String(r.status ?? ""),
          stage: Number(r.stage ?? 1),
          createdAt: String(r.created_at ?? ""),
          membership: String(rd?.membership ?? ""),
          purpose: String(rd?.purpose ?? ""),
          scoreOnly: rd?.purpose === "score",
          submittedAt: typeof rd?.submittedAt === "string" ? rd.submittedAt : null,
        };
      });
    return json({ items, total: items.length });
  } catch (err) {
    return serverFail("hold_list_failed", err as Error);
  }
}

/* POST /api/admin/rights-hold — 비회원 확인 곡의 보류 해제(관리자만) */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");
  if (!isAdmin(session as AdminSession)) return fail(403, "forbidden", "관리자만 할 수 있습니다.");

  const parsed = await readJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;
  const { songId, confirmedAs, note } = parsed.data;

  try {
    const db = getServiceClient();
    /* select("*") — contrib_detail 을 포함해 읽는다 */
    const { data: row, error: rowErr } = await db.from("songs").select("*").eq("id", songId).maybeSingle();
    if (rowErr) return serverFail("song_query_failed", rowErr);
    if (!row) return fail(404, "song_not_found", "곡을 찾을 수 없습니다.");

    const rd = rightsDeclOf(row.contrib_detail);
    if (!isMembershipHold(row.contrib_detail) || !rd) {
      return fail(409, "not_held", "이 곡은 공개 보류 상태가 아닙니다.");
    }
    if (confirmedAs === "member") {
      /* 회원(또는 다른 단체 계약)으로 확인된 사실을 기록한다 — 나중에 다른 사람이 실수로 '비회원 확인' 해제하지 못하게 막는다. */
      const confirmedAt = new Date().toISOString();
      const memberDeclaration: RightsDecl = {
        ...rd,
        membershipConfirmedAs: "member",
        membershipConfirmedAt: confirmedAt,
        membershipConfirmedBy: session.user.email ?? "admin",
        membershipConfirmNote: note,
      };
      const { error: keepErr } = await db
        .from("songs")
        .update({ contrib_detail: { ...(row.contrib_detail as Record<string, unknown>), rightsDeclaration: memberDeclaration }, updated_at: confirmedAt })
        .eq("id", songId)
        .select("id")
        .single();
      if (keepErr) return serverFail("hold_keep_failed", keepErr);
      return json({
        ok: true,
        songId,
        cleared: false,
        hold: true,
        confirmedAs: "member",
        confirmedAt,
        message: "회원(또는 다른 단체 계약)으로 확인되어 기록했습니다. 이용 조건이 정해질 때까지 보류로 둡니다(해제하지 않았습니다).",
      });
    }
    /* 이미 '회원'으로 확인된 곡은 뒤에 비회원 확인으로 풀 수 없다. */
    if (rd.membershipConfirmedAs === "member") {
      return fail(409, "member_hold_kept", "이미 회원(또는 다른 단체 계약)으로 확인된 곡입니다. 이용 조건이 정해질 때까지 보류로 둡니다.");
    }
    /* 비회원 확인으로 풀 수 있는 답은 '가입 예정(pending)'·'잘 모름(unknown)' 뿐이다. */
    if (rd.membership !== "pending" && rd.membership !== "unknown") {
      return fail(
        422,
        "cannot_clear_member",
        "음저협·함저협 회원 또는 다른 단체 계약으로 답한 곡은 '비회원 확인'으로 풀 수 없습니다. (처음 답은 그대로 둡니다)",
      );
    }

    const clearedAt = new Date().toISOString();
    const nextDeclaration: RightsDecl = {
      ...rd,
      /* 처음 답(membership)은 그대로 두고 해제 사실만 더한다 — membershippClearedAt 이 있으면 isMembershipHold 가 false */
      membershipClearedAt: clearedAt,
      membershipClearedBy: session.user.email ?? "admin",
      membershipConfirmedAs: "none",
      membershipClearNote: note,
    };
    const nextContrib = { ...(row.contrib_detail as Record<string, unknown>), rightsDeclaration: nextDeclaration };
    const { error: updErr } = await db
      .from("songs")
      .update({ contrib_detail: nextContrib, updated_at: clearedAt })
      .eq("id", songId)
      .select("id")
      .single();
    if (updErr) return serverFail("hold_clear_failed", updErr);

    return json({
      ok: true,
      songId,
      clearedAt,
      membershipConfirmedAs: "none",
      membership: rd.membership,
      message: "비회원 확인으로 공개 보류를 풀었습니다. 이제 [다시 분석]으로 1차 AI 청음을 시작할 수 있습니다.",
    });
  } catch (err) {
    return serverFail("hold_clear_failed", err as Error);
  }
}
