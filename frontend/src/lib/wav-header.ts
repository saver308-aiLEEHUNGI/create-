/** WAV 헤더(RIF·fmt·data 청크)에서 재생 시간 계산에 필요한 값만 뽑는다. */
export interface WavInfo {
  /** 초당 바이트 수 (byteRate) */
  byteRate: number;
  /** 샘플 프레임 크기 (blockAlign) */
  blockAlign: number;
  /** 오브젝트 시작 기준 PCM 데이터 시작 오프셋 */
  dataOffset: number;
  /** PCM 데이터 크기(바이트). 스트리밍 WAV 처럼 0/비정상 값이면 0 이하일 수 있다. */
  dataSize: number;
}

function u32(bytes: Uint8Array, i: number): number {
  return ((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8) | ((bytes[i + 2] ?? 0) << 16) | ((bytes[i + 3] ?? 0) << 24)) >>> 0;
}

function tag(bytes: Uint8Array, i: number): string {
  return String.fromCharCode(bytes[i] ?? 0, bytes[i + 1] ?? 0, bytes[i + 2] ?? 0, bytes[i + 3] ?? 0);
}

export function parseWavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null;
  if (tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "WAVE") return null;

  let byteRate = 0;
  let blockAlign = 0;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = tag(bytes, pos);
    const size = u32(bytes, pos + 4);
    if (id === "fmt ") {
      if (pos + 8 + 14 > bytes.length) break;
      byteRate = u32(bytes, pos + 8 + 8);
      blockAlign = (bytes[pos + 8 + 12] ?? 0) | ((bytes[pos + 8 + 13] ?? 0) << 8);
    } else if (id === "data") {
      if (byteRate <= 0) break;
      return { byteRate, blockAlign: blockAlign || 1, dataOffset: pos + 8, dataSize: size };
    }
    // RIFF 청크는 2바이트 경계로 정렬된다.
    pos += 8 + size + (size % 2);
  }
  return null;
}
