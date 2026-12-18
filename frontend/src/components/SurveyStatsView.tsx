"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Kpi, SectionTitle, Spinner } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { planLabel } from "@/lib/survey";

interface Summary {
  total: number;
  yesCount: number;
  noCount: number;
  yesPct: number;
  noPct: number;
  reasons: { code: string; label: string; side: "yes" | "no"; count: number; pct: number }[];
  plans: { code: "starter" | "pro"; label: string; count: number; pct: number }[];
  daily: { date: string; yes: number; no: number }[];
  recent: { at: string; willing: boolean; plan_choice: string | null; reasons: string[]; comment: string | null }[];
  generatedAt: string;
  demo: boolean;
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 유료 전환 의향 설문 — 찬반·이유 자동 집계 (관리자·운영 전용) */
export function SurveyStatsView() {
  const { user, openLogin } = useSession();
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    apiFetch<Summary>("/api/survey/summary")
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    load();
  }, [user, load]);

  if (!user) {
    return (
      <Card>
        <SectionTitle title="📊 유료 전환 의향 집계" />
        <p className="mt-2 text-[0.82rem] leading-relaxed text-muted">
          관리자 계정으로 로그인하면 설문 찬반·이유별 자동 집계가 열립니다.
        </p>
        <button type="button" className="btn mt-2" onClick={openLogin}>
          로그인
        </button>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <Card>
        <Spinner label="집계를 불러오는 중" />
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <SectionTitle title="📊 유료 전환 의향 집계" />
        <div className="mt-2">
          <Alert tone="error">{error}</Alert>
        </div>
        <button type="button" className="btn-sub mt-2" onClick={load}>
          다시 시도
        </button>
      </Card>
    );
  }

  if (!data) return null;

  const yesReasons = data.reasons.filter((r) => r.side === "yes");
  const noReasons = data.reasons.filter((r) => r.side === "no");
  const plans = data.plans ?? [];
  const planChosen = plans.reduce((sum, p) => sum + p.count, 0);
  const maxDaily = Math.max(1, ...data.daily.map((d) => d.yes + d.no));

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle
          title="📊 유료 전환 의향 설문 · 자동 집계"
          right={data.generatedAt ? `기준 ${fmtDate(data.generatedAt)}` : ""}
        />
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
          회원이 AI 믹싱·마스터링을 2회 마친 뒤 3번째 업로드·실행에서 한 번만 응답합니다. 응답 즉시 아래 숫자에 반영됩니다.
        </p>

        <div className="mt-3 grid grid-cols-3 gap-1.5">
          <Kpi label="총 응답" value={data.total} sub="회원 1인 1응답" />
          <Kpi label="👍 찬성 (유료 이용 의향)" value={data.yesCount} sub={`${data.yesPct}%`} />
          <Kpi label="👎 반대 (무료일 때만)" value={data.noCount} sub={`${data.noPct}%`} />
        </div>

        {data.total > 0 ? (
          <>
            <div className="mt-3 flex h-4 w-full overflow-hidden rounded-full border border-line">
              <span className="bg-[var(--primary)]" style={{ width: `${data.yesPct}%` }} />
              <span className="bg-[var(--gold)]" style={{ width: `${data.noPct}%` }} />
            </div>
            <div className="mt-1 flex justify-between text-[0.7rem] font-semibold">
              <span className="text-primary">찬성 {data.yesPct}%</span>
              <span className="text-gold">반대 {data.noPct}%</span>
            </div>
          </>
        ) : (
          <div className="mt-3">
            <Alert tone="info">아직 응답이 없습니다. 회원이 3번째 업로드에 들어가면 이곳에 바로 집계됩니다.</Alert>
          </div>
        )}

        <button type="button" className="btn-sub mt-3 w-full justify-center" onClick={load} disabled={loading}>
          {loading ? "새로고침 중…" : "🔄 지금 새로고침"}
        </button>
      </Card>

      {[
        { title: "👍 찬성 이유 (복수 선택)", rows: yesReasons, cls: "bg-[var(--primary)]" },
        { title: "👎 반대 이유 (복수 선택)", rows: noReasons, cls: "bg-[var(--gold)]" },
      ].map((group) => (
        <Card key={group.title}>
          <SectionTitle title={group.title} right={`응답 ${data.total}명 기준`} />
          <div className="mt-2 flex flex-col gap-2">
            {group.rows.map((r) => (
              <div key={r.code} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2 text-[0.78rem]">
                  <span className="leading-snug">{r.label}</span>
                  <b className="whitespace-nowrap font-mono text-[0.76rem]">
                    {r.count}건 · {r.pct}%
                  </b>
                </div>
                <div className="meter">
                  <span style={{ width: `${Math.min(100, r.pct)}%`, background: group.cls.includes("primary") ? "var(--primary)" : "var(--gold)" }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[0.68rem] text-muted">비율은 전체 응답자 수 대비입니다 (복수 선택이라 합계가 100%를 넘을 수 있습니다).</p>
        </Card>
      ))}

      <Card>
        <SectionTitle title="💳 찬성 응답자 선호 요금제" right={`찬성 응답자 ${data.yesCount}명 기준`} />
        {data.yesCount === 0 || planChosen === 0 ? (
          <p className="mt-2 text-[0.78rem] text-muted">
            {data.yesCount === 0
              ? "찬성 응답자가 아직 없습니다. 찬성 응답자가 요금제를 고르면 이곳에 분포가 표시됩니다."
              : "찬성 응답자 중 선호 요금제를 고른 응답이 아직 없습니다."}
          </p>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            {plans.map((p) => (
              <div key={p.code} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2 text-[0.78rem]">
                  <span className="leading-snug font-bold">{p.label}</span>
                  <b className="whitespace-nowrap font-mono text-[0.76rem]">
                    {p.count}명 · {p.pct}%
                  </b>
                </div>
                <div className="meter">
                  <span style={{ width: `${Math.min(100, p.pct)}%`, background: p.code === "pro" ? "var(--gold)" : "var(--primary)" }} />
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[0.68rem] text-muted">비율은 찬성(유료 이용 의향) 응답자 수 대비입니다. 반대 응답자는 요금제를 고르지 않습니다.</p>
      </Card>

      <Card>
        <SectionTitle title="📈 최근 14일 응답 추이" right="한국 시간" />
        <div className="mt-2 flex h-[92px] items-end gap-1">
          {data.daily.map((d) => {
            const total = d.yes + d.no;
            const h = total === 0 ? 2 : Math.max(4, Math.round((total / maxDaily) * 88));
            return (
              <div key={d.date} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5" title={`${d.date} · 찬성 ${d.yes} · 반대 ${d.no}`}>
                <span className="text-[0.56rem] text-muted">{total || ""}</span>
                <span className="w-full rounded-t-[3px] bg-[var(--primary)]" style={{ height: `${h}px`, opacity: total ? 1 : 0.15 }} />
                <span className="text-[0.5rem] text-muted">{d.date.slice(8)}</span>
              </div>
            );
          })}
        </div>
      </Card>

      <Card>
        <SectionTitle title="🗒️ 최근 응답 · 한 줄 의견" right={`최근 ${data.recent.length}건`} />
        {data.recent.length === 0 ? (
          <p className="mt-2 text-[0.78rem] text-muted">아직 응답이 없습니다.</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            {data.recent.map((r, i) => (
              <div key={`${r.at}-${i}`} className="rounded-[9px] border border-line bg-surface px-2.5 py-2 text-[0.76rem]">
                <div className="flex items-center justify-between gap-2">
                  <b className={r.willing ? "text-primary" : "text-gold"}>
                    {r.willing ? "👍 찬성" : "👎 반대"}
                    {r.willing && r.plan_choice ? (
                      <span className="ml-1.5 rounded-full border border-line bg-surface px-1.5 py-0.5 text-[0.64rem] font-bold text-ink">
                        {planLabel(r.plan_choice) || r.plan_choice}
                      </span>
                    ) : null}
                  </b>
                  <span className="font-mono text-[0.66rem] text-muted">{fmtDate(r.at)}</span>
                </div>
                <div className="mt-0.5 text-[0.7rem] text-muted">{r.reasons.join(" · ") || "이유 미선택"}</div>
                {r.comment ? <div className="mt-1 leading-snug">“{r.comment}”</div> : null}
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
          응답자 개인 정보(이메일·이름)는 이 화면에 나오지 않습니다. 집계는 전체 숫자와 익명 의견만 보여 줍니다.
        </p>
      </Card>

      <Card>
        <p className="text-[0.74rem] leading-relaxed text-muted">
          스튜디오에서 직접 확인할 수도 있습니다.{" "}
          <Link href="/studio" className="font-bold underline">
            스튜디오로 가기
          </Link>{" "}
          · 관리자 결산은{" "}
          <Link href="/admin" className="font-bold underline">
            관리자 화면
          </Link>
          에서 볼 수 있습니다.
        </p>
      </Card>
    </div>
  );
}
