"use client";
/**
 * 내 방 곡 카드 안에 붙는 "🎬 완곡 영상 / 유튜브" 칸.
 *  맨 윗줄: 제작 순서 5단계 번호순 안내 바(① 음원·방식 → ② 가사·싱크 → ③ 배경·자막 → ④ 만들기 → ⑤ 저장·유튜브)
 *  아래 블록도 같은 ①~⑤ 번호순으로 위에서 아래로 이어진다.
 *   경로 1 자동 생성(그라데이션·커버 배경 + 내 마스터링 음원 + 한·영 2줄 자막, 16:9 1920×1080)
 *   경로 2 본인 배경 영상(≤500MB) + 음원·가사 입히기
 *   경로 3 완성본 MP4(≤500MB) 그대로 올리기 — 렌더 없이 검증만
 * 가사는 LRC 불러오기 / 줄별 시간 직접 입력 / 균등 자동 배분(폴백) + 영어 병행 열(+AI 번역).
 * 완성된 영상은 MP4 다운로드(강제 attachment) 또는 본인 유튜브 채널 자동 업로드(기본 비공개).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { SHORTFORM_MV_URL } from "@/lib/linked-apps";
import {
  PRIVACY_LABEL,
  SYNC_SOURCE_LABEL,
  VIDEO_PATH_LABEL,
  putFileToSignedUrl,
  videoFetch,
  type VideoJobItem,
  type VideoListResponse,
  type VideoQuota,
  type YoutubeInfo,
} from "@/lib/video/client";
import {
  BG_CATEGORIES,
  DEFAULT_BG,
  DEFAULT_LEAD_SEC,
  LEAD_OPTIONS,
  backgroundLabel,
  backgroundThumbStyle,
  backgroundsByCategory,
  getBackground,
  scrimAlpha,
  type BgCategoryId,
} from "@/lib/video/video-backgrounds";
import {
  alignEnglishLines,
  buildLyricSchedule,
  decodeLyricsBuffer,
  defaultYoutubeDescription,
  defaultYoutubeTitle,
  evenTimes,
  importLyricsText,
  isLrcText,
  parseLrc,
  splitLyricLines,
  type SyncMode,
} from "@/lib/video/video-lyrics";
import { VIDEO_COMPLETE_MONTHLY_EXEMPT, VIDEO_COMPLETE_QUOTA_NOTE, YOUTUBE_UNVERIFIED_MAX_SEC, validateVideoDuration } from "@/lib/video/video-limits";
import { FULL_LYRICS_GATE_REASON, FullLyricsImportBox } from "./FullLyricsImport";
import { lyricsGateStatus, type LyricsImportState } from "@/lib/score/lyrics-gate";
import { loadSongLyrics, loadSongTimedLyrics, saveSongLyrics, saveSongTimedLyrics, timedLyricsMatchLyrics, type TimedLyricsSource } from "@/lib/lyrics-memory";
import type { TimedLyricLine } from "@/lib/score/lyrics-file";
import { AI_PRE_NOTICE } from "@/lib/ai-notice";

export const VIDEO_NOTICE = {
  title: "3~6분 완곡 가사 영상(180~360초) · 16:9 1920×1080 30fps MP4 · 한·영 2줄 자막 · 배경 80종",
  lines: [
    "⏱ 시간 한도: 곡 길이 3분(180초) ~ 6분(360초)만 서버가 완곡 영상으로 만들어 줍니다(경로 1·2). 완성본 MP4를 그대로 올리는 경로 3은 길이 제한 없음 · 500MB 이하입니다(5초 미만 파일만 제외). 커버 이미지는 15MB 이하, 가사는 최대 120줄 · 한 줄 160자 · 전체 9,000자까지입니다.",
    `경로 1 자동 생성(배경 80종·커버 배경) · 경로 2 내 배경 영상(최대 500MB)에 음원·가사를 입히기 · 경로 3 완성본 MP4(최대 500MB) 그대로 — 경로 2·3은 짧으면 반복·길면 잘라 곡 길이에 맞추거나(경로 2), 렌더 없이 가볍게 검증만 합니다(경로 3). ${
      VIDEO_COMPLETE_MONTHLY_EXEMPT ? `${VIDEO_COMPLETE_QUOTA_NOTE}(하루 3곡 한도는 그대로).` : "경로 3도 월 횟수 1회를 씁니다."
    }`,
    `무료는 한 달 1곡(워터마크·유튜브 업로드 불가) · 일반(월 5곡) · 실버(월 10곡) · 골드(월 15곡)${
      VIDEO_COMPLETE_MONTHLY_EXEMPT ? " — 경로 1·2가 셉니다" : ""
    }. 오픈 베타에서도 하루 3곡(경로 3 포함)·동시 1곡까지만 만들 수 있습니다(관리자 제외).`,
    "실패하거나 30분이 넘으면 횟수는 돌려받습니다. 같은 곡을 같은 설정으로 다시 만들면 24시간 안에는 횟수 차감 없이 기존 결과를 다시 씁니다. 완성 영상은 30일 뒤 자동 삭제됩니다.",
    "🎤 ② 가사·싱크 — 전체 가사 가져오기는 필수입니다 — 가사를 붙여넣거나 파일(.txt/.lrc/.srt)로 올리세요(수노 앱·메모장 등 어디서 복사한 가사든 OK, 2줄 이상·공백 제외 20자 이상) — AI 받아쓰기 없이 바로 확인되고 영상 만들기 버튼이 열립니다. 수노 웹 열기(선택)는 웹 로그인 사용자용이며, 전화번호 로그인 등 다른 방법으로 가입한 분은 수노 앱(보관함)에서 복사해 붙여넣으세요. 가사를 넣은 다음 「🎯 이 가사로 싱크 맞추기 (노래에 맞춤)」 모드(기본 켜짐)로 「영상 만들기」를 누르면 서버가 붙여넣은 원본 가사는 그대로 두고 타이밍만 노래에 맞춥니다(보컬 분리 정렬 → 안 되면 에너지 구간에만 배치). .txt · .lrc · .srt 파일의 타임코드는 그대로 씁니다. 원본 가사가 없을 때만 작은 「AI로 받아쓰기」 보조 버튼을 쓰세요(오타 주의 · 1~3분).",
    "노래가 나오기 직전에 자막이 먼저 뜨게 ‘선행 표시’(기본 0.5초 먼저)와 현재 줄 아래에 다음 줄을 작고 은은하게 미리 보여 주는 ‘다음 줄 미리보기’(기본 켜짐)를 쓸 수 있습니다.",
    "유튜브 자동 업로드는 내 유튜브 채널에만, 기본 ‘비공개’로 올라갑니다. AI 생성 음악 고지(containsSyntheticMedia)를 함께 보냅니다.",
  ],
  credit: "한글 글꼴: Pretendard · 나눔명조(OFL) · 자막은 libass(ASS)로 영상에 직접 새깁니다 · 자동 싱크: UVR 보컬 분리 + SenseVoice(오픈소스) + 에너지 VAD",
};

/** 🎬 완곡 가사 영상 · 제작 순서 5단계 — 맨 윗줄 안내 바와 아래 블록 ①~⑤ 가 1:1 로 맞는다 */
const PANEL_FLOW: { n: number; title: string; desc: string }[] = [
  { n: 1, title: "음원·방식", desc: "음원(믹싱본/원본) 고르기 · 만드는 방법 3가지 경로" },
  { n: 2, title: "가사·싱크", desc: "전체 가사 붙여넣기(필수) → 🎯 이 가사로 싱크 맞추기" },
  { n: 3, title: "배경·자막", desc: "배경 80종·커버·글꼴 · 선행 표시·다음 줄 미리보기" },
  { n: 4, title: "만들기", desc: "권리 확인 체크 → 완곡 영상 만들기" },
  { n: 5, title: "저장·유튜브", desc: "MP4 내 파일로 저장 · 유튜브 업로드는 준비 중" },
];

/** 번호순 섹션 머리글 — SunoPromptHelper 의 ①·②·③·④ 머리글과 같은 모양 */
function PanelStepHead({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <div className="vf-step-head" data-vp-step-head={n}>
      <span className="vf-step-no" aria-hidden="true">
        {n}
      </span>
      <div className="min-w-0">
        <h4 className="vf-step-title" tabIndex={-1}>
          {title}
        </h4>
        <p className="vf-step-sub">{sub}</p>
      </div>
    </div>
  );
}

const DEFAULT_TAGS = "AI음악, 가사영상, AIMusic, KAI_MUSIC";

const TOS_EN =
  "By clicking 'upload,' you certify that the content you are uploading complies with the YouTube Terms of Service (including the YouTube Community Guidelines) at https://www.youtube.com/t/terms. Please be sure not to violate others' copyright or privacy rights.";
const TOS_KO =
  "‘업로드’를 누르면 올리는 콘텐츠가 YouTube 서비스 약관과 커뮤니티 가이드(https://www.youtube.com/t/terms)를 준수한다는 뜻입니다. 타인의 저작권·초상권을 침해하지 않도록 주의하세요.";

