/**
 * 완곡 가사 영상 — 가사 싱크(스케줄)·유튜브 메타 도우미 (순수 함수, 서버·브라우저 공용).
 * · LRC 파서(한 줄 여러 타임스탬프 · [ti:]/[ar:] 등 메타 무시)
 * · 줄별 직접 시간(manual) · 균등 자동 배분(even, 줄당 최소 2초 보장) 폴백
 * · 한·영 2줄 병행(lines[i].text / text_en)
 * 서버(/api/video)와 화면(VideoPanel)이 같은 함수로 미리보기·저장을 계산한다.
 */

export interface LyricLine {
  /** 시작 시각(초, 원곡 전체 기준 = 영상 시각) */
  t: number;
  /** 끝 시각(초). 다음 줄 시작 또는 곡 끝 */
  end: number;
  text: string;
  text_en: string;
}

export type SyncMode = "lrc" | "manual" | "even";

export interface ScheduleInput {
  lyrics: string;
  lyricsEn?: string;
  /** 줄별 시작 시간(초). manual 일 때 사용. null/비어 있으면 균등 배분으로 폴백 */
  times?: Array<number | null> | null;
  mode?: SyncMode | null;
  duration: number;
}

export type ScheduleResult =
  | { ok: true; lines: LyricLine[]; mode: SyncMode }
  | { ok: false; code: "bad_lyrics" | "too_many_lines" | "too_long" };

export const MAX_LINES = 120;
export const MAX_LINE_CHARS = 160;
export const MAX_TOTAL_CHARS = 9000;

const round2 = (n: number) => Math.round(n * 100) / 100;

const LRC_TAG = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

/**
 * 수노 가사 칸에 흔히 들어 있는 구간 태그 줄 — `[Verse 1]`, `[Chorus]`, `[Outro]` 등.
 * 괄호만으로 된 줄은 자막·가사 판정에서 뺀다(가사 칸 글은 그대로 두고 자막과 판정에서만 제외).
 * 실제 가사인 `(oh oh)` 같은 괄호 줄은 자동으로 빼지 않는다(둥근 괄호·소괄호는 대상 아님).
 */
export const isSectionTagLine = (line: string): boolean => /^\s*(?:\[[^\]]*\]\s*)+$/.test(String(line ?? ""));

/** 줄 맨 앞에 붙은 구간 태그("[Chorus] 사랑해" 의 "[Chorus]")만 떼어 낸다. 가사 뒷부분은 그대로 둔다. */
export const stripLeadingSectionTags = (line: string): string =>
  String(line ?? "")
    .replace(/^(?:\s*\[[^\]]*\])+\s*/, "")
    .trim();

/** LRC 텍스트 → [{t, text}] (시간 오름차순). 타임스탬프 없는 줄·메타 태그는 무시한다. */
export function parseLrc(input: string): Array<{ t: number; text: string }> {
  const out: Array<{ t: number; text: string }> = [];
  const raw = String(input ?? "").replace(/\r\n?/g, "\n");
  for (const line of raw.split("\n")) {
    const tags: number[] = [];
    LRC_TAG.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LRC_TAG.exec(line)) !== null) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const fracRaw = m[3] ?? "";
      const frac = fracRaw ? Number(fracRaw) / Math.pow(10, fracRaw.length) : 0;
      const t = min * 60 + sec + frac;
      if (Number.isFinite(t) && t >= 0) tags.push(t);
    }
    if (!tags.length) continue;
    const text = stripLeadingSectionTags(line.replace(LRC_TAG, "").replace(/\s+/g, " ").trim());
    if (!text || isSectionTagLine(text)) continue;
    for (const t of tags) out.push({ t: round2(t), text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** 일반 가사 텍스트 → 줄 배열(빈 줄 제거 · 앞뒤 공백 제거) */
export function splitLyricLines(text: string): string[] {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => stripLeadingSectionTags(l.replace(/\s+/g, " ").trim()))
    .filter((l) => l.length > 0 && !isSectionTagLine(l));
}

/** 영어 병행 가사 → 한글 줄 번호에 맞춘 배열. 줄 수가 정확히 같으면 빈 줄도 자리로 인정한다(번역이 빈 줄이면 뒤가 한 줄씩 밀리던 문제). */
export function alignEnglishLines(textEn: string, count: number): string[] {
  const raw = String(textEn ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => !isSectionTagLine(l));
  return raw.length === count ? raw : raw.filter((l) => l.length > 0);
}

/** 균등 배분 시작 시각(초) — 첫 줄은 0초, 마지막 줄은 duration 직전. */
export function evenTimes(count: number, duration: number): number[] {
  if (count <= 0) return [];
  const d = Math.max(0, Number(duration) || 0);
  return Array.from({ length: count }, (_, i) => round2((d * i) / count));
}

export function isLrcText(text: string): boolean {
  return /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(String(text ?? ""));
}

// ------------------------------------------------------------- SRT·파일 불러오기 ----
const SRT_TIME = /(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})/;

