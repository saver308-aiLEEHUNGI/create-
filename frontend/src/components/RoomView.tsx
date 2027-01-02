"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Empty, Meter, SectionTitle, Spinner, Tag } from "@/components/ui";
import { LinkedAppLinks } from "@/components/LinkedAppLinks";
import ScorePanel from "@/components/ScorePanel";
import VideoPanel from "@/components/VideoPanel";
import { SongHub } from "@/components/SongHub";
import { useSurveyGate } from "@/components/useSurveyGate";
import { apiFetch, errorMessage, putToSignedUrl } from "@/lib/client-api";
import { planOf } from "@/lib/plans";
import { validateVideoDuration } from "@/lib/video/video-limits";
import { keyShiftLabel } from "@/lib/studio-params";
import { GENRES, type Song, type StageStatus } from "@/lib/types";
import { stageLabel } from "@/lib/review-pipeline";

interface RoomSong {
  song: Song;
  stages: StageStatus[];
}

interface SongsResponse {
  songs: RoomSong[];
  demo: boolean;
}

interface StudioJobItem {
  id: string;
  mode: "simple" | "quick_pro" | "master_pro";
  status: string;
  targetLufs: number;
  resultBytes: number | null;
  resultKey: string | null;
  createdAt: string;
}

const CONTRIBUTION = [
  { id: "full_lyrics_melody", label: "가사·멜로디 대부분 직접 작성" },
  { id: "partial_edit", label: "AI 초안을 직접 수정·편곡" },
  { id: "prompt_only", label: "프롬프트 입력 중심" },
];

/**
 * 내 방 곡 카드의 차트 순위 배지.
 * · 전체 순위(overallRank)가 있으면 `전체 N위`(진한 강조) + 장르 순위를 작게
 * · 전체 순위는 없고 장르 순위(genreRank)만 있으면 장르 순위를 대표 배지로
 * · 둘 다 없으면 `차트 미진입`(옅은 회색) — 사유는 툴팁(title)으로
 */
function rankBadgeOf(song: Song): {
  state: "overall" | "genre" | "none";
  main: string;
  mainTitle: string;
  sub: string | null;
  subTitle: string | null;
} {
  const overall = song.overallRank;
  const overallTotal = song.overallTotal;
  const genreRank = song.genreRank;
  const genreTotal = song.genreTotal;
  const hasOverall = overall !== null && overall > 0;
  const hasGenre = genreRank !== null && genreRank > 0;
  const genreText = hasGenre ? `${song.genre} ${genreRank}위${genreTotal !== null ? ` / ${genreTotal}곡` : ""}` : null;

  if (hasOverall) {
    const mainTitle =
      overallTotal !== null && overallTotal > 0
        ? `공정차트 전체 ${overallTotal}곡 중 ${overall}위`
        : `공정차트 전체 ${overall}위`;
    const subTitle = hasGenre
      ? genreTotal !== null
        ? `${song.genre} 장르 ${genreTotal}곡 중 ${genreRank}위`
        : `${song.genre} 장르 ${genreRank}위`
      : null;
    return { state: "overall", main: `전체 ${overall}위`, mainTitle, sub: genreText, subTitle };
  }

  if (hasGenre) {
    // 전체 순위 없이 장르 순위만 내려온 경우 — 장르 순위를 대표 배지로 보여 준다.
    const mainTitle = genreTotal !== null ? `${song.genre} 장르 ${genreTotal}곡 중 ${genreRank}위` : `${song.genre} 장르 ${genreRank}위`;
    return { state: "genre", main: genreText ?? `${song.genre} ${genreRank}위`, mainTitle, sub: null, subTitle: null };
  }

  return { state: "none", main: "차트 미진입", mainTitle: noRankReason(song), sub: null, subTitle: null };
}

/** 차트 미진입 곡의 사유 — 툴팁(title)에만 표시 */
function noRankReason(song: Song): string {
  if (song.status === "rejected") {
    return `차트 미진입 · 반려된 곡${song.rejectionReason ? ` — ${song.rejectionReason}` : ""}`;
  }
  if (song.finalGrade === "NEEDS_REWORK") return "차트 미진입 · 재작업 필요(NEEDS_REWORK) — 일반 차트에 오르지 않습니다";
  if (song.finalGrade === "OPEN") return "차트 미진입 · OPEN 등급 — 일반 차트·매장 BGM에는 노출되지 않습니다";
  if (song.status !== "completed" || !song.finalGrade || song.finalGrade === "PENDING") {
    return `차트 미진입 · 심사 중(${stageLabel(song.stage)}) — 최종 등급이 확정되면 일반 차트에 반영됩니다`;
  }
  return "차트 미진입 · 아직 일반 공정차트에 반영되지 않았습니다";
}

/** 📝 내 가사 · 프롬프트 보관함 (/api/lyrics-notes) */
interface LyricsNote {
  id: string;
  title: string;
  lyrics: string;
  stylePrompt: string;
  excludeStyles: string;
  genre: string | null;
  mood: string | null;
  source: "ai" | "template";
  /** 초안 원문 대비 사용자가 직접 고친 비율 (0~100%) — 창작 기여 증빙용 */
  editRatio?: number;
  /** 🔐 공인용 위변조 방지 증빙 해시 (SHA-256) */
  proofHash?: string;
  createdAt: string;
}

/** 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력 (/api/mix-history) */
interface MixHistoryRun {
  id: string;
  createdAt: string;
  kind: string;
  source: string;
  trackTitle: string;
  genre: string | null;
  targetLufs: number | null;
  bypass: boolean;
  manualCount: number;
  contribSummary: string;
  contribDetail: Record<string, unknown>;
  charged: boolean;
  month: string;
  proofHash: string;
}

interface MixHistorySong {
  id: string;
  title: string;
  genre: string | null;
  status: string | null;
  createdAt: string;
  studioJobId: string | null;
  mode: string | null;
  targetLufs: number | null;
  manualCount: number;
  contribSummary: string;
  contribDetail: Record<string, unknown>;
  proofHash: string;
}

interface MixHistoryResponse {
  ok: true;
  runs: MixHistoryRun[];
  songs: MixHistorySong[];
  demo?: boolean;
}

interface MixItem {
  key: string;
  createdAt: string;
  title: string;
  sourceLabel: string;
  modeLabel: string;
  genre: string | null;
  targetLufs: number | null;
  manualCount: number;
  summary: string;
  detail: Record<string, unknown>;
  proofHash: string;
}

const MIX_MODE_LABEL: Record<string, string> = {
  simple: "간편 모드 (원클릭)",
  quick_pro: "빠른 전문가 믹싱",
  master_pro: "마스터링 스튜디오",
  upload: "원본 WAV 업로드",
  gpu: "전문가 믹싱·마스터링",
  local: "자동 마스터링",
};

const MIX_STEM_LABEL: Record<string, string> = {
  vocals: "보컬(리드·화음 포함)",
  vocal: "보컬",
  chorus: "기타 악기·신스·코러스 등",
  drums: "드럼·퍼커션",
  bass: "베이스",
  guitar: "기타",
  keys: "피아노·신스",
  inst: "반주",
  other: "기타 악기",
};

const MIX_INSTRUMENT_LABEL: Record<string, string> = {
  drum: "리얼 드럼",
  bass: "딥 서브베이스",
  strings: "오케스트라 스트링",
  piano: "그랜드 피아노·패드",
  brass: "브라스·혼 섹션",
  perc: "퍼커션·쉐이커",
};

const MIX_GATE_LABEL: Record<string, string> = { off: "사용 안 함", weak: "약함", medium: "보통", strong: "강함" };

