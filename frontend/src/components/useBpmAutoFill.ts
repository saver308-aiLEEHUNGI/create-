"use client";
/**
 * 🎵 BPM 자동 채우기 상태 훅 (악보 /score · 내 방 ScorePanel 공용)
 *  - 도우미 최근 초안(sessionStorage) → BPM (빈 칸일 때만)
 *  - 수노 프롬프트 붙여넣기 → BPM 숫자 추출 (직접 넣은 값은 말없이 덮지 않고 [넣기] 버튼)
 *  - 음원 예상 BPM → 직접 입력·프롬프트 추출 값이 없을 때만 덮는다
 */
import { useEffect, useRef, useState } from "react";
import { SUNO_HELPER_DRAFT_KEY, bpmFromHelperDraft, clampBpm, extractBpmFromText } from "@/lib/score/bpm-auto";

export type BpmSource = "" | "helper" | "prompt" | "audio" | "manual";

export function useBpmAutoFill(userId: string | null | undefined) {
  const [bpmStr, setBpmStr] = useState("");
  const [source, setSourceState] = useState<BpmSource>("");
  const [helperLabel, setHelperLabel] = useState("");
  const [promptText, setPromptText] = useState("");
  const [promptBpm, setPromptBpm] = useState<number | null>(null);
  const ownerRef = useRef<"" | "manual">("");
  const sourceRef = useRef<BpmSource>("");

  const setSource = (s: BpmSource) => {
    sourceRef.current = s;
    setSourceState(s);
  };
  const applyBpm = (n: number, s: BpmSource) => {
    setBpmStr(String(n));
    setSource(s);
    ownerRef.current = s === "manual" ? "manual" : "";
  };

  /* 1) 가사·프롬프트 도우미 최근 초안 → BPM (빈 칸일 때만 · 회원이 바뀌면 다시 본다) */
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SUNO_HELPER_DRAFT_KEY);
      const h = bpmFromHelperDraft(raw, userId ?? null);
      if (sourceRef.current === "helper") {
        if (!h) {
          setBpmStr("");
          setSource("");
          setHelperLabel("");
        } else {
          setBpmStr(String(h.bpm));
          setHelperLabel(h.label);
        }
        return;
      }
      if (h && !ownerRef.current && !sourceRef.current) {
        applyBpm(h.bpm, "helper");
        setHelperLabel(h.label);
      }
    } catch {
      /* 저장소를 쓸 수 없으면 자동 채우기 없음 */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  /** 사용자가 BPM 칸을 직접 고칠 때 */
  function onBpmInput(raw: string) {
    const digits = raw.replace(/[^0-9]/g, "").slice(0, 3);
    setBpmStr(digits);
    ownerRef.current = digits ? "manual" : "";
    setSource(digits ? "manual" : "");
  }

  /** 2) 수노 프롬프트·곡 설명 붙여넣기 → BPM 숫자 추출 */
  function onPromptChange(v: string) {
    setPromptText(v);
    const found = extractBpmFromText(v);
    setPromptBpm(found);
    if (found === null) return;
    if (ownerRef.current === "manual" && bpmStr && clampBpm(bpmStr) !== found) return; // 직접 넣은 값은 말없이 덮지 않는다
    applyBpm(found, "prompt");
  }
  function applyPromptBpm() {
    if (promptBpm !== null) applyBpm(promptBpm, "prompt");
  }

  /** 3) 음원 예상 BPM — 직접 입력·프롬프트 추출 값이 있으면 덮지 않는다(덮었으면 true) */
  function applyAudioEstimate(n: number): boolean {
    if (ownerRef.current === "manual" || sourceRef.current === "prompt") return false;
    applyBpm(n, "audio");
    return true;
  }

  const bpm = clampBpm(bpmStr);
  return { bpmStr, bpm, source, helperLabel, promptText, promptBpm, onBpmInput, onPromptChange, applyPromptBpm, applyAudioEstimate };
}
