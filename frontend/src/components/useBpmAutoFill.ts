"use client";
/**
 * 🎵 BPM 자동 채우기 상태 훅 (악보 /score · 내 방 ScorePanel 공용)
 *  - 수노 프롬프트 붙여넣기 → BPM 숫자 추출 (직접 넣은 값은 말없이 덮지 않고 [넣기] 버튼)
 *  - 음원 예상 BPM → 직접 입력·프롬프트 추출 값이 없을 때만 덮는다
 *  - 가사·프롬프트 도우미 최근 초안 → BPM: **자동으로 넣지 않는다.** 새 음원을 올릴 때만 applyHelperIfEmpty() 로 넣고,
 *    이미 올린 곡(내 방 곡·ScorePanel)에서는 [도우미 초안 N BPM 넣기] 버튼으로만 넣는다 (관련 없는 곡에 장르 권장값이 들어가지 않게)
 *  - 곡을 바꾸면 resetForNewSong() 으로 BPM·프롬프트를 비운다
 */
import { useEffect, useRef, useState } from "react";
import { SUNO_HELPER_DRAFT_KEY, bpmFromHelperDraft, clampBpm, extractBpmFromText } from "@/lib/score/bpm-auto";

export type BpmSource = "" | "helper" | "prompt" | "audio" | "manual";

export interface HelperDraftBpm {
  bpm: number;
  label: string;
}

export function useBpmAutoFill(userId: string | null | undefined) {
  const [bpmStr, setBpmStr] = useState("");
  const [source, setSourceState] = useState<BpmSource>("");
  const [helperLabel, setHelperLabel] = useState("");
  const [helperDraft, setHelperDraft] = useState<HelperDraftBpm | null>(null);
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

  /* 도우미 최근 초안 읽기 — 회원이 바뀌면 다시 본다 (다른 회원 uid 초안은 쓰지 않는다) */
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SUNO_HELPER_DRAFT_KEY);
      const h = bpmFromHelperDraft(raw, userId ?? null);
      setHelperDraft(h ? { bpm: h.bpm, label: h.label } : null);
    } catch {
      setHelperDraft(null);
    }
  }, [userId]);

  /** 도우미 초안 BPM 을 지금 넣는다 (버튼) */
  function applyHelperBpm() {
    if (!helperDraft) return;
    applyBpm(helperDraft.bpm, "helper");
    setHelperLabel(helperDraft.label);
  }
  /** 새 음원을 올렸을 때만 — BPM 이 빈 칸이면 도우미 초안 값으로 채운다 */
  function applyHelperIfEmpty(): boolean {
    if (!helperDraft || ownerRef.current || sourceRef.current) return false;
    applyHelperBpm();
    return true;
  }

  /** 사용자가 BPM 칸을 직접 고칠 때 */
  function onBpmInput(raw: string) {
    const digits = raw.replace(/[^0-9]/g, "").slice(0, 3);
    setBpmStr(digits);
    ownerRef.current = digits ? "manual" : "";
    setSource(digits ? "manual" : "");
  }

  /** 수노 프롬프트·곡 설명 붙여넣기 → BPM 숫자 추출 */
  function onPromptChange(v: string) {
    setPromptText(v);
    const found = extractBpmFromText(v);
    setPromptBpm(found);
    if (found === null) {
      // 프롬프트에서 뽑아 넣은 값인데 이제 BPM 이 없는 글로 바뀌면 → 그 값도 지운다 (앞 값이 남아 있지 않게)
      if (sourceRef.current === "prompt") {
        setBpmStr("");
        setSource("");
      }
      return;
    }
    if (ownerRef.current === "manual" && bpmStr && clampBpm(bpmStr) !== found) return; // 직접 넣은 값은 말없이 덮지 않는다
    applyBpm(found, "prompt");
  }
  function applyPromptBpm() {
    if (promptBpm !== null) applyBpm(promptBpm, "prompt");
  }

  /** 음원 예상 BPM — 직접 입력·프롬프트 추출 값이 있으면 덮지 않는다(덮었으면 true) */
  function applyAudioEstimate(n: number): boolean {
    if (ownerRef.current === "manual" || sourceRef.current === "prompt") return false;
    applyBpm(n, "audio");
    return true;
  }
  /** 사용자가 음원 예상 BPM 의 반값/두배를 직접 고를 때 (버튼) */
  function applyAudioBpm(n: number) {
    const v = clampBpm(n);
    if (v === null) return;
    applyBpm(v, "audio");
  }

  /** 곡을 바꿀 때 — BPM·프롬프트·도우미 적용 상태를 모두 비운다 (도우미 초안 자체는 남는다) */
  function resetForNewSong() {
    setBpmStr("");
    setSource("");
    ownerRef.current = "";
    setHelperLabel("");
    setPromptText("");
    setPromptBpm(null);
  }

  const bpm = clampBpm(bpmStr);
  return {
    bpmStr,
    bpm,
    source,
    helperLabel,
    helperDraft,
    promptText,
    promptBpm,
    onBpmInput,
    onPromptChange,
    applyPromptBpm,
    applyHelperBpm,
    applyHelperIfEmpty,
    applyAudioEstimate,
    applyAudioBpm,
    resetForNewSong,
  };
}
