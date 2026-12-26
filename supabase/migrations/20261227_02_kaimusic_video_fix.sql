-- K-AI MUSIC 완곡 가사 영상·유튜브 보강 (독립 검증 후 수정). 20261227_01 다음에 실행. 여러 번 실행해도 안전(멱등).
-- 배포 순서: ① 이 SQL → ② Modal 재배포 → ③ 웹 배포  (기존 웹이 새 함수를 그대로 부를 수 있게 만들었다)

-- ① R2 파일 장부 — 발급한 업로드 자리·결과 파일을 모두 적어 두고, 지울 때가 된 것을 크론이 빠짐없이 지운다.
--    (작업에 쓰이지 않은 업로드 · 실패 작업 원본 · 경로② 배경 영상 · 커버가 영구히 남던 문제)
--    회원 탈퇴·작업 삭제 뒤에도 파일을 지울 수 있어야 하므로 외래키를 걸지 않는다.
create table if not exists public.video_files (
  key text primary key check (key like 'videos/%'),
  user_id uuid not null,
  kind text not null check (kind in ('bg_video', 'complete', 'cover', 'output')),
  bytes bigint not null default 0,
  created_at timestamptz not null default now(),
  delete_after timestamptz not null default (now() + interval '2 days')
);
create index if not exists video_files_due on public.video_files(delete_after);
create index if not exists video_files_user on public.video_files(user_id, created_at desc);

