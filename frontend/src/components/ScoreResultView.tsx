"use client";
/**
 * 완성된 악보를 그 자리에서 바로 보여 주고(악보 그림 미리보기 — 화면 크기에 맞춰 1~2마디씩 크게, 확대·장 넘기기),
 * 본인이 원하는 곳에 저장하는 칸 — 📄 문서(PDF)로 저장 · 🖼️ 이미지(사진)로 저장 · 📁 저장할 폴더 고르기.
 *   · 문서(PDF): 문서 폴더에서 시작하는 저장 창 → 원하는 폴더·이름으로 저장 (휴대폰은 저장할 곳 고르기 창/내려받기)
 *   · 이미지(사진): 악보 그림을 PNG 사진으로 만들어 사진 폴더에서 시작하는 저장 창으로 저장
 *   · 폴더 고르기: 폴더를 한 번 골라 파일(문서·수정용·MIDI·검산 음원 등)을 그 폴더에 차례로 저장(진행률·실패 목록 표시)
 * 파일은 같은 사이트 주소(/api/score/[jobId]/file)로 받아 CORS 문제 없이 저장하고, 안 되면 직접 주소로 새 창/내려받기로 넘어간다.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { scoreFetch, scoreFileName, type ScoreDetailResponse } from "@/lib/score/client";
import { analyzeLowRegister, transposeOctave, type ScoreJson } from "@/lib/score/score-model";
import { buildScorePngs, buildScoreSheets, sheetVoices, type SheetVoiceId } from "@/lib/score/score-sheet";
import {
  canPickFolder,
  kindOfName,
  saveAllToFolder,
  saveBlob,
  saveBlobs,
  saveFromUrl,
  type SaveResult,
} from "@/lib/save-file";

type Msg = { tone: "ok" | "err"; text: string };
type BusyKind = "doc" | "image" | "folder" | null;

const DOC_ORDER = ["satb_pdf", "duet_pdf", "melody_pdf", "chord_sheet_pdf"];

function describeResult(r: SaveResult, what: string): Msg | null {
  if (r.ok) {
    if (r.via === "picker" || r.via === "directory") return { tone: "ok", text: `${what}를 저장했어요.` };
    if (r.via === "share") return { tone: "ok", text: `${what}를 저장할 곳을 골라 저장했어요.` };
    if (r.via === "download") return { tone: "ok", text: `${what}를 내려받기 시작했어요. 보통 '다운로드' 폴더에 저장돼요.` };
    return { tone: "ok", text: r.message ?? `${what}를 새 창에서 열었어요. 거기서 저장해 주세요.` };
  }
  if (r.reason === "aborted") return null; // 사용자가 창을 닫음 — 조용히 끝낸다
  return { tone: "err", text: r.message ?? "저장하지 못했어요. 잠시 후 다시 눌러 주세요." };
}

export default function ScoreResultView({
  jobId,
  title,
  files,
  streamFiles,
  version = 0,
  onEditWithOctave,
  onRemake,
}: {
  jobId: string;
  title: string;
  /** 목록 응답의 파일 주소들(내려받기용 직접 주소) */
  files: Record<string, string>;
  /** 같은 사이트 주소로 파일을 직접 받는 주소(없으면 직접 주소로 시도) */
  streamFiles?: Record<string, string>;
  /** 수정본 저장 등으로 악보가 바뀌면 값을 바꿔 다시 불러오게 한다 */
  version?: string | number;
  /** 「편집기에서 ±1옥타브 반영해 PDF 저장」 — 누르면 편집기를 그 옥타브(반음 ±12)로 열어 준다(부모가 악보 고치기를 연다) */
  onEditWithOctave?: (semitones: number) => void;
  /** 「🔁 다시 만들기」 — 같은 곡·가사·싱크 타임코드 그대로 악보 만들기 칸으로 올라간다 */
  onRemake?: () => void;
}) {
  const [detail, setDetail] = useState<ScoreDetailResponse | null>(null);
  const [detailErr, setDetailErr] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [page, setPage] = useState(0);
  const [big, setBig] = useState(false);
  const [voice, setVoice] = useState<SheetVoiceId>("melody");
  /** 화면·사진 미리보기 전용 옥타브(-1 | 0 | +1) — 오선만 한 옥타브 위/아래로 그린다 */
  const [octaveOffset, setOctaveOffset] = useState<-1 | 0 | 1>(0);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState<BusyKind>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(null);

  /* ── 완성된 악보 본문 불러오기 (미리보기 그림·사진 저장용) ── */
  useEffect(() => {
    let alive = true;
    setDetailErr(false);
    setDetail(null); // 수정본을 저장하면 앞 악보의 그림·파일 주소를 바로 버린다
    (async () => {
      const r = await scoreFetch<ScoreDetailResponse>(`/api/score/${jobId}`);
      if (!alive) return;
      if (r.ok && r.data) setDetail(r.data);
      else setDetailErr(true);
    })();
    return () => {
      alive = false;
    };
  }, [jobId, version]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  const score: ScoreJson | null = detail?.score ?? null;
  /* 수정본을 저장해 악보가 바뀌면 옥타브 선택을 원음(0)으로 되돌린다 — 저장된 PDF 와 미리보기가 어긋나지 않게 */
  const versionRef = useRef(version);
  useEffect(() => {
    if (versionRef.current !== version) {
      versionRef.current = version;
      setOctaveOffset(0);
    }
  }, [version]);
  const displayScore: ScoreJson | null = useMemo(
    () => (score && octaveOffset !== 0 ? transposeOctave(score, octaveOffset) : score),
    [score, octaveOffset],
  );
  const sheetTitle = octaveOffset === 0 ? title : `${title} (옥타브 ${octaveOffset > 0 ? "+1" : "-1"})`;
  const lowInfo = useMemo(() => (displayScore ? analyzeLowRegister(displayScore) : null), [displayScore]);
  const lowHighlight = Boolean(lowInfo?.low);
  const effFiles = detail?.files && Object.keys(detail.files).length ? detail.files : files;
  const effStream = detail?.streamFiles ?? streamFiles ?? {};
  const docKey = useMemo(() => DOC_ORDER.find((k) => effFiles[k]) ?? Object.keys(effFiles)[0] ?? "", [effFiles]);
  const pdfViewUrl = docKey ? (effStream[docKey] ? `${effStream[docKey]}&inline=1` : effFiles[docKey]) : "";

  /* ── 미리보기 그림 — 화면이 좁으면 한 줄에 1마디(크게), 넓으면 2마디 · 성부를 고를 수 있다 ── */
  const voices = useMemo(() => (score ? sheetVoices(score) : []), [score]);
  const pickedVoice: SheetVoiceId = voices.some((v) => v.id === voice) ? voice : "melody";
  const sheets = useMemo(
    () =>
      displayScore
        ? buildScoreSheets(displayScore, { barsPerRow: isMobile ? 1 : 2, maxHeight: isMobile ? 5200 : 2600, title: sheetTitle, voices: [pickedVoice] })
        : [],
    [displayScore, isMobile, sheetTitle, pickedVoice],
  );
  const safePage = Math.max(0, Math.min(page, sheets.length - 1));
  const [sheetUrl, setSheetUrl] = useState("");
  useEffect(() => {
    if (!sheets.length) {
      setSheetUrl("");
      return;
    }
    const svg = sheets[safePage]?.svg ?? "";
    if (!svg) {
      setSheetUrl("");
      return;
    }
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    setSheetUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [sheets, safePage]);
  useEffect(() => {
    setPage(0);
  }, [score, isMobile, pickedVoice]);

  /* ── 미리 받아 두기: 문서(PDF) 내용 · 사진(PNG) ──
     저장 창(휴대폰은 저장할 곳 고르기)이 사용자 클릭 직후에 열려야 하므로 미리 만들어 둔다 */
  const pdfBlobRef = useRef<{ url: string; blob: Blob } | null>(null);
  /** 지금 악보의 파일일 때만 쓴다 — 수정본을 저장한 뒤 예전 PDF 가 저장되지 않게 */
  const readyPdf = () => (pdfBlobRef.current && detail && pdfBlobRef.current.url === effStream[docKey] ? pdfBlobRef.current.blob : undefined);
  useEffect(() => {
    const url = detail?.streamFiles?.[docKey];
    if (!url || pdfBlobRef.current?.url === url) return;
    let alive = true;
    fetch(url, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (alive && b && b.size > 0) pdfBlobRef.current = { url, blob: b };
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [docKey, detail]);

  const pngCacheRef = useRef<{ score: ScoreJson; offset: number; promise: Promise<{ name: string; blob: Blob }[]> } | null>(null);
  const prepareImages = useCallback((): Promise<{ name: string; blob: Blob }[]> => {
    if (!displayScore) return Promise.reject(new Error("no score"));
    if (pngCacheRef.current?.score === displayScore && pngCacheRef.current.offset === octaveOffset) return pngCacheRef.current.promise;
    const promise = buildScorePngs(displayScore, sheetTitle);
    pngCacheRef.current = { score: displayScore, offset: octaveOffset, promise };
    promise.catch(() => {
      if (pngCacheRef.current?.promise === promise) pngCacheRef.current = null;
    });
    return promise;
  }, [displayScore, octaveOffset, sheetTitle]);
  useEffect(() => {
    if (!displayScore) return;
    const t = setTimeout(() => {
      prepareImages().catch(() => {});
    }, 80);
    return () => clearTimeout(t);
  }, [displayScore, prepareImages]);

  /* 옥타브를 바꿔 보고 있을 때 문서(PDF)·폴더 저장은 '원음 그대로'라는 것을 한 번 더 확인한다 */
  function confirmOriginalPdf(): boolean {
    if (octaveOffset === 0) return true;
    const label = octaveOffset > 0 ? "+1" : "-1";
    return window.confirm(
      `화면은 옥타브 ${label}로 보고 있지만 문서(PDF)와 폴더 저장은 원음 그대로예요.\n옥타브 ${label}를 PDF에 넣으려면 ‘편집기에서 ${label}옥타브 반영해 PDF 저장’을 누르세요.\n\n지금 원음 그대로 저장할까요?`,
    );
  }

  /* ── 📄 문서(PDF)로 저장 ── */
  async function onSaveDoc() {
    if (!docKey || busy) return;
    if (!confirmOriginalPdf()) return;
    setMsg(null);
    setBusy("doc");
    try {
      const name = scoreFileName(title, docKey);
      const r = await saveFromUrl({
        name,
        kind: "document",
        fetchUrl: effStream[docKey],
        fallbackUrl: effFiles[docKey],
        blob: readyPdf(),
      });
      const m = describeResult(r, "문서(PDF)");
      if (m) setMsg(m);
    } finally {
      setBusy(null);
    }
  }

  /* ── 🖼️ 이미지(사진)로 저장 ── */
  async function onSaveImage() {
    if (!score || busy) return;
    setMsg(null);
    setBusy("image");
    try {
      const items = await prepareImages();
      if (!items.length) {
        setMsg({ tone: "err", text: "사진으로 만들 악보가 없어요." });
        return;
      }
      const r = items.length === 1 ? await saveBlob(items[0].blob, items[0].name, "image") : await saveBlobs(items, "image");
      const m = describeResult(r, "이미지(사진)");
      if (m) setMsg(m);
    } catch {
      setMsg({ tone: "err", text: "사진으로 바꾸지 못했어요. 잠시 후 다시 눌러 주세요." });
    } finally {
      setBusy(null);
    }
  }

  /* ── 📁 저장할 폴더 고르기 ── */
  async function onSaveFolder() {
    if (!docKey || busy) return;
    if (!confirmOriginalPdf()) return;
    setMsg(null);
    setBusy("folder");
    try {
      if (!canPickFolder()) {
        // 폴더를 직접 고를 수 없는 기기 — 문서(PDF)로 저장(저장할 곳 고르기 창 또는 내려받기)으로 대신한다
        const r = await saveFromUrl({
          name: scoreFileName(title, docKey),
          kind: "document",
          fetchUrl: effStream[docKey],
          fallbackUrl: effFiles[docKey],
          blob: readyPdf(),
        });
        if (r.reason === "aborted") return;
        if (r.ok) {
          if (r.via === "share") setMsg({ tone: "ok", text: "이 기기에서는 폴더를 직접 고를 수 없어 저장할 곳을 고르는 창을 열었어요. 거기서 문서(PDF)를 저장해 주세요." });
          else if (r.via === "download") setMsg({ tone: "ok", text: "이 기기에서는 폴더를 직접 고를 수 없어 문서(PDF)를 내려받기 시작했어요(보통 '다운로드' 폴더)." });
          else setMsg({ tone: "ok", text: "이 기기에서는 폴더를 직접 고를 수 없어 문서(PDF)를 저장했어요." });
        } else {
          const m = describeResult(r, "문서(PDF)");
          if (m) setMsg(m);
        }
        return;
      }
      const items = Object.entries(effFiles).map(([k, u]) => ({
        name: scoreFileName(title, k),
        kind: kindOfName(scoreFileName(title, k)),
        fetchUrl: effStream[k],
        fallbackUrl: u,
        blob: k === docKey ? readyPdf() : undefined,
      }));
      const r = await saveAllToFolder(items, (done, total, name) => setProgress({ done, total, name }), "documents");
      if (r.reason === "aborted") return;
      if (r.via === "directory") {
        if (r.ok) {
          setMsg({ tone: "ok", text: `고른 폴더에 ${r.saved.length}개를 저장했어요.` });
        } else {
          setMsg({
            tone: r.saved.length ? "ok" : "err",
            text: `${r.saved.length}개를 저장했어요. ${r.failed.length}개는 저장하지 못했어요: ${r.failed.map((f) => f.name).join(", ")}. 파일 목록에서 하나씩 다시 저장해 주세요.`,
          });
        }
        return;
      }
      setMsg({ tone: "err", text: "폴더를 열지 못했어요. 잠시 후 다시 눌러 주세요." });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  return (
    <div className="mt-2 grid grid-cols-1 gap-1.5" data-score-result data-score-result-job={jobId}>
      {/* ───────── 그 자리에서 바로 보는 악보 미리보기 ───────── */}
      <div className="rounded-2xl border border-line bg-surface p-2 sm:p-2.5" data-score-preview>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <strong className="text-[0.82rem]">🎼 완성된 악보</strong>
          <div className="flex flex-wrap items-center gap-1.5">
            {score ? (
              <button
                type="button"
                className="btn-sub px-2.5 py-1 text-[0.72rem]"
                onClick={() => setBig((v) => !v)}
                aria-pressed={big}
                data-score-preview-zoom
              >
                {big ? "🔍 보통 크기" : "🔍 크게 보기"}
              </button>
            ) : null}
            {pdfViewUrl ? (
              <a className="btn-sub px-2.5 py-1 text-[0.72rem]" href={pdfViewUrl} target="_blank" rel="noreferrer" data-score-preview-open>
                ↗ PDF 새 탭에서 열기
              </a>
            ) : null}
          </div>
        </div>

        {score ? (
          <div className="mt-1.5 grid gap-1" data-score-octave-box>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="옥타브 옮기기" data-score-octave-group>
              <span className="text-[0.76rem] font-bold">솔로 멜로디 옥타브</span>
              {([-1, 0, 1] as const).map((off) => {
                const on = octaveOffset === off;
                return (
                  <button
                    key={off}
                    type="button"
                    aria-pressed={on}
                    className={`min-h-[44px] min-w-[60px] rounded-full border px-3 text-[0.8rem] font-extrabold ${on ? "border-primary bg-primary text-white" : "border-line bg-surface2 text-muted"}`}
                    onClick={() => {
                      setOctaveOffset(off);
                      setVoice("melody");
                    }}
                    data-score-octave={off}
                  >
                    {off === -1 ? "−1 옥타브" : off === 0 ? "원음" : "+1 옥타브"}
                  </button>
                );
              })}
              <span className="min-w-0 text-[0.66rem] font-semibold text-muted" data-score-octave-state>
                {octaveOffset === 0 ? "지금: 원음" : `지금: 옥타브 ${octaveOffset > 0 ? "+1" : "-1"} (오선이 ${octaveOffset > 0 ? "위" : "아래"}로 한 옥타브 이동)`}
              </span>
            </div>
            <p
              role={lowHighlight ? "note" : undefined}
              className={`min-w-0 rounded-[10px] px-2.5 py-1.5 text-[0.72rem] leading-snug [word-break:keep-all] ${
                lowHighlight ? "border border-gold bg-gold/10 font-bold text-gold" : "text-muted"
              }`}
              data-score-octave-tip
              data-low={lowHighlight ? "1" : "0"}
            >
              {lowHighlight
                ? `🔎 지금 악보는 낮은 음(덧줄 2개 이상)이 ${lowInfo?.lowG3 ?? 0}개 보여요 — 한 옥타브 낮게 만들어졌을 수 있어요. `
                : "💡 "}
              악보가 한 옥타브 낮게(오선 아래 덧줄 많게) 나오면 [+1]을 눌러 바로 올려 확인하고, 저장하거나 다시 만들어 맞추실 수 있어요.
            </p>
            {octaveOffset !== 0 ? (
              <div
                className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-[10px] border border-gold bg-gold/10 px-2.5 py-1.5 text-[0.72rem] font-semibold text-gold"
                data-score-octave-pdf-note
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  지금 ‘옥타브 {octaveOffset > 0 ? "+1" : "-1"}’은 화면과 사진 미리보기에만 적용돼요. 문서(PDF)는 아직 원음 그대로예요.{voices.length > 1 ? " 솔로 멜로디만 옮기고 4부·2부는 부르기 좋은 높이 그대로 둬요." : ""}
                </span>
                {onEditWithOctave ? (
                  <button
                    type="button"
                    className="btn-sub min-h-[40px] shrink-0 px-3 py-1 text-[0.72rem]"
                    onClick={() => onEditWithOctave(octaveOffset * 12)}
                    data-score-octave-apply-pdf
                  >
                    ✏️ 편집기에서 {octaveOffset > 0 ? "+1" : "-1"}옥타브 반영해 PDF 저장
                  </button>
                ) : (
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    PDF에도 반영하려면 [✏️ 악보 고치기]에서 옥타브 {octaveOffset > 0 ? "+1" : "-1"}로 옮겨 저장해 주세요.
                  </span>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {!score ? (
          detailErr ? (
            <p className="mt-1.5 text-[0.74rem] text-muted" data-score-preview-loading>
              악보 미리보기를 불러오지 못했어요. 아래 PDF 저장·새 탭 열기로 확인해 주세요.
            </p>
          ) : (
            <p className="mt-1.5 text-[0.74rem] text-muted" data-score-preview-loading>
              악보를 불러오는 중…
            </p>
          )
        ) : sheets.length === 0 ? (
          <p className="mt-1.5 text-[0.74rem] text-muted" data-score-preview-empty>
            이 악보에는 미리보기로 그릴 음표가 없어요. PDF로 확인해 주세요.
          </p>
        ) : (
          <>
            {voices.length > 1 ? (
              <div className="mt-1.5 flex flex-wrap gap-1" role="tablist" aria-label="미리보기 성부" data-score-preview-voices>
                {voices.map((v) => {
                  const on = v.id === pickedVoice;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      className={`rounded-full border px-2.5 py-1 text-[0.72rem] font-bold ${on ? "border-primary bg-primary text-white" : "border-line bg-surface text-muted"}`}
                      onClick={() => setVoice(v.id)}
                      data-score-preview-voice={v.id}
                    >
                      {v.label}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div className="mt-1.5 overflow-auto rounded-xl border border-line bg-white p-1" style={{ maxHeight: big ? 640 : 380 }} data-score-preview-box>
              {sheetUrl ? (
                <img
                  src={sheetUrl}
                  alt={`${title} 악보 미리보기 ${safePage + 1}장${sheets.length > 1 ? ` / ${sheets.length}장` : ""}`}
                  className="block h-auto max-w-none"
                  style={{ width: big ? "150%" : "100%" }}
                  draggable={false}
                  data-score-preview-page={safePage + 1}
                />
              ) : null}
            </div>
            {sheets.length > 1 ? (
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <button type="button" className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => setPage(Math.max(0, safePage - 1))} disabled={safePage <= 0} data-score-preview-prev>
                  ◀ 이전 장
                </button>
                <span className="text-[0.72rem] font-bold" data-score-preview-pageinfo>
                  {safePage + 1} / {sheets.length}장
                </span>
                <button type="button" className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => setPage(Math.min(sheets.length - 1, safePage + 1))} disabled={safePage >= sheets.length - 1} data-score-preview-next>
                  다음 장 ▶
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* ───────── 원하는 곳에 저장 ───────── */}
      <div className="flex flex-wrap items-center gap-1.5" data-score-save-bar>
        <button type="button" className="btn min-h-[48px] px-3 py-2 text-[0.82rem] font-extrabold" onClick={() => void onSaveDoc()} disabled={!docKey || busy !== null} data-score-save-doc>
          {busy === "doc" ? "저장하는 중…" : "📄 문서(PDF)로 저장"}
        </button>
        <button type="button" className="btn-sub min-h-[46px] px-3 py-2 text-[0.82rem] font-bold" onClick={() => void onSaveImage()} disabled={!score || busy !== null} data-score-save-image>
          {busy === "image" ? "사진 만드는 중…" : "🖼️ 이미지(사진)로 저장"}
        </button>
        <button type="button" className="btn-sub min-h-[46px] px-3 py-2 text-[0.82rem] font-bold" onClick={() => void onSaveFolder()} disabled={!docKey || busy !== null} data-score-save-folder>
          {busy === "folder" ? (progress ? `저장하는 중… ${progress.done}/${progress.total}` : "폴더 고르는 중…") : "📁 저장할 폴더 고르기"}
        </button>
        {onRemake ? (
          <button type="button" className="btn-sub min-h-[46px] px-3 py-2 text-[0.82rem] font-bold" onClick={onRemake} data-score-remake>
            🔁 다시 만들기
          </button>
        ) : null}
      </div>
      <p className="text-[0.68rem] leading-relaxed text-muted" data-score-save-note>
        문서(PDF)나 사진(이미지) 폴더에 바로 저장할 수 있어요. 🔁 다시 만들기를 누르면 같은 곡·가사·싱크 타임코드를 그대로 두고 다시 만들 수 있어요.
      </p>
      {msg ? (
        <p
          role="status"
          className={`rounded-[10px] border px-2.5 py-1.5 text-[0.72rem] font-semibold ${msg.tone === "err" ? "border-danger bg-danger/10 text-danger" : "border-good bg-good/10 text-good"}`}
          data-score-save-msg
        >
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}

/** 파일 목록의 저장 버튼 하나 — 누르면 그 파일을 원하는 폴더(또는 저장할 곳 고르기 창)로 저장한다 */
export function ScoreFileButton({
  fileKey,
  name,
  url,
  streamUrl,
  className,
  children,
}: {
  fileKey: string;
  name: string;
  url: string;
  streamUrl?: string;
  className?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function onClick() {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const r = await saveFromUrl({ name, fetchUrl: streamUrl, fallbackUrl: url });
      if (r.ok) setNote("✅ ");
      else if (r.reason !== "aborted") setNote("⚠️ 저장 실패 · ");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className={className} onClick={() => void onClick()} disabled={busy} data-score-file={fileKey} title={`${name} 저장`}>
      {busy ? "저장하는 중…" : <>{note}{children}</>}
    </button>
  );
}
