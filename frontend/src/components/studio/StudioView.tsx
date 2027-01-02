"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/SessionProvider";
import { QuotaBar, type QuotaValue } from "@/components/QuotaBar";
import { SongHub, WorkflowSteps } from "@/components/SongHub";
import { Alert, Card, Meter, SliderRow, Tag } from "@/components/ui";
import { FilePick, MasterPanel, QuickPanel, type QuickMutes } from "./ProPanels";
import { DropZone, ProcessingSteps, StepBar, StepHead, type StudioStep } from "./StudioParts";
import { SampleDemos } from "./SampleDemos";
import { AbEnvPlayer } from "./AbEnvPlayer";
import { SunoPromptHelper } from "./SunoPromptHelper";
import { apiFetch, ApiClientError, errorMessage, putToSignedUrl } from "@/lib/client-api";
import { collectSoundDirecting } from "@/lib/sound-directing";
import { ensureWavFile, MAX_UPLOAD_BYTES } from "@/lib/audio-wav";
import { studioEntitlement, planOf, FREE_BETA, isFreeBetaActive } from "@/lib/plans";
import type { SurveyState } from "@/lib/survey";
import { SurveyModal } from "@/components/SurveyModal";
import {
  DEFAULT_EQ_BANDS,
  DEFAULT_MULTIBAND,
  DEFAULT_QUICK_PRO,
  DEFAULT_STEMS,
  OUTPUT_MODES,
  defaultStudioRequest,
  keyShiftLabel,
  lufsLabel,
  outputModeInfo,
  type EqBandId,
  type QuickProParam,
  type StemName,
  type StemParam,
  type StudioRequest,
} from "@/lib/studio-params";
import { GENRES, type OutputMode, type Song, type StudioJob, type StudioMode } from "@/lib/types";

type ProTier = "quick" | "master";

/** 비로그인 안내 — 무료 오픈 베타 기간에는 월 5곡(FREE_BETA.monthlyUploads), 베타 후에는 무료 1곡 맛보기 */
function guestFreeMixMessage(): string {
  return isFreeBetaActive()
    ? `로그인하면 무료로 월 ${FREE_BETA.monthlyUploads}곡 믹싱·마스터링을 해 볼 수 있어요`
    : "로그인하면 무료로 1곡 믹싱·마스터링을 해 볼 수 있어요";
}

interface UploadResult {
  key: string;
  demo: boolean;
}

/** 원클릭 추천 프리셋 — 소비자 말 설명 */
const PRESET_ICON: Record<OutputMode, string> = {
  natural: "🌿",
  stream: "🎧",
  loud: "⚡",
  video: "📱",
  license: "🏢",
};

const PRESET_PLAIN: Record<OutputMode, string> = {
  natural: "원음의 여유와 생동감을 살려요. 발라드·CCM·어쿠스틱에 잘 어울려요.",
  stream: "유튜브·스포티파이 기준 음량. 어떤 곡에나 무난한 기본값이에요.",
  loud: "작은 스피커에서도 힘 있게 들려요. 댄스·록·트로트에 좋아요.",
  video: "유튜브·쇼츠·릴스에 맞춘 균형. 영상에 올릴 곡이면 이걸 고르세요.",
  license: "광고·매장·홍보영상에 어울리는 여유 있는 음량이에요.",
};

function presetName(label: string): string {
  return label.replace(/^\S+\s+/, "");
}

function fmtElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function fmtLufs(v: number | null | undefined): string {
  return typeof v === "number" ? v.toFixed(1) : "-";
}

