"use client";
/**
 * 파일을 "본인이 원하는 곳"에 저장하는 공용 도우미 (다른 앱에서도 그대로 재사용할 수 있게 독립 유틸로 둔다).
 *
 * 1) 저장 창(showSaveFilePicker)을 쓸 수 있는 기기에서는 OS 저장 창을 띄워 원하는 폴더·이름으로 바로 저장한다.
 *    - 문서(PDF·MusicXML·MIDI 등) → 문서 폴더에서 시작(startIn: "documents")
 *    - 이미지(사진) → 사진 폴더에서 시작(startIn: "pictures")
 * 2) 저장 창을 쓸 수 없는 기기(휴대폰 등)에서는 파일 나눠 주기(navigator.share)로 저장할 곳을 고르게 하고,
 *    그마저 안 되면 일반 내려받기(<a download>)로 저장한다.
 * 3) 사용자가 창을 닫으면(AbortError) 조용히 끝낸다 — 오류로 띄우지 않는다.
 * 4) 파일을 불러오지 못하면(네트워크·CORS) 직접 주소로 새 창/내려받기로 넘어간다.
 * 5) 폴더 고르기(showDirectoryPicker)가 되면 여러 파일을 고른 폴더 한 곳에 차례로 저장하고, 실패한 파일은 이름을 모아 알려 준다.
 */

export type SaveKind = "document" | "image" | "audio" | "other";

export type SaveVia = "picker" | "directory" | "share" | "download" | "link";

export interface SaveResult {
  ok: boolean;
  via?: SaveVia;
  reason?: "aborted" | "fetch_failed" | "failed" | "unsupported";
  message?: string;
  name?: string;
}

export interface SaveSource {
  name: string;
  kind?: SaveKind;
  /** 먼저 받아 볼 주소 — 같은 사이트 주소면 CORS 문제가 없다 */
  fetchUrl?: string;
  /** 위 주소가 안 되거나 저장 창을 못 쓸 때 여는 직접 주소 */
  fallbackUrl?: string;
  /** 미리 받아 둔 파일 내용(있으면 네트워크를 기다리지 않아 휴대폰 저장 창이 바로 열린다) */
  blob?: Blob;
}

export interface SaveManyResult {
  ok: boolean;
  via: "directory" | "none";
  saved: string[];
  failed: { name: string; reason: string }[];
  reason?: "aborted" | "unsupported";
}

interface WritableLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}
interface FileHandleLike {
  createWritable: () => Promise<WritableLike>;
  name?: string;
}
interface DirHandleLike {
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FileHandleLike>;
  name?: string;
}
type SavePickerOptions = {
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
  startIn?: string;
};
type SavePicker = (opts?: SavePickerOptions) => Promise<FileHandleLike>;
type DirPicker = (opts?: { mode?: "read" | "readwrite"; startIn?: string }) => Promise<DirHandleLike>;

function win(): (Window & typeof globalThis) | undefined {
  return typeof window !== "undefined" ? window : undefined;
}

export function isAbortError(e: unknown): boolean {
  const err = e as { name?: string; code?: number } | null;
  return Boolean(err && (err.name === "AbortError" || err.code === 20));
}

function extOf(name: string): string {
  return (/\.([A-Za-z0-9]+)\s*$/.exec(String(name ?? ""))?.[1] ?? "").toLowerCase();
}

const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
const AUDIO_EXT = ["mp3", "wav", "m4a", "ogg", "aac", "flac"];
const DOC_EXT = ["pdf", "xml", "musicxml", "mid", "midi", "txt", "docx", "xlsx", "pptx", "hwp", "hwpx", "csv"];

export function kindOfName(name: string): SaveKind {
  const ext = extOf(name);
  if (IMAGE_EXT.includes(ext)) return "image";
  if (AUDIO_EXT.includes(ext)) return "audio";
  if (DOC_EXT.includes(ext)) return "document";
  return "other";
}

