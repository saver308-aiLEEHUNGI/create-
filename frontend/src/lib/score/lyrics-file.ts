/**
 * 가사 파일(.txt · .lrc · .srt) 읽기 — 브라우저(TextDecoder)에서 안전하게 글자 인코딩을 맞춘다.
 * UTF-8(BOM 포함)을 먼저 시도하고, 깨지면 CP949(EUC-KR, 한글 윈도우 메모장 기본)로 읽는다.
 * .lrc/.srt 는 타임코드까지 파싱해 엔진 정렬 힌트(lyricsTimed)로 넘긴다.
 */

export interface TimedLyricLine {
  start: number;
  end?: number;
  text: string;
}

export interface LyricsFileResult {
  /** 가사 칸에 넣을 타임코드 없는 글 */
  text: string;
  timed: TimedLyricLine[];
  kind: "txt" | "lrc" | "srt";
  encoding: "utf-8" | "euc-kr";
}

export const LYRICS_FILE_MAX_BYTES = 512 * 1024; // 512KB
export const LYRICS_FILE_ACCEPT = ".txt,.lrc,.srt,text/plain";

export function lyricsFileKind(name: string): "txt" | "lrc" | "srt" | null {
  const m = /\.([A-Za-z0-9]+)\s*$/.exec(name || "");
  const ext = (m?.[1] ?? "").toLowerCase();
  if (ext === "txt" || ext === "lrc" || ext === "srt") return ext;
  return null;
}

/** UTF-8 우선, 실패하면 EUC-KR(CP949)로 디코딩. BOM 은 떼어 낸다. */
export function decodeLyricsBuffer(buf: ArrayBuffer): { text: string; encoding: "utf-8" | "euc-kr" } {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-8" };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    try {
      return { text: new TextDecoder("euc-kr").decode(bytes), encoding: "euc-kr" };
    } catch {
      return { text: new TextDecoder("utf-8").decode(bytes), encoding: "utf-8" };
    }
  }
}

const LRC_STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

/** [mm:ss.xx] 가사 · [offset:±ms] 지원. 한 줄에 타임스탬프가 여러 개면 그만큼 나눠 담는다. */
export function parseLrc(text: string): TimedLyricLine[] {
  const out: TimedLyricLine[] = [];
  const src = (text || "").replace(/\r\n?/g, "\n");
  const offMatch = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/im.exec(src);
  const offset = offMatch ? Number(offMatch[1]) / 1000 : 0;
  for (const line of src.split("\n")) {
    if (/^\s*\[offset:/i.test(line)) continue;
    const stamps: Array<[string, string, string | undefined]> = [];
    LRC_STAMP.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LRC_STAMP.exec(line))) stamps.push([m[1], m[2], m[3]]);
    if (!stamps.length) continue;
    const body = line.replace(LRC_STAMP, "").trim();
    if (!body) continue;
    for (const [mm, ss, frac] of stamps) {
      const t = Number(mm) * 60 + Number(ss) + (frac ? Number(frac.padEnd(3, "0").slice(0, 3)) / 1000 : 0);
      out.push({ start: Math.round(Math.max(0, t - offset) * 1000) / 1000, text: body });
    }
  }
  out.sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.round(Math.max(out[i].start + 0.05, out[i + 1].start) * 1000) / 1000;
  return out;
}

function srtTime(s: string): number | null {
  const m = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[,.]([0-9]{1,3})/.exec(s || "");
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0").slice(0, 3)) / 1000;
}

/** 00:00:01,000 --> 00:00:04,000 형식 자막. 번호 줄·빈 줄로 구분한다. */
export function parseSrt(text: string): TimedLyricLine[] {
  const out: TimedLyricLine[] = [];
  const blocks = (text || "").replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split("\n").map((x) => x.trim());
    const arrow = lines.findIndex((x) => x.includes("-->"));
    if (arrow < 0) continue;
    const [a, b] = lines[arrow].split("-->");
    const s = srtTime(a);
    if (s === null) continue;
    const e = srtTime(b);
    const body = lines.filter((x, i) => i > arrow && x).join(" ").trim();
    if (!body) continue;
    out.push({ start: Math.round(s * 1000) / 1000, ...(e !== null ? { end: Math.round(e * 1000) / 1000 } : {}), text: body });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

/** 확장자에 맞게 읽고, 타임코드가 있으면 파싱한다. 확장자를 알 수 없으면 내용으로 추측한다. */
export function parseLyricsFile(name: string, buf: ArrayBuffer): LyricsFileResult {
  const { text: raw, encoding } = decodeLyricsBuffer(buf);
  const norm = raw.replace(/\r\n?/g, "\n");
  let kind = lyricsFileKind(name);
  if (!kind) {
    if (/-->/.test(norm)) kind = "srt";
    else if (/\[\d{1,3}:\d{1,2}/.test(norm)) kind = "lrc";
    else kind = "txt";
  }
  if (kind === "lrc") {
    const timed = parseLrc(norm);
    const plain = timed.length ? timed.map((l) => l.text).join("\n") : norm.replace(/\[[^\]]*\]/g, "").replace(/^\[[a-z]+:.*$/gim, "").trim();
    return { text: plain.trim(), timed, kind, encoding };
  }
  if (kind === "srt") {
    const timed = parseSrt(norm);
    return { text: timed.map((l) => l.text).join("\n").trim(), timed, kind, encoding };
  }
  return { text: norm.trim(), timed: [], kind: "txt", encoding };
}

/** 서버로 보낼 타임코드 가사 정리(최대 500줄, 0~3600초, 글자 300자) */
export function sanitizeTimedLines(input: unknown): TimedLyricLine[] {
  if (!Array.isArray(input)) return [];
  const out: TimedLyricLine[] = [];
  for (const item of input.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const start = Number(o.start);
    if (!Number.isFinite(start) || start < 0 || start > 3600) continue;
    const text = String(o.text ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 300);
    if (!text) continue;
    const endNum = o.end === undefined || o.end === null ? NaN : Number(o.end);
    out.push({ start: Math.round(start * 1000) / 1000, ...(Number.isFinite(endNum) && endNum > start && endNum <= 3900 ? { end: Math.round(endNum * 1000) / 1000 } : {}), text });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

export const STYLE_MODES = ["standard", "faithful", "simple"] as const;
export type StyleMode = (typeof STYLE_MODES)[number];
export const STYLE_MODE_LABEL: Record<StyleMode, { name: string; desc: string }> = {
  standard: { name: "표준 악보형 (기본)", desc: "일반적인 노래 악보처럼 정리합니다. 빠른 곡은 8분음표 칸으로 맞춥니다." },
  faithful: { name: "원곡 충실형", desc: "16분음표 칸까지 살펴 짧은 장식음·꾸밈음을 최대한 원곡대로 남깁니다(음표 수가 많아질 수 있음)." },
  simple: { name: "쉬운 악보형", desc: "장식음·비브라토 흔들림을 합쳐 음표를 줄여 부르기 쉽게 만듭니다." },
};
export const METER_OPTIONS = ["", "4/4", "3/4", "6/8"] as const;
export const KEY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "자동" },
  ...["C", "C#", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"].flatMap((k) => [
    { value: k, label: `${k} Major (장조)` },
    { value: `${k}m`, label: `${k} minor (단조)` },
  ]),
];
export const KEY_RE = /^[A-G][#b]?m?$/;
