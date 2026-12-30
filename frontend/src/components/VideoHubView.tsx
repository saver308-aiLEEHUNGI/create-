/**
 * 🎬 /video — 「숏폼에서 롱폼까지」 허브 (만드는 법 3단계 + 실제 코드 기준 길이·용량 한도표).
 * · 1단계: 길이·용도 선택 — 세로 9:16 숏폼(외부 shortform-mv-maker) / 가로 16:9 롱폼 완곡(/room?video=1)
 * · 2단계: 롱폼 제작 방법 3가지(① 자동 생성 · ② 내 배경영상 + 음원·가사 · ③ 완성본 MP4 그대로)
 * · 3단계: 저장(MP4 내 파일 다운로드) · 유튜브 업로드(설정 준비 중 정직 안내)
 * 시간 한도는 서버(/api/video → lib/video/video-limits.ts)와 같은 상수를 쓴다.
 */
import Link from "next/link";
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
    value: "무료 월 1곡 · 일반 5 · 실버 10 · 골드 15",
    note: `${VIDEO_COMPLETE_MONTHLY_EXEMPT ? `${VIDEO_COMPLETE_QUOTA_NOTE} · ` : ""}하루 3곡까지(③ 포함) · 무료는 ①②에 워터마크 · 실패하면 횟수를 돌려받습니다`,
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