/** 저장 창이 처음에 열어 줄 폴더 — 문서는 문서 폴더, 사진은 사진 폴더, 소리는 다운로드 폴더 */
export function startFolderFor(kind: SaveKind): "documents" | "pictures" | "downloads" {
  if (kind === "image") return "pictures";
  if (kind === "audio") return "downloads";
  return "documents";
}

const PICKER_TYPES: Record<string, { description: string; accept: Record<string, string[]> }> = {
  pdf: { description: "PDF 문서", accept: { "application/pdf": [".pdf"] } },
  png: { description: "PNG 사진", accept: { "image/png": [".png"] } },
  jpg: { description: "사진", accept: { "image/jpeg": [".jpg", ".jpeg"] } },
  xml: { description: "MusicXML", accept: { "application/vnd.recordare.musicxml+xml": [".musicxml", ".xml"] } },
  musicxml: { description: "MusicXML", accept: { "application/vnd.recordare.musicxml+xml": [".musicxml", ".xml"] } },
  mid: { description: "MIDI", accept: { "audio/midi": [".mid", ".midi"] } },
  midi: { description: "MIDI", accept: { "audio/midi": [".mid", ".midi"] } },
  mp3: { description: "MP3 소리", accept: { "audio/mpeg": [".mp3"] } },
};

function pickerTypesFor(name: string): SavePickerOptions["types"] | undefined {
  const t = PICKER_TYPES[extOf(name)];
  return t ? [t] : undefined;
}

/** 파일 이름에 쓸 수 없는 글자만 지우고 앞뒤 공백을 정리한다 */
export function safeFileName(name: string): string {
  const cleaned = String(name ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  const base = cleaned || "파일";
  if (base.length <= 120) return base;
  // 너무 길면 제목 쪽(앞부분)만 줄인다 — 파일 종류를 나타내는 뒤쪽 이름과 확장자는 지킨다
  const tail = base.slice(-50);
  return `${base.slice(0, 120 - tail.length - 1)}…${tail}`;
}

function getSavePicker(): SavePicker | null {
  const w = win() as unknown as { showSaveFilePicker?: SavePicker } | undefined;
  return w && typeof w.showSaveFilePicker === "function" ? w.showSaveFilePicker.bind(w) : null;
}

function getDirPicker(): DirPicker | null {
  const w = win() as unknown as { showDirectoryPicker?: DirPicker } | undefined;
  return w && typeof w.showDirectoryPicker === "function" ? w.showDirectoryPicker.bind(w) : null;
}

/** 원하는 폴더를 직접 고를 수 있는 기기인지 */
export function canPickFolder(): boolean {
  return Boolean(getDirPicker());
}

/** 저장할 폴더·이름을 직접 고르는 창을 쓸 수 있는 기기인지 */
export function canPickSaveFile(): boolean {
  return Boolean(getSavePicker());
}

/** 파일을 다른 앱(내 파일·드라이브·사진 등)으로 보내 저장할 수 있는지 */
export function canShareFiles(files: File[]): boolean {
  try {
    const nav = typeof navigator !== "undefined" ? (navigator as unknown as { canShare?: (d: unknown) => boolean; share?: unknown }) : undefined;
    return Boolean(nav && typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files }));
  } catch {
    return false;
  }
}

/** 저장 창 열기 — startIn(시작 폴더)을 모르는 환경이면 그것만 빼고 한 번 더 시도한다 */
async function openSavePicker(picker: SavePicker, name: string, kind: SaveKind): Promise<FileHandleLike | "aborted" | null> {
  const types = pickerTypesFor(name);
  const opts: SavePickerOptions = { suggestedName: safeFileName(name), startIn: startFolderFor(kind), ...(types ? { types } : {}) };
  try {
    return await picker(opts);
  } catch (e) {
    if (isAbortError(e)) return "aborted";
    try {
      return await picker({ suggestedName: safeFileName(name) });
    } catch (e2) {
      if (isAbortError(e2)) return "aborted";
      return null;
    }
  }
}

