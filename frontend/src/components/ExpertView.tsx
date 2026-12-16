"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Empty, SectionTitle, SliderRow, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import Link from "next/link";

interface QueueItem {
  songId: string;
  title: string;
  genre: string;
  blindScore: number | null;
  topPct: number | null;
  aiScore: number | null;
  artist?: string;
  audioUrl?: string | null;
  dueAt: string | null;
}

interface QueueResponse {
  queue: QueueItem[];
  role: string;
  monthlyCap: number;
  demo: boolean;
}

const CRITERIA = [
  { key: "mix", label: "믹스·마스터링 완성도", hint: "밸런스·음압·공간" },
  { key: "musicality", label: "음악성", hint: "멜로디·화성·구성" },
  { key: "originality", label: "독창성", hint: "차별화·참신함" },
  { key: "market", label: "시장 적합성", hint: "매장·스트리밍 적합도" },
] as const;

export function ExpertView() {
  const { user, openLogin } = useSession();
  const [data, setData] = useState<QueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({ mix: 7, musicality: 7, originality: 7, market: 7 });
  const [recommendation, setRecommendation] = useState<"PREMIUM" | "SELECTED" | "REWORK">("SELECTED");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    apiFetch<QueueResponse>("/api/expert/reviews")
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user]);

  const submit = async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ ok: boolean; expertScore?: number }>("/api/expert/reviews", {
        method: "POST",
        body: JSON.stringify({ songId: selected.songId, scores, recommendation, comment: comment || undefined }),
      });
      setMessage(`심사 제출 완료${res.expertScore ? ` · 환산 ${res.expertScore}점` : ""}. 3인이 모이면 등급이 확정됩니다.`);
      setData((prev) => (prev ? { ...prev, queue: prev.queue.filter((q) => q.songId !== selected.songId) } : prev));
      setSelected(null);
      setComment("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <Card>
        <SectionTitle title="🎓 전문가 콘솔" />
        <p className="mt-2 text-[0.82rem] leading-relaxed text-muted">
          전문가 심사위원 계정으로 로그인하면 3차 정밀 심사 배정 곡과 채점 화면이 열립니다.
        </p>
        <button type="button" className="btn mt-2" onClick={openLogin}>
          로그인
        </button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="🎓 전문가 콘솔 · 3차 정밀 심사" right={data?.demo ? "체험 데이터" : `월 상한 ${data?.monthlyCap ?? 300}곡`} />
        <p className="mt-1 text-[0.76rem] leading-relaxed text-muted">
          AI 1·2차와 블라인드를 통과한 상위 5~10% 후보곡을 곡당 무작위 3인 교차 배정합니다. 항목별 1~10점 →
          믹스 30% · 음악성 30% · 독창성 20% · 시장성 20% 가중 합산으로 환산합니다.
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href="/room" className="btn-sub">
            내 방
          </Link>
          <Link href="/studio" className="btn-sub">
            스튜디오
          </Link>
          {user.role === "admin" ? (
            <Link href="/admin" className="btn-sub">
              관리자 결산
            </Link>
          ) : null}
        </div>
      </Card>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="good">{message}</Alert> : null}

      <Card>
        <SectionTitle title="📋 배정된 심사 곡" right={data ? `${data.queue.length}건` : ""} />
        {loading ? (
          <div className="py-4">
            <Spinner />
          </div>
        ) : !data || data.queue.length === 0 ? (
          <div className="py-2">
            <Empty>현재 배정된 심사 곡이 없습니다.</Empty>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {data.queue.map((item) => (
              <button
                key={item.songId}
                type="button"
                onClick={() => setSelected(item)}
                className={`rounded-[9px] border px-2.5 py-2 text-left ${
                  selected?.songId === item.songId ? "border-primary bg-primary-soft" : "border-line bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <b className="truncate text-[0.82rem]">{item.title}</b>
                  <Tag tone="sel">3차</Tag>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-[0.68rem] text-muted">
                  <span>{item.genre}</span>
                  <span>AI {item.aiScore ?? "-"}</span>
                  <span>블라인드 {item.blindScore ?? "-"}</span>
                  <span>상위 {item.topPct !== null ? `${item.topPct}%` : "-"}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      {selected ? (
        <Card>
          <SectionTitle title={`✍️ 심사: ${selected.title}`} right="항목별 1~10점" />
          {selected.audioUrl ? (
            <audio controls src={selected.audioUrl} className="mt-2 w-full" />
          ) : (
            <p className="mt-2 text-[0.72rem] text-muted">체험 모드에서는 원본 스트리밍 대신 채점 화면만 확인합니다.</p>
          )}
          <div className="mt-2 flex flex-col gap-2.5">
            {CRITERIA.map((c) => (
              <SliderRow
                key={c.key}
                label={c.label}
                hint={c.hint}
                value={scores[c.key]}
                min={1}
                max={10}
                step={1}
                defaultValue={7}
                onChange={(v) => setScores((prev) => ({ ...prev, [c.key]: v }))}
                format={(v) => `${v} / 10`}
              />
            ))}
            <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
              등급 추천
              <select className="field" value={recommendation} onChange={(e) => setRecommendation(e.target.value as typeof recommendation)}>
                <option value="PREMIUM">PREMIUM (전문가·시장 적합)</option>
                <option value="SELECTED">SELECTED (차트 반영)</option>
                <option value="REWORK">REWORK (보완 권장)</option>
              </select>
            </label>
            <textarea
              className="field min-h-[80px]"
              placeholder="정밀 심사 의견 (창작자에게 전달됩니다)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={2000}
            />
            <div className="flex gap-1.5">
              <button type="button" className="btn flex-1" disabled={busy} onClick={() => void submit()}>
                {busy ? "제출 중…" : "심사 제출"}
              </button>
              <button type="button" className="btn-sub" onClick={() => setSelected(null)}>
                취소
              </button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