export function VideoHubView() {
  return (
    <div className="flex min-w-0 flex-col gap-3 sm:gap-4" data-video-hub>
      {/* ───────── 상단 타이틀 + 시간 한도 공지 ───────── */}
      <section className="svc-cats" aria-labelledby="video-hub-title" data-video-hub-hero>
        <div className="svc-cats-head">
          <div className="min-w-0">
            <span className="svc-cats-badge">🎬 영상 만들기 · 만드는 법</span>
            <h1
              id="video-hub-title"
              className="mt-1.5 text-[1.5rem] font-black leading-tight tracking-tight sm:text-[1.9rem]"
            >
              🎬 숏폼에서 롱폼까지
            </h1>
            <p className="mt-1 text-[0.8rem] leading-relaxed text-muted [word-break:keep-all]">
              15초 세로 숏폼부터 3~6분 완곡 가로 가사 영상(16:9 1080p MP4)까지 — 길이와 용도에 맞게 고르세요.
            </p>
          </div>
        </div>

        <div
          role="note"
          data-video-time-notice
          className="mt-3 rounded-[14px] border px-3 py-2.5"
          style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 12%, transparent)" }}
        >
          <strong className="text-[0.8rem] font-extrabold">⏱ 시간 한도 한눈에</strong>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <span
              data-limit-badge="shortform"
              className="inline-flex max-w-full items-center rounded-full border bg-surface px-2.5 py-1 text-[0.72rem] font-extrabold [word-break:keep-all]"
              style={{ borderColor: "var(--gold)" }}
            >
              세로 9:16: 15초 무료 · 30초/60초/곡 전체(패스)
            </span>
            <span
              data-limit-badge="longform"
              className="inline-flex max-w-full items-center rounded-full border bg-surface px-2.5 py-1 text-[0.72rem] font-extrabold text-primary [word-break:keep-all]"
              style={{ borderColor: "var(--primary)" }}
            >
              가로 16:9 완곡 ①②: {VIDEO_AUTO_MIN_SEC / 60}~{VIDEO_AUTO_MAX_SEC / 60}분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)
            </span>
            <span
              data-limit-badge="complete"
              className="inline-flex max-w-full items-center rounded-full border bg-surface px-2.5 py-1 text-[0.72rem] font-extrabold [word-break:keep-all]"
              style={{ borderColor: "var(--gold)" }}
            >
              완성본 ③: 길이 제한 없음(500MB 이하)
            </span>
          </div>
        </div>
      </section>

      {/* ───────── 🎤 ① 전체 가사 가져오기 (필수) — 기본은 가사 붙여넣기·파일 업로드, 수노 웹은 선택 보조 ───────── */}
      <section
        aria-labelledby="video-full-lyrics-title"
        data-full-lyrics-required="hub"
        className="rounded-[14px] border px-3 py-2.5"
        style={{ borderColor: "var(--gold)", background: "color-mix(in srgb, var(--gold) 10%, transparent)" }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full px-2 py-0.5 text-[0.62rem] font-black text-white" style={{ background: "var(--gold)" }} data-full-lyrics-badge>
            필수
          </span>
          <h2 id="video-full-lyrics-title" className="text-[0.95rem] font-black tracking-tight">
            🎤 ① 전체 가사 가져오기
          </h2>
        </div>
        <p className="mt-1 text-[0.8rem] font-extrabold [word-break:keep-all]" style={{ color: "var(--gold)" }} data-full-lyrics-required-note>
          {FULL_LYRICS_REQUIRED_NOTE}
        </p>
        <p className="mt-0.5 text-[0.74rem] font-semibold text-muted [word-break:keep-all]" data-full-lyrics-fix-note>
          {FULL_LYRICS_FIX_NOTE}
        </p>
        <ol className="mt-1.5 flex flex-col gap-1 pl-4 text-[0.74rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "decimal" }} data-full-lyrics-steps>
          {FULL_LYRICS_STEPS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-full-lyrics-main-actions>
          <span className="rounded-md border px-2 py-1 text-[0.7rem] font-semibold" style={{ borderColor: "var(--primary)" }}>{FULL_LYRICS_PASTE_LABEL}</span>
          <span className="rounded-md border border-line bg-surface px-2 py-1 text-[0.7rem] font-semibold text-muted">{FULL_LYRICS_FILE_LABEL}</span>
        </div>
        <div className="mt-2 grid gap-0.5 border-t border-line pt-1.5" data-full-lyrics-suno-optional>
          <a href={SUNO_WEB_URL} target="_blank" rel="noopener noreferrer" className="justify-self-start text-[0.7rem] font-semibold text-muted underline underline-offset-2" data-full-lyrics-suno-link>
            {SUNO_WEB_LABEL}
          </a>
          <p className="text-[0.68rem] leading-snug text-muted [word-break:keep-all]" data-full-lyrics-suno-note>{SUNO_WEB_NOTE}</p>
        </div>
        <ul className="mt-1.5 flex flex-col gap-1 pl-4 text-[0.74rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "disc" }}>
          <li>내 방에서 곡 카드의 「악보 만들기」 또는 「완곡 영상 만들기」를 열면 맨 위 ① 자리에 이 순서가 그대로 있습니다. 가사를 넣지 않으면 악보 만들기·영상 만들기 버튼이 잠깁니다.</li>
          <li>붙여넣거나 파일(.txt · .lrc · .srt)로 올린 가사는 수정 없이 그대로 확인됩니다(수노 앱 · 메모장 · 어디서 복사한 가사든 OK). 다른 곡으로 바꾸면 그 곡은 다시 가사를 넣어야 합니다.</li>
          <li>② 그 다음 — 붙여넣은 원본 가사는 그대로 두고 · 영상은 「🎯 이 가사로 싱크 맞추기 (노래에 맞춤)」 모드(기본 켜짐)로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞추고(싱크 분석은 영상 만들기를 누른 뒤 서버에서 함) · 악보는 그 가사로 악보를 만듭니다.</li>
          <li>AI 받아쓰기는 원본 가사가 아예 없을 때만 쓰는 작은 보조 버튼입니다: {FULL_LYRICS_AI_BUTTON}. AI가 받아쓴 글자는 틀릴 수 있습니다(교정에 성공하면 교정본, 실패하면 받아쓰기 원본 그대로).</li>
        </ul>
      </section>

      {/* ───────── 1단계: 길이·용도 선택 (카드 2장) ───────── */}
      <section aria-labelledby="video-step1-title" data-video-step="1">
        <div className="mb-1.5 flex flex-wrap items-center gap-2 px-0.5">
          <span className="svc-cats-badge">1단계</span>
          <h2 id="video-step1-title" className="text-[1rem] font-black tracking-tight">
            길이 · 용도 선택
          </h2>
        </div>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          {/* 카드 A — 세로 숏폼 ~ 완곡 */}
          <article className="card flex min-w-0 flex-col gap-2" data-video-choice="shortform">
            <h3 className="text-[1rem] font-black leading-snug [word-break:keep-all]">📱 세로 9:16 숏폼 ~ 완곡</h3>
            <p className="text-[0.84rem] font-extrabold leading-snug text-primary [word-break:keep-all]" data-choice-limit="shortform">
              무료 15초 (720p) · 패스 체험 30초 · 60초 · 곡 전체 (1080p)
            </p>
            <ul className="flex flex-col gap-1 pl-4 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "disc" }}>
              <li>폰·PC 브라우저에서 실시간 녹화 — 앱 설치 없이 바로</li>
              <li>긴 완곡은 화면을 켜 두고 PC에서 만드는 것을 권장</li>
              <li>무료는 15초 · 720×1280 · 워터마크 / 패스 체험은 1080p · 워터마크 제거</li>
            </ul>
            <div className="mt-auto pt-1">
              <a
                href={SHORTFORM_MV_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn w-full sm:w-auto"
                data-video-cta="shortform"
              >
                숏폼 MV 생성기 열기 ↗<span className="sr-only"> (새 탭)</span>
              </a>
            </div>
          </article>

          {/* 카드 B — 가로 16:9 롱폼 완곡 */}
          <article className="card flex min-w-0 flex-col gap-2" data-video-choice="longform">
            <h3 className="text-[1rem] font-black leading-snug [word-break:keep-all]">🎞 가로 16:9 롱폼 완곡 (3~6분 · 1080p MP4)</h3>
            <p className="text-[0.84rem] font-extrabold leading-snug text-primary [word-break:keep-all]" data-choice-limit="longform">
              서버 렌더 3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초) · 완성본 ③은 길이 제한 없음(500MB 이하)
            </p>
            <ul className="flex flex-col gap-1 pl-4 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]" style={{ listStyle: "disc" }}>
              <li>서버 렌더링 · 한·영 2줄 가사 · 16:9 1920×1080 30fps</li>
              <li>본인 유튜브 채널 업로드(준비 중 — 현재는 MP4 저장까지)</li>
              <li>로그인 후 내 방에 올린 곡(WAV)으로 만듭니다 — ①②③ 모두 곡이 먼저 있어야 해요</li>
            </ul>
            <div className="mt-auto pt-1">
              <Link href="/room?video=1" className="btn w-full sm:w-auto" data-video-cta="longform">
                내 방에서 완곡 만들기
              </Link>
            </div>
          </article>
        </div>
      </section>

      {/* ───────── 2단계: 롱폼 제작 방법 3가지 ───────── */}
      <section aria-labelledby="video-step2-title" data-video-step="2">
        <div className="mb-1.5 flex flex-wrap items-center gap-2 px-0.5">
          <span className="svc-cats-badge">2단계</span>
          <h2 id="video-step2-title" className="text-[1rem] font-black tracking-tight">
            롱폼 제작 방법 3가지
          </h2>
        </div>
        <div className="grid min-w-0 gap-2 sm:grid-cols-3">
          <div className="step-box min-w-0" data-video-method="auto">
            <b className="text-[0.84rem]">① 앱에서 자동 생성</b>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]">
              마스터링 음원(WAV) + 배경 80종(자연·계절 … 미니멀·종이 8개 카테고리 × 10종)·커버 배경 + 한·영 2줄 자막을 서버가 한 번에
              만듭니다. 붙여넣은 원본 가사를 그대로 두고 「🎯 이 가사로 싱크 맞추기」 모드로 「영상 만들기」를 누르면 서버가 타이밍만 노래에 맞춥니다(보컬 분리 정렬 → 전주·간주를 건너뛰는 에너지
              배분). 가사 파일·타임코드가 있으면 그 시각을 그대로 씁니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
            </p>
          </div>
          <div className="step-box min-w-0" data-video-method="bg_video">
            <b className="text-[0.84rem]">② 내 배경영상 + 음원·가사</b>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]">
              본인 영상(<b className="text-ink">500MB 이하</b>)에 우리 음원·자막을 합성합니다. 배경이 짧으면 반복, 길면 잘라 곡 길이에
              맞춥니다. 곡 길이 <b className="text-ink">3~6분({VIDEO_AUTO_MIN_SEC}~{VIDEO_AUTO_MAX_SEC}초)</b>.
            </p>
          </div>
          <div className="step-box min-w-0" data-video-method="complete">
            <b className="text-[0.84rem]">③ 완성본 MP4 그대로</b>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]">
              이미 만든 영상(<b className="text-ink">500MB 이하 · 길이 제한 없음</b>)을 확인(소리·해상도)한 뒤 내 곡에
              등록합니다. 새로 만들지 않아 가장 빠르며, 유튜브 업로드 오픈 전까지 ③ 완성본 등록은 월 횟수에서 제외됩니다(하루 3곡 한도는
              그대로). 유튜브 업로드가 열리면 바로 올릴 수 있습니다.
            </p>
          </div>
        </div>
      </section>

      {/* ───────── 3단계: 저장 · 업로드 ───────── */}
      <section aria-labelledby="video-step3-title" data-video-step="3">
        <div className="mb-1.5 flex flex-wrap items-center gap-2 px-0.5">
          <span className="svc-cats-badge">3단계</span>
          <h2 id="video-step3-title" className="text-[1rem] font-black tracking-tight">
            저장 · 업로드
          </h2>
        </div>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <div className="step-box min-w-0" data-video-save="mp4">
            <b className="text-[0.84rem]">💾 MP4 파일로 직접 저장</b>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]">
              완성된 영상은 <b className="text-ink">내 파일</b>로 바로 내려받습니다. 완성 영상은 30일 뒤 자동 삭제되니 마음에 들면 먼저
              저장해 두세요.
            </p>
          </div>
          <div className="step-box min-w-0" data-video-save="youtube">
            <b className="text-[0.84rem]">📺 본인 유튜브 채널 업로드 (준비 중)</b>
            <p className="mt-1 text-[0.76rem] leading-relaxed text-muted [word-break:keep-all]">
              기본 <b className="text-ink">비공개</b> · AI 음악 고지 포함 · 내 유튜브 채널에만 올라갑니다.
            </p>
            <p className="mt-1 text-[0.74rem] font-bold leading-relaxed text-ink [word-break:keep-all]">
              🔧 준비 중 — 지금은 MP4 저장까지 쓸 수 있습니다. 무료 요금제는 유튜브 업로드가 포함되지 않습니다.
            </p>
          </div>
        </div>
      </section>

      {/* ───────── 길이 · 파일 · 가사 한도 표 ───────── */}
      <section id="limits" aria-labelledby="video-limits-title" data-video-limits>
        <div className="card">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <h2 id="video-limits-title" className="text-[0.95rem] font-black tracking-tight">
              ⏱ 길이 · 파일 · 가사 한도
            </h2>
            <span className="text-[0.68rem] font-semibold text-muted">실제 적용 기준</span>
          </div>
          <ul className="mt-2 flex flex-col divide-y divide-line" data-video-limit-rows>
            {LIMIT_ROWS.map((r) => (
              <li key={r.key} className="flex min-w-0 flex-col gap-0.5 py-2" data-limit-key={r.key}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[0.76rem] font-bold text-ink [word-break:keep-all]">{r.label}</span>
                  <span className="text-[0.78rem] font-extrabold text-primary [word-break:keep-all]" data-limit-value>
                    {r.value}
                  </span>
                </div>
                <span className="text-[0.68rem] leading-snug text-muted [word-break:keep-all]">{r.note}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[0.68rem] leading-relaxed text-muted [word-break:keep-all]">
            ※ 가로 완곡 ①②는 곡 길이가 {VIDEO_AUTO_MIN_SEC}초보다 짧거나 {VIDEO_AUTO_MAX_SEC}초보다 길면 만들 수 없습니다. 완성본 ③은{' '}
            {VIDEO_COMPLETE_MIN_SEC}초 이상이면 길이 제한이 없습니다.
            {VIDEO_COMPLETE_MONTHLY_EXEMPT ? ` ${VIDEO_COMPLETE_QUOTA_NOTE}(하루 3곡 한도는 그대로).` : ""}
          </p>
        </div>
      </section>
    </div>
  );
}
