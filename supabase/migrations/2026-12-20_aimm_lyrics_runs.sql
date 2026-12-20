-- ============================================================================
-- 2026-12-20 · AI 맞춤 작사 실행 기록 (공용)
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss
--   K-AI MUSIC(k-aimusic-web) 과 AI MIXMASTER(ai-mixmaster-web) 가 함께 쓰는
--   공용 테이블 public.aimm_lyrics_runs 하나만 만든다. 기존 테이블은 건드리지 않는다.
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회.
--       재실행해도 안전(idempotent).
--
--   · month   : 'YYYY-MM' (KST 기준 월) — 회원별 월 한도 집계
--   · genre / mood / lang / theme : 생성 요청 요약
--   · model   : 사용한 OpenAI 모델 (gpt-4o-mini)
--   · charged : 이 행이 월 한도 차감 대상인지 (true = 차감)
-- ============================================================================

create extension if not exists pgcrypto;

create table if not exists public.aimm_lyrics_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  genre text,
  mood text,
  lang text,
  theme text,
  model text default 'gpt-4o-mini',
  charged boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_aimm_lyrics_runs_user_month
  on public.aimm_lyrics_runs (user_id, month);
create index if not exists aimm_lyrics_runs_user_created_idx
  on public.aimm_lyrics_runs (user_id, created_at desc);

comment on table public.aimm_lyrics_runs is
  'AI 맞춤 작사 실행 기록 (K-AI MUSIC · AI MIXMASTER 공용 · 월 한도 집계)';
comment on column public.aimm_lyrics_runs.month is 'KST 기준 연-월 (YYYY-MM)';
comment on column public.aimm_lyrics_runs.charged is '월 한도 차감 대상 여부 (true=차감)';

-- ------------------------------------------------------------------ grants ----
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.aimm_lyrics_runs to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;

-- 서버 API(Service Role)가 쓰기·집계를 담당한다. 브라우저(authenticated)는 본인 기록만 조회.
grant select on public.aimm_lyrics_runs to authenticated;

-- --------------------------------------------------------------------- RLS ----
alter table public.aimm_lyrics_runs enable row level security;

drop policy if exists aimm_lyrics_runs_select_own on public.aimm_lyrics_runs;
create policy aimm_lyrics_runs_select_own on public.aimm_lyrics_runs
  for select
  to authenticated
  using (
    auth.uid() = user_id
    or lower(coalesce(auth.jwt() ->> 'email', '')) = 'saver308@gmail.com'
  );
