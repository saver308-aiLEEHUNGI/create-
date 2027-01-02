"use client";
/**
 * 🎤 수노 보컬 스템 올리기 (필수) — 악보 만들기(/score · 내 방 ScorePanel) 공용 상자.
 *  · 바로 옆 [📖 받는 법 (모바일 · PC)] 상세 가이드(VocalStemGuideButton)
 *  · 원곡(코드·박자·반주) / 보컬 스템(음정·가사) 역할 한 줄 안내
 *  · WAV/MP3 · 80MB 이하 → POST /api/score/stem 으로 서명받아 R2 에 바로 올린다 (취소 버튼 있음)
 *  · 빠뜨림 방지: 안 올렸으면 만들기 버튼이 잠기고 안내가 뜨며, 「보컬 스템 없이 진행」 체크로 통과할 수 있다
 *    (수노 Pro 가 아니거나 본인 녹음곡·연주곡이 영원히 막히지 않게)
 *  · 곡을 바꾸면 부모가 key 를 바꿔 이 상자를 새로 만든다 — 그래서 올리던 파일이 늦게 끝나도 새 곡에 섞이지 않는다
 */
import { useEffect, useRef, useState } from "react";
import VocalStemGuideButton from "./VocalStemGuide";
import { scoreFetch } from "@/lib/score/client";
import {
  VOCAL_STEM_MAX_BYTES,
  VOCAL_STEM_PICK,
  VOCAL_STEM_ROLE_NOTE,
  VOCAL_STEM_SKIP_LABEL,
} from "@/lib/score/vocal-stem-guide";

export type VocalStemState =
  | { status: "uploading"; name: string; progress: number }
  | { status: "done"; name: string; key: string }
  | { status: "error"; name: string; msg: string };

const STEM_ERR: Record<string, string> = {
  login: "로그인 후 보컬 스템을 올릴 수 있습니다.",
  bad_stem_type: "보컬 스템은 WAV 또는 MP3 파일만 올릴 수 있습니다.",
  too_big_stem: "보컬 스템 파일이 너무 큽니다(80MB 이하).",
  bad_request: "보컬 스템 업로드 정보가 올바르지 않습니다. 다시 올려 주세요.",
  server: "보컬 스템 업로드 준비에 실패했습니다. 잠시 뒤 다시 시도해 주세요.",
};

