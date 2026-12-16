/**
 * WAV 헤더 검사 — 업로드 접수 시 실제 파일 앞부분(4KB range GET)만 읽어
 * "무손실 WAV 16/24-bit · 44.1/48kHz" 정책을 서버에서 강제한다.
 * 브라우저 Web Audio 로 원본을 다시 인코딩한 MP3/WEBM 이 올라오는 것을 막는 것이 목적.
 */

export const WAV_POLICY = {
  maxBytes: 150 * 1024 * 1024, // 150MB
  maxVocalSec: 360, // 보컬곡 6분
  maxInstrumentalSec: 600, // 경음악 10분
  allowedBitDepth: [16, 24],
  minSampleRate: 44100,
  maxSampleRate: 48000,
  allowedSampleRates: [44100, 48000],
} as const;

export interface WavHeader {
  ok: boolean;
  audioFormat: number | null; // 1 = PCM, 3 = IEEE float
  channels: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  dataBytes: number | null;
  durationSec: number | null;
  error: string | null;
}

const EMPTY: WavHeader = {
  ok: false,
  audioFormat: null,
  channels: null,
  sampleRate: null,
  bitDepth: null,
  dataBytes: null,
  durationSec: null,
  error: "WAV 헤더를 읽지 못했습니다.",
};

function readAscii(view: DataView, offset: number, length: number): string {
  let s = "";
  for (let i = 0; i < length; i += 1) s += String.fromCharCode(view.getUint8(offset + i));
  return s;
}

export function parseWavHeader(input: Uint8Array | ArrayBuffer): WavHeader {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 44) return { ...EMPTY, error: "파일이 너무 작습니다(44바이트 미만)." };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    return { ...EMPTY, error: "RIFF/WAVE 컨테이너가 아닙니다. (MP3·M4A·WEBM 불가)" };
  }

  let offset = 12;
  let audioFormat: number | null = null;
  let channels: number | null = null;
  let sampleRate: number | null = null;
  let bitDepth: number | null = null;
  let dataBytes: number | null = null;
  let byteRate: number | null = null;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (chunkId === "fmt " && body + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      byteRate = view.getUint32(body + 8, true);
      bitDepth = view.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE(0xFFFE) 은 서브포맷 GUID 첫 2바이트가 실제 포맷
      if (audioFormat === 0xfffe && body + 26 <= bytes.byteLength) {
        audioFormat = view.getUint16(body + 24, true);
      }
    } else if (chunkId === "data") {
      dataBytes = chunkSize;
      break;
    }

    // 청크는 짝수 바이트 정렬
    offset = body + chunkSize + (chunkSize % 2);
  }

  if (audioFormat === null || sampleRate === null || bitDepth === null) {
    return { ...EMPTY, error: "fmt 청크를 찾지 못했습니다." };
  }
  if (dataBytes === null) {
    return { ...EMPTY, error: "data 청크를 찾지 못했습니다." };
  }

  const durationSec = byteRate && byteRate > 0 ? dataBytes / byteRate : null;

  return {
    ok: true,
    audioFormat,
    channels,
    sampleRate,
    bitDepth,
    dataBytes,
    durationSec: durationSec === null ? null : Math.round(durationSec * 100) / 100,
    error: null,
  };
}

export interface WavPolicyResult {
  ok: boolean;
  errors: string[];
  durationSec: number | null;
}

/** 업로드 정책 검증: 포맷/비트뎁스/샘플레이트/길이/용량 */
export function validateWavAgainstPolicy(
  header: WavHeader,
  opts: { fileSizeBytes: number; genre: string },
): WavPolicyResult {
  const errors: string[] = [];

  if (!header.ok) errors.push(header.error ?? "WAV 헤더 오류");
  if (header.ok && header.audioFormat !== 1) {
    errors.push("PCM WAV만 업로드할 수 있습니다(32-bit float는 마스터 결과물 전용).");
  }
  if (header.ok && header.bitDepth !== null && !WAV_POLICY.allowedBitDepth.includes(header.bitDepth as 16 | 24)) {
    errors.push(`16/24-bit WAV만 가능합니다(현재 ${header.bitDepth}-bit).`);
  }
  if (header.ok && header.sampleRate !== null && !WAV_POLICY.allowedSampleRates.includes(header.sampleRate as 44100 | 48000)) {
    errors.push(`44.1kHz 또는 48kHz WAV만 가능합니다(현재 ${header.sampleRate}Hz).`);
  }
  if (opts.fileSizeBytes > WAV_POLICY.maxBytes) {
    errors.push(`파일은 150MB 이하여야 합니다(현재 ${(opts.fileSizeBytes / 1024 / 1024).toFixed(1)}MB).`);
  }

  const limit = opts.genre.includes("연주") || opts.genre.includes("경음악")
    ? WAV_POLICY.maxInstrumentalSec
    : WAV_POLICY.maxVocalSec;
  if (header.durationSec !== null && header.durationSec > limit) {
    errors.push(
      `곡 길이는 ${opts.genre.includes("연주") || opts.genre.includes("경음악") ? "경음악 10분" : "보컬곡 6분"} 이하여야 합니다(현재 ${Math.round(header.durationSec)}초).`,
    );
  }
  if (header.durationSec !== null && header.durationSec < 20) {
    errors.push("20초 미만 파일은 심사 곡으로 접수할 수 없습니다.");
  }

  return { ok: errors.length === 0, errors, durationSec: header.durationSec };
}