const MIX_EQ_DEFAULT: Record<string, number> = {
  sub30: 0,
  body120: 0,
  mud400: -1.5,
  presence2k5: 1.5,
  sibilance6k5: -1.5,
  air12k: 2,
};

function mixBadge(it: { manualCount: number; summary: string }): string {
  if (it.manualCount >= 2) return `✍️ 직접 디렉팅 ${it.manualCount}항목`;
  if (it.manualCount === 1) return "🎛️ 프리셋 · 미세 조정 1항목";
  if (/원본\s*유지/.test(it.summary)) return "원본 유지";
  return "원클릭 자동 마스터링";
}

function fmtDb(v: number): string {
  return `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}dB`;
}

function asNum(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** contrib_detail.items → [{ label, value }] 안전 추출 */
function mixDetailItems(detail: Record<string, unknown>): Array<{ label: string; value: string }> {
  if (!Array.isArray(detail.items)) return [];
  const out: Array<{ label: string; value: string }> = [];
  for (const raw of detail.items as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const value = r.value === undefined || r.value === null ? "" : String(r.value);
    const label = r.label ? String(r.label) : r.key ? String(r.key) : "";
    if (!label && !value) continue;
    out.push({ label, value });
  }
  return out;
}

/** 상세 조절 내역을 사람이 읽을 수 있는 [라벨, 값] 목록으로 풀어쓴다 */
function mixSpecs(it: MixItem): Array<{ label: string; value: string }> {
  const d = it.detail;
  const specs: Array<{ label: string; value: string }> = [];
  if (it.genre) specs.push({ label: "장르", value: it.genre });
  specs.push({ label: "방식", value: it.modeLabel });
  if (it.targetLufs !== null) specs.push({ label: "타깃 음압", value: `${it.targetLufs.toFixed(1)} LUFS` });
  const tp = asNum(d.truePeakDbtp ?? d.true_peak_dbtp);
  if (tp !== null) specs.push({ label: "트루피크 한계", value: `${tp} dBTP` });
  const ks = asNum(d.keyShift);
  if (ks !== null && Math.abs(ks) > 1e-6) specs.push({ label: "키 조절", value: keyShiftLabel(ks) });
  const ms = asNum(d.matchStrength);
  if (d.referenceUsed || (ms !== null && ms > 0)) {
    specs.push({ label: "레퍼런스 매칭", value: `기준곡 톤 매칭 ${Math.round((ms ?? 0) * 100)}%` });
  }
  if (d.bypass) specs.push({ label: "사운드 처리", value: "원본 유지 (무가공 bypass)" });

  // 빠른 전문가 믹싱 값
  const q = d.quickPro as Record<string, unknown> | null | undefined;
  if (q && typeof q === "object") {
    const parts: string[] = [];
    const qv = asNum(q.vocalGainDb);
    const qi = asNum(q.instGainDb);
    const qc = asNum(q.carveDb);
    const qd = asNum(q.deessDb);
    const qw = asNum(q.stereoWidthPct);
    const ql = asNum(q.lowEqDb);
    const qa = asNum(q.airEqDb);
    const qr = asNum(q.compRatio);
    const qvrb = asNum(q.reverbPct);
    if (qv !== null) parts.push(`보컬 ${fmtDb(qv)}`);
    if (qi !== null) parts.push(`반주 ${fmtDb(qi)}`);
    if (qc !== null) parts.push(`머드 컷 ${fmtDb(qc)}`);
    if (qd !== null) parts.push(`디에싱 ${fmtDb(qd)}`);
    if (qw !== null) parts.push(`스테레오 폭 ${qw}%`);
    if (ql !== null) parts.push(`저역 EQ ${fmtDb(ql)}`);
    if (qa !== null) parts.push(`에어 EQ ${fmtDb(qa)}`);
    if (qr !== null) parts.push(`컴프 비율 ${qr}:1`);
    if (qvrb !== null) parts.push(`리버브 ${qvrb}%`);
    if (typeof q.gate === "string") parts.push(`게이트 ${MIX_GATE_LABEL[q.gate] ?? q.gate}`);
    if (parts.length) specs.push({ label: "빠른 전문가 설정", value: parts.join(" · ") });
  }

  // 6스템 밸런스 (마스터링 스튜디오)
  if (Array.isArray(d.stems)) {
    const parts: string[] = [];
    for (const raw of d.stems as unknown[]) {
      if (!raw || typeof raw !== "object") continue;
      const s = raw as Record<string, unknown>;
      const name = String(s.name ?? "");
      const label = MIX_STEM_LABEL[name] ?? (typeof s.label === "string" ? s.label : name);
      const gain = asNum(s.gainDb) ?? 0;
      const pan = asNum(s.pan) ?? 0;
      if (s.muted) parts.push(`${label} 뮤트`);
      else if (Math.abs(gain) > 1e-6 || Math.abs(pan) > 1e-6) {
        parts.push(`${label} ${fmtDb(gain)}${Math.abs(pan) > 1e-6 ? ` (${pan > 0 ? "우" : "좌"} ${Math.round(Math.abs(pan) * 100)}%)` : ""}`);
      }
    }
    if (parts.length) specs.push({ label: "스템 밸런스", value: parts.join(" · ") });
  }

  // 6밴드 EQ — 기본 프리셋과 달라진 밴드
  if (Array.isArray(d.eqBands)) {
    const changed: string[] = [];
    let total = 0;
    for (const raw of d.eqBands as unknown[]) {
      if (!raw || typeof raw !== "object") continue;
      const b = raw as Record<string, unknown>;
      total += 1;
      const id = String(b.id ?? "");
      const gain = asNum(b.gainDb) ?? 0;
      const base = MIX_EQ_DEFAULT[id] ?? asNum(b.defaultGain) ?? 0;
      if (Math.abs(gain - base) > 1e-6) {
        const label = typeof b.label === "string" ? b.label : id;
        const freq = asNum(b.freq);
        changed.push(`${label}${freq ? `(${freq}Hz)` : ""} ${fmtDb(gain)} (기본 ${fmtDb(base)})`);
      }
    }
    if (total > 0) {
      specs.push({ label: `EQ (${total}밴드)`, value: changed.length ? changed.join(" · ") : "기본 프리셋 유지" });
    }
  }

  // 멀티밴드 컴프레서
  const mb = d.multiband as Record<string, unknown> | null | undefined;
  if (mb && typeof mb === "object") {
    const low = asNum(mb.low), mid = asNum(mb.mid), high = asNum(mb.high);
    if (low !== null && mid !== null && high !== null) {
      specs.push({ label: "멀티밴드 컴프", value: `저역 ${low} · 중역 ${mid} · 고역 ${high} (기본 3.5 / 3.0 / 2.0)` });
    }
  }

  if (Array.isArray(d.addInstruments) && d.addInstruments.length > 0) {
    specs.push({
      label: "악기 추가",
      value: (d.addInstruments as unknown[]).map((id) => MIX_INSTRUMENT_LABEL[String(id)] ?? String(id)).join(", "),
    });
  }
  const out = d.output as Record<string, unknown> | null | undefined;
  if (out && typeof out === "object") {
    const bits = asNum(out.bitDepth), sr = asNum(out.sampleRate);
    const parts: string[] = [];
    if (bits) parts.push(`${bits}-bit`);
    if (sr) parts.push(`${sr / 1000}kHz`);
    if (out.phaseMode === "analog") parts.push("아날로그 위상");
    if (parts.length) specs.push({ label: "출력", value: parts.join(" / ") });
  }

  // 그 밖의 스칼라 값(다른 앱 AI MIXMASTER 기록 등) 안전 표시
  const known = new Set([
    "source", "mode", "genre", "outputMode", "targetLufs", "target_lufs", "truePeakDbtp", "true_peak_dbtp",
    "keyShift", "matchStrength", "referenceUsed", "manualCount", "summary", "items", "stems", "eqBands",
    "multiband", "quickPro", "addInstruments", "output", "title", "studioJobId", "bypass",
  ]);
  for (const [k, v] of Object.entries(d)) {
    if (known.has(k)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      specs.push({ label: k, value: String(v) });
    }
  }
  return specs;
}

function toMixItems(res: MixHistoryResponse): MixItem[] {
  const songJobIds = new Set<string>();
  const items: MixItem[] = [];
  for (const s of res.songs ?? []) {
    if (s.studioJobId) songJobIds.add(s.studioJobId);
    const d = s.contribDetail ?? {};
    const mode = s.mode ?? (typeof d.mode === "string" ? d.mode : "upload");
    items.push({
      key: `song:${s.id}`,
      createdAt: s.createdAt,
      title: s.title,
      sourceLabel: s.studioJobId ? "K-AI 스튜디오 → 심사 업로드" : "심사 업로드 (원본)",
      modeLabel: MIX_MODE_LABEL[mode] ?? mode,
      genre: s.genre,
      targetLufs: s.targetLufs,
      manualCount: s.manualCount ?? 0,
      summary: s.contribSummary,
      detail: d,
      proofHash: s.proofHash,
    });
  }
  for (const r of res.runs ?? []) {
    const d = r.contribDetail ?? {};
    // 같은 스튜디오 작업이 이미 심사 업로드 곡으로 표시되면 중복으로 보여 주지 않는다
    const jobId = typeof d.studioJobId === "string" ? d.studioJobId : null;
    if (jobId && songJobIds.has(jobId)) continue;
    const mode = typeof d.mode === "string" ? d.mode : r.kind;
    const sourceLabel =
      r.source === "ai_mixmaster"
        ? "AI MIXMASTER"
        : r.source === "kaim_studio"
          ? "K-AI 스튜디오"
          : r.source === "kaim_upload"
            ? "심사 업로드 (원본)"
            : r.source;
    items.push({
      key: `run:${r.id}`,
      createdAt: r.createdAt,
      title: r.trackTitle || "제목 없는 작업",
      sourceLabel,
      modeLabel: MIX_MODE_LABEL[mode] ?? mode,
      genre: r.genre,
      targetLufs: r.targetLufs,
      manualCount: r.manualCount ?? 0,
      summary: r.contribSummary,
      detail: d,
      proofHash: r.proofHash,
    });
  }
  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return items;
}

function ProofHashRow({
  hash,
  revealed,
  copied,
  onToggle,
  onCopy,
}: {
  hash: string;
  revealed: boolean;
  copied: boolean;
  onToggle: () => void;
  onCopy: () => void;
}) {
  if (!hash) return null;
  return (
    <div className="proof-hash-row" data-proof-hash={hash}>
      <span className="proof-hash-label">🔐 기록 시점 지문 (SHA-256):</span>
      <code className="proof-hash-code">{revealed ? hash : `${hash.slice(0, 16)}…`}</code>
      <button type="button" className="proof-hash-btn" onClick={onCopy}>
        {copied ? "✅ 복사됨" : "📋 복사"}
      </button>
      <button type="button" className="proof-hash-btn" onClick={onToggle}>
        {revealed ? "접기" : "전체 보기"}
      </button>
    </div>
  );
}

/** 💿 유통 신고 도우미 — AI·창작 기여 표기 요약 한 줄 (요약이 이미 항목 수로 시작하면 중복 생략) */
function distroCreditLine(it: MixItem): string {
  const rest = it.summary.replace(/^직접\s*사운드\s*디렉팅\s*\d+항목\s*/, "").trim();
  return `직접 사운드 디렉팅 ${it.manualCount}항목${rest ? ` · ${rest}` : ""}`;
}

/** 💿 유통 신고 도우미 — DistroKid·Spotify 등 등록용 메모 텍스트 */
function buildDistroMemo(it: MixItem): string {
  const lines = [
    "💿 유통 등록 메모 (DistroKid · Spotify 등)",
    `곡명: ${it.title}`,
    `장르: ${it.genre ?? "미지정"}`,
    `타깃 음압: ${it.targetLufs !== null ? `${it.targetLufs.toFixed(1)} LUFS` : "미지정"}`,
    "유통 파일 규격: WAV (16/24-bit · 44.1/48kHz) 권장",
    `사운드 디렉팅 요약: ${it.summary}`,
    `직접 사운드 디렉팅 항목: ${it.manualCount}항목`,
    `기록 시점 지문 (SHA-256): ${it.proofHash || "-"}`,
    "※ 실제 음원 유통 시에는 각 유통사(DistroKid 등)의 최신 AI 음원 정책과 약관을 직접 확인해 주세요.",
  ];
  return lines.join("\n");
}

function fmtNoteDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function copyNoteText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 폴백 시도 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function RoomView() {
  const { user, demo, openLogin } = useSession();
  const [data, setData] = useState<SongsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /* 🎼 홈 '무료 악보 생성' 딥링크(/room?score=1 또는 #score) — 첫 곡의 악보 패널을 바로 연다 */
  const [scoreDeep, setScoreDeep] = useState(false);
  /* 🎬 완곡 가사 영상·유튜브 딥링크(/room?video=1&songId=… 또는 #video) — 해당 곡(없으면 최근 3~6분 곡)의 패널을 연다 */
  const [videoDeep, setVideoDeep] = useState(false);
  const [videoSongParam, setVideoSongParam] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [genre, setGenre] = useState<string>("발라드");
  const [youtube, setYoutube] = useState("");
  const [paidAiPlan, setPaidAiPlan] = useState(true);
  const [contribution, setContribution] = useState("partial_edit");
  const [releasedElsewhere, setReleasedElsewhere] = useState(false);
  const [contentId, setContentId] = useState(false);
  const [agreeRights, setAgreeRights] = useState(false);
  const [agreeTrust, setAgreeTrust] = useState(false);
  const [agreePenalty, setAgreePenalty] = useState(false);
  const [jobs, setJobs] = useState<StudioJobItem[]>([]);
  const [pickedJob, setPickedJob] = useState<StudioJobItem | null>(null);
  const [skippedHiRes, setSkippedHiRes] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [busySong, setBusySong] = useState<string | null>(null);

  /* 📝 내 가사 · 프롬프트 보관함 상태 */
  const [notes, setNotes] = useState<LyricsNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notesMessage, setNotesMessage] = useState<string | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [confirmNoteId, setConfirmNoteId] = useState<string | null>(null);
  const [noteBusyId, setNoteBusyId] = useState<string | null>(null);
  const [noteCopiedKey, setNoteCopiedKey] = useState<string | null>(null);
  const [hashRevealed, setHashRevealed] = useState<Record<string, boolean>>({});
  const [hashCopiedKey, setHashCopiedKey] = useState<string | null>(null);
  const [distroCopiedKey, setDistroCopiedKey] = useState<string | null>(null);

  /* 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력 상태 */
  const [mixItems, setMixItems] = useState<MixItem[]>([]);
  const [mixLoading, setMixLoading] = useState(false);
  const [mixError, setMixError] = useState<string | null>(null);
  const [mixDemo, setMixDemo] = useState(false);
  const [openMixKey, setOpenMixKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<SongsResponse>("/api/songs");
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
    else setLoading(false);
  }, [user, load]);

  useEffect(() => {
    const check = () => {
      const params = new URLSearchParams(window.location.search);
      setScoreDeep(params.get("score") === "1" || window.location.hash === "#score");
      setVideoDeep(params.get("video") === "1" || window.location.hash === "#video");
      setVideoSongParam(params.get("songId"));
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);

  /* 딥링크로 들어오면 첫 곡 카드의 악보 패널이 열린 뒤 그 위치로 스크롤한다 */
  useEffect(() => {
    if (!scoreDeep || !user || !data || data.demo || data.songs.length === 0) return;
    const t = window.setTimeout(() => {
      document.getElementById("score-deeplink")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 450);
    return () => window.clearTimeout(t);
  }, [scoreDeep, user, data]);

  /* 악보는 6분 이하 · 접수가 끝난 곡만 만들 수 있다 — 그중 가장 최근 곡을 연다(없으면 첫 곡) */
  const scoreSongId = (() => {
    if (!scoreDeep || !data || data.demo) return null;
    const ok = data.songs.find(({ song }) => song.status !== "draft" && song.durationSec !== null && song.durationSec <= 360);
    return (ok ?? data.songs[0])?.song.id ?? null;
  })();

  /* 완곡 영상: songId 파라미터가 있으면 그 곡, 없으면 3~6분(180~360초) 곡 중 가장 최근 곡, 없으면 첫 곡 */
  const videoSongId = (() => {
    if (!videoDeep || !data || data.demo) return null;
    if (videoSongParam) {
      const hit = data.songs.find(({ song }) => song.id === videoSongParam);
      if (hit) return hit.song.id;
    }
    const ok = data.songs.find(
      ({ song }) => song.status !== "draft" && song.durationSec !== null && validateVideoDuration("auto", song.durationSec).ok,
    );
    return (ok ?? data.songs[0])?.song.id ?? null;
  })();

  /* 딥링크로 들어오면 완곡 영상 패널 위치로 스크롤한다 */
  useEffect(() => {
    if (!videoDeep || !user || !data || data.demo || !videoSongId) return;
    const t = window.setTimeout(() => {
      document.getElementById("video-deeplink")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 450);
    return () => window.clearTimeout(t);
  }, [videoDeep, user, data, videoSongId]);

  const loadNotes = useCallback(async () => {
    setNotesLoading(true);
    setNotesError(null);
    try {
      const res = await apiFetch<{ ok: true; notes: LyricsNote[]; demo?: boolean }>("/api/lyrics-notes");
      setNotes(res.notes ?? []);
    } catch (err) {
      setNotesError(errorMessage(err));
    } finally {
      setNotesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadNotes();
    else {
      setNotes([]);
      setNotesLoading(false);
    }
  }, [user, loadNotes]);

  const loadMixHistory = useCallback(async () => {
    setMixLoading(true);
    setMixError(null);
    try {
      const res = await apiFetch<MixHistoryResponse>("/api/mix-history");
      setMixItems(toMixItems(res));
      setMixDemo(Boolean(res.demo));
    } catch (err) {
      setMixError(errorMessage(err));
    } finally {
      setMixLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) void loadMixHistory();
    else {
      setMixItems([]);
      setMixLoading(false);
    }
  }, [user, loadMixHistory]);

  async function copyHash(key: string, hash: string) {
    const ok = await copyNoteText(hash);
    if (!ok) return;
    setHashCopiedKey(key);
    window.setTimeout(() => setHashCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  }

  async function copyDistroMemo(key: string, text: string) {
    const ok = await copyNoteText(text);
    if (!ok) return;
    setDistroCopiedKey(key);
    window.setTimeout(() => setDistroCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  }

  async function handleCopyNote(key: string, text: string) {
    const ok = await copyNoteText(text);
    if (!ok) return;
    setNoteCopiedKey(key);
    window.setTimeout(() => setNoteCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  }

  async function deleteNote(id: string) {
    setNotesError(null);
    setNotesMessage(null);
    setNoteBusyId(id);
    try {
      await apiFetch(`/api/lyrics-notes?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setNotes((prev) => prev.filter((n) => n.id !== id));
      setConfirmNoteId(null);
      if (openNoteId === id) setOpenNoteId(null);
      setNotesMessage("🗑 보관함에서 삭제했습니다.");
    } catch (err) {
      setNotesError(errorMessage(err));
    } finally {
      setNoteBusyId(null);
    }
  }

  const plan = user ? planOf(user.plan) : null;
  // 관리자 계정은 월 업로드 한도(예: 23 / 5)를 적용하지 않고 무제한으로 표시한다.
  const adminUnlimited = Boolean(user && (user.role === "admin" || user.admin));

  const loadJobs = useCallback(async () => {
    try {
      const res = await apiFetch<{ jobs: StudioJobItem[] }>("/api/studio/process");
      const done = (res.jobs ?? []).filter((j) => j.status === "succeeded");
      // 32-bit/96kHz 하이레조 마스터는 심사 접수용(24-bit/48kHz)이 아니므로 목록에서 제외한다.
      const reviewable = done.filter((j) => !(j.resultKey ?? "").includes("-32bit-96k"));
      setSkippedHiRes(done.length - reviewable.length);
      setJobs(reviewable.slice(0, 3));
    } catch {
      setJobs([]);
      setSkippedHiRes(0);
    }
  }, []);

  const openForm = () => {
    setOpen((v) => !v);
    if (!open) void loadJobs();
  };

  const { catchSurvey, surveyModal } = useSurveyGate(() => void upload());

  async function upload() {
    setError(null);
    setMessage(null);
    if (!file && !pickedJob) return setError("WAV 파일을 선택하거나 스튜디오 완료곡을 골라 주세요.");
    if (!agreeRights || !agreeTrust || !agreePenalty) return setError("권리 서약 3개 항목에 모두 동의해야 업로드할 수 있습니다.");
    setUploading(true);
    setUploadPct(0);
    try {
      const init = await apiFetch<{
        songId: string;
        uploadUrl: string | null;
        key: string;
        demo: boolean;
        complete?: boolean;
        analysis?: { score: number | null; stageLabel: string | null };
      }>("/api/songs/upload", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim() || file?.name.replace(/\.wav$/i, "") || "스튜디오 마스터",
          genre,
          studioJobId: pickedJob?.id,
          filename: file?.name,
          fileSizeBytes: file?.size,
          youtubeUrl: youtube.trim() || undefined,
          rights: {
            paidAiPlan,
            contributionScope: contribution,
            releasedElsewhere,
            contentIdRegistered: contentId,
            noInfringement: true,
            noTrustContract: true,
            penaltyAgreed: true,
          },
        }),
      });

      if (init.complete) {
        const score = init.analysis?.score ?? null;
        setMessage(
          score
            ? `📤 스튜디오 완성곡을 그대로 접수했습니다 — 1차 AI 청음 ${score}점 (${init.analysis?.stageLabel ?? "판정"}).`
            : "📤 스튜디오 완성곡을 그대로 접수했습니다.",
        );
        setFile(null);
        setPickedJob(null);
        setTitle("");
        setYoutube("");
        setAgreeRights(false);
        setAgreeTrust(false);
        setAgreePenalty(false);
        setOpen(false);
        await load();
        return;
      }

      if (init.uploadUrl && file) {
        await putToSignedUrl(init.uploadUrl, file, setUploadPct);
      }

      const done = await apiFetch<{ song: Song; analysis?: { score: number | null; stageLabel: string | null }; demo: boolean }>(
        "/api/songs/upload",
        { method: "PUT", body: JSON.stringify({ songId: init.songId, title: title.trim() || undefined, genre }) },
      );
      const score = done.analysis?.score;
      setMessage(
        score
          ? `📤 업로드 완료 — 1차 AI 청음 ${score}점 (${done.analysis?.stageLabel ?? "판정"}). 곡 카드에서 다음 단계를 진행하세요.`
          : "📤 업로드 완료. 1차 AI 청음 결과가 곧 반영됩니다.",
      );
      setFile(null);
      setTitle("");
      setYoutube("");
      setAgreeRights(false);
      setAgreeTrust(false);
      setAgreePenalty(false);
      setOpen(false);
      await load();
    } catch (err) {
      if (!catchSurvey(err)) setError(errorMessage(err));
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  }

  async function advance(songId: string) {
    setBusySong(songId);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ message: string; stages: StageStatus[]; song: Song }>(`/api/songs/${songId}/advance`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMessage(res.message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusySong(null);
    }
  }

  if (!user) {
    return (
      <Card>
        <SectionTitle title="👤 내 방" />
        <div className="mt-2 grid gap-1.5 sm:grid-cols-3" data-room-public-links>
          <Link href="/score" className="btn-sub justify-center">
            🎼 악보 만들기
          </Link>
          <Link href="/studio" className="btn-sub justify-center">
            🎛️ 믹싱·마스터링
          </Link>
          <Link href="/video" className="btn-sub justify-center">
            🎬 숏폼·완곡 영상
          </Link>
        </div>
        <p className="mt-1.5 text-[0.72rem] leading-snug text-muted">
          위 기능은 로그인 없이 먼저 둘러볼 수 있어요. 내 방은 로그인하면 내 곡·심사 현황이 열립니다.
        </p>
        {scoreDeep ? (
          <p
            role="status"
            className="mt-2 rounded-[12px] border px-3 py-2 text-[0.8rem] font-bold leading-relaxed"
            style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" }}
          >
            🎼 악보 만들기로 들어오셨어요. 로그인하면 바로 악보 만들기 칸이 열립니다.
          </p>
        ) : null}
        {videoDeep ? (
          <p
            role="status"
            className="mt-2 rounded-[12px] border px-3 py-2 text-[0.8rem] font-bold leading-relaxed"
            style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" }}
          >
            🎬 완곡 가사 영상·유튜브로 들어오셨어요. 로그인하면 바로 완곡 영상 칸이 열립니다.
            <br />
            ⏱ 시간 한도: 곡 길이 <b>3~6분(180~360초)</b>이면 자동 생성·내 배경영상(①②)으로 만들 수 있고, 완성본 MP4(③)는 길이 제한 없음(500MB 이하)입니다.
            <br />
            🎟 유튜브 업로드 오픈 전까지 ③ 완성본 등록은 월 횟수에서 제외됩니다(하루 3곡 한도는 그대로).
          </p>
        ) : null}
        <p className="mt-2 text-[0.82rem] leading-relaxed text-muted">
          완성 WAV를 올리면 1차 AI 청음 → 2차 회원 블라인드 → 상위 % 판정 → 3차 전문가 → 등급 확정의 5단계 심사가
          시작됩니다. 로그인하면 이번 달 업로드 한도와 진행 상황을 볼 수 있습니다.
        </p>
        <button type="button" className="btn mt-2" onClick={() => openLogin()}>
          로그인 · 무료 가입
        </button>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {scoreDeep && data && !data.demo && data.songs.length === 0 && !open ? (
        <Card className="score-target">
          <p role="status" className="text-[0.86rem] font-bold leading-relaxed" data-score-need-song>
            🎼 악보는 내 방에 올린 곡으로 만들어요. 먼저 완성 WAV를 올려 주세요.
          </p>
          <button type="button" className="btn mt-2 w-full sm:w-auto" onClick={openForm}>
            📤 완성곡 업로드
          </button>
        </Card>
      ) : null}
      {videoDeep && data && !data.demo && data.songs.length === 0 && !open ? (
        <Card>
          <p role="status" className="text-[0.86rem] font-bold leading-relaxed" data-video-need-song>
            🎬 완곡 가사 영상은 내 방에 올린 곡(3~6분 · 180~360초)으로 만들어요. 먼저 완성 WAV를 올려 주세요. (완성본 MP4를 등록할 때도 그 곡의 WAV가 먼저 필요합니다 · 영상 길이 제한 없음 · 500MB 이하 · 유튜브 업로드 오픈 전까지 ③은 월 횟수 제외)
          </p>
          <button type="button" className="btn mt-2 w-full sm:w-auto" onClick={openForm}>
            📤 완성곡 업로드
          </button>
        </Card>
      ) : null}
      <div data-room-plan-card>
      <Card>
        <SectionTitle title="👤 내 방 · 내 플랜 & 곡 심사" right={demo ? "체험 모드" : plan?.label ?? ""} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 rounded-[10px] border border-line bg-surface2 px-2.5 py-2" data-room-plan>
          <b className="text-[0.8rem]">💳 내 플랜 · {plan?.label ?? "-"}</b>
          <span className="text-[0.72rem] text-muted">{plan?.note}</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          <div className="kpi" data-room-kpi="uploads">
            <b>
              {adminUnlimited ? `${user.uploadsThisMonth} / 관리자(무제한)` : `${user.uploadsThisMonth} / ${user.uploadLimit}`}
            </b>
            <span>이번 달 업로드</span>
          </div>
          <div className="kpi" data-room-kpi="retries">
            <b>{user.retriesPerSong}회</b>
            <span>곡당 재처리</span>
          </div>
          <div className="kpi" data-room-kpi="points">
            <b>{user.points.toLocaleString()}P</b>
            <span>사용 가능</span>
          </div>
          <div className="kpi" data-room-kpi="pending">
            <b>{user.pendingPoints.toLocaleString()}P</b>
            <span>검증 대기</span>
          </div>
        </div>
        <div className="mt-2">
          {adminUnlimited ? (
            <p className="text-[0.72rem] text-muted">관리자 계정은 월 업로드 한도가 적용되지 않습니다.</p>
          ) : (
            <Meter value={user.uploadLimit ? (user.uploadsThisMonth / user.uploadLimit) * 100 : 0} />
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" className="btn" onClick={openForm}>
            {open ? "✕ 업로드 닫기" : "📤 완성곡 업로드 (1차 AI 판단 즉시 실행)"}
          </button>
          {user.role === "admin" ? (
            <Link href="/admin" className="btn-sub">
              🧾 관리자
            </Link>
          ) : null}
        </div>
      </Card>
      </div>

      {open ? (
        <Card>
          <SectionTitle title="📤 심사 업로드" right="24-bit/48kHz WAV · 150MB 이하" />
          <p className="mt-1 text-[0.7rem] leading-relaxed text-muted">
            심사 접수는 16/24-bit PCM · 44.1/48kHz WAV만 가능합니다. 스튜디오에서 32-bit/96kHz로 내보낸 마스터는 심사에 올릴 수 없으니 24-bit/48kHz로 다시 마스터해 주세요.
          </p>
          <div className="mt-2 flex flex-col gap-2">
            {jobs.length > 0 ? (
              <div className="step-box flex flex-col gap-1.5">
                <b className="text-[0.8rem]">🎛️ 최근 스튜디오 완료곡 바로 접수</b>
                {jobs.map((job) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setPickedJob(pickedJob?.id === job.id ? null : job)}
                    className={`flex items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-left ${
                      pickedJob?.id === job.id ? "border-primary bg-primary-soft" : "border-line bg-surface"
                    }`}
                  >
                    <span className="text-[0.76rem] font-semibold">
                      {job.mode === "master_pro" ? "마스터링 스튜디오" : job.mode === "quick_pro" ? "빠른 전문가 믹싱" : "원클릭 마스터링"} ·{" "}
                      {job.targetLufs} LUFS
                    </span>
                    <span className="font-mono text-[0.68rem] text-muted">
                      {new Date(job.createdAt).toLocaleDateString("ko-KR")} {pickedJob?.id === job.id ? "선택됨" : ""}
                    </span>
                  </button>
                ))}
                <span className="text-[0.68rem] text-muted">
                  선택하면 파일 업로드 없이 그 마스터를 그대로 심사에 올립니다. (선택하지 않으면 아래 파일 선택 사용)
                </span>
                {skippedHiRes > 0 ? (
                  <span className="text-[0.68rem] font-semibold text-amber-700 dark:text-amber-300">
                    ※ 32-bit/96kHz 하이레조로 내보낸 완료곡 {skippedHiRes}건은 심사 접수용(24-bit/48kHz)이 아니어서 목록에서 빠졌습니다. 스튜디오에서 24-bit/48kHz로 다시 마스터한 뒤 접수해 주세요.
                  </span>
                ) : null}
              </div>
            ) : null}

            <label className={`filepick ${file ? "has-file" : ""}`}>
              <span className="min-w-0">
                <span className="block break-all text-[0.82rem] font-extrabold">
                  {file ? `✅ ${file.name}` : "📁 믹싱·마스터링 끝난 WAV 파일 선택"}
                </span>
                <span className="mt-0.5 block text-[0.7rem] text-muted">
                  {file ? `${(file.size / 1024 / 1024).toFixed(1)}MB` : "저장해 둔 완성 WAV 파일을 고르거나 스튜디오 완료곡을 올리세요"}
                </span>
              </span>
              <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-1 text-[0.7rem] font-bold">찾아보기</span>
              <input
                type="file"
                accept="audio/wav,.wav"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  setFile(picked);
                  if (picked) setPickedJob(null);
                  if (picked && !title) setTitle(picked.name.replace(/\.wav$/i, ""));
                }}
              />
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
                곡 제목
                <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="곡 제목 (파일 선택 시 자동 입력)" maxLength={120} />
              </label>
              <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
                장르
                <select className="field" value={genre} onChange={(e) => setGenre(e.target.value)}>
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-[0.78rem] font-semibold">
              유튜브 뮤비·홍보 링크 (선택)
              <input className="field" type="url" value={youtube} onChange={(e) => setYoutube(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
            </label>

            <div className="step-box flex flex-col gap-2 text-[0.76rem]">
              <b>🔐 문답형 권리 서약 (필수)</b>
              <div className="grid gap-1.5 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  유료 AI 플랜 사용 여부
                  <select className="field" value={paidAiPlan ? "yes" : "no"} onChange={(e) => setPaidAiPlan(e.target.value === "yes")}>
                    <option value="yes">유료 플랜 사용 (영수증 인증 대상)</option>
                    <option value="no">무료 플랜</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  본인 창작 기여 범위
                  <select className="field" value={contribution} onChange={(e) => setContribution(e.target.value)}>
                    {CONTRIBUTION.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  타 플랫폼 기발매 여부
                  <select className="field" value={releasedElsewhere ? "yes" : "no"} onChange={(e) => setReleasedElsewhere(e.target.value === "yes")}>
                    <option value="no">미발매 신곡</option>
                    <option value="yes">이미 발매 (미신탁이면 가능)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  유튜브 Content ID 등록
                  <select className="field" value={contentId ? "yes" : "no"} onChange={(e) => setContentId(e.target.value === "yes")}>
                    <option value="no">등록 안 됨</option>
                    <option value="yes">등록됨 (매장 BGM만 가능)</option>
                  </select>
                </label>
              </div>
              <label className="flex items-start gap-1.5">
                <input type="checkbox" checked={agreeRights} onChange={(e) => setAgreeRights(e.target.checked)} className="mt-0.5" />
                <span>타인의 가사·멜로디·특정 가수 목소리를 무단 도용하지 않았습니다.</span>
              </label>
              <label className="flex items-start gap-1.5">
                <input type="checkbox" checked={agreeTrust} onChange={(e) => setAgreeTrust(e.target.checked)} className="mt-0.5" />
                <span>음저협·함저협·음실련·음산협 4개 단체 미신탁 · 타사 독점계약이 없는 곡입니다.</span>
              </label>
              <label className="flex items-start gap-1.5">
                <input type="checkbox" checked={agreePenalty} onChange={(e) => setAgreePenalty(e.target.checked)} className="mt-0.5" />
                <span>
                  <b>[필수 서약]</b> 사실과 다를 경우 곡 삭제·자격 정지·정산금/포인트 환수 및 민·형사상 책임이 본인에게 있음에
                  동의합니다.
                </span>
              </label>
            </div>

            {uploading && uploadPct > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="text-[0.72rem] text-muted">업로드 {uploadPct}%</span>
                <Meter value={uploadPct} />
              </div>
            ) : null}

            <button type="button" className="btn btn-green" disabled={uploading} onClick={() => void upload()}>
              {uploading ? "업로드·검증 중…" : "📤 심사 업로드 시작 (1차 AI 판단 즉시 실행)"}
            </button>
          </div>
        </Card>
      ) : null}

      {surveyModal}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {message ? <Alert tone="good">{message}</Alert> : null}

      {/* ============ 📝 내 가사 · 프롬프트 보관함 (날짜별 저장) ============ */}
      <Card>
        <SectionTitle
          title="📝 내 가사 · 프롬프트 보관함"
          right={notes.length > 0 ? `${notes.length}개 저장됨` : "날짜별 저장"}
        />
        <p className="mt-1.5 text-[0.76rem] leading-relaxed text-muted">
          스튜디오의 <b className="text-ink">Suno용 프롬프트 도우미</b>에서 <b className="text-ink">[💾 내 방에 저장]</b>한 제목·가사·스타일
          프롬프트를 날짜별로 모아 봅니다. <b className="text-ink">복사·Suno 열기만 해도 자동 저장됩니다 (직접 끄거나 언제든 삭제 가능)</b>. 항목을 누르면 본문이 펼쳐지고, 복사·삭제할 수 있어요.
        </p>
        {notesError ? (
          <div className="mt-2">
            <Alert tone="error">{notesError}</Alert>
          </div>
        ) : null}
        {notesMessage ? (
          <div className="mt-2">
            <Alert tone="good">{notesMessage}</Alert>
          </div>
        ) : null}
        {notesLoading ? (
          <Spinner label="보관함을 불러오는 중" />
        ) : notes.length === 0 ? (
          <Empty>아직 저장한 가사·프롬프트가 없습니다. 스튜디오의 Suno용 프롬프트 도우미에서 가사를 만들고 [💾 내 방에 저장]을 눌러 보세요.</Empty>
        ) : (
          <div className="mt-2 flex flex-col gap-2" data-sph="room-notes">
            {notes.map((n) => {
              const expanded = openNoteId === n.id;
              return (
                <div key={n.id} className="lyric-note" data-note-id={n.id}>
                  <div className="lyric-note-head">
                    <button
                      type="button"
                      className="lyric-note-main"
                      aria-expanded={expanded}
                      onClick={() => setOpenNoteId(expanded ? null : n.id)}
                    >
                      <span className="lyric-note-date">{fmtNoteDate(n.createdAt)}</span>
                      <span className="lyric-note-title">{expanded ? "▾" : "▸"} {n.title}</span>
                      <span className="lyric-note-meta">
                        {n.source === "ai" ? "✨ AI 맞춤 작사" : "📝 예시·템플릿 가사"}
                        {n.genre ? ` · ${n.genre}` : ""}
                        {n.mood ? ` · ${n.mood}` : ""}
                      </span>
                      <span
                        className={`lyric-note-edit ${(n.editRatio ?? 0) > 0 ? "on" : ""}`}
                        data-note-edit={n.editRatio ?? 0}
                      >
                        ✍️ 직접 수정 {n.editRatio ?? 0}%
                      </span>
                    </button>
                    <div className="lyric-note-actions">
                      <button type="button" onClick={() => void handleCopyNote(`${n.id}:lyrics`, n.lyrics)}>
                        {noteCopiedKey === `${n.id}:lyrics` ? "✅ 복사됨!" : "📋 가사 복사"}
                      </button>
                      {n.stylePrompt ? (
                        <button type="button" onClick={() => void handleCopyNote(`${n.id}:style`, n.stylePrompt)}>
                          {noteCopiedKey === `${n.id}:style` ? "✅ 복사됨!" : "📋 프롬프트 복사"}
                        </button>
                      ) : null}
                      <a href="https://suno.com/create" target="_blank" rel="noreferrer">
                        🎵 Suno 열기 ↗
                      </a>
                      <LinkedAppLinks lyrics={n.lyrics} testPrefix="room-note" />
                      {confirmNoteId === n.id ? (
                        <>
                          <button
                            type="button"
                            className="lyric-note-del"
                            disabled={noteBusyId === n.id}
                            onClick={() => void deleteNote(n.id)}
                          >
                            {noteBusyId === n.id ? "삭제 중…" : "삭제 확인"}
                          </button>
                          <button type="button" onClick={() => setConfirmNoteId(null)} disabled={noteBusyId === n.id}>
                            취소
                          </button>
                        </>
                      ) : (
                        <button type="button" className="lyric-note-del" onClick={() => setConfirmNoteId(n.id)}>
                          🗑 삭제
                        </button>
                      )}
                    </div>
                  </div>
                  <ProofHashRow
                    hash={n.proofHash ?? ""}
                    revealed={Boolean(hashRevealed[`note:${n.id}`])}
                    copied={hashCopiedKey === `note:${n.id}`}
                    onToggle={() => setHashRevealed((prev) => ({ ...prev, [`note:${n.id}`]: !prev[`note:${n.id}`] }))}
                    onCopy={() => void copyHash(`note:${n.id}`, n.proofHash ?? "")}
                  />
                  {expanded ? (
                    <div className="lyric-note-body">
                      <div>
                        <b>📝 가사</b>
                        <pre>{n.lyrics}</pre>
                      </div>
                      <div>
                        <b>🎼 스타일 프롬프트 (Suno용 Style)</b>
                        <pre>{n.stylePrompt || "-"}</pre>
                      </div>
                      {n.excludeStyles ? (
                        <div>
                          <b>🚫 제외 태그 (Exclude Styles)</b>
                          <pre>{n.excludeStyles}</pre>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ============ 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력 ============ */}
      <Card>
        <SectionTitle
          title="🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력"
          right={mixItems.length > 0 ? `${mixItems.length}건 기록됨` : "작업 과정 기록"}
        />
        <div className="mix-guide" data-mix="guide">
          <b>ℹ️ 확인 가능한 설명</b>
          <p>
            작업 과정 기록입니다 — 법적 효력을 보장하지 않으며, 구체적 권리 판단은 별도 기준과 법률 자문을 따릅니다.
          </p>
        </div>
        <p className="mt-1.5 text-[0.76rem] leading-relaxed text-muted">
          <b className="text-ink">K-AI MUSIC 스튜디오·심사 업로드</b>와 <b className="text-ink">AI MIXMASTER</b>에서 이 회원이 직접 조절한 스템
          밸런스·EQ·컴프·타깃 LUFS·레퍼런스 매칭 내역을 날짜별로 모아 봅니다. 항목을 누르면 상세 조절 내역이 펼쳐지고,{" "}
          <b className="text-ink">🔐 기록 시점 지문 (SHA-256)</b>으로 기록을 확인·복사할 수 있어요.
        </p>
        {mixError ? (
          <div className="mt-2">
            <Alert tone="error">{mixError}</Alert>
          </div>
        ) : null}
        {mixLoading ? (
          <Spinner label="사운드 디렉팅 이력을 불러오는 중" />
        ) : mixItems.length === 0 ? (
          <Empty>
            아직 기록된 믹싱·마스터링 이력이 없습니다. 스튜디오에서 곡을 마스터링하거나 AI MIXMASTER에서 렌더하면 이곳에 사운드
            디렉팅 이력이 자동 기록됩니다.
          </Empty>
        ) : (
          <div className="mt-2 flex flex-col gap-2" data-mix="room-history">
            {mixItems.map((it) => {
              const expanded = openMixKey === it.key;
              const items = mixDetailItems(it.detail);
              const specs = mixSpecs(it);
              const badge = mixBadge(it);
              return (
                <div key={it.key} className="lyric-note mix-item" data-mix-id={it.key}>
                  <div className="lyric-note-head">
                    <button
                      type="button"
                      className="lyric-note-main"
                      aria-expanded={expanded}
                      onClick={() => setOpenMixKey(expanded ? null : it.key)}
                    >
                      <span className="lyric-note-date">{fmtNoteDate(it.createdAt)}</span>
                      <span className="lyric-note-title">
                        {expanded ? "▾" : "▸"} {it.title}
                      </span>
                      <span className="lyric-note-meta">
                        {it.sourceLabel} · {it.modeLabel}
                        {it.genre ? ` · ${it.genre}` : ""}
                        {it.targetLufs !== null ? ` · 타깃 ${it.targetLufs.toFixed(1)} LUFS` : ""}
                      </span>
                      <span className={`lyric-note-edit ${it.manualCount >= 2 ? "on" : ""}`} data-mix-badge={it.manualCount}>
                        {badge}
                      </span>
                    </button>
                  </div>
                  <ProofHashRow
                    hash={it.proofHash}
                    revealed={Boolean(hashRevealed[it.key])}
                    copied={hashCopiedKey === it.key}
                    onToggle={() => setHashRevealed((prev) => ({ ...prev, [it.key]: !prev[it.key] }))}
                    onCopy={() => void copyHash(it.key, it.proofHash)}
                  />
                  {expanded ? (
                    <div className="lyric-note-body">
                      <div>
                        <b>🎛️ 사운드 디렉팅 요약</b>
                        <p className="mix-summary" data-mix="summary">{it.summary}</p>
                      </div>
                      <div>
                        <b>{it.manualCount >= 2 ? `✍️ 직접 조절한 항목 (${it.manualCount}항목)` : `🎛️ 미세 조정 항목 (${it.manualCount}항목)`}</b>
                        {items.length > 0 ? (
                          <div className="mix-chips">
                            {items.map((item, idx) => (
                              <span key={`${it.key}:item:${idx}`} className="mix-chip">
                                <b>{item.label}</b> {item.value}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="mix-empty">
                            {it.manualCount > 0 ? "상세 항목 정보가 없습니다." : /원본\s*유지/.test(it.summary) ? "사운드 처리를 하지 않은 원본 그대로입니다." : "기본 프리셋(원클릭 자동 마스터링)으로 처리했습니다."}
                          </p>
                        )}
                      </div>
                      <div>
                        <b>📋 상세 조절 내역</b>
                        <div className="mix-specs">
                          {specs.map((s, idx) => (
                            <div key={`${it.key}:spec:${idx}`} className="mix-spec">
                              <span className="mix-spec-label">{s.label}</span>
                              <span className="mix-spec-value">{s.value}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <b>🔐 기록 시점 지문 (SHA-256)</b>
                        <pre className="proof-hash-full" data-proof-hash-full={it.proofHash}>{it.proofHash}</pre>
                        <p className="mix-empty">
                          이 지문은 기록 내용을 바꾸면 함께 바뀌는 전자 지문입니다. 기록 시점과 내용을 확인할 때 이 값을 함께 보관하세요.
                        </p>
                      </div>
                      <div className="distro-guide" data-mix="distro-guide">
                        <b className="distro-title">💿 유통 신고 도우미 (DistroKid · Spotify)</b>
                        <div className="distro-section" data-distro="spec">
                          <span className="distro-label">🎵 유통 파일 규격</span>
                          <p className="distro-text">
                            WAV (16/24-bit · 44.1/48kHz) 권장 · 타깃 음압{" "}
                            <b className="distro-strong" data-distro="target-lufs">
                              {it.targetLufs !== null ? `${it.targetLufs.toFixed(1)} LUFS` : "미지정"}
                            </b>
                          </p>
                        </div>
                        <div className="distro-section" data-distro="credit">
                          <span className="distro-label">🧾 AI·창작 기여 표기 요약</span>
                          <p className="distro-text" data-distro="summary">
                            {distroCreditLine(it)}
                          </p>
                          <p className="distro-text distro-hash-line">
                            🔐 기록 시점 지문 (SHA-256):{" "}
                            <code className="distro-hash" title={it.proofHash} data-distro="hash">
                              {it.proofHash ? `${it.proofHash.slice(0, 16)}…` : "-"}
                            </code>
                          </p>
                        </div>
                        <p className="distro-note">
                          "실제 음원 유통 시에는 각 유통사(DistroKid 등)의 최신 AI 음원 정책과 약관을 직접 확인해 주세요."
                        </p>
                        <button
                          type="button"
                          className={`distro-copy-btn${distroCopiedKey === it.key ? " copied" : ""}`}
                          data-mix="distro-copy"
                          onClick={() => void copyDistroMemo(it.key, buildDistroMemo(it))}
                        >
                          {distroCopiedKey === it.key ? "✓ 복사됨" : "📋 유통 등록 메모 복사"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
            {mixDemo ? (
              <p className="px-1 text-[0.68rem] text-muted">체험 모드에서는 사운드 디렉팅 이력이 저장되지 않습니다.</p>
            ) : null}
          </div>
        )}
      </Card>

      {loading ? (
        <Card>
          <Spinner label="내 곡을 불러오는 중" />
        </Card>
      ) : !data || data.songs.length === 0 ? (
        <Card>
          <Empty>아직 업로드한 곡이 없습니다. 완성 WAV를 올려 5단계 심사를 시작해 보세요.</Empty>
        </Card>
      ) : (
        data.songs.map(({ song, stages }) => {
          const rank = rankBadgeOf(song);
          return (
          <Card key={song.id} className={song.id === scoreSongId ? "score-target" : ""}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <b className="text-[0.9rem]">{song.title}</b>
                  {song.finalGrade && song.finalGrade !== "PENDING" ? (
                    <Tag tone={song.finalGrade === "PREMIUM" ? "prem" : song.finalGrade === "NEEDS_REWORK" ? "default" : "sel"}>
                      {song.finalGrade}
                    </Tag>
                  ) : (
                    <Tag>심사 중</Tag>
                  )}
                  <Tag tone={rank.state === "none" ? "off" : "rank"} title={rank.mainTitle}>
                    {rank.main}
                  </Tag>
                  {rank.sub ? (
                    <span className="tag-rank-sub" title={rank.subTitle ?? undefined}>
                      {rank.sub}
                    </span>
                  ) : null}
                  <span className="text-[0.7rem] text-muted">
                    {song.genre} · {song.durationSec ? `${Math.floor(song.durationSec / 60)}:${String(Math.round(song.durationSec % 60)).padStart(2, "0")}` : "-"}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[0.7rem] text-muted">
                  <span data-song-ai-score data-ai-demo={song.aiDemo ? "1" : undefined}>
                    AI {song.aiScore ?? "-"}
                    {song.aiDemo ? <b className="text-gold" title="실제 청음 서버가 설정되지 않아 만든 데모 점수입니다. 심사(2차 블라인드) 배정에서 제외됩니다."> (데모 점수 · 심사 배정 제외)</b> : null}
                  </span>
                  <span>블라인드 {song.blindScore ?? "-"} ({song.blindCount}/5)</span>
                  <span>상위 {song.topPct !== null ? `${song.topPct}%` : "-"}</span>
                  <span>전문가 {song.expertScore ?? "-"} ({song.expertCount}/3)</span>
                  <span title="공정차트 점수 — 차트 순위와는 별개">차트점수 {song.chartScore.toFixed(1)}</span>
                </div>
              </div>
              {song.youtubeUrl ? (
                <a href={song.youtubeUrl} target="_blank" rel="noreferrer" className="btn-sub shrink-0 px-2 py-1 text-[0.7rem]">
                  ▶ 유튜브
                </a>
              ) : null}
            </div>

            <div className="mt-2 grid grid-cols-5 gap-1">
              {stages.map((s) => (
                <div
                  key={s.stage}
                  className={`rounded-[8px] border px-1 py-1.5 text-center ${
                    s.state === "done"
                      ? "border-good bg-surface2"
                      : s.state === "now"
                        ? "border-primary bg-primary-soft"
                        : "border-line bg-surface opacity-60"
                  }`}
                  title={s.detail}
                >
                  <div className="text-[0.58rem] font-black text-muted">{s.stage}</div>
                  <div className="text-[0.64rem] font-bold leading-tight">{s.label}</div>
                  <div className="mt-0.5 line-clamp-2 text-[0.56rem] leading-tight text-muted">{s.detail}</div>
                </div>
              ))}
            </div>

            {song.rejectionReason ? (
              <p className="mt-1.5 text-[0.72rem] text-gold">⚠️ {song.rejectionReason}</p>
            ) : null}

            <div className="mt-2 flex flex-wrap gap-1.5">
              {song.status !== "completed" ? (
                <button type="button" className="btn flex-1" disabled={busySong === song.id} onClick={() => void advance(song.id)}>
                  {busySong === song.id ? "처리 중…" : `▶ 다음 심사 단계 진행 (${song.stage}단계)`}
                </button>
              ) : (
                <span className="step-box flex-1 text-center text-[0.76rem]">
                  ✅ 심사 완료 · {song.finalGrade === "PREMIUM" ? "전문가 차트·매장 BGM 배치" : song.finalGrade === "SELECTED" ? "일반 차트 반영" : "등급 확정"}
                </span>
              )}
              <Link href="/studio" className="btn-sub">
                🎛️ 재처리
              </Link>
            </div>

            {/* 🎵 한 번 올리면 세 가지 — 같은 곡으로 믹싱 · 악보 · 영상 (재업로드 0회) */}
            <SongHub songId={song.id} title={song.title} className="mt-2" compact />

            {!data.demo ? (
              <div id={song.id === scoreSongId ? "score-deeplink" : undefined} className="scroll-mt-[118px]">
                <ScorePanel trackId={song.id} title={song.title} autoOpen={song.id === scoreSongId} />
              </div>
            ) : null}

            {!data.demo ? (
              <div id={song.id === videoSongId ? "video-deeplink" : undefined} className="scroll-mt-[118px]">
                <VideoPanel
                  trackId={song.id}
                  title={song.title}
                  artist={song.artist}
                  durationSec={song.durationSec}
                  autoOpen={song.id === videoSongId}
                />
              </div>
            ) : null}
          </Card>
          );
        })
      )}

      {data?.demo ? (
        <p className="px-1 text-[0.68rem] text-muted">
          체험 모드 곡은 실제로 저장되지 않습니다. 단계 진행 버튼을 누르면 5단계 파이프라인을 순서대로 확인할 수 있습니다.
        </p>
      ) : null}
    </div>
  );
}