function triggerDownload(href: string, name: string, newTab = false): boolean {
  try {
    if (typeof document === "undefined" || !document.body) return false;
    const a = document.createElement("a");
    a.href = href;
    a.download = safeFileName(name);
    if (newTab) {
      a.target = "_blank";
      a.rel = "noreferrer";
    }
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

async function shareOrDownload(blob: Blob, name: string): Promise<SaveResult> {
  const file = new File([blob], safeFileName(name), { type: blob.type || "application/octet-stream" });
  if (canShareFiles([file])) {
    try {
      await navigator.share({ files: [file], title: safeFileName(name) });
      return { ok: true, via: "share", name };
    } catch (e) {
      if (isAbortError(e)) return { ok: false, reason: "aborted" };
      /* 나눠 주기가 안 되면 내려받기로 */
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    if (triggerDownload(url, name)) {
      const timer = setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* noop */
        }
      }, 30_000) as unknown as { unref?: () => void };
      timer?.unref?.();
      return { ok: true, via: "download", name };
    }
  } catch {
    /* noop */
  }
  return { ok: false, reason: "failed", message: "저장하지 못했어요. 잠시 후 다시 눌러 주세요." };
}

async function fetchSourceBlob(src: SaveSource): Promise<Blob | null> {
  for (const url of [src.fetchUrl, src.fallbackUrl]) {
    if (!url) continue;
    try {
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob && blob.size > 0) return blob;
    } catch {
      /* CORS·네트워크 오류 → 다음 주소 */
    }
  }
  return null;
}

function openFallback(src: SaveSource): boolean {
  const url = src.fallbackUrl ?? src.fetchUrl;
  if (!url) return false;
  return triggerDownload(url, src.name, true);
}

/** 이미 받아 둔 파일 내용을 원하는 곳에 저장한다 */
export async function saveBlob(blob: Blob, name: string, kind?: SaveKind): Promise<SaveResult> {
  const k = kind ?? kindOfName(name);
  const picker = getSavePicker();
  if (picker) {
    const handle = await openSavePicker(picker, name, k);
    if (handle === "aborted") return { ok: false, reason: "aborted" };
    if (handle) {
      try {
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        return { ok: true, via: "picker", name };
      } catch (e) {
        if (isAbortError(e)) return { ok: false, reason: "aborted" };
        /* 저장 창에 못 쓰면 일반 내려받기로 대신한다 */
      }
    }
  }
  return shareOrDownload(blob, name);
}

/**
 * 주소에 있는 파일을 원하는 곳에 저장한다.
 * 저장 창을 쓸 수 있으면 창을 먼저 띄우고(사용자 클릭 직후에만 열리므로) 그다음에 파일을 받아 쓴다.
 */
export async function saveFromUrl(src: SaveSource): Promise<SaveResult> {
  const kind = src.kind ?? kindOfName(src.name);
  const picker = getSavePicker();
  if (picker) {
    const handle = await openSavePicker(picker, src.name, kind);
    if (handle === "aborted") return { ok: false, reason: "aborted" };
    if (handle) {
      const blob = src.blob ?? (await fetchSourceBlob(src));
      if (!blob) {
        const opened = openFallback(src);
        return {
          ok: false,
          reason: "fetch_failed",
          message: opened ? "파일을 불러오지 못해 새 창으로 열었어요. 거기서 저장해 주세요." : "파일을 불러오지 못했어요. 잠시 후 다시 눌러 주세요.",
        };
      }
      try {
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        return { ok: true, via: "picker", name: src.name };
      } catch (e) {
        if (isAbortError(e)) return { ok: false, reason: "aborted" };
        const opened = openFallback(src);
        return { ok: false, reason: "failed", message: opened ? "저장하지 못해 새 창으로 열었어요. 거기서 저장해 주세요." : "저장하지 못했어요. 잠시 후 다시 눌러 주세요." };
      }
    }
  }
  const blob = src.blob ?? (await fetchSourceBlob(src));
  if (!blob) {
    if (openFallback(src)) return { ok: true, via: "link", name: src.name };
    return { ok: false, reason: "fetch_failed", message: "파일을 불러오지 못했어요. 잠시 후 다시 눌러 주세요." };
  }
  return shareOrDownload(blob, src.name);
}

