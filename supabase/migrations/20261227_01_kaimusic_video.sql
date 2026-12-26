-- K-AI MUSIC 완곡 가사 영상(3~5분 · 16:9 1920×1080) + 본인 유튜브 채널 자동 업로드 (Phase 1+2)
-- Supabase SQL Editor 또는 Management API(database/query)에서 실행. 여러 번 실행해도 안전(멱등).
-- 기존 표(songs·users·score_*·studio_jobs)는 건드리지 않는다. 새 표는 video_·youtube_ 접두사만 만든다.
--
-- 한도 숫자를 바꾸려면 video_plans 표의 숫자만 고치면 바로 적용된다.
--   예: update public.video_plans set monthly_limit = 5 where plan = 'general';
-- R2 저장은 videos/ 접두사 + 30일 TTL(수명주기 정책)이며, video_jobs.expires_at 열에 만료 시각을 함께 기록한다.

-- ① 한도 숫자표 -----------------------------------------------------------------
create table if not exists public.video_plans (
  plan text primary key,                                      -- free | general | silver | gold
  label text not null,
  monthly_limit int not null check (monthly_limit >= 0),      -- 월 포함 곡 수: 무료 1 · 일반 5 · 실버 10 · 골드 15
  daily_limit int not null default 3 check (daily_limit >= 0),-- 24시간 접수 캡(실패 포함) — 폭주 방지 (관리자 제외)
  hard_cap int not null default 1 check (hard_cap >= 0),      -- 월 상한(포함+추가) — 운영 상한 숫자
  whisper_allowed boolean not null default false,             -- (Phase 3 옵션 자리)
  youtube_allowed boolean not null default false,             -- 유튜브 자동 업로드 허용 여부(무료는 불가)
  watermark boolean not null default true,                    -- 완곡 영상 워터마크 표시 여부
  price_krw int not null default 0
);

insert into public.video_plans(plan, label, monthly_limit, daily_limit, hard_cap, whisper_allowed, youtube_allowed, watermark, price_krw) values
  ('free',    '무료', 1,  3, 1,  false, false, true,  0),
  ('general', '일반', 5,  3, 15, false, true,  false, 10000),
  ('silver',  '실버', 10, 3, 30, false, true,  false, 15000),
  ('gold',    '골드', 15, 3, 50, false, true,  false, 20000)
on conflict (plan) do nothing;

-- ② 완곡 렌더 작업 ----------------------------------------------------------------
create table if not exists public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  title text not null,
  artist text not null default '',
  lyrics text not null default '',
  lyrics_en text not null default '',
  sync jsonb not null default '{}'::jsonb,                    -- {mode:'lrc'|'manual'|'even', lines:[{t,end,text,text_en}]}
  options jsonb not null default '{}'::jsonb,                 -- {bg:'gradient1..4'|'cover'|'video', font:'pretendard'|'myeongjo', preset:'medium', watermark:bool}
  path text not null default 'auto' check (path in ('auto', 'bg_video', 'complete')),
  source_key text,                                            -- 경로 ② 배경 영상 / ③ 완성본 원본의 R2 키(videos/uploads/...)
  spec_hash text,                                             -- 같은 곡·같은 사양 24시간 캐시 판별용
  status text not null default 'queued' check (status in ('queued', 'done', 'failed')),
  charged boolean not null default false,                     -- true 면 횟수 1회 사용
  error_code text,
  result jsonb,                                               -- {mp4_key, thumb_key, bytes, width, height, duration_sec, seconds, sha256, probe?}
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz not null default (now() + interval '30 days')   -- R2 videos/ 30일 보관(TTL 정책과 함께 기록)
);
create index if not exists video_jobs_user on public.video_jobs(user_id, created_at desc);
create index if not exists video_jobs_user_song on public.video_jobs(user_id, song_id, created_at desc);
create index if not exists video_jobs_user_spec on public.video_jobs(user_id, song_id, spec_hash, created_at desc);
create index if not exists video_jobs_queued on public.video_jobs(status, created_at);

-- ③ 유튜브 연결 — refresh_token 은 AES-256-GCM 암호문만 저장한다(평문 저장 금지) ----
create table if not exists public.youtube_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  channel_id text,
  channel_title text,
  scope text not null default '',
  token_enc text not null,
  token_iv text not null,
  token_tag text not null,
  status text not null default 'connected' check (status in ('connected', 'reauth_required', 'revoked')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ④ 유튜브 업로드 기록 — API 유래 값(video_id)은 30일 뒤 폐기(크론) -----------------
create table if not exists public.youtube_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.video_jobs(id) on delete cascade,
  video_id text,
  privacy_status text not null default 'private' check (privacy_status in ('private', 'unlisted', 'public')),
  title text not null default '',
  status text not null default 'pending' check (status in ('pending', 'uploading', 'done', 'failed')),
  error_code text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  verified_at timestamptz
);
create index if not exists youtube_uploads_user on public.youtube_uploads(user_id, created_at desc);
create index if not exists youtube_uploads_job on public.youtube_uploads(job_id, created_at desc);
create index if not exists youtube_uploads_created on public.youtube_uploads(created_at);

