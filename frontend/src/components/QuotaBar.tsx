"use client";
/**
 * 한 줄 남은 한도 게이지 — /score · /studio · /video · ScorePanel 이 같이 쓴다.
 *   · 로그인: 서버가 알려 준 남은 횟수(left) / 한도(limit) 를 얇은 막대 + 숫자로 보여 준다.
 *       여유(초록) → 1곡 이하(주황) → 0곡(빨강) + [요금제 보기] 링크
 *   · 비로그인: 숫자를 지어내지 않고 `/api/limits`(score_plans·video_plans·plans.ts 단일 출처)에서
 *       읽은 "로그인 시 무료 월 N곡" 만 가볍게 보여 준다.
 *   · value 를 넘기면(부모가 이미 받은 quota) 다시 불러오지 않는다.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { apiFetch } from "@/lib/client-api";
import { scoreFetch, type ScoreListResponse } from "@/lib/score/client";
import { videoFetch, type VideoQuota } from "@/lib/video/client";

export type QuotaKind = "score" | "studio" | "video";

export interface QuotaValue {
  left: number | null;
  limit: number | null;
  used?: number;
  label?: string;
  unlimited?: boolean;
  resetsAt?: string | null;
}

interface PublicLimits {
  score: { monthlyLimit: number; label: string };
  video: { monthlyLimit: number; label: string };
  studio: { freeMonthlyUploads: number; label: string };
  beta?: { active: boolean; periodLabel: string; monthlyUploads: number };
}

interface StudioQuotaResponse {
  plan: string;
  label: string;
  limit: number | null;
  used: number;
  left: number | null;
  unlimited: boolean;
  resets_at?: string | null;
}

let limitsPromise: Promise<PublicLimits | null> | null = null;
function loadPublicLimits(): Promise<PublicLimits | null> {
  if (!limitsPromise) {
    limitsPromise = fetch("/api/limits", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<PublicLimits>) : null))
      .catch(() => null);
  }
  return limitsPromise;
}

const NOUN: Record<QuotaKind, string> = {
  score: "이번 달 악보",
  studio: "이번 달 믹싱",
  video: "이번 달 완곡 영상",
};

export function quotaToneOf(v: QuotaValue | null): "ok" | "warn" | "danger" | "guest" | "loading" {
  if (!v) return "loading";
  if (v.unlimited) return "ok";
  const left = v.left ?? 0;
  if (left <= 0) return "danger";
  if (left <= 1) return "warn";
  return "ok";
}

const TONE_COLOR: Record<string, string> = {
  ok: "var(--green)",
  warn: "var(--gold)",
  danger: "var(--danger)",
  guest: "var(--muted)",
  loading: "var(--border-strong)",
};

export function QuotaBar({
  kind,
  value,
  refreshKey = 0,
  className = "",
}: {
  kind: QuotaKind;
  /** 부모가 이미 알고 있는 한도(예: /api/score 응답의 quota) — 있으면 그대로 그린다 */
  value?: QuotaValue | null;
  /** 새 작업을 마친 뒤 다시 불러오게 하는 열쇠 */
  refreshKey?: number;
  className?: string;
}) {
  const { user, loading } = useSession();
  const hasValue = value !== undefined && value !== null;
  const [fetched, setFetched] = useState<QuotaValue | null>(null);
  const [publicLimits, setPublicLimits] = useState<PublicLimits | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (loading || hasValue) return;
    let alive = true;
    setFailed(false);
    if (!user) {
      void loadPublicLimits().then((l) => {
        if (!alive) return;
        if (l) setPublicLimits(l);
        else setFailed(true);
      });
      return () => {
        alive = false;
      };
    }
    (async () => {
      try {
        if (kind === "score") {
          const r = await scoreFetch<ScoreListResponse>("/api/score");
          if (!alive) return;
          if (r.ok && r.data?.quota) {
            const q = r.data.quota;
            setFetched({ left: q.left, limit: q.limit, used: q.used, label: q.label, unlimited: q.unlimited, resetsAt: q.resets_at });
          } else setFailed(true);
        } else if (kind === "studio") {
          const q = await apiFetch<StudioQuotaResponse>("/api/studio/quota");
          if (!alive) return;
          setFetched({ left: q.left, limit: q.limit, used: q.used, label: q.label, unlimited: q.unlimited, resetsAt: q.resets_at ?? null });
        } else {
          const r = await videoFetch<{ quota: VideoQuota }>("/api/video/quota");
          if (!alive) return;
          if (r.ok && r.data?.quota) {
            const q = r.data.quota;
            setFetched({ left: q.left, limit: q.limit, used: q.used, label: q.label, unlimited: q.unlimited, resetsAt: q.resets_at });
          } else setFailed(true);
        }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [kind, user, loading, hasValue, refreshKey]);

  const v: QuotaValue | null = hasValue ? (value as QuotaValue) : fetched;
  const guest = !loading && !user;

  let text: string;
  let pct = 0;
  let tone: ReturnType<typeof quotaToneOf> = quotaToneOf(v);
  let right: React.ReactNode = null;
  let ariaNow: number | null = null;

  if (guest) {
    tone = "guest";
    const lim = publicLimits ? (kind === "score" ? publicLimits.score.monthlyLimit : kind === "studio" ? publicLimits.studio.freeMonthlyUploads : publicLimits.video.monthlyLimit) : null;
    text = lim !== null ? `로그인 시 무료 월 ${lim}곡` : failed ? "로그인 후 무료로 이용할 수 있어요" : "한도 확인 중…";
    right = null;
  } else if (!v) {
    text = failed ? "한도 확인 불가 · 잠시 후 다시 시도해 주세요" : "한도 확인 중…";
  } else if (v.unlimited) {
    text = "무제한 · 관리자";
    pct = 100;
    right = null;
  } else {
    const left = v.left ?? 0;
    const limit = v.limit ?? 0;
    pct = limit > 0 ? Math.max(0, Math.min(100, (left / limit) * 100)) : 0;
    ariaNow = left;
    text = `${NOUN[kind]} ${left} / ${limit}곡 남음`;
    if (left <= 0) {
      right = (
        <Link href="/pricing" className="shrink-0 rounded-full border border-primary px-2.5 py-1 text-[0.68rem] font-extrabold text-primary" data-quota-pricing>
          요금제 보기
        </Link>
      );
    } else if (v.label) {
      right = <span className="shrink-0 text-[0.66rem] font-semibold text-muted">{v.label}</span>;
    }
  }

  const color = TONE_COLOR[tone] ?? TONE_COLOR.loading;
  const resetText =
    v?.resetsAt && !guest ? `${new Date(v.resetsAt).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" })} 0시 충전` : undefined;

  return (
    <div
      className={`rounded-xl border border-line bg-surface px-3 py-2 ${className}`}
      data-quota-bar={kind}
      data-quota-tone={tone}
      data-quota-left={v?.left ?? ""}
      data-quota-limit={v?.limit ?? ""}
      data-quota-guest={guest ? "1" : "0"}
      title={resetText}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[0.74rem] font-extrabold" data-quota-text>
          {text}
        </span>
        {right}
      </div>
      {resetText && v?.left === 0 ? (
        <p className="mt-0.5 text-[0.66rem] font-semibold text-muted" data-quota-reset>
          {resetText}
        </p>
      ) : null}
      <div
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: "var(--surface-3)" }}
        role={ariaNow !== null ? "progressbar" : undefined}
        aria-valuemin={ariaNow !== null ? 0 : undefined}
        aria-valuemax={ariaNow !== null ? v?.limit ?? undefined : undefined}
        aria-valuenow={ariaNow !== null ? ariaNow : undefined}
        aria-label={text}
      >
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: color }} data-quota-fill />
      </div>
    </div>
  );
}
