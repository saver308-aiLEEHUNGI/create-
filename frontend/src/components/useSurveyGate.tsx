"use client";

import { useState } from "react";
import { SurveyModal } from "@/components/SurveyModal";
import { ApiClientError, apiFetch } from "@/lib/client-api";
import type { SurveyState } from "@/lib/survey";

/**
 * 업로드가 403 survey_required 로 막혔을 때 그 자리에서 설문 모달을 띄운다.
 * 서버 설문 가드를 쓰는 화면은 모두 이 훅을 써야 한다 — 모달이 없으면 회원이 응답도 '나중에'도 할 수 없어 막다른 길이 된다.
 */
export function useSurveyGate(retry: () => void) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SurveyState | null>(null);

  /** 설문 차단이면 모달을 띄우고 true — 호출한 쪽은 오류 문구를 띄우지 않는다 */
  function catchSurvey(err: unknown): boolean {
    if (!(err instanceof ApiClientError) || err.code !== "survey_required") return false;
    setOpen(true);
    apiFetch<SurveyState>("/api/survey/status").then(setState).catch(() => undefined);
    return true;
  }

  async function defer() {
    setOpen(false);
    try {
      await apiFetch<{ ok: boolean }>("/api/survey/defer", { method: "POST" });
    } catch {
      /* 기록에 실패하면 다시 시도할 때 서버가 또 403 을 주고 모달이 다시 열린다 */
    }
    retry();
  }

  const surveyModal = (
    <SurveyModal
      open={open}
      state={state}
      onCancel={() => setOpen(false)}
      onDefer={() => void defer()}
      onSubmitted={() => {
        setOpen(false);
        retry();
      }}
    />
  );
  return { catchSurvey, surveyModal };
}