-- ⑤ OAuth state(PKCE verifier 포함) — 10분 만료 · 1회용 -----------------------------
create table if not exists public.youtube_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_verifier text not null,
  song_id uuid,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists youtube_oauth_states_user on public.youtube_oauth_states(user_id);

-- RLS · 권한 ---------------------------------------------------------------------
alter table public.video_plans enable row level security;
alter table public.video_jobs enable row level security;
alter table public.youtube_connections enable row level security;
alter table public.youtube_uploads enable row level security;
alter table public.youtube_oauth_states enable row level security;

drop policy if exists video_plans_read on public.video_plans;
create policy video_plans_read on public.video_plans for select using (true);

drop policy if exists video_jobs_own on public.video_jobs;
create policy video_jobs_own on public.video_jobs for select using (auth.uid() = user_id);

drop policy if exists youtube_uploads_own on public.youtube_uploads;
create policy youtube_uploads_own on public.youtube_uploads for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate on public.video_plans, public.video_jobs, public.youtube_connections, public.youtube_uploads, public.youtube_oauth_states from anon, authenticated;
revoke all on public.video_plans, public.video_jobs, public.youtube_connections, public.youtube_uploads, public.youtube_oauth_states from public;
grant select on public.video_plans, public.video_jobs, public.youtube_uploads to anon, authenticated;
grant all on public.video_plans, public.video_jobs, public.youtube_connections, public.youtube_uploads, public.youtube_oauth_states to service_role;
-- youtube_connections(암호문 포함)·youtube_oauth_states 는 화면(anon/authenticated)에 열지 않는다 — service_role 전용.

