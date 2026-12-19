"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { AdminCsPanel } from "@/components/AdminCsPanel";
import { Alert, Card, Kpi, SectionTitle, Spinner } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";

interface Summary {
  month: string;
  revenue: { membershipKrw?: number; storeBgmKrw?: number; studioPointKrw?: number; totalKrw: number; bySource?: Record<string, number> };
  settlements: { pendingCount?: number; pendingGrossKrw: number; withholdingKrw: number; paidNetKrw: number; carriedOverKrw: number };
  review: { blindInProgress: number; expertQueue: number; premiumThisMonth: number; selectedThisMonth: number };
  subscriptions: Record<string, number>;
  alerts: { level: string; text: string }[];
  generatedAt: string;
  demo: boolean;
}

const SOURCE_LABEL: Record<string, string> = {
  bgm: "매장 BGM",
  license: "기업·유튜버 라이선스",
  buyout: "독점 Buyout",
  cm_song: "맞춤 CM송",
  youtube: "공식 유튜브·음원 채널",
  mastering: "비회원 마스터링·공증",
  other: "기타",
};

const won = (v: number) => `${v.toLocaleString("ko-KR")}원`;

export function AdminView() {
  const { user, openLogin } = useSession();
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"summary" | "cs">("summary");

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    apiFetch<Summary>("/api/admin/summary")
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [user]);

  if (!user) {
    return (
      <Card>
        <SectionTitle title="🧾 관리자" />
        <p className="mt-2 text-[0.82rem] text-muted">관리자 계정으로 로그인하면 일·주·월 결산과 정산 현황이 열립니다.</p>
        <button type="button" className="btn mt-2" onClick={openLogin}>
          로그인
        </button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1.5">
        <button
          type="button"
          className={`seg-tab ${tab === "summary" ? "active" : ""}`}
          onClick={() => setTab("summary")}
        >
          🧾 관리자 결산
        </button>
        <button type="button" className={`seg-tab ${tab === "cs" ? "active" : ""}`} onClick={() => setTab("cs")}>
          💬 CS · 정책의견 관리
        </button>
      </div>

      {tab === "cs" ? (
        <AdminCsPanel />
      ) : (
        <>
      <Card>
        <SectionTitle title="🧾 관리자 결산" right={data ? `${data.month} · ${new Date(data.generatedAt).toLocaleString("ko-KR")}` : ""} />
        <p className="mt-1 text-[0.74rem] leading-relaxed text-muted">
          일간(익일 09:00) · 주간(월 09:00) · 월말 결산을 AI가 요약합니다. 개인 정산은 3.3% 원천징수 후 익월 10일 지급, 최소
          정산액 미달 시 자동 이월입니다.
        </p>
      </Card>

      {loading ? (
        <Card>
          <Spinner label="결산 데이터를 불러오는 중" />
        </Card>
      ) : error ? (
        <Card>
          <Alert tone="error">{error}</Alert>
        </Card>
      ) : !data ? null : (
        <>
          {data.alerts.length > 0 ? (
            <Card>
              <SectionTitle title="⚠️ 확인 필요" />
              <div className="mt-2 flex flex-col gap-1.5">
                {data.alerts.map((a, i) => (
                  <Alert key={i} tone={a.level === "warn" ? "warn" : "info"}>
                    {a.text}
                  </Alert>
                ))}
              </div>
            </Card>
          ) : null}

          <Card>
            <SectionTitle title="💰 이번 달 매출" right={data.demo ? "체험 데이터" : ""} />
            <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              <Kpi label="총 매출" value={won(data.revenue.totalKrw)} />
              <Kpi label="회비" value={won(data.revenue.membershipKrw ?? data.revenue.bySource?.membership ?? 0)} />
              <Kpi label="매장 BGM" value={won(data.revenue.storeBgmKrw ?? data.revenue.bySource?.bgm ?? 0)} />
              <Kpi label="스튜디오 포인트" value={won(data.revenue.studioPointKrw ?? 0)} />
            </div>
            {data.revenue.bySource ? (
              <div className="mt-2 overflow-hidden rounded-[9px] border border-line">
                <table className="w-full text-[0.74rem]">
                  <thead className="bg-surface2 text-muted">
                    <tr>
                      <th className="px-2 py-1.5 text-left">수익원</th>
                      <th className="px-2 py-1.5 text-right">이번 달</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.revenue.bySource).map(([src, amount]) => (
                      <tr key={src} className="border-t border-line">
                        <td className="px-2 py-1.5">{SOURCE_LABEL[src] ?? src}</td>
                        <td className="px-2 py-1.5 text-right font-mono">{won(amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Card>

          <Card>
            <SectionTitle title="🧾 정산 · 원천징수" />
            <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              <Kpi label="정산 대기" value={won(data.settlements.pendingGrossKrw)} />
              <Kpi label="3.3% 원천징수" value={won(data.settlements.withholdingKrw)} />
              <Kpi label="지급 완료(순액)" value={won(data.settlements.paidNetKrw)} />
              <Kpi label="이월" value={won(data.settlements.carriedOverKrw)} />
            </div>
            <p className="mt-1.5 text-[0.7rem] text-muted">
              창작자 배분: 매장 BGM 55% · 라이선스 원곡자 55% · Buyout 70% · CM송 50~60% · 공식 채널 60% · 비회원 마스터링 100%
            </p>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            <Card>
              <SectionTitle title="🎧 심사 적체" />
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <Kpi label="2차 블라인드 진행" value={`${data.review.blindInProgress}곡`} />
                <Kpi label="3차 전문가 대기" value={`${data.review.expertQueue}곡`} />
                <Kpi label="이번 달 PREMIUM" value={`${data.review.premiumThisMonth}곡`} />
                <Kpi label="이번 달 SELECTED" value={`${data.review.selectedThisMonth}곡`} />
              </div>
            </Card>
            <Card>
              <SectionTitle title="👥 구독 현황" />
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {Object.entries(data.subscriptions).map(([plan, count]) => (
                  <Kpi key={plan} label={plan} value={`${count.toLocaleString()}명`} />
                ))}
              </div>
            </Card>
            <Card>
              <SectionTitle title="📊 유료 전환 의향 설문" right="2회 사용 후 1회" />
              <p className="mt-2 text-[0.78rem] leading-relaxed text-muted">
                회원이 2회 사용을 마치고 3번째 업로드에 들어갈 때 찬반·이유를 한 번 묻습니다. 응답은 즉시 집계됩니다.
              </p>
              <Link className="btn-sub mt-2 inline-block" href="/survey-stats">
                찬반·이유 집계 보기 →
              </Link>
            </Card>
          </div>
        </>
      )}
        </>
      )}
    </div>
  );
}
