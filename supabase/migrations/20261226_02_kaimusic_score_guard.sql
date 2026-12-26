-- K-AI MUSIC 악보 기능 보강 (기준 커밋 6599376). 20261226_01 을 실행한 뒤 1회 실행. 여러 번 실행해도 안전(멱등).
-- 순서: 이 SQL → Modal 재배포 → 웹(Vercel) 배포. (SQL 과 Modal 을 먼저 적용해도 지금 배포된 웹은 그대로 동작한다)
--
-- 한도를 바꾸려면 숫자만 고치면 바로 적용된다.
--   예: update public.score_plans set daily_saves = 60 where plan = 'free';

alter table public.score_plans add column if not exists daily_jobs   int not null default 12 check (daily_jobs >= 0);    -- 24시간 동안 접수 수(실패 포함)
alter table public.score_plans add column if not exists hourly_saves int not null default 20 check (hourly_saves >= 0);  -- 1시간 동안 편집 저장 수
alter table public.score_plans add column if not exists daily_saves  int not null default 40 check (daily_saves >= 0);   -- 24시간 동안 편집 저장 수

-- 수정본 파일은 scores/{job}/{file_rev}/... 에 따로 저장한다. 원본 파일(scores/{job}/...)은 덮어쓰지 않는다.
-- base_dirty = true : 예전 방식으로 저장해 원본 파일이 이미 덮어써진 행. 되돌릴 때 원본을 한 번 다시 그린다.
alter table public.score_edits add column if not exists file_rev uuid;
alter table public.score_edits add column if not exists base_dirty boolean not null default true;

create table if not exists public.score_renders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.score_jobs(id) on delete cascade,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean
);
create index if not exists score_renders_user on public.score_renders(user_id, created_at desc);
create index if not exists score_renders_job on public.score_renders(job_id, created_at desc);
alter table public.score_renders enable row level security;
revoke all on public.score_renders from public, anon, authenticated;
grant all on public.score_renders to service_role;

-- 30분 넘게 끝나지 않은 작업을 실패로 정리한다. 목록을 볼 때마다 불러 '만드는 중' 에 영원히 갇히지 않게 한다.
create or replace function public.score_sweep(p_user uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.score_jobs set status='failed', error_code='timeout', finished_at=now()
   where user_id = p_user and status='queued' and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count; return n;
end $$;

-- 01 과 같고, 24시간 접수 수 제한(실패 포함)만 더했다.
create or replace function public.score_reserve(p_user uuid, p_track text, p_title text, p_lyrics text, p_options jsonb, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q jsonb; paid public.score_jobs; free_used int; v_charge boolean := true; j uuid; lim int; n int;
begin
  if p_consent is not true then return jsonb_build_object('ok', false, 'code', 'need_consent'); end if;
  perform pg_advisory_xact_lock(hashtextextended('score:' || p_user::text, 0));
  perform public.score_sweep(p_user);
  if exists (select 1 from public.score_jobs where user_id = p_user and status='queued') then
    return jsonb_build_object('ok', false, 'code', 'already_running'); end if;
  select daily_jobs into lim from public.score_plans where plan = 'free';
  select count(*) into n from public.score_jobs where user_id = p_user and created_at > now() - interval '24 hours';
  if n >= coalesce(lim, 0) then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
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

-- 시간 초과로 정리한 뒤에 늦게 완성본이 오면 버리지 않고 회원에게 준다(그 곡은 횟수를 차감하지 않는다).
create or replace function public.score_finish(p_job uuid, p_ok boolean, p_result jsonb, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.score_jobs
     set status = case when p_ok then 'done' else 'failed' end, result = p_result, error_code = p_error, finished_at = now(),
         charged = case when status = 'failed' then false else charged end
   where id = p_job and (status = 'queued' or (p_ok and status = 'failed' and error_code = 'timeout'));
  return found;
end $$;

-- 편집 저장(다시 그리기) 허가. 한 회원 동시 1건, 시간·하루 한도.
create or replace function public.score_render_claim(p_user uuid, p_job uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.score_plans; h int; d int; r uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('score_render:' || p_user::text, 0));
  if not exists (select 1 from public.score_jobs where id = p_job and user_id = p_user and status = 'done') then
    return jsonb_build_object('ok', false, 'code', 'not_done'); end if;
  if exists (select 1 from public.score_renders where user_id = p_user and finished_at is null and created_at > now() - interval '90 seconds') then
    return jsonb_build_object('ok', false, 'code', 'save_busy'); end if;
  select * into p from public.score_plans where plan = 'free';
  select count(*) filter (where created_at > now() - interval '1 hour'), count(*) into h, d
    from public.score_renders where user_id = p_user and created_at > now() - interval '24 hours';
  if h >= coalesce(p.hourly_saves, 0) or d >= coalesce(p.daily_saves, 0) then
    return jsonb_build_object('ok', false, 'code', 'save_limit'); end if;
  insert into public.score_renders(user_id, job_id) values (p_user, p_job) returning id into r;
  return jsonb_build_object('ok', true, 'render_id', r);
end $$;

-- 다시 그린 파일이 저장소에 올라간 것을 확인한 뒤에만 부른다. 수정본 내용과 파일 위치를 한 번에 바꾼다.
create or replace function public.score_render_commit(p_render uuid, p_score jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.score_renders; old uuid; e public.score_edits;
begin
  select * into r from public.score_renders where id = p_render and finished_at is null for update;
  if not found or exists (select 1 from public.score_renders where job_id = r.job_id and created_at > r.created_at) then
    return jsonb_build_object('ok', false, 'code', 'stale'); end if;
  select file_rev into old from public.score_edits where job_id = r.job_id;
  insert into public.score_edits as t (job_id, user_id, score_json, revised, file_rev, base_dirty)
  values (r.job_id, r.user_id, p_score, 1, r.id, false)
  on conflict (job_id) do update set score_json = excluded.score_json, revised = t.revised + 1, file_rev = excluded.file_rev, updated_at = now()
  returning * into e;
  update public.score_renders set finished_at = now(), ok = true where id = r.id;
  return jsonb_build_object('ok', true, 'revised', e.revised, 'updated_at', e.updated_at, 'old_rev', old);
end $$;

create or replace function public.score_render_end(p_render uuid, p_ok boolean)
returns void language sql security definer set search_path = '' as $$
  update public.score_renders set finished_at = now(), ok = p_ok where id = p_render and finished_at is null;
$$;

revoke all on function public.score_sweep(uuid), public.score_reserve(uuid,text,text,text,jsonb,boolean), public.score_finish(uuid,boolean,jsonb,text),
  public.score_render_claim(uuid,uuid), public.score_render_commit(uuid,jsonb), public.score_render_end(uuid,boolean) from public, anon, authenticated;
grant execute on function public.score_sweep(uuid), public.score_reserve(uuid,text,text,text,jsonb,boolean), public.score_finish(uuid,boolean,jsonb,text),
  public.score_render_claim(uuid,uuid), public.score_render_commit(uuid,jsonb), public.score_render_end(uuid,boolean) to service_role;

notify pgrst, 'reload schema';
