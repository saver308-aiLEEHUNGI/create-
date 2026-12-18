-- ============================================================================
--  2026-12-18 · 유료 전환 의향 설문 — 선호 요금제(plan_choice) 컬럼 추가
--
--  대상: Supabase 프로젝트 yakvluktnfudwmzmpiss (k-aimusic)
--  실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회 실행.
--        재실행해도 안전하다.
--
--  · beta_surveys.plan_choice : 찬성(willing=true) 응답자가 고른 요금제
--       'starter' | 'pro'  /  반대 응답자·기존 응답은 null
--  · v_beta_survey_summary     : 기존 집계에 선호 요금제 건수(plan_counts)를 추가
-- ============================================================================

alter table public.beta_surveys add column if not exists plan_choice text;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'beta_survey_plan_valid'
       and conrelid = 'public.beta_surveys'::regclass
  ) then
    alter table public.beta_surveys
      add constraint beta_survey_plan_valid
      check (plan_choice is null or plan_choice in ('starter', 'pro'));
  end if;
end $$;

comment on column public.beta_surveys.plan_choice is
  '찬성 응답자 선호 요금제 — starter / pro, 반대 응답자는 null';

create or replace view public.v_beta_survey_summary as
with base as (
  select * from public.beta_surveys
),
reason_counts as (
  select r.reason, count(*)::integer as cnt
  from base b, unnest(b.reasons) as r(reason)
  group by r.reason
),
plan_counts as (
  select b.plan_choice as plan, count(*)::integer as cnt
  from base b
  where b.willing and b.plan_choice in ('starter', 'pro')
  group by b.plan_choice
)
select
  (select count(*)::integer from base) as total,
  (select count(*)::integer from base where willing) as willing_count,
  (select count(*)::integer from base where not willing) as unwilling_count,
  (select coalesce(jsonb_object_agg(reason, cnt), '{}'::jsonb) from reason_counts) as reason_counts,
  (select coalesce(jsonb_object_agg(plan, cnt), '{}'::jsonb) from plan_counts) as plan_counts;

grant select on public.v_beta_survey_summary to authenticated, service_role;

comment on view public.v_beta_survey_summary is
  '유료 전환 의향 설문 자동 집계 — 총 응답·찬성/반대 수·이유별 건수·선호 요금제 건수';
