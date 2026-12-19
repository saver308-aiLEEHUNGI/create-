/**
 * 업로드 오디오 → WAV 변환 유틸 (클라이언트 전용)
 *
 * - WAV / FLAC / OGG / M4A(MP4) / MP3 파일 헤더에서 원본 샘플레이트를 판별한다 (기본 44100Hz).
 * - 이미 유효한 WAV(16/24-bit PCM · 44.1/48kHz)는 변환 없이 원본 그대로 반환한다.
 * - MP3·FLAC·M4A·OGG 등 비WAV(또는 정책 밖 WAV)는 원본 샘플레이트를 보존하는
 *   AudioContext({ sampleRate: origSr })로 디코딩한 뒤 24bit PCM WAV File 로 변환한다.
 */

import { parseWavHeader } from "./wav";

export const DEFAULT_SAMPLE_RATE = 44100;
export const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;

/** 허용 샘플레이트 범위 — AudioContext({ sampleRate }) 제한과 동일 */
function isValidSampleRate(sr: number): boolean {
  return typeof sr === "number" && Number.isFinite(sr) && sr >= 8000 && sr <= 192000 && Math.round(sr) === sr;
}

/**
 * 오디오 파일 앞부분(ArrayBuffer)의 헤더에서 원본 샘플레이트를 판별한다.
 * - WAV (RIFF/WAVE): fmt 청크의 sampleRate(uint32 LE)
 * - FLAC (fLaC): STREAMINFO 블록(메타데이터 블록 0)의 20비트 sampleRate
 * - OGG (OggS): Vorbis identification header / Opus(48000Hz)
 * - M4A / MP4 (ftyp): mdhd timescale · mp4a · esds(AudioSpecificConfig)
 * - MP3: ID3v2 태그를 건너뛴 뒤 MPEG Audio 프레임 동기(0xFFE0) → 버전/샘플레이트 인덱스
 * 판별하지 못하면 기본 44100Hz 를 반환한다.
 */
