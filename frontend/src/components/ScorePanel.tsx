"use client";
/**
 * 내 방의 곡 카드 안에 붙는 "악보 만들기" 칸.
 * 전 회원 무료, 한 달에 5곡(score_plans.free.monthly_limit 을 서버가 알려준다).
 * 완성되면 사이트 안에서 직접 고치고 저장(ScoreEditor)하거나 PDF·MusicXML을 내려받는다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import ScoreEditor from "./ScoreEditor";
import { SCORE_FILE_LABEL, scoreFetch, type ScoreDetailResponse, type ScoreListResponse, type ScoreQuota } from "@/lib/score/client";
import type { ScoreEdited } from "@/lib/score/client";

type Job = ScoreListResponse["jobs"][number];

export const SCORE_NOTICE = {
  title: "AI가 만드는 악보 초안입니다 · 전 회원 무료 (한 달에 5곡)",
  lines: [
    "음 높이, 박자, 가사 위치, 코드가 조금 틀릴 수 있습니다.",
    "완성된 악보는 이 화면에서 직접 고치고 저장할 수 있습니다(수정·저장은 횟수 차감 없음, 저장은 1시간 20번·하루 40번까지). 인쇄용 PDF와 MuseScore에서 고칠 수 있는 수정용 파일(MusicXML)도 함께 드립니다.",
    "한 달 무료 악보는 5곡이며 매월 1일 0시에 새로 채워집니다. 같은 곡은 처음 만든 뒤 3번까지 횟수 차감 없이 다시 만들 수 있고, 실패한 작업은 횟수에서 빠지지 않습니다.",
    "6분 이하의 곡만 만들 수 있고, 한 번에 한 곡만 만들 수 있습니다.",
  ],
  unsupportedTitle: "아직 지원하지 않는 곡",
  unsupported: ["노래가 없는 연주곡", "랩이 중심인 곡", "6/8박자 곡, 중간에 박자가 바뀌는 곡"],
  unsupportedNote: "이런 곡은 악보가 크게 틀릴 수 있고, 악보가 만들어지면 횟수가 차감됩니다.",
  satb: "혼성 4부는 시험 기능입니다. 알토·테너·베이스는 음원을 받아 적은 것이 아니라 AI가 새로 붙인 편곡이므로, 부르기 전에 꼭 확인하고 고쳐 주세요.",
  credit: "악보 만들기 기능은 Ultimate Vocal Remover(Anjok07, aufr33)의 UVR-MDX-NET 모델과 Alibaba Group FunAudioLLM의 SenseVoice 모델을 사용합니다.",
};

const ERR: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  need_consent: "아래 확인란 두 개에 모두 체크해 주세요.",
  already_running: "지금 만들고 있는 악보가 있습니다. 끝난 뒤 다시 눌러 주세요.",
  not_found: "내가 올린 곡만 악보로 만들 수 있습니다.",
  too_long: "6분 이하의 곡만 가능합니다.",
  too_short: "곡이 너무 짧습니다.",
  too_big: "음원 파일이 너무 큽니다(120MB 이하만 가능).",
  too_many: "하루에 만들 수 있는 횟수(실패 포함 12번)를 넘었습니다. 내일 다시 시도해 주세요.",
  bad_audio: "음원 파일을 읽을 수 없습니다.",
  no_vocal: "노래하는 목소리를 찾지 못했습니다. 연주곡은 아직 지원하지 않습니다.",
  no_beat: "박자를 찾지 못했습니다.",
  bad_lyrics: "가사와 노래가 맞지 않습니다. 실제로 부른 가사를 넣어 주세요.",
  timeout: "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요.",
  server: "악보 서버에 문제가 생겼습니다. 횟수는 차감되지 않았습니다.",
};

function errMsg(code: string | null | undefined, quota: ScoreQuota | null): string {
  if (code === "no_quota") return `이번 달 무료 악보 ${quota?.limit ?? 5}곡을 모두 사용했습니다. 다음 달 1일에 다시 채워집니다.`;
  return ERR[code ?? ""] ?? "잠시 문제가 생겼습니다. 횟수는 차감되지 않았습니다.";
}

export function ScoreNotice() {
  return (
    <aside
      role="note"
      className="rounded-[12px] border px-3 py-2.5 text-[0.78rem] leading-relaxed"
      style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" }}
    >
      <strong>{SCORE_NOTICE.title}</strong>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {SCORE_NOTICE.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="mt-1.5">
        <strong>{SCORE_NOTICE.unsupportedTitle}:</strong> {SCORE_NOTICE.unsupported.join(" / ")}
        <br />
        {SCORE_NOTICE.unsupportedNote}
      </p>
      <p className="mt-1.5 text-[0.68rem] text-muted">{SCORE_NOTICE.credit}</p>
    </aside>
  );
}

export default function ScorePanel({
  trackId,
  title,
  lyrics: initialLyrics = "",
  autoOpen = false,
}: {
  trackId: string;
  title: string;
  lyrics?: string;
  /** 홈의 '무료 악보 생성' 딥링크(/room?score=1)로 들어오면 패널을 바로 연다 */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [quota, setQuota] = useState<ScoreQuota | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [lyrics, setLyrics] = useState(initialLyrics);
  const [feel, setFeel] = useState("");
  const [satb, setSatb] = useState(false);
  const [ok1, setOk1] = useState(false);
  const [ok2, setOk2] = useState(false);
  const [running, setRunning] = useState(false);
  const editorDirty = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [editor, setEditor] = useState<{ jobId: string; detail: ScoreDetailResponse } | null>(null);
  const [loadingJob, setLoadingJob] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await scoreFetch<ScoreListResponse>(`/api/score?track=${encodeURIComponent(trackId)}`);
    if (r.ok && r.data) {
      setQuota(r.data.quota);
      setJobs(r.data.jobs ?? []);
      setRunning(Boolean(r.data.running));
    }
  }, [trackId]);

  const mine = jobs; // 서버가 이 곡의 작업만 준다
  const onDirty = useCallback((d: boolean) => {
    editorDirty.current = d;
  }, []);
  const leaveEditor = () => {
    if (editorDirty.current && !window.confirm("저장하지 않은 악보 변경이 있습니다. 버리고 나갈까요?")) return false;
    editorDirty.current = false;
    setEditor(null);
    return true;
  };

  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!open || !running) return;
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [open, running, load]);

  async function submit() {
    setBusy(true);
    setErr("");
    const r = await scoreFetch<{ ok?: boolean; code?: string }>("/api/score", {
      method: "POST",
      body: JSON.stringify({ trackId, title, lyrics, feel, satb, consent: ok1 && ok2 }),
    });
    if (!r.ok) setErr(errMsg(r.data?.code, quota));
    await load();
    setBusy(false);
  }

  async function openEditor(jobId: string) {
    if (editor?.jobId === jobId || !leaveEditor()) return;
    setLoadingJob(jobId);
    setErr("");
    const r = await scoreFetch<ScoreDetailResponse>(`/api/score/${jobId}`);
    if (!r.ok || !r.data) setErr(errMsg(r.data ? "server" : "server", quota));
    else setEditor({ jobId, detail: r.data });
    setLoadingJob(null);
  }

  function onEditorChanged(files: Record<string, string>, edited: ScoreEdited | null) {
    setJobs((prev) => prev.map((j) => (j.id === editor?.jobId ? { ...j, files, edited } : j)));
  }

  if (!open) {
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-surface2 px-2.5 py-2">
        <span className="text-[0.78rem] font-extrabold">
          🎼 악보 만들기 <span className="text-[0.66rem] font-semibold text-muted">무료 · 월 {quota?.limit ?? 5}곡 · 사이트에서 직접 고쳐 저장</span>
          {quota && mine.some((j) => j.status === "done") ? <span className="ml-1 text-[0.66rem] font-bold text-primary">· 만든 악보 있음</span> : null}
        </span>
        <button type="button" className="btn-sub shrink-0 px-2.5 py-1 text-[0.74rem]" onClick={() => setOpen(true)} data-score-open>
          악보 만들기
        </button>
      </div>
    );
  }

  return (
    <section className="mt-2 grid gap-2 rounded-[12px] border border-line bg-surface2 p-2.5" data-score-panel data-score-auto={autoOpen ? "1" : undefined}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[0.86rem] font-extrabold">🎼 악보 만들기</h3>
        <button type="button" className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => leaveEditor() && setOpen(false)}>
          접기
        </button>
      </div>
      <ScoreNotice />

      {quota ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.76rem]">
          <span>
            이번 달 무료 악보 <b>{quota.limit}곡</b> 중 <b>{quota.used}곡</b> 사용 · 남은 <b className={quota.left > 0 ? "text-primary" : "text-danger"}>{quota.left}곡</b>
            {quota.resets_at
              ? ` · ${new Date(quota.resets_at).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" })} 0시에 다시 채워집니다`
              : ""}
          </span>
          <span className="text-[0.68rem] text-muted">수정·저장은 횟수 차감 없음</span>
        </div>
      ) : null}

      <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
        실제로 부른 가사 <span className="font-normal text-muted">(수노 가사를 그대로 붙여 넣으세요. 비워 두면 AI가 듣고 적습니다)</span>
        <textarea className="field" value={lyrics} onChange={(e) => setLyrics(e.target.value)} rows={6} maxLength={8000} placeholder="가사를 붙여 넣으세요" />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[0.78rem] font-semibold">
          곡의 빠르기
          <select className="score-ctl text-[0.76rem]" value={feel} onChange={(e) => setFeel(e.target.value)}>
            <option value="">자동</option>
            <option value="slow">느린 곡 (발라드)</option>
            <option value="fast">보통·빠른 곡</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[0.78rem] font-semibold">
          <input type="checkbox" checked={satb} onChange={(e) => setSatb(e.target.checked)} /> 혼성 4부 편곡도 받기 <b className="text-gold">(시험 기능)</b>
        </label>
      </div>
      {satb ? (
        <p role="note" className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem] leading-relaxed text-muted">
          {SCORE_NOTICE.satb}
        </p>
      ) : null}

      <label className="flex items-start gap-1.5 text-[0.76rem]">
        <input type="checkbox" className="mt-0.5" checked={ok1} onChange={(e) => setOk1(e.target.checked)} /> 내가 권리를 가진 곡입니다.
      </label>
      <label className="flex items-start gap-1.5 text-[0.76rem]">
        <input type="checkbox" className="mt-0.5" checked={ok2} onChange={(e) => setOk2(e.target.checked)} /> 조금 틀릴 수 있는 초안이며, 완성된 뒤 직접 고쳐 저장할 수 있다는 점과 지원하지 않는 곡 안내를 읽었습니다.
      </label>

      <button type="button" className="btn w-full sm:w-auto" onClick={() => void submit()} disabled={busy || running || !ok1 || !ok2} data-score-submit>
        {running ? "악보 만드는 중… (보통 2~6분 걸립니다)" : busy ? "접수 중…" : "악보 만들기"}
      </button>
      {err ? (
        <p role="alert" className="rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-danger">
          {err}
        </p>
      ) : null}

      {mine.length > 0 ? (
        <div className="grid gap-1.5">
          <div className="text-[0.76rem] font-extrabold">이 곡의 악보 ({mine.length})</div>
          {mine.map((j) => (
            <article key={j.id} className="rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[0.76rem]" data-score-job={j.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>{j.title}</strong>
                <span className="text-[0.68rem] text-muted">
                  {new Date(j.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" })}
                </span>
                {j.status === "queued" ? <span className="font-bold text-primary">만드는 중…</span> : null}
                {j.status === "failed" ? <span className="font-bold text-danger">{errMsg(j.error_code, quota)}</span> : null}
                {j.status === "done" ? (
                  <span className="font-bold text-good">
                    완성{j.charged ? "" : " (재생성 · 횟수 차감 없음)"}
                    {j.edited ? ` · 수정본 ${j.edited.revised}회차` : ""}
                  </span>
                ) : null}
              </div>
              {j.status === "done" ? (
                <>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {Object.entries(j.files).map(([k, u]) => (
                      <a key={k} href={u} className="btn-sub px-2 py-1 text-[0.72rem]" target="_blank" rel="noreferrer">
                        ⬇ {SCORE_FILE_LABEL[k] ?? k}
                      </a>
                    ))}
                    {j.has_score ? (
                      <button
                        type="button"
                        className="btn-sub px-2 py-1 text-[0.72rem]"
                        onClick={() => void openEditor(j.id)}
                        disabled={loadingJob === j.id}
                        data-score-edit={j.id}
                      >
                        {loadingJob === j.id ? "불러오는 중…" : editor?.jobId === j.id ? "✏️ 편집기 열림" : "✏️ 악보 고치기"}
                      </button>
                    ) : null}
                  </div>
                  {j.warnings.length > 0 ? <p className="mt-1 text-[0.7rem] text-gold">확인할 점: {j.warnings.join(" ")}</p> : null}
                </>
              ) : null}
              {editor?.jobId === j.id ? (
                <ScoreEditor jobId={j.id} initial={editor.detail} onClose={() => setEditor(null)} onChanged={onEditorChanged} onDirty={onDirty} />
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