export function StudioView() {
  const { user, demo, openLogin } = useSession();

  const [tab, setTab] = useState<"simple" | "pro">("simple");
  const [promptOpen, setPromptOpen] = useState(false);
  /* ✍️ /studio?sph=1 — 홈의 ‘가사·프롬프트’ 카드로 들어오면 가사·프롬프트 도우미만 깔끔하게 보여 준다 (스튜디오 화면은 숨김)
     주소의 sph=1 을 그대로 따라간다 — 위쪽 ‘🎛️ 스튜디오’ 메뉴(모바일 아래 탭)를 누르면 주소가 /studio 로 바뀌면서 바로 스튜디오 화면이 열린다. */
  const router = useRouter();
  const searchParams = useSearchParams();
  const sphOnly = searchParams.get("sph") === "1";
  const [proTier, setProTier] = useState<ProTier>("quick");
  const mode: StudioMode = tab === "simple" ? "simple" : proTier === "quick" ? "quick_pro" : "master_pro";

  const [genre, setGenre] = useState<string>("발라드");
  const [outputMode, setOutputMode] = useState<OutputMode>("stream");
  const [keyShift, setKeyShift] = useState(0);

  const [simpleFile, setSimpleFile] = useState<File | null>(null);
  /* 🎵 /studio?songId=… — 한 번 올린 내 방 곡을 그대로(master 입력으로) 쓴다. 재업로드 0회 */
  const [hubSong, setHubSong] = useState<{ id: string; title: string } | null>(null);
  const [vocalFile, setVocalFile] = useState<File | null>(null);
  const [instFile, setInstFile] = useState<File | null>(null);
  const [masterFile, setMasterFile] = useState<File | null>(null);
  const [refFile, setRefFile] = useState<File | null>(null);
  const [matchStrength, setMatchStrength] = useState(0);

  const [quick, setQuickState] = useState<QuickProParam>(DEFAULT_QUICK_PRO);
  const [mutes, setMutesState] = useState<QuickMutes>({ vocal: false, drum: false, bass: false, other: false });

  const [eqGains, setEqGains] = useState<Record<EqBandId, number>>(
    Object.fromEntries(DEFAULT_EQ_BANDS.map((b) => [b.id, b.defaultGain])) as Record<EqBandId, number>,
  );
  const [lufs, setLufs] = useState<number>(outputModeInfo("stream").targetLufs);
  const [truePeak, setTruePeak] = useState<number>(outputModeInfo("stream").truePeakDbtp);
  const [mb, setMbState] = useState({ ...DEFAULT_MULTIBAND });
  const [stems, setStems] = useState<StemParam[]>(DEFAULT_STEMS.map((s) => ({ ...s })));
  const [addInstruments, setAddInstruments] = useState<string[]>([]);
  const [exportFmt, setExportFmt] = useState<"24_48" | "32_96">("24_48");
  const [phase, setPhase] = useState<"linear" | "analog">("linear");

  const [job, setJob] = useState<StudioJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [survey, setSurvey] = useState<SurveyState | null>(null);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 새로고침·재접속 뒤 서버에서 다시 불러온 작업 번호 — 지금 화면의 조절값은 그 작업의 기록이 아니다 */
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [recentDone, setRecentDone] = useState<StudioJob[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [quota, setQuota] = useState<QuotaValue | null>(null);
  const [quotaRefresh, setQuotaRefresh] = useState(0);

  const step1Ref = useRef<HTMLDivElement>(null);
  const step2Ref = useRef<HTMLDivElement>(null);
  const step3Ref = useRef<HTMLDivElement>(null);

  /* 유료 전환 의향 설문 상태 — 2회 사용 후 3번째 업로드·실행에서 1회 노출 */
  async function loadSurvey() {
    if (!user) {
      setSurvey(null);
      return;
    }
    try {
      setSurvey(await apiFetch<SurveyState>("/api/survey/status"));
    } catch {
      /* 상태 조회 실패 시 서버 가드가 한 번 더 막는다 */
    }
  }

  useEffect(() => {
    void loadSurvey();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  /* 이번 달 스튜디오 처리 한도 — 서버(/api/studio/quota)가 planOf(user.plan) 기준으로 알려 준다 */
  useEffect(() => {
    if (!user) {
      setQuota(null);
      return;
    }
    let alive = true;
    apiFetch<{ left: number | null; limit: number | null; used: number; label: string; unlimited: boolean; resets_at?: string | null }>("/api/studio/quota")
      .then((q) => {
        if (alive) setQuota({ left: q.left, limit: q.limit, used: q.used, label: q.label, unlimited: q.unlimited, resetsAt: q.resets_at ?? null });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user, quotaRefresh]);

  /* 새로고침·재접속해도 이어 보기 — 처리 중이면 그대로 붙고, 끝난 곡은 [다시 열기] 목록으로 보여 준다 */
  useEffect(() => {
    if (!user) {
      setRecentDone([]);
      return;
    }
    let alive = true;
    apiFetch<{ jobs: StudioJob[] }>("/api/studio/process")
      .then((res) => {
        if (!alive) return;
        const list = (res.jobs ?? []).filter((j) => !j.demo);
        const active = list.find((j) => ["queued", "dispatched", "running"].includes(j.status));
        if (active) {
          setRestoredId(active.id);
          setJob((cur) => cur ?? active);
        }
        setRecentDone(list.filter((j) => j.status === "succeeded").slice(0, 3));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user?.id]);

  async function reopenJob(id: string) {
    setError(null);
    try {
      const res = await apiFetch<{ job: StudioJob }>(`/api/studio/process?jobId=${encodeURIComponent(id)}`);
      setRestoredId(id);
      setJob(res.job);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  /* ?songId=… 로 들어오면 내 방 곡을 불러와 그 곡 그대로 믹싱한다(업로드 다시 안 함) */
  useEffect(() => {
    if (!user) {
      setHubSong(null);
      return;
    }
    let alive = true;
    const sid = new URLSearchParams(window.location.search).get("songId") || "";
    if (!sid) return;
    apiFetch<{ songs: { song: Song }[] }>("/api/songs")
      .then((res) => {
        if (!alive) return;
        const s = (res.songs ?? [])
          .map((x) => x.song)
          .find((x) => x.id === sid && x.status !== "draft");
        if (s) {
          setHubSong({ id: s.id, title: s.title });
          if (s.genre) setGenre(s.genre);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user]);

  /* 작업이 끝나면(실패하면 횟수가 돌아온다) 게이지를 다시 읽는다 */
  const jobStatus = job?.status;
  useEffect(() => {
    if (jobStatus === "succeeded" || jobStatus === "failed") setQuotaRefresh((v) => v + 1);
    if (job && !job.demo && jobStatus === "succeeded") setRecentDone((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 3));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobStatus]);

  /* ?sph=1 또는 #suno-prompt-helper 로 들어오면 Suno용 프롬프트 도우미를 바로 열어 준다 */
  function openPromptHelper() {
    setPromptOpen(true);
    window.setTimeout(() => {
      document.getElementById("suno-prompt-helper")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  }

  useEffect(() => {
    const openFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const wantsHelper = params.get("sph") === "1";
      if (wantsHelper) {
        /* 도우미만 보여 주는 화면 — 맨 위부터 그대로 보이므로 화면을 내리지 않는다 */
        setPromptOpen(true);
        return;
      }
      if (window.location.hash === "#suno-prompt-helper") {
        setPromptOpen(true);
        window.setTimeout(() => {
          document.getElementById("suno-prompt-helper")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 180);
      }
    };
    openFromUrl();
    window.addEventListener("hashchange", openFromUrl);
    return () => window.removeEventListener("hashchange", openFromUrl);
  }, []);

  /* 데스크톱 화면 이름(AppShell)에 지금이 ‘가사·프롬프트 도우미’ 화면인지 알려 준다 */
  useEffect(() => {
    window.dispatchEvent(new Event("kaim:location-label"));
  }, [sphOnly]);

  /* 가사·프롬프트 도우미만 보던 화면에서 스튜디오(곡 올리기)로 넘어갈 때 — 주소를 /studio 로 바꾸면 sphOnly 가 풀리며 스튜디오 화면이 열린다.
     도우미는 접어 두고(promptOpen=false), 스튜디오가 실제로 그려진 뒤(효과) 1단계로 내려간다 — 느린 기기에서도 빈 화면으로 이동하지 않게 */
  const scrollStep1OnLeaveRef = useRef(false);
  useEffect(() => {
    if (!sphOnly && scrollStep1OnLeaveRef.current) {
      scrollStep1OnLeaveRef.current = false;
      window.setTimeout(() => step1Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    }
  }, [sphOnly]);

  function leaveSphOnly(scrollToStep1: boolean) {
    setPromptOpen(false);
    scrollStep1OnLeaveRef.current = scrollToStep1;
    router.replace("/studio", { scroll: false });
    if (!scrollToStep1) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const plan = user ? planOf(user.plan) : null;
  const entitlement = user
    ? studioEntitlement(user.plan, mode)
    : { allowed: false, previewOnly: false, reason: "로그인이 필요합니다." };

  const recommended: OutputMode = useMemo(() => {
    if (["K-POP", "EDM", "록"].includes(genre)) return "loud";
    if (["발라드", "CCM", "경음악·연주곡"].includes(genre)) return "natural";
    return "stream";
  }, [genre]);

  const beforeFile = mode === "simple" ? simpleFile : mode === "quick_pro" ? vocalFile ?? instFile : masterFile;
  const beforeUrl = useMemo(() => (beforeFile ? URL.createObjectURL(beforeFile) : null), [beforeFile]);
  useEffect(() => {
    return () => {
      if (beforeUrl) URL.revokeObjectURL(beforeUrl);
    };
  }, [beforeUrl]);

  /* 작업 상태 폴링 */
  useEffect(() => {
    if (!job) return;
    if (!["queued", "dispatched", "running"].includes(job.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch<{ job: StudioJob }>(`/api/studio/process?jobId=${encodeURIComponent(job.id)}`);
        setJob(res.job);
      } catch {
        /* 폴링 실패는 다음 주기에 재시도 */
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [job]);

  /* 간편 모드와 전문가(통짜 마스터)는 내 방 곡을 다시 올리지 않고 쓴다. 보컬·반주 2스템 모드는 파일이 필요하다 */
  const reuseSong = hubSong && ((mode === "simple" && !simpleFile) || (mode === "master_pro" && !masterFile)) ? hubSong : null;
  const reuseBanner = reuseSong ? (
    <div className="rounded-2xl border-2 border-primary bg-primary-soft px-3 py-2.5" data-studio-song-reuse={reuseSong.id}>
      <b className="text-[0.84rem]">🎵 {reuseSong.title}</b>
      <p className="mt-0.5 text-[0.7rem] font-semibold leading-snug text-muted">
        내 방에 이미 올린 곡을 그대로 씁니다 — 다시 올리지 않아요 (업로드 횟수 0회 추가)
      </p>
      <button type="button" className="btn-sub mt-1.5 px-2 py-1 text-[0.68rem]" onClick={() => setHubSong(null)} data-studio-song-change>
        다른 파일 올리기
      </button>
    </div>
  ) : null;

  const jobActive = !!job && ["queued", "dispatched", "running"].includes(job.status);
  const jobDone = job?.status === "succeeded";

  /* 처리 중 경과 시간 */
  useEffect(() => {
    if (!job || !jobActive) return;
    const start = Date.parse(job.createdAt) || Date.now();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, jobActive]);

  /* 작업이 생기면 3단계(결과)로 부드럽게 안내 */
  useEffect(() => {
    if (!job?.id) return;
    const t = setTimeout(() => step3Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    return () => clearTimeout(t);
  }, [job?.id]);

  const setQuick = (patch: Partial<QuickProParam>) => setQuickState((prev) => ({ ...prev, ...patch }));
  const setMutes = (patch: Partial<QuickMutes>) => setMutesState((prev) => ({ ...prev, ...patch }));
  const setMb = (patch: Partial<typeof mb>) => setMbState((prev) => ({ ...prev, ...patch }));
  const setStem = (name: StemName, patch: Partial<StemParam>) =>
    setStems((prev) => prev.map((s) => (s.name === name ? { ...s, ...patch } : s)));
  const toggleInstrument = (id: string) =>
    setAddInstruments((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const changeOutputMode = (next: OutputMode) => {
    setOutputMode(next);
    const info = outputModeInfo(next);
    setLufs(info.targetLufs);
    setTruePeak(info.truePeakDbtp);
  };

  /** 새 곡을 고르면 이전 결과는 지운다 (다른 곡 결과와 헷갈리지 않도록) */
  function resetForNewSong() {
    setJob(null);
    setNotice(null);
    setError(null);
    setFileError(null);
  }

  async function uploadFile(raw: File): Promise<UploadResult> {
    /* 이미 유효한 WAV는 그대로, MP3·FLAC·M4A·OGG 등은 원본 샘플레이트를 보존해 24bit WAV로 변환 */
    const file = await ensureWavFile(raw);
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        `'${file.name}' 은(는) WAV 변환 후 ${(file.size / 1024 / 1024).toFixed(0)}MB 로 150MB 제한을 넘습니다. 44.1kHz로 다시 저장하거나 곡을 나눠 주세요.`,
      );
    }
    const init = await apiFetch<{ key: string; uploadUrl: string | null; demo: boolean }>("/api/studio/upload", {
      method: "POST",
      body: JSON.stringify({ filename: file.name, fileSizeBytes: file.size, mode }),
    });
    if (init.uploadUrl) {
      await putToSignedUrl(init.uploadUrl, file, (p) => setUploadPct(p));
    }
    return { key: init.key, demo: init.demo };
  }

  /** 곡 제목 — 올린 파일명(확장자 제거). 스튜디오 작업·사운드 디렉팅 이력의 곡명으로 기록된다. */
  function sourceTitle(): string {
    const f = mode === "simple" ? simpleFile : mode === "quick_pro" ? vocalFile ?? instFile : masterFile;
    if (!f && reuseSong) return reuseSong.title.slice(0, 120);
    const base = f ? f.name.replace(/\.[^.]+$/, "") : "";
    return (base || `${genre} 마스터링`).slice(0, 120);
  }

  function buildRequest(keys: { master?: UploadResult; vocal?: UploadResult; instrumental?: UploadResult; reference?: UploadResult }): StudioRequest {
    const base = defaultStudioRequest(mode);
    const title = sourceTitle();
    const reference = keys.reference ? { key: keys.reference.key } : undefined;
    const match = reference && matchStrength > 0 ? { reference, matchStrength: matchStrength / 100 } : {};
    const eqBands = DEFAULT_EQ_BANDS.map((b) => ({
      id: b.id,
      type: b.type,
      freq: b.freq,
      q: b.q,
      gainDb: eqGains[b.id],
    }));

    if (mode === "simple") {
      return {
        ...base,
        mode,
        title,
        genre: genre as StudioRequest["genre"],
        keyShift,
        outputMode,
        targets: { lufs: outputModeInfo(outputMode).targetLufs, truePeakDbtp: outputModeInfo(outputMode).truePeakDbtp },
        inputs: { master: keys.master ? { key: keys.master.key } : undefined },
        ...match,
      };
    }

    if (mode === "quick_pro") {
      const stemGains: StemParam[] = DEFAULT_STEMS.map((s) => {
        const isVocal = s.name === "vocals";
        return {
          ...s,
          gainDb: isVocal ? quick.vocalGainDb : quick.instGainDb,
          muted:
            (isVocal && mutes.vocal) ||
            (s.name === "drums" && mutes.drum) ||
            (s.name === "bass" && mutes.bass) ||
            (["chorus", "guitar", "keys"].includes(s.name) && mutes.other),
        };
      });
      return {
        ...base,
        mode,
        title,
        genre: genre as StudioRequest["genre"],
        keyShift,
        outputMode,
        targets: { lufs: outputModeInfo(outputMode).targetLufs, truePeakDbtp: outputModeInfo(outputMode).truePeakDbtp },
        inputs: {
          vocal: keys.vocal ? { key: keys.vocal.key } : undefined,
          instrumental: keys.instrumental ? { key: keys.instrumental.key } : undefined,
        },
        stems: stemGains,
        quickPro: quick,
        ...match,
      };
    }

    return {
      ...base,
      mode,
      title,
      genre: genre as StudioRequest["genre"],
      keyShift,
      outputMode,
      targets: { lufs, truePeakDbtp: truePeak },
      inputs: { master: keys.master ? { key: keys.master.key } : undefined },
      eqBands,
      multiband: mb,
      stems,
      addInstruments: addInstruments as StudioRequest["addInstruments"],
      output:
        exportFmt === "24_48"
          ? { bitDepth: 24, sampleRate: 48000, phaseMode: phase }
          : { bitDepth: 32, sampleRate: 96000, phaseMode: phase },
      ...match,
    };
  }

  async function run(skipSurveyCheck = false) {
    if (busy || jobActive) return;
    setError(null);
    setFileError(null);
    setNotice(null);
    if (!user) {
      openLogin(guestFreeMixMessage());
      return;
    }
    if (!entitlement.allowed) {
      setError(entitlement.reason ?? "이용 권한이 없습니다.");
      return;
    }
    if (quota && !quota.unlimited && (quota.left ?? 0) <= 0) {
      setError("이번 달 믹싱 한도를 모두 사용했어요. 요금제를 확인해 주세요.");
      return;
    }

    const need: string[] = [];
    if (mode === "simple" && !simpleFile && !hubSong) need.push("곡 파일");
    if (mode === "quick_pro" && !vocalFile) need.push("보컬 스템");
    if (mode === "quick_pro" && !instFile) need.push("반주 스템");
    if (mode === "master_pro" && !masterFile && !reuseSong) need.push("통짜 마스터");
    if (need.length) {
      setFileError(`아직 ${need.join(", ")} 파일이 없어요. 1단계에서 곡을 먼저 올려 주세요.`);
      step1Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    // 2회 사용 완료 후 첫 업로드·실행 전 설문 (회원당 1회) — 관리자는 설문 대상이 아니다
    const surveyExempt = Boolean(user.admin || user.role === "admin");
    if (!skipSurveyCheck && survey?.required && !surveyExempt) {
      setSurveyOpen(true);
      return;
    }

    setBusy(true);
    setUploadPct(0);
    setJob(null);
    try {
      const keys: { master?: UploadResult; vocal?: UploadResult; instrumental?: UploadResult; reference?: UploadResult } = {};
      if (mode === "simple" && simpleFile) keys.master = await uploadFile(simpleFile);
      if (mode === "quick_pro" && vocalFile) keys.vocal = await uploadFile(vocalFile);
      if (mode === "quick_pro" && instFile) keys.instrumental = await uploadFile(instFile);
      if (mode === "master_pro" && masterFile) keys.master = await uploadFile(masterFile);
      if (refFile && matchStrength > 0) keys.reference = await uploadFile(refFile);

      const payload = {
        ...buildRequest(keys),
        /* 한 번 올린 내 방 곡 그대로 — 입력 파일 없이 songId만 보내면 서버가 내 곡 wav_key를 쓴다 */
        ...(reuseSong ? { songId: reuseSong.id } : {}),
      };
      const res = await apiFetch<{ jobId: string; status: StudioJob["status"]; demo: boolean; message?: string }>(
        "/api/studio/process",
        { method: "POST", body: JSON.stringify(payload) },
      );

      setJob({
        id: res.jobId,
        songId: reuseSong?.id ?? null,
        mode,
        status: res.status,
        progress: 0,
        targetLufs: payload.targets?.lufs ?? -14,
        truePeakDbtp: payload.targets?.truePeakDbtp ?? -1,
        resultKey: null,
        resultUrl: null,
        downloadUrl: null,
        resultBytes: null,
        report: null,
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        demo: res.demo,
      });
      if (res.message) setNotice(res.message);
      void loadSurvey();
      setQuotaRefresh((v) => v + 1);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "survey_required") {
        setSurvey((prev) => (prev ? { ...prev, required: true } : prev));
        setSurveyOpen(true);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
      setUploadPct(0);
    }
  }

  /** 설문 '나중에' — 서버에 24시간 미루기를 기록하고 바로 원래 하려던 업로드·실행을 진행한다 */
  async function deferSurveyAndRun() {
    try {
      await apiFetch<{ ok: boolean }>("/api/survey/defer", { method: "POST" });
    } catch {
      /* 기록 실패 시 서버 게이트가 다시 403 을 주면 그때 모달을 다시 띄운다 */
    }
    setSurvey((prev) => (prev ? { ...prev, required: false } : prev));
    void run(true);
  }

  const disabled = busy || (!!user && !entitlement.allowed);
  const quotaBlocked = Boolean(user && quota && !quota.unlimited && (quota.left ?? 0) <= 0);
  const hasSource = mode === "simple" ? !!(simpleFile || hubSong) : mode === "quick_pro" ? !!(vocalFile && instFile) : !!(masterFile || reuseSong);
  const currentStep: StudioStep = job ? 3 : hasSource ? 2 : 1;
  const betaActive = isFreeBetaActive();
  // 🎛️ 지금 설정으로 기록될 사운드 디렉팅(인간 기여) 미리보기 — 서버와 같은 함수 사용
  const directingPreview = collectSoundDirecting(buildRequest({}), "kaim_studio");

  const report = (job?.report ?? null) as
    | {
        input?: { lufs?: number; true_peak_dbtp?: number };
        output?: { lufs?: number; true_peak_dbtp?: number };
        /** 서버 리포트의 평탄한 음량 별칭 — 음량 맞춤 A/B 가 우선 사용, 없으면 input/output.lufs */
        input_lufs?: number | null;
        output_lufs?: number | null;
        applied?: {
          pitch_engine?: "rubberband" | "fallback" | "none";
          reference_match?: { enabled?: boolean; tonal_distance_before_db?: number; tonal_distance_after_db?: number };
          dynamic_breathing?: {
            enabled?: boolean;
            applied?: boolean;
            mode?: string;
            chorus_boost_db?: number;
            verse_gain_db?: number;
            pre_dip_db?: number;
            pre_dip_sec?: number;
            chorus_width_pct?: number;
            chorus_sections?: number;
            verse_sections?: number;
          };
          deharsh_db?: number;
          mud_cut_db?: number;
          other_gain_db?: number;
        };
        /** 엔진 경고(키 조절·레퍼런스 매칭 실패, 자동 재처리 안내 등) — 조용히 무시하지 않고 화면에 보여 준다 */
        warnings?: string[];
        /** 음질 검증(LUFS·트루피크·리미팅) 결과 */
        quality?: {
          passed?: boolean;
          retries?: number;
          retry_adjusted?: boolean;
          requested_target_lufs?: number;
          effective_target_lufs?: number;
          limiting_db?: number;
          achieved_lufs?: number | null;
        };
        demo?: boolean;
      }
    | null;

  const inLufs = report?.input_lufs ?? report?.input?.lufs;
  const outLufs = report?.output_lufs ?? report?.output?.lufs;
  const beforeLabel = mode === "quick_pro" ? "원본(보컬 스템)" : "원본(전)";
  const appliedUpgrades = report?.applied;
  const breathing = appliedUpgrades?.dynamic_breathing;
  const modeNote =
    tab === "simple"
      ? "곡 하나만 올리고 장르·프리셋만 고르면 AI가 알아서 다듬어요."
      : proTier === "quick"
        ? "보컬·반주 두 파일을 올려 밸런스를 직접 잡아요."
        : "6밴드 EQ·멀티밴드 컴프·6스템 믹서까지 세밀하게 조절해요.";

  /* ✍️ 가사·프롬프트 도우미 전용 진입 화면 (?sph=1) — 믹싱 스튜디오 설명·업로드 칸 없이 도우미만 위에서 아래로 */
  if (sphOnly) {
    return (
      <div className="flex flex-col gap-3" data-studio-sph-only>
        <SunoPromptHelper onGoStep1={() => leaveSphOnly(true)} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* ============ 헤더 — 제목 · 한도 게이지 · 모드 선택 (설명은 접이식) ============ */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[1.12rem] font-black leading-tight tracking-tight sm:text-[1.25rem]">🎛️ AI 믹싱·마스터링 스튜디오</h1>
            <p className="mt-0.5 text-[0.78rem] leading-snug text-muted">곡을 올리면 AI가 음색과 음량을 다듬어 드려요.</p>
          </div>
        </div>
        <QuotaBar className="mt-2" kind="studio" value={quota ?? undefined} refreshKey={quotaRefresh} />
        <div className="mt-2 flex gap-1.5">
          <button
            type="button"
            className={`seg-tab ${tab === "simple" ? "active" : ""}`}
            onClick={() => {
              setTab("simple");
              setFileError(null);
              setError(null);
            }}
          >
            🟢 간편 모드
            <span className="mt-0.5 block text-[0.66rem] font-medium">원클릭 자동</span>
          </button>
          <button
            type="button"
            className={`seg-tab ${tab === "pro" ? "active" : ""}`}
            onClick={() => {
              setTab("pro");
              setFileError(null);
              setError(null);
            }}
          >
            🎛️ 전문가 모드
            <span className="mt-0.5 block text-[0.66rem] font-medium">스템 · 세부 조절</span>
          </button>
        </div>
        <p className="mt-1.5 text-[0.72rem] leading-relaxed text-muted">{modeNote}</p>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            className={`btn-sub px-3 py-1.5 text-[0.76rem] ${promptOpen ? "border-primary text-primary" : ""}`}
            aria-expanded={promptOpen}
            aria-controls="suno-prompt-helper"
            data-sph="toggle"
            onClick={() => setPromptOpen((v) => !v)}
          >
            🎹 Suno 프롬프트 도우미 · 가사·스타일 {promptOpen ? "▲" : "▼"}
          </button>
          <details className="w-full text-[0.7rem] leading-relaxed text-muted sm:w-auto">
            <summary className="cursor-pointer font-bold">ℹ️ 파일 규격 · 무료 베타 안내</summary>
            <div className="mt-1.5 grid gap-1">
              <span>
                Suno 등으로 만든 곡(WAV·MP3·FLAC·M4A·OGG)을 올릴 수 있어요. 원본 WAV를 권장하며 MP3 등도 추가 음질 손실 없이 WAV로 변환해 처리합니다.
                WAV는 16/24-bit · 44.1/48kHz · 150MB 이하, 보컬 6분 / 연주곡 10분까지예요.
              </span>
              {betaActive ? (
                <span>
                  🎁 무료 오픈 베타 {FREE_BETA.periodLabel} — 지금은 월 {FREE_BETA.monthlyUploads}곡까지 무료예요. (이후 Free 월 2곡 · Starter·Pro는 베타 종료 후 오픈 예정)
                </span>
              ) : null}
              {demo ? <span>체험 모드로 둘러보는 중입니다.</span> : null}
            </div>
          </details>
        </div>
      </Card>

      {/* ============ 🎵 한 번 올리면 세 가지 + 1→2→3 흐름 ============ */}
      <WorkflowSteps />
      <SongHub songId={hubSong?.id} title={hubSong?.title} active="studio" compact />

      {/* ============ 🎹 Suno용 프롬프트 도우미 (접이식 패널) ============ */}
      {promptOpen ? (
        <SunoPromptHelper onGoStep1={() => step1Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      ) : null}

      {/* ============ BEFORE / AFTER 샘플 듣기 (접이식 — 첫 화면은 곡 올리기부터) ============ */}
      <details className="rounded-[14px] border border-line bg-surface px-3 py-2.5" data-studio-demos>
        <summary className="cursor-pointer text-[0.82rem] font-black">🎧 BEFORE / AFTER 샘플 먼저 듣기 (3곡)</summary>
        <div className="mt-2">
          <SampleDemos />
        </div>
      </details>

      {/* ============ 스텝 바 ============ */}
      <StepBar current={currentStep} done1={hasSource} done2={jobDone} />

      {/* ============ 1단계 · 곡 올리기 ============ */}
      <Card>
        <div ref={step1Ref} className="scroll-mt-24" />
        <StepHead
          no={1}
          title="곡 올리기"
          sub={
            tab === "simple"
              ? "믹싱·마스터링할 노래 한 곡을 올려 주세요. WAV·MP3 모두 가능해요."
              : "전문가 모드에서 쓸 스템 파일을 올려 주세요."
          }
          done={hasSource}
          right={<span className="text-[0.68rem] font-bold text-muted">WAV·MP3·FLAC·M4A·OGG · 150MB 이하</span>}
        />

        {tab === "simple" ? (
          <div className="mt-3 flex flex-col gap-2.5">
            {reuseSong ? reuseBanner : null}
            {hubSong && !simpleFile ? null : (
            <DropZone
              file={simpleFile}
              disabled={disabled}
              title="여기에 곡을 끌어다 놓거나 눌러서 올리기"
              sub="WAV·MP3 — 스마트폰은 눌러서 골라 주세요"
              cta="📁 내 곡 고르기"
              compact
              onPick={(f) => {
                resetForNewSong();
                setHubSong(null);
                setSimpleFile(f);
              }}
              onReject={(m) => {
                resetForNewSong();
                setFileError(m);
              }}
            />
            )}
            {fileError ? <Alert tone="warn">{fileError}</Alert> : null}
            <details className="text-[0.68rem] text-muted">
              <summary className="cursor-pointer font-bold">ℹ️ 파일 규격 보기 — WAV 16/24-bit · 44.1/48kHz 권장 · 150MB 이하</summary>
              <div className="fmt-chips mt-1.5">
                <span className="fmt-chip ok">✅ WAV 16/24-bit · 44.1/48kHz</span>
                <span className="fmt-chip">⏱ 보컬 6분 / 연주곡 10분</span>
                <span className="fmt-chip">📦 150MB 이하</span>
                <span className="fmt-chip">🔄 MP3·FLAC·M4A·OGG → WAV 자동 변환</span>
              </div>
            </details>
            {simpleFile && beforeUrl ? (
              <div className="rounded-2xl border border-line bg-surface2 p-2.5">
                <div className="mb-1 px-1 text-[0.7rem] font-bold text-muted">🎧 올린 곡 미리 듣기 — 맞는 곡인지 확인하세요</div>
                <audio controls src={beforeUrl} className="w-full" />
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-2.5">
            <div className="grid gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                className={`seg-tab ${proTier === "quick" ? "active" : ""}`}
                onClick={() => {
                  setProTier("quick");
                  setFileError(null);
                }}
              >
                ⚡ 빠른 전문가 믹싱
                <span className="mt-0.5 block text-[0.66rem] font-medium">보컬·반주 2개 스템</span>
              </button>
              <button
                type="button"
                className={`seg-tab ${proTier === "master" ? "active" : ""}`}
                onClick={() => {
                  setProTier("master");
                  setFileError(null);
                }}
              >
                🏆 최고의 마스터링 스튜디오
                <span className="mt-0.5 block text-[0.66rem] font-medium">통짜 WAV 1개 · 6스템 자동 분리</span>
              </button>
            </div>
            {proTier === "quick" ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <DropZone
                  file={vocalFile}
                  icon="🎤"
                  title="보컬 스템 올리기"
                  sub="Suno·DAW에서 분리한 보컬 파일"
                  cta="🎤 보컬 고르기"
                  disabled={disabled}
                  onPick={(f) => {
                    resetForNewSong();
                    setVocalFile(f);
                  }}
                  onReject={(m) => {
                    resetForNewSong();
                    setFileError(m);
                  }}
                />
                <DropZone
                  file={instFile}
                  icon="🎹"
                  title="반주 스템 올리기"
                  sub="보컬을 뺀 반주(Inst) 파일"
                  cta="🎹 반주 고르기"
                  disabled={disabled}
                  onPick={(f) => {
                    resetForNewSong();
                    setInstFile(f);
                  }}
                  onReject={(m) => {
                    resetForNewSong();
                    setFileError(m);
                  }}
                />
              </div>
            ) : reuseSong ? (
              reuseBanner
            ) : (
              <DropZone
                file={masterFile}
                icon="🎧"
                title="통짜 마스터 올리기"
                sub="AI가 6스템으로 나눠 EQ·음압·리미팅을 정밀하게 다듬어요."
                cta="🎧 곡 고르기"
                disabled={disabled}
                onPick={(f) => {
                  resetForNewSong();
                  setMasterFile(f);
                }}
                onReject={(m) => {
                  resetForNewSong();
                  setFileError(m);
                }}
              />
            )}
            {fileError ? <Alert tone="warn">{fileError}</Alert> : null}
          </div>
        )}

        {hasSource ? (
          <button
            type="button"
            className="btn btn-block btn-lg mt-3"
            onClick={() => step2Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
          >
            다음: 마스터링 설정 →
          </button>
        ) : null}
      </Card>

      {/* ============ 2단계 · 마스터링 다듬기 ============ */}
      <Card>
        <div ref={step2Ref} className="scroll-mt-24" />
        <StepHead
          no={2}
          title="마스터링 다듬기"
          sub={
            mode === "master_pro"
              ? "EQ·멀티밴드·6스템 밸런스·출력 음압을 세밀하게 조절하세요."
              : "장르를 고르면 어울리는 프리셋을 추천해 드려요. 하나만 고르면 나머지는 AI가 알아서 맞춰요."
          }
          done={jobDone}
        />

        <div className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[0.8rem] font-extrabold">
            <span className="flex flex-wrap items-center justify-between gap-1">
              <span>🎼 장르</span>
              <span className="text-[0.68rem] font-semibold text-muted">장르에 맞춰 추천 프리셋이 바뀌어요</span>
            </span>
            <select className="field" value={genre} onChange={(e) => setGenre(e.target.value)} disabled={disabled}>
              {GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>

          {mode !== "master_pro" ? (
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                <b className="text-[0.84rem]">✨ 원클릭 추천 프리셋</b>
                <span className="text-[0.68rem] text-muted">음향을 몰라도 ⭐ AI 추천을 고르면 돼요</span>
              </div>
              <div className="preset-grid" role="group" aria-label="원클릭 추천 프리셋">
                {OUTPUT_MODES.map((m) => {
                  const on = outputMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => changeOutputMode(m.id)}
                      disabled={disabled}
                      className={`preset-tile ${on ? "active" : ""}`}
                    >
                      <span className="preset-ico" aria-hidden="true">
                        {PRESET_ICON[m.id]}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="preset-name block pr-12">{presetName(m.label)}</span>
                        <span className="preset-desc block">{PRESET_PLAIN[m.id]}</span>
                        <span className="preset-meta block">
                          {m.sub} · 목표 음량 {m.targetLufs} LUFS ({lufsLabel(m.targetLufs)})
                        </span>
                      </span>
                      {recommended === m.id ? <span className="preset-rec">⭐ AI 추천</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {tab === "pro" ? (
            proTier === "quick" ? (
              <QuickPanel
                vocalFile={vocalFile}
                instFile={instFile}
                onVocal={setVocalFile}
                onInst={setInstFile}
                quick={quick}
                setQuick={setQuick}
                mutes={mutes}
                setMutes={setMutes}
                keyShift={keyShift}
                setKeyShift={setKeyShift}
                disabled={disabled}
                hideFiles
              />
            ) : (
              <MasterPanel
                masterFile={masterFile}
                onMaster={setMasterFile}
                eqGains={eqGains}
                setEqGain={(id, v) => setEqGains((prev) => ({ ...prev, [id]: v }))}
                lufs={lufs}
                setLufs={setLufs}
                truePeak={truePeak}
                setTruePeak={setTruePeak}
                mb={mb}
                setMb={setMb}
                stems={stems}
                setStem={setStem}
                addInstruments={addInstruments}
                toggleInstrument={toggleInstrument}
                exportFmt={exportFmt}
                setExportFmt={setExportFmt}
                phase={phase}
                setPhase={setPhase}
                disabled={disabled}
                hideFiles
              />
            )
          ) : null}

          <details className="adv">
            <summary>🎚️ 고급 설정 (선택) — 키 조절 · 레퍼런스 곡 매칭</summary>
            <div className="adv-body">
              {mode !== "quick_pro" ? (
                <div className="flex flex-col gap-1.5">
                  <b className="text-[0.8rem]">🎵 키(음높이) 조절</b>
                  <div className="rounded-[10px] border border-line bg-surface px-2.5 py-2 font-mono text-[0.8rem]">
                    {keyShiftLabel(keyShift)}
                  </div>
                  <SliderRow
                    label="반키 단위 조절"
                    hint="속도는 그대로 · -3.0 ~ +3.0"
                    value={keyShift}
                    min={-3}
                    max={3}
                    step={0.5}
                    defaultValue={0}
                    disabled={disabled}
                    onChange={setKeyShift}
                    format={keyShiftLabel}
                  />
                </div>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <b className="text-[0.8rem]">🎯 레퍼런스 곡 매칭 — 좋아하는 음반 톤에 맞추기</b>
                <p className="text-[0.72rem] leading-relaxed text-muted">
                  상업 음반(WAV·MP3 등)을 기준곡으로 올리면 그 곡의 32밴드 톤 밸런스·음압·밀도를 측정해 내 곡을 그쪽으로 맞춥니다.
                  최종 음량은 위에서 고른 프리셋을 따릅니다.
                </p>
                <FilePick
                  label="🎯 기준곡 선택 (선택)"
                  sub="톤 밸런스를 맞출 상업 음원 1곡"
                  file={refFile}
                  onPick={setRefFile}
                  disabled={disabled}
                />
                <SliderRow
                  label="매칭 강도"
                  hint="0% = 끔 · 100% = 기준곡에 최대한 맞춤"
                  value={matchStrength}
                  min={0}
                  max={100}
                  step={5}
                  defaultValue={0}
                  disabled={disabled}
                  onChange={setMatchStrength}
                  format={(v) => `${v}%`}
                />
                {matchStrength > 0 && !refFile ? <Alert tone="warn">기준곡 파일을 고르지 않으면 매칭 없이 진행됩니다.</Alert> : null}
                {matchStrength > 0 && refFile ? (
                  <p className="text-[0.72rem] font-bold text-primary">✅ {refFile.name} · 강도 {matchStrength}% 로 매칭합니다</p>
                ) : null}
              </div>
            </div>
          </details>

          {user && !entitlement.allowed ? (
            <Alert tone={entitlement.previewOnly ? "warn" : "info"}>
              {entitlement.previewOnly ? <b>👀 미리보기 모드: </b> : null}
              {entitlement.reason}{" "}
              {entitlement.previewOnly ? (
                <Link href="/pricing" className="font-bold underline" data-studio-pricing-link>
                  요금제 보기
                </Link>
              ) : null}
            </Alert>
          ) : null}
          {quotaBlocked ? (
            <Alert tone="warn" role="status">
              이번 달 믹싱 한도를 모두 사용했어요.{" "}
              <Link href="/pricing" className="font-bold underline" data-studio-pricing-link>
                요금제 보기
              </Link>
            </Alert>
          ) : null}

          {error ? <Alert tone="error">{error}</Alert> : null}
          {notice ? <Alert tone="info">{notice}</Alert> : null}

          {/* 🎛️ 사운드 디렉팅(인간 기여) 미리보기 — 시작 시 내 방 이력에 자동 기록 */}
          <div className="step-box flex flex-col gap-1 text-[0.74rem]" data-mix="studio-preview">
            <b>🎛️ 사운드 디렉팅 기록 미리보기</b>
            <p className="leading-relaxed">
              <span className={`tag ${directingPreview.manualCount >= 2 ? "tag-sel" : ""}`} data-mix="studio-badge">
                {directingPreview.manualCount >= 2
                  ? `✍️ 직접 디렉팅 ${directingPreview.manualCount}항목`
                  : directingPreview.manualCount === 1
                    ? "🎛️ 프리셋 · 미세 조정 1항목"
                    : "원클릭 자동 마스터링"}
              </span>{" "}
              <span data-mix="studio-summary">{directingPreview.summary}</span>
            </p>
            <span className="text-muted">
              마스터링을 시작하면 이 조절 내역이 <b className="text-ink">내 방 → 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력</b>에 자동 기록됩니다.
            </span>
          </div>

          {busy && uploadPct > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="text-[0.72rem] text-muted">파일 올리는 중… {uploadPct}%</span>
              <Meter value={uploadPct} />
            </div>
          ) : null}

          <button
            type="button"
            className="btn btn-block btn-lg"
            onClick={() => void run()}
            disabled={disabled || jobActive || quotaBlocked}
          >
            {busy
              ? "처리 준비 중…"
              : jobActive
                ? "처리 중… (아래 3단계에서 진행 상황을 보여 드려요)"
                : !user
                  ? "🔑 로그인하고 무료로 시작하기"
                  : jobDone
                    ? "🔁 새 설정으로 다시 시작"
                    : "▶ AI 믹싱·마스터링 시작"}
          </button>
          <p className="text-center text-[0.7rem] leading-relaxed text-muted">
            {!user
              ? `${guestFreeMixMessage()}.`
              : betaActive
                ? `무료 베타 기간이라 지금은 월 ${FREE_BETA.monthlyUploads}곡까지 무료예요.`
                : "시작하면 3단계에서 진행 상황과 결과를 볼 수 있어요."}
          </p>
        </div>
      </Card>

      {/* ============ 3단계 · 전/후 비교 · WAV 저장 ============ */}
      <Card>
        <div ref={step3Ref} className="scroll-mt-24" />
        <StepHead
          no={3}
          title="전/후 비교 · WAV 저장"
          sub="원본과 마스터를 번갈아 들으며 확인하고, 무손실 WAV로 저장하세요."
          done={jobDone}
        />

        <div className="mt-3">
          {!job ? (
            <div className="step-box flex flex-col items-center gap-1 py-6 text-center">
              <div className="text-[0.88rem] font-extrabold">아직 만든 결과가 없어요</div>
              <p className="max-w-[420px] text-[0.76rem] leading-relaxed text-muted">
                1단계에서 곡을 올리고 2단계에서 <b className="text-ink">[▶ AI 믹싱·마스터링 시작]</b>을 누르면, 이곳에 진행 상황과
                결과, 큰 [WAV 저장] 버튼이 나타납니다.
              </p>
              {recentDone.length > 0 ? (
                <div className="mt-2 flex w-full max-w-[420px] flex-col gap-1.5" data-studio-recent>
                  <b className="text-[0.76rem]">💾 최근 완성한 곡 — 다시 듣고 저장하기</b>
                  {recentDone.map((j) => (
                    <button
                      key={j.id}
                      type="button"
                      className="btn-sub w-full justify-between px-2.5 py-2 text-[0.74rem]"
                      onClick={() => void reopenJob(j.id)}
                      data-studio-reopen={j.id}
                    >
                      <span>
                        {new Date(j.finishedAt ?? j.createdAt).toLocaleString("ko-KR", {
                          month: "long",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Asia/Seoul",
                        })}{" "}
                        완성
                      </span>
                      <span>다시 열기 →</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : job.status === "failed" ? (
            <Alert tone="error">
              처리에 실패했어요: {job.error ?? "알 수 없는 오류"} — 목표 음량(출력 모드)을 낮추거나 위의 [▶ AI 믹싱·마스터링 시작]을 다시 눌러 주세요.
              <span className="mt-1 block text-[0.72rem] opacity-90">
                실패한 작업은 이번 달 이용 횟수(곡 수)와 곡당 재처리 횟수에 차감되지 않아 자동으로 복구됩니다.
              </span>
            </Alert>
          ) : jobActive ? (
            <>
              <ProcessingSteps status={job.status} progress={job.progress} />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[0.72rem] text-muted">
                <span>⏱ 경과 {fmtElapsed(elapsed)} · 보통 2~4분 걸려요 (곡 길이에 따라 달라요)</span>
                <span className="font-mono">작업 ID {job.id.slice(0, 8)}</span>
              </div>
              <p className="mt-2 text-[0.72rem] leading-relaxed text-muted">
                처리가 끝나면 결과와 [WAV 저장] 버튼이 저절로 나타납니다. 화면을 닫아도 서버에서 계속 처리하며, 스튜디오를 다시 열면
                이어서 볼 수 있어요.
              </p>
            </>
          ) : jobDone ? (
            <>
              {/* 성공 배너 */}
              <div className="result-hero">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full border border-emerald-200/30 bg-white/10 px-2.5 py-1 text-[0.66rem] font-extrabold">
                    ✨ 완성!
                  </span>
                  <Tag tone="bgm">{job.demo ? "체험 결과" : "실제 렌더 완료"}</Tag>
                </div>
                <div className="mt-2 text-[1.15rem] font-black tracking-tight">마스터링이 끝났어요. 들어 보세요!</div>
                <p className="mt-1 text-[0.78rem] leading-relaxed text-cyan-50/75">
                  {job.id === restoredId ? (
                    <>다시 연 곡이라 이 화면에는 원본이 없어요. 아래에서 마스터를 듣고 저장할 수 있습니다.</>
                  ) : (
                    <>
                      아래 A / B 버튼으로 원본과 마스터를 <b>같은 음량</b>으로 번갈아 들으며 차이를 확인하세요.
                    </>
                  )}
                </p>

                {report?.output ? (
                  <div className="compare-row mt-3">
                    <div className="compare-pill">
                      <span className="text-[0.66rem] font-bold text-cyan-50/70">원본 음량 (LUFS)</span>
                      <b>{fmtLufs(report.input?.lufs)} LUFS</b>
                      <small>유튜브·스포티파이 표준은 -14 LUFS</small>
                    </div>
                    <span aria-hidden="true">→</span>
                    <div
                      className="compare-pill"
                      style={{ borderColor: "rgba(110,231,183,.5)", background: "rgba(16,185,129,.16)" }}
                    >
                      <span className="text-[0.66rem] font-bold text-emerald-100/85">마스터 음량 (LUFS)</span>
                      <b>{fmtLufs(report.output.lufs)} LUFS</b>
                      <small>
                        {lufsLabel(report.output.lufs ?? -14)} · 소리 찢어짐 한계 {report.output.true_peak_dbtp ?? "-"} dBTP
                      </small>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* 엔진 경고(키 조절·레퍼런스 매칭 실패, 자동 재처리 안내 등) — 조용히 넘기지 않고 보여 준다 */}
              {report?.warnings && report.warnings.length > 0 ? (
                <Alert tone="warn" role="alert">
                  <b>⚠️ 확인이 필요한 안내</b>
                  <ul className="mt-1 list-disc pl-4 text-[0.74rem] leading-relaxed">
                    {report.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </Alert>
              ) : null}

              {/* 음질 검증 결과 요약 */}
              {report?.quality ? (
                <p className="text-[0.7rem] leading-relaxed text-muted" data-testid="quality-report">
                  ✅ 음질 검증 {report.quality.passed === false ? "미통과" : "통과"} · 목표 {report.quality.effective_target_lufs ?? job.targetLufs} LUFS · 리미팅{" "}
                  {report.quality.limiting_db ?? 0} dB · 자동 재처리 {report.quality.retries ?? 0}회
                </p>
              ) : null}

              {/* 🎛️ 이번 작업의 사운드 디렉팅 기록 */}
              <div className="step-box mt-3 text-[0.74rem]" data-mix="studio-recorded">
                <b>🎛️ 사운드 디렉팅 기록</b>
                <div className="mt-1" hidden={job.id === restoredId}>
                  <span className={`tag ${directingPreview.manualCount >= 2 ? "tag-sel" : ""}`}>
                    {directingPreview.manualCount >= 2
                      ? `✍️ 직접 디렉팅 ${directingPreview.manualCount}항목`
                      : directingPreview.manualCount === 1
                        ? "🎛️ 프리셋 · 미세 조정 1항목"
                        : "원클릭 자동 마스터링"}
                  </span>{" "}
                  <span>{directingPreview.summary}</span>
                </div>
                <p className="mt-1 text-[0.7rem] leading-relaxed text-muted">
                  이 기록은 <b className="text-ink">내 방 → 🎛️ 내 믹싱·마스터링(사운드 디렉팅) 이력</b>에서 상세 조절 내역과 🔐 기록 시점 지문
                  (SHA-256)으로 확인할 수 있습니다.
                </p>
              </div>

              {/* A/B 플레이어 — Web Audio GainNode 음량 맞춤 + BiquadFilter 4대 환경 청음 */}
              {job.resultUrl ? (
                <AbEnvPlayer
                  beforeUrl={job.id === restoredId ? null : beforeUrl}
                  afterUrl={job.resultUrl}
                  beforeLabel={beforeLabel}
                  inputLufs={typeof inLufs === "number" ? inLufs : null}
                  outputLufs={typeof outLufs === "number" ? outLufs : null}
                />
              ) : (
                <div className="mt-3 rounded-2xl border border-line bg-surface2 p-3">
                  {beforeUrl ? <audio controls src={beforeUrl} className="w-full" /> : null}
                  <p className="mt-1.5 text-[0.7rem] leading-relaxed text-muted">
                    체험 모드에서는 실제 결과 파일이 만들어지지 않습니다. 실제 배포에서는 서버가 만든 마스터 WAV를 여기서 듣고
                    저장합니다.
                  </p>
                </div>
              )}

              {/* 큰 저장 버튼 — 재생 URL(job.resultUrl)과 따로, R2 가 attachment 헤더를 돌려주는 downloadUrl 로 내려받는다 */}
              {job.downloadUrl || job.resultUrl ? (
                <a
                  className="dl-big mt-3"
                  href={job.downloadUrl ?? job.resultUrl ?? undefined}
                  download={`K-AI_MUSIC_${job.id.slice(0, 8)}.wav`}
                  data-studio-save
                >
                  💾 완성된 WAV 저장
                  {job.resultBytes ? (
                    <span className="text-[0.76rem] font-bold opacity-70">({(job.resultBytes / 1024 / 1024).toFixed(1)}MB)</span>
                  ) : null}
                </a>
              ) : (
                <button type="button" className="btn btn-block btn-lg mt-3" disabled>
                  💾 완성된 WAV 저장 (체험 모드에서는 파일 없음)
                </button>
              )}

              {/* 다음 단계 — 같은 곡·같은 가사로 영상 → 악보 (재업로드 0회) */}
              <div className="mt-2 grid gap-1.5" data-studio-next>
                <Link
                  href={job.songId ? `/room?video=1&songId=${encodeURIComponent(job.songId)}#video-deeplink` : "/video"}
                  className="btn btn-lg btn-block justify-center"
                  data-studio-next-video
                >
                  다음: 🎬 쇼츠·롱폼 영상 만들기 →
                </Link>
                <Link
                  href={job.songId ? `/score?songId=${encodeURIComponent(job.songId)}` : "/score"}
                  className="btn-sub w-full justify-center px-2 py-1.5 text-[0.74rem]"
                  data-studio-next-score
                >
                  🎼 악보 바로 만들기
                </Link>
                {!job.songId ? (
                  <p className="text-center text-[0.66rem] leading-snug text-muted">
                    내 방에 올린 곡(또는 /score에서 한 번 올린 곡)으로 시작하면 영상·악보로 다시 올리지 않고 바로 이어져요.
                  </p>
                ) : null}
              </div>

              {/* 상세 측정값 */}
              <details className="adv mt-3">
                <summary>📊 상세 측정값 보기 — 쉬운 말로 풀어 보기</summary>
                <div className="adv-body">
                  <p className="text-[0.72rem] leading-relaxed text-muted">
                    <b className="text-ink">LUFS</b> = 스트리밍 서비스가 맞추는 <b>표준 음량</b>이에요. 유튜브·스포티파이는 -14
                    LUFS를 기준으로 삼아요. <b className="text-ink">트루피크(dBTP)</b> = 소리가 찢어지지 않게 지키는{" "}
                    <b>최대 한계선</b>이에요(-1.0 이하면 안전). <b className="text-ink">LRA(다이내믹)</b> = 소리가 작게·크게
                    숨쉬는 폭, 곧 <b>생동감</b>이에요.
                  </p>
                  {report?.output ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[0.74rem]">
                      <div className="rounded-[12px] border border-line bg-surface px-2.5 py-2">
                        <b>원본</b>
                        <div className="text-muted">
                          {report.input?.lufs ?? "-"} LUFS · 트루피크 {report.input?.true_peak_dbtp ?? "-"} dBTP
                        </div>
                      </div>
                      <div className="rounded-[12px] border border-line bg-surface px-2.5 py-2">
                        <b>마스터</b>
                        <div className="text-muted">
                          {report.output.lufs ?? "-"} LUFS · 트루피크 {report.output.true_peak_dbtp ?? "-"} dBTP
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {report?.applied?.reference_match?.enabled ? (
                    <p className="text-[0.72rem] leading-relaxed text-muted">
                      🎯 레퍼런스 매칭: 톤 차이 {report.applied.reference_match.tonal_distance_before_db ?? "-"}dB →{" "}
                      <b className="text-primary">{report.applied.reference_match.tonal_distance_after_db ?? "-"}dB</b>
                    </p>
                  ) : null}
                  {report?.applied?.pitch_engine && report.applied.pitch_engine !== "none" ? (
                    <p className="text-[0.72rem] text-muted">
                      🎵 키 조절 엔진: {report.applied.pitch_engine === "rubberband" ? "Rubberband (포먼트 보존)" : "폴백 엔진"}
                    </p>
                  ) : null}
                  {appliedUpgrades ? (
                    <p className="text-[0.72rem] leading-relaxed text-muted" data-testid="upgrades-report">
                      🫁 구간별 호흡:{" "}
                      {breathing?.applied
                        ? `절 ${breathing.verse_gain_db ?? 0} dB · 후렴 +${breathing.chorus_boost_db ?? 0} dB · 직전 딥 ${breathing.pre_dip_db ?? 0} dB(${breathing.pre_dip_sec ?? 0}초) · 폭 ${breathing.chorus_width_pct ?? 100}% (후렴 ${breathing.chorus_sections ?? 0}곳)`
                        : "적용 없음(에너지 대비 없음 또는 끔)"}{" "}
                      · 🎯 하쉬니스 {appliedUpgrades.deharsh_db ?? 0} dB · 먹먹함 {appliedUpgrades.mud_cut_db ?? 0} dB
                      {typeof appliedUpgrades.other_gain_db === "number" ? ` · 반주 ${appliedUpgrades.other_gain_db} dB` : ""}
                    </p>
                  ) : null}
                  <p className="text-[0.72rem] text-muted">
                    출력 설정: 목표 {job.targetLufs} LUFS · 트루피크 한계 {job.truePeakDbtp} dBTP · {job.id === restoredId ? ((job.resultKey ?? "").includes("-32bit-96k") ? "32-bit / 96kHz" : "24-bit / 48kHz") : mode === "master_pro" && exportFmt === "32_96" ? "32-bit / 96kHz" : "24-bit / 48kHz"} WAV
                  </p>
                </div>
              </details>

              <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                <Link className="btn-sub text-center" href="/room">
                  📤 완성곡을 내 방에서 심사 접수하기
                </Link>
                <button
                  type="button"
                  className="btn-sub text-center"
                  onClick={() => step1Ref.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
                >
                  ↺ 다른 곡도 다듬기
                </button>
              </div>
            </>
          ) : null}
        </div>
      </Card>


      <SurveyModal
        open={surveyOpen}
        state={survey}
        onCancel={() => setSurveyOpen(false)}
        onDefer={() => {
          /* '나중에' — 24시간 동안 다시 묻지 않고(서버 쿠키에 기록) 지금 하려던 업로드·실행을 그대로 진행한다 */
          setSurveyOpen(false);
          void deferSurveyAndRun();
        }}
        onSubmitted={() => {
          setSurveyOpen(false);
          setSurvey((prev) => (prev ? { ...prev, responded: true, required: false } : prev));
          void run(true);
        }}
      />
    </div>
  );
}
