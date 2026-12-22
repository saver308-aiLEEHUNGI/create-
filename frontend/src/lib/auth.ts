import { env, isDemoMode } from "./env";
import { getUserFromRequest, getServiceClient } from "./supabase";
import { isAdmin, planOf } from "./plans";
import type { PlanTier, SessionUser, UserRole } from "./types";
import { DEMO_USER } from "./demo-data";

export interface Session {
  user: SessionUser;
  demo: boolean;
  /** 실제 Supabase access token (브라우저가 Bearer 로 보낸 값) */
  accessToken: string | null;
}

export const DEMO_COOKIE = "kaim_demo";

export function hasDemoCookie(req: Request): boolean {
  const cookie = req.headers.get("cookie") ?? "";
  return cookie
    .split(";")
    .map((c) => c.trim())
    .some((c) => c === `${DEMO_COOKIE}=1`);
}

function monthStartIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

interface UserRow {
  id: string;
  email: string;
  display_name: string | null;
  plan: PlanTier;
  role: UserRole;
  points: number;
  pending_points: number;
  trust_declared_at: string | null;
}

async function loadProfile(userId: string, email: string): Promise<UserRow | null> {
  const db = getServiceClient();
  const { data, error } = await db
    .from("users")
    .select("id,email,display_name,plan,role,points,pending_points,trust_declared_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`users 조회 실패: ${error.message}`);
  if (data) return data as UserRow;

  // auth 가입 직후 프로필 행이 없으면 만든다 (트리거 미설치 환경 대비)
  const insert = {
    id: userId,
    email,
    display_name: email.split("@")[0],
    plan: "free" as PlanTier,
    role: "member" as UserRole,
    points: 0,
    pending_points: 0,
  };
  const { data: created, error: insertError } = await db.from("users").insert(insert).select().single();
  if (insertError) throw new Error(`users 생성 실패: ${insertError.message}`);
  return created as UserRow;
}

export async function resolveSession(req: Request): Promise<Session | null> {
  if (hasDemoCookie(req) && isDemoMode()) {
    return { user: DEMO_USER, demo: true, accessToken: null };
  }

  const authed = await getUserFromRequest(req).catch(() => null);
  if (!authed) return null;

  const row = await loadProfile(authed.id, authed.email);
  if (!row) return null;

  const db = getServiceClient();
  // 거절(rejected)·미완료(draft) 업로드는 월 한도에 차감하지 않는다 (v_monthly_uploads 와 같은 기준).
  const { count } = await db
    .from("songs")
    .select("id", { count: "exact", head: true })
    .eq("user_id", row.id)
    .neq("status", "draft")
    .neq("status", "rejected")
    .gte("created_at", monthStartIso());

  const plan = planOf(row.plan);
  return {
    demo: false,
    accessToken: authed.accessToken,
    user: {
      id: row.id,
      email: row.email,
      name: row.display_name ?? row.email.split("@")[0],
      plan: row.plan,
      role: row.role,
      admin: isAdmin(row.role, row.email, env.adminEmails),
      points: row.points ?? 0,
      pendingPoints: row.pending_points ?? 0,
      uploadsThisMonth: count ?? 0,
      uploadLimit: plan.monthlyUploads,
      retriesPerSong: plan.retriesPerSong,
      trustDeclaredAt: row.trust_declared_at,
    },
  };
}

export function requireRole(session: Session, roles: UserRole[]): boolean {
  return roles.includes(session.user.role);
}
