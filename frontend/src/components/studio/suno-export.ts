/* ================================================================== */
/*  📄 Suno 가사·제목·프롬프트 내보내기                                  */
/*  곡 제목 · 스타일 프롬프트 · 제외 스타일 · 가사 전체 · 날짜를          */
/*  한 세트로 묶어 ① 전체 복사용 텍스트  ② 메모(TXT) 파일              */
/*  ③ 문서(DOCX) 파일 로 만든다. 브라우저·Node 어디서나 동작하는 순수   */
/*  함수만 둔다 (외부 라이브러리 없이 최소 OOXML zip 을 직접 조립).       */
/* ================================================================== */

import { AI_EXPORT_NOTICE } from "@/lib/ai-notice";

export interface SunoExportInput {
  /** 곡 제목 (비어 있으면 파일 이름을 날짜 기반으로 만든다) */
  title?: string;
  /** 가사 전체 (연주곡이면 연주 구조 가이드) */
  lyrics?: string;
  /** Suno Styles 칸에 넣을 스타일 프롬프트 */
  stylePrompt?: string;
  /** Suno Exclude Styles 칸에 넣을 태그 (없으면 그 절을 뺀다) */
  excludePrompt?: string;
  /** 표시용 언어 이름 (예: "한국어") */
  langLabel?: string;
  /** 완성 가사가 아닌 구조 템플릿이면 파일 안에 안내를 남긴다 */
  template?: boolean;
  /** 연주곡 구조 가이드면 '가사' 대신 '연주 가이드'로 표기 */
  instrumental?: boolean;
  /** 생성형 AI가 만든 가사·스타일 프롬프트가 들어 있으면 결과물 아래쪽에 AI 생성 초안 표시를 붙인다 */
  aiGenerated?: boolean;
  /** 저장 날짜 (기본: 지금) */
  now?: Date;
}

export interface SunoExportSection {
  key: "title" | "style" | "exclude" | "lyrics";
  /** 짧은 이름 (버튼·제목) */
  label: string;
  /** 어디에 붙여넣는지 (수노 칸 이름) */
  hint: string;
  text: string;
}

export interface SunoExportSet {
  /** 실제로 저장될 곡 제목 (비었으면 "") */
  title: string;
  /** 파일 안 첫 줄에 들어가는 제목 (비었으면 안내 문구) */
  displayTitle: string;
  /** 확장자 없는 안전한 파일 이름 */
  fileBase: string;
  /** YYYY-MM-DD */
  dateLabel: string;
  /** 빈 항목을 뺀 복사/저장 절 목록 */
  sections: SunoExportSection[];
  /** 전체 복사 · TXT 파일 본문 */
  txt: string;
}