/**
 * 여러 파일을 한 폴더에 차례로 저장한다.
 * 폴더 고르기(showDirectoryPicker)를 쓸 수 없으면 reason: "unsupported" 로 알려 준다 — 부르는 쪽이 다른 방법으로 대신한다.
 * 중간에 일부 파일이 실패해도 나머지는 계속 저장하고, 실패한 파일 이름을 failed 로 돌려준다.
 */
export async function saveAllToFolder(
  items: SaveSource[],
  onProgress?: (done: number, total: number, name: string) => void,
  startIn: "documents" | "pictures" | "downloads" = "documents",
): Promise<SaveManyResult> {
  const picker = getDirPicker();
  if (!picker) return { ok: false, via: "none", saved: [], failed: [], reason: "unsupported" };
  let dir: DirHandleLike;
  try {
    dir = await picker({ mode: "readwrite", startIn });
  } catch (e) {
    if (isAbortError(e)) return { ok: false, via: "none", saved: [], failed: [], reason: "aborted" };
    try {
      dir = await picker({ mode: "readwrite" });
    } catch (e2) {
      if (isAbortError(e2)) return { ok: false, via: "none", saved: [], failed: [], reason: "aborted" };
      return { ok: false, via: "none", saved: [], failed: [], reason: "unsupported" };
    }
  }
  const saved: string[] = [];
  const failed: { name: string; reason: string }[] = [];
  const total = items.length;
  for (let i = 0; i < total; i++) {
    const it = items[i];
    if (onProgress) onProgress(i + 1, total, it.name);
    try {
      const blob = it.blob ?? (await fetchSourceBlob(it));
      if (!blob) {
        failed.push({ name: it.name, reason: "fetch_failed" });
        continue;
      }
      const fh = await dir.getFileHandle(safeFileName(it.name), { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      saved.push(it.name);
    } catch (e) {
      const err = e as { name?: string } | null;
      failed.push({ name: it.name, reason: isAbortError(e) ? "aborted" : err?.name === "NotAllowedError" ? "not_allowed" : "failed" });
    }
  }
  return { ok: failed.length === 0, via: "directory", saved, failed };
}

/**
 * 이미 만든 파일 여러 개(예: 악보 사진 여러 장)를 저장한다.
 * 한 개면 saveBlob, 여러 개면 폴더 한 번에 저장 → 한 번에 나눠 주기 → 하나씩 내려받기 순서로 시도한다.
 */
export async function saveBlobs(items: { name: string; blob: Blob }[], kind?: SaveKind): Promise<SaveResult> {
  if (items.length === 1) return saveBlob(items[0].blob, items[0].name, kind);
  const k = kind ?? kindOfName(items[0]?.name ?? "");
  if (getDirPicker()) {
    const r = await saveAllToFolder(
      items.map((it) => ({ name: it.name, blob: it.blob, kind: k })),
      undefined,
      startFolderFor(k),
    );
    if (r.reason === "aborted") return { ok: false, reason: "aborted" };
    if (r.via === "directory") {
      if (r.ok) return { ok: true, via: "directory" };
      return {
        ok: false,
        reason: "failed",
        message: `${r.saved.length}개는 저장했고 ${r.failed.length}개는 저장하지 못했어요: ${r.failed.map((f) => f.name).join(", ")}`,
      };
    }
  }
  const files = items.map((it) => new File([it.blob], safeFileName(it.name), { type: it.blob.type || "application/octet-stream" }));
  if (canShareFiles(files)) {
    try {
      await navigator.share({ files });
      return { ok: true, via: "share" };
    } catch (e) {
      if (isAbortError(e)) return { ok: false, reason: "aborted" };
    }
  }
  let any = false;
  for (const it of items) {
    try {
      if (triggerDownload(URL.createObjectURL(it.blob), it.name)) any = true;
    } catch {
      /* noop */
    }
  }
  return any ? { ok: true, via: "download" } : { ok: false, reason: "failed", message: "저장하지 못했어요. 잠시 후 다시 눌러 주세요." };
}
