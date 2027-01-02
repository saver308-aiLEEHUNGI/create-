"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Card, Empty, SectionTitle, Spinner, Tag } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { SETTLEMENT_POLICY } from "@/lib/plans";
import { BGM_LEGAL } from "@/lib/bgm-legal";

interface BgmTrack {
  songId: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number | null;
  instrumental: boolean;
  minutes: number | null;
  audioUrl: string | null;
  /** true = 60초 미리듣기만 제공 (비구독자·방문자) */
  previewOnly?: boolean;
}

interface BgmResponse {
  tracks: BgmTrack[];
  plans: { tier: string; label: string; priceKrw: number; note: string }[];
  filters: { industry: string; timeSlot: string; genre: string };
  certification: { title: string; note: string };
  /** 매장 BGM 구독자·관리자만 완곡 발급 */
  fullAccess?: boolean;
  /** 법무 검토 중 — 외부 창작자 곡 공개·송출 중단(운영자 외 빈 목록) */
  legalHold?: boolean;
  legalNotice?: string | null;
  demo: boolean;
}

const INDUSTRIES = [
  { id: "cafe", label: "☕ 카페" },
  { id: "restaurant", label: "🍽️ 식당" },
  { id: "salon", label: "💇 미용실" },
  { id: "gym", label: "🏋️ 헬스" },
  { id: "etc", label: "🏪 기타" },
];

const TIMES = [
  { id: "open", label: "🌅 오픈" },
  { id: "peak", label: "🔥 피크" },
  { id: "close", label: "🌙 마감" },
];

const GENRES = ["all", "경음악·연주곡", "발라드", "K-POP", "CCM", "트로트"];