export function detectAudioSampleRate(ab: ArrayBuffer): number {
  const DEF = DEFAULT_SAMPLE_RATE;
  if (!ab || !ab.byteLength) return DEF;

  let u8: Uint8Array;
  let dv: DataView;
  try {
    u8 = new Uint8Array(ab);
    dv = new DataView(ab);
  } catch {
    return DEF;
  }
  const n = u8.length;

  const is = (p: number, s: string): boolean => {
    if (p < 0 || p + s.length > n) return false;
    for (let i = 0; i < s.length; i += 1) {
      if (u8[p + i] !== s.charCodeAt(i)) return false;
    }
    return true;
  };
  const u32le = (p: number): number => (p < 0 || p + 4 > n ? 0 : dv.getUint32(p, true));
  const u32be = (p: number): number => (p < 0 || p + 4 > n ? 0 : dv.getUint32(p, false));
  let sr = 0;

  /* 1) WAV (RIFF/WAVE) — fmt 청크의 sampleRate(uint32 LE) */
  if (is(0, "RIFF") && is(8, "WAVE")) {
    let p = 12;
    while (p + 8 <= n) {
      if (is(p, "fmt ") && p + 16 <= n) {
        sr = u32le(p + 12);
        break;
      }
      const csz = u32le(p + 4);
      if (csz < 0) break;
      p += 8 + csz + (csz & 1);
    }
    return isValidSampleRate(sr) ? sr : DEF;
  }

  /* 2) FLAC (fLaC) — STREAMINFO 블록(메타데이터 블록 0)의 20비트 sampleRate */
  if (is(0, "fLaC")) {
    if (n >= 4 + 4 + 18) {
      const btype = u8[4] & 0x7f;
      const blen = (u8[5] << 16) | (u8[6] << 8) | u8[7];
      if (btype === 0 && blen >= 18) {
        const s0 = 8;
        sr = ((u8[s0 + 10] & 0xff) << 12) | ((u8[s0 + 11] & 0xff) << 4) | (u8[s0 + 12] >> 4);
      }
    }
    return isValidSampleRate(sr) ? sr : DEF;
  }

  /* 3) OGG (OggS) — Vorbis identification header(0x01vorbis) 또는 Opus(OpusHead, 48000Hz) */
  if (is(0, "OggS")) {
    if (n > 27) {
      const pay = 27 + u8[26];
      if (pay + 16 <= n) {
        if (u8[pay] === 0x01 && is(pay + 1, "vorbis")) sr = u32le(pay + 12);
        else if (is(pay, "OpusHead")) sr = 48000;
      }
    }
    return isValidSampleRate(sr) ? sr : DEF;
  }

  /* 4) M4A / MP4 (ftyp) — 오디오 트랙의 mdhd timescale 또는 mp4a / esds(AudioSpecificConfig) */
  if (is(4, "ftyp")) {
    const ASC_FREQ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    let boxSr = 0;

    const parseAsc = (start: number, end: number): number => {
      if (start + 2 > end) return 0;
      const b0 = u8[start];
      const b1 = u8[start + 1];
      const idx = ((b0 & 0x07) << 1) | (b1 >> 7);
      if (idx === 15) {
        if (start + 5 > end) return 0;
        return ((b1 & 0x7f) << 17) | (u8[start + 2] << 9) | (u8[start + 3] << 1) | (u8[start + 4] >> 7);
      }
      return idx < ASC_FREQ.length ? ASC_FREQ[idx] : 0;
    };

    const parseEsds = (start: number, endIn: number): number => {
      let end = endIn;
      let p = start + 4; /* version/flags */
      let guard = 0;
      while (p < end && guard++ < 24) {
        const tag = u8[p++];
        let len = 0;
        let cnt = 0;
        while (p < end && cnt < 4) {
          const b = u8[p++];
          len = (len << 7) | (b & 0x7f);
          cnt += 1;
          if (!(b & 0x80)) break;
        }
        const e = Math.min(end, p + len);
        if (tag === 0x03) {
          if (p + 3 > e) break;
          const flags = u8[p + 2];
          let q = p + 3;
          if (flags & 0x80) q += 2;
          if (flags & 0x40 && q < e) q += 1 + u8[q];
          if (flags & 0x20) q += 2;
          p = Math.min(q, e);
          end = e;
          continue;
        }
        if (tag === 0x04) {
          p = Math.min(p + 13, e);
          end = e;
          continue;
        }
        if (tag === 0x05) return parseAsc(p, e);
        p = e;
      }
      return 0;
    };

    const hasSoun = (start: number, end: number): boolean => {
      for (let q = start; q + 16 <= end; q += 1) {
        if (u8[q] === 0x68 && u8[q + 1] === 0x64 && u8[q + 2] === 0x6c && u8[q + 3] === 0x72) {
          if (u8[q + 12] === 0x73 && u8[q + 13] === 0x6f && u8[q + 14] === 0x75 && u8[q + 15] === 0x6e) return true;
        }
      }
      return false;
    };

    const walk = (start: number, end: number, depth: number): void => {
      if (boxSr || depth > 8) return;
      let p = start;
      while (p + 8 <= end) {
        let sz = u32be(p);
        let hdr = 8;
        if (sz === 1) {
          if (p + 16 > end) break;
          sz = u32be(p + 8) * 4294967296 + u32be(p + 12);
          hdr = 16;
        } else if (sz === 0) {
          sz = end - p;
        }
        if (sz < hdr || p + sz > end) break;
        const tp = p + 4;
        if (is(tp, "mdhd")) {
          const v = u8[p + hdr];
          const ts = u32be(p + hdr + (v === 1 ? 20 : 12));
          if (isValidSampleRate(ts)) {
            boxSr = ts;
            return;
          }
        } else if (is(tp, "mp4a")) {
          const d = p + hdr;
          if (d + 28 <= p + sz) {
            const asr = u32be(d + 24) >>> 16;
            if (isValidSampleRate(asr)) {
              boxSr = asr;
              return;
            }
          }
          walk(d + 28, p + sz, depth + 1);
        } else if (is(tp, "esds")) {
          const esr = parseEsds(p + hdr, p + sz);
          if (isValidSampleRate(esr)) {
            boxSr = esr;
            return;
          }
        } else if (["moov", "trak", "mdia", "minf", "stbl", "wave"].some((t) => is(tp, t))) {
          if (!is(tp, "trak") || hasSoun(p + hdr, p + sz)) walk(p + hdr, p + sz, depth + 1);
        } else if (is(tp, "stsd")) {
          walk(p + hdr + 8, p + sz, depth + 1);
        }
        p += sz;
      }
    };

    walk(0, n, 0);
    return isValidSampleRate(boxSr) ? boxSr : DEF;
  }

  /* 5) MP3 — ID3v2 스킵 후 MPEG Audio 프레임 동기(0xFFE0)를 찾고 연속 2프레임으로 확인 */
  let start = 0;
  if (is(0, "ID3") && n >= 10) {
    const tagSz = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
    start = 10 + tagSz + (u8[5] & 0x10 ? 10 : 0);
    if (!(start >= 0 && start < n - 4)) start = 0;
  }
  const BR1_L1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
  const BR1_L2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
  const BR1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const BR2_L1 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
  const BR2_L2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const BR2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

  const mp3Frame = (f: number): { sr: number; ver: number; layer: number; len: number } | null => {
    if (f + 4 > n) return null;
    if (u8[f] !== 0xff || (u8[f + 1] & 0xe0) !== 0xe0) return null;
    const ver = (u8[f + 1] >> 3) & 3; /* 0=MPEG2.5, 2=MPEG2, 3=MPEG1 */
    const layer = (u8[f + 1] >> 1) & 3; /* 1=Layer III, 2=Layer II, 3=Layer I */
    if (ver === 1 || layer === 0) return null;
    const brIdx = (u8[f + 2] >> 4) & 0xf;
    const srIdx = (u8[f + 2] >> 2) & 3;
    const pad = (u8[f + 2] >> 1) & 1;
    if (!brIdx || brIdx === 15 || srIdx === 3) return null;
    const base = [44100, 48000, 32000][srIdx];
    const msr = ver === 3 ? base : ver === 2 ? base / 2 : base / 4;
    if (!isValidSampleRate(msr)) return null;
    let br: number;
    if (layer === 3) br = (ver === 3 ? BR1_L1 : BR2_L1)[brIdx];
    else if (layer === 2) br = (ver === 3 ? BR1_L2 : BR2_L2)[brIdx];
    else br = (ver === 3 ? BR1_L3 : BR2_L3)[brIdx];
    if (!br) return null;
    let flen: number;
    if (layer === 3) flen = (Math.floor((12 * br * 1000) / msr) + pad) * 4;
    else if (layer === 1 && ver !== 3) flen = Math.floor((72 * br * 1000) / msr) + pad;
    else flen = Math.floor((144 * br * 1000) / msr) + pad;
    if (flen < 24) return null;
    return { sr: msr, ver, layer, len: flen };
  };

  const limit = Math.min(n - 4, start + 1048576);
  let single = 0;
  for (let fp = start; fp <= limit; fp += 1) {
    if (u8[fp] !== 0xff) continue;
    const f1 = mp3Frame(fp);
    if (!f1) continue;
    const f2 = mp3Frame(fp + f1.len);
    if (f2 && f2.sr === f1.sr && f2.ver === f1.ver && f2.layer === f1.layer) return f1.sr;
    if (!single) single = f1.sr;
  }
  return isValidSampleRate(single) ? single : DEF;
}

