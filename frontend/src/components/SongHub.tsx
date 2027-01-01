"use client";
/**
 * 🎵 한 번 올리면 세 가지 — 곡 하나(songId)를 그대로 넘겨
 *   🎛️ 믹싱·마스터링(/studio?songId=…) · 🎼 악보(/score?songId=…) · 🎬 영상(/room?video=1&songId=…)
 *   로 이어 가는 3버튼 허브. 재업로드 0회 · 업로드 한도 중복 차감 0회 · 가사 재입력 0회.
 * 비로그인: 같은 3버튼 구조를 예시로 보여 주고, 누를 때만 로그인 창(openLogin)을 연다.
 */
import Link from "next/link";
import { useSession } from "@/components/SessionProvider";

export type HubKey = "studio" | "score" | "video";

const HUB: { key: HubKey; icon: string; label: string }[] = [
  { key: "studio", icon: "🎛️", label: "믹싱" },
  { key: "score", icon: "🎼", label: "악보" },
  { key: "video", icon: "🎬", label: "영상" },
];

export function hubHref(key: HubKey, songId: string): string {
  const id = encodeURIComponent(songId);
  if (key === "studio") return `/studio?songId=${id}`;
  if (key === "score") return `/score?songId=${id}`;
  return `/room?video=1&songId=${id}#video-deeplink`;
}

/** 곡 1회 업로드 → ① 믹싱(듣기·저장) → ② 영상(보고·저장) → ③ 악보(수정·저장) 한 줄 흐름 */
export function WorkflowSteps({ className = "", plain = false }: { className?: string; plain?: boolean }) {
  const steps: { n: string; main: string; sub: string }[] = [
    { n: "1", main: "곡 올리기", sub: "딱 한 번" },
    { n: "①", main: "믹싱", sub: "듣고 💾 저장" },
    { n: "②", main: "영상", sub: "보고 💾 저장" },
    { n: "③", main: "악보", sub: "수정·💾 저장" },
  ];
  return (
    <div
      className={`rounded-2xl border border-line bg-surface px-2 py-1.5 ${className}`}
      data-workflow-steps
      aria-label="곡 1회 업로드 → 믹싱 → 영상 → 악보 순서"
    >
      <ol className="grid grid-cols-4 items-stretch gap-1 text-center">
        {steps.map((s, i) => (
          <li
            key={s.n}
            className="relative flex min-w-0 flex-col items-center justify-center rounded-xl bg-surface2 px-0.5 py-1 leading-tight"
            data-workflow-step={s.n}
          >
            {i > 0 ? (
              <span aria-hidden="true" className="absolute -left-[5px] top-1/2 -translate-y-1/2 text-[0.6rem] font-black text-border-strong">
                ›
              </span>
            ) : null}
            {plain ? null : (
              <span className="text-[0.56rem] font-black text-primary">
                {s.n === "1" ? "1" : s.n}
              </span>
            )}
            <b className="text-[0.64rem] font-extrabold text-ink">{s.main}</b>
            <span className="text-[0.52rem] font-semibold text-muted">{s.sub}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * 3버튼 허브.
 *  - songId 있음(로그인): 같은 곡으로 바로 이동하는 링크 3개.
 *  - 비로그인: 예시 3버튼 — 누르면 openLogin(안내 문구).
 */
export function SongHub({
  songId,
  title,
  active,
  compact = false,
  className = "",
}: {
  songId?: string | null;
  title?: string;
  active?: HubKey;
  compact?: boolean;
  className?: string;
}) {
  const { user, openLogin } = useSession();
  const id = songId && user ? String(songId) : "";
  if (!id && !user) {
    return (
      <div className={`rounded-2xl border border-line bg-surface px-2 py-2 ${className}`} data-song-hub="guest" data-song-hub-example>
        <p className={`${compact ? "text-[0.62rem]" : "text-[0.68rem]"} font-extrabold leading-tight text-muted`}>
          예시 · 곡 1개 올리면 <span className="text-primary">🎛️ 믹싱</span> · <span className="text-primary">🎼 악보</span> ·{" "}
          <span className="text-primary">🎬 영상</span> 을 같은 곡으로
        </p>
        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          {HUB.map((h) => (
            <button
              key={h.key}
              type="button"
              className="btn-sub min-w-0 justify-center px-1 py-2 text-[0.72rem] font-extrabold"
              data-song-hub-btn={h.key}
              data-login-cta
              onClick={() => openLogin("로그인하면 곡 한 번 올려 믹싱·악보·영상으로 이어서 만들 수 있어요")}
            >
              {h.icon} {h.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (!id) return null;
  return (
    <div className={`rounded-2xl border border-line bg-surface px-2 py-2 ${className}`} data-song-hub={id} data-song-id={id}>
      <p className={`${compact ? "text-[0.62rem]" : "text-[0.66rem]"} font-bold leading-tight text-muted`}>
        🎵 <span className="text-ink">{title || "이 곡"}</span> — 한 번 올린 곡 그대로 (재업로드 없음)
      </p>
      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
        {HUB.map((h) => {
          const on = active === h.key;
          return (
            <Link
              key={h.key}
              href={hubHref(h.key, id)}
              className={`btn-sub min-w-0 justify-center px-1 py-2 text-[0.74rem] font-extrabold ${on ? "border-primary bg-primary-soft text-primary" : ""}`}
              aria-current={on ? "page" : undefined}
              data-song-hub-btn={h.key}
              data-song-id={id}
            >
              {h.icon} {h.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
