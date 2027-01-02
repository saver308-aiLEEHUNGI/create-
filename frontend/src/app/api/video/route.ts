/**
 * /api/video — 완곡 가사 영상 (3~6분 · 180~360초 · 16:9 1920×1080 · 한·영 2줄 자막)
 *   GET  : 남은 횟수(quota) + 내 최근 완곡 영상 작업 20건(다운로드 링크 포함) + 유튜브 연결 상태
 *          ?song=곡ID 를 주면 그 곡의 작업만
 *   POST : 새 완곡 영상 작업 접수 — 경로 ① 자동 생성 · ② 본인 배경영상+음원·가사 · ③ 완성본 MP4 그대로
 *          횟수 차감은 서버 RPC video_reserve 로만 한다.
 *          [임시 정책 · 2026-12-27] 유튜브 업로드가 열리기 전까지 경로 ③ 완성본 등록은 월 제작 횟수에서 제외한다
 *          (video_reserve 가 p_path='complete' 일 때 월 한도 검사·차감을 건너뛴다. 하루 한도·동시 1건·
 *           500MB 상한·MP4/해상도/오디오 검사는 그대로). 스위치: VIDEO_COMPLETE_MONTHLY_EXEMPT.
 * 로그인 확인은 Authorization: Bearer(검증된 Supabase 사용자)만 믿는다.
 */
import { latestStudioMaster } from "@/lib/studio-master";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getOwnedSong, getUserId } from "@/lib/video/video-adapter";
import {
  FONTS,
  MAX_COVER_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  YOUTUBE_DAILY_CAP,
  db,
  downloadDisposition,
  headVideo,
  presignGetVideo,
  presignPutVideo,
  siteUrl,
  startVideoProbe,
  startVideoRender,
  videoKeys,
  verifyUploadToken,
} from "@/lib/video/video-server";
import { buildLyricSchedule, extOf, type LyricLine, type SyncMode } from "@/lib/video/video-lyrics";
import { DEFAULT_BG, isVideoBackground, normalizeLeadSec } from "@/lib/video/video-backgrounds";
import { VIDEO_AUTO_MAX_SEC, countsTowardMonthlyQuota, validateVideoDuration } from "@/lib/video/video-limits";
import { quotaDayStartIso, youtubeConfig } from "@/lib/video/youtube-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface VideoQuota {
  plan: string;
  label: string;
  admin: boolean;
  unlimited: boolean;
  limit: number | null;
  used: number;
  left: number | null;
  hard_cap: number | null;
  daily_limit: number | null;
  daily_used: number;
  daily_left: number | null;
  running: number;
  watermark: boolean;
  youtube_allowed: boolean;
  whisper_allowed: boolean;
  price_krw: number;
  resets_at: string | null;
}

interface JobRow {
  id: string;
  song_id: string;
  title: string;
  artist: string;
  path: "auto" | "bg_video" | "complete";
  options: { bg?: string; font?: string; watermark?: boolean; lead_sec?: number; show_next_line?: boolean } | null;
  sync: { mode?: SyncMode; lines?: LyricLine[] } | null;
  status: "queued" | "done" | "failed";
  error_code: string | null;
  charged: boolean;
  result: {
    mp4_key?: string | null;
    thumb_key?: string | null;
    bytes?: number | null;
    width?: number | null;
    height?: number | null;
    duration_sec?: number | null;
    seconds?: number | null;
    probe?: boolean;
    bg_id?: string | null;
    sync_source?: string | null;
    lead_sec?: number | null;
    show_next_line?: boolean | null;
    auto_lyrics?: Array<{ t: number; text: string }> | null;
  } | null;
  created_at: string;
  finished_at: string | null;
  expires_at: string | null;
}

