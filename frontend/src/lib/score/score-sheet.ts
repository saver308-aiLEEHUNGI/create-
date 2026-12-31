/**
 * 악보를 그림(SVG)으로 그려 — 완성된 그 자리에서 바로 보여 주고, 같은 그림을 사진(PNG)으로 저장한다.
 * 마디 하나의 좌표(240×132)는 ScoreEditor 의 마디 미리보기(BarPreview)와 같다.
 * 화면 미리보기와 PNG 저장이 같은 그림을 쓰므로 보이는 것과 저장되는 것이 같다.
 */
import type { NoteStep, ScoreBar, ScoreJson } from "./score-model";

/* score-model.ts 와 같은 값 (단위시험에서 이 파일만 바로 불러올 수 있게 실행 시 import 없이 둔다) */
const STEPS: NoteStep[] = ["C", "D", "E", "F", "G", "A", "B"];
const ALTER_SIGN: Record<number, string> = { [-2]: "♭♭", [-1]: "♭", 0: "", 1: "♯", 2: "𝄪" };
const VOICE_LABEL: Record<string, string> = { melody: "멜로디", S: "소프라노", A: "알토", T: "테너", B: "베이스" };

export interface SheetPage {
  svg: string;
  width: number;
  height: number;
}

/** treble8 = 아래에 8이 붙은 높은음자리표(테너) — 실제 소리보다 한 옥타브 위에 적는다. 엔진 PDF 의 테너와 같다 */
export type SheetClef = "treble" | "treble8" | "bass";

export type SheetVoiceId = "melody" | "S" | "A" | "T" | "B";

export interface SheetVoice {
  id: SheetVoiceId;
  label: string;
  bars: ScoreBar[];
  clef: SheetClef;
}

export interface SheetSection {
  title: string | null;
  note: string | null;
  voices: SheetVoice[];
}

export interface SheetOptions {
  /** 한 줄에 넣을 마디 수(1~4). 작을수록 크게 보인다 */
  barsPerRow?: number;
  /** 한 장의 최대 높이(그림 단위). 넘으면 다음 장으로 나눈다 */
  maxHeight?: number;
  /** 첫 줄 제목 (없으면 score.title) */
  title?: string;
  /** 이 성부들만 그린다(화면 미리보기에서 성부를 골랐을 때). 없으면 전체(멜로디+2부/4부) */
  voices?: SheetVoiceId[];
}

export const SHEET_WIDTH = 1000;
const PAD = 20;
const CELL_W0 = 240;
const CELL_H0 = 142;
const ROW_GAP = 6;
const BAND_GAP = 10;
const SECTION_TITLE_H = 30;
const HEADER_H = 76;
const FOOTER_H = 26;

const INK = "#111827";
const SOFT = "#64748b";
const STAFF = "#94a3b8";
const CHORD = "#b45309";

/** 줄 맨 앞 음자리표 자리(마디 좌표 단위) */
const CLEF_W0 = 26;

function clefOf(v: SheetVoiceId): SheetClef {
  return v === "B" ? "bass" : v === "T" ? "treble8" : "treble";
}