-- ② 유튜브 업로드 횟수 장부 — 연결 해제로 기록을 지워도 하루 한도가 초기화되지 않게 한다. (API 유래 값 없음 · 2일 보관)
create table if not exists public.youtube_upload_usage (
  upload_id uuid primary key,
  user_id uuid not null,
  job_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists youtube_upload_usage_time on public.youtube_upload_usage(created_at);

-- ③ AI 번역 하루 횟수
create table if not exists public.video_translate_usage (
  user_id uuid not null,
  day date not null,
  n int not null default 0,
  primary key (user_id, day)
);

alter table public.video_files enable row level security;
alter table public.youtube_upload_usage enable row level security;
alter table public.video_translate_usage enable row level security;
revoke all on public.video_files, public.youtube_upload_usage, public.video_translate_usage from public, anon, authenticated;
grant all on public.video_files, public.youtube_upload_usage, public.video_translate_usage to service_role;
-- 암호문·OAuth state 표는 SELECT 권한 자체를 회수한다 (RLS 로 0행이지만 권한도 닫는다)
revoke all on public.youtube_connections, public.youtube_oauth_states from public, anon, authenticated;

-- 업로드 자리 발급: 회원당 24시간 20개 · 합계 5GB
create or replace function public.video_upload_issue(p_user uuid, p_key text, p_kind text, p_bytes bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n int; b bigint;
begin
  if p_kind not in ('bg_video', 'complete', 'cover') or coalesce(p_bytes, 0) <= 0 then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('video_upload:' || p_user::text, 0));
  select count(*), coalesce(sum(bytes), 0) into n, b from public.video_files
   where user_id = p_user and kind <> 'output' and created_at > now() - interval '24 hours';
  if n >= 20 or b + p_bytes > 5368709120 then return false; end if;
  insert into public.video_files(key, user_id, kind, bytes) values (p_key, p_user, p_kind, p_bytes);
  return true;
end $$;

-- 작업이 접수되면 결과 파일 자리를 장부에 적고, 완성되면 만료일에 맞추고, 행이 사라지면 바로 지울 차례로 돌린다.
create or replace function public.video_jobs_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.video_files set delete_after = now()
     where key in ('videos/' || old.id || '/video.mp4', 'videos/' || old.id || '/thumb.jpg', old.result->>'mp4_key', old.source_key);
    return old;
  end if;
  if tg_op = 'INSERT' then
    insert into public.video_files(key, user_id, kind)
    values ('videos/' || new.id || '/video.mp4', new.user_id, 'output'), ('videos/' || new.id || '/thumb.jpg', new.user_id, 'output')
    on conflict (key) do nothing;
  end if;
  if new.status = 'done' then
    update public.video_files set delete_after = new.expires_at
     where key in ('videos/' || new.id || '/thumb.jpg', new.result->>'mp4_key');
  end if;
  return new;
end $$;
drop trigger if exists video_jobs_files_t on public.video_jobs;
create trigger video_jobs_files_t after insert or delete or update of status, expires_at on public.video_jobs
  for each row execute function public.video_jobs_files();

-- 기존 작업 소급 등록 (작업 행이 없는 옛 업로드 파일은 R2 화면의 videos/uploads/ 에서 직접 확인)
insert into public.video_files(key, user_id, kind, created_at, delete_after)
select k.key, j.user_id, 'output', j.created_at,
       case when j.status = 'done' and k.key is distinct from (case when j.path = 'bg_video' then j.source_key end) then j.expires_at
            else j.created_at + interval '2 days' end
  from public.video_jobs j
  cross join lateral (values ('videos/' || j.id || '/video.mp4'), ('videos/' || j.id || '/thumb.jpg'), (j.source_key)) k(key)
 where k.key like 'videos/%'
on conflict (key) do nothing;

-- 만료된 작업의 다운로드 주소를 비운다 (파일은 장부 기준으로 크론이 지운다)
create or replace function public.video_expire_jobs()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.video_jobs
     set result = result || '{"mp4_key":null,"thumb_key":null,"expired":true}'::jsonb
   where status = 'done' and expires_at < now() and result->>'mp4_key' is not null;
  get diagnostics n = row_count; return n;
end $$;

-- 끝났다는 소식이 끊긴 유튜브 업로드(30분 초과)를 실패로 정리한다. 뒤늦게 성공이 오면 아래 finish 가 되살린다.
create or replace function public.video_sweep(p_user uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.youtube_uploads set status = 'failed', error_code = 'timeout', finished_at = now()
   where user_id = p_user and status in ('pending', 'uploading') and created_at < now() - interval '30 minutes';
  update public.video_jobs set status = 'failed', error_code = 'timeout', finished_at = now(), charged = false
   where user_id = p_user and status = 'queued' and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.video_sweep_all()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.youtube_uploads set status = 'failed', error_code = 'timeout', finished_at = now()
   where status in ('pending', 'uploading') and created_at < now() - interval '30 minutes';
  delete from public.youtube_upload_usage where created_at < now() - interval '2 days';
  delete from public.video_translate_usage where day < current_date - 2;
  delete from public.youtube_oauth_states where expires_at < now();
  update public.video_jobs set status = 'failed', error_code = 'timeout', finished_at = now(), charged = false
   where status = 'queued' and created_at < now() - interval '30 minutes';
  get diagnostics n = row_count; return n;
end $$;

-- 접수 응답이 끊겨 'server' 로 닫은 작업도, 실제로 완성본이 오면 회원에게 준다.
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
   where id = p_job and (status = 'queued' or (p_ok and status = 'failed' and error_code in ('timeout', 'server')));
  return found;
end $$;

-- 유튜브 업로드 예약 — 잠금을 하나로 묶어 회원 하루 3회·전역 80회가 동시 요청에도 지켜지게 한다.
-- 전역 한도는 구글 쿼터가 채워지는 태평양시간 자정 기준이고, 실패한 시도도 센다(구글도 센다).
create or replace function public.youtube_upload_claim(p_user uuid, p_job uuid, p_privacy text, p_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare j public.video_jobs; c public.youtube_connections; q jsonb; v_priv text := coalesce(p_privacy, 'private'); v_id uuid;
begin
  if v_priv not in ('private', 'unlisted', 'public') then return jsonb_build_object('ok', false, 'code', 'bad_request'); end if;
  perform pg_advisory_xact_lock(hashtextextended('yt_upload_global', 0));
  select * into j from public.video_jobs where id = p_job and user_id = p_user;
  if not found or j.status <> 'done' or j.result->>'mp4_key' is null then
    return jsonb_build_object('ok', false, 'code', 'not_ready'); end if;
  select * into c from public.youtube_connections where user_id = p_user;
  if not found or c.status = 'revoked' then return jsonb_build_object('ok', false, 'code', 'not_connected'); end if;
  if c.status = 'reauth_required' then return jsonb_build_object('ok', false, 'code', 'reauth_required'); end if;
  q := public.video_quota(p_user);
  if not coalesce((q->>'youtube_allowed')::boolean, false) then return jsonb_build_object('ok', false, 'code', 'youtube_not_allowed'); end if;
  if exists (select 1 from public.youtube_uploads where job_id = p_job and status in ('pending', 'uploading', 'done')) then
    return jsonb_build_object('ok', false, 'code', 'already_uploaded'); end if;
  if exists (select 1 from public.youtube_upload_usage where user_id = p_user and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'code', 'too_soon'); end if;
  if (select count(*) from public.youtube_upload_usage where user_id = p_user and created_at > now() - interval '24 hours') >= 3 then
    return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  if (select count(*) from public.youtube_upload_usage
       where created_at >= (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles')) >= 80 then
    return jsonb_build_object('ok', false, 'code', 'youtube_quota'); end if;
  insert into public.youtube_uploads(user_id, job_id, privacy_status, title, status)
  values (p_user, p_job, v_priv, left(coalesce(p_title, ''), 100), 'pending') returning id into v_id;
  insert into public.youtube_upload_usage(upload_id, user_id, job_id) values (v_id, p_user, p_job);
  return jsonb_build_object('ok', true, 'upload_id', v_id);
end $$;

-- 완료 기록 — 실제 공개 범위(p_privacy)를 함께 적고, 시간 초과·접수 오류 뒤에 온 성공도 받아들인다.
drop function if exists public.youtube_upload_finish(uuid, boolean, text, text);
create or replace function public.youtube_upload_finish(p_upload uuid, p_ok boolean, p_video_id text, p_error text, p_privacy text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.youtube_uploads
     set status = case when p_ok then 'done' else 'failed' end,
         video_id = coalesce(nullif(p_video_id, ''), video_id),
         privacy_status = case when p_ok and p_privacy in ('private', 'unlisted', 'public') then p_privacy else privacy_status end,
         error_code = case when p_ok then null else p_error end,
         finished_at = now()
   where id = p_upload and (status in ('pending', 'uploading') or (p_ok and status = 'failed' and error_code in ('timeout', 'server')));
  return found;
end $$;

-- AI 번역 하루 30회
create or replace function public.video_translate_claim(p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v int;
begin
  insert into public.video_translate_usage as u (user_id, day, n) values (p_user, (now() at time zone 'Asia/Seoul')::date, 1)
  on conflict (user_id, day) do update set n = u.n + 1 returning n into v;
  return v <= 30;
end $$;

revoke all on function public.video_upload_issue(uuid,text,text,bigint), public.video_jobs_files(), public.video_expire_jobs(),
  public.video_sweep(uuid), public.video_sweep_all(), public.video_finish(uuid,boolean,jsonb,text),
  public.youtube_upload_claim(uuid,uuid,text,text), public.youtube_upload_finish(uuid,boolean,text,text,text), public.video_translate_claim(uuid)
  from public, anon, authenticated;
grant execute on function public.video_upload_issue(uuid,text,text,bigint), public.video_expire_jobs(),
  public.video_sweep(uuid), public.video_sweep_all(), public.video_finish(uuid,boolean,jsonb,text),
  public.youtube_upload_claim(uuid,uuid,text,text), public.youtube_upload_finish(uuid,boolean,text,text,text), public.video_translate_claim(uuid)
  to service_role;

notify pgrst, 'reload schema';
