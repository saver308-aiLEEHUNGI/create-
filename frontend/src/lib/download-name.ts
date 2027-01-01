/**
 * 내려받기 파일명·Content-Disposition 규칙 (의존성 없는 순수 함수 — 단위 시험에서 직접 가져다 쓴다).
 *
 * 다른 출처(R2) 주소에서는 브라우저가 <a download> 속성을 무시하므로, presigned GET 서명에
 * response-content-disposition=attachment 를 묶어 R2 응답 헤더로 파일 저장을 일으킨다.
 */

/** ASCII 안전 filename + UTF-8 filename* (한글 제목 유지) */
export function attachmentDisposition(filename: string, asciiFallback: string): string {
  const fallback = (asciiFallback || "K-AI_MUSIC.wav").replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const clean = (filename || "").replace(/[\r\n"\\]/g, " ").trim().slice(0, 120) || fallback;
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

/** 스튜디오 마스터 저장 파일명 — 한글 제목은 filename* 로, ASCII 대체는 K-AI_MUSIC_{id8}.wav */
export function studioDownloadName(title: string | null | undefined, jobId: string): { name: string; ascii: string } {
  const safeTitle = (title ?? "").replace(/[\r\n"\\/]+/g, " ").trim().slice(0, 80);
  const ascii = `K-AI_MUSIC_${jobId.slice(0, 8)}.wav`;
  return { name: safeTitle ? `${safeTitle} - K-AI MUSIC 마스터.wav` : ascii, ascii };
}
