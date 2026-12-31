/**
 * /api/score — 악보 만들기 (전 회원 무료 · 월 5곡)
 *   GET  : 남은 횟수(quota) + 내 최근 악보 작업 20건(결과 파일 다운로드 링크 포함). ?track=곡번호 를 주면 그 곡의 작업만
 *   POST : 새 악보 작업 접수 (서버 RPC score_reserve 로만 횟수를 차감한다)
 * 로그인 확인은 Authorization: Bearer(검증된 Supabase 사용자)만 믿는다.
 */
import { NextResponse } from "next/server";
import { getOwnedAudioKey, getUserId } from "@/lib/score/score-adapter";
import { allFilesChecked, db, isOwnStemKey, startJob, streamFilesFor, type StartJobOptions } from "@/lib/score/score-server";
import { KEY_RE, STYLE_MODES, sanitizeTimedLines } from "@/lib/score/lyrics-file";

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
  warnings: string[] | null;
  files: string[] | null;
  score_v: number | null;
  created_at: string;
  finished_at: string | null;
}

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const s = db();
  const track = new URL(req.url).searchParams.get("track");
  // 끝나지 않은 채 30분이 지난 작업을 먼저 정리한다 (안 하면 화면이 '만드는 중' 에 갇힌다)
  const swept = await s.rpc("score_sweep", { p_user: user });
  if (swept.error) console.error("[api/score] sweep", swept.error.message);
  // 악보 본문(score_json)은 크기 때문에 목록에서 읽지 않는다
  let list = s
    .from("score_jobs")
    .select("id,track_key,title,status,error_code,charged,warnings:result->warnings,files:result->files,score_v:result->score_json->v,created_at,finished_at")
    .eq("user_id", user);
  if (track) list = list.eq("track_key", track);
  const [q, j, run] = await Promise.all([
    s.rpc("score_quota", { p_user: user }),
    list.order("created_at", { ascending: false }).limit(20),
    s.from("score_jobs").select("id").eq("user_id", user).eq("status", "queued").limit(1),
  ]);
  if (q.error || j.error || run.error) {
    console.error("[api/score] GET", q.error?.message, j.error?.message, run.error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const rows = (j.data ?? []) as unknown as JobRow[];
  const ids = rows.map((r) => r.id);
  const edits = new Map<string, { revised: number; updated_at: string; file_rev: string | null }>();
  if (ids.length) {
    const e = await s.from("score_edits").select("job_id,revised,updated_at,file_rev").eq("user_id", user).in("job_id", ids);
    if (!e.error) for (const row of (e.data ?? []) as Array<{ job_id: string; revised: number; updated_at: string; file_rev: string | null }>) edits.set(row.job_id, row);
  }
  const jobs = await Promise.all(
    rows.map(async (row) => {
      const rev = edits.get(row.id)?.file_rev;
      const files = row.status === "done" && Array.isArray(row.files) ? (await allFilesChecked(row.id, row.files, row.title, rev)).files : {};
      return {
        id: row.id,
        track_key: row.track_key,
        title: row.title,
        status: row.status,
        error_code: row.error_code,
        charged: row.charged,
        created_at: row.created_at,
        finished_at: row.finished_at,
        warnings: row.warnings ?? [],
        files,
        streamFiles: streamFilesFor(row.id, files),
        has_score: row.status === "done" && row.score_v === 1,
        edited: edits.has(row.id) ? { revised: edits.get(row.id)!.revised, updated_at: edits.get(row.id)!.updated_at } : null,
      };
    }),
  );
  return NextResponse.json({ quota: q.data, jobs, running: (run.data ?? []).length > 0 });
}

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 120_000) return NextResponse.json({ code: "bad_request" }, { status: 400 });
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
  const meter = b.meter === "4/4" || b.meter === "3/4" || b.meter === "6/8" ? (b.meter as string) : undefined;
  const keyVal = typeof b.key === "string" && KEY_RE.test(b.key.trim()) ? b.key.trim() : undefined;
  const styleMode = typeof b.styleMode === "string" && (STYLE_MODES as readonly string[]).includes(b.styleMode) ? (b.styleMode as string) : undefined;
  const lyricsTimed = sanitizeTimedLines(b.lyricsTimed);
  const options: StartJobOptions = {
    satb: b.satb === true,
    duet: b.duet === true,
    ...(b.feel === "slow" || b.feel === "fast" ? { feel: b.feel as string } : {}),
    ...(bpm >= 40 && bpm <= 240 ? { bpm } : {}),
    ...(meter ? { meter } : {}),
    ...(keyVal ? { key: keyVal } : {}),
    ...(styleMode ? { style_mode: styleMode } : {}),
    ...(lyricsTimed.length ? { lyrics_timed: lyricsTimed } : {}),
  };
  let vocalStemKey: string | null = null;
  if (typeof b.vocalStemKey === "string" && b.vocalStemKey) {
    if (!isOwnStemKey(user, b.vocalStemKey)) return NextResponse.json({ code: "bad_stem" }, { status: 400 });
    vocalStemKey = b.vocalStemKey;
  }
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
  if (!res.ok) return NextResponse.json(res, { status: res.code === "no_quota" ? 402 : res.code === "too_many" ? 429 : 409 });
  try {
    await startJob({ id: res.job_id as string, userId: user, audioKey, title, lyrics, options, vocalStemKey });
  } catch (e) {
    console.error("[api/score] start", (e as Error).message);
    // 악보 서버로 넘기지 못했으면 실패로 되돌려 횟수를 돌려준다
    await s.rpc("score_finish", { p_job: res.job_id, p_ok: false, p_result: null, p_error: "server" });
    return NextResponse.json({ code: "server" }, { status: 502 });
  }
  return NextResponse.json(res);
}