const EMPTY_TITLE_LABEL = "제목 없는 곡";
const EMPTY_LYRICS_NOTE = "(아직 가사가 없어요 — ②에서 가사를 먼저 만들어 주세요)";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** YYYY-MM-DD (기기 시간대 기준) */
export function formatDateLabel(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 글자를 사람이 보는 한 글자(그래핌) 단위로 나눈다 — Intl.Segmenter 가 없는 구형 브라우저는 코드 포인트 단위로 대신한다 */
function splitGraphemes(text: string): string[] {
  try {
    const Seg = (Intl as unknown as { Segmenter?: new (locales?: string, opts?: { granularity: string }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
    if (typeof Seg === "function") return Array.from(new Seg("und", { granularity: "grapheme" }).segment(text), (x) => x.segment);
  } catch {
    /* 아래 대체 경로 */
  }
  return Array.from(text);
}

/** 제목을 파일 이름으로 안전하게 바꾼다 — 금지 문자·제어 문자 제거, 그래핌 단위로 자름 */
export function safeFileBase(title: string, dateLabel: string): string {
  const cleaned = (title ?? "")
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .trim();
  if (!cleaned) return `K-AI_MUSIC_가사_${dateLabel}`;
  let out = "";
  for (const segment of splitGraphemes(cleaned)) {
    if (out.length + segment.length > 60) break;
    out += segment;
  }
  out = out.trim().replace(/^\.+|\.+$/g, "").trim();
  return out || `K-AI_MUSIC_가사_${dateLabel}`;
}

function normalizeBlock(text: string | undefined): string {
  return (text ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
}

/** 제목·가사·프롬프트를 한 세트로 묶는다 (전체 복사 텍스트 + DOCX/TXT 공통 원본) */
export function buildSunoExport(input: SunoExportInput): SunoExportSet {
  const now = input.now ?? new Date();
  const dateLabel = formatDateLabel(now);
  const title = (input.title ?? "").replace(/\s+/g, " ").trim();
  const style = normalizeBlock(input.stylePrompt);
  const exclude = normalizeBlock(input.excludePrompt);
  const lyrics = normalizeBlock(input.lyrics);
  const displayTitle = title || EMPTY_TITLE_LABEL;
  const fileBase = safeFileBase(title, dateLabel);

  const lyricsLabel = input.instrumental ? "연주 가이드" : "가사";
  const lyricsHint = input.instrumental ? "수노(Suno) Lyrics 칸에 붙여넣기" : "수노(Suno) Lyrics 칸에 붙여넣기";

  const all: SunoExportSection[] = [
    { key: "title", label: "곡 제목", hint: "수노(Suno) 제목 칸", text: title },
    { key: "style", label: "스타일 프롬프트", hint: "수노(Suno) Styles 칸", text: style },
    { key: "exclude", label: "제외 스타일", hint: "수노(Suno) Exclude Styles 칸", text: exclude },
    { key: "lyrics", label: lyricsLabel, hint: lyricsHint, text: lyrics },
  ];
  const sections = all.filter((s) => s.text.length > 0);

  const rule = "════════════════════════════════════";
  const lines: string[] = [];
  lines.push(displayTitle);
  lines.push(`K-AI MUSIC 가사·프롬프트 도우미 · ${dateLabel}${input.langLabel ? ` · ${input.langLabel}` : ""}`);
  if (input.template) {
    lines.push("⚠️ 아직 완성 가사가 아닌 구조 템플릿이에요 — AI 맞춤 작사나 Claude·ChatGPT 요청문으로 완성한 뒤 수노(Suno)에 넣어 주세요.");
  }
  if (input.instrumental) {
    lines.push("🎹 연주곡 — 가사 대신 구간별 연주 구조 가이드예요.");
  }
  for (const s of sections) {
    lines.push("");
    lines.push(rule);
    if (s.key === "title") lines.push(`[${s.label}]  ← ${s.hint}`);
    else if (s.key === "lyrics") lines.push(`[${s.label}]  ← ${s.hint}`);
    else lines.push(`[${s.label}]  ← ${s.hint}`);
    lines.push(rule);
    lines.push(s.text);
  }
  if (!lyrics) {
    lines.push("");
    lines.push(EMPTY_LYRICS_NOTE);
  }
  if (input.aiGenerated) {
    lines.push("");
    lines.push(rule);
    lines.push(AI_EXPORT_NOTICE);
  }
  const txt = lines.join("\n") + "\n";

  return { title, displayTitle, fileBase, dateLabel, sections, txt };
}

/** 메모(TXT) 파일 내용 — 윈도우 메모장에서도 한글이 깨지지 않게 BOM 을 붙인다 */
export function buildTxtFile(set: SunoExportSet): string {
  return "\uFEFF" + set.txt;
}

/* ------------------------------------------------------------------ */
/*  최소 DOCX (OOXML) 조립 — 외부 라이브러리 없이 zip(store) 로 묶는다   */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** 저장(무압축) 방식 zip — Word·한글·WPS 모두 여는 최소 형식 */
export function zipStore(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;
    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 이름
    lv.setUint16(8, 0, true); // store
    lv.setUint16(10, 0, true); // time
    lv.setUint16(12, 0x5a21, true); // date (2025-01-01)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    lh.set(name, 30);
    parts.push(lh, e.data);

    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // made by
    cv.setUint16(6, 20, true); // needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5a21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    central.push(ch);

    offset += lh.length + size;
  }
  let cdSize = 0;
  for (const c of central) {
    parts.push(c);
    cdSize += c.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  parts.push(eocd);

  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function xmlEsc(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface RunStyle {
  /** half-point (2 = 1pt) */
  size?: number;
  bold?: boolean;
  color?: string;
}

function docParagraph(text: string, style: RunStyle = {}, spaceAfter = 80): string {
  const rpr: string[] = [];
  if (style.bold) rpr.push("<w:b/>");
  if (style.color) rpr.push(`<w:color w:val="${style.color}"/>`);
  if (style.size) rpr.push(`<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>`);
  const runProps = rpr.length ? `<w:rPr>${rpr.join("")}</w:rPr>` : "";
  return (
    `<w:p><w:pPr><w:spacing w:after="${spaceAfter}" w:line="276" w:lineRule="auto"/></w:pPr>` +
    `<w:r>${runProps}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`
  );
}

/** 여러 줄 글을 문단으로 (빈 줄은 빈 문단) */
function docParagraphs(text: string, style: RunStyle = {}): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return lines.map((line) => (line.trim() ? docParagraph(line, style, 20) : docParagraph("", style, 20))).join("");
}

/** 저장 세트 → DOCX 바이트 (Word·한글·구글 문서에서 열리는 최소 OOXML) */
export function buildDocxBytes(set: SunoExportSet, meta: { langLabel?: string; template?: boolean; instrumental?: boolean; aiGenerated?: boolean } = {}): Uint8Array {
  const body: string[] = [];
  body.push(docParagraph(set.displayTitle, { size: 40, bold: true, color: "111827" }, 60));
  body.push(
    docParagraph(
      `K-AI MUSIC 가사·프롬프트 도우미 · ${set.dateLabel}${meta.langLabel ? ` · ${meta.langLabel}` : ""}`,
      { size: 18, color: "6B7280" },
      160,
    ),
  );
  if (meta.template) {
    body.push(
      docParagraph(
        "⚠️ 아직 완성 가사가 아닌 구조 템플릿이에요 — AI 맞춤 작사나 Claude·ChatGPT 요청문으로 완성한 뒤 수노(Suno)에 넣어 주세요.",
        { size: 20, bold: true, color: "B45309" },
        160,
      ),
    );
  }
  if (meta.instrumental) {
    body.push(docParagraph("🎹 연주곡 — 가사 대신 구간별 연주 구조 가이드예요.", { size: 20, color: "6B7280" }, 160));
  }
  for (const s of set.sections) {
    body.push(docParagraph(`[${s.label}]  ← ${s.hint}`, { size: 24, bold: true, color: "4338CA" }, 60));
    body.push(docParagraphs(s.text, { size: 22, color: "111827" }));
    body.push(docParagraph("", { size: 12 }, 120));
  }
  if (!set.sections.some((s) => s.key === "lyrics")) {
    body.push(docParagraph(EMPTY_LYRICS_NOTE, { size: 20, color: "6B7280" }, 120));
  }
  if (meta.aiGenerated) {
    body.push(docParagraph(AI_EXPORT_NOTICE, { size: 18, color: "6B7280" }, 120));
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body.join("")}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const enc = new TextEncoder();
  return zipStore([
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rels) },
    { name: "word/document.xml", data: enc.encode(documentXml) },
  ]);
}

/** DOCX MIME 타입 */
export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
