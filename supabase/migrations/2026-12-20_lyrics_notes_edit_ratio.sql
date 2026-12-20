-- ============================================================================
-- 2026-12-20 · 내 가사 보관함 — 인간 창작 기여도(edit_ratio) 컬럼 추가
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss · public.lyrics_notes
--   edit_ratio = AI/예시 초안 원문 대비 사용자가 직접 고친 비율 (0~100 정수, %)
--   창작 기여 증빙용. 기존 행은 default 0 으로 채워진다.
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회.
--       재실행해도 안전(idempotent).
-- ============================================================================

ALTER TABLE public.lyrics_notes ADD COLUMN IF NOT EXISTS edit_ratio integer default 0;

comment on column public.lyrics_notes.edit_ratio is
  '초안 원문 대비 사용자가 직접 고친 비율 (0~100 정수, %) — 창작 기여 증빙용';

-- 0~100 범위 밖의 값은 저장하지 않는다 (기존 음수·100 초과 행이 있으면 NOT VALID 로 건너뜀)
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'lyrics_notes_edit_ratio_range'
  ) then
    alter table public.lyrics_notes
      add constraint lyrics_notes_edit_ratio_range
      check (edit_ratio is null or (edit_ratio between 0 and 100)) not valid;
  end if;
end $$;