export async function GET(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const s = db();
  const song = new URL(req.url).searchParams.get("song");
  // 끝나지 않은 채 30분이 지난 작업을 먼저 정리한다 — 화면이 '만드는 중'에 갇히지 않게
  const swept = await s.rpc("video_sweep", { p_user: user });
  if (swept.error) console.error("[api/video] sweep", swept.error.message);

  let list = s
    .from("video_jobs")
    .select("id,song_id,title,artist,path,options,sync,status,error_code,charged,result,created_at,finished_at,expires_at")
    .eq("user_id", user);
  if (song) list = list.eq("song_id", song);

  const [q, j, run, conn, gToday] = await Promise.all([
    s.rpc("video_quota", { p_user: user }),
    list.order("created_at", { ascending: false }).limit(20),
    s.from("video_jobs").select("id").eq("user_id", user).eq("status", "queued").limit(1),
    s.from("youtube_connections").select("status,connected_at,updated_at").eq("user_id", user).maybeSingle(),
    s
      .from("youtube_upload_usage")
      .select("upload_id", { count: "exact", head: true })
      .gte("created_at", quotaDayStartIso()),
  ]);
  if (q.error || j.error || run.error) {
    console.error("[api/video] GET", q.error?.message, j.error?.message, run.error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }

  const rows = (j.data ?? []) as unknown as JobRow[];
  const ids = rows.map((r) => r.id);
  const uploadsByJob = new Map<string, Array<Record<string, unknown>>>();
  if (ids.length) {
    const u = await s
      .from("youtube_uploads")
      .select("id,job_id,video_id,privacy_status,title,status,error_code,created_at,finished_at")
      .eq("user_id", user)
      .in("job_id", ids)
      .order("created_at", { ascending: false });
    if (!u.error) {
      for (const row of (u.data ?? []) as Array<{ job_id: string } & Record<string, unknown>>) {
        const arr = uploadsByJob.get(row.job_id) ?? [];
        arr.push(row);
        uploadsByJob.set(row.job_id, arr);
      }
    }
  }

  /* 🎼 악보로 이어 줄 수 있는 '영상에서 맞춘 싱크' 줄 시각 — 엔진이 사람이 적은 시각을 그대로 쓴 영상(lrc·manual)만.
     even 은 자동 정렬이 실패해 곡 길이를 줄 수로 똑같이 나눈 값이라 노래와 맞지 않는다.
     align·energy 는 엔진이 안에서 다시 맞춘 시각이라 저장된 줄 시각과 달라 넘기지 않는다(잘못된 시각을 악보에 힌트로 주지 않게).
     목록이 크지 않게 가장 최근 믿을 수 있는 완성 영상 1건에만 싣는다. */
  const trustedSyncRow = rows.find((row) => {
    const src = row.result?.sync_source;
    return (
      row.status === "done" &&
      Boolean(row.result?.mp4_key) &&
      (src === "lrc" || src === "manual") &&
      Array.isArray(row.sync?.lines) &&
      row.sync!.lines!.length > 0
    );
  });
  const syncLinesOf = (row: JobRow) =>
    trustedSyncRow && row.id === trustedSyncRow.id
      ? trustedSyncRow.sync!.lines!.slice(0, 120).map((l) => ({ t: Number(l.t), end: Number(l.end), text: String(l.text ?? "") }))
      : null;

  const jobs = await Promise.all(
    rows.map(async (row) => {
      const res = row.result ?? null;
      const done = row.status === "done" && Boolean(res?.mp4_key);
      const downloadUrl = done && res?.mp4_key
        ? await presignGetVideo(res.mp4_key, 3600, {
            disposition: downloadDisposition(row.title),
            contentType: "video/mp4",
            cacheControl: "no-store",
          }).catch(() => null)
        : null;
      const thumbUrl = done && res?.thumb_key
        ? await presignGetVideo(res.thumb_key, 3600, { contentType: "image/jpeg" }).catch(() => null)
        : null;
      return {
        id: row.id,
        song_id: row.song_id,
        title: row.title,
        artist: row.artist,
        path: row.path,
        status: row.status,
        error_code: row.error_code,
        charged: row.charged,
        options: row.options ?? {},
        sync_mode: row.sync?.mode ?? null,
        lines: Array.isArray(row.sync?.lines) ? row.sync!.lines!.length : 0,
        english_lines: Array.isArray(row.sync?.lines) ? row.sync!.lines!.filter((l) => l.text_en).length : 0,
        sync_lines: syncLinesOf(row),
        created_at: row.created_at,
        finished_at: row.finished_at,
        expires_at: row.expires_at,
        result: done
          ? {
              width: res?.width ?? null,
              height: res?.height ?? null,
              duration_sec: res?.duration_sec ?? null,
              bytes: res?.bytes ?? null,
              seconds: res?.seconds ?? null,
              probe: Boolean(res?.probe),
              watermark: Boolean(row.options?.watermark),
              bg_id: res?.bg_id ?? (row.options?.bg && isVideoBackground(String(row.options.bg)) ? row.options.bg : null),
              lead_sec: res?.lead_sec ?? row.options?.lead_sec ?? null,
              show_next_line: res?.show_next_line ?? row.options?.show_next_line ?? null,
              sync_source: res?.sync_source ?? null,
              auto_lyrics: Array.isArray(res?.auto_lyrics) ? res!.auto_lyrics : null,
            }
          : null,
        download_url: downloadUrl,
        thumb_url: thumbUrl,
        youtube_uploads: uploadsByJob.get(row.id) ?? [],
      };
    }),
  );

  // 이 곡을 스튜디오에서 다듬은 완성본이 있으면 알려 준다 — 화면이 믹싱본/원본을 고르게 한다
  const master = song ? await latestStudioMaster(s, user, song).catch((e) => {
    console.error("[api/video] master", (e as Error).message);
    return null;
  }) : null;

  const yt = youtubeConfig();
  return NextResponse.json({
    studio_master: master ? { finished_at: master.finishedAt, key_shift: master.keyShift } : null,
    quota: q.data,
    jobs,
    running: (run.data ?? []).length > 0,
    youtube: {
      configured: yt.configured,
      missing: yt.missing,
      expected_redirect_uri: yt.expectedRedirectUri,
      connected: conn.data?.status === "connected",
      status: conn.data?.status ?? null,
      connected_at: conn.data?.connected_at ?? null,
      daily_cap: YOUTUBE_DAILY_CAP,
      daily_used_today: gToday.count ?? 0,
    },
  });
}

export async function POST(req: Request) {
  const user = await getUserId(req);
  if (!user) return NextResponse.json({ code: "login" }, { status: 401 });
  const raw = await req.text().catch(() => "");
  if (raw.length > 60_000) return NextResponse.json({ code: "too_big_request" }, { status: 413 });
  let b: Record<string, unknown> | null = null;
  try {
    b = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    b = null;
  }
  if (!b || typeof b.songId !== "string") return NextResponse.json({ code: "bad_request" }, { status: 400 });
  /* 권리 확인 동의(영상 만들기 동의)가 없으면 곡 소유 확인·한도 조회 전에 거절한다 — 동의 없이 영상 작업이 만들어지지 않게 */
  if (b.consent !== true) return NextResponse.json({ code: "consent_required", message: "권리 확인 동의란에 체크해 주세요." }, { status: 422 });

  const song = await getOwnedSong(user, b.songId);
  if (!song) return NextResponse.json({ code: "not_found" }, { status: 404 });

  const path: "auto" | "bg_video" | "complete" = b.path === "bg_video" || b.path === "complete" ? b.path : "auto";
  const duration = Number(song.duration_sec ?? 0);
  // ①·②는 3~6분(180~360초) 곡만 접수 — 180초 미만은 숏폼 MV 메이커 안내, 360초 초과는 거절
  // ③ 완성본(complete)은 길이 제한 없음(500MB 이하) — 길이 검사를 하지 않는다
  if (path !== "complete") {
    const durCheck = validateVideoDuration(path, duration);
    if (!durCheck.ok) return NextResponse.json({ code: durCheck.code }, { status: 422 });
  }

  // 음원 고르기 — 믹싱본(최근 스튜디오 완성본) 또는 처음 올린 원본. 믹싱본을 골랐는데 없으면 원본으로 몰래 바꾸지 않고 알린다.
  let audioKey = song.wav_key;
  if (b.audioSource === "master" && path !== "complete") {
    const master = await latestStudioMaster(db(), user, song.id).catch(() => null);
    const head = master ? await headVideo(master.key).catch(() => null) : null;
    if (!master || !head?.exists) return NextResponse.json({ code: "no_master" }, { status: 409 });
    audioKey = master.key;
  }

  const syncMode = b.syncMode === "lrc" || b.syncMode === "manual" || b.syncMode === "even" ? (b.syncMode as SyncMode) : null;
  const sched = buildLyricSchedule({
    lyrics: String(b.lyrics ?? ""),
    lyricsEn: String(b.lyricsEn ?? ""),
    // ③ 완성본은 자막을 새기지 않는다(가사는 유튜브 설명용) — 곡 길이·줄별 시간 때문에 거절하지 않는다
    times: path !== "complete" && Array.isArray(b.times) ? (b.times as Array<number | null>) : null,
    mode: path === "complete" ? null : syncMode,
    duration: path === "complete" ? Math.max(duration, VIDEO_AUTO_MAX_SEC) : duration,
  });
  // 가사 글자 수 초과는 곡 길이 초과(too_long)와 다른 코드로 알린다
  if (!sched.ok) return NextResponse.json({ code: sched.code === "too_long" ? "lyrics_too_long" : sched.code }, { status: 400 });

  const o = (b.options ?? {}) as Record<string, unknown>;
  const bgOpt = typeof o.bg === "string" ? o.bg : "";
  const fontOpt = typeof o.font === "string" ? o.font : "";
  // 연주곡 / 가사 없음으로 확인한 곡 — 가사가 비어 있어도 서버가 AI 받아쓰기(ASR)를 자동 실행하지 않는다(클로드 1차 필수 2)
  const noVocalFlag = b.noVocal === true && sched.lines.length === 0;
  const options = {
    bg: path === "bg_video" ? "video" : bgOpt === "cover" ? "cover" : isVideoBackground(bgOpt) ? bgOpt : DEFAULT_BG,
    font: (FONTS as readonly string[]).includes(fontOpt) ? fontOpt : "pretendard",
    preset: "medium",
    watermark: false,
    // 선행 표시(초) · 다음 줄 미리보기 — 기본 0.5초·켜짐
    lead_sec: normalizeLeadSec(o.lead_sec),
    show_next_line: o.show_next_line !== false,
    ...(noVocalFlag ? { no_vocal: true } : {}),
  };
  const title = (typeof b.title === "string" && b.title.trim() ? b.title.trim() : song.title).slice(0, 120);
  const artist = (song.artist || "").slice(0, 120);

  // 한도·워터마크를 먼저 읽는다 (관리자는 unlimited · watermark=false)
  const qPre = await db().rpc("video_quota", { p_user: user });
  if (qPre.error || !qPre.data) {
    console.error("[api/video] quota", qPre.error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const q = qPre.data as VideoQuota;
  options.watermark = path !== "complete" && Boolean(q.watermark); // 완성본(③)에는 워터마크를 새기지 않으므로 표시도 하지 않는다

  // 경로 ②③ 원본 영상 키·토큰 검증 (내가 발급받은 업로드 자리인지)
  let sourceKey: string | null = null;
  if (path === "bg_video" || path === "complete") {
    const key = typeof b.sourceKey === "string" ? b.sourceKey : "";
    if (!key.startsWith("videos/uploads/") || !verifyUploadToken(String(b.uploadToken ?? ""), key, user)) {
      return NextResponse.json({ code: "bad_source" }, { status: 400 });
    }
    const h = await headVideo(key);
    if (!h.exists || !h.size) return NextResponse.json({ code: "bad_source" }, { status: 400 });
    if (h.size > MAX_VIDEO_UPLOAD_BYTES) return NextResponse.json({ code: "too_big" }, { status: 413 });
    const ext = extOf(key);
    if (path === "complete" && !["mp4", "m4v", "mov"].includes(ext)) return NextResponse.json({ code: "bad_source" }, { status: 400 });
    if (path === "bg_video" && !["mp4", "m4v", "mov", "webm"].includes(ext)) return NextResponse.json({ code: "bad_source" }, { status: 400 });
    sourceKey = key;
  }

  // 경로 ① 커버 이미지(선택) 키 검증
  let coverKey: string | null = null;
  if (path === "auto" && options.bg === "cover") {
    const key = typeof b.coverKey === "string" ? b.coverKey : "";
    if (!key.startsWith("videos/uploads/") || !verifyUploadToken(String(b.coverToken ?? ""), key, user)) {
      return NextResponse.json({ code: "bad_cover" }, { status: 400 });
    }
    const hc = await headVideo(key);
    if (!hc.exists || !hc.size) return NextResponse.json({ code: "bad_cover" }, { status: 400 });
    if (hc.size > MAX_COVER_UPLOAD_BYTES) return NextResponse.json({ code: "too_big" }, { status: 413 });
    coverKey = key;
  }

  // 같은 곡 + 같은 사양 → 24시간 안에 만든 결과를 다시 쓴다 (원가 0 · 횟수 미차감)
  const specHash =
    path === "complete"
      ? null
      : createHash("sha256")
          .update(
            JSON.stringify({
              v: 3,
              song: song.id,
              wav: audioKey,
              dur: duration,
              path,
              bg: options.bg,
              font: options.font,
              watermark: options.watermark,
              lead_sec: options.lead_sec,
              show_next_line: options.show_next_line,
              // 연주곡일 때만 넣는다 — 일반 영상의 기존 재사용 기준값(specHash)은 그대로 유지된다
              ...(noVocalFlag ? { no_vocal: true } : {}),
              lines: sched.lines,
              sourceKey,
              coverKey,
            }),
          )
          .digest("hex");

  const lyricsText = (sched.lines.length ? sched.lines.map((l) => l.text).join("\n") : String(b.lyrics ?? "")).slice(0, 12000);
  const lyricsEnText = (sched.lines.length ? sched.lines.map((l) => l.text_en).filter(Boolean).join("\n") : String(b.lyricsEn ?? "")).slice(0, 12000);

  const { data: r, error } = await db().rpc("video_reserve", {
    p_user: user,
    p_song: song.id,
    p_title: title,
    p_artist: artist,
    p_lyrics: lyricsText,
    p_lyrics_en: lyricsEnText,
    p_sync: { mode: sched.mode, lines: sched.lines },
    p_options: options,
    p_path: path,
    p_source_key: sourceKey,
    p_spec_hash: specHash,
    p_consent: b.consent === true,
  });
  if (error || !r) {
    console.error("[api/video] reserve", error?.message);
    return NextResponse.json({ code: "server" }, { status: 500 });
  }
  const res = r as { ok: boolean; code?: string; job_id?: string; charged?: boolean; reuse?: boolean; quota?: VideoQuota };
  if (!res.ok) {
    const status = res.code === "no_quota" ? 402 : res.code === "too_many" ? 429 : res.code === "bad_request" ? 400 : 409;
    return NextResponse.json(res, { status });
  }
  if (res.reuse) return NextResponse.json(res);
  // 이 작업이 이번 달 제작 횟수에 세어지는지 — ③ 완성본은 임시로 세지 않는다(false)
  const monthlyCounted = countsTowardMonthlyQuota(path) && Boolean(q.unlimited) === false;
  const jobId = res.job_id as string;
  const keys = videoKeys(jobId);

  try {
    if (path === "complete") {
      // 경로 ③: 렌더 없이 가벼운 검증만 — Modal 이 ffprobe 후 서명 콜백
      await startVideoProbe({
        job_id: jobId,
        url: await presignGetVideo(sourceKey as string, 3600),
        thumb_url: await presignPutVideo(keys.thumbKey, "image/jpeg", 3600),
        result_keys: { mp4_key: sourceKey, thumb_key: keys.thumbKey },
        callback_url: `${siteUrl()}/api/video/callback`,
      });
    } else {
      const upload_urls = {
        mp4: await presignPutVideo(keys.mp4Key, "video/mp4", 3600),
        thumb: await presignPutVideo(keys.thumbKey, "image/jpeg", 3600),
      };
      await startVideoRender({
        job_id: jobId,
        title,
        duration_sec: duration,
        lines: sched.lines,
        lyrics: lyricsText,
        lyrics_en: lyricsEnText,
        // 자동 싱크 3단 사다리 — lrc/manual 은 적힌 시각 그대로, even 은 엔진이 노래에 맞춘다
        sync_mode: sched.mode,
        options,
        audio_url: await presignGetVideo(audioKey, 3600),
        ...(coverKey ? { cover_url: await presignGetVideo(coverKey, 3600) } : {}),
        ...(path === "bg_video" ? { bg_video_url: await presignGetVideo(sourceKey as string, 3600) } : {}),
        upload_urls,
        result_keys: { mp4_key: keys.mp4Key, thumb_key: keys.thumbKey },
        callback_url: `${siteUrl()}/api/video/callback`,
      });
    }
  } catch (e) {
    console.error("[api/video] start", (e as Error).message);
    // 렌더 서버로 넘기지 못했으면 실패로 되돌려 횟수를 돌려준다
    await db().rpc("video_finish", { p_job: jobId, p_ok: false, p_result: null, p_error: "server" });
    return NextResponse.json({ code: "server" }, { status: 502 });
  }
  return NextResponse.json({ ...res, monthly_counted: monthlyCounted });
}
