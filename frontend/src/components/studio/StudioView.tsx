"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";
import { Alert, Card, Empty, Meter, SectionTitle, SliderRow, Spinner, Tag } from "@/components/ui";
import { FilePick, MasterPanel, QuickPanel, type QuickMutes } from "./ProPanels";
import { apiFetch, ApiClientError, errorMessage, putToSignedUrl } from "@/lib/client-api";
import { studioEntitlement, planOf, FREE_BETA, isFreeBetaActive } from "@/lib/plans";
import type { SurveyState } from "@/lib/survey";
import { SurveyModal } from "@/components/SurveyModal";
import {
  DEFAULT_EQ_BANDS,
  DEFAULT_MULTIBAND,
  DEFAULT_QUICK_PRO,
  DEFAULT_STEMS,
  OUTPUT_MODES,
  STUDIO_MODES,
  defaultStudioRequest,
  keyShiftLabel,
  outputModeInfo,
  type EqBandId,
  type QuickProParam,
  type StemName,
  type StemParam,
  type StudioRequest,
} from "@/lib/studio-params";
import { GENRES, type OutputMode, type StudioJob, type StudioMode } from "@/lib/types";

type ProTier = "quick" | "master";

interface UploadResult {
  key: string;
  demo: boolean;
}

export function StudioView() {
  const { user, demo, openLogin } = useSession();

  const [tab, setTab] = useState<"simple" | "pro">("simple");
  const [proTier, setProTier] = useState<ProTier>("quick");
  const mode: StudioMode = tab === "simple" ? "simple" : proTier === "quick" ? "quick_pro" : "master_pro";

  const [genre, setGenre] = useState<string>("발라드");
  const [outputMode, setOutputMode] = useState<OutputMode>("stream");
  const [keyShift, setKeyShift] = useState(0);

  const [simpleFile, setSimpleFile] = useState<File | null>(null);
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
  const [notice, setNotice] = useState<string | null>(null);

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

  async function uploadFile(file: File): Promise<UploadResult> {
    const init = await apiFetch<{ key: string; uploadUrl: string | null; demo: boolean }>("/api/studio/upload", {
      method: "POST",
      body: JSON.stringify({ filename: file.name, fileSizeBytes: file.size, mode }),
    });
    if (init.uploadUrl) {
      await putToSignedUrl(init.uploadUrl, file, (p) => setUploadPct(p));
    }
    return { key: init.key, demo: init.demo };
  }

  function buildRequest(keys: { master?: UploadResult; vocal?: UploadResult; instrumental?: UploadResult; reference?: UploadResult }): StudioRequest {
    const base = defaultStudioRequest(mode);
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
    if (busy) return;
    setError(null);
    setNotice(null);
    if (!user) {
      openLogin();
      return;
    }
    if (!entitlement.allowed) {
      setError(entitlement.reason ?? "이용 권한이 없습니다.");
      return;
    }

    const need: string[] = [];
    if (mode === "simple" && !simpleFile) need.push("완성 WAV");
    if (mode === "quick_pro" && !vocalFile) need.push("보컬 스템");
    if (mode === "quick_pro" && !instFile) need.push("반주 스템");
    if (mode === "master_pro" && !masterFile) need.push("통짜 마스터 WAV");
    if (need.length) {
      setError(`${need.join(", ")} 파일을 선택해 주세요.`);
      return;
    }

    // 2회 사용 완료 후 첫 업로드·실행 전 설문 (회원당 1회)
    if (!skipSurveyCheck && survey?.required) {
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

      const payload = buildRequest(keys);
      const res = await apiFetch<{ jobId: string; status: StudioJob["status"]; demo: boolean; message?: string }>(
        "/api/studio/process",
        { method: "POST", body: JSON.stringify(payload) },
      );

      setJob({
        id: res.jobId,
        songId: null,
        mode,
        status: res.status,
        progress: 0,
        targetLufs: payload.targets?.lufs ?? -14,
        truePeakDbtp: payload.targets?.truePeakDbtp ?? -1,
        resultKey: null,
        resultUrl: null,
        resultBytes: null,
        report: null,
        error: null,
        createdAt: new Date().toISOString(),
        finishedAt: null,
        demo: res.demo,
      });
      if (res.message) setNotice(res.message);
      void loadSurvey();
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

  const disabled = !user || !entitlement.allowed || busy;
  const statusLabel: Record<string, string> = {
    queued: "대기열 접수",
    dispatched: "GPU 배정",
    running: "처리 중",
    succeeded: "완료",
    failed: "실패",
    canceled: "취소",
  };
  const report = (job?.report ?? null) as
    | {
        input?: { lufs?: number; true_peak_dbtp?: number };
        output?: { lufs?: number; true_peak_dbtp?: number };
        applied?: {
          pitch_engine?: "rubberband" | "fallback" | "none";
          reference_match?: { enabled?: boolean; tonal_distance_before_db?: number; tonal_distance_after_db?: number };
        };
        demo?: boolean;
      }
    | null;

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <SectionTitle title="🎛️ AI 스튜디오" right={demo ? "체험 모드" : plan ? `${plan.label} · 재처리 ${plan.retriesPerSong}회` : "로그인 필요"} />
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={`seg-tab ${tab === "simple" ? "active" : ""}`} onClick={() => setTab("simple")}>
            🟢 일반용 (원클릭 자동)
          </button>
          <button type="button" className={`seg-tab ${tab === "pro" ? "active" : ""}`} onClick={() => setTab("pro")}>
            🎛️ 전문가용 (2스템 정밀 수동)
          </button>
        </div>
        <p className="mt-2 text-[0.72rem] leading-relaxed text-muted">
          {STUDIO_MODES.find((m) => m.id === mode)?.sub} · 무손실 WAV 16/24-bit · 실제 Service 는 GPU 워커가 Demucs·EQ·LUFS·트루피크
          리미팅을 수행합니다.
        </p>

        {user && plan?.tier === "free" && isFreeBetaActive() ? (
          <p className="mt-1.5 text-[0.72rem] font-semibold text-primary">
            🎉 무료 오픈 베타 ({FREE_BETA.periodLabel}) — 월 {FREE_BETA.monthlyUploads}곡 · 전문가 스튜디오까지 전 기능 무료
          </p>
        ) : null}

        {user && !entitlement.allowed ? (
          <div className="mt-2">
            <Alert tone={entitlement.previewOnly ? "warn" : "info"}>
              {entitlement.previewOnly ? <b>👀 미리보기 모드: </b> : null}
              {entitlement.reason}{" "}
              {entitlement.previewOnly ? (
                <Link href="/room" className="font-bold underline">
                  요금제 안내
                </Link>
              ) : null}
            </Alert>
          </div>
        ) : null}

        <div className="mt-2 grid gap-2 sm:grid-cols-2">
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
          <div className="flex flex-col gap-1 text-[0.78rem] font-semibold">
            <span>키(음높이) 조절</span>
            <div className="rounded-[9px] border border-line bg-surface2 px-2.5 py-2 font-mono text-[0.8rem]">{keyShiftLabel(keyShift)}</div>
          </div>
        </div>
        <div className="mt-1">
          <SliderRow
            label="🎵 반키 단위 조절"
            hint="속도 유지 · -3.0 ~ +3.0"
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
      </Card>

      <Card>
        <SectionTitle title="🎯 레퍼런스 곡 매칭" right="선택 · 상업 1티어 음질" />
        <p className="mt-1 text-[0.72rem] leading-relaxed text-muted">
          좋아하는 상업 음반(WAV)을 올리면 그 곡의 32밴드 톤 발런스·음압·밀도를 측정해 내 곡을 그쪽으로 맞춥니다. 6밴드 EQ 뒤에서
          제로 위상으로 적용되고, 최종 음압은 위에서 고른 목표 LUFS 를 그대로 따릅니다.
        </p>
        <div className="mt-2">
          <FilePick
            label="🎯 기준곡 WAV 선택 (선택)"
            sub="톤 밸런스를 맞출 상업 음원 1곡"
            file={refFile}
            onPick={setRefFile}
            disabled={disabled}
          />
        </div>
        <div className="mt-2">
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
        </div>
        {matchStrength > 0 && !refFile ? (
          <div className="mt-1">
            <Alert tone="warn">기준곡 파일을 고르지 않으면 매칭 없이 진행됩니다.</Alert>
          </div>
        ) : null}
        {matchStrength > 0 && refFile ? (
          <p className="mt-1 text-[0.7rem] font-semibold text-primary">
            ✅ {refFile.name} · 강도 {matchStrength}% 로 매칭합니다
          </p>
        ) : null}
      </Card>

      {tab === "simple" ? (
        <Card>
          <SectionTitle title="🟢 일반용 · 원클릭 자동" right="분석 → 자동 EQ → LUFS → 리미팅" />
          <div className="mt-2">
            <FilePick
              label="📁 무손실 WAV 음원 파일 선택"
              sub="클릭하여 PC 또는 스마트폰에서 WAV 파일을 불러오세요"
              file={simpleFile}
              onPick={setSimpleFile}
              disabled={disabled}
            />
            <p className="mt-1 text-[0.7rem] text-muted">
              무손실 WAV(16/24-bit) · <b>보컬 6분 / 경음악 10분 (150MB 이하)</b> · 보컬·반주 2스템은 위 [전문가용] 탭에서 이용
            </p>
          </div>

          <div className="mt-3">
            <b className="text-[0.82rem]">출력모드 선택</b>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {OUTPUT_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => changeOutputMode(m.id)}
                  className={`rounded-[10px] border px-2 py-2 text-left text-[0.74rem] font-bold leading-tight ${
                    outputMode === m.id ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink"
                  }`}
                >
                  {m.label}
                  {recommended === m.id ? <span className="ml-1 text-[0.62rem] text-gold">⭐ AI 추천</span> : null}
                  <span className="mt-0.5 block text-[0.66rem] font-medium text-muted">
                    {m.sub} · {m.targetLufs} LUFS
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Card>
      ) : (
        <Card>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <button type="button" className={`seg-tab ${proTier === "quick" ? "active" : ""}`} onClick={() => setProTier("quick")}>
              ⚡ 빠른 전문가 믹싱
              <span className="mt-0.5 block text-[0.66rem] font-medium">2스템 · 직관 조절</span>
            </button>
            <button type="button" className={`seg-tab ${proTier === "master" ? "active" : ""}`} onClick={() => setProTier("master")}>
              🏆 최고의 마스터링 스튜디오
              <span className="mt-0.5 block text-[0.66rem] font-medium">6스템 · 멀티밴드 · LUFS</span>
            </button>
          </div>
          <div className="mt-2">
            {proTier === "quick" ? (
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
              />
            )}
          </div>
        </Card>
      )}

      <Card>
        <div className="flex flex-col gap-2">
          {busy && uploadPct > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="text-[0.72rem] text-muted">R2 업로드 {uploadPct}%</span>
              <Meter value={uploadPct} />
            </div>
          ) : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
          {notice ? <Alert tone="info">{notice}</Alert> : null}

          <button type="button" className="btn" onClick={() => void run()} disabled={disabled}>
            {busy ? "처리 준비 중…" : user ? "▶ 믹싱·마스터링 시작" : "로그인하고 시작하기"}
          </button>

          {job ? (
            <div className="step-box flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <b className="text-[0.82rem]">
                  {statusLabel[job.status] ?? job.status} · 목표 {job.targetLufs} LUFS / {job.truePeakDbtp} dBTP
                </b>
                <Tag tone={job.status === "succeeded" ? "bgm" : job.status === "failed" ? "default" : "sel"}>
                  {job.demo ? "체험" : "실제 렌더"}
                </Tag>
              </div>
              <Meter value={job.progress} tone={job.status === "failed" ? "gold" : "primary"} />
              <span className="font-mono text-[0.7rem] text-muted">
                {job.status === "failed" ? job.error ?? "처리 실패" : `${job.progress}% · 작업 ID ${job.id.slice(0, 8)}`}
              </span>

              {job.status === "succeeded" ? (
                <>
                  {report?.output ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[0.72rem]">
                      <div className="rounded-[8px] border border-line bg-surface px-2 py-1.5">
                        <b>입력</b>
                        <div className="text-muted">
                          {report.input?.lufs ?? "-"} LUFS · TP {report.input?.true_peak_dbtp ?? "-"} dB
                        </div>
                      </div>
                      <div className="rounded-[8px] border border-line bg-surface px-2 py-1.5">
                        <b>출력</b>
                        <div className="text-muted">
                          {report.output.lufs ?? "-"} LUFS · TP {report.output.true_peak_dbtp ?? "-"} dB
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {report?.applied?.reference_match?.enabled ? (
                    <p className="text-[0.7rem] leading-relaxed text-muted">
                      🎯 레퍼런스 매칭: 톤 차이 {report.applied.reference_match.tonal_distance_before_db ?? "-"}dB →{" "}
                      <b className="text-primary">{report.applied.reference_match.tonal_distance_after_db ?? "-"}dB</b>
                    </p>
                  ) : null}
                  {report?.applied?.pitch_engine && report.applied.pitch_engine !== "none" ? (
                    <p className="text-[0.7rem] text-muted">
                      🎵 키 조절 엔진: {report.applied.pitch_engine === "rubberband" ? "Rubberband (포먼트 보존)" : "폴백 엔진"}
                    </p>
                  ) : null}

                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {beforeUrl ? (
                      <div className="rounded-[8px] border border-line bg-surface px-2 py-1.5">
                        <div className="text-[0.7rem] font-bold">원본(전) 듣기</div>
                        <audio controls src={beforeUrl} className="mt-1 w-full" />
                      </div>
                    ) : null}
                    {job.resultUrl ? (
                      <div className="rounded-[8px] border border-primary bg-surface px-2 py-1.5">
                        <div className="text-[0.7rem] font-bold text-primary">✨ 믹싱·마스터링(후) 듣기</div>
                        <audio controls src={job.resultUrl} className="mt-1 w-full" />
                      </div>
                    ) : (
                      <div className="rounded-[8px] border border-line bg-surface px-2 py-1.5 text-[0.7rem] text-muted">
                        체험 모드에서는 결과 파일이 생성되지 않습니다. 실제 배포에서 R2 서명 URL 로 재생·저장됩니다.
                      </div>
                    )}
                  </div>

                  {job.resultUrl ? (
                    <a className="btn text-center" href={job.resultUrl} download={`K-AI_MUSIC_${job.id.slice(0, 8)}.wav`}>
                      💾 믹싱·마스터링 WAV 저장
                    </a>
                  ) : (
                    <button type="button" className="btn opacity-45" disabled>
                      💾 믹싱·마스터링 WAV 저장
                    </button>
                  )}

                  <Link className="btn-sub text-center" href="/room">
                    📤 완성곡을 내 방에서 심사 접수하기
                  </Link>
                </>
              ) : null}
            </div>
          ) : (
            <Empty>파일을 올리고 [믹싱·마스터링 시작]을 누르면 1차 분석 → 처리 → 저장 순서로 진행됩니다.</Empty>
          )}
        </div>
      </Card>

      {!user ? (
        <Card>
          <p className="text-[0.78rem] leading-relaxed text-muted">
            스튜디오는 로그인 후 사용할 수 있습니다. 체험 모드에서는 실제 파일 전송 없이 화면과 큐 흐름을 확인할 수 있습니다.
          </p>
          <button type="button" className="btn-sub mt-2" onClick={openLogin}>
            로그인 / 체험 시작
          </button>
        </Card>
      ) : null}

      <SurveyModal
        open={surveyOpen}
        state={survey}
        onCancel={() => setSurveyOpen(false)}
        onSubmitted={() => {
          setSurveyOpen(false);
          setSurvey((prev) => (prev ? { ...prev, responded: true, required: false } : prev));
          void run(true);
        }}
      />
    </div>
  );
}
