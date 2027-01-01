"use client";
/**
 * 🎬 /video — 「숏폼에서 롱폼까지」 허브 (초간단 첫 화면 · 번호순 제작 순서).
 *   맨 윗줄: 🎬 숏폼에서 롱폼까지 · 제작 순서 ① → ② → ③ → ④ → ⑤ 번호순 안내 카드
 *            (누르면 그 단계로 이동 · 비로그인도 그대로 보임)
 *   ① 형식 고르기      — 카드 2장(세로 9:16 숏폼~완곡 / 가로 16:9 완곡 가사 영상) + [바로 만들기]
 *   ② 음원·곡 준비     — 내 방 곡 고르기 또는 스튜디오에서 올리기(SongHub · WorkflowSteps)
 *   ③ 전체 가사·싱크   — 가사 준비 방법(필수) 접이식
 *   ④ 배경·만들기      — 롱폼 제작 방법 3가지 접이식
 *   ⑤ 저장·유튜브      — MP4 저장 · 유튜브 업로드 접이식
 *   맨 아래 참고: 시간·용량 한도표 접이식.
 * 비로그인도 모든 카드·번호·흐름이 보이고, [바로 만들기]를 누를 때만 로그인 창(openLogin)을 연다.
 * 시간 한도는 서버(/api/video → lib/video/video-limits.ts)와 같은 상수를 쓴다.
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useSession } from "@/components/SessionProvider";
import { QuotaBar } from "@/components/QuotaBar";
import { SongHub, WorkflowSteps } from "@/components/SongHub";
import { apiFetch } from "@/lib/client-api";
import type { Song } from "@/lib/types";
import { SHORTFORM_MV_URL } from "@/lib/linked-apps";
import {
  SHORTFORM_FREE_SEC,
  SHORTFORM_PASS_SEC,
  VIDEO_AUTO_MIN_SEC,
  VIDEO_AUTO_MAX_SEC,
  VIDEO_COMPLETE_MIN_SEC,
  VIDEO_COMPLETE_MONTHLY_EXEMPT,
  VIDEO_COMPLETE_QUOTA_NOTE,
} from "@/lib/video/video-limits";
import {
  FULL_LYRICS_AI_BUTTON,
  FULL_LYRICS_FILE_LABEL,
  FULL_LYRICS_FIX_NOTE,
  FULL_LYRICS_PASTE_LABEL,
  FULL_LYRICS_REQUIRED_NOTE,
  FULL_LYRICS_STEPS,
  SUNO_WEB_LABEL,
  SUNO_WEB_NOTE,
  SUNO_WEB_URL,
} from "@/lib/score/lyrics-flow-copy";

/** 🎬 숏폼에서 롱폼까지 · 제작 순서 5단계 — 맨 윗줄 안내 카드와 아래 섹션 ①~⑤ 가 1:1 로 맞는다 */
const HUB_FLOW: { n: number; title: string; desc: string }[] = [
  { n: 1, title: "형식 고르기", desc: "세로 9:16 숏폼~완곡 vs 가로 16:9 완곡 3~6분" },
  { n: 2, title: "음원·곡 준비", desc: "내 방 곡 고르기 또는 스튜디오에서 올리기" },
  { n: 3, title: "전체 가사·싱크", desc: "수노 가사 복사·붙여넣기 → 싱크 맞추기 · 필수" },
  { n: 4, title: "배경·만들기", desc: "배경 80종/커버/내 영상 고르고 만들기" },
  { n: 5, title: "저장·유튜브", desc: "MP4 내 파일로 저장 · 유튜브 업로드는 준비 중" },
];

/** 한도표에 쓰는 「완성본은 월 횟수 제외」 문구 — 공용 상수의 ③(경로 번호)을 떼어 단계 번호와 섞이지 않게 한다 */
const QUOTA_EXEMPT_NOTE = VIDEO_COMPLETE_QUOTA_NOTE.replace(/③\s*/g, "");

