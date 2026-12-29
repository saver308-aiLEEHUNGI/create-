import { NextResponse } from "next/server";
import { db } from "./score-server";
import { UUID_RE } from "./score-adapter";
import type { ScoreJson } from "./score-model";

export interface ScoreJobRow {
  id: string;
  user_id: string;
  track_key: string;
  title: string;
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  result: {
    warnings?: string[];
    files?: string[];
    score_json?: ScoreJson;
    seconds?: number;
    bpm?: number;
    beats?: number;
    key?: string;
    style_mode?: string;
    verify?: { offset: number; u: number; total_sec?: number } | null;
  } | null;
  created_at: string;
  finished_at: string | null;
}

/** 악보 작업 1건을 불러오고 소유자를 확인한다. 남의 작업이면 403, 없으면 404. */
export async function loadOwnedJob(userId: string, jobId: string): Promise<{ job: ScoreJobRow } | { response: NextResponse }> {
  if (!UUID_RE.test(jobId)) return { response: NextResponse.json({ code: "not_found" }, { status: 404 }) };
  const { data, error } = await db()
    .from("score_jobs")
    .select("id,user_id,track_key,title,status,error_code,charged,result,created_at,finished_at")
    .eq("id", jobId)
    .maybeSingle();
  if (error) {
    console.error("[score/job] load", error.message);
    return { response: NextResponse.json({ code: "server" }, { status: 500 }) };
  }
  if (!data) return { response: NextResponse.json({ code: "not_found" }, { status: 404 }) };
  const job = data as unknown as ScoreJobRow;
  if (job.user_id !== userId) return { response: NextResponse.json({ code: "forbidden" }, { status: 403 }) };
  return { job };
}

/** 작업 결과에 저장된 원본 초안(편집 전) score_json */
export function draftOf(job: ScoreJobRow): ScoreJson | null {
  const s = job.result?.score_json;
  if (!s || typeof s !== "object" || !Array.isArray(s.bars) || s.bars.length === 0) return null;
  return s;
}

export function resultFiles(job: ScoreJobRow): string[] {
  return Array.isArray(job.result?.files) ? job.result.files : [];
}
