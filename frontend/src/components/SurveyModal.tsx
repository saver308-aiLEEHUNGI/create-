"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, ApiClientError, errorMessage } from "@/lib/client-api";
import {
  SURVEY_COMMENT_MAX,
  SURVEY_PLANS,
  SURVEY_PLAN_QUESTION,
  SURVEY_QUESTION,
  SURVEY_REASONS,
  type SurveyPlanCode,
  type SurveyState,
} from "@/lib/survey";
import { Alert } from "@/components/ui";
import { ModalNav } from "@/components/ModalNav";

interface Props {
  open: boolean;
  state: SurveyState | null;
  onCancel: () => void;
  /** '나중에' — 24시간 미루고 원래 하려던 업로드·실행을 이어서 진행한다 (없으면 onCancel) */
  onDefer?: () => void;
  /** 응답 완료 — 이어서 원래 하려던 업로드·실행을 진행한다 */
  onSubmitted: () => void;
}

interface PostResult {
  ok: boolean;
}

/**
 * 유료 전환 의향 설문 모달.
 * 2회 사용을 마친 회원이 3번째 업로드·실행을 할 때 한 번만 뜬다.
 * 응답을 제출해야 다음 단계로 진행된다.
 * 응답 직후 집계(총계·비율 등)는 보여 주지 않는다 — 응답자가 집계에 영향 받지 않도록.
 */
