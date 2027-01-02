"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, Empty, SectionTitle, Spinner, Tag } from "@/components/ui";
import { ModalNav } from "@/components/ModalNav";
import { useSession } from "@/components/SessionProvider";
import { apiFetch, errorMessage } from "@/lib/client-api";
import {
  GENRES,
  type ArtistChartResponse,
  type ArtistSortMode,
  type ChartItem,
  type ChartResponse,
} from "@/lib/types";
import {
  artistDateLabel,
  artistGenreRankLabel,
  artistRankLabel,
  canSortArtistByDate,
  sortArtistItems,
  summarizeArtistItems,
} from "@/lib/artist-songs";
import { GUEST_PREVIEW_SECONDS, MEMBER_MIN_COUNTED_LISTEN_SECONDS } from "@/lib/chart-audio";
import { RANKING_DISCLAIMER } from "@/lib/ai-notice";

const PERIODS = [
  { id: "daily", label: "일간" },
  { id: "weekly", label: "주간" },
  { id: "monthly", label: "월간" },
] as const;

const STORE_BGM_NOTICE =
  "개인 감상용 미리듣기 · 카페·매장 등 영업용 BGM 이용은 전용 매장 BGM 플랜 가입이 필요합니다.";
const GUEST_LIMIT_NOTICE = "비회원은 60초 미리듣기만 제공됩니다 · 완곡 감상은 로그인 후 이용하세요";
const CHART_NOTICE = "비회원도 무료 감상 가능 · 차트 순위(유효 재생)는 로그인 회원 청취만 반영";

interface PlayReportResponse {
  ok: boolean;
  counted: boolean;
  reason?: string | null;
  playCount?: number | null;
}

