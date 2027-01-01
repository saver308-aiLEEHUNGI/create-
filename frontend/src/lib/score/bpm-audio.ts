"use client";
/**
 * 🎧 음원 파일 → 예상 BPM (브라우저 Web Audio · /score 음원 업로드 직후 1~2초 안에)
 *  · WAV: 앞 24MB 만 읽어 PCM(8/16/24/32비트·float32)을 직접 풀어 모노로 만든 뒤 추정 (긴 파일도 메모리 적게)
 *  · MP3 등: 앞 12MB 를 Web Audio(AudioContext.decodeAudioData)로 풀어 모노로 만든 뒤 추정
 *  · 실패하면 null — 화면은 조용히 "BPM 칸 비움(자동)" 으로 둔다
 */
import { estimateBpmFromSamples, wavBytesToMono } from "./bpm-auto";

export { wavBytesToMono } from "./bpm-auto";

const MAX_ANALYZE_SEC = 90;
const WAV_HEAD_BYTES = 24 * 1024 * 1024;
const COMPRESSED_HEAD_BYTES = 12 * 1024 * 1024;

function readHead(file: Blob, maxBytes: number): Promise<ArrayBuffer> {
  return file.slice(0, Math.min(maxBytes, file.size)).arrayBuffer();
}

/** 음원 파일 → 예상 BPM (60~180). 3초 미만이거나 읽기 실패·박자를 못 찾으면 null. */
export async function estimateBpmFromFile(file: File): Promise<number | null> {
  if (typeof window === "undefined" || !file) return null;
  const ext = /\.([A-Za-z0-9]+)\s*$/.exec(file.name)?.[1]?.toLowerCase() ?? "";
  try {
    if (ext === "wav") {
      const head = await readHead(file, WAV_HEAD_BYTES);
      const w = wavBytesToMono(new Uint8Array(head));
      return w ? estimateBpmFromSamples(w.samples, w.sampleRate) : null;
    }
    const Ctx: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    const head = await readHead(file, COMPRESSED_HEAD_BYTES);
    const ctx = new Ctx();
    try {
      const ab = await ctx.decodeAudioData(head.slice(0));
      const sr = ab.sampleRate;
      const ch = ab.getChannelData(0);
      const max = Math.min(ch.length, Math.floor(sr * MAX_ANALYZE_SEC));
      if (max < sr * 3) return null;
      return estimateBpmFromSamples(ch.subarray(0, max) as Float32Array, sr);
    } finally {
      try {
        await ctx.close();
      } catch {
        /* noop */
      }
    }
  } catch {
    return null;
  }
}
