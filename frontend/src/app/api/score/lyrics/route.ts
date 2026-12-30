/**
 * /api/score/lyrics — 「전체 가사 가져오기」 (전곡 AI 받아쓰기 + 문맥 교정)
 *   POST { trackId }  : 내가 올린 곡 확인 → 음원 서명 주소 → Modal kaimusic-score `lyrics_import`(op=submit) → { job_id }
 *   GET  ?job=<id>&track=<id> : 진행/결과 조회(op=result). 끝나면 Claude/OpenAI 로 받아쓰기 문맥 교정을 한 번 돌려
 *                              { ok:true, pending:false, text, lines:[{start,end,text}], proof:{applied,provider,label,changed} } 를 준다.
 * 교정에 실패(키 없음·검증 탈락)하면 받아쓰기 원본을 그대로 주고 proof.applied=false 로 표시한다(교정본으로 속이지 않는다).
 * 악보 생성기(ScorePanel)와 완곡 영상(VideoPanel)이 같은 경로를 쓴다.
 */
import { NextResponse } from "next/server";
import { getOwnedAudioKey, getUserId, UUID_RE } from "@/lib/score/score-adapter";
import { lyricsImportResult, signedGetUrl, startLyricsImport } from "@/lib/score/score-server";
import { proofreadAsrLines } from "@/lib/lyrics-proofread";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export interface FullLyricsLine {
  start?: number;
  end?: number;
  text: string;
}

interface StoredProof {
  text: string;
  lines: FullLyricsLine[];
  proof: { applied: boolean; provider: string | null; label: string; changed: boolean };
}

/** 교정 결과는 job_id 로 한 번만 계산해 둔다(웜 인스턴스 메모리 캐시). 다시 열어도 LLM 을 반복 호출하지 않는다. */
const proofCache = new Map<string, StoredProof>();

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  let body: { trackId?: unknown } | null = null;
  try {
    body = JSON.parse(raw) as { trackId?: unknown };
  } catch {
    body = null;
  }
  const trackId = typeof body?.trackId === "string" ? body.trackId : "";
  if (!trackId) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const audioKey = await getOwnedAudioKey(user, trackId);
  if (!audioKey) return NextResponse.json({ code: "not_found" }, { status: 404 });
  try {
    const audioUrl = await signedGetUrl(audioKey, 3600);
    const r = await startLyricsImport(audioUrl, trackId, user);
    if (!r.ok || !r.job_id) {
      console.error("[api/score/lyrics] start", r.error);
      if (r.error === "rate_limited") return NextResponse.json({ code: "rate_limited" }, { status: 429 });
      return NextResponse.json({ code: "server" }, { status: 502 });
    }
    return NextResponse.json({ ok: true, job_id: r.job_id });
  } catch (e) {
    console.error("[api/score/lyrics] start", (e as Error).message);
    return NextResponse.json({ code: "server" }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const url = new URL(req.url);
  const job = url.searchParams.get("job") ?? "";
  const track = url.searchParams.get("track") ?? "";
  if (!/^[0-9a-f]{32}$/.test(job) || !UUID_RE.test(track)) return NextResponse.json({ code: "bad_request" }, { status: 400 });
  const owned = await getOwnedAudioKey(user, track);
  if (!owned) return NextResponse.json({ code: "not_found" }, { status: 404 });

  const r = await lyricsImportResult(job, track, user);
  if (!r.ok) {
    if (r.error === "not_found") return NextResponse.json({ ok: false, code: "not_found" });
    console.error("[api/score/lyrics] poll", r.error);
    return NextResponse.json({ ok: false, code: r.error === "rate_limited" ? "rate_limited" : "server" }, { status: 502 });
  }
  if (r.pending) return NextResponse.json({ ok: true, pending: true, job_id: job });
  const res = r.result;
  if (!res || res.ok !== true) {
    const code = res?.error === "no_lyrics" || res?.error === "no_vocal" ? "no_vocal" : res?.error === "too_long" ? "too_long" : res?.error === "too_short" ? "too_short" : res?.error === "bad_audio" ? "bad_audio" : "server";
    return NextResponse.json({ ok: false, code, ...(res?.message ? { message: String(res.message) } : {}) });
  }
  const inner = res;
  const rawLines: FullLyricsLine[] = (Array.isArray(inner.lines) ? inner.lines : [])
    .map((l) => {
      const o = (l ?? {}) as Record<string, unknown>;
      const text = typeof o.text === "string" ? o.text.replace(/\s+/g, " ").trim() : "";
      const line: FullLyricsLine = { text };
      if (typeof o.start === "number" && Number.isFinite(o.start)) line.start = o.start;
      if (typeof o.end === "number" && Number.isFinite(o.end)) line.end = o.end;
      return line;
    })
    .filter((l) => l.text.length > 0);
  const rawText = String(inner.text ?? rawLines.map((l) => l.text).join("\n")).trim();

  let stored = proofCache.get(job);
  if (!stored) {
    const pr = await proofreadAsrLines(rawLines.map((l) => l.text));
    if (pr.ok && pr.lines.length === rawLines.length) {
      stored = {
        text: pr.lines.join("\n"),
        lines: rawLines.map((l, i) => ({ ...l, text: pr.lines[i] })),
        proof: { applied: true, provider: pr.provider, label: pr.label, changed: pr.changed },
      };
    } else {
      stored = { text: rawText, lines: rawLines, proof: { applied: false, provider: null, label: pr.label, changed: false } };
    }
    if (proofCache.size > 300) proofCache.clear();
    proofCache.set(job, stored);
  }
  return NextResponse.json({
    ok: true,
    pending: false,
    job_id: job,
    text: stored.text,
    lines: stored.lines,
    proof: stored.proof,
    raw_text: rawText,
    method: inner.method ?? "asr",
    engine: inner.engine ?? "sensevoice",
  });
}
