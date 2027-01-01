"use client";
/**
 * 🎬 /video — 「숏폼에서 롱폼까지」 허브 (초간단 첫 화면).
 *   첫 화면: 제목 + 한 줄 + 한도 게이지 + 카드 2장(세로 9:16 숏폼~완곡 / 가로 16:9 완곡 가사 영상)
 *            각 카드에 짧은 3단계 흐름(음원 → 가사 → 배경·완성)과 [바로 만들기] 버튼.
 *   접이식(첫 화면 아래): 가사 준비 방법(필수) · 시간·용량 한도표 · 롱폼 제작 방법 3가지 · 저장·유튜브.
 * 비로그인도 모든 카드·흐름이 보이고, [바로 만들기]를 누를 때만 로그인 창(openLogin)을 연다.
 * 시간 한도는 서버(/api/video → lib/video/video-limits.ts)와 같은 상수를 쓴다.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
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
    label: "가로 완곡 ①② (서버 렌더)",
    value: `3분 ~ 최대 6분 (${VIDEO_AUTO_MIN_SEC}~${VIDEO_AUTO_MAX_SEC}초)`,
    note: "16:9 · 1920×1080 30fps MP4 · 한·영 2줄 자막 · 배경 80종(8 카테고리 × 10종) · 자동 싱크 · 6분 넘는 경음악은 ③으로",
  },
  {
    key: "complete",
    label: "가로 완성본 ③ (그대로 올리기)",
    value: "500MB 이하 (길이 제한 없음)",
    note: `MP4·MOV · ${VIDEO_COMPLETE_MIN_SEC}초 이상 · 15분 넘는 영상은 유튜브 채널 인증 필요${
      VIDEO_COMPLETE_MONTHLY_EXEMPT ? ` · ${VIDEO_COMPLETE_QUOTA_NOTE}` : " · 월 횟수 1회 사용"
    }`,
  },
  {
    key: "monthly",
    label: VIDEO_COMPLETE_MONTHLY_EXEMPT ? "가로 영상 만들기 횟수 (①② 합산 · ③은 임시 제외)" : "가로 영상 만들기 횟수 (①②③ 합산)",
    value: "—",
    note: `${VIDEO_COMPLETE_MONTHLY_EXEMPT ? `${VIDEO_COMPLETE_QUOTA_NOTE} · ` : ""}무료는 ①②에 워터마크 · 실패하면 횟수를 돌려받습니다`,
  },
  {
    key: "cover",
    label: "커버 이미지",
    value: "15MB 이하",
    note: "JPG · PNG · WEBP",
  },
  {
    key: "lyrics",
    label: "가사 · ① 전체 가사 가져오기 (필수) → ② 싱크 맞추기",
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

/** 카드 아래 짧은 3단계 흐름 */
function MiniFlow({ steps }: { steps: [string, string, string] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[0.7rem] font-bold text-muted" data-video-miniflow>
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          {i > 0 ? <span aria-hidden="true" className="text-border-strong">→</span> : null}
          <span className="rounded-lg bg-surface2 px-2 py-1 text-ink">{i + 1}. {s}</span>
        </li>
      ))}
    </ol>
  );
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

  return (
    <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-3 sm:gap-4" data-video-hub>
      {/* ───────── 첫 화면: 제목 + 한 줄 + 한도 게이지 ───────── */}
      <header className="flex flex-col gap-2" data-video-hub-hero>
        <div>
          <h1 id="video-hub-title" className="text-[1.45rem] font-black leading-tight tracking-tight sm:text-[1.8rem]">
            🎬 숏폼에서 롱폼까지
          </h1>
          <p className="mt-0.5 text-[0.82rem] leading-snug text-muted">가사만 넣으면 세로 숏폼부터 가로 완곡 영상까지 만들어 드려요.</p>
        </div>
        <QuotaBar kind="video" />
      </header>

      {/* ───────── 한 번 올리면 세 가지 + 1→2→3 흐름 ───────── */}
      <WorkflowSteps />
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
      ) : null}
      <SongHub songId={selectedSongId || undefined} title={selectedSong?.title} active="video" compact />

      {/* ───────── 카드 2장: 길이·용도 선택 ───────── */}
      <section className="grid min-w-0 gap-2.5 sm:grid-cols-2" aria-label="영상 종류 선택" data-video-step="1">
        {/* 카드 A — 세로 숏폼 ~ 완곡 */}
        <article className="card flex min-w-0 flex-col gap-2 border-2 border-line" data-video-choice="shortform">
          <h2 className="text-[1.05rem] font-black leading-snug [word-break:keep-all]">📱 세로 9:16 숏폼 ~ 완곡</h2>
          <p className="text-[0.76rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-choice-limit="shortform">
            무료 {SHORTFORM_FREE_SEC}초 · 30·60초·곡 전체(1080p)도 베타 기간 무료 체험
          </p>
          <MiniFlow steps={["음원", "가사 붙여넣기", "배경·완성"]} />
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
          <h2 className="text-[1.05rem] font-black leading-snug [word-break:keep-all]">🎞 가로 16:9 완곡 가사 영상</h2>
          <p className="text-[0.76rem] font-semibold leading-snug text-muted [word-break:keep-all]" data-choice-limit="longform">
            {VIDEO_AUTO_MIN_SEC / 60}~{VIDEO_AUTO_MAX_SEC / 60}분 곡 · 1080p MP4 · 완성본은 길이 제한 없음
          </p>
          <MiniFlow steps={["음원", "가사 붙여넣기", "배경·완성"]} />
          <div className="mt-auto pt-1">
            {user ? (
              <Link
                href={selectedSongId ? `/room?video=1&songId=${encodeURIComponent(selectedSongId)}#video-deeplink` : "/room?video=1"}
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
      </section>

      {/* ───────── 접이식: 가사 준비 방법 (필수) ───────── */}
      <details
        aria-labelledby="video-full-lyrics-title"
        data-full-lyrics-required="hub"
        className="rounded-[14px] border border-line bg-surface px-3 py-2.5"
      >
        <summary className="flex cursor-pointer flex-wrap items-center gap-1.5 text-[0.82rem] font-black">
          <span className="rounded-full px-2 py-0.5 text-[0.6rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
            필수
          </span>
          <span id="video-full-lyrics-title">ℹ️ 가사 준비 방법 — 붙여넣기 · 수노 웹 · AI 받아쓰기</span>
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
            <Link href="/room?video=1" className="btn px-2.5 py-1 text-[0.74rem]">
              내 방에서 가사 넣기 →
            </Link>
            <span className="text-[0.68rem] font-semibold text-muted [word-break:keep-all]">
              내 방 ① 자리에서 {FULL_LYRICS_PASTE_LABEL} · {FULL_LYRICS_FILE_LABEL}
            </span>
          </div>
          <div className="mt-1 grid gap-0.5 border-t border-line pt-1.5" data-full-lyrics-suno-optional>
            <a href={SUNO_WEB_URL} target="_blank" rel="noopener noreferrer" className="justify-self-start text-[0.7rem] font-semibold text-muted underline underline-offset-2" data-full-lyrics-suno-link>
              {SUNO_WEB_LABEL}
            </a>
            <p className="text-[0.66rem] leading-snug text-muted [word-break:keep-all]" data-full-lyrics-suno-note>{SUNO_WEB_NOTE}</p>
          </div>
          <ul className="flex flex-col gap-1 pl-4 text-[0.7rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "disc" }}>
            <li>내 방에서 곡 카드의 「악보 만들기」 또는 「완곡 영상 만들기」를 열면 맨 위 ① 자리에 이 순서가 그대로 있습니다. 가사를 넣지 않으면 악보 만들기·영상 만들기 버튼이 잠깁니다.</li>
            <li>붙여넣거나 파일(.txt · .lrc · .srt)로 올린 가사는 수정 없이 그대로 확인됩니다(수노 앱 · 메모장 · 어디서 복사한 가사든 OK). 가사는 곡마다 기억돼서 같은 곡으로 악보↔영상을 오가면 자동으로 채워지고, 가사가 없는 다른 곡은 다시 넣어야 합니다.</li>
            <li>② 그 다음 — 붙여넣은 원본 가사는 그대로 두고 · 영상은 「🎯 이 가사로 싱크 맞추기 (노래에 맞춤)」 모드(기본 켜짐)로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞춥니다(싱크 분석은 영상 만들기를 누른 뒤 서버에서 합니다) · 악보는 그 가사로 악보를 만듭니다.</li>
            <li>AI 받아쓰기는 원본 가사가 아예 없을 때만 쓰는 작은 보조 버튼입니다: {FULL_LYRICS_AI_BUTTON}. AI가 받아쓴 글자는 틀릴 수 있습니다(교정에 성공하면 교정본, 실패하면 받아쓰기 원본 그대로).</li>
          </ul>
        </div>
      </details>

      {/* ───────── 접이식: 롱폼 제작 방법 3가지 · 저장 ───────── */}
      <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-video-methods>
        <summary className="cursor-pointer text-[0.82rem] font-black">ℹ️ 롱폼 제작 방법 3가지 · 저장 · 유튜브</summary>
        <div className="mt-2 grid gap-2" data-video-step="2">
          <div className="grid min-w-0 gap-2 sm:grid-cols-3">
            <div className="step-box min-w-0" data-video-method="auto">
              <b className="text-[0.82rem]">① 앱에서 자동 생성</b>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                마스터링 음원(WAV) + 배경 80종(자연·계절 … 미니멀·종이 8개 카테고리 × 10종)·커버 배경 + 한·영 2줄 자막을 서버가 한 번에 만듭니다. 붙여넣은 원본 가사를 그대로 두고 「🎯 이 가사로 싱크 맞추기」 모드로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞춥니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
              </p>
            </div>
            <div className="step-box min-w-0" data-video-method="bg_video">
              <b className="text-[0.82rem]">② 내 배경영상 + 음원·가사</b>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                본인 영상(<b className="text-ink">500MB 이하</b>)에 우리 음원·자막을 합성합니다. 배경이 짧으면 반복, 길면 잘라 곡 길이에 맞춥니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
              </p>
            </div>
            <div className="step-box min-w-0" data-video-method="complete">
              <b className="text-[0.82rem]">③ 완성본 MP4 그대로</b>
              <p className="mt-1 text-[0.72rem] leading-relaxed text-muted [word-break:keep-all]">
                이미 만든 영상(<b className="text-ink">500MB 이하 · 길이 제한 없음</b>)을 확인(소리·해상도)한 뒤 내 곡에 등록합니다. 유튜브 업로드 오픈 전까지 ③ 완성본 등록은 월 횟수에서 제외됩니다(하루 3곡 한도는 그대로).
              </p>
            </div>
          </div>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2" data-video-step="3">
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
        </div>
      </details>

      {/* ───────── 접이식: 시간·용량 한도표 ───────── */}
      <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-video-limits>
        <summary className="cursor-pointer text-[0.82rem] font-black">ℹ️ 시간 · 파일 · 가사 한도표</summary>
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
            ※ 가로 완곡 ①②는 곡 길이가 {VIDEO_AUTO_MIN_SEC}초보다 짧거나 {VIDEO_AUTO_MAX_SEC}초보다 길면 만들 수 없습니다. 완성본 ③은 {VIDEO_COMPLETE_MIN_SEC}초 이상이면 길이 제한이 없습니다.
            {VIDEO_COMPLETE_MONTHLY_EXEMPT ? ` ${VIDEO_COMPLETE_QUOTA_NOTE}(하루 3곡 한도는 그대로).` : ""}
          </p>
        </div>
      </details>
    </div>
  );
}
