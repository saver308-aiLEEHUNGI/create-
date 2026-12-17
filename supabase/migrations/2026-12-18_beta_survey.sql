-- ============================================================================
--  2026-12-18 · 유료 전환 의향 설문(beta_surveys) + service_role 권한 복구
--
--  대상: Supabase 프로젝트 yakvluktnfudwmzmpiss (k-aimusic)
--  실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회 실행.
--        재실행해도 안전하다.
--
--  · beta_surveys : 회원 1인 1응답. 2회 사용 후 3번째 업로드·실행 시 설문 게이트.
--                   willing(찬성/반대) · reasons(이유 코드 배열) · comment(한 줄) · usage_count.
--  · v_beta_survey_summary : 총 응답·찬성/반대 수·이유별 건수를 한 행으로 집계.
--  · grant : 서버(service_role)가 테이블을 읽고 쓸 수 있도록 권한을 준다.
--            (schema.sql 의 grant 절이 authenticated 만 부여해, 배포된 서버가
--             'permission denied for table users' 로 실패하던 문제를 함께 고친다)
-- ============================================================================

-- ------------------------------------------------------------ beta_surveys ----
create table if not exists public.beta_surveys (
  id uuid primary key default gen_random_uuid(),
  /** 회원 1인 1응답 */
  user_id uuid not null unique references public.users (id) on delete cascade,
  /** true = 유료 전환 후에도 계속 이용할 의향 있음 / false = 무료일 때만 이용 */
  willing boolean not null,
  /** 이유 코드 배열 — 찬성: quality·distribution·price_value / 반대: no_difference·free_alternative·rare_use_cost */
  reasons text[] not null default '{}'::text[],
  /** 선택 사항: 한 줄 기타 의견 */
  comment text check (comment is null or char_length(comment) <= 300),
  /** 응답 시점의 누적 사용 횟수(감사·분석용) */
  usage_count integer not null default 0 check (usage_count >= 0),
  created_at timestamptz not null default now(),
  /** 찬성/반대에 맞는 이유 코드만 저장한다 (DB 레벨 방어) */
  constraint beta_survey_reasons_valid check (
    reasons <@ (
      case
        when willing then array['quality', 'distribution', 'price_value']::text[]
        else array['no_difference', 'free_alternative', 'rare_use_cost']::text[]
      end
    )
  )
);

create index if not exists beta_surveys_created_idx on public.beta_surveys (created_at desc);
create index if not exists beta_surveys_willing_idx on public.beta_surveys (willing);

comment on table public.beta_surveys is '유료 전환 의향 설문 — 2회 사용 후 3번째 업로드 시 1회 노출, 회원 1인 1응답';
comment on column public.beta_surveys.willing is 'true = 유료 이용 의향 있음, false = 무료일 때만 이용';
comment on column public.beta_surveys.reasons is '이유 코드 배열 (찬성 3종 / 반대 3종)';

-- ------------------------------------------------------------------ grants ----
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;

-- --------------------------------------------------------------------- RLS ----
alter table public.beta_surveys enable row level security;

drop policy if exists beta_surveys_select_own on public.beta_surveys;
create policy beta_surveys_select_own on public.beta_surveys for select
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists beta_surveys_insert_own on public.beta_surveys;
create policy beta_surveys_insert_own on public.beta_surveys for insert
  with check (auth.uid() = user_id);

-- ------------------------------------------------------------------- view ----
create or replace view public.v_beta_survey_summary as
with base as (
  select * from public.beta_surveys
),
reason_counts as (
  select r.reason, count(*)::integer as cnt
  from base b, unnest(b.reasons) as r(reason)
  group by r.reason
)
select
  (select count(*)::integer from base) as total,
  (select count(*)::integer from base where willing) as willing_count,
  (select count(*)::integer from base where not willing) as unwilling_count,
  (select coalesce(jsonb_object_agg(reason, cnt), '{}'::jsonb) from reason_counts) as reason_counts;

grant select on public.v_beta_survey_summary to authenticated, service_role;

comment on view public.v_beta_survey_summary is '유료 전환 의향 설문 자동 집계 — 총 응답·찬성/반대 수·이유별 건수';