function uploadToPutUrl(
  url: string,
  file: File,
  contentType: string,
  onProgress: (pct: number) => void,
  onXhr: (xhr: XMLHttpRequest) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr);
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`업로드 실패 (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("업로드 중 네트워크 오류가 났습니다."));
    xhr.onabort = () => reject(Object.assign(new Error("업로드를 취소했습니다."), { name: "AbortError" }));
    xhr.send(file);
  });
}

export default function VocalStemBox({
  value,
  onChange,
  skip,
  onSkipChange,
  idPrefix = "score",
}: {
  value: VocalStemState | null;
  onChange: (s: VocalStemState | null) => void;
  skip: boolean;
  onSkipChange: (v: boolean) => void;
  idPrefix?: string;
}) {
  const aliveRef = useRef(true);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  /* 올릴 때마다 번호를 올린다 — 취소한 업로드(run 번호가 낡음)는 준비 응답이 늦게 와도 진행률·완료를 쓰지 못한다 */
  const runRef = useRef(0);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      try {
        xhrRef.current?.abort();
      } catch {
        /* noop */
      }
    };
  }, []);

  async function pick(f: File | null) {
    if (!f) return;
    const run = ++runRef.current;
    const current = () => aliveRef.current && run === runRef.current;
    const ext = /\.([A-Za-z0-9]+)\s*$/.exec(f.name)?.[1]?.toLowerCase();
    if (ext !== "wav" && ext !== "mp3") {
      onChange({ status: "error", name: f.name, msg: STEM_ERR.bad_stem_type });
      return;
    }
    if (f.size > VOCAL_STEM_MAX_BYTES) {
      onChange({ status: "error", name: f.name, msg: STEM_ERR.too_big_stem });
      return;
    }
    onChange({ status: "uploading", name: f.name, progress: 0 });
    const r = await scoreFetch<{ ok?: boolean; code?: string; key?: string; putUrl?: string; contentType?: string }>("/api/score/stem", {
      method: "POST",
      body: JSON.stringify({ name: f.name, size: f.size }),
    });
    if (!current()) return;
    if (!r.ok || !r.data?.ok || !r.data.putUrl || !r.data.key) {
      onChange({ status: "error", name: f.name, msg: STEM_ERR[r.data?.code ?? ""] ?? STEM_ERR.server });
      return;
    }
    try {
      await uploadToPutUrl(
        r.data.putUrl,
        f,
        r.data.contentType ?? "audio/mpeg",
        (pct) => {
          if (current()) onChange({ status: "uploading", name: f.name, progress: pct });
        },
        (xhr) => {
          xhrRef.current = xhr;
        },
      );
      if (!current()) return;
      onChange({ status: "done", name: f.name, key: r.data.key });
      onSkipChange(false);
    } catch (e) {
      if (!current() || (e as Error).name === "AbortError") return;
      onChange({ status: "error", name: f.name, msg: (e as Error).message || "업로드에 실패했습니다." });
    }
  }

  function cancelUpload() {
    runRef.current++;
    try {
      xhrRef.current?.abort();
    } catch {
      /* noop */
    }
    xhrRef.current = null;
    onChange(null);
  }

  const uploading = value?.status === "uploading";
  const done = value?.status === "done";

  return (
    <div className="vsg-stem-box" data-vocal-stem-box data-vocal-stem-status={value?.status ?? "empty"}>
      <div className="vsg-stem-head">
        <span className="vsg-stem-title">
          🎤 수노 보컬 스템 올리기
          <span className="vsg-required" data-vocal-stem-badge>
            필수
          </span>
        </span>
        <VocalStemGuideButton />
      </div>
      <p className="vsg-stem-sub">WAV / MP3 · 80MB 이하 · 수노에서 받은 보컬 스템 파일을 올려 주세요</p>
      <p className="vsg-role" data-vocal-stem-role>
        {VOCAL_STEM_ROLE_NOTE}
      </p>
      <div className="vsg-stem-row">
        <label className="btn-sub cursor-pointer px-2.5 py-1 text-[0.74rem]">
          {VOCAL_STEM_PICK}
          <input
            type="file"
            accept=".wav,.mp3,audio/wav,audio/mpeg"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              void pick(f);
            }}
            disabled={uploading}
            data-vocal-stem-file
            data-score-stem-file
          />
        </label>
        {uploading ? (
          <>
            <span className="text-[0.72rem] font-semibold text-primary" role="status">
              업로드 중… {value.progress}% ({value.name})
            </span>
            <button type="button" className="btn-sub px-2 py-0.5 text-[0.68rem]" onClick={() => cancelUpload()} data-vocal-stem-cancel>
              취소
            </button>
          </>
        ) : null}
        {done ? (
          <>
            <span className="text-[0.74rem] font-semibold text-good" data-vocal-stem-done data-score-stem-done>
              ✅ {value.name} 올림 — 악보 만들기 때 함께 씁니다
            </span>
            <button type="button" className="btn-sub px-2 py-0.5 text-[0.68rem]" onClick={() => onChange(null)} data-vocal-stem-clear>
              빼기
            </button>
          </>
        ) : null}
        {value?.status === "error" ? (
          <span className="text-[0.72rem] font-semibold text-danger" role="alert" data-vocal-stem-error>
            {value.msg}
          </span>
        ) : null}
      </div>
      {!done ? (
        <label className="vsg-skip" data-vocal-stem-skip-line>
          <input type="checkbox" checked={skip} onChange={(e) => onSkipChange(e.target.checked)} data-vocal-stem-skip id={`${idPrefix}-stem-skip`} />
          <span>{VOCAL_STEM_SKIP_LABEL}</span>
        </label>
      ) : null}
    </div>
  );
}
