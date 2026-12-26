-- K-AI MUSIC 악보 기능 (전 회원 무료 · 월 5곡 · 사이트에서 직접 고쳐 저장)
-- Supabase SQL Editor 또는 Management API(database/query)에서 1회 실행. 여러 번 실행해도 안전(멱등).
-- 월 횟수를 바꾸려면 score_plans 표의 'free' 행 monthly_limit 숫자만 바꾸면 바로 적용된다.
--   예: update public.score_plans set monthly_limit = 10 where plan = 'free';

create table if not exists public.score_plans (
  plan text primary key,
  label text not null,
  monthly_limit int not null check (monthly_limit >= 0),        -- 회원 1명당 한 달(매월 1일 0시 KST 기준) 곡 수. 0 이면 이번 달 사용 불가
  trial_total int not null default 0 check (trial_total >= 0)   -- 사용하지 않음(호환용 열)
);
-- 등급 구분 없이 전 회원 무료. 숫자를 바꿔 쓰실 수 있게 이미 있으면 덮어쓰지 않는다.
insert into public.score_plans(plan, label, monthly_limit, trial_total) values ('free', '무료', 5, 0)
on conflict (plan) do nothing;
update public.score_plans set label = '무료' where plan = 'free' and label = '무료회원';

create table if not exists public.score_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  track_key text not null,                        -- 곡 번호(songs.id)
  title text not null,
  lyrics text not null default '',
  options jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued','done','failed')),
  charged boolean not null,                       -- true 면 횟수 1회 사용
  error_code text,
  result jsonb,                                   -- 완성 결과(초안 score_json 포함). 원본 초안은 항상 여기 보존된다
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists score_jobs_user on public.score_jobs(user_id, created_at desc);
create index if not exists score_jobs_user_track on public.score_jobs(user_id, track_key, created_at desc);

-- 회원이 사이트에서 고친 수정본. job 당 1행. 원본 초안은 score_jobs.result 에 그대로 남는다(되돌리기).
create table if not exists public.score_edits (
  job_id uuid primary key references public.score_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  score_json jsonb not null,
  revised int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists score_edits_user on public.score_edits(user_id);

alter table public.score_plans enable row level security;
alter table public.score_jobs enable row level security;
alter table public.score_edits enable row level security;

drop policy if exists score_plans_read on public.score_plans;
create policy score_plans_read on public.score_plans for select using (true);
drop policy if exists score_jobs_own on public.score_jobs;
create policy score_jobs_own on public.score_jobs for select using (auth.uid() = user_id);
drop policy if exists score_edits_own on public.score_edits;
create policy score_edits_own on public.score_edits for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate on public.score_plans, public.score_jobs, public.score_edits from anon, authenticated;
revoke all on public.score_plans, public.score_jobs, public.score_edits from public;
grant select on public.score_plans, public.score_jobs, public.score_edits to anon, authenticated;
grant all on public.score_plans, public.score_jobs, public.score_edits to service_role;

-- 남은 횟수. 달력 월(매월 1일 0시 KST ~ 다음 달 1일 0시 KST) 기준. 실패한 작업·30분 넘은 미완성 작업은 세지 않는다.
create or replace function public.score_quota(p_user uuid, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.score_plans; s timestamptz; e timestamptz; used int; lim int;
begin
  select * into p from public.score_plans where plan = 'free';
  if not found then lim := 0; else lim := p.monthly_limit; end if;
  s := (date_trunc('month', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
  e := ((date_trunc('month', p_now at time zone 'Asia/Seoul') + interval '1 month') at time zone 'Asia/Seoul');
  select count(*) into used from public.score_jobs j
   where j.user_id = p_user and j.charged
     and (j.status = 'done' or (j.status = 'queued' and j.created_at >= p_now - interval '30 minutes'))
     and j.created_at >= s and j.created_at < e;
  return jsonb_build_object('plan', 'free', 'label', coalesce(p.label, '무료'), 'limit', lim, 'used', used,
                            'left', greatest(0, lim - used), 'resets_at', e);
end $$;

-- 작업 접수 + 횟수 차감을 한 번에 처리한다. 버튼을 연달아 눌러도 횟수를 넘길 수 없다.
create or replace function public.score_reserve(p_user uuid, p_track text, p_title text, p_lyrics text, p_options jsonb, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q jsonb; paid public.score_jobs; free_used int; v_charge boolean := true; j uuid;
begin
  if p_consent is not true then return jsonb_build_object('ok', false, 'code', 'need_consent'); end if;
  perform pg_advisory_xact_lock(hashtextextended('score:' || p_user::text, 0));
  -- 30분 넘게 끝나지 않은 작업은 실패로 처리하고 횟수를 돌려준다
  update public.score_jobs set status='failed', error_code='timeout', finished_at=now()
   where user_id = p_user and status='queued' and created_at < now() - interval '30 minutes';
  -- 한 회원이 동시에 한 곡만
  if exists (select 1 from public.score_jobs where user_id = p_user and status='queued') then
    return jsonb_build_object('ok', false, 'code', 'already_running'); end if;
  -- 같은 곡은 처음 만든 뒤 3번까지 다시 만들어도 차감하지 않는다 (성공한 작업만 센다)
  select * into paid from public.score_jobs where user_id = p_user and track_key = p_track and charged and status='done' order by created_at desc limit 1;
  if paid.id is not null then
    select count(*) into free_used from public.score_jobs where user_id = p_user and track_key = p_track and not charged and status='done' and created_at > paid.created_at;
    if free_used < 3 then v_charge := false; end if;
  end if;
  q := public.score_quota(p_user);
  if v_charge and (q->>'left')::int <= 0 then return jsonb_build_object('ok', false, 'code', 'no_quota', 'quota', q); end if;
  insert into public.score_jobs(user_id, track_key, title, lyrics, options, charged, consent_at)
  values (p_user, p_track, left(p_title, 80), left(coalesce(p_lyrics,''), 8000), coalesce(p_options,'{}'), v_charge, now()) returning id into j;
  return jsonb_build_object('ok', true, 'job_id', j, 'charged', v_charge, 'quota', public.score_quota(p_user));
end $$;

-- 변환 서버가 끝났다고 알려줄 때. 이미 끝난 작업은 다시 바꾸지 않는다.
create or replace function public.score_finish(p_job uuid, p_ok boolean, p_result jsonb, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.score_jobs set status = case when p_ok then 'done' else 'failed' end, result = p_result, error_code = p_error, finished_at = now()
   where id = p_job and status = 'queued';
  return found;
end $$;

-- 화면(브라우저)에서는 직접 부를 수 없고 서버 키(service_role)로만 부른다
revoke all on function public.score_quota(uuid, timestamptz), public.score_reserve(uuid,text,text,text,jsonb,boolean), public.score_finish(uuid,boolean,jsonb,text) from public, anon, authenticated;
grant execute on function public.score_quota(uuid, timestamptz), public.score_reserve(uuid,text,text,text,jsonb,boolean), public.score_finish(uuid,boolean,jsonb,text) to service_role;

-- Supabase PostgREST 스키마 캐시 새로고침
notify pgrst, 'reload schema';