/** SRT 자막 텍스트인가 (00:00:12,300 --> 00:00:15,000) */
export function isSrtText(text: string): boolean {
  return SRT_TIME.test(String(text ?? ""));
}

const srtSec = (h: string, m: string, s: string, f: string) =>
  round2(Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(f) / Math.pow(10, f.length));

/** SRT → [{t, end, text}] (시간 오름차순). 번호 줄·HTML 태그(<i>)·ASS 태그({\an8})는 걷어낸다. */
export function parseSrt(input: string): Array<{ t: number; end: number; text: string }> {
  const raw = String(input ?? "").replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const out: Array<{ t: number; end: number; text: string }> = [];
  for (const block of raw.split(/\n{2,}/)) {
    const rows = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    if (!rows.length) continue;
    const ti = rows.findIndex((l) => SRT_TIME.test(l));
    if (ti < 0) continue;
    const m = SRT_TIME.exec(rows[ti]);
    if (!m) continue;
    const t = srtSec(m[1], m[2], m[3], m[4]);
    const end = srtSec(m[5], m[6], m[7], m[8]);
    const text = rows
      .slice(ti + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text || !Number.isFinite(t)) continue;
    out.push({ t, end: Number.isFinite(end) && end > t ? end : t, text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** 초 → LRC 타임코드 [mm:ss.xx] */
export function formatLrcTime(sec: number): string {
  const cs = Math.max(0, Math.round((Number(sec) || 0) * 100));
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}]`;
}

/** SRT → LRC 텍스트 (기존 LRC 타임코드 파이프라인을 그대로 재사용한다) */
export function srtToLrc(input: string): string {
  return parseSrt(input)
    .map((p) => `${formatLrcTime(p.t)}${p.text}`)
    .join("\n");
}

export type LyricsFormat = "lrc" | "srt" | "text";

export function detectLyricsFormat(text: string): LyricsFormat {
  if (isSrtText(text)) return "srt";
  if (isLrcText(text)) return "lrc";
  return "text";
}

/**
 * 가사 파일 바이트 → 문자열. UTF-8 우선(엄격) → 실패하면 EUC-KR/CP949 자동 폴백.
 * 어르신·초보자가 메모장 기본 저장(ANSI/CP949)으로 올린 .txt 도 읽히게 한다.
 */
export function decodeLyricsBuffer(buf: ArrayBuffer): { text: string; encoding: "utf-8" | "euc-kr" } {
  const bytes = new Uint8Array(buf);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ""), encoding: "utf-8" };
  } catch {
    /* UTF-8 이 아니면 EUC-KR(CP949) 로 */
  }
  try {
    const text = new TextDecoder("euc-kr").decode(bytes);
    return { text: text.replace(/^\uFEFF/, ""), encoding: "euc-kr" };
  } catch {
    return { text: new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, ""), encoding: "utf-8" };
  }
}

/** 불러온 가사 글 → 화면·API 가 쓰는 형식으로 정리 (.srt 는 LRC 타임코드로 바꿔 넣는다) */
export function importLyricsText(raw: string): { lyrics: string; mode: SyncMode; format: LyricsFormat; count: number } {
  const fmt = detectLyricsFormat(raw);
  if (fmt === "srt") {
    const lrc = srtToLrc(raw);
    return { lyrics: lrc, mode: "lrc", format: "srt", count: parseLrc(lrc).length };
  }
  if (fmt === "lrc") {
    return { lyrics: String(raw ?? "").trim(), mode: "lrc", format: "lrc", count: parseLrc(raw).length };
  }
  const text = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join("\n");
  return { lyrics: text, mode: "even", format: "text", count: splitLyricLines(text).length };
}

/**
 * 가사 + (선택) 영어 병행 + (선택) 줄별 시간 → 최종 자막 스케줄.
 * mode 를 주지 않으면 LRC 태그가 있을 때만 LRC 로, 아니면 even 으로 처리한다.
 */
export function buildLyricSchedule(input: ScheduleInput): ScheduleResult {
  const duration = Number(input.duration);
  if (!Number.isFinite(duration) || duration <= 0) return { ok: false, code: "bad_lyrics" };
  const lyrics = String(input.lyrics ?? "").replace(/\r\n?/g, "\n").trim();
  const wantedMode = input.mode ?? null;
  if (!lyrics) return { ok: true, lines: [], mode: wantedMode === "lrc" || wantedMode === "manual" ? wantedMode : "even" };
  if (lyrics.length > MAX_TOTAL_CHARS) return { ok: false, code: "too_long" };

  let texts: string[] = [];
  let starts: number[] = [];
  let mode: SyncMode = "even";

  if (wantedMode === "lrc" || (!wantedMode && isLrcText(lyrics))) {
    mode = "lrc";
    const parsed = parseLrc(lyrics);
    if (!parsed.length) return { ok: false, code: "bad_lyrics" };
    texts = parsed.map((p) => p.text);
    starts = parsed.map((p) => Math.min(Math.max(0, p.t), Math.max(0, duration - 0.2)));
    if (starts.some((v, i) => i > 0 && v < starts[i - 1] - 0.001)) return { ok: false, code: "bad_lyrics" };
  } else {
    // LRC 를 불러온 뒤 줄별 시간을 고친 경우 — [00:12.30]·[ti:] 태그가 자막에 찍히지 않게 가사만 꺼낸다
    texts = isLrcText(lyrics) ? parseLrc(lyrics).map((p) => p.text) : splitLyricLines(lyrics);
    if (!texts.length) return { ok: false, code: "bad_lyrics" };
    if (wantedMode === "manual" && Array.isArray(input.times) && input.times.length > 0) {
      const ts = texts.map((_, i) => {
        const v = input.times?.[i];
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      });
      const valid = ts.filter((v): v is number => v !== null);
      if (valid.length > 0) {
        // 하나라도 범위 밖이거나 순서가 뒤집히면 거절한다(조용히 고치지 않는다)
        if (valid.some((v) => v < 0 || v >= duration)) return { ok: false, code: "bad_lyrics" };
        for (let i = 1; i < ts.length; i++) {
          const a = ts[i - 1];
          const b = ts[i];
          if (a !== null && b !== null && b < a) return { ok: false, code: "bad_lyrics" };
        }
        // 비어 있는 줄은 이웃 사이에 균등으로 채운다
        const filled = ts.map((v) => v);
        let prevIdx = -1;
        for (let i = 0; i < filled.length; i++) {
          if (filled[i] === null) continue;
          if (prevIdx >= 0 && i - prevIdx > 1) {
            const a = filled[prevIdx] as number;
            const b = filled[i] as number;
            for (let k = prevIdx + 1; k < i; k++) filled[k] = round2(a + ((b - a) * (k - prevIdx)) / (i - prevIdx));
          } else if (prevIdx < 0 && i > 0) {
            const b = filled[i] as number;
            for (let k = 0; k < i; k++) filled[k] = round2(Math.max(0, b - (i - k) * Math.min(2, b / Math.max(1, i))));
          }
          prevIdx = i;
        }
        if (prevIdx >= 0 && prevIdx < filled.length - 1) {
          const a = filled[prevIdx] as number;
          for (let k = prevIdx + 1; k < filled.length; k++) filled[k] = Math.min(round2(duration - 0.2), round2(a + (duration - 0.2 - a) * ((k - prevIdx) / (filled.length - prevIdx))));
        }
        starts = filled.map((v) => Number(v));
        mode = "manual";
      }
    }
    if (mode === "even") {
      // 균등 배분: 줄당 최소 2초를 보장할 수 있는 줄 수까지만
      if (texts.length > MAX_LINES) return { ok: false, code: "too_many_lines" };
      const maxByMinGap = Math.max(1, Math.floor(duration / 2));
      if (texts.length > maxByMinGap) return { ok: false, code: "too_many_lines" };
      starts = evenTimes(texts.length, duration);
    }
  }

  if (texts.length > MAX_LINES) return { ok: false, code: "too_many_lines" };
  if (texts.some((t) => Array.from(t).length > MAX_LINE_CHARS)) return { ok: false, code: "too_long" };

  const enLines = alignEnglishLines(input.lyricsEn ?? "", texts.length);
  const lines: LyricLine[] = texts.map((text, i) => {
    const t = round2(Math.min(Math.max(0, starts[i] ?? 0), Math.max(0, duration - 0.2)));
    const next = i + 1 < texts.length ? starts[i + 1] : duration;
    let end = round2(Math.min(Math.max(next, t + 0.2), duration));
    if (end <= t + 0.05) end = round2(Math.min(duration, t + 0.5));
    return { t, end, text, text_en: (enLines[i] ?? "").slice(0, MAX_LINE_CHARS) };
  });
  return { ok: true, lines, mode };
}

// ---------------------------------------------------------------- 유튜브 메타 ----
export function defaultYoutubeTitle(songTitle: string, artist: string): string {
  const a = String(artist ?? "").trim();
  const t = String(songTitle ?? "").trim() || "제목 없는 곡";
  return (a ? `${t} — ${a}` : t).slice(0, 100);
}

export function defaultYoutubeDescription(songTitle: string, artist: string, lyrics: string): string {
  const title = String(songTitle ?? "").trim() || "제목 없는 곡";
  const a = String(artist ?? "").trim();
  const lines = splitLyricLines(lyrics);
  const body = lines.slice(0, 80).join("\n");
  const desc = [
    `🎵 ${a ? `${title} — ${a}` : title}`,
    "",
    body ? `[가사]\n${body}` : "",
    "",
    "▸ 이 영상은 K-AI MUSIC(k-aimusic.com)에서 제작한 완곡 가사 영상입니다.",
    "▸ AI 생성 음악 포함 안내: 이 영상에는 AI 생성 음악(Suno 등)이 포함되어 있습니다.",
    "▸ 업로드한 영상의 공개 범위·수익화·삭제는 회원 본인 YouTube Studio에서 관리합니다.",
    "",
    "#AI음악 #가사영상 #AIMusic #KAI_MUSIC",
  ]
    .filter((l, i, arr) => !(l === "" && arr[i - 1] === ""))
    .join("\n")
    .trim();
  return clipYoutubeDescription(desc);
}

/** 유튜브 설명 한도는 글자 수가 아니라 5,000바이트(한글 1자 = 3바이트)이고 < > 를 받지 않는다. */
export function clipYoutubeDescription(text: string): string {
  const s = String(text ?? "").replace(/</g, "〈").replace(/>/g, "〉");
  const enc = new TextEncoder();
  if (enc.encode(s).length <= 5000) return s;
  let bytes = 0;
  let out = "";
  for (const ch of s) {
    bytes += enc.encode(ch).length;
    if (bytes > 5000) break;
    out += ch;
  }
  return out;
}

/** 쉼표·줄바꿈으로 입력한 태그 → 배열 (최대 30개 · 합계 500자) */
export function parseTags(input: string): string[] {
  const parts = String(input ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim().replace(/^#+/, "").trim())
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const p of parts) {
    const tag = Array.from(p).slice(0, 100).join("");
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    if (out.length >= 30) break;
    if (total + tag.length > 500) break;
    seen.add(key);
    out.push(tag);
    total += tag.length;
  }
  return out;
}

/** 형식 확인용 — 영상 확장자·MIME 화이트리스트 */
export const VIDEO_EXT_MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};
export const COVER_EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
export function extOf(name: string): string {
  const m = /\.([a-z0-9]{2,5})$/i.exec(String(name ?? "").trim());
  return m ? m[1].toLowerCase() : "";
}
export function mimeForVideoName(name: string): string | null {
  return VIDEO_EXT_MIME[extOf(name)] ?? null;
}
export function mimeForCoverName(name: string): string | null {
  return COVER_EXT_MIME[extOf(name)] ?? null;
}