export function BgmView() {
  const [plan, setPlan] = useState<"store_basic" | "store_pro">("store_basic");
  const [industry, setIndustry] = useState("cafe");
  const [timeSlot, setTimeSlot] = useState("peak");
  const [genre, setGenre] = useState("all");
  /* 업종·시간대 편성은 아직 준비 중 — 눌렀을 때 왜 곡이 그대로인지 그 자리에서 알려 준다 */
  const [filterNotice, setFilterNotice] = useState<string | null>(null);
  const [data, setData] = useState<BgmResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<BgmTrack | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiFetch<BgmResponse>(`/api/bgm/tracks?industry=${industry}&timeSlot=${timeSlot}&genre=${encodeURIComponent(genre)}`)
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [industry, timeSlot, genre]);

  const play = (track: BgmTrack) => {
    // <audio> 는 곡을 고른 뒤에야 화면에 생긴다 — 먼저 그려 놓고 재생해야 첫 번째 누름부터 소리가 난다
    flushSync(() => setCurrent(track));
    if (track.audioUrl && audioRef.current) {
      audioRef.current.src = track.audioUrl;
      void audioRef.current.play().catch(() => undefined);
    }
  };

  const selectedPlan = data?.plans.find((p) => p.tier === plan);

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="☕ 매장 BGM" right={data?.legalHold === false ? (data?.demo ? "체험 데이터" : "운영자 점검") : BGM_LEGAL.badge} />
        <p className="mt-1 text-[0.78rem] leading-snug text-muted">
          {data?.legalHold === false ? `운영자 점검용 — 장르로 골라 틀어 보세요. ${BGM_LEGAL.holdDetail}` : BGM_LEGAL.holdDetail}
        </p>

        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {data?.plans.map((p) => (
            <button
              key={p.tier}
              type="button"
              onClick={() => setPlan(p.tier as "store_basic" | "store_pro")}
              className={`rounded-xl border px-3 py-2 text-left ${
                plan === p.tier ? "border-primary bg-primary-soft" : "border-line bg-surface"
              }`}
            >
              <span className="flex items-baseline justify-between gap-2">
                <b className="text-[0.82rem]">{p.label}</b>
                <span className="shrink-0 text-[0.78rem] font-extrabold text-primary">월 {p.priceKrw.toLocaleString()}원</span>
              </span>
            </button>
          ))}
        </div>
        <details className="mt-1.5 text-[0.68rem] leading-relaxed text-muted">
          <summary className="cursor-pointer font-bold">ℹ️ 요금 · 구독 안내</summary>
          <p className="mt-1">
            {data?.plans.map((p) => `${p.label}: ${p.note}`).join(" / ") || "매장 요금제 안내를 불러오는 중입니다."} (기존 통합징수 업체 월 2.8~2.9만 원 대비 저렴)
          </p>
          <p className="mt-1">
            ※ 유료 결제·구독 기능은 준비 중입니다(현재 결제·청구 없음). 완곡 청취는 매장 BGM 구독자·관리자에게만 제공되고, 그 밖에는 60초 미리듣기만 재생됩니다.
          </p>
        </details>
      </Card>

      <Card>
        <SectionTitle title="장르 · 업종 · 시간대" right="장르는 누르는 즉시 적용 · 업종·시간대는 준비 중" />
        <div className="mt-2 text-[0.68rem] font-bold text-muted">🎵 장르 — 누르면 바로 곡이 바뀌어요</div>
        <div className="mt-1 flex flex-wrap gap-1">
          {GENRES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGenre(g)}
              className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
                genre === g ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
            >
              {g === "all" ? "전체 장르" : g}
            </button>
          ))}
        </div>
        <div className="mt-2.5 text-[0.68rem] font-bold text-muted">🏪 업종 · ⏰ 시간대 <span className="font-semibold">(준비 중 — 지금은 눌러도 곡이 바뀌지 않아요)</span></div>
        <div className="mt-1 flex flex-wrap gap-1 opacity-80">
          {INDUSTRIES.map((i) => (
            <button
              key={i.id}
              type="button"
              aria-disabled="true"
              onClick={() => setFilterNotice("업종·시간대별 곡 편성은 아직 준비 중이에요 — 지금은 위 [🎵 장르]로 골라 주세요.")}
              className="cursor-not-allowed rounded-full border border-line px-2.5 py-0.5 text-[0.72rem] font-bold text-muted"
            >
              {i.label}
            </button>
          ))}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1 opacity-80">
          {TIMES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-disabled="true"
              onClick={() => setFilterNotice("업종·시간대별 곡 편성은 아직 준비 중이에요 — 지금은 위 [🎵 장르]로 골라 주세요.")}
              className="cursor-not-allowed rounded-full border border-line px-2.5 py-0.5 text-[0.72rem] font-bold text-muted"
            >
              {t.label}
            </button>
          ))}
        </div>
        {filterNotice ? (
          <p className="mt-1.5 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 text-[0.7rem] font-semibold leading-relaxed" data-bgm-filter-notice role="status">
            {filterNotice}
          </p>
        ) : null}
      </Card>

      <Card>
        <SectionTitle title="🎵 매장 전용 웹 플레이어" right={current ? `재생: ${current.title}` : "아래에서 곡을 선택"} />
        <div className="mt-2 rounded-[10px] border border-line bg-surface2 p-2">
          {current ? (
            <div className="flex flex-col gap-1.5">
              <b className="text-[0.84rem]">{current.title}</b>
              <span className="text-[0.7rem] text-muted">
                {current.artist} · {current.genre} · {current.instrumental ? "연주곡" : "보컬곡"}
                {current.bpm ? ` · ${current.bpm} BPM` : ""}
              </span>
              {current.audioUrl ? (
                <>
                  {current.previewOnly ? (
                    <span className="text-[0.68rem] font-semibold text-amber-700 dark:text-amber-300">
                      🔒 60초 미리듣기 — 완곡은 매장 BGM 구독(준비 중) 후 제공됩니다.
                    </span>
                  ) : null}
                  <audio ref={audioRef} controls className="w-full" />
                </>
              ) : (
                <span className="text-[0.72rem] text-muted">체험 모드: 실제 스트리밍 URL 은 R2 연결 후 제공됩니다.</span>
              )}
            </div>
          ) : (
            <span className="text-[0.76rem] text-muted">플레이리스트에서 곡을 누르면 여기에서 재생됩니다.</span>
          )}
        </div>

        {data?.legalHold ? (
          <div className="mt-2 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/10 px-2.5 py-2 text-[0.74rem] font-semibold leading-relaxed" data-bgm-legal-hold role="status">
            ⚖️ {data.legalNotice ?? BGM_LEGAL.holdNotice}
          </div>
        ) : loading ? (
          <div className="py-4">
            <Spinner label="플레이리스트를 불러오는 중" />
          </div>
        ) : error ? (
          <p className="py-3 text-[0.8rem] text-muted">{error}</p>
        ) : !data || data.tracks.length === 0 ? (
          <div className="py-3">
            <Empty>이 조건에 편성된 곡이 없습니다.</Empty>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {data.tracks.map((track, idx) => (
              <button
                key={track.songId}
                type="button"
                onClick={() => play(track)}
                className="flex items-center gap-2 rounded-[9px] border border-line bg-surface px-2.5 py-2 text-left hover:border-primary"
              >
                <span className="w-5 text-center font-mono text-[0.74rem] text-muted">{idx + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.8rem] font-bold">{track.title}</div>
                  <div className="truncate text-[0.68rem] text-muted">
                    {track.artist} · {track.genre}
                    {track.minutes ? ` · ${track.minutes}분` : ""}
                  </div>
                </div>
                <Tag tone={track.instrumental ? "bgm" : "sel"}>{track.instrumental ? "연주" : "보컬"}</Tag>
                <span className="text-[0.8rem] text-primary">▶</span>
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <SectionTitle title="📄 상업 이용 확인서" right={selectedPlan ? selectedPlan.label : ""} />
        <p className="mt-1.5 rounded-lg border border-dashed border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 text-[0.7rem] font-semibold leading-relaxed" data-bgm-settlement-status>
          {SETTLEMENT_POLICY.statusText}
        </p>
        <details className="mt-1.5 rounded-[10px] border border-line bg-surface2 px-3 py-2 text-[0.74rem] leading-relaxed">
          <summary className="cursor-pointer font-bold">확인서 내용 미리보기</summary>
          <b className="mt-1.5 block text-good">{data?.certification.title ?? BGM_LEGAL.certificationTitle}</b>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-muted">
            <li>이용 요금제: {selectedPlan ? `${selectedPlan.label} · 월 ${selectedPlan.priceKrw.toLocaleString()}원` : "-"}</li>
            <li>업종 / 시간대: {INDUSTRIES.find((i) => i.id === industry)?.label} / {TIMES.find((t) => t.id === timeSlot)?.label}</li>
            <li>송출 범위: {BGM_LEGAL.scopeText}</li>
            <li>공연권료: {BGM_LEGAL.holdDetail}</li>
            <li>정산 배분: {SETTLEMENT_POLICY.shareText}</li>
            <li>순매출 기준: 실제 결제액에서 부가가치세·PG 결제수수료·환불 등 직접비용만 차감 (운영비 등 기타 비용은 임의 차감하지 않음)</li>
            <li>수익 발생 시점: {SETTLEMENT_POLICY.accrualText}</li>
            <li>지급 기준: {SETTLEMENT_POLICY.cashText} {SETTLEMENT_POLICY.pointText} {SETTLEMENT_POLICY.carryOverText}</li>
          </ul>
          <p className="mt-1.5 text-[0.68rem] text-muted">{data?.certification.note}</p>
        </details>
        <button type="button" className="btn mt-2 w-full" disabled>
          확인서 발급 준비 중
        </button>
      </Card>
    </div>
  );
}
