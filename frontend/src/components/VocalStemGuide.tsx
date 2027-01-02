"use client";
/**
 * 🎤 [📖 받는 법 (모바일 · PC)] — 수노 보컬 스템 받는 방법 상세 안내(모바일/PC 탭).
 * 문구는 src/lib/score/vocal-stem-guide.ts 한 곳에 모아 시험이 대조한다.
 * 악보(/score · ScorePanel)에서 바로 옆에 붙는 버튼과 함께 쓴다.
 */
import { useEffect, useRef, useState } from "react";
import { VOCAL_STEM_GUIDE_BUTTON, VOCAL_STEM_GUIDE_TABS, VOCAL_STEM_GUIDE_TITLE, type GuideTab } from "@/lib/score/vocal-stem-guide";

export default function VocalStemGuideButton({
  className = "btn-sub px-2.5 py-1 text-[0.72rem]",
  label = VOCAL_STEM_GUIDE_BUTTON,
  defaultTab,
}: {
  className?: string;
  label?: string;
  defaultTab?: GuideTab["id"];
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<GuideTab["id"]>(defaultTab ?? "mobile");
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const prevFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocus.current = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const t = setTimeout(() => closeRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      // Tab 초점을 이 안내창 안에 가둔다 (뒤쪽 화면으로 빠져나가지 않게)
      if (e.key === "Tab" && cardRef.current) {
        const items = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (items.length > 0) {
          const first = items[0];
          const last = items[items.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (e.shiftKey) {
            if (active === first || !cardRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (active === last || !cardRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      try {
        prevFocus.current?.focus?.();
      } catch {
        /* noop */
      }
    };
  }, [open]);

  const active = VOCAL_STEM_GUIDE_TABS.find((t) => t.id === tab) ?? VOCAL_STEM_GUIDE_TABS[0];

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setTab(defaultTab ?? "mobile");
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-vocal-stem-guide-open
      >
        {label}
      </button>
      {open ? (
        <div
          className="vsg-backdrop"
          data-vsg-modal
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="vsg-card" ref={cardRef} role="dialog" aria-modal="true" aria-labelledby="vsg-title">
            <div className="vsg-head">
              <h3 id="vsg-title" className="vsg-title">
                {VOCAL_STEM_GUIDE_TITLE}
              </h3>
              <button type="button" ref={closeRef} className="btn-sub px-2.5 py-1 text-[0.72rem]" onClick={() => setOpen(false)} data-vsg-close>
                닫기 ✕
              </button>
            </div>

            <div className="vsg-tabs" role="tablist" aria-label="받는 방법 — 모바일 / PC">
              {VOCAL_STEM_GUIDE_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`vsg-tab ${tab === t.id ? "on" : ""}`}
                  onClick={() => setTab(t.id)}
                  data-vsg-tab={t.id}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="vsg-body" role="tabpanel" data-vsg-panel={active.id}>
              <ol className="vsg-steps">
                {active.steps.map((s, i) => (
                  <li key={i} className="vsg-step">
                    <b className="vsg-step-t">{s.title}</b>
                    {s.body ? <span className="vsg-step-b">{s.body}</span> : null}
                    {s.bullets && s.bullets.length ? (
                      <ul className="vsg-bullets">
                        {s.bullets.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ol>
              {active.notes.length ? (
                <ul className="vsg-notes">
                  {active.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