-- 남은 횟수 · 오늘 접수 수 · 동시 작업 여부 -----------------------------------------
-- 달력 월(매월 1일 0시 KST ~ 다음 달 1일 0시 KST). 실패한 작업·30분 넘은 미완성 작업은 세지 않는다.
-- 관리자(role='admin' 또는 saver308@gmail.com)는 한도 없음(unlimited=true, watermark=false).
create or replace function public.video_quota(p_user uuid, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare u record; p public.video_plans; s timestamptz; e timestamptz; used int; dused int; run int; adm boolean; pl text;
begin
  select id, plan, role, email into u from public.users where id = p_user;
  adm := coalesce(u.role = 'admin' or lower(u.email) = 'saver308@gmail.com', false);
  pl := case when u.plan in ('general', 'silver', 'gold') then u.plan else 'free' end;
  select * into p from public.video_plans where plan = pl;
  if not found then select * into p from public.video_plans where plan = 'free'; end if;
  s := (date_trunc('month', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
  e := ((date_trunc('month', p_now at time zone 'Asia/Seoul') + interval '1 month') at time zone 'Asia/Seoul');
  select count(*) into used from public.video_jobs j
   where j.user_id = p_user and j.charged
     and (j.status = 'done' or (j.status = 'queued' and j.created_at >= p_now - interval '30 minutes'))
     and j.created_at >= s and j.created_at < e;
  select count(*) into dused from public.video_jobs j
   where j.user_id = p_user and j.created_at > p_now - interval '24 hours';
  select count(*) into run from public.video_jobs j
   where j.user_id = p_user and j.status = 'queued' and j.created_at >= p_now - interval '30 minutes';
  return jsonb_build_object(
    'plan', pl,
    'label', coalesce(p.label, '무료'),
    'admin', adm,
    'unlimited', adm,
    'limit', case when adm then null else coalesce(p.monthly_limit, 0) end,
    'used', used,
    'left', case when adm then null else greatest(0, coalesce(p.monthly_limit, 0) - used) end,
    'hard_cap', case when adm then null else coalesce(p.hard_cap, 0) end,
    'daily_limit', case when adm then null else coalesce(p.daily_limit, 0) end,
    'daily_used', dused,
    'daily_left', case when adm then null else greatest(0, coalesce(p.daily_limit, 0) - dused) end,
    'running', run,
    'watermark', case when adm then false else coalesce(p.watermark, true) end,
    'youtube_allowed', adm or coalesce(p.youtube_allowed, false),
    'whisper_allowed', adm or coalesce(p.whisper_allowed, false),
    'price_krw', coalesce(p.price_krw, 0),
    'resets_at', e
  );
end $$;

-- 30분 넘게 끝나지 않은 작업을 실패로 정리한다(횟수는 charged=false 로 돌려준다).
create or replace function public.video_sweep(p_user uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.video_jobs set status = 'failed', error_code = 'timeout', finished_at = now(), charged = false
   where user_id = p_user and status = 'queued' and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count; return n;
end $$;

-- 크론용 — 모든 회원의 30분 초과 queued 작업 정리
create or replace function public.video_sweep_all()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.video_jobs set status = 'failed', error_code = 'timeout', finished_at = now(), charged = false
   where status = 'queued' and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count; return n;
end $$;

-- 작업 접수 + 횟수 차감을 한 번에 처리한다. 버튼을 연달아 눌러도 한도를 넘길 수 없다.
-- 같은 곡 + 같은 사양(spec_hash)으로 24시간 안에 완성한 작업이 있으면 그 결과를 다시 쓴다(원가 0 · 횟수 미차감).
create or replace function public.video_reserve(
  p_user uuid, p_song uuid, p_title text, p_artist text, p_lyrics text, p_lyrics_en text,
  p_sync jsonb, p_options jsonb, p_path text, p_source_key text, p_spec_hash text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q jsonb; adm boolean; reused public.video_jobs; v_charge boolean := true; j uuid; v_path text := coalesce(p_path, 'auto');
begin
  if p_consent is not true then return jsonb_build_object('ok', false, 'code', 'need_consent'); end if;
  if v_path not in ('auto', 'bg_video', 'complete') then return jsonb_build_object('ok', false, 'code', 'bad_request'); end if;
  perform pg_advisory_xact_lock(hashtextextended('video:' || p_user::text, 0));
  perform public.video_sweep(p_user);
  -- 한 회원이 동시에 한 건만
  if exists (select 1 from public.video_jobs where user_id = p_user and status = 'queued') then
    return jsonb_build_object('ok', false, 'code', 'already_running');
  end if;
  q := public.video_quota(p_user);
  adm := (q->>'admin')::boolean;
  -- 같은 사양 24시간 캐시 재사용 (완성본 그대로 올리기는 매번 새 파일이므로 제외)
  if not adm and v_path <> 'complete' and p_spec_hash is not null and length(p_spec_hash) > 0 then
    select * into reused from public.video_jobs
     where user_id = p_user and song_id = p_song and spec_hash = p_spec_hash and status = 'done'
       and (result ? 'mp4_key') and created_at > now() - interval '24 hours'
     order by created_at desc limit 1;
    if reused.id is not null then
      return jsonb_build_object('ok', true, 'job_id', reused.id, 'charged', false, 'reuse', true, 'quota', q);
    end if;
  end if;
  if not adm then
    if (q->>'left')::int <= 0 or (q->>'used')::int >= (q->>'hard_cap')::int then
      return jsonb_build_object('ok', false, 'code', 'no_quota', 'quota', q);
    end if;
    if (q->>'daily_left')::int <= 0 then
      return jsonb_build_object('ok', false, 'code', 'too_many', 'quota', q);
    end if;
  end if;
  v_charge := not adm;
  insert into public.video_jobs(user_id, song_id, title, artist, lyrics, lyrics_en, sync, options, path, source_key, spec_hash, charged, consent_at)
  values (p_user, p_song, left(coalesce(p_title, ''), 120), left(coalesce(p_artist, ''), 120), left(coalesce(p_lyrics, ''), 12000),
          left(coalesce(p_lyrics_en, ''), 12000), coalesce(p_sync, '{}'::jsonb), coalesce(p_options, '{}'::jsonb),
          v_path, nullif(p_source_key, ''), nullif(p_spec_hash, ''), v_charge, now())
  returning id into j;
  return jsonb_build_object('ok', true, 'job_id', j, 'charged', v_charge, 'reuse', false, 'quota', public.video_quota(p_user));
end $$;

-- 렌더/검증 서버가 끝났다고 알려줄 때. 이미 끝난 작업은 다시 바꾸지 않는다.
-- 실패하면 횟수를 돌려준다(charged=false). 시간 초과로 정리한 뒤 늦게 완성본이 오면 버리지 않고 회원에게 준다.
create or replace function public.video_finish(p_job uuid, p_ok boolean, p_result jsonb, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.video_jobs
     set status = case when p_ok then 'done' else 'failed' end,
         result = coalesce(p_result, result),
         error_code = case when p_ok then null else p_error end,
         finished_at = now(),
         charged = case when p_ok then charged else false end,
         expires_at = case when p_ok then now() + interval '30 days' else expires_at end
   where id = p_job and (status = 'queued' or (p_ok and status = 'failed' and error_code = 'timeout'));
  return found;
end $$;

-- 유튜브 업로드 예약 — 연결·권한·중복·회원 하루 한도(3회)·전역 소프트 캡(하루 80곡)을 한 번에 확인한다.
create or replace function public.youtube_upload_claim(p_user uuid, p_job uuid, p_privacy text, p_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare j public.video_jobs; c public.youtube_connections; q jsonb; v_priv text := coalesce(p_privacy, 'private');
        u_recent int; g_today int; day_start timestamptz; v_id uuid;
begin
  if v_priv not in ('private', 'unlisted', 'public') then return jsonb_build_object('ok', false, 'code', 'bad_request'); end if;
  perform pg_advisory_xact_lock(hashtextextended('yt_upload:' || coalesce(p_job::text, ''), 0));
  select * into j from public.video_jobs where id = p_job and user_id = p_user;
  if not found or j.status <> 'done' or not (j.result ? 'mp4_key') then
    return jsonb_build_object('ok', false, 'code', 'not_ready'); end if;
  select * into c from public.youtube_connections where user_id = p_user;
  if not found or c.status = 'revoked' then return jsonb_build_object('ok', false, 'code', 'not_connected'); end if;
  if c.status = 'reauth_required' then return jsonb_build_object('ok', false, 'code', 'reauth_required'); end if;
  q := public.video_quota(p_user);
  if not coalesce((q->>'youtube_allowed')::boolean, false) then return jsonb_build_object('ok', false, 'code', 'youtube_not_allowed'); end if;
  if exists (select 1 from public.youtube_uploads where job_id = p_job and status in ('pending', 'uploading', 'done')) then
    return jsonb_build_object('ok', false, 'code', 'already_uploaded'); end if;
  -- 회원당 분당 1회 · 하루 3회
  if exists (select 1 from public.youtube_uploads where user_id = p_user and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'code', 'too_soon'); end if;
  select count(*) into u_recent from public.youtube_uploads where user_id = p_user and created_at > now() - interval '24 hours';
  if u_recent >= 3 then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  -- 전역 소프트 캡: 하루 80곡(기본 쿼터 100곡의 80%) — KST 자정 리셋
  day_start := (date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
  select count(*) into g_today from public.youtube_uploads
   where created_at >= day_start and status in ('pending', 'uploading', 'done');
  if g_today >= 80 then return jsonb_build_object('ok', false, 'code', 'youtube_quota'); end if;
  insert into public.youtube_uploads(user_id, job_id, privacy_status, title, status)
  values (p_user, p_job, v_priv, left(coalesce(p_title, ''), 100), 'pending') returning id into v_id;
  return jsonb_build_object('ok', true, 'upload_id', v_id);
end $$;

create or replace function public.youtube_upload_mark(p_upload uuid, p_status text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('uploading', 'pending') then return false; end if;
  update public.youtube_uploads set status = p_status where id = p_upload and status in ('pending', 'uploading');
  return found;
end $$;

create or replace function public.youtube_upload_finish(p_upload uuid, p_ok boolean, p_video_id text, p_error text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.youtube_uploads
     set status = case when p_ok then 'done' else 'failed' end,
         video_id = coalesce(nullif(p_video_id, ''), video_id),
         error_code = case when p_ok then null else p_error end,
         finished_at = now()
   where id = p_upload and status in ('pending', 'uploading');
  return found;
end $$;

-- 화면(브라우저)에서는 직접 부를 수 없고 서버 키(service_role)로만 부른다
revoke all on function public.video_quota(uuid, timestamptz), public.video_sweep(uuid), public.video_sweep_all(),
  public.video_reserve(uuid,uuid,text,text,text,text,jsonb,jsonb,text,text,text,boolean), public.video_finish(uuid,boolean,jsonb,text),
  public.youtube_upload_claim(uuid,uuid,text,text), public.youtube_upload_mark(uuid,text), public.youtube_upload_finish(uuid,boolean,text,text)
  from public, anon, authenticated;
grant execute on function public.video_quota(uuid, timestamptz), public.video_sweep(uuid), public.video_sweep_all(),
  public.video_reserve(uuid,uuid,text,text,text,text,jsonb,jsonb,text,text,text,boolean), public.video_finish(uuid,boolean,jsonb,text),
  public.youtube_upload_claim(uuid,uuid,text,text), public.youtube_upload_mark(uuid,text), public.youtube_upload_finish(uuid,boolean,text,text)
  to service_role;

-- Supabase PostgREST 스키마 캐시 새로고침
notify pgrst, 'reload schema';
