"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, SectionTitle, Spinner } from "@/components/ui";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  CS_AI_PREFIX_ACK,
  CS_AI_PREFIX_ANSWER,
  CS_CATEGORIES,
  CS_CATEGORY_ICON,
  CS_CATEGORY_LABEL,
  CS_FAQ,
  CS_STATUS_LABEL,
  csFmtDate,
  csReplyBody,
  csReplyHeading,
  csReplyAuthor,
  type CsCategory,
  type CsTicket,
} from "@/lib/cs";

interface CsListResponse {
  tickets: CsTicket[];
  isAdmin?: boolean;
  counts?: Record<string, number>;
  demo?: boolean;
}

interface CsCreateResponse {
  ticket?: CsTicket;
  ai?: { mode?: string; generated?: boolean };
}

/** K-AI MUSIC 문의 · 의견 페이지 — FAQ + 작성 폼 + 내 문의 내역/관리자 답변 */
export function CsView() {
  const { user, demo, openLogin } = useSession();

  const [tickets, setTickets] = useState<CsTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [category, setCategory] = useState<CsCategory>("qa");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  /** 목록 조회 순서 번호 — 접수 직후 이전 조회 응답이 새 AI 답변 티켓을 덮어쓰지 않도록 한다. */
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!user) {
      setTickets([]);
      return;
    }
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<CsListResponse>("/api/cs");
      if (seq === loadSeq.current) setTickets(res.tickets ?? []);
    } catch (err) {
      if (seq === loadSeq.current) setLoadError(errorMessage(err));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormErr(null);
    setFormMsg(null);
    if (!user) {
      setFormErr("로그인 후 문의를 접수할 수 있습니다.");
      return;
    }
    if (demo) {
      setFormErr("체험 모드에서는 문의가 저장되지 않습니다. 로그인 후 이용해 주세요.");
      return;
    }
    if (!title.trim()) {
      setFormErr("제목을 입력해 주세요.");
      return;
    }
    if (!content.trim()) {
      setFormErr("내용을 입력해 주세요.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<CsCreateResponse>("/api/cs", {
        method: "POST",
        body: JSON.stringify({ app_name: "k-aimusic", category, title: title.trim(), content: content.trim() }),
      });
      const created = res?.ticket;
      if (created?.id) {
        // AI 답변이 이미 포함된 티켓을 즉시 목록에 반영한다 (새로고침 없이 바로 표시).
        // 이전에 떠 있던 목록 조회 응답(접수 직후의 미답변 스냅샷)이 덮어쓰지 못하게 순서를 올려 둔다.
        loadSeq.current += 1;
        setTickets((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      }
      const reply = created?.admin_reply ?? "";
      if (reply.startsWith(CS_AI_PREFIX_ANSWER)) {
        setFormMsg(
          "접수되었습니다. AI가 질문하신 언어로 바로 답변을 남겼어요 — 아래 '내 문의 내역'에서 확인하세요.",
        );
      } else if (reply.startsWith(CS_AI_PREFIX_ACK)) {
        setFormMsg(
          "접수되었습니다. AI가 1차 접수 안내를 남겼어요 — 운영자가 확인한 뒤 답변드립니다.",
        );
      } else {
        setFormMsg("접수되었습니다. 답변은 아래 '내 문의 내역'에서 확인할 수 있습니다.");
      }
      setTitle("");
      setContent("");
      setCategory("qa");
      await load();
    } catch (err) {
      setFormErr(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-content flex-col gap-3">
      <Card>
        <SectionTitle title="💬 문의 · 의견" right="문의 · 정책 의견 · 방향 제시" />
        <p className="mt-2 text-[0.82rem] leading-relaxed text-muted">
          이용 문의(Q&amp;A), 정책 의견·방향 제시, 오류·결제 문의를 남겨 주세요. 일반 이용 문의는 AI가 질문하신 언어로 즉시
          답변드리고, 오류·정책 의견·환불·결제 문의는 AI가 1차 접수 안내를 남긴 뒤 운영자가 확인해 답변드립니다. 답변은 이
          페이지의 <b className="text-ink">내 문의 내역</b>에서 바로 확인할 수 있습니다.
        </p>
        <p className="mt-1.5 text-[0.72rem] leading-relaxed text-muted" data-cs-ai-notice>
          🤖 AI 답변은 생성형 AI가 만든 초안입니다 — 사용 전 직접 확인해 주세요. 중요한 내용은 운영자가 확인한 답변을 받아 보세요.
        </p>
      </Card>

      <Card>
        <SectionTitle title="❓ 자주 묻는 질문 (FAQ)" />
        <div className="mt-2 flex flex-col gap-1.5">
          {CS_FAQ.map((item, i) => (
            <details key={i} className="group rounded-[14px] border border-line bg-surface2 px-3 py-2">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-[0.82rem] font-bold">
                <span className="text-primary transition-transform group-open:rotate-90">▶</span>
                <span>{item.q}</span>
              </summary>
              <p className="mt-2 whitespace-pre-wrap pl-5 text-[0.78rem] leading-relaxed text-muted">{item.a}</p>
            </details>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title="📝 문의 · 의견 보내기" />
        {!user ? (
          <div className="mt-2 flex flex-col items-start gap-2">
            <Alert tone="info">로그인한 회원만 문의·의견을 접수하고 답변을 확인할 수 있습니다.</Alert>
            <button type="button" className="btn" onClick={openLogin}>
              로그인
            </button>
          </div>
        ) : (
          <form className="mt-2 flex flex-col gap-2.5" onSubmit={(e) => void submit(e)}>
            {demo ? (
              <Alert tone="warn">체험 모드에서는 문의·의견이 저장되지 않습니다. 로그인 후 이용해 주세요.</Alert>
            ) : null}
            <div className="flex flex-col gap-1">
              <span className="text-[0.78rem] font-bold">문의 유형</span>
              <div className="flex flex-col gap-1.5 sm:flex-row">
                {CS_CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`seg-tab ${category === c ? "active" : ""}`}
                    onClick={() => setCategory(c)}
                  >
                    {CS_CATEGORY_ICON[c]} {CS_CATEGORY_LABEL[c]}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex flex-col gap-1 text-[0.78rem] font-bold">
              제목
              <input
                className="field"
                type="text"
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="한 줄로 요약해 주세요"
                disabled={submitting || demo}
              />
            </label>
            <label className="flex flex-col gap-1 text-[0.78rem] font-bold">
              내용
              <textarea
                className="field min-h-[120px] resize-y"
                maxLength={5000}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="궁금한 점, 오류 상황, 서비스 방향에 대한 의견을 자세히 적어 주세요."
                disabled={submitting || demo}
              />
            </label>
            {formErr ? <Alert tone="error">{formErr}</Alert> : null}
            {formMsg ? <Alert tone="good">{formMsg}</Alert> : null}
            {submitting ? (
              <p className="text-[0.74rem] font-semibold text-muted">AI가 질문하신 언어로 답변을 준비하고 있어요. 잠시만 기다려 주세요…</p>
            ) : null}
            <div className="flex items-center justify-end">
              <button type="submit" className="btn px-5 py-2.5 text-[0.84rem]" disabled={submitting || demo}>
                {submitting ? "접수 중…" : "문의 접수"}
              </button>
            </div>
          </form>
        )}
      </Card>

      <Card>
        <SectionTitle
          title={`📥 내 문의 내역${user ? ` (${tickets.length}건)` : ""}`}
          right={
            user ? (
              <button type="button" className="btn-sub px-3 py-1 text-[0.72rem]" onClick={() => void load()}>
                새로고침
              </button>
            ) : undefined
          }
        />
        {!user ? (
          <p className="mt-2 text-[0.8rem] text-muted">로그인하면 접수한 문의와 관리자 답변을 확인할 수 있습니다.</p>
        ) : loading && tickets.length === 0 ? (
          <div className="mt-2">
            <Spinner label="문의 내역을 불러오는 중" />
          </div>
        ) : loadError ? (
          <div className="mt-2">
            <Alert tone="error">{loadError}</Alert>
          </div>
        ) : tickets.length === 0 ? (
          <p className="mt-2 text-[0.8rem] text-muted">아직 접수한 문의가 없습니다.</p>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            {tickets.map((t) => (
              <article key={t.id} className="rounded-[14px] border border-line bg-surface2 p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="tag tag-sel">
                    {CS_CATEGORY_ICON[t.category] ?? "💬"} {CS_CATEGORY_LABEL[t.category] ?? t.category}
                  </span>
                  <span className={`tag ${t.status === "answered" ? "tag-bgm" : ""}`}>
                    {CS_STATUS_LABEL[t.status] ?? t.status}
                  </span>
                  <span className="ml-auto font-mono text-[0.68rem] text-muted">{csFmtDate(t.created_at)}</span>
                </div>
                <b className="mt-2 block text-[0.86rem]">{t.title}</b>
                <p className="mt-1 whitespace-pre-wrap text-[0.8rem] leading-relaxed text-muted">{t.content}</p>
                {t.admin_reply ? (
                  <div className="mt-2 rounded-[12px] border border-primary/40 bg-primary-soft/60 p-2.5">
                    <div className="text-[0.72rem] font-extrabold text-primary">
                      {csReplyHeading(t.admin_reply, t.replied_at)}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[0.8rem] leading-relaxed">{csReplyBody(t.admin_reply)}</p>
                    {csReplyAuthor(t.admin_reply) === "ai_ack" ? (
                      <div className="mt-1 text-[0.7rem] font-semibold text-muted">운영자가 확인한 뒤 추가 답변을 드립니다.</div>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-2 text-[0.72rem] font-semibold text-muted">아직 답변이 등록되지 않았습니다.</div>
                )}
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