const clock = (sec: number): string => {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export function ChartView() {
  const { user, loading: sessionLoading, openLogin } = useSession();
  const isGuest = !user;

  const [scope, setScope] = useState<"public" | "expert">("public");
  const [genre, setGenre] = useState("all");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("weekly");
  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<ChartItem[]>([]);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ---- 아티스트(🎤 아이디) 전체 곡 모달 상태 ----
  const [artistSel, setArtistSel] = useState<{ key: string; name: string } | null>(null);
  const [artistData, setArtistData] = useState<ArtistChartResponse | null>(null);
  const [artistLoading, setArtistLoading] = useState(false);
  const [artistError, setArtistError] = useState<string | null>(null);
  const [artistRetry, setArtistRetry] = useState(0);
  const [artistSort, setArtistSort] = useState<ArtistSortMode>("rank");
  const artistHistoryRef = useRef(false);

  // ---- 미니 플레이어 상태 ----
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentRef = useRef<ChartItem | null>(null);
  const isGuestRef = useRef(true);
  isGuestRef.current = isGuest;
  const [current, setCurrent] = useState<ChartItem | null>(null);
  // 재생을 시작한 목록(차트 목록 또는 모달의 현재 정렬 목록) — 다음 곡을 찾을 때 쓴다.
  const [queueSnapshot, setQueueSnapshot] = useState<ChartItem[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [previewEnded, setPreviewEnded] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const [countedNote, setCountedNote] = useState<string | null>(null);
  const listenedRef = useRef(0);
  const lastTimeRef = useRef(0);
  const reportedRef = useRef<Set<string>>(new Set());

  const limit = expanded ? 300 : scope === "public" ? 50 : 30;

  useEffect(() => {
    // 세션(로그인 여부)이 정해진 뒤에 차트를 불러야 회원은 완곡 URL, 비회원은 60초 미리듣기 URL 을 받는다.
    if (sessionLoading) return;
    let alive = true;
    setLoading(true);
    setError(null);
    apiFetch<ChartResponse>(`/api/chart?scope=${scope}&genre=${encodeURIComponent(genre)}&period=${period}&limit=${limit}`)
      .then((res) => {
        if (!alive) return;
        setItems(res.items);
        setDemo(res.demo);
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [scope, genre, period, limit, user?.id, sessionLoading]);

  // 🎤 아이디를 누르면 그 작성자(계정)의 공개 곡 전부를 서버에서 새로 불러온다(현재 차트 필터와 무관).
  const openArtist = useCallback((item: ChartItem) => {
    if (!item.artistKey) return;
    setArtistSel({ key: item.artistKey, name: item.artist });
    setArtistData(null);
    setArtistError(null);
    setArtistSort("rank");
    if (typeof window !== "undefined") {
      // 브라우저 뒤로가기가 /chart 를 벗어나지 않고 모달만 닫히도록 기록을 하나 끼워 둔다.
      window.history.pushState({ chartArtist: item.artistKey }, "");
      artistHistoryRef.current = true;
    }
  }, []);

  const closeArtist = useCallback(() => {
    setArtistSel(null);
    if (typeof window !== "undefined" && artistHistoryRef.current) {
      artistHistoryRef.current = false;
      window.history.back();
    }
  }, []);

  useEffect(() => {
    if (!artistSel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeArtist();
    };
    const onPop = () => {
      artistHistoryRef.current = false;
      setArtistSel(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, [artistSel, closeArtist]);

  useEffect(() => {
    // 세션(로그인 여부)이 정해진 뒤에 불러야 회원은 완곡 URL, 비회원은 60초 미리듣기 URL 을 받는다.
    if (!artistSel || sessionLoading) return;
    let alive = true;
    setArtistLoading(true);
    setArtistError(null);
    apiFetch<ArtistChartResponse>(`/api/chart/artist?key=${encodeURIComponent(artistSel.key)}`)
      .then((res) => {
        if (alive) setArtistData(res);
      })
      .catch((err) => {
        if (!alive) return;
        setArtistData(null);
        setArtistError(errorMessage(err));
      })
      .finally(() => alive && setArtistLoading(false));
    return () => {
      alive = false;
    };
  }, [artistSel, sessionLoading, user?.id, artistRetry]);

  const artistSongs = useMemo(
    () => (artistData ? sortArtistItems(artistData.items, artistSort) : []),
    [artistData, artistSort],
  );

  /* ---------------- 재생 제어 ---------------- */

  const togglePlay = useCallback((item: ChartItem, fromQueue?: ChartItem[]) => {
    const audio = audioRef.current;
    if (!audio || !item.audioUrl) return;

    if (currentRef.current?.songId === item.songId) {
      if (audio.paused) {
        // 비회원이 60초 지점(또는 끝)에서 다시 누르면 처음부터 60초 미리듣기를 다시 시작한다.
        if (isGuestRef.current && audio.currentTime >= GUEST_PREVIEW_SECONDS - 0.05) {
          try {
            audio.currentTime = 0;
          } catch {
            /* noop */
          }
          setCurrentTime(0);
          setPreviewEnded(false);
        }
        void audio.play().catch(() => {
          setPlayerError("음원을 재생할 수 없습니다. 잠시 후 다시 시도해 주세요.");
        });
      } else {
        audio.pause();
      }
      return;
    }

    currentRef.current = item;
    setCurrent(item);
    // 새 곡을 틀 때 '어느 목록에서 틀었는지'를 기억한다(모달에서 틀면 모달 목록을 따라 다음 곡으로).
    setQueueSnapshot(fromQueue && fromQueue.length > 0 ? fromQueue : null);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPreviewEnded(false);
    setPlayerError(null);
    setCountedNote(null);
    listenedRef.current = 0;
    lastTimeRef.current = 0;
    audio.src = item.audioUrl;
    audio.load();
    void audio.play().catch(() => {
      setPlayerError("음원을 재생할 수 없습니다. 잠시 후 다시 시도해 주세요.");
      setPlaying(false);
    });
  }, []);

  const closePlayer = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    currentRef.current = null;
    setCurrent(null);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPreviewEnded(false);
    setPlayerError(null);
    setCountedNote(null);
  }, []);

  const reportPlay = useCallback(async (songId: string, listenedSeconds: number) => {
    try {
      const res = await apiFetch<PlayReportResponse>("/api/chart/play", {
        method: "POST",
        body: JSON.stringify({ songId, listenedSeconds }),
      });
      if (res.counted) {
        setCountedNote(
          `✅ 유효 재생 반영됨 (오늘 1회${res.playCount !== null && res.playCount !== undefined ? ` · 누적 ${res.playCount.toLocaleString()}회` : ""})`,
        );
        if (res.playCount !== null && res.playCount !== undefined) {
          const nextCount = res.playCount;
          setItems((prev) => prev.map((it) => (it.songId === songId ? { ...it, playCount: nextCount } : it)));
          setCurrent((cur) => (cur && cur.songId === songId ? { ...cur, playCount: nextCount } : cur));
          setArtistData((prev) => {
            if (!prev || !prev.items.some((it) => it.songId === songId)) return prev;
            const nextItems = prev.items.map((it) => (it.songId === songId ? { ...it, playCount: nextCount } : it));
            return { ...prev, items: nextItems, summary: summarizeArtistItems(nextItems) };
          });
        }
      } else if (res.reason === "already_counted_today") {
        setCountedNote("오늘 이미 반영된 곡입니다 (유효 재생은 회원·곡당 1일 1회 반영)");
      }
    } catch {
      // 실패하면 다음 청취 틱에서 다시 시도할 수 있게 표시를 지운다.
      reportedRef.current.delete(songId);
    }
  }, []);

  const handleTimeUpdate = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const t = audio.currentTime;

    // 비회원: 60초에서 자동 정지 (서버 스트림도 60초에서 끝나지만, 이중으로 확실히 막는다)
    if (isGuestRef.current && t >= GUEST_PREVIEW_SECONDS - 0.02) {
      audio.pause();
      try {
        audio.currentTime = GUEST_PREVIEW_SECONDS;
      } catch {
        /* noop */
      }
      lastTimeRef.current = GUEST_PREVIEW_SECONDS;
      setCurrentTime(GUEST_PREVIEW_SECONDS);
      setPlaying(false);
      setPreviewEnded(true);
      return;
    }

    setCurrentTime(t);

    // 로그인 회원만: 실제로 재생 중이고 탭이 보일 때의 경과만 유효 재생으로 누적한다(탐색 점프·백그라운드 제외).
    const cur = currentRef.current;
    if (!isGuestRef.current && cur && !audio.paused) {
      const delta = t - lastTimeRef.current;
      if (delta > 0 && delta <= 1.5 && typeof document !== "undefined" && document.visibilityState === "visible") {
        listenedRef.current += delta;
        if (!reportedRef.current.has(cur.songId) && listenedRef.current >= MEMBER_MIN_COUNTED_LISTEN_SECONDS) {
          reportedRef.current.add(cur.songId);
          void reportPlay(cur.songId, Math.round(listenedRef.current));
        }
      }
    }
    lastTimeRef.current = t;
  }, [reportPlay]);

  // 재생 큐 — 재생을 시작한 목록(차트 목록 또는 모달의 현재 정렬 목록)을 기억해 다음 곡을 찾는다.
  // (모달에서 K-POP 곡을 틀었다가 차트의 발라드 목록으로 건너뛰는 일이 없게)
  // 목록이 화면 상태(items·artistData)와 같은 곡이면 최신 객체(로그인 전환 후 완곡 URL 등)를 쓴다.
  const playbackQueue = useMemo(() => {
    const curId = current?.songId;
    if (queueSnapshot && curId && queueSnapshot.some((t) => t.songId === curId)) {
      return queueSnapshot.map(
        (t) => items.find((i) => i.songId === t.songId) ?? artistData?.items.find((i) => i.songId === t.songId) ?? t,
      );
    }
    return items;
  }, [queueSnapshot, items, artistData, current]);

  const findNext = useCallback((): ChartItem | null => {
    const cur = currentRef.current;
    if (!cur) return null;
    const idx = playbackQueue.findIndex((t) => t.songId === cur.songId);
    if (idx < 0) return null;
    for (let i = idx + 1; i < playbackQueue.length; i += 1) {
      if (playbackQueue[i].audioUrl) return playbackQueue[i];
    }
    return null;
  }, [playbackQueue]);

  const nextTrack = useMemo(() => {
    if (!current) return null;
    const idx = playbackQueue.findIndex((t) => t.songId === current.songId);
    if (idx < 0) return null;
    for (let i = idx + 1; i < playbackQueue.length; i += 1) {
      if (playbackQueue[i].audioUrl) return playbackQueue[i];
    }
    return null;
  }, [playbackQueue, current]);

  const handleEnded = useCallback(() => {
    // 비회원: 60초가 끝나도 다음 곡으로 자동 전환하지 않는다(매장 방치형 연속 재생 차단).
    if (isGuestRef.current) {
      setPlaying(false);
      setPreviewEnded(true);
      setCurrentTime(GUEST_PREVIEW_SECONDS);
      return;
    }
    setPlaying(false);
    // 회원: 완곡 후 다음 곡 자동 재생 — 재생을 시작한 목록(playbackQueue) 순서를 따른다.
    const next = findNext();
    if (next) togglePlay(next, playbackQueue);
  }, [findNext, togglePlay, playbackQueue]);

  const seekTo = useCallback((value: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = isGuestRef.current ? Math.min(value, GUEST_PREVIEW_SECONDS) : value;
    const safe = Number.isFinite(target) ? Math.max(0, target) : 0;
    try {
      audio.currentTime = safe;
    } catch {
      /* noop */
    }
    lastTimeRef.current = safe;
    setCurrentTime(safe);
    if (isGuestRef.current && safe < GUEST_PREVIEW_SECONDS - 0.05) setPreviewEnded(false);
  }, []);

  // 로그인으로 회원이 되면, 재생 중이던 비회원 미리듣기 스트림을 같은 위치에서 완곡 URL 로 바꿔 준다.
  useEffect(() => {
    const cur = currentRef.current;
    if (!cur || !cur.audioUrl || !cur.audioUrl.startsWith("/api/chart/preview/")) return;
    const fresh =
      items.find((t) => t.songId === cur.songId) ?? artistData?.items.find((t) => t.songId === cur.songId);
    if (!fresh?.audioUrl || fresh.audioUrl.startsWith("/api/chart/preview/")) return;
    const audio = audioRef.current;
    const wasPlaying = audio ? !audio.paused : false;
    const resumeAt = audio?.currentTime ?? 0;
    currentRef.current = fresh;
    setCurrent(fresh);
    setPreviewEnded(false);
    if (!audio) return;
    audio.src = fresh.audioUrl;
    audio.load();
    const restore = () => {
      try {
        audio.currentTime = resumeAt;
      } catch {
        /* noop */
      }
      if (wasPlaying) void audio.play().catch(() => undefined);
    };
    audio.addEventListener("loadedmetadata", restore, { once: true });
  }, [items, artistData]);

  // 언마운트 시 재생 정지
  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const totalDur =
    duration > 0 ? duration : isGuest ? GUEST_PREVIEW_SECONDS : (current?.durationSec ?? 0);
  const maxSeek = isGuest ? Math.min(totalDur, GUEST_PREVIEW_SECONDS) : totalDur;
  const sliderMax = Math.max(0.1, maxSeek);
  const sliderValue = Math.min(Math.max(0, currentTime), sliderMax);
  const isCurrent = (songId: string) => current?.songId === songId;
  const isPlayingSong = (songId: string) => isCurrent(songId) && playing;

  return (
    <div className={`flex flex-col gap-3 ${current ? "pb-[190px] lg:pb-[150px]" : ""}`}>
      <Card>
        <SectionTitle
          title="📊 공정차트"
          right={demo ? "체험 데이터" : `유효 재생 + 완주율 + 블라인드 반영 · ${items.length}곡`}
        />
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={`seg-tab ${scope === "public" ? "active" : ""}`} onClick={() => setScope("public")}>
            📊 일반 대중 차트 (50·30)
          </button>
          <button type="button" className={`seg-tab ${scope === "expert" ? "active" : ""}`} onClick={() => setScope("expert")}>
            🏆 전문가 차트 (30·20)
          </button>
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-bold ${
                period === p.id ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
              onClick={() => setPeriod(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="mt-1.5 flex flex-wrap gap-1">
          <button
            type="button"
            className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
              genre === "all" ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
            }`}
            onClick={() => setGenre("all")}
          >
            전체
          </button>
          {GENRES.map((g) => (
            <button
              key={g}
              type="button"
              className={`rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
                genre === g ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
              }`}
              onClick={() => setGenre(g)}
            >
              {g}
            </button>
          ))}
        </div>

        <p className="mt-2 text-[0.72rem] leading-relaxed text-muted">
          {scope === "public"
            ? "유효 재생 + 완주율 + 블라인드 평가단 점수가 반영된 일반 차트(전체 TOP 50 · 장르별 TOP 30)입니다."
            : "3차 전문가 심사를 통과한 곡만 오르는 전문가 차트(통합 TOP 30 · 장르별 TOP 20)입니다."}
        </p>
        <p className="mt-1 text-[0.7rem] leading-relaxed text-muted" data-chart-ranking-notice>
          ℹ️ {RANKING_DISCLAIMER}
        </p>
      </Card>

      <Card>
        {/* 매장 영업용 BGM 무단 이용 금지 고지 + 무료 재생기 안내 */}
        <div
          className="mb-2 rounded-[10px] border px-3 py-2 text-[0.72rem] leading-relaxed"
          style={{
            borderColor: "color-mix(in srgb, var(--gold) 45%, transparent)",
            background: "color-mix(in srgb, var(--gold) 10%, transparent)",
          }}
          data-store-notice
        >
          <p className="font-bold">🔊 {STORE_BGM_NOTICE}</p>
          <p className="mt-1 text-muted" data-chart-notice>
            {"▶ 바로 듣기 — "}
            {CHART_NOTICE}
            <span className="block">
              {isGuest
                ? "비회원은 곡당 60초 미리듣기만 제공되며 60초 후 자동 정지합니다(자동 다음 곡 없음)."
                : "로그인 회원은 완곡을 들을 수 있고, 30초 이상 청취한 곡은 유효 재생으로 1일 1회 반영됩니다."}
            </span>
          </p>
        </div>

        {loading ? (
          <div className="py-6">
            <Spinner label="차트를 불러오는 중" />
          </div>
        ) : error ? (
          <p className="py-4 text-[0.82rem] text-muted">{error}</p>
        ) : items.length === 0 ? (
          <Empty>이 조건의 차트 곡이 아직 없습니다.</Empty>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item) => (
              <div
                key={item.songId}
                data-chart-row={item.songId}
                className={`flex items-center gap-2 rounded-[10px] border bg-surface2 px-2.5 py-2 ${
                  isCurrent(item.songId)
                    ? "border-primary ring-1 ring-primary"
                    : item.isMine
                      ? "border-primary"
                      : "border-line"
                }`}
              >
                <b
                  className={`w-7 shrink-0 text-center font-mono text-[0.9rem] ${
                    item.rank <= 3 ? "text-gold" : item.rank <= 10 ? "text-primary" : "text-muted"
                  }`}
                >
                  {item.rank}
                </b>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-[0.84rem] font-bold">{item.title}</span>
                    <Tag tone={item.grade === "PREMIUM" ? "prem" : item.grade === "BGM" ? "bgm" : "sel"}>
                      {item.grade === "PREMIUM" ? "PREMIUM" : item.grade === "BGM" ? "매장BGM" : "SELECTED"}
                    </Tag>
                    {item.genreRank !== null ? (
                      <Tag tone="rank">
                        {item.genre} {item.genreRank}위
                      </Tag>
                    ) : null}
                    {item.isMine ? <Tag tone="mine">내 곡</Tag> : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.7rem] text-muted">
                    <button
                      type="button"
                      data-artist-link={item.songId}
                      aria-label={`🎤 ${item.artist} 전체 곡 보기`}
                      title={`${item.artist}의 공개 곡 전부 보기`}
                      className={`inline-flex min-h-[30px] max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[0.72rem] font-bold text-primary transition active:scale-95 ${
                        item.artistKey
                          ? "border-primary/40 bg-primary-soft hover:border-primary"
                          : "cursor-not-allowed opacity-50"
                      }`}
                      onClick={() => openArtist(item)}
                      disabled={!item.artistKey}
                    >
                      <span className="truncate">🎤 {item.artist}</span>
                      <span aria-hidden className="text-[0.64rem] opacity-70">
                        ›
                      </span>
                    </button>
                    <span>{item.genre}</span>
                    <span>▶ {item.playCount.toLocaleString()}</span>
                    {item.completeRate !== null ? <span>완주 {item.completeRate}%</span> : null}
                    <span className="font-mono">
                      AI {item.aiScore ?? "-"} · 블라인드 {item.blindScore ?? "-"} · 전문가 {item.expertScore ?? "-"}
                    </span>
                  </div>
                </div>
                {item.audioUrl ? (
                  <button
                    type="button"
                    data-listen={item.songId}
                    aria-label={`${item.title} ${isPlayingSong(item.songId) ? "정지" : "듣기"}`}
                    className={`btn-sub shrink-0 whitespace-nowrap px-2.5 py-1 text-[0.72rem] ${
                      isPlayingSong(item.songId) ? "!border-primary !bg-primary-soft !text-primary" : ""
                    }`}
                    onClick={() => togglePlay(item)}
                  >
                    {isPlayingSong(item.songId) ? "⏸ 정지" : "▶ 듣기"}
                  </button>
                ) : null}
                <span className="hidden font-mono text-[0.76rem] font-bold text-primary sm:inline">
                  {item.chartScore.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        )}

        {scope === "public" && !loading && items.length > 0 ? (
          <button type="button" className="btn-sub mt-2 w-full" onClick={() => setExpanded((v) => !v)}>
            {expanded ? "▲ TOP 50만 보기" : "📜 전체 업로드 순위 더보기 (51 ~ 300위)"}
          </button>
        ) : null}
      </Card>

      {artistSel ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${artistSel.name} 전체 곡`}
          data-artist-modal
          onClick={(e) => {
            if (e.target === e.currentTarget) closeArtist();
          }}
        >
          <div className="card flex max-h-[86dvh] w-full max-w-[440px] flex-col overflow-hidden">
            <div className="shrink-0">
              <ModalNav onBack={closeArtist} />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <b className="block truncate text-[1.02rem]">🎤 {artistSel.name}</b>
                  <p className="mt-0.5 text-[0.74rem] font-bold text-primary" data-artist-total>
                    {artistLoading
                      ? "전체 곡 불러오는 중…"
                      : artistData
                        ? `차트 전체 · 장르 무관 · 총 ${artistData.total}곡`
                        : "차트 전체 · 장르 무관"}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-sub shrink-0 px-2 py-0.5 text-[0.72rem]"
                  aria-label="곡 목록 닫기"
                  onClick={closeArtist}
                >
                  ✕
                </button>
              </div>
              {artistData && artistData.total > 0 ? (
                <p className="mt-0.5 text-[0.7rem] text-muted" data-artist-summary>
                  ▶ 총 재생수 {artistData.summary.playTotal.toLocaleString()}회
                  {artistData.summary.topGenre ? ` · 대표 장르 ${artistData.summary.topGenre}` : ""}
                  {artistData.summary.genreCount > 1 ? ` · ${artistData.summary.genreCount}개 장르` : ""}
                </p>
              ) : null}
              {artistData && canSortArtistByDate(artistData.items) ? (
                <div className="mt-2 flex gap-1" role="group" aria-label="곡 정렬">
                  <button
                    type="button"
                    data-artist-sort="rank"
                    aria-pressed={artistSort === "rank"}
                    className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                      artistSort === "rank" ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                    }`}
                    onClick={() => setArtistSort("rank")}
                  >
                    🏆 순위순
                  </button>
                  <button
                    type="button"
                    data-artist-sort="recent"
                    aria-pressed={artistSort === "recent"}
                    className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${
                      artistSort === "recent" ? "border-primary bg-primary-soft text-primary" : "border-line text-muted"
                    }`}
                    onClick={() => setArtistSort("recent")}
                  >
                    🕒 최신순
                  </button>
                </div>
              ) : null}
            </div>

            <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5" data-artist-list>
              {artistLoading ? (
                <div className="py-6">
                  <Spinner label="전체 곡을 불러오는 중" />
                </div>
              ) : artistError ? (
                <div className="flex flex-col items-center gap-2 py-6 text-center" data-artist-error>
                  <p className="text-[0.78rem] text-muted">{artistError}</p>
                  <button
                    type="button"
                    className="btn-sub px-3 py-1 text-[0.74rem]"
                    data-artist-retry
                    onClick={() => setArtistRetry((n) => n + 1)}
                  >
                    🔄 다시 시도
                  </button>
                </div>
              ) : artistSongs.length === 0 ? (
                <Empty>이 아티스트의 공개된 차트 곡이 없습니다.</Empty>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {artistSongs.map((item) => {
                    const genreRankText = artistGenreRankLabel(item);
                    return (
                      <div
                        key={item.songId}
                        data-artist-song={item.songId}
                        className={`flex items-center gap-2 rounded-[10px] border bg-surface2 px-2.5 py-2 ${
                          isCurrent(item.songId)
                            ? "border-primary ring-1 ring-primary"
                            : item.isMine
                              ? "border-primary"
                              : "border-line"
                        }`}
                      >
                        <div className="w-9 shrink-0 text-center">
                          {item.rank > 0 ? (
                            <>
                              <b
                                className={`block font-mono text-[0.9rem] leading-none ${
                                  item.rank <= 3 ? "text-gold" : item.rank <= 10 ? "text-primary" : "text-muted"
                                }`}
                              >
                                {item.overallRank ?? item.rank}
                              </b>
                              <span className="mt-0.5 block text-[0.56rem] leading-none text-muted">전체</span>
                            </>
                          ) : (
                            <span className="text-[0.62rem] font-bold leading-tight text-muted">차트 밖</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-[0.82rem] font-bold leading-snug">{item.title}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <Tag tone={item.grade === "PREMIUM" ? "prem" : item.grade === "BGM" ? "bgm" : "sel"}>
                              {item.grade === "PREMIUM" ? "PREMIUM" : item.grade === "BGM" ? "매장BGM" : "SELECTED"}
                            </Tag>
                            <Tag tone={item.rank > 0 ? "rank" : "off"}>{artistRankLabel(item)}</Tag>
                            {genreRankText ? <Tag>{genreRankText}</Tag> : <Tag>{item.genre}</Tag>}
                            {item.isMine ? <Tag tone="mine">내 곡</Tag> : null}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.68rem] text-muted">
                            <span>▶ {item.playCount.toLocaleString()}</span>
                            <span className="font-mono">{item.chartScore.toFixed(1)}점</span>
                            {item.artist !== artistSel.name ? <span>🎤 {item.artist}</span> : null}
                            {artistDateLabel(item.createdAt) ? (
                              <span className="font-mono">{artistDateLabel(item.createdAt)}</span>
                            ) : null}
                          </div>
                        </div>
                        {item.audioUrl ? (
                          <button
                            type="button"
                            data-listen-modal={item.songId}
                            aria-label={`${item.title} ${isPlayingSong(item.songId) ? "정지" : "듣기"}`}
                            className={`btn-sub min-h-[30px] shrink-0 whitespace-nowrap px-2.5 py-1 text-[0.72rem] ${
                              isPlayingSong(item.songId) ? "!border-primary !bg-primary-soft !text-primary" : ""
                            }`}
                            onClick={() => togglePlay(item, artistSongs)}
                          >
                            {isPlayingSong(item.songId) ? "⏸ 정지" : "▶ 듣기"}
                          </button>
                        ) : item.youtubeUrl ? (
                          <a
                            className="btn-sub min-h-[30px] shrink-0 whitespace-nowrap px-2.5 py-1 text-[0.72rem]"
                            href={item.youtubeUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            ▶ 유튜브
                          </a>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* 미니 오디오 플레이어 바 — 화면 하단 고정 */}
      {current ? (
        <div className="chart-mini-player" data-chart-player role="region" aria-label="차트 미니 플레이어">
          <div className="mx-auto flex max-w-shell flex-col gap-1.5 px-3 py-2">
            <div className="flex items-center gap-2">
              <b className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-soft font-mono text-[0.76rem] text-primary">
                {current.rank}
              </b>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[0.82rem] font-bold" data-player-title>
                    {current.title}
                  </span>
                  <span className="shrink-0 text-[0.68rem] text-muted">🎤 {current.artist}</span>
                </div>
                <div className="truncate text-[0.66rem] text-muted" data-player-mode>
                  {isGuest
                    ? `비회원 60초 미리듣기${previewEnded ? " · 종료" : playing ? " · 재생 중" : " · 일시정지"}`
                    : countedNote ?? (playing ? "회원 완곡 감상 · 유효 재생 집계 중" : "회원 완곡 감상 · 일시정지")}
                </div>
              </div>
              <button
                type="button"
                data-player-toggle
                aria-label={playing ? "일시정지" : "재생"}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[0.95rem] text-white"
                style={{ background: "var(--grad-primary)" }}
                onClick={() => togglePlay(current)}
              >
                {playing ? "⏸" : "▶"}
              </button>
              {!isGuest && nextTrack ? (
                <button
                  type="button"
                  data-player-next
                  aria-label="다음 곡"
                  className="btn-sub h-8 shrink-0 px-2 py-0 text-[0.72rem]"
                  onClick={() => togglePlay(nextTrack, playbackQueue)}
                >
                  ⏭ 다음 곡
                </button>
              ) : null}
              <button
                type="button"
                data-player-close
                aria-label="플레이어 닫기"
                className="btn-sub h-8 shrink-0 px-2 py-0 text-[0.72rem]"
                onClick={closePlayer}
              >
                ✕
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-9 shrink-0 text-right font-mono text-[0.66rem] text-muted" data-player-time>
                {clock(currentTime)}
              </span>
              <input
                type="range"
                data-player-seek
                aria-label="재생 위치"
                className="h-1.5 min-w-0 flex-1"
                style={{ accentColor: "var(--primary)" }}
                min={0}
                max={sliderMax}
                step={0.1}
                value={sliderValue}
                onChange={(e) => seekTo(Number(e.target.value))}
              />
              <span className="w-9 shrink-0 font-mono text-[0.66rem] text-muted" data-player-duration>
                {clock(maxSeek)}
              </span>
            </div>

            {previewEnded && isGuest ? (
              <div
                className="flex flex-wrap items-center justify-between gap-1.5 rounded-[9px] border px-2.5 py-1.5 text-[0.72rem] font-semibold"
                style={{
                  borderColor: "color-mix(in srgb, var(--gold) 50%, transparent)",
                  background: "color-mix(in srgb, var(--gold) 12%, transparent)",
                }}
                data-guest-limit
                role="status"
              >
                <span>⏱ {GUEST_LIMIT_NOTICE}</span>
                <button
                  type="button"
                  data-player-login
                  className="btn shrink-0"
                  style={{ padding: "7px 14px", fontSize: "0.76rem", borderRadius: 10, boxShadow: "none" }}
                  onClick={openLogin}
                >
                  로그인
                </button>
              </div>
            ) : null}

            {playerError ? (
              <div className="text-[0.7rem] font-semibold text-red-500" data-player-error>
                {playerError}
              </div>
            ) : null}

            {isGuest && !previewEnded ? (
              <div className="text-[0.64rem] leading-snug text-muted" data-player-guest-hint>
                비회원은 곡당 60초까지 미리듣기만 제공됩니다 (자동 다음 곡 없음) · 로그인하면 완곡 감상
              </div>
            ) : null}

            <div className="text-[0.62rem] leading-snug text-muted" data-player-store-notice>
              🔊 {STORE_BGM_NOTICE}
            </div>
          </div>
        </div>
      ) : null}

      {/* 실제 재생을 담당하는 단일 <audio> — 화면에는 보이지 않는다 */}
      <audio
        ref={audioRef}
        data-chart-audio
        preload="metadata"
        className="hidden"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          const d = Number.isFinite(audio.duration) ? audio.duration : 0;
          setDuration(isGuestRef.current ? Math.min(d, GUEST_PREVIEW_SECONDS) : d);
        }}
        onDurationChange={() => {
          const audio = audioRef.current;
          if (!audio) return;
          const d = Number.isFinite(audio.duration) ? audio.duration : 0;
          setDuration(isGuestRef.current ? Math.min(d, GUEST_PREVIEW_SECONDS) : d);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={handleEnded}
        onError={() => {
          if (!currentRef.current) return;
          setPlaying(false);
          setPlayerError("음원을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }}
      />
    </div>
  );
}