const ERR: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  need_consent: "아래 확인란에 체크해 주세요.",
  consent_required: "권리 확인 동의란에 체크해 주세요.",
  no_master: "믹싱본 파일을 찾지 못했습니다. 스튜디오에서 다시 믹싱하거나 처음 올린 원본을 골라 주세요. 횟수는 차감되지 않았습니다.",
  already_running: "지금 만들고 있는 완곡 영상이 있습니다. 끝난 뒤 다시 눌러 주세요.",
  not_found: "내가 올린 곡만 완곡 영상으로 만들 수 있습니다.",
  too_short: "3분(180초) 이상 곡만 완곡 영상으로 만들 수 있습니다. 짧은 홍보 영상은 숏폼 MV 메이커를 이용해 주세요.",
  too_long: "6분(360초) 이하 곡만 서버가 영상으로 만들 수 있습니다. 더 긴 곡은 완성한 MP4를 ‘경로 3 · 완성본 그대로 올리기’로 등록해 주세요.",
  lyrics_too_long: "가사가 너무 깁니다. 한 줄 160자, 전체 9,000자 이하로 줄여 주세요.",
  complete_too_short: "완성본 영상은 5초 이상이어야 합니다. 5초 이상 MP4 파일을 올려 주세요.",
  too_many_lines: "가사 줄이 너무 많습니다(줄당 최소 2초 · 최대 120줄).",
  bad_lyrics: "가사 시간이 올바르지 않습니다. 줄별 시작 시간을 순서대로(0초 ~ 곡 길이) 맞춰 주세요.",
  bad_source: "배경/완성본 영상을 다시 올려 주세요(업로드 주소가 만료되었을 수 있습니다).",
  bad_cover: "커버 이미지를 다시 올려 주세요.",
  bad_type: "지원하지 않는 파일 형식입니다.",
  bad_kind: "잘못된 요청입니다.",
  bad_request: "잘못된 요청입니다. 다시 시도해 주세요.",
  too_big: "파일이 너무 큽니다(영상 500MB · 커버 15MB 이하).",
  too_soon: "잠시 뒤에 다시 시도해 주세요.",
  no_audio: "오디오 트랙이 없는 영상입니다. 소리가 들어 있는 MP4 파일을 올려 주세요.",
  no_video: "영상 트랙을 찾지 못했습니다. MP4 파일인지 확인해 주세요.",
  bad_video: "영상 해상도가 맞지 않습니다(240×180 이상 · 8K 이하만 가능).",
  bad_file: "영상 파일을 읽을 수 없습니다. MP4 파일인지 확인해 주세요.",
  bad_duration: "곡 길이가 영상 제작 범위를 벗어났습니다.",
  ffmpeg: "영상 만드는 중 문제가 생겼습니다. 횟수는 차감되지 않았습니다.",
  render_failed: "영상 만드는 중 문제가 생겼습니다. 횟수는 차감되지 않았습니다.",
  timeout: "시간이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요.",
  upload_limit: "하루에 올릴 수 있는 파일 수(20개·합계 5GB)를 넘었습니다. 내일 다시 시도해 주세요.",
  server: "영상 서버에 문제가 생겼습니다. 횟수는 차감되지 않았습니다.",
};

const YT_ERR: Record<string, string> = {
  login: "로그인 후 이용할 수 있습니다.",
  need_consent: "아래 약관 동의 확인란에 체크해 주세요.",
  need_synthetic: "AI 생성 음악 고지 확인란을 체크해 주세요.",
  youtube_not_configured: "YouTube OAuth 설정이 아직 없어 업로드할 수 없습니다. 관리자 설정이 필요합니다.",
  not_connected: "먼저 ‘내 유튜브 채널 연결하기’를 눌러 연결해 주세요.",
  reauth_required: "YouTube 연결이 만료되었습니다. 다시 연결해 주세요.",
  youtube_not_allowed: "현재 요금제(무료)는 유튜브 자동 업로드가 꺼져 있습니다. 일반(월 5곡)·실버·골드에서 사용할 수 있습니다.",
  already_uploaded: "이 영상은 이미 업로드했거나 업로드 중입니다.",
  too_soon: "업로드는 1분에 1번만 할 수 있습니다. 잠시 뒤 다시 시도해 주세요.",
  too_many: "하루 유튜브 업로드는 3곡까지입니다. 내일 다시 시도해 주세요.",
  youtube_quota: "오늘 유튜브 업로드 한도(서비스 전체 하루 80곡)를 모두 사용했습니다. 한국 시간 오후 4~5시쯤 다시 채워집니다.",
  timeout: "업로드 결과를 확인하지 못했습니다. 이미 올라갔을 수 있으니 YouTube Studio 에서 먼저 확인한 뒤 다시 올려 주세요.",
  no_channel: "이 구글 계정에는 유튜브 채널이 없습니다. 유튜브에서 채널을 먼저 만든 뒤 다시 시도해 주세요.",
  upload_limit: "내 유튜브 채널의 하루 업로드 한도를 넘었습니다. 내일 다시 시도해 주세요.",
  forbidden: "유튜브가 업로드를 거절했습니다. YouTube Studio 에서 채널 상태를 확인해 주세요.",
  not_ready: "완성된 영상만 유튜브에 올릴 수 있습니다.",
  auth: "YouTube 인증에 실패했습니다. 다시 연결해 주세요.",
  bad_request: "잘못된 요청입니다. 제목·공개 범위를 확인해 주세요.",
  server: "유튜브 업로드 서버에 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.",
};

function errMsg(code: string | null | undefined, quota: VideoQuota | null, path?: "auto" | "bg_video" | "complete"): string {
  if (code === "no_quota") {
    return `이번 달 ${quota?.label ?? ""} 완곡 영상 ${quota?.limit ?? 1}곡을 모두 사용했습니다. 다음 달 1일에 다시 채워집니다.`;
  }
  if (code === "too_many") return "하루에 만들 수 있는 횟수(3곡)를 넘었습니다. 내일 다시 시도해 주세요.";
  // 경로 ③(완성본)은 길이 제한 없음 — 5초 미만만 거절하므로 ①②의 3~6분 안내와 구분한다
  if (code === "too_short" && path === "complete") return ERR.complete_too_short;
  return ERR[code ?? ""] ?? "잠시 문제가 생겼습니다. 횟수는 차감되지 않았습니다.";
}

function ytErrMsg(code: string | null | undefined, missing?: string[]): string {
  if (code === "youtube_not_configured" && missing?.length) {
    return `YouTube OAuth 설정이 아직 없어 업로드할 수 없습니다. 설정이 필요한 값: ${missing.join(", ")}`;
  }
  return YT_ERR[code ?? ""] ?? "유튜브 업로드에 실패했습니다. 잠시 뒤 다시 시도해 주세요.";
}

const fmtClock = (sec: number | null | undefined) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const fmtMB = (bytes: number | null | undefined) => (bytes ? `${(bytes / 1048576).toFixed(1)}MB` : "-");
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" }) : "";

