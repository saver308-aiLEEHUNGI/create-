-- ============================================================================
-- 2026-12-20 · 내 가사 · 프롬프트 보관함 (날짜별 저장)
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss
--   K-AI MUSIC 스튜디오의 Suno용 프롬프트 도우미에서 [💾 내 방에 저장]한
--   제목·가사·스타일 프롬프트·제외 태그를 회원별로 보관한다.
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회.
--       재실행해도 안전(idempotent).
--
--   · source : 'ai' = AI 맞춤 작사 결과 / 'template' = 예시·템플릿 가사
--   · 쓰기·조회·삭제는 서버 API(/api/lyrics-notes, Service Role)가 담당하고,
--     아래 RLS 는 브라우저가 anon key 로 직접 접근하더라도 본인 것만
--     조회·추가·수정·삭제할 수 있게 하는 2차 방어선이다.
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.lyrics_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  lyrics text not null default '',
  style_prompt text not null default '',
  exclude_styles text not null default '',
  genre text,
  mood text,
  source text not null default 'template' check (source in ('ai', 'template')),
  created_at timestamptz not null default now()
);

create index if not exists lyrics_notes_user_created_idx
  on public.lyrics_notes (user_id, created_at desc);

comment on table public.lyrics_notes is
  'K-AI MUSIC 내 가사 · 프롬프트 보관함 (날짜별 저장 · 본인만 CRUD)';
comment on column public.lyrics_notes.source is 'ai = AI 맞춤 작사, template = 예시·템플릿 가사';
comment on column public.lyrics_notes.style_prompt is 'Suno용 Style Prompt (영문)';
comment on column public.lyrics_notes.exclude_styles is 'Suno용 Exclude Styles (피해야 할 태그)';

-- ------------------------------------------------------------------ grants ----
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.lyrics_notes to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;

-- 브라우저가 anon key + 로그인 토큰으로 직접 접근할 때의 최소 권한 (본인 행만)
grant select, insert, update, delete on public.lyrics_notes to authenticated;

-- --------------------------------------------------------------------- RLS ----
alter table public.lyrics_notes enable row level security;

drop policy if exists lyrics_notes_select_own on public.lyrics_notes;
create policy lyrics_notes_select_own on public.lyrics_notes
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists lyrics_notes_insert_own on public.lyrics_notes;
create policy lyrics_notes_insert_own on public.lyrics_notes
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists lyrics_notes_update_own on public.lyrics_notes;
create policy lyrics_notes_update_own on public.lyrics_notes
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists lyrics_notes_delete_own on public.lyrics_notes;
create policy lyrics_notes_delete_own on public.lyrics_notes
  for delete
  to authenticated
  using (auth.uid() = user_id);
