"use client";

import { useEffect, useState } from "react";
import { Card, Empty, SectionTitle, Spinner, Tag } from "@/components/ui";
import { useSession } from "@/components/SessionProvider";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { GENRES, type ChartItem, type ChartResponse } from "@/lib/types";

const PERIODS = [
  { id: "daily", label: "일간" },
  { id: "weekly", label: "주간" },
  { id: "monthly", label: "월간" },
] as const;

export function ChartView() {
  const { user } = useSession();
  const [scope, setScope] = useState<"public" | "expert">("public");
  const [genre, setGenre] = useState("all");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("weekly");
  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<ChartItem[]>([]);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [artist, setArtist] = useState<string | null>(null);

  const limit = expanded ? 300 : scope === "public" ? 50 : 30;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    apiFetch<ChartResponse>(`/api/chart?scope=${scope}&genre=${encodeURIComponent(genre)}&period=${period}&limit=${limit}`)
      .then((res) => {
        if (!alive) return;
        setItems(res.items);
        setDemo(res.demo);
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [scope, genre, period, limit, user?.id]);

  const artistItems = artist ? items.filter((t) => t.artist === artist) : [];

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle
          title="📊 공정차트"
          right={demo ? "체험 데이터" : `유효 재생 + 완주율 + 블라인드 반영 · ${items.length}곡`}
        />
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={`seg-tab ${scope === "public" ? "active" : ""}`} onClick={() => setScope("public")}>
            📊 일반 대중 차트 (50·30)
          </button>
          <button type="button" className={`seg-tab ${scope === "expert" ? "active" : ""}`} onClick={() => setScope("expert")}>
            🏆 전문가 차트 (30·20)
          </button>
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-bold ${
                period === p.id ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mt-1.5 flex flex-wrap gap-1">
          <button
            type="button"
            className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
              genre === "all" ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
            }`}
            onClick={() => setGenre("all")}
          >
            전체
          </button>
          {GENRES.map((g) => (
            <button
              key={g}
              type="button"
              className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
                genre === g ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
              onClick={() => setGenre(g)}
            >
              {g}
            </button>
          ))}
        </div>

        <p className="mt-2 text-[0.72rem] leading-relaxed text-muted">
          {scope === "public"
            ? "유효 재생 + 완주율 + 블라인드 평가단 점수가 반영된 일반 차트(전체 TOP 50 · 장르별 TOP 30)입니다."
            : "3차 전문가 심사를 통과한 곡만 오르는 전문가 차트(통합 TOP 30 · 장르별 TOP 20)입니다."}
        </p>
      </Card>

      <Card>
        {loading ? (
          <div className="py-6">
            <Spinner label="차트를 불러오는 중" />
          </div>
        ) : error ? (
          <p className="py-4 text-[0.82rem] text-muted">{error}</p>
        ) : items.length === 0 ? (
          <Empty>이 조건의 차트 곡이 아직 없습니다.</Empty>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item) => (
              <div
                key={item.songId}
                className={`flex items-center gap-2 rounded-[10px] border bg-surface2 px-2.5 py-2 ${
                  item.isMine ? "border-primary" : "border-line"
                }`}
              >
                <b
                  className={`w-7 shrink-0 text-center font-mono text-[0.9rem] ${
                    item.rank <= 3 ? "text-gold" : item.rank <= 10 ? "text-primary" : "text-muted"
                  }`}
                >
                  {item.rank}
                </b>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[0.84rem] font-bold">{item.title}</span>
                    <Tag tone={item.grade === "PREMIUM" ? "prem" : item.grade === "BGM" ? "bgm" : "sel"}>
                      {item.grade === "PREMIUM" ? "PREMIUM" : item.grade === "BGM" ? "매장BGM" : "SELECTED"}
                    </Tag>
                    {item.genreRank !== null ? (
                      <Tag tone="rank">
                        {item.genre} {item.genreRank}위
                      </Tag>
                    ) : null}
                    {item.isMine ? <Tag tone="mine">내 곡</Tag> : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.7rem] text-muted">
                    <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setArtist(item.artist)}>
                      🎤 {item.artist}
                    </button>
                    <span>{item.genre}</span>
                    <span>▶ {item.playCount.toLocaleString()}</span>
                    {item.completeRate !== null ? <span>완주 {item.completeRate}%</span> : null}
                    <span className="font-mono">
                      AI {item.aiScore ?? "-"} · 블라인드 {item.blindScore ?? "-"} · 전문가 {item.expertScore ?? "-"}
                    </span>
                  </div>
                </div>
                <span className="hidden font-mono text-[0.76rem] font-bold text-primary sm:inline">{item.chartScore.toFixed(1)}</span>
              </div>
            ))}
          </div>
        )}

        {scope === "public" && !loading && items.length > 0 ? (
          <button type="button" className="btn-sub mt-2 w-full" onClick={() => setExpanded((v) => !v)}>
            {expanded ? "▲ TOP 50만 보기" : "📜 전체 업로드 순위 더보기 (51 ~ 300위)"}
          </button>
        ) : null}
      </Card>

      {artist ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
          <div className="card max-h-[80dvh] w-full max-w-[420px] overflow-y-auto">
            <div className="flex items-center justify-between">
              <b className="text-[0.92rem]">🎤 {artist} 곡 목록</b>
              <button type="button" className="btn-sub px-2 py-0.5 text-[0.72rem]" onClick={() => setArtist(null)}>
                ✕
              </button>
            </div>
            <p className="mt-1 text-[0.72rem] text-muted">심사 완료 공개 곡 · 순위 및 바로 듣기</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {artistItems.length === 0 ? (
                <Empty>현재 불러온 차트 범위에 이 아티스트의 곡이 없습니다.</Empty>
              ) : (
                artistItems.map((item) => (
                  <div key={item.songId} className="flex items-center gap-2 rounded-[9px] border border-line px-2.5 py-2">
                    <b className="w-7 text-center font-mono text-[0.82rem] text-primary">{item.rank}</b>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[0.8rem] font-bold">{item.title}</div>
                      <div className="text-[0.68rem] text-muted">
                        {item.genre}
                        {item.genreRank !== null ? ` ${item.genreRank}위` : ""} · {item.chartScore.toFixed(1)}점
                        {item.isMine ? " · 내 곡" : ""}
                      </div>
                    </div>
                    {item.youtubeUrl ? (
                      <a className="btn-sub px-2 py-0.5 text-[0.7rem]" href={item.youtubeUrl} target="_blank" rel="noreferrer">
                        ▶ 듣기
                      </a>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