export default function VideoPanel({
  trackId,
  title,
  artist = "",
  durationSec = null,
  autoOpen = false,
}: {
  trackId: string;
  title: string;
  artist?: string;
  durationSec?: number | null;
  /** 홈/딥링크(/room?video=1&songId=…)로 들어오면 패널을 바로 연다 */
  autoOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [quota, setQuota] = useState<VideoQuota | null>(null);
  const [jobs, setJobs] = useState<VideoJobItem[]>([]);
  const [running, setRunning] = useState(false);
  const [yt, setYt] = useState<YoutubeInfo | null>(null);
  const [loadErr, setLoadErr] = useState("");
  /* 🎛️ 영상에 넣을 음원 — 믹싱본이 있으면 믹싱본이 기본 */
  const [master, setMaster] = useState<{ finished_at: string | null; key_shift: number } | null>(null);
  const [audioSource, setAudioSource] = useState<"master" | "original">("master");

  const [path, setPath] = useState<"auto" | "bg_video" | "complete">("auto");
  const [bg, setBg] = useState<string>(DEFAULT_BG);
  const [bgCat, setBgCat] = useState<BgCategoryId>(() => (getBackground(DEFAULT_BG)?.cat ?? "space") as BgCategoryId);
  const [leadSec, setLeadSec] = useState<number>(DEFAULT_LEAD_SEC);
  const [showNext, setShowNext] = useState<boolean>(true);
  const [lyricsFileMsg, setLyricsFileMsg] = useState("");
  const [lyricsFileErr, setLyricsFileErr] = useState("");
  const [font, setFont] = useState<string>("pretendard");
  const [lyrics, setLyrics] = useState("");
  const [lyricsImportState, setLyricsImportState] = useState<LyricsImportState>("idle");

  /* 🎤 가사 1회 입력 재사용 — 같은 곡이면 /score(악보)에서 넣은 가사를 불러오고, 여기서 넣은 가사도 저장한다 */
  useEffect(() => {
    const saved = loadSongLyrics(trackId);
    if (saved) {
      setLyrics(saved.lyrics);
      setLyricsImportState(saved.state);
    }
  }, [trackId, open]); // 패널을 열 때마다 다시 읽는다 — 악보 쪽에서 방금 넣은 가사도 반영
  const lyricsReadyRef = useRef(false);
  useEffect(() => {
    // 첫 실행(아직 불러오기 전 빈 칸)은 저장하지 않는다. 그 뒤에는 지운 것까지 그대로 기억한다.
    if (!lyricsReadyRef.current) {
      lyricsReadyRef.current = true;
      return;
    }
    saveSongLyrics(trackId, lyrics, lyricsImportState);
  }, [trackId, lyrics, lyricsImportState]);
  const [lyricsEn, setLyricsEn] = useState("");
  const [syncMode, setSyncMode] = useState<SyncMode>("even");
  const [times, setTimes] = useState<number[]>([]);
  const [showSync, setShowSync] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateMsg, setTranslateMsg] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const [cover, setCover] = useState<{ key: string; token: string; name: string } | null>(null);
  const [src, setSrc] = useState<{ key: string; token: string; name: string; size: number; kind: "bg_video" | "complete" } | null>(null);
  const [upBusy, setUpBusy] = useState(false);
  const [upPct, setUpPct] = useState(0);
  const [upErr, setUpErr] = useState("");

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [ytPrivacy, setYtPrivacy] = useState<"private" | "unlisted" | "public">("private");
  const [ytTitle, setYtTitle] = useState("");
  const [ytDesc, setYtDesc] = useState("");
  const [ytTags, setYtTags] = useState(DEFAULT_TAGS);
  const [ytConsent, setYtConsent] = useState(false);
  const [ytSynthetic, setYtSynthetic] = useState(true);
  const [ytKids, setYtKids] = useState(false);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytErr, setYtErr] = useState("");
  const [ytMsg, setYtMsg] = useState("");
  const [ytListMsg, setYtListMsg] = useState("");
  const initedRef = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const scrollToPanelStep = (n: number) => {
    const el = panelRef.current?.querySelector(`[data-vp-step="${n}"]`) as HTMLElement | null;
    if (!el) return;
    const reduce = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    // 키보드 초점도 그 단계 머리글로 옮긴다
    const focusEl = el.querySelector(".vf-step-title") as HTMLElement | null;
    if (focusEl && typeof focusEl.focus === "function") focusEl.focus({ preventScroll: true });
  };

  const load = useCallback(async () => {
    const r = await videoFetch<VideoListResponse>(`/api/video?song=${encodeURIComponent(trackId)}`);
    if (r.ok && r.data) {
      setQuota(r.data.quota);
      setJobs(r.data.jobs ?? []);
      setMaster(r.data.studio_master ?? null);
      setRunning(Boolean(r.data.running));
      if (r.data.youtube) setYt(r.data.youtube);
      setLoadErr("");
    } else {
      setLoadErr(errMsg(r.data ? "server" : "server", null));
    }
  }, [trackId]);

  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);

  useEffect(() => {
    if (!open) return;
    initedRef.current = false;
    void load();
  }, [open, load]);

  /* 딥링크 콜백 안내 (?yt=connected · ?yt_error=…) — 한 번만 */
  useEffect(() => {
    if (!open || initedRef.current) return;
    initedRef.current = true;
    try {
      const p = new URLSearchParams(window.location.search);
      if (p.get("yt") === "connected") setYtListMsg("✅ 내 유튜브 채널 연결이 완료되었습니다.");
      const e = p.get("yt_error");
      if (e) setYtListMsg(`⚠️ 유튜브 연결 실패: ${e}`);
    } catch {
      /* noop */
    }
  }, [open]);

  const hasUploading = jobs.some((j) => (j.youtube_uploads ?? []).some((u) => u.status === "pending" || u.status === "uploading"));
  useEffect(() => {
    if (!open || (!running && !hasUploading)) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [open, running, hasUploading, load]);

  // 가사에서 줄 목록을 뽑는다 (LRC 면 타임스탬프 줄 텍스트)
  const koLines = useMemo(() => {
    const text = lyrics.trim();
    if (!text) return [] as string[];
    if (isLrcText(text)) return parseLrc(text).map((p) => p.text);
    return splitLyricLines(text);
  }, [lyrics]);

  // LRC 태그가 있으면 lrc 모드, 없으면 even 으로 되돌린다(직접 편집한 manual 은 유지)
  useEffect(() => {
    const lrc = isLrcText(lyrics);
    if (lrc && syncMode === "even") setSyncMode("lrc");
    if (!lrc && syncMode === "lrc") setSyncMode("even");
  }, [lyrics, syncMode]);

  // 줄 수·모드가 바뀌면 시간 배열을 맞춘다
  useEffect(() => {
    const n = koLines.length;
    const dur = Number(durationSec) || 0;
    if (n === 0) {
      if (times.length) setTimes([]);
      return;
    }
    if (syncMode === "even" && dur > 0) {
      setTimes(evenTimes(n, dur));
    } else if (syncMode === "lrc" && isLrcText(lyrics)) {
      setTimes(parseLrc(lyrics).map((p) => p.t));
    } else if (times.length !== n) {
      setTimes((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? NaN)); // 비운 줄은 서버가 앞뒤 시간 사이로 채운다
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [koLines.length, syncMode, durationSec]);

  const enLines = useMemo(() => (lyricsEn.trim() ? alignEnglishLines(lyricsEn, koLines.length) : []), [lyricsEn, koLines.length]);

  /* 🎼 싱크 타임코드 → 같은 곡 악보 자동 연결 — 영상에서 맞춘 줄별 시각을 악보(/score)가 그대로 이어받는다.
     · 지금 가사 칸에 적힌 타임코드(LRC·SRT 불러오기 또는 줄별 시간 직접 입력)를 우선 저장
     · 없으면 완성된 영상 중 사람이 적은 시각을 쓴 영상(lrc·manual)이나 AI 받아쓰기 시각을 저장
     · align·energy(노래에 맞춰 자동 정렬)는 엔진이 안에서 다시 맞춘 시각이라 저장된 줄 시각과 달라 넘기지 않는다 */
  const formTimed = useMemo<TimedLyricLine[]>(() => {
    const dur = Number(durationSec) || 0;
    if (!dur || koLines.length === 0) return [];
    if (syncMode === "lrc" && isLrcText(lyrics)) {
      const r = buildLyricSchedule({ lyrics, mode: "lrc", duration: dur });
      if (r.ok && r.lines.length) return r.lines.map((l) => ({ start: l.t, end: l.end, text: l.text }));
      return [];
    }
    if (syncMode === "manual" && times.length === koLines.length && times.every((v) => Number.isFinite(v) && v >= 0 && v < dur)) {
      const r = buildLyricSchedule({ lyrics, times, mode: "manual", duration: dur });
      if (r.ok && r.lines.length) return r.lines.map((l) => ({ start: l.t, end: l.end, text: l.text }));
    }
    return [];
  }, [lyrics, syncMode, times, koLines.length, durationSec]);
  const jobTimed = useMemo<{ lines: TimedLyricLine[]; jobId: string } | null>(() => {
    for (const j of jobs) {
      if (j.status !== "done" || !j.result) continue;
      const src = j.result.sync_source ?? j.sync_mode;
      if (Array.isArray(j.sync_lines) && j.sync_lines.length > 0 && (src === "lrc" || src === "manual")) {
        const lines = j.sync_lines.map((l) => ({ start: l.t, end: l.end, text: l.text }));
        if (timedLyricsMatchLyrics(lines, lyrics)) return { lines, jobId: j.id };
      }
      if (Array.isArray(j.result.auto_lyrics) && j.result.auto_lyrics.length > 0) {
        const dur = Number(j.result.duration_sec) || Number(durationSec) || 0;
        const al = j.result.auto_lyrics;
        const lines = al.map((l, i) => ({ start: l.t, end: i + 1 < al.length ? al[i + 1].t : dur || l.t + 0.5, text: l.text }));
        if (timedLyricsMatchLyrics(lines, lyrics)) return { lines, jobId: j.id };
      }
    }
    return null;
  }, [jobs, lyrics, durationSec]);
  const sharedTimed = formTimed.length ? formTimed : jobTimed ? jobTimed.lines : [];
  const sharedTimedKey = sharedTimed.map((l) => `${l.start}:${l.end ?? ""}:${l.text}`).join("|");
  const [timedLink, setTimedLink] = useState<{ count: number; source: TimedLyricsSource } | null>(null);
  useEffect(() => {
    if (!trackId) return;
    if (sharedTimed.length > 0 && timedLyricsMatchLyrics(sharedTimed, lyrics)) {
      const saved = saveSongTimedLyrics(trackId, sharedTimed, "lyricsync");
      setTimedLink(saved ? { count: saved.timedLines.length, source: saved.source } : null);
      return;
    }
    const existing = loadSongTimedLyrics(trackId);
    setTimedLink(existing && timedLyricsMatchLyrics(existing.timedLines, lyrics) ? { count: existing.timedLines.length, source: existing.source } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, sharedTimedKey, lyrics]);

  // 완성된 작업 선택(기본: 가장 최근 완성)
  const doneJobs = useMemo(() => jobs.filter((j) => j.status === "done" && j.download_url), [jobs]);
  useEffect(() => {
    if (doneJobs.length === 0) {
      setSelectedJobId(null);
      return;
    }
    if (!selectedJobId || !doneJobs.some((j) => j.id === selectedJobId)) setSelectedJobId(doneJobs[0].id);
  }, [doneJobs, selectedJobId]);
  const selectedJob = useMemo(() => doneJobs.find((j) => j.id === selectedJobId) ?? null, [doneJobs, selectedJobId]);

  useEffect(() => {
    if (!selectedJob) return;
    setYtTitle(defaultYoutubeTitle(selectedJob.title || title, selectedJob.artist || artist));
    setYtDesc(
      defaultYoutubeDescription(
        selectedJob.title || title,
        selectedJob.artist || artist,
        lyrics || (selectedJob.result?.auto_lyrics ?? []).map((x) => x.text).join("\n"),
      ),
    );
    setYtTags(DEFAULT_TAGS);
    setYtPrivacy("private");
    setYtConsent(false);
    setYtSynthetic(true);
    setYtKids(false);
    setYtErr("");
    setYtMsg("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJobId]);

  const duration = Number(durationSec) || 0;

  async function uploadAsset(kind: "bg_video" | "complete" | "cover", file: File) {
    setUpErr("");
    setUpBusy(true);
    setUpPct(0);
    try {
      const r = await videoFetch<{ ok?: boolean; key?: string; url?: string; token?: string; contentType?: string; code?: string }>(
        "/api/video/upload-url",
        { method: "POST", body: JSON.stringify({ kind, filename: file.name, size: file.size }) },
      );
      if (!r.ok || !r.data?.url || !r.data.key || !r.data.token) {
        setUpErr(errMsg(r.data?.code ?? "server", quota, kind === "cover" ? undefined : kind));
        return;
      }
      await putFileToSignedUrl(r.data.url, file, r.data.contentType || file.type || "application/octet-stream", setUpPct);
      if (kind === "cover") {
        setCover({ key: r.data.key, token: r.data.token, name: file.name });
        setBg("cover");
      } else {
        setSrc({ key: r.data.key, token: r.data.token, name: file.name, size: file.size, kind });
      }
    } catch (e) {
      setUpErr((e as Error).message || "업로드 중 문제가 생겼습니다.");
    } finally {
      setUpBusy(false);
    }
  }

  async function loadLyricsFile(f: File) {
    setLyricsFileMsg("");
    setLyricsFileErr("");
    if (f.size > 512 * 1024) {
      setLyricsFileErr("가사 파일이 너무 큽니다(512KB 이하).");
      return;
    }
    try {
      const buf = await f.arrayBuffer();
      const { text, encoding } = decodeLyricsBuffer(buf);
      const imp = importLyricsText(text);
      if (!imp.count) {
        setLyricsFileErr(`${f.name}: 가사 줄을 찾지 못했습니다. .txt · .lrc · .srt 파일인지 확인해 주세요.`);
        return;
      }
      setLyrics(imp.lyrics);
      setSyncMode(imp.mode);
      setLyricsImportState("idle"); // 파일로 넣은 가사 = 직접 넣은 가사(manual) 기준으로 판정
      const fmtLabel = imp.format === "srt" ? "SRT → 타임코드 변환" : imp.format === "lrc" ? "LRC 타임코드" : "일반 텍스트(노래에 자동으로 맞춤)";
      const encNote = encoding === "euc-kr" ? " · EUC-KR(CP949) 자동 인식" : "";
      setLyricsFileMsg(`📄 ${f.name} — ${imp.count}줄 (${fmtLabel}${encNote}) 불러왔습니다.`);
    } catch {
      setLyricsFileErr("가사 파일을 읽지 못했습니다. 다시 시도해 주세요.");
    }
  }

  async function translate() {
    setTranslateMsg("");
    if (!koLines.length) {
      setTranslateMsg("먼저 한글 가사를 입력해 주세요.");
      return;
    }
    setTranslating(true);
    try {
      const r = await videoFetch<{ ok?: boolean; lines?: string[]; code?: string; message?: string }>("/api/video/translate", {
        method: "POST",
        body: JSON.stringify({ lines: koLines }),
      });
      if (r.ok && r.data?.lines) {
        setLyricsEn(r.data.lines.join("\n"));
        setTranslateMsg("✅ 영어 병행 가사를 채웠습니다 — AI가 만든 초안입니다. 사용 전 직접 확인·수정해 주세요.");
      } else {
        setTranslateMsg(r.data?.message || (r.data?.code === "no_api_key" ? "AI 번역 API 키가 없어 자동 번역을 쓸 수 없습니다. 영어 병행 가사를 직접 입력해 주세요." : "AI 번역에 실패했습니다. 영어 가사를 직접 입력해 주세요."));
      }
    } finally {
      setTranslating(false);
    }
  }

  async function submit() {
    setErr("");
    if (!lyricsGateOpen) {
      setErr("전체 가사를 먼저 넣어 주세요 — 위 가사 칸에 붙여넣거나 파일로 올리면(2줄·20자 이상) 영상 만들기가 열립니다.");
      return;
    }
    setBusy(true);
    setMsg("");
    const body = {
      songId: trackId,
      title: title.slice(0, 120),
      path,
      lyrics,
      lyricsEn,
      // 연주곡 / 가사 없음으로 확인한 곡은 서버가 AI 받아쓰기(ASR)를 자동 실행하지 않게 표시한다
      noVocal: lyricsImportState === "no_vocal",
      times: syncMode === "manual" ? times.map((v) => (Number.isFinite(v) ? v : null)) : null,
      syncMode,
      audioSource: master ? audioSource : "original",
      options: { bg: path === "auto" ? bg : "video", font, lead_sec: leadSec, show_next_line: showNext },
      ...(path !== "auto" && src && src.kind === path ? { sourceKey: src.key, uploadToken: src.token } : {}),
      ...(path === "auto" && bg === "cover" && cover ? { coverKey: cover.key, coverToken: cover.token } : {}),
      consent,
    };
    const r = await videoFetch<{ ok?: boolean; code?: string; reuse?: boolean; charged?: boolean; monthly_counted?: boolean }>("/api/video", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (r.ok && r.data?.ok) {
      setMsg(
        r.data.reuse
          ? "✅ 같은 설정으로 만든 완곡 영상이 있어 횟수 차감 없이 기존 결과를 다시 씁니다."
          : path === "complete"
            ? `✅ 완성본 검증을 시작했습니다. ${
                r.data.monthly_counted === false ? "월 제작 횟수는 차감되지 않습니다(하루 3곡 한도에는 포함). " : ""
              }보통 10~60초면 끝납니다.`
            : "🎬 완곡 영상을 만들기 시작했습니다. 보통 1~3분 걸립니다. 창을 닫아도 서버에서 계속 만듭니다.",
      );
    } else {
      setErr(errMsg(r.data?.code, quota, path));
    }
    await load();
    setBusy(false);
  }

  async function connectYoutube() {
    setYtListMsg("");
    const r = await videoFetch<{ configured?: boolean; url?: string; missing?: string[]; expected_redirect_uri?: string; message?: string }>(
      `/api/youtube/connect?songId=${encodeURIComponent(trackId)}`,
    );
    if (r.ok && r.data?.configured && r.data.url) {
      window.location.href = r.data.url;
      return;
    }
    const missing = r.data?.missing ?? [];
    setYtListMsg(
      `⚠️ YouTube OAuth 설정이 아직 없습니다(설정 필요 · 미연결).${missing.length ? ` 필요한 값: ${missing.join(", ")}.` : ""}${r.data?.expected_redirect_uri ? ` 승인된 리디렉션 URI: ${r.data.expected_redirect_uri}` : ""}`,
    );
  }

  async function disconnectYoutube() {
    if (!window.confirm("유튜브 연결을 해제할까요? Google 권한을 철회하고 저장된 연결 정보·업로드 기록을 삭제합니다.")) return;
    setYtListMsg("");
    const r = await videoFetch<{ ok?: boolean; revoked?: boolean; had_connection?: boolean }>("/api/youtube/disconnect", { method: "DELETE" });
    setYtListMsg(
      r.ok
        ? r.data?.had_connection && !r.data.revoked
          ? "저장된 연결 정보는 지웠지만 Google 쪽 권한 철회는 확인하지 못했습니다. https://security.google.com/settings/security/permissions 에서 K-AI MUSIC 권한을 직접 삭제해 주세요."
          : "유튜브 연결을 해제했습니다."
        : "연결 해제에 실패했습니다. 잠시 뒤 다시 시도해 주세요.",
    );
    await load();
  }

  async function uploadYoutube() {
    if (!selectedJob) return;
    const ok = window.confirm(
      `내 유튜브 채널 · ${PRIVACY_LABEL[ytPrivacy]} · 영상 1개를 업로드합니다.\n\n제목: ${ytTitle}\n계속할까요?`,
    );
    if (!ok) return;
    setYtBusy(true);
    setYtErr("");
    setYtMsg("");
    const r = await videoFetch<{ ok?: boolean; code?: string; missing?: string[] }>("/api/youtube/upload", {
      method: "POST",
      body: JSON.stringify({
        jobId: selectedJob.id,
        privacyStatus: ytPrivacy,
        title: ytTitle,
        description: ytDesc,
        tags: ytTags,
        consent: ytConsent,
        synthetic: ytSynthetic,
        madeForKids: ytKids,
      }),
    });
    if (r.ok && r.data?.ok) {
      setYtMsg(`📺 ${PRIVACY_LABEL[ytPrivacy]} 상태로 업로드를 시작했습니다. 아래 업로드 기록에서 결과를 확인하세요.`);
    } else {
      setYtErr(ytErrMsg(r.data?.code, r.data?.missing));
    }
    await load();
    setYtBusy(false);
  }

  /* ───────── 접힌 상태 ───────── */
  if (!open) {
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line bg-surface2 px-2.5 py-2" data-video-entry>
        <span className="text-[0.78rem] font-extrabold">
          🎬 완곡 영상 / 유튜브{" "}
          <span className="text-[0.66rem] font-semibold text-muted">3~6분(180~360초) · 1920×1080 · 한·영 2줄 자막 · 무료 월 {quota?.limit ?? 1}곡</span>
          {jobs.some((j) => j.status === "done") ? <span className="ml-1 text-[0.66rem] font-bold text-primary">· 만든 영상 있음</span> : null}
        </span>
        <button type="button" className="btn-sub shrink-0 px-2.5 py-1 text-[0.74rem]" onClick={() => setOpen(true)} data-video-open>
          완곡 영상 만들기
        </button>
      </div>
    );
  }

  const srcOk = path === "auto" || (src !== null && src.kind === path);
  const coverOk = path !== "auto" || bg !== "cover" || cover !== null;
  // 서버(/api/video)와 같은 함수로 미리 확인한다 — 500MB 를 다 올린 뒤에야 거절되는 일을 막는다
  const lengthCheck = durationSec === null ? null : validateVideoDuration(path, duration);
  const lengthErr = lengthCheck && !lengthCheck.ok ? lengthCheck.code : null;
  // 🎤 전체 가사 가져오기(필수) — 상태 구분: imported / manual(2줄·20자 이상) / no_vocal / none.
  // 완성본 MP4 등록(path=complete)은 가사를 쓰지 않으므로 열어 둔다(클로드 필수 3).
  const lyricsGate = lyricsGateStatus(lyrics, lyricsImportState);
  const lyricsGateExempt = path === "complete";
  const lyricsGateOpen = lyricsGate.done || lyricsGateExempt;
  const submitDisabled = busy || running || upBusy || !consent || !srcOk || !coverOk || lengthErr !== null || !lyricsGateOpen;

  return (
    <section ref={panelRef} className="mt-2 grid min-w-0 gap-2 rounded-[12px] border border-line bg-surface2 p-2.5" data-video-panel data-video-auto={autoOpen ? "1" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-[0.86rem] font-extrabold">🎬 완곡 가사 영상 / 유튜브</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href="/video" className="btn-sub px-2.5 py-1 text-[0.7rem]" data-video-hub-link>
            📖 만드는 법
          </Link>
          <a
            href={SHORTFORM_MV_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-sub px-2.5 py-1 text-[0.7rem]"
            data-video-shortform-link
          >
            15초 숏폼으로 만들기 ↗
          </a>
          <button type="button" className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => setOpen(false)}>
            접기
          </button>
        </div>
      </div>

      {/* ============ 제작 순서 5단계 — 맨 윗줄에서 한눈에 ============ */}
      <div className="vf-flow" data-video-flow>
        <p className="vf-flow-lead">
          🎬 완곡 가사 영상 · 제작 순서 — 이 5단계 순서로 위에서 아래로 한 번에 끝나요 👇 <span>(누르면 그 단계로 이동)</span>
        </p>
        <div className="vf-flow-grid" role="group" aria-label="완곡 가사 영상 제작 순서 5단계">
          {PANEL_FLOW.map((s) => (
            <button key={s.n} type="button" className="vf-flow-step" data-vp-flow={s.n} onClick={() => scrollToPanelStep(s.n)}>
              <span className="vf-flow-no" aria-hidden="true">
                {s.n}
              </span>
              <span className="vf-flow-text">
                <b>{s.title}</b>
                <small>{s.desc}</small>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 필수 안내 */}
      <aside
        role="note"
        className="rounded-[12px] border px-3 py-2.5 text-[0.78rem] leading-relaxed"
        style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" }}
      >
        <strong>{VIDEO_NOTICE.title}</strong>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {VIDEO_NOTICE.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <p className="mt-1.5 text-[0.68rem] text-muted">{VIDEO_NOTICE.credit}</p>
      </aside>

      {quota ? (
        <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.76rem]" data-video-quota>
          {quota.unlimited ? (
            <span>
              👑 관리자 · 완곡 영상 <b>무제한</b> · 워터마크 없음 · 유튜브 업로드 가능
            </span>
          ) : (
            <span>
              이번 달 {quota.label} 완곡 영상 <b>{quota.limit}곡</b> 중 <b>{quota.used}곡</b> 사용 · 남은{" "}
              <b className={quota.left && quota.left > 0 ? "text-primary" : "text-danger"}>{quota.left}곡</b>
              {quota.daily_limit !== null ? ` · 오늘 ${quota.daily_used}/${quota.daily_limit}곡` : ""}
              {quota.resets_at ? ` · ${new Date(quota.resets_at).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" })} 0시에 다시 채워집니다` : ""}
            </span>
          )}
          <span className="text-[0.68rem] text-muted">
            {quota.watermark ? "무료: 워터마크 · 유튜브 업로드 불가" : "워터마크 없음 · 유튜브 업로드 가능"}
            {VIDEO_COMPLETE_MONTHLY_EXEMPT ? " · 경로 3 완성본은 월 횟수 제외" : ""}
          </span>
        </div>
      ) : null}
      {loadErr ? <p role="alert" className="text-[0.74rem] font-semibold text-danger">{loadErr}</p> : null}


      {/* ================= 1 음원·방식 — 음원 고르기 · 만드는 방법 3가지 경로 ================= */}
      <div className="grid gap-1.5 vf-step" data-vp-step="1">
        <PanelStepHead n={1} title="음원·방식" sub="영상에 넣을 음원(믹싱본/원본)을 고르고, 만드는 방법 3가지 경로 중 하나를 고르세요." />
      {master && path !== "complete" ? (
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[0.74rem] font-semibold" data-video-audio-source>
          <legend className="sr-only">영상에 넣을 음원</legend>
          <label className="flex items-center gap-1">
            <input type="radio" name={`audio-${trackId}`} checked={audioSource === "master"} onChange={() => setAudioSource("master")} data-video-audio="master" />
            🎛️ 방금 믹싱한 곡{master.finished_at ? ` (${new Date(master.finished_at).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", timeZone: "Asia/Seoul" })})` : ""}
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" name={`audio-${trackId}`} checked={audioSource === "original"} onChange={() => setAudioSource("original")} data-video-audio="original" />
            처음 올린 원본
          </label>
        </fieldset>
      ) : null}

      <fieldset className="grid gap-1.5">
        <legend className="text-[0.78rem] font-extrabold">만드는 방법 — 경로 3가지</legend>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {(
            [
              ["auto", "경로 1 · 자동 생성", "배경(그라데이션·커버) + 내 마스터링 음원 + 한·영 가사"],
              ["bg_video", "경로 2 · 내 영상 + 음원·가사", "내 배경 영상(≤500MB)에 음원·자막만 입히기"],
              ["complete", "경로 3 · 완성본 그대로 올리기", "음악·자막까지 끝난 내 MP4(≤500MB) — 렌더 없이 검증만"],
            ] as const
          ).map(([id, label, desc]) => (
            <label
              key={id}
              className={`flex cursor-pointer flex-col gap-0.5 rounded-[10px] border px-2.5 py-2 text-[0.74rem] ${
                path === id ? "border-primary bg-primary-soft" : "border-line bg-surface"
              }`}
              data-video-path={id}
            >
              <span className="flex items-center gap-1.5 font-extrabold">
                <input type="radio" name={`video-path-${trackId}`} checked={path === id} onChange={() => setPath(id)} />
                {label}
              </span>
              <span className="leading-snug text-muted">{desc}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {lengthErr ? (
        <div role="alert" className="rounded-[10px] border border-danger bg-danger/10 px-2.5 py-2 text-[0.76rem] font-semibold leading-relaxed" data-video-length-block={lengthErr}>
          이 곡은 {fmtClock(lengthErr === "too_long" ? Math.ceil(duration) : Math.floor(duration))}입니다. {ERR[lengthErr]}
          <button type="button" className="btn-sub mt-1.5 px-2.5 py-1.5 text-[0.74rem]" onClick={() => setPath("complete")}>
            경로 3 · 완성본 올리기로 바꾸기
          </button>
        </div>
      ) : null}

      </div>

      {/* ================= 2 가사·싱크 — 전체 가사 가져오기(필수) → 이 가사로 싱크 맞추기 ================= */}
      <div className="grid gap-1.5 vf-step" data-vp-step="2">
        <PanelStepHead n={2} title="가사·싱크" sub="전체 가사를 붙여넣기(필수) → 「🎯 이 가사로 싱크 맞추기」. 한·영 2줄 자막을 쓸 수 있어요." />
      <div className="grid gap-1.5" data-video-lyrics-section>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[0.68rem] text-muted" data-video-lyric-meta>
            가사 {koLines.length}줄 ·{" "}
            {syncMode === "lrc" ? "LRC/SRT 타임코드" : syncMode === "manual" ? "직접 입력" : "🎯 자동 싱크(노래에 맞춤)"}
            {duration ? ` (총 ${fmtClock(duration)})` : ""} · 영어 병행 {enLines.length}줄
          </span>
        </div>
        <FullLyricsImportBox
          trackId={trackId}
          lyrics={lyrics}
          state={lyricsImportState}
          exempt={lyricsGateExempt}
          maxLength={9000}
          textareaDataAttr="data-video-lyrics"
          fileDataAttr="data-video-lrc-file"
          fileMsgDataAttr="data-video-lyrics-file-msg"
          fileMsg={lyricsFileMsg}
          fileErr={lyricsFileErr}
          placeholder={"여기에 가사를 붙여넣으세요 (수노 앱 · 메모장 등 어디서 복사했든 OK · 또는 .txt · .lrc · .srt 파일 불러오기)\n\n[00:12.30] LRC 형식으로 붙여넣어도 됩니다"}
          onLyricsChange={(v, replaced) => {
            setLyrics(v);
            if (replaced || lyricsImportState === "no_vocal") setLyricsImportState("idle");
            if (replaced) {
              setLyricsFileMsg("");
              setLyricsFileErr("");
            }
          }}
          onLyricsFile={(f) => void loadLyricsFile(f)}
          onNoVocal={() => setLyricsImportState("no_vocal")}
          onNoVocalCancel={() => setLyricsImportState("idle")}
          onImported={(text) => {
            setLyrics(text.slice(0, 9000));
            setLyricsFileMsg("");
            setLyricsImportState("done");
          }}
        />
        <p className="text-[0.72rem] leading-snug text-muted [word-break:keep-all]" data-video-lyrics-help>
          💡 위 가사 칸에 가사를 붙여넣거나 파일(.txt · .lrc · .srt · UTF-8/EUC-KR 자동 인식)로 올리세요 — 수노 앱 · 메모장 · 어디서 복사한 가사든 OK. 가사가 확인되면 아래
          「🎯 이 가사로 싱크 맞추기 (노래에 맞춤)」 모드(기본 켜짐)로 「영상 만들기」를 누르세요 — 싱크 분석은 영상 만들기를 누른 뒤 서버에서 하며, 원본 가사는 그대로 두고 타이밍만 노래에 맞춥니다. 원본 가사가 없을 때만 상자 맨 아래의 작은 「AI로 받아쓰기」 보조 버튼을 쓰세요.
        </p>
        <label className="flex flex-col gap-1 text-[0.74rem] font-semibold">
          <span className="flex flex-wrap items-center justify-between gap-1.5">
            <span>영어 병행 가사 (선택 · 작은 반투명 글씨)</span>
            <button
              type="button"
              className="btn-sub px-2 py-0.5 text-[0.68rem]"
              onClick={() => void translate()}
              disabled={translating || koLines.length === 0}
              data-video-translate
            >
              {translating ? "번역 중…" : "🌐 AI 영어 가사 번역"}
            </button>
          </span>
          <textarea
            className="field"
            rows={4}
            maxLength={9000}
            value={lyricsEn}
            onChange={(e) => setLyricsEn(e.target.value)}
            placeholder="비워 두어도 됩니다. ‘AI 영어 가사 번역’을 누르거나 직접 입력하세요."
            data-video-lyrics-en
          />
        </label>
        {translateMsg ? (
          <p role="status" className="text-[0.72rem] font-semibold text-muted" data-video-translate-msg>
            {translateMsg}
          </p>
        ) : null}
        <p className="text-[0.68rem] leading-snug text-muted" data-video-translate-notice role="note">
          🤖 {AI_PRE_NOTICE}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={syncMode === "even"}
            className={`btn-sub px-2.5 py-1 text-[0.72rem] ${syncMode === "even" ? "border-primary" : ""}`}
            onClick={() => {
              setSyncMode("even");
              setTimes(evenTimes(koLines.length, Math.max(1, duration)));
            }}
            disabled={koLines.length === 0 || !duration}
            data-video-even
          >
            🎯 이 가사로 싱크 맞추기 (노래에 맞춤){syncMode === "even" ? " — 켜짐" : ""}
          </button>
          <button
            type="button"
            className="btn-sub px-2.5 py-1 text-[0.72rem]"
            onClick={() => setShowSync((v) => !v)}
            data-video-sync-toggle
          >
            🎚 {showSync ? "줄별 시간 접기" : "줄별 시간 직접 입력"}
          </button>
        </div>
        {timedLink ? (
          <p
            className="text-[0.7rem] font-semibold leading-snug text-good [word-break:keep-all]"
            data-video-timed-link
            data-video-timed-count={timedLink.count}
            data-video-timed-source={timedLink.source}
          >
            {timedLink.source === "lyricsync"
              ? `🎼 이 싱크 ${timedLink.count}줄이 같은 곡 악보에 자동으로 이어져요 (악보에서 해제할 수 있어요).`
              : `🎼 가사 파일 타임코드 ${timedLink.count}줄이 악보에 우선 적용돼요.`}
          </p>
        ) : koLines.length > 0 && duration ? (
          <p className="text-[0.7rem] leading-snug text-muted [word-break:keep-all]" data-video-timed-hint>
            💡 가사 파일(.lrc/.srt)을 불러오거나 ‘줄별 시간 직접 입력’으로 시각을 넣으면 그 타임코드가 같은 곡 악보에 자동으로 이어져요.
          </p>
        ) : null}
        {syncMode === "even" ? (
          <p className="text-[0.7rem] leading-snug text-muted [word-break:keep-all]" data-video-even-note>
            🎯 이 가사로 싱크 맞추기: 싱크 분석은 영상 만들기를 누른 뒤 서버에서 합니다. 붙여넣은 원본 가사는 그대로 보존하고 타이밍(싱크)만 노래에 맞춥니다 — 서버가 보컬을 분리해 가사와 노래를 정렬하고, 정렬이 어려우면
            전주·간주를 건너뛰고 소리가 있는 구간에만 가사를 배치합니다. 정확히 맞추려면 .lrc·.srt 파일을 불러오거나 ‘줄별 시간 직접 입력’을 쓰세요.
          </p>
        ) : null}
        {showSync && koLines.length > 0 ? (
          <div className="grid max-h-64 gap-1 overflow-auto rounded-[10px] border border-line bg-surface p-2" data-video-sync-list>
            {koLines.map((line, i) => (
              <div key={i} className="flex items-center gap-1.5 text-[0.72rem]">
                <span className="w-6 shrink-0 text-right font-mono text-muted">{i + 1}</span>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={duration || undefined}
                  className="score-ctl w-20 shrink-0 text-[0.72rem]"
                  value={Number.isFinite(times[i]) ? times[i] : ""}
                  onChange={(e) => {
                    const v = e.target.value === "" ? NaN : Number(e.target.value);
                    setSyncMode("manual");
                    setTimes((prev) => {
                      const next = Array.from({ length: koLines.length }, (_, k) => prev[k] ?? NaN);
                      next[i] = v;
                      return next;
                    });
                  }}
                  aria-label={`${i + 1}번째 줄 시작 시간(초)`}
                />
                <span className="shrink-0 text-muted">초</span>
                <span className="truncate">{line}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      </div>

      {/* ================= 3 배경·자막 — 배경 80종·커버·글꼴 · 자막 표시 ================= */}
      <div className="grid gap-1.5 vf-step" data-vp-step="3">
        <PanelStepHead n={3} title="배경·자막" sub="배경 80종·커버 이미지·내 영상을 고르고, 글꼴과 자막 표시(선행 표시·다음 줄 미리보기)를 정하세요." />
      {path === "auto" ? (
        <div className="grid min-w-0 gap-1.5" data-video-bg-picker>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="text-[0.78rem] font-extrabold">
              배경 고르기 <span className="text-[0.68rem] font-semibold text-muted">80종 · 8개 카테고리 × 10종</span>
            </div>
            <span className="text-[0.68rem] font-bold text-primary" data-video-bg-selected>
              {bg === "cover" ? `🖼️ 커버 이미지${cover ? `: ${cover.name.slice(0, 18)}` : ""}` : backgroundLabel(bg)}
            </span>
          </div>
          <div
            className="-mx-0.5 flex min-w-0 gap-1 overflow-x-auto px-0.5 pb-1"
            role="tablist"
            aria-label="배경 카테고리"
            data-video-bg-cats
          >
            {BG_CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={bgCat === c.id}
                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                  bgCat === c.id ? "border-primary bg-primary-soft" : "border-line bg-surface"
                }`}
                onClick={() => setBgCat(c.id)}
                data-video-bg-cat={c.id}
              >
                {c.emoji} {c.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5" data-video-bg-grid={bgCat}>
            {backgroundsByCategory(bgCat).map((b) => {
              const selected = bg === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={selected}
                  title={`${b.name}`}
                  className={`flex min-w-0 flex-col gap-1 rounded-[10px] border p-1 text-left ${
                    selected ? "border-primary bg-primary-soft" : "border-line bg-surface"
                  }`}
                  onClick={() => setBg(b.id)}
                  data-video-bg={b.id}
                  data-video-bg-selected-flag={selected ? "1" : undefined}
                >
                  <span
                    className="relative block h-12 w-full overflow-hidden rounded-[7px] sm:h-14"
                    style={backgroundThumbStyle(b) as CSSProperties}
                  >
                    <span
                      className="absolute inset-x-0 bottom-0 block h-1/2"
                      style={{ background: `linear-gradient(to top, rgba(0,0,0,${(0.55 * scrimAlpha(b)).toFixed(2)}), transparent)` }}
                    />
                    {selected ? (
                      <span className="absolute right-1 top-1 rounded-full bg-primary px-1 text-[0.58rem] font-black leading-4 text-white">✓</span>
                    ) : null}
                  </span>
                  <span className="truncate text-[0.66rem] font-bold leading-tight">{b.name}</span>
                </button>
              );
            })}
          </div>
          <label className="flex flex-wrap items-center gap-2 text-[0.74rem] font-semibold">
            🖼️ 커버 이미지 올리기(선택 · JPG/PNG/WEBP 15MB 이하 · 올리면 그 사진을 배경으로 씁니다)
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              className="max-w-full text-[0.72rem]"
              disabled={upBusy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadAsset("cover", f);
              }}
              data-video-cover-input
            />
            {cover ? (
              <button
                type="button"
                className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                  bg === "cover" ? "border-primary bg-primary-soft" : "border-line bg-surface"
                }`}
                onClick={() => setBg("cover")}
                data-video-bg-cover
              >
                {bg === "cover" ? "✓ " : ""}🖼️ 커버: {cover.name.slice(0, 18)}
              </button>
            ) : null}
          </label>
          {upBusy ? (
            <div className="text-[0.72rem] text-muted" role="status">
              ⬆ 올리는 중… {upPct}%
            </div>
          ) : null}
          {upErr ? (
            <p role="alert" className="text-[0.74rem] font-semibold text-danger">
              {upErr}
            </p>
          ) : null}
          <label className="flex flex-wrap items-center gap-2 text-[0.74rem] font-semibold">
            글꼴
            <select className="score-ctl text-[0.74rem]" value={font} onChange={(e) => setFont(e.target.value)} data-video-font>
              <option value="pretendard">Pretendard (기본 · 깔끔)</option>
              <option value="myeongjo">나눔명조 (감성)</option>
            </select>
          </label>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <div className="text-[0.78rem] font-extrabold">배경 파일 · {path === "bg_video" ? "내 배경 영상 올리기 (긴 쪽은 자동으로 잘라 곡 길이에 맞춥니다)" : "완성본 영상 올리기 (MP4 · MOV)"}</div>
          <label className="flex flex-wrap items-center gap-2 text-[0.74rem] font-semibold">
            🎬 {path === "bg_video" ? "배경 영상(MP4 · MOV · WEBM · 최대 500MB)" : "완성본 영상(MP4 · MOV · 최대 500MB)"}
            <input
              type="file"
              accept={path === "bg_video" ? "video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" : "video/mp4,video/quicktime,.mp4,.mov"}
              className="max-w-full text-[0.72rem]"
              disabled={upBusy || lengthErr !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadAsset(path, f);
              }}
              data-video-source-input
            />
          </label>
          {upBusy ? (
            <div className="text-[0.72rem] text-muted" role="status">
              ⬆ 올리는 중… {upPct}%
            </div>
          ) : null}
          {src && src.kind === path ? (
            <div className="text-[0.72rem] font-semibold text-good" data-video-source-ready>
              ✅ 올림: {src.name} ({fmtMB(src.size)})
            </div>
          ) : null}
          {upErr ? (
            <p role="alert" className="text-[0.74rem] font-semibold text-danger">
              {upErr}
            </p>
          ) : null}
        </div>
      )}

          {/* 자막 표시 — 선행 표시 · 다음 줄 미리보기 */}
          <div className="grid gap-1.5 rounded-[10px] border border-line bg-surface p-2 sm:grid-cols-2" data-video-timing-opts>
            <label className="flex flex-wrap items-center gap-2 text-[0.74rem] font-semibold">
              ⏱ 선행 표시 (노래보다 먼저 뜸)
              <select
                className="score-ctl text-[0.74rem]"
                value={leadSec}
                onChange={(e) => setLeadSec(Number(e.target.value))}
                data-video-lead
              >
                {LEAD_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {o === 0 ? "0초 (노래와 동시에)" : `-${o}초 먼저`}
                  </option>
                ))}
              </select>
              <span className="text-[0.66rem] font-normal text-muted">기본 -0.5초</span>
            </label>
            <label className="flex items-center gap-1.5 text-[0.74rem] font-semibold">
              <input
                type="checkbox"
                checked={showNext}
                onChange={(e) => setShowNext(e.target.checked)}
                data-video-next-line
              />
              다음 줄 미리보기
              <span className="text-[0.66rem] font-normal text-muted">(현재 줄 아래에 다음 가사를 작고 은은하게 · 기본 켜짐)</span>
            </label>
          </div>
      </div>

      {/* ================= 4 만들기 ================= */}
      <div className="grid gap-1.5 vf-step" data-vp-step="4">
        <PanelStepHead n={4} title="만들기" sub="권리 확인에 체크하고 「영상 만들기」를 누르면 서버가 만들어요 (보통 1~3분 · 창을 닫아도 계속)." />
      <div className="grid gap-1.5">
        <label className="flex items-start gap-1.5 text-[0.74rem]">
          <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-video-consent />
          <span>
            이 곡과 가사는 내가 권리를 갖거나 사용 허락을 받았으며, 타인의 저작권·음원·영상 권리를 침해하지 않습니다. 회원의 책임 있는 사유로 생긴
            문제(Content ID 소유권 주장·계정 제재 포함)는 회원이 책임집니다. 회사의 고의 또는 과실로 생긴 손해는 회사가 책임집니다.
          </span>
        </label>
        <button
          type="button"
          className="btn w-full sm:w-auto"
          onClick={() => void submit()}
          disabled={submitDisabled}
          aria-disabled={!lyricsGateOpen}
          data-video-submit
          data-video-lyrics-gate={lyricsGateOpen ? "open" : "locked"}
        >
          {running
            ? "만드는 중… (보통 1~3분 · 창을 닫아도 계속)"
            : busy
              ? "접수 중…"
              : path === "complete"
                ? "완성본 검증하고 등록하기"
                : path === "bg_video"
                  ? "내 영상에 음원·가사 입혀 만들기"
                  : "완곡 영상 만들기"}
        </button>
        {!lyricsGateOpen ? (
          <p role="note" className="rounded-[10px] border border-line bg-surface px-2.5 py-1.5 text-[0.72rem] font-semibold text-gold" data-video-lyrics-gate-reason>
            🔒 {FULL_LYRICS_GATE_REASON} 위 ② 가사 칸에 붙여넣거나 가사 파일로 올리면 이 버튼이 열립니다. (2줄 이상 · 공백 제외 20자 이상이면 확인됨)
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-danger" data-video-error>
            {err}
          </p>
        ) : null}
        {msg ? (
          <p role="status" className="rounded-[10px] border border-good bg-good/10 px-2.5 py-1.5 text-[0.76rem] font-semibold text-good" data-video-msg>
            {msg}
          </p>
        ) : null}
      </div>

      </div>

      {/* ================= 5 저장·유튜브 ================= */}
      <div className="grid gap-1.5 vf-step" data-vp-step="5">
        <PanelStepHead n={5} title="저장·유튜브" sub="완성된 영상을 MP4 파일로 내려받아요. 본인 유튜브 업로드는 준비 중이에요." />
      {jobs.length > 0 ? (
        <div className="grid gap-1.5" data-video-jobs>
          <div className="text-[0.76rem] font-extrabold">💾 이 곡의 완곡 영상 ({jobs.length}) — MP4 저장·썸네일·유튜브 올리기</div>
          {jobs.map((j) => (
            <article key={j.id} className="rounded-[10px] border border-line bg-surface px-2.5 py-2 text-[0.76rem]" data-video-job={j.id} data-video-job-status={j.status}>
              <div className="flex flex-wrap items-center gap-1.5">
                <strong>{j.title}</strong>
                <span className="rounded-full border border-line px-1.5 py-0.5 text-[0.64rem] font-bold text-muted">{VIDEO_PATH_LABEL[j.path] ?? j.path}</span>
                <span className="text-[0.68rem] text-muted">{fmtDate(j.created_at)}</span>
                {j.status === "queued" ? <span className="font-bold text-primary">만드는 중…</span> : null}
                {j.status === "failed" ? <span className="font-bold text-danger">{errMsg(j.error_code, quota, j.path)}</span> : null}
                {j.status === "done" ? (
                  <span className="font-bold text-good">
                    완성{j.result?.width ? ` · ${j.result.width}×${j.result.height}` : ""}
                    {j.result?.duration_sec ? ` · ${fmtClock(j.result.duration_sec)}` : ""}
                    {j.result?.bytes ? ` · ${fmtMB(j.result.bytes)}` : ""}
                    {j.result?.seconds !== null && j.result?.seconds !== undefined ? ` · ${j.result.seconds}초` : ""}
                    {j.result?.watermark ? " · 워터마크" : ""}
                    {j.charged ? "" : " (횟수 차감 없음)"}
                    {j.result?.probe ? " · 렌더 0원 검증" : ""}
                  </span>
                ) : null}
              </div>
              {j.lines > 0 || j.result?.sync_source ? (
                <div className="mt-0.5 text-[0.68rem] text-muted">
                  가사 {j.lines || (j.result?.auto_lyrics?.length ?? 0)}줄{j.english_lines ? ` · 영어 병행 ${j.english_lines}줄` : ""} · 싱크{" "}
                  {SYNC_SOURCE_LABEL[j.result?.sync_source ?? j.sync_mode ?? ""] ??
                    (j.sync_mode === "lrc" ? "LRC" : j.sync_mode === "manual" ? "직접 입력" : "자동")}
                </div>
              ) : null}
              {j.result?.auto_lyrics && j.result.auto_lyrics.length > 0 ? (
                <details className="mt-1 rounded-[8px] border border-line bg-surface2 px-2 py-1.5 text-[0.7rem]" data-video-auto-lyrics>
                  <summary className="cursor-pointer font-bold">🎤 AI가 받아쓴 가사 보기 ({j.result.auto_lyrics.length}줄 · 틀릴 수 있어요)</summary>
                  <ol className="mt-1 grid max-h-48 gap-0.5 overflow-auto pl-4 text-[0.68rem] leading-snug text-muted" style={{ listStyle: "decimal" }}>
                    {j.result.auto_lyrics.map((l, i) => (
                      <li key={i}>
                        <span className="mr-1 font-mono text-[0.62rem]">{fmtClock(l.t)}</span>
                        {l.text}
                      </li>
                    ))}
                  </ol>
                  <button
                    type="button"
                    className="btn-sub mt-1 px-2 py-0.5 text-[0.66rem]"
                    onClick={() => {
                      setLyrics(j.result?.auto_lyrics?.map((x) => x.text).join("\n") ?? "");
                      setSyncMode("even");
                    }}
                    data-video-use-auto-lyrics
                  >
                    받아쓴 가사를 가사칸에 넣어 고치기
                  </button>
                </details>
              ) : null}
              {j.status === "done" ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {j.download_url ? (
                    <a href={j.download_url} className="btn-sub px-2 py-1 text-[0.72rem]" target="_blank" rel="noreferrer" data-video-download>
                      ⬇ MP4 다운로드
                    </a>
                  ) : null}
                  {j.thumb_url ? (
                    <a href={j.thumb_url} className="btn-sub px-2 py-1 text-[0.72rem]" target="_blank" rel="noreferrer" data-video-thumb>
                      ⬇ 썸네일
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className={`btn-sub px-2 py-1 text-[0.72rem] ${selectedJobId === j.id ? "border-primary" : ""}`}
                    onClick={() => setSelectedJobId(j.id)}
                    data-video-pick={j.id}
                  >
                    {selectedJobId === j.id ? "✅ 유튜브 업로드 대상" : "📺 이 영상 유튜브에 올리기"}
                  </button>
                </div>
              ) : null}
              {j.status === "done" ? (
                <Link
                  href={`/score?songId=${encodeURIComponent(trackId)}`}
                  className="btn mt-1.5 w-full justify-center py-2 text-[0.76rem]"
                  data-video-next-score
                >
                  다음: 🎼 악보 만들고 수정하기 →
                </Link>
              ) : null}
              {(j.youtube_uploads ?? []).length > 0 ? (
                <ul className="mt-1.5 grid gap-1">
                  {(j.youtube_uploads ?? []).map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center gap-1.5 text-[0.7rem]" data-youtube-upload={u.id} data-youtube-upload-status={u.status}>
                      <span className="font-bold">📺 {PRIVACY_LABEL[u.privacy_status]}</span>
                      {u.status === "pending" || u.status === "uploading" ? <span className="text-primary">올리는 중…</span> : null}
                      {u.status === "done" && u.video_id ? (
                        <a href={`https://youtu.be/${u.video_id}`} target="_blank" rel="noreferrer" className="font-bold text-good underline">
                          업로드 완료 · youtu.be/{u.video_id}
                        </a>
                      ) : null}
                      {u.status === "failed" ? <span className="font-bold text-danger">{ytErrMsg(u.error_code)}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}

      <div className="grid gap-1.5 rounded-[10px] border border-line bg-surface p-2.5" data-youtube-box>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[0.78rem] font-extrabold">📺 내 유튜브 채널 자동 업로드 (선택 · 기본 비공개)</span>
          <span className="text-[0.66rem] text-muted" data-youtube-config={yt?.configured ? "ready" : "missing"}>
            {yt ? (yt.configured ? `연결됨 여부: ${yt.connected ? "연결" : "미연결"} · 오늘 전체 ${yt.daily_used_today}/${yt.daily_cap}곡` : "설정 확인 중…") : ""}
          </span>
        </div>

        {ytListMsg ? (
          <p role="status" className="rounded-[8px] border border-line bg-surface2 px-2 py-1.5 text-[0.72rem] font-semibold" data-youtube-list-msg>
            {ytListMsg}
          </p>
        ) : null}

        {yt && !yt.configured ? (
          <div className="rounded-[8px] border px-2.5 py-2 text-[0.72rem] leading-relaxed" style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 10%, transparent)" }} data-youtube-not-configured>
            <strong>설정 필요 (미연결)</strong> — Google OAuth 환경변수가 아직 없어 연결·업로드를 사용할 수 없습니다.
            <br />
            부족한 값: <code className="break-all">{yt.missing.join(", ") || "-"}</code>
            <br />
            Google Cloud OAuth ‘승인된 리디렉션 URI’: <code className="break-all" data-youtube-redirect>{yt.expected_redirect_uri}</code>
            <br />
            범위: <code className="break-all">https://www.googleapis.com/auth/youtube.upload</code> (최소 권한)
            <br />
            <button type="button" className="btn-sub mt-1 px-2 py-1 text-[0.7rem]" disabled data-youtube-connect>
              유튜브 연결 (설정 필요)
            </button>
          </div>
        ) : yt && !yt.connected ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-sub px-2.5 py-1 text-[0.74rem]" onClick={() => void connectYoutube()} data-youtube-connect>
              📺 내 유튜브 채널 연결하기
            </button>
            <span className="text-[0.68rem] text-muted">Google 동의 화면에서 ‘업로드’ 권한만 요청합니다.</span>
          </div>
        ) : yt && yt.connected ? (
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[0.74rem]">
            <span className="font-semibold text-good" data-youtube-connected>
              ✅ 내 유튜브 채널에 연결됨{yt.connected_at ? ` (${fmtDate(yt.connected_at)})` : ""}
            </span>
            <button type="button" className="btn-sub px-2 py-1 text-[0.7rem]" onClick={() => void disconnectYoutube()} data-youtube-disconnect>
              연결 해제
            </button>
          </div>
        ) : null}

        {selectedJob ? (
          <div className="grid gap-1.5" data-youtube-form>
            <div className="text-[0.72rem] text-muted">
              업로드 대상: <b>{selectedJob.title}</b> · {fmtDate(selectedJob.created_at)} 제작 · {fmtClock(selectedJob.result?.duration_sec)} · {fmtMB(selectedJob.result?.bytes)}
            </div>
            {Number(selectedJob.result?.duration_sec) > YOUTUBE_UNVERIFIED_MAX_SEC ? (
              <p role="note" className="rounded-[8px] border border-danger px-2 py-1.5 text-[0.74rem] font-semibold leading-relaxed" data-youtube-long-warning>
                ⚠️ 15분이 넘는 영상입니다. 전화번호 인증을 하지 않은 유튜브 채널에는 15분까지만 올릴 수 있습니다. 먼저 유튜브에서 채널 인증을
                마쳐 주세요(youtube.com/verify).
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 text-[0.74rem] font-semibold">
              공개 범위(기본 비공개):
              {(["private", "unlisted", "public"] as const).map((p) => (
                <label key={p} className="flex items-center gap-1">
                  <input type="radio" name={`yt-privacy-${trackId}`} checked={ytPrivacy === p} onChange={() => setYtPrivacy(p)} data-youtube-privacy={p} />
                  {PRIVACY_LABEL[p]}
                </label>
              ))}
            </div>
            <label className="flex flex-col gap-1 text-[0.74rem] font-semibold">
              제목 (100자 이하)
              <input className="field" value={ytTitle} onChange={(e) => setYtTitle(e.target.value)} maxLength={100} data-youtube-title />
            </label>
            <label className="flex flex-col gap-1 text-[0.74rem] font-semibold">
              설명 (가사·출처·AI 생성 고지 포함 · 5,000자 이하)
              <textarea className="field" rows={4} value={ytDesc} onChange={(e) => setYtDesc(e.target.value)} maxLength={5000} data-youtube-desc />
            </label>
            <label className="flex flex-col gap-1 text-[0.74rem] font-semibold">
              태그 (쉼표 구분)
              <input className="field" value={ytTags} onChange={(e) => setYtTags(e.target.value)} data-youtube-tags />
            </label>
            <label className="flex items-start gap-1.5 text-[0.74rem]">
              <input type="checkbox" className="mt-0.5" checked={ytSynthetic} onChange={(e) => setYtSynthetic(e.target.checked)} data-youtube-synthetic />
              <span>이 영상은 AI 생성 음악을 포함합니다 — YouTube AI 사용 고지(containsSyntheticMedia=true)를 함께 보냅니다. (필수)</span>
            </label>
            <label className="flex items-start gap-1.5 text-[0.74rem]">
              <input type="checkbox" className="mt-0.5" checked={ytKids} onChange={(e) => setYtKids(e.target.checked)} data-youtube-kids />
              <span>아동용 콘텐츠입니다 (13세 미만 어린이를 위해 만든 영상일 때만 체크 — YouTube 필수 신고 항목)</span>
            </label>
            <div className="rounded-[8px] border border-line bg-surface2 px-2 py-1.5 text-[0.68rem] leading-relaxed text-muted [overflow-wrap:anywhere]" data-youtube-tos>
              <p>{TOS_EN}</p>
              <p className="mt-1">{TOS_KO}</p>
              <p className="mt-1 flex flex-wrap gap-2 font-semibold underline">
                <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube 서비스 약관</a>
                <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google 개인정보처리방침</a>
              </p>
            </div>
            <label className="flex items-start gap-1.5 text-[0.74rem]">
              <input type="checkbox" className="mt-0.5" checked={ytConsent} onChange={(e) => setYtConsent(e.target.checked)} data-youtube-consent />
              <span>
                위 고지를 읽었고, <b>내 유튜브 채널 · {PRIVACY_LABEL[ytPrivacy]} · 영상 1개</b>를 업로드하는 것에 동의합니다. 공개 전환·수익화·삭제는
                본인 YouTube Studio에서 합니다.
              </span>
            </label>
            <button
              type="button"
              className="btn w-full sm:w-auto"
              onClick={() => void uploadYoutube()}
              disabled={!ytConsent || !ytSynthetic || ytBusy || !(yt?.configured && yt?.connected) || running}
              data-youtube-upload
            >
              {ytBusy ? "업로드 접수 중…" : `📺 내 유튜브에 올리기 (${PRIVACY_LABEL[ytPrivacy]} · 영상 1개)`}
            </button>
            {ytErr ? (
              <p role="alert" className="rounded-[10px] border border-danger bg-danger/10 px-2.5 py-1.5 text-[0.74rem] font-semibold text-danger" data-youtube-error>
                {ytErr}
              </p>
            ) : null}
            {ytMsg ? (
              <p role="status" className="rounded-[10px] border border-good bg-good/10 px-2.5 py-1.5 text-[0.74rem] font-semibold text-good" data-youtube-msg>
                {ytMsg}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-[0.72rem] text-muted">완성된 완곡 영상을 만든 뒤 위 목록에서 ‘📺 이 영상 유튜브에 올리기’를 골라 주세요.</p>
        )}
      </div>
      </div>
    </section>
  );
}
