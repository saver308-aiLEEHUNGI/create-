"use client";
/**
 * 🎼 싱크 타임코드 연결 상태 배지 — 악보 만들기(/score · 내 방 악보 칸)의 가사 칸 아래에 붙는다.
 *   · 영상(/room 완곡 영상)에서 싱크를 맞추면 그 줄별 시각이 같은 곡 악보에 자동으로 연결된다.
 *   · 가사 파일(.lrc/.srt)로 읽은 타임코드가 있으면 그쪽이 우선이고, 여기서 '해제'할 수 있다.
 *   · 타임코드가 없으면 영상에서 먼저 싱크를 맞추도록 짧은 한 줄 안내와 링크를 보여 준다.
 */
import Link from "next/link";
import type { TimedLyricLine } from "@/lib/score/lyrics-file";
import type { TimedLyricsSource } from "@/lib/lyrics-memory";

export function timedSyncBadgeText(count: number, source: TimedLyricsSource | null): string {
  if (source === "lyricsync") return `✅ 영상에서 맞춘 가사 싱크 ${count}줄 자동 연결됨`;
  return `✅ 가사에서 읽은 타임코드 ${count}줄 연결됨`;
}

export function timedVideoLink(trackId: string): string {
  return `/room?video=1&songId=${encodeURIComponent(trackId)}#video-deeplink`;
}

export function TimedSyncBadge({
  lines,
  source,
  trackId,
  onClear,
}: {
  lines: TimedLyricLine[];
  source: TimedLyricsSource | null;
  /** 같은 곡 번호 — 없으면(새 업로드 전) 링크를 숨긴다 */
  trackId: string;
  onClear: () => void;
}) {
  if (lines.length > 0) {
    return (
      <div
        className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-[10px] border border-good bg-good/10 px-2.5 py-1.5 text-[0.72rem] font-semibold text-good"
        data-timed-badge
        data-timed-source={source ?? "file"}
        data-timed-count={lines.length}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{timedSyncBadgeText(lines.length, source)}</span>
        <button
          type="button"
          className="btn-sub min-h-[40px] shrink-0 px-3 py-1 text-[0.72rem]"
          onClick={onClear}
          data-timed-clear
          aria-label="연결된 가사 싱크 타임코드 해제"
        >
          해제
        </button>
      </div>
    );
  }
  if (!trackId) return null;
  return (
    <p className="min-w-0 text-[0.7rem] leading-snug text-muted [word-break:keep-all]" data-timed-hint>
      💡 가사 시간이 적힌 파일(.lrc/.srt)을 넣거나 영상 칸에서 줄별 시간을 직접 적으면 악보 가사 위치에 반영돼요 ·{" "}
      <Link href={timedVideoLink(trackId)} className="font-bold text-primary underline" data-timed-video-link>
        줄별 시간 적으러 가기 →
      </Link>
    </p>
  );
}
