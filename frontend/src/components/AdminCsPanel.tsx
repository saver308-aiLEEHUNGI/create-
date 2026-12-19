"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Card, Kpi, SectionTitle, Spinner } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  CS_APP_LABEL,
  CS_CATEGORIES,
  CS_CATEGORY_ICON,
  CS_CATEGORY_LABEL,
  CS_STATUS_LABEL,
  csFmtDate,
  type CsTicket,
} from "@/lib/cs";

interface CsListResponse {
  tickets: CsTicket[];
  isAdmin?: boolean;
  counts?: Record<string, number>;
}

type StatusFilter = "all" | "open" | "answered" | "closed";
type CategoryFilter = "all" | "policy" | "qa" | "bug";
type AppFilter = "all" | "ai-mixmaster" | "k-aimusic";

/** 관리자 CS · 정책의견 관리 — 카테고리/상태/앱 필터, 답변 입력·저장 */
export function AdminCsPanel() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [appFilter, setAppFilter] = useState<AppFilter>("all");

  const [tickets, setTickets] = useState<CsTicket[]>([]);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (categoryFilter !== "all") qs.set("category", categoryFilter);
      if (appFilter !== "all") qs.set("app_name", appFilter);
      const q = qs.toString();
      const res = await apiFetch<CsListResponse>(`/api/cs${q ? `?${q}` : ""}`);
      setTickets(res.tickets ?? []);
      setCounts(res.counts ?? null);
      const next: Record<string, string> = {};
      for (const t of res.tickets ?? []) next[t.id] = t.admin_reply ?? "";
      setDrafts(next);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, appFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(ticket: CsTicket, mode: "reply" | "close" | "reopen" | "report") {
    if (savingId) return;
    setRowError((prev) => ({ ...prev, [ticket.id]: "" }));
    setNotice(null);
    const body: Record<string, unknown> = { id: ticket.id };
    if (mode === "reply") {
      const reply = (drafts[ticket.id] ?? "").trim();
      if (!reply) {
        setRowError((prev) => ({ ...prev, [ticket.id]: "답변 내용을 입력해 주세요." }));
        return;
      }
      body.admin_reply = reply;
      body.status = "answered";
    } else if (mode === "close") {
      body.status = "closed";
    } else if (mode === "reopen") {
      body.status = "open";
    } else if (mode === "report") {
      body.reported_to_owner = !ticket.reported_to_owner;
    }
    setSavingId(ticket.id);
    try {
      await apiFetch("/api/cs", { method: "PATCH", body: JSON.stringify(body) });
      setNotice(
        mode === "reply"
          ? "답변을 저장했습니다."
          : mode === "close"
            ? "티켓을 종료했습니다."
            : mode === "reopen"
              ? "티켓을 미답변으로 되돌렸습니다."
              : ticket.reported_to_owner
                ? "대표 보고 표시를 해제했습니다."
                : "대표 보고로 표시했습니다.",
      );
      await load();
    } catch (err) {
      setRowError((prev) => ({ ...prev, [ticket.id]: errorMessage(err) }));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle
          title="💬 CS · 정책의견 관리"
          right={
            <button type="button" className="btn-sub px-3 py-1 text-[0.72rem]" onClick={() => void load()}>
              새로고침
            </button>
          }
        />
        <p className="mt-1 text-[0.74rem] leading-relaxed text-muted">
          AI MIXMASTER · K-AI MUSIC 공용 접수함입니다. 답변을 저장하면 상태가 <b>답변완료</b>로 바뀌고, 회원 화면의
          &lsquo;내 문의 내역&rsquo;에 바로 표시됩니다.
        </p>

        {counts ? (
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <Kpi label="전체" value={`${counts.total ?? 0}건`} />
            <Kpi label="미답변" value={`${counts.open ?? 0}건`} />
            <Kpi label="답변완료" value={`${counts.answered ?? 0}건`} />
            <Kpi label="정책 의견" value={`${counts.policy ?? 0}건`} />
          </div>
        ) : null}

        <div className="mt-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.7rem] font-extrabold text-muted">카테고리</span>
            {(
              [
                ["all", "전체"],
                ["policy", "💡 정책 의견·방향 제시"],
                ["qa", "❓ 이용 문의"],
                ["bug", "🛠️ 오류 · 결제 문의"],
              ] as [CategoryFilter, string][]
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                  categoryFilter === code ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                }`}
                onClick={() => setCategoryFilter(code)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.7rem] font-extrabold text-muted">상태</span>
            {(
              [
                ["all", "전체"],
                ["open", "미답변"],
                ["answered", "답변완료"],
                ["closed", "종료"],
              ] as [StatusFilter, string][]
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                  statusFilter === code ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                }`}
                onClick={() => setStatusFilter(code)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[0.7rem] font-extrabold text-muted">앱</span>
            {(
              [
                ["all", "공용 전체"],
                ["ai-mixmaster", "AI MIXMASTER"],
                ["k-aimusic", "K-AI MUSIC"],
              ] as [AppFilter, string][]
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                  appFilter === code ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                }`}
                onClick={() => setAppFilter(code)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {notice ? (
          <div className="mt-2">
            <Alert tone="good">{notice}</Alert>
          </div>
        ) : null}
        {error ? (
          <div className="mt-2">
            <Alert tone="error">{error}</Alert>
          </div>
        ) : null}
      </Card>

      {loading && tickets.length === 0 ? (
        <Card>
          <Spinner label="CS 접수 내역을 불러오는 중" />
        </Card>
      ) : tickets.length === 0 ? (
        <Card>
          <p className="text-[0.8rem] text-muted">조건에 맞는 접수 내역이 없습니다.</p>
        </Card>
      ) : (
        tickets.map((t) => {
          const saving = savingId === t.id;
          return (
            <Card key={t.id}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="tag tag-sel">
                  {CS_CATEGORY_ICON[t.category] ?? "💬"} {CS_CATEGORY_LABEL[t.category] ?? t.category}
                </span>
                <span className={`tag ${t.status === "answered" ? "tag-bgm" : t.status === "closed" ? "" : "tag-prem"}`}>
                  {CS_STATUS_LABEL[t.status] ?? t.status}
                </span>
                <span className="tag">{CS_APP_LABEL[t.app_name] ?? t.app_name}</span>
                {t.reported_to_owner ? <span className="tag tag-prem">📢 대표 보고</span> : null}
                <span className="ml-auto font-mono text-[0.68rem] text-muted">{csFmtDate(t.created_at)}</span>
              </div>
              <div className="mt-1.5 text-[0.72rem] font-semibold text-muted">
                {t.user_email} · 접수번호 <span className="font-mono">{t.id.slice(0, 8)}</span>
              </div>
              <b className="mt-2 block text-[0.9rem]">{t.title}</b>
              <p className="mt-1 whitespace-pre-wrap text-[0.8rem] leading-relaxed">{t.content}</p>

              {t.admin_reply && t.replied_at ? (
                <div className="mt-2 rounded-[12px] border border-line bg-surface2 p-2.5">
                  <div className="text-[0.72rem] font-extrabold text-primary">
                    💬 등록된 답변 · {csFmtDate(t.replied_at)}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[0.8rem] leading-relaxed">{t.admin_reply}</p>
                </div>
              ) : null}

              <div className="mt-2 flex flex-col gap-1.5">
                <textarea
                  className="field min-h-[88px] resize-y"
                  maxLength={5000}
                  value={drafts[t.id] ?? ""}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  placeholder="관리자 답변을 입력하세요. 저장하면 회원의 '내 문의 내역'에 바로 표시됩니다."
                  disabled={saving}
                />
                {rowError[t.id] ? <Alert tone="error">{rowError[t.id]}</Alert> : null}
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <button
                    type="button"
                    className="btn-sub px-3 py-1.5 text-[0.74rem]"
                    onClick={() => void save(t, "report")}
                    disabled={saving}
                  >
                    {t.reported_to_owner ? "대표 보고 해제" : "📢 대표 보고"}
                  </button>
                  {t.status !== "open" ? (
                    <button
                      type="button"
                      className="btn-sub px-3 py-1.5 text-[0.74rem]"
                      onClick={() => void save(t, "reopen")}
                      disabled={saving}
                    >
                      미답변으로
                    </button>
                  ) : null}
                  {t.status !== "closed" ? (
                    <button
                      type="button"
                      className="btn-sub px-3 py-1.5 text-[0.74rem]"
                      onClick={() => void save(t, "close")}
                      disabled={saving}
                    >
                      종료
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn px-4 py-1.5 text-[0.78rem]"
                    onClick={() => void save(t, "reply")}
                    disabled={saving}
                  >
                    {saving ? "저장 중…" : t.admin_reply ? "답변 수정 저장" : "답변 저장"}
                  </button>
                </div>
              </div>
            </Card>
          );
        })
      )}
    </div>
  );
}
