"use client";

import { useRef, type KeyboardEvent } from "react";

/** 1~10 정수 점수 — 배열 순서 = 버튼 숫자 */
const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export interface ScoreBoxPickerProps {
  /** 이 항목의 이름 (예: "① 첫인상 · 몰입도"). 화면 낭독기 그룹 이름·버튼 이름에 쓰인다. */
  label: string;
  /** 선택된 점수(1~10). undefined 이면 아무 버튼도 선택되지 않은 상태(오제출 방지). */
  value: number | undefined;
  /** 1~10 중 하나를 누를 때 호출 */
  onChange: (score: number) => void;
  /** 그리드 아래 "1 별로 · 5 보통 · 10 최고" 눈금 줄 표시 (기본 true) */
  legend?: boolean;
  /** 테스트·검증용 기준 키 (data-score-group) */
  criterionKey?: string;
}

/**
 * 블라인드 채점용 1~10 정사각형 숫자 버튼.
 * - 모바일(360px~): grid-cols-5 (2줄 × 5칸) — 각 칸 정사각형, 44px 이상 터치 영역
 * - 640px 이상: sm:grid-cols-10 (1줄 × 10칸)
 * - 슬라이더와 달리 누르면 바로 그 점수 하나만 선택된다. value 가 undefined 면 선택 없음.
 */
export function ScoreBoxPicker({ label, value, onChange, legend = true, criterionKey }: ScoreBoxPickerProps) {
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const focusAndSelect = (score: number) => {
    const clamped = Math.min(10, Math.max(1, score));
    onChange(clamped);
    btnRefs.current[clamped - 1]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const current = value ?? 1;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        e.preventDefault();
        focusAndSelect(value === undefined ? 1 : Math.min(10, current + 1));
        break;
      case "ArrowLeft":
      case "ArrowUp":
        e.preventDefault();
        focusAndSelect(value === undefined ? 1 : Math.max(1, current - 1));
        break;
      case "Home":
        e.preventDefault();
        focusAndSelect(1);
        break;
      case "End":
        e.preventDefault();
        focusAndSelect(10);
        break;
      default:
        break;
    }
  };

  return (
    <div>
      <div
        role="radiogroup"
        aria-label={`${label} 점수 (1~10점)`}
        className="grid grid-cols-5 gap-1.5 sm:grid-cols-10 sm:gap-1.5"
        data-score-group={criterionKey}
        onKeyDown={onKeyDown}
      >
        {SCORES.map((n) => {
          const selected = value === n;
          // 로지스틱 탭 이동: 선택된 버튼(없으면 1점) 하나만 Tab 으로 들어가고 좌우 화살표로 옮긴다.
          const tabbable = selected || (value === undefined && n === 1);
          return (
            <button
              key={n}
              ref={(el) => {
                btnRefs.current[n - 1] = el;
              }}
              type="button"
              aria-pressed={selected}
              aria-label={`${label} ${n}점`}
              tabIndex={tabbable ? 0 : -1}
              data-score-box={n}
              onClick={() => onChange(n)}
              className={`score-box aspect-square ${selected ? "is-selected" : ""}`}
            >
              {n}
            </button>
          );
        })}
      </div>
      {legend ? (
        <div className="mt-1 flex justify-between px-0.5 text-[0.62rem] leading-none text-muted">
          <span>1 별로</span>
          <span>5 보통</span>
          <span>10 최고</span>
        </div>
      ) : null}
    </div>
  );
}