export function SurveyModal({ open, state, onCancel, onDefer, onSubmitted }: Props) {
  const [willing, setWilling] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<SurveyPlanCode | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<PostResult | null>(null);
  const finished = useRef(false);

  // 열릴 때마다 초기화
  useEffect(() => {
    if (!open) return;
    setWilling(null);
    setPlan(null);
    setReasons([]);
    setComment("");
    setError(null);
    setDone(null);
    finished.current = false;
  }, [open]);

  /** 자동 진행과 버튼이 겹쳐도 한 번만 이어서 진행한다 */
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    onSubmitted();
  }, [onSubmitted]);

  // 제출 완료 후 잠시 감사 인사를 보여 주고 이어서 진행
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(finish, 1200);
    return () => clearTimeout(timer);
  }, [done, finish]);

  // 상태를 아직 못 받았어도 이유 목록은 항상 보여 준다 (서버가 먼저 403 을 돌려준 경우)
  const side = useMemo(() => {
    if (willing === null) return null;
    const fallback = willing ? SURVEY_REASONS.yes : SURVEY_REASONS.no;
    return (willing ? state?.reasons?.yes : state?.reasons?.no) ?? fallback;
  }, [willing, state]);

  const planDefs = state?.plans ?? SURVEY_PLANS;
  const planQuestion = state?.planQuestion ?? SURVEY_PLAN_QUESTION;

  if (!open) return null;

  const toggleReason = (code: string) => {
    setReasons((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const submit = async () => {
    if (willing === null) {
      setError("찬성·반대 중 하나를 먼저 골라 주세요.");
      return;
    }
    if (willing && !plan) {
      setError("요금제를 하나 골라 주세요.");
      return;
    }
    if (reasons.length === 0) {
      setError("이유를 하나 이상 골라 주세요.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<PostResult>("/api/survey", {
        method: "POST",
        body: JSON.stringify({
          willing,
          plan_choice: willing ? plan : null,
          reasons,
          comment: comment.trim() || null,
        }),
      });
      setDone(res);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "survey_already_answered") {
        // 이미 응답한 회원 — 그대로 진행
        setDone({ ok: true });
        return;
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = !busy && willing !== null && reasons.length > 0 && (!willing || plan !== null);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 pt-[6vh]" role="dialog" aria-modal="true" aria-labelledby="survey-title">
      <div className="card w-full max-w-[520px]">
        <ModalNav onBack={onCancel} />
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <b id="survey-title" className="text-[0.98rem]">
              📝 짧은 의견 부탁드립니다
            </b>
            <p className="mt-0.5 text-[0.68rem] text-muted">
              {state ? `${state.usageCount}회 사용 완료 · ` : ""}다음 업로드를 위해 한 번만 응답해 주시면 이어서 진행됩니다
            </p>
          </div>
          <button type="button" className="btn-sub px-2 py-0.5 text-[0.72rem]" onClick={onCancel} aria-label="닫기">
            ✕
          </button>
        </div>

        {done ? (
          <div className="flex flex-col gap-2 py-3 text-center">
            <b className="text-[1rem] text-primary">🙏 응답해 주셔서 감사합니다!</b>
            <p className="text-[0.74rem] text-muted">잠시 후 이어서 진행합니다…</p>
            <button type="button" className="btn" onClick={finish}>
              ▶ 지금 바로 계속하기
            </button>
          </div>
        ) : (
          <>
            <p className="mt-1 text-[0.82rem] leading-relaxed">
              {state?.question ?? SURVEY_QUESTION}
            </p>

            <div className="mt-3 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setWilling(true);
                  setPlan(null);
                  setReasons([]);
                  setError(null);
                }}
                className={`rounded-[10px] border px-2 py-2.5 text-[0.82rem] font-bold ${willing === true ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink"}`}
              >
                👍 찬성
                <span className="mt-0.5 block text-[0.64rem] font-medium text-muted">유료여도 계속 이용</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setWilling(false);
                  setPlan(null);
                  setReasons([]);
                  setError(null);
                }}
                className={`rounded-[10px] border px-2 py-2.5 text-[0.82rem] font-bold ${willing === false ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink"}`}
              >
                👎 반대
                <span className="mt-0.5 block text-[0.64rem] font-medium text-muted">무료일 때만 이용</span>
              </button>
            </div>

            {side && side.length > 0 ? (
              <div className="mt-3 flex flex-col gap-1.5">
                <b className="text-[0.78rem]">가장 큰 이유를 골라 주세요 (복수 선택 가능)</b>
                {side.map((reason) => {
                  const on = reasons.includes(reason.code);
                  return (
                    <label
                      key={reason.code}
                      className={`flex cursor-pointer items-start gap-2 rounded-[9px] border px-2.5 py-2 text-[0.78rem] leading-snug ${on ? "border-primary bg-primary-soft" : "border-line bg-surface"}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 accent-[var(--primary)]"
                        checked={on}
                        onChange={() => toggleReason(reason.code)}
                      />
                      <span>{reason.label}</span>
                    </label>
                  );
                })}
              </div>
            ) : null}

            {willing === true ? (
              <div className="mt-3 flex flex-col gap-1.5">
                <b className="text-[0.78rem]">{planQuestion}</b>
                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label={planQuestion}>
                  {planDefs.map((p) => {
                    const on = plan === p.code;
                    return (
                      <button
                        key={p.code}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          setPlan(p.code);
                          setError(null);
                        }}
                        className={`flex flex-col items-start gap-0.5 rounded-[10px] border px-2.5 py-2 text-left ${on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink"}`}
                      >
                        <b className="text-[0.86rem]">{p.label}</b>
                        <span className="text-[0.68rem] font-semibold text-muted">
                          {p.price} · {p.qty}
                        </span>
                        <span className="text-[0.63rem] leading-snug text-muted">({p.features})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <input
              className="field mt-3"
              type="text"
              maxLength={SURVEY_COMMENT_MAX}
              placeholder="(선택) 하고 싶은 말 한 줄 — 예: 이 기능이 있으면 좋겠어요"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />

            {error ? (
              <div className="mt-2">
                <Alert tone="error">{error}</Alert>
              </div>
            ) : null}

            <div className="mt-3 flex gap-1.5">
              <button type="button" className="btn-sub flex-1 justify-center" onClick={onDefer ?? onCancel} disabled={busy}>
                나중에
              </button>
              <button type="button" className="btn flex-[1.8]" onClick={() => void submit()} disabled={!canSubmit}>
                {busy ? "보내는 중…" : "응답 제출하고 계속"}
              </button>
            </div>
            <p className="mt-2 text-[0.68rem] leading-relaxed text-muted">
              응답은 서비스 개선을 위한 집계에만 쓰입니다. ‘나중에’를 누르면 24시간 동안 다시 묻지 않고 지금 하려던 작업을 그대로 진행합니다.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
