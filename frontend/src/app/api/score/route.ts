/**
 * /api/score — 악보 만들기 (전 회원 무료 · 월 5곡)
 *   GET  : 남은 횟수(quota) + 내 최근 악보 작업 20건(결과 파일 다운로드 링크 포함)
 *   POST : 새 악보 작업 접수 (서버 RPC score_reserve 로만 횟수를 차감한다)
 * 로그인 확인은 Authorization: Bearer(검증된 Supabase 사용자)만 믿는다.
 */
import { NextResponse } from "next/server";
import { getOwnedAudioKey, getUserId } from "@/lib/score/score-adapter";
import { allFiles, db, startJob } from "@/lib/score/score-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface JobRow {
  id: string;
  track_key: string;
  title: string;
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  result: { warnings?: string[]; files?: string[]; score_json?: { bars?: unknown[] } } | null;
  created_at: string;
  finished_at: string | null;
}

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const s = db();
  const [q, j] = await Promise.all([
    s.rpc("score_quota", { p_user: user }),
    s
      .from("score_jobs")
      .select("id,track_key,title,status,error_code,charged,result,created_at,finished_at")
      .eq("user_id", user)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (q.error || j.error) {
    console.error("[api/score] GET", q.error?.message, j.error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const rows = (j.data ?? []) as unknown as JobRow[];
  const ids = rows.map((r) => r.id);
  const edits = new Map<string, { revised: number; updated_at: string }>();
  if (ids.length) {
    const e = await s.from("score_edits").select("job_id,revised,updated_at").eq("user_id", user).in("job_id", ids);
    if (!e.error) for (const row of (e.data ?? []) as Array<{ job_id: string; revised: number; updated_at: string }>) edits.set(row.job_id, { revised: row.revised, updated_at: row.updated_at });
  }
  const jobs = await Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      track_key: row.track_key,
      title: row.title,
      status: row.status,
      error_code: row.error_code,
      charged: row.charged,
      created_at: row.created_at,
      finished_at: row.finished_at,
      warnings: (row.result?.warnings ?? []) as string[],
      files: row.status === "done" && Array.isArray(row.result?.files) ? await allFiles(row.id, row.result.files, row.title) : {},
      has_score: Boolean(row.status === "done" && row.result?.score_json?.bars),
      edited: edits.get(row.id) ?? null,
    })),
  );
  return NextResponse.json({ quota: q.data, jobs });
}

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 20_000) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    b = null;
  }
  if (!b || typeof b.trackId !== "string" || typeof b.title !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const audioKey = await getOwnedAudioKey(user, b.trackId);
  if (!audioKey) return NextResponse.json({ code: "not_found" }, { status: 404 });
  const bpm = Number(b.bpm);
  const options = {
    satb: b.satb === true,
    ...(b.feel === "slow" || b.feel === "fast" ? { feel: b.feel as string } : {}),
    ...(bpm >= 40 && bpm <= 220 ? { bpm } : {}),
  };
  const lyrics = String(b.lyrics ?? "").slice(0, 8000);
  const title = b.title.slice(0, 80);
  const s = db();
  const { data: r, error } = await s.rpc("score_reserve", {
    p_user: user,
    p_track: b.trackId,
    p_title: title,
    p_lyrics: lyrics,
    p_options: options,
    p_consent: b.consent === true,
  });
  if (error || !r) {
    console.error("[api/score] reserve", error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const res = r as { ok: boolean; code?: string; job_id?: string };
  if (!res.ok) return NextResponse.json(res, { status: res.code === "no_quota" ? 402 : 409 });
  try {
    await startJob({ id: res.job_id as string, audioKey, title, lyrics, options });
  } catch (e) {
    console.error("[api/score] start", (e as Error).message);
    // 악보 서버로 넘기지 못했으면 실패로 되돌려 횟수를 돌려준다
    await s.rpc("score_finish", { p_job: res.job_id, p_ok: false, p_result: null, p_error: "server" });
    return NextResponse.json({ code: "server" }, { status: 502 });
  }
  return NextResponse.json(res);
}