/** 줄 맨 앞의 오선 + 음자리표 (글꼴에 기대지 않게 선으로 직접 그린다) */
export function clefSvg(clef: SheetClef): string {
  const lines = [36, 44, 52, 60, 68].map((y) => `<line x1="0" x2="${CLEF_W0 + 4}" y1="${y}" y2="${y}" stroke="${STAFF}" stroke-width="1"/>`).join("");
  if (clef === "bass") {
    return (
      `<g data-clef="bass">${lines}<circle cx="6" cy="44" r="2.4" fill="${INK}"/>` +
      `<path d="M5 44 C4 38 10 35.5 13.5 37.5 C19 41 17 54 5 63" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>` +
      `<circle cx="21" cy="40" r="1.4" fill="${INK}"/><circle cx="21" cy="48" r="1.4" fill="${INK}"/></g>`
    );
  }
  return (
    `<g data-clef="${clef}">${lines}` +
    `<path d="M11.5 63.5 C8 63.5 7.5 57.5 12 57 C17 56.5 19 62 17.5 65 C15.5 69 8 69.5 5.5 64.5 C2.5 57.5 8 52 12 47.5 C15.5 43.5 16.5 36.5 14 31 C10.5 34 9.5 40 10.5 45.5 L14 71.5 C14.5 76.5 10 77.5 8.5 75" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="9" cy="74" r="1.8" fill="${INK}"/>` +
    (clef === "treble8" ? `<text x="12" y="87" font-size="10" font-weight="700" text-anchor="middle" fill="${INK}">8</text>` : "") +
    `</g>`
  );
}

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 악보에 들어 있는 성부(멜로디 + 편곡한 2부/4부)를 묶음 단위로 돌려준다 */
export function scoreSections(score: ScoreJson): SheetSection[] {
  const out: SheetSection[] = [
    { title: null, note: null, voices: [{ id: "melody", label: VOICE_LABEL.melody, bars: score.bars, clef: "treble" }] },
  ];
  if (score.satb) {
    out.push({
      title: "4부 혼성 합창 (SATB)",
      note: "소프라노=원곡 추출 · 알토·테너·베이스=AI 편곡",
      voices: (["S", "A", "T", "B"] as const).map((v) => ({
        id: v,
        label: VOICE_LABEL[v],
        bars: score.satb?.[v] ?? [],
        clef: clefOf(v),
      })),
    });
  } else if (score.duet) {
    out.push({
      title: "2부 (S+A)",
      note: "알토=AI 편곡",
      voices: (["S", "A"] as const).map((v) => ({
        id: v,
        label: VOICE_LABEL[v],
        bars: score.duet?.[v] ?? [],
        clef: "treble",
      })),
    });
  }
  return out;
}

/** 악보에 들어 있는 성부(멜로디 + 편곡한 2부/4부) 목록 */
export function sheetVoices(score: ScoreJson): SheetVoice[] {
  const out: SheetVoice[] = [{ id: "melody", label: "1부 멜로디", bars: score.bars, clef: "treble" }];
  if (score.satb) {
    for (const v of ["S", "A", "T", "B"] as const) {
      out.push({ id: v, label: VOICE_LABEL[v], bars: score.satb[v] ?? [], clef: clefOf(v) });
    }
  } else if (score.duet) {
    for (const v of ["S", "A"] as const) {
      out.push({ id: v, label: VOICE_LABEL[v], bars: score.duet[v] ?? [], clef: "treble" });
    }
  }
  return out;
}

function yOf(step: string, octave: number, clef: SheetClef): number {
  // 계이름 자리(diatonic index): C=0 … B=6. 오선 맨 아래 줄: 높은음자리 E4(30), 낮은음자리 G2(18)
  const bottomD = clef === "bass" ? 2 * 7 + 4 : clef === "treble8" ? 3 * 7 + 2 : 4 * 7 + 2;
  const d = octave * 7 + STEPS.indexOf(step as NoteStep);
  return 68 - (d - bottomD) * 4;
}

function num(n: number): string {
  return Number.isFinite(n) ? n.toFixed(1) : "0.0";
}