const LIMIT_ROWS: { key: string; label: string; value: string; note: string }[] = [
  {
    key: "shortform_free",
    label: "세로 숏폼 (무료)",
    value: `${SHORTFORM_FREE_SEC}초 (720p)`,
    note: "9:16 · 720×1280 · 워터마크 표시",
  },
  {
    key: "shortform_pass",
    label: "세로 숏폼 (패스 체험)",
    value: `${SHORTFORM_PASS_SEC.map((s) => `${s}초`).join(" · ")} · 곡 전체 (1080p)`,
    note: "9:16 · 1080p HD · 워터마크 제거",
  },
  {
    key: "longform_render",
    label: "가로 완곡 · 자동 생성 / 내 배경영상 (서버 렌더)",
    value: `3분 ~ 최대 6분 (${VIDEO_AUTO_MIN_SEC}~${VIDEO_AUTO_MAX_SEC}초)`,
    note: "16:9 · 1920×1080 30fps MP4 · 한·영 2줄 자막 · 배경 80종(8 카테고리 × 10종) · 자동 싱크 · 6분 넘는 경음악은 완성본 그대로",
  },
  {
    key: "complete",
    label: "가로 완성본 (그대로 올리기)",
    value: "500MB 이하 (길이 제한 없음)",
    note: `MP4·MOV · ${VIDEO_COMPLETE_MIN_SEC}초 이상 · 15분 넘는 영상은 유튜브 채널 인증 필요${
      VIDEO_COMPLETE_MONTHLY_EXEMPT ? ` · ${QUOTA_EXEMPT_NOTE}` : " · 월 횟수 1회 사용"
    }`,
  },
  {
    key: "monthly",
    label: VIDEO_COMPLETE_MONTHLY_EXEMPT ? "가로 영상 만들기 횟수 (자동·내 배경영상 합산 · 완성본은 임시 제외)" : "가로 영상 만들기 횟수 (3가지 경로 합산)",
    value: "—",
    note: `${VIDEO_COMPLETE_MONTHLY_EXEMPT ? `${QUOTA_EXEMPT_NOTE} · ` : ""}무료는 자동·내 배경영상에 워터마크 · 실패하면 횟수를 돌려받습니다`,
  },
  {
    key: "cover",
    label: "커버 이미지",
    value: "15MB 이하",
    note: "JPG · PNG · WEBP",
  },
  {
    key: "lyrics",
    label: "가사 · 전체 가사 가져오기 (필수) → 싱크 맞추기",
    value: "최대 120줄 · 한 줄 160자 · 전체 9,000자",
    note: `🎤 ${FULL_LYRICS_REQUIRED_NOTE} → 2줄·20자 이상이면 AI 받아쓰기 없이 바로 확인됨 · 수노 웹 열기(선택 · 웹 로그인 사용자용, 전화번호 로그인 등은 수노 앱에서 복사) · AI 받아쓰기는 원본 가사가 없을 때만 보조 버튼(오타 주의 · 1~3분) · 한국어 + 영어 병행(선택) 2줄 자막 · .txt/.lrc/.srt 업로드(UTF-8/EUC-KR 자동) · 선행 표시(기본 0.5초) · 다음 줄 미리보기`,
  },
  {
    key: "song_upload",
    label: "곡 업로드 (내 방)",
    value: "보컬 6분 · 경음악 10분 (150MB 이하)",
    note: "무손실 WAV(16/24-bit · 44.1/48kHz)",
  },
];