interface DecodedAudio {
  numberOfChannels: number;
  sampleRate: number;
  length: number;
  getChannelData(channel: number): Float32Array;
}

type AudioContextCtor = new (options?: { sampleRate?: number }) => AudioContext;

/**
 * 원본 샘플레이트를 그대로 쓰는 임시 AudioContext 로 디코딩한다.
 * (48kHz PC 장치에서도 44.1kHz 원본이 44.1kHz AudioBuffer 로 보존된다)
 */
function decodeWithOriginalRate(ab: ArrayBuffer, sr: number): Promise<DecodedAudio> {
  return new Promise<DecodedAudio>((resolve, reject) => {
    const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
    const ACtor = w.AudioContext ?? w.webkitAudioContext;
    if (!ACtor) {
      reject(new Error("이 브라우저에서는 오디오 변환을 지원하지 않습니다."));
      return;
    }

    let tmp: AudioContext | null = null;
    try {
      tmp = new ACtor({ sampleRate: sr });
      if (Math.round(tmp.sampleRate) !== Math.round(sr)) {
        const mismatch = tmp;
        tmp = null;
        void mismatch.close().catch(() => {});
      }
    } catch {
      tmp = null;
    }

    let ctx: AudioContext;
    let owned = false;
    try {
      if (tmp) {
        ctx = tmp;
        owned = true;
      } else {
        ctx = new ACtor();
      }
    } catch (err) {
      reject(err instanceof Error ? err : new Error("AudioContext 생성에 실패했습니다."));
      return;
    }

    let done = false;
    const finish = (buf: DecodedAudio) => {
      if (done) return;
      done = true;
      if (owned) void ctx.close().catch(() => {});
      resolve(buf);
    };
    const fail = (err: unknown) => {
      if (done) return;
      done = true;
      if (owned) void ctx.close().catch(() => {});
      reject(err instanceof Error ? err : new Error("오디오 파일을 디코딩하지 못했습니다."));
    };

    try {
      const p = ctx.decodeAudioData(ab.slice(0), (buf) => finish(buf), (err) => fail(err));
      if (p && typeof p.then === "function") {
        p.then(finish, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}

/** AudioBuffer(Float32 채널) → 24bit PCM WAV Blob */
export function encodeWav24(buf: DecodedAudio): Blob {
  const nCh = buf.numberOfChannels;
  const sr = buf.sampleRate;
  const len = buf.length;
  const bytes = 3;
  const dataBytes = len * nCh * bytes;
  const ab = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(ab);
  const ws = (off: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) v.setUint8(off + i, str.charCodeAt(i));
  };
  ws(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  ws(8, "WAVE");
  ws(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); /* PCM */
  v.setUint16(22, nCh, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * nCh * bytes, true);
  v.setUint16(32, nCh * bytes, true);
  v.setUint16(34, 24, true);
  ws(36, "data");
  v.setUint32(40, dataBytes, true);

  const out = new Uint8Array(ab);
  const chans: Float32Array[] = [];
  for (let c = 0; c < nCh; c += 1) chans.push(buf.getChannelData(c));

  let off = 44;
  for (let i = 0; i < len; i += 1) {
    for (let c = 0; c < nCh; c += 1) {
      let s = chans[c][i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      const iv = Math.round(s * 8388607);
      out[off] = iv & 255;
      out[off + 1] = (iv >> 8) & 255;
      out[off + 2] = (iv >> 16) & 255;
      off += 3;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}

/** 업로드 파일명을 .wav 확장자로 바꾼다 (서버 filename 최소 5자 조건 충족) */
export function wavFileName(name: string): string {
  const base = (name || "upload").trim() || "upload";
  const replaced = /\.[^.\\/]+$/.test(base) ? base.replace(/\.[^.\\/]+$/, ".wav") : `${base}.wav`;
  return replaced.length >= 5 ? replaced : `${replaced.replace(/\.wav$/i, "")}_track.wav`;
}

/** 이미 유효한(그대로 올려도 되는) PCM WAV 인지 */
function isPolicyWav(header: ReturnType<typeof parseWavHeader>): boolean {
  return (
    header.ok &&
    header.audioFormat === 1 &&
    (header.bitDepth === 16 || header.bitDepth === 24) &&
    (header.sampleRate === 44100 || header.sampleRate === 48000)
  );
}

/**
 * 업로드 전처리 — 유효한 WAV 는 그대로 반환하고, 비WAV(MP3·FLAC·M4A·OGG 등)는
 * 원본 샘플레이트를 보존해 24bit PCM WAV File 로 변환해 반환한다.
 */
export async function ensureWavFile(file: File): Promise<File> {
  /* 1) 파일 앞부분으로 WAV 헤더 검사 */
  let header: ReturnType<typeof parseWavHeader> | null = null;
  try {
    const head = await file.slice(0, 4096).arrayBuffer();
    header = parseWavHeader(head);
  } catch {
    header = null;
  }
  if (header && isPolicyWav(header)) return file;

  /* 2) 비WAV → 원본 샘플레이트 보존 디코딩 → 24bit WAV 인코딩 */
  let ab: ArrayBuffer;
  try {
    ab = await file.arrayBuffer();
  } catch {
    throw new Error(`'${file.name}' 파일을 읽지 못했어요.`);
  }
  const origSr = detectAudioSampleRate(ab);
  let decoded: DecodedAudio;
  try {
    decoded = await decodeWithOriginalRate(ab, origSr);
  } catch {
    throw new Error(`'${file.name}' 오디오를 변환하지 못했어요. 지원하지 않는 형식이거나 손상된 파일일 수 있어요.`);
  }
  const blob = encodeWav24(decoded);
  return new File([blob], wavFileName(file.name), { type: "audio/wav", lastModified: Date.now() });
}