/** 마디 하나를 240×142 좌표에 그린다 (ScoreEditor 의 BarPreview 와 같은 모양) */
export function barSvg(bar: ScoreBar, index: number, beats: number, clef: SheetClef, opts: { chords?: boolean } = {}): string {
  const B = Math.max(1, beats * 4);
  const xOf = (pos: number) => 22 + (pos / B) * 200;
  const parts: string[] = [];
  parts.push(`<text x="4" y="11" font-size="9" fill="${SOFT}">${index + 1}</text>`);
  if (opts.chords !== false) {
    for (const c of bar.chords) {
      parts.push(`<text x="${num(xOf(c.beat * 4))}" y="13" font-size="12" font-weight="700" fill="${CHORD}">${esc(c.symbol)}</text>`);
    }
  }
  // 낮은 음이 가사 줄과 겹치지 않게, 그 마디에서 가장 낮은 음 아래로 가사 줄을 내린다
  let maxY = 68;
  for (const ev of bar.events) {
    if (!ev.rest) maxY = Math.max(maxY, yOf(ev.step ?? "C", ev.octave ?? 4, clef));
  }
  const lyricY = Math.min(132, Math.max(92, maxY + 16));
  for (let i = 0; i < 5; i++) {
    const y = 36 + i * 8;
    parts.push(`<line x1="4" x2="236" y1="${y}" y2="${y}" stroke="${STAFF}" stroke-width="1"/>`);
  }
  parts.push(`<line x1="4" x2="4" y1="36" y2="68" stroke="${STAFF}" stroke-width="1"/>`);
  parts.push(`<line x1="236" x2="236" y1="36" y2="68" stroke="${STAFF}" stroke-width="1"/>`);

  for (let i = 0; i < bar.events.length; i++) {
    const ev = bar.events[i];
    const x = xOf(ev.pos ?? 0);
    if (ev.rest) {
      parts.push(`<text x="${num(x + 3)}" y="56" font-size="11" fill="${SOFT}">쉼</text>`);
      continue;
    }
    const y = yOf(ev.step ?? "C", ev.octave ?? 4, clef);
    // 오선 밖으로 나간 음은 덧줄(ledger line)로 받쳐 준다
    if (y > 68) for (let yy = 76; yy <= y + 1; yy += 8) parts.push(`<line x1="${num(x - 1)}" x2="${num(x + 11)}" y1="${yy}" y2="${yy}" stroke="${STAFF}" stroke-width="1"/>`);
    if (y < 36) for (let yy = 28; yy >= y - 1; yy -= 8) parts.push(`<line x1="${num(x - 1)}" x2="${num(x + 11)}" y1="${yy}" y2="${yy}" stroke="${STAFF}" stroke-width="1"/>`);

    // 붙임줄 — 이어지는 같은 음은 다시 치지 않는다. 다음 마디로 넘어가면 마디 끝까지, 앞 마디에서 오면 마디 처음부터 그린다
    const tieIn = ev.tie === "stop" || ev.tie === "continue";
    const tieArc = (x0: number, x1: number) =>
      parts.push(`<path data-tie="1" d="M${num(x0)} ${num(y + 6)} Q${num((x0 + x1) / 2)} ${num(y + 12)} ${num(x1)} ${num(y + 6)}" fill="none" stroke="${INK}" stroke-width="1.3"/>`);
    if (tieIn && i === 0) tieArc(6, x + 3);
    if (ev.tie === "start" || ev.tie === "continue") {
      const nx = bar.events[i + 1];
      tieArc(x + 7, nx && !nx.rest ? xOf(nx.pos ?? 0) + 3 : 235);
    }

    const hollow = ev.dur >= 8;
    const alter = ev.alter ?? 0;
    if (alter !== 0 && !tieIn) parts.push(`<text x="${num(x - 12)}" y="${num(y + 3)}" font-size="11" fill="${INK}">${ALTER_SIGN[alter]}</text>`);
    parts.push(
      `<ellipse cx="${num(x + 5)}" cy="${num(y)}" rx="4.8" ry="3.6" transform="rotate(-18 ${num(x + 5)} ${num(y)})" fill="${hollow ? "none" : INK}" stroke="${INK}" stroke-width="1.4"/>`,
    );
    if (ev.dur < 16) parts.push(`<line x1="${num(x + 9)}" x2="${num(x + 9)}" y1="${num(y)}" y2="${num(y - 26)}" stroke="${INK}" stroke-width="1.3"/>`);
    if (ev.dur <= 3) parts.push(`<line x1="${num(x + 9)}" x2="${num(x + 15)}" y1="${num(y - 26)}" y2="${num(y - 20)}" stroke="${INK}" stroke-width="1.3"/>`);
    if (ev.dur === 1) parts.push(`<line x1="${num(x + 9)}" x2="${num(x + 15)}" y1="${num(y - 21)}" y2="${num(y - 15)}" stroke="${INK}" stroke-width="1.3"/>`);
    if (ev.dur === 3 || ev.dur === 6 || ev.dur === 12) parts.push(`<circle cx="${num(x + 13)}" cy="${num(y)}" r="1.6" fill="${INK}"/>`);
    if (ev.lyric) parts.push(`<text x="${num(x + 5)}" y="${num(lyricY)}" font-size="12" text-anchor="middle" fill="${INK}">${esc(ev.lyric)}</text>`);
  }
  return parts.join("");
}