/** 카드 아래 짧은 흐름 — 위 제작 순서 ①~⑤ 와 같은 번호를 그대로 쓴다 */
function MiniFlow({ steps }: { steps: string[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[0.7rem] font-bold text-muted" data-video-miniflow>
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          {i > 0 ? <span aria-hidden="true" className="text-border-strong">→</span> : null}
          <span className="rounded-lg bg-surface2 px-2 py-1 text-ink">{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** 번호순 섹션 머리글 — SunoPromptHelper 의 ①·②·③·④ 머리글과 같은 모양 */
function HubStepHead({ n, title, sub }: { n: number; title: string; sub: ReactNode }) {
  return (
    <div className="vf-step-head">
      <span className="vf-step-no" aria-hidden="true">
        {n}
      </span>
      <div className="min-w-0">
        <h2 id={`vh-step-${n}-title`} tabIndex={-1} className="vf-step-title">
          {title}
        </h2>
        <p className="vf-step-sub">{sub}</p>
      </div>
    </div>
  );
}

function scrollToHubStep(n: number) {
  const el = document.querySelector(`[data-vh-step="${n}"]`) as HTMLElement | null;
  if (!el) return;
  // 접이식(③④⑤)은 내용을 펼친 뒤 그 단계로 이동한다
  const det = el.querySelector("details");
  if (det && !det.hasAttribute("open")) det.setAttribute("open", "");
  const reduce = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof el.scrollIntoView === "function") el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  // 키보드 초점도 그 단계 머리글로 옮긴다
  const focusEl = el.querySelector(".vf-step-title, summary") as HTMLElement | null;
  if (focusEl && typeof focusEl.focus === "function") focusEl.focus({ preventScroll: true });
}

interface VideoTierRow {
  plan: string;
  label: string;
  monthlyLimit: number;
}
interface PublicLimitsVideo {
  video: { monthlyLimit: number; dailyLimit?: number; tiers?: VideoTierRow[] };
}

export function VideoHubView() {
  const { user, openLogin } = useSession();
  const [limits, setLimits] = useState<PublicLimitsVideo["video"] | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [selectedSongId, setSelectedSongId] = useState("");
  const selectedSong = songs.find((s) => s.id === selectedSongId) ?? null;

  /* 로그인: 한 번 올린 내 방 곡을 골라 같은 곡으로 악보·믹싱·영상으로 이어 간다 */
  useEffect(() => {
    if (!user) {
      setSongs([]);
      setSelectedSongId("");
      return;
    }
    let alive = true;
    apiFetch<{ songs: { song: Song }[] }>("/api/songs")
      .then((res) => {
        if (!alive) return;
        const list = (res.songs ?? []).map((x) => x.song).filter((s) => s.status !== "draft");
        setSongs(list);
        const fromUrl = new URLSearchParams(window.location.search).get("songId") || "";
        if (fromUrl && list.some((s) => s.id === fromUrl)) setSelectedSongId(fromUrl);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user]);
  useEffect(() => {
    let alive = true;
    fetch("/api/limits", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<PublicLimitsVideo>) : null))
      .then((d) => {
        if (alive && d?.video) setLimits(d.video);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const tierText = limits?.tiers?.length
    ? limits.tiers.map((t) => `${t.plan === "free" ? "무료" : t.label} ${t.monthlyLimit}`).join(" · ")
    : "한도 불러오는 중…";
  const monthlyValue = limits ? `${tierText}곡${limits.dailyLimit ? ` · 하루 ${limits.dailyLimit}곡` : ""}` : tierText;
  /* ②에서 고른 곡을 ③「내 방에서 가사 넣기」·④「영상 만들기」까지 그대로 들고 간다 */
  const longformHref = selectedSongId
    ? `/room?video=1&songId=${encodeURIComponent(selectedSongId)}#video-deeplink`
    : "/room?video=1";

  return (
    <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-3 sm:gap-4" data-video-hub>
      {/* ───────── 첫 화면: 제목 + 한 줄 ───────── */}
      <header className="flex flex-col gap-2" data-video-hub-hero>
        <div>
          <h1 id="video-hub-title" className="text-[1.45rem] font-black leading-tight tracking-tight sm:text-[1.8rem]">
            🎬 숏폼에서 롱폼까지
          </h1>
          <p className="mt-0.5 text-[0.82rem] leading-snug text-muted">가사만 넣으면 세로 숏폼부터 가로 완곡 영상까지 만들어 드려요.</p>
        </div>
      </header>

      {/* ───────── 맨 윗줄: 제작 순서 5단계 — 한눈에 ───────── */}
      <div className="vf-flow" data-video-hub-flow>
        <p className="vf-flow-lead">
          🎬 숏폼에서 롱폼까지 · 제작 순서 — 이 5단계 순서로 위에서 아래로 한 번에 끝나요 👇 <span>(누르면 그 단계로 이동)</span>
        </p>
        <div className="vf-flow-grid" role="group" aria-label="숏폼에서 롱폼까지 제작 순서 5단계">
          {HUB_FLOW.map((s) => (
            <button key={s.n} type="button" className="vf-flow-step" data-vh-flow={s.n} onClick={() => scrollToHubStep(s.n)}>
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

      <QuotaBar kind="video" />

      {/* ───────── ① 형식 고르기 ───────── */}
      <section id="vh-step-1" className="vf-step" data-vh-step="1" aria-labelledby="vh-step-1-title">
        <HubStepHead
          n={1}
          title="형식 고르기"
          sub={
            <>
              세로 9:16 숏폼~완곡은 <b>숏폼 MV 메이커</b>(별도 앱)에서, 가로 16:9 완곡(3~6분)은 <b>이 화면</b>에서 바로 만들어요.
            </>
          }
        />
        <div className="grid min-w-0 gap-2.5 sm:grid-cols-2" aria-label="영상 종류 선택">
          {/* 카드 A — 세로 숏폼 ~ 완곡 */}
          <article className="card flex min-w-0 flex-col gap-2 border-2 border-line" data-video-choice="shortform">
            <h3 className="text-[1.05rem] font-black leading-snug [word-break:keep-all]">📱 세로 9:16 숏폼 ~ 완곡</h3>
            <p className="text-[0.76rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-choice-limit="shortform">
              무료 {SHORTFORM_FREE_SEC}초 · 30·60초·곡 전체(1080p)도 베타 기간 무료 체험
            </p>
            <MiniFlow steps={["숏폼 앱 ① 음원·전체 가사", "② 테마·배경", "③ 구간", "④ 자막·만들기·저장"]} />
            <p className="text-[0.68rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-shortform-app-note>
              🎬 K-AI MUSIC 숏폼 MV 메이커(별도 앱) — 새 탭에서 열려요. 아래 완곡 가사 영상은 이 화면 안에서 바로 만들어요.
            </p>
            <div className="mt-auto pt-1">
              <a
                href={SHORTFORM_MV_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn w-full"
                data-video-cta="shortform"
              >
                🎬 숏폼 MV 메이커 열기 (새 탭) ↗
              </a>
            </div>
          </article>

          {/* 카드 B — 가로 16:9 롱폼 완곡 */}
          <article className="card flex min-w-0 flex-col gap-2 border-2 border-line" data-video-choice="longform">
            <h3 className="text-[1.05rem] font-black leading-snug [word-break:keep-all]">🎞 가로 16:9 완곡 가사 영상</h3>
            <p className="text-[0.76rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-choice-limit="longform">
              {VIDEO_AUTO_MIN_SEC / 60}~{VIDEO_AUTO_MAX_SEC / 60}분 곡 · 1080p MP4 · 완성본은 길이 제한 없음
            </p>
            <MiniFlow steps={["② 음원·방식", "③ 가사·싱크", "④ 배경·만들기", "⑤ 저장·유튜브"]} />
            <div className="mt-auto pt-1">
              {user ? (
                <Link
                  href={longformHref}
                  className="btn w-full"
                  data-video-cta="longform"
                >
                  🎬 바로 만들기
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn w-full"
                  data-video-cta="longform"
                  onClick={() => openLogin("로그인하면 무료로 완곡 가사 영상을 만들어 볼 수 있어요")}
                >
                  🎬 바로 만들기
                </button>
              )}
            </div>
          </article>
        </div>
      </section>

      {/* ───────── ② 음원·곡 준비 ───────── */}
      <section id="vh-step-2" className="vf-step" data-vh-step="2" aria-labelledby="vh-step-2-title">
        <HubStepHead
          n={2}
          title="음원·곡 준비"
          sub={
            <>
              내 방에 올려 둔 곡을 고르거나, <b>스튜디오에서 곡을 한 번 올리면</b> 믹싱·악보·영상에 같은 곡으로 이어져요.
            </>
          }
        />
        {user && songs.length > 0 ? (
          <div className="flex items-center gap-2" data-video-song-pick>
            <span className="shrink-0 text-[0.7rem] font-bold text-muted">내 방 곡</span>
            <select
              className="field min-w-0 flex-1 text-[0.78rem]"
              value={selectedSongId}
              onChange={(e) => setSelectedSongId(e.target.value)}
              aria-label="한 번 올린 내 방 곡 고르기"
              data-video-song-select
            >
              <option value="">— 곡을 고르세요 —</option>
              {songs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5" data-video-song-empty>
            <Link href="/studio" className="btn-sub px-2.5 py-1 text-[0.74rem]" data-video-go-studio>
              🎛️ 스튜디오에서 곡 올리기 →
            </Link>
            <span className="text-[0.68rem] font-semibold text-muted [word-break:keep-all]">
              곡은 한 번만 올리면 돼요 — 내 방에 저장돼 다음에 고르기만 하면 돼요.
            </span>
          </div>
        )}
        <SongHub songId={selectedSongId || undefined} title={selectedSong?.title} active="video" compact />
        {/* 한 번 올리면 세 가지 — 곡 1개 → 믹싱 → 영상 → 악보 (같은 곡으로 재업로드 0회 · 허브 번호 ①~⑤ 와 섞이지 않게 번호 없이) */}
        <WorkflowSteps plain />
      </section>

      {/* ───────── ③ 전체 가사·싱크 (필수) ───────── */}
      <section id="vh-step-3" className="vf-step" data-vh-step="3" aria-labelledby="video-full-lyrics-title">
        <details
          data-full-lyrics-required="hub"
          aria-labelledby="video-full-lyrics-title"
          className="rounded-[14px] border border-line bg-surface px-3 py-2.5"
        >
          <summary className="flex cursor-pointer flex-wrap items-center gap-1.5 text-[0.82rem] font-black">
            <span className="vf-inline-no" aria-hidden="true">
              3
            </span>
            <span className="rounded-full px-2 py-0.5 text-[0.6rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
              필수
            </span>
            <span id="video-full-lyrics-title">전체 가사·싱크 — 붙여넣기 · 수노 웹 · AI 받아쓰기</span>
          </summary>
          <div className="mt-1.5 grid gap-1">
            <p className="text-[0.76rem] font-extrabold [word-break:keep-all]" style={{ color: "var(--gold)" }} data-full-lyrics-required-note>
              {FULL_LYRICS_REQUIRED_NOTE}
            </p>
            <p className="text-[0.7rem] font-semibold text-muted [word-break:keep-all]" data-full-lyrics-fix-note>
              {FULL_LYRICS_FIX_NOTE}
            </p>
            <ol className="flex flex-col gap-1 pl-4 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "decimal" }} data-full-lyrics-steps>
              {FULL_LYRICS_STEPS.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <div className="mt-1 flex flex-wrap items-center gap-1.5" data-full-lyrics-main-actions>
              <Link href={longformHref} className="btn px-2.5 py-1 text-[0.74rem]" data-video-go-lyrics>
                내 방에서 가사 넣기 →
              </Link>
              <span className="text-[0.68rem] font-semibold text-muted [word-break:keep-all]">
                내 방 ② 자리에서 {FULL_LYRICS_PASTE_LABEL} · {FULL_LYRICS_FILE_LABEL}
              </span>
            </div>
            <div className="mt-1 grid gap-0.5 border-t border-line pt-1.5" data-full-lyrics-suno-optional>
              <a href={SUNO_WEB_URL} target="_blank" rel="noopener noreferrer" className="justify-self-start text-[0.7rem] font-semibold text-muted underline underline-offset-2" data-full-lyrics-suno-link>
                {SUNO_WEB_LABEL}
              </a>
              <p className="text-[0.66rem] leading-snug text-muted [word-break:keep-all]" data-full-lyrics-suno-note>{SUNO_WEB_NOTE}</p>
            </div>
            <ul className="flex flex-col gap-1 pl-4 text-[0.7rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "disc" }}>
              <li>내 방에서 곡 카드의 「악보 만들기」 또는 「완곡 영상 만들기」를 열면 맨 위 가사 칸에 이 순서가 그대로 있습니다. 가사를 넣지 않으면 악보 만들기·영상 만들기 버튼이 잠깁니다.</li>
              <li>붙여넣거나 파일(.txt · .lrc · .srt)로 올린 가사는 수정 없이 그대로 확인됩니다(수노 앱 · 메모장 · 어디서 복사한 가사든 OK). 가사는 곡마다 기억돼서 같은 곡으로 악보↔영상을 오가면 자동으로 채워지고, 가사가 없는 다른 곡은 다시 넣어야 합니다.</li>
              <li>그 다음 — 붙여넣은 원본 가사는 그대로 두고 · 영상은 「🎯 이 가사로 싱크 맞추기 (노래에 맞춤)」 모드(기본 켜짐)로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞춥니다(싱크 분석은 영상 만들기를 누른 뒤 서버에서 합니다) · 악보는 그 가사로 악보를 만듭니다.</li>
              <li>AI 받아쓰기는 원본 가사가 아예 없을 때만 쓰는 작은 보조 버튼입니다: {FULL_LYRICS_AI_BUTTON}. AI가 받아쓴 글자는 틀릴 수 있습니다(교정에 성공하면 교정본, 실패하면 받아쓰기 원본 그대로).</li>
            </ul>
          </div>
        </details>
      </section>

      {/* ───────── ④ 배경·만들기 ───────── */}
      <section id="vh-step-4" className="vf-step" data-vh-step="4" aria-labelledby="vh-step-4-title">
        <HubStepHead
          n={4}
          title="배경·만들기"
          sub={
            <>
              배경 80종 · 커버 이미지 · 내 영상 중 고르고 「🎬 바로 만들기」→「영상 만들기」를 누르면 서버가 만들어요.
            </>
          }
        />
        <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-video-methods>
          <summary className="cursor-pointer text-[0.82rem] font-black">ℹ️ 롱폼 제작 방법 3가지 — 자동 생성 · 내 배경영상 · 완성본</summary>
          <div className="mt-2 grid gap-2" data-video-step="4">
            <div className="grid min-w-0 gap-2 sm:grid-cols-3">
              <div className="step-box min-w-0" data-video-method="auto">
                <b className="text-[0.82rem]">방법 1 · 앱에서 자동 생성</b>
                <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                  마스터링 음원(WAV) + 배경 80종(자연·계절 … 미니멀·종이 8개 카테고리 × 10종)·커버 배경 + 한·영 2줄 자막을 서버가 한 번에 만듭니다. 붙여넣은 원본 가사를 그대로 두고 「🎯 이 가사로 싱크 맞추기」 모드로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞춥니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
                </p>
              </div>
              <div className="step-box min-w-0" data-video-method="bg_video">
                <b className="text-[0.82rem]">방법 2 · 내 배경영상 + 음원·가사</b>
                <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                  본인 영상(<b className="text-ink">500MB 이하</b>)에 우리 음원·자막을 합성합니다. 배경이 짧으면 반복, 길면 잘라 곡 길이에 맞춥니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
                </p>
              </div>
              <div className="step-box min-w-0" data-video-method="complete">
                <b className="text-[0.82rem]">방법 3 · 완성본 MP4 그대로</b>
                <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                  이미 만든 영상(<b className="text-ink">500MB 이하 · 길이 제한 없음</b>)을 확인(소리·해상도)한 뒤 내 곡에 등록합니다. 유튜브 업로드 오픈 전까지 완성본 등록은 월 횟수에서 제외됩니다(하루 3곡 한도는 그대로).
                </p>
              </div>
            </div>
          </div>
        </details>
        {user ? (
          <Link href={longformHref} className="btn mt-2 w-full" data-video-cta="longform-step4">
            🎬 {selectedSong ? `「${selectedSong.title}」 영상 만들기` : "바로 만들기"}
          </Link>
        ) : (
          <button
            type="button"
            className="btn mt-2 w-full"
            data-video-cta="longform-step4"
            onClick={() => openLogin("로그인하면 무료로 완곡 가사 영상을 만들어 볼 수 있어요")}
          >
            🎬 바로 만들기
          </button>
        )}
      </section>

      {/* ───────── ⑤ 저장·유튜브 ───────── */}
      <section id="vh-step-5" className="vf-step" data-vh-step="5" aria-labelledby="vh-step-5-title">
        <HubStepHead
          n={5}
          title="저장·유튜브"
          sub={
            <>
              완성된 영상을 <b>MP4 파일</b>로 내려받아요. 본인 유튜브 업로드는 <b>준비 중</b>이에요.
            </>
          }
        />
        <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-video-store>
          <summary className="cursor-pointer text-[0.82rem] font-black">ℹ️ MP4 파일로 저장 · 유튜브 업로드</summary>
          <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2" data-video-step="5">
            <div className="step-box min-w-0" data-video-save="mp4">
              <b className="text-[0.82rem]">💾 MP4 파일로 직접 저장</b>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                완성된 영상은 <b className="text-ink">내 파일</b>로 바로 내려받습니다. 완성 영상은 30일 뒤 자동 삭제되니 마음에 들면 먼저 저장해 두세요.
              </p>
            </div>
            <div className="step-box min-w-0" data-video-save="youtube">
              <b className="text-[0.82rem]">📺 본인 유튜브 채널 업로드 (준비 중)</b>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                기본 <b className="text-ink">비공개</b> · AI 음악 고지 포함 · 내 유튜브 채널에만 올라갑니다. 지금은 MP4 저장까지 쓸 수 있고, 무료 요금제에는 유튜브 업로드가 포함되지 않습니다.
              </p>
            </div>
          </div>
        </details>
      </section>

      {/* ───────── 참고 접이식: 시간·용량 한도표 ───────── */}
      <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-video-limits>
        <summary className="cursor-pointer text-[0.82rem] font-black">ℹ️ 시간 · 파일 · 가사 한도표 (참고)</summary>
        <div className="mt-2">
          <ul className="flex flex-col divide-y divide-line" data-video-limit-rows>
            {LIMIT_ROWS.map((r) => (
              <li key={r.key} className="flex min-w-0 flex-col gap-0.5 py-2" data-limit-key={r.key}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[0.74rem] font-bold text-ink [word-break:keep-all]">{r.label}</span>
                  <span className="text-[0.74rem] font-extrabold text-primary [word-break:keep-all]" data-limit-value>
                    {r.key === "monthly" ? monthlyValue : r.value}
                  </span>
                </div>
                <span className="text-[0.66rem] leading-snug text-muted [word-break:keep-all]">{r.note}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[0.66rem] leading-relaxed text-muted [word-break:keep-all]">
            ※ 가로 완곡 자동 생성·내 배경영상은 곡 길이가 {VIDEO_AUTO_MIN_SEC}초보다 짧거나 {VIDEO_AUTO_MAX_SEC}초보다 길면 만들 수 없습니다. 완성본은 {VIDEO_COMPLETE_MIN_SEC}초 이상이면 길이 제한이 없습니다.
            {VIDEO_COMPLETE_MONTHLY_EXEMPT ? ` ${QUOTA_EXEMPT_NOTE}(하루 3곡 한도는 그대로).` : ""}
          </p>
        </div>
      </details>
    </div>
  );
}