type Block = { h: number; draw: (yTop: number) => string };

function pageHeader(title: string, sub: string): string {
  return (
    `<text x="${PAD}" y="38" font-size="24" font-weight="800" fill="#0f172a">${esc(title)}</text>` +
    `<text x="${PAD}" y="60" font-size="13" fill="${SOFT}">${esc(sub)}</text>`
  );
}

/** 악보 전체를 그림으로 그려 장(페이지)별 SVG 로 돌려준다 */
export function buildScoreSheets(score: ScoreJson, opts: SheetOptions = {}): SheetPage[] {
  const barsPerRow = Math.max(1, Math.min(4, Math.round(opts.barsPerRow ?? 4)));
  const maxH = Math.max(HEADER_H + 200, Math.round(opts.maxHeight ?? 2600));
  const totalBars = score.bars.length;
  if (totalBars === 0) return [];
  const title = (opts.title ?? score.title ?? "").trim() || "내 악보";
  const sub = `♩=${score.bpm} · ${score.beats}/4박자 · 조 ${score.key} · ${totalBars}마디 · K-AI MUSIC AI 악보 초안(직접 확인·수정하세요)`;
  const allVoices = sheetVoices(score);
  const sections: SheetSection[] = opts.voices && opts.voices.length
    ? [
        {
          title: null,
          note: null,
          voices: opts.voices
            .map((id) => allVoices.find((v) => v.id === id))
            .filter((v): v is SheetVoice => Boolean(v && v.bars.length > 0)),
        },
      ].filter((s) => s.voices.length > 0)
    : scoreSections(score);

  const blocks: Block[] = [];
  for (const sec of sections) {
    const multi = sec.voices.length > 1;
    const labelW = multi ? 66 : 0;
    const sc = (SHEET_WIDTH - PAD * 2 - labelW) / (barsPerRow * CELL_W0 + CLEF_W0);
    const cellW = CELL_W0 * sc;
    const gutter = labelW + CLEF_W0 * sc;
    const cellH = CELL_H0 * sc;
    if (sec.title) {
      const secTitle: string = sec.title;
      const secNote: string | null = sec.note;
      blocks.push({
        h: SECTION_TITLE_H,
        draw: (y) =>
          `<text x="${PAD}" y="${y + 18}" font-size="15" font-weight="800" fill="#1e293b">${esc(secTitle)}</text>` +
          (secNote ? `<text x="${PAD + 190}" y="${y + 18}" font-size="11" fill="${SOFT}">${esc(secNote)}</text>` : ""),
      });
    }
    // 편성(2부·4부)은 멜로디와 마디 수가 같다 — 길이가 다른 성부가 있으면 있는 만큼만 그린다
    for (let b0 = 0; b0 < totalBars; b0 += barsPerRow) {
      for (let vi = 0; vi < sec.voices.length; vi++) {
        const v = sec.voices[vi];
        const isLastInBand = vi === sec.voices.length - 1;
        const rowBars: number[] = [];
        for (let c = 0; c < barsPerRow; c++) {
          const bi = b0 + c;
          if (bi < totalBars && bi < v.bars.length) rowBars.push(bi);
        }
        blocks.push({
          h: cellH + (isLastInBand ? BAND_GAP : ROW_GAP),
          draw: (yTop) => {
            let s = "";
            if (multi) {
              s += `<text x="${PAD}" y="${num(yTop + cellH / 2 + 4)}" font-size="13" font-weight="700" fill="#334155">${esc(v.label)}</text>`;
            }
            if (rowBars.length) s += `<g transform="translate(${num(PAD + labelW)} ${num(yTop)}) scale(${sc.toFixed(4)})">${clefSvg(v.clef)}</g>`;
            for (let c = 0; c < rowBars.length; c++) {
              const bi = rowBars[c];
              const tx = PAD + gutter + c * cellW;
              s += `<g transform="translate(${num(tx)} ${num(yTop)}) scale(${sc.toFixed(4)})">${barSvg(v.bars[bi], bi, score.beats, v.clef, { chords: vi === 0 })}</g>`;
            }
            return s;
          },
        });
      }
    }
  }

  // 장 나누기 — 한 장이 maxH 를 넘지 않게
  const pageBudget = maxH - HEADER_H - FOOTER_H;
  const groups: { blocks: Block[]; h: number }[] = [];
  let cur: { blocks: Block[]; h: number } = { blocks: [], h: 0 };
  for (const b of blocks) {
    if (cur.h > 0 && cur.h + b.h > pageBudget) {
      groups.push(cur);
      cur = { blocks: [], h: 0 };
    }
    cur.blocks.push(b);
    cur.h += b.h;
  }
  if (cur.blocks.length) groups.push(cur);

  const pageCount = groups.length;
  return groups.map((g, gi) => {
    const height = Math.ceil(HEADER_H + g.h + FOOTER_H);
    let body = pageHeader(pageCount > 1 ? `${title} (${gi + 1}/${pageCount}장)` : title, sub);
    let y = HEADER_H;
    for (const b of g.blocks) {
      body += b.draw(y);
      y += b.h;
    }
    const pageNo = pageCount > 1 ? `${gi + 1} / ${pageCount}장` : "";
    if (pageNo) body += `<text x="${SHEET_WIDTH - PAD}" y="${height - 8}" font-size="11" text-anchor="end" fill="${SOFT}">${pageNo}</text>`;
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="${height}" viewBox="0 0 ${SHEET_WIDTH} ${height}" ` +
      `font-family="-apple-system, BlinkMacSystemFont, 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'NanumGothic', sans-serif">` +
      `<rect x="0" y="0" width="${SHEET_WIDTH}" height="${height}" fill="#ffffff"/>${body}</svg>`;
    return { svg, width: SHEET_WIDTH, height };
  });
}

/** 악보 그림을 사진(PNG) 파일로 바꾼다 — 크기는 너무 커지지 않게 자동 조절(최대 2배) */
export async function svgToPngBlob(svg: string, width: number, height: number, maxArea = 12_000_000): Promise<Blob> {
  const scale = Math.max(1, Math.min(2, Math.sqrt(maxArea / Math.max(1, width * height))));
  const img = new Image();
  img.decoding = "sync";
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("악보 그림을 불러오지 못했습니다"));
    img.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("사진을 만들 수 없습니다");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
  if (!blob) throw new Error("사진을 만들지 못했습니다");
  return blob;
}

/** 여러 장이면 "제목 - 악보 1장.png" 처럼 번호를 붙인다 */
export function sheetImageName(title: string, pageIndex: number, pageCount: number): string {
  const t = String(title ?? "").trim() || "내 악보";
  return pageCount > 1 ? `${t} - 악보 ${pageIndex + 1}장.png` : `${t} - 악보.png`;
}

/** 악보 JSON 에서 바로 사진(PNG) 파일들을 만든다 — 웬만한 곡은 사진 한 장으로 나온다(높이 8000까지) */
export async function buildScorePngs(score: ScoreJson, title?: string): Promise<{ name: string; blob: Blob }[]> {
  const pages = buildScoreSheets(score, { barsPerRow: 4, maxHeight: 8000, title });
  const out: { name: string; blob: Blob }[] = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const blob = await svgToPngBlob(p.svg, p.width, p.height);
    out.push({ name: sheetImageName(title ?? score.title, i, pages.length), blob });
  }
  return out;
}

