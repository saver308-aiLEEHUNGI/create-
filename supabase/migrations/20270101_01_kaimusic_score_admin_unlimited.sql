-- K-AI MUSIC 악보 기능 — 관리자(role='admin') 무제한 (2027-01-01)
-- 20261226_01 · 20261226_02 다음에 1회 실행. 여러 번 실행해도 안전(멱등).
-- Supabase SQL Editor 또는 Management API(database/query)에서 실행. score_ 접두사 함수 2개만 바꾼다(kt_* 등 다른 표·함수는 건드리지 않는다).
--
-- 바뀌는 것 (관리자 계정 한정 — video_quota · video_reserve 의 관리자 처리와 같은 방식):
--   · score_quota(p_user) : public.users.role = 'admin' (또는 saver308@gmail.com) 이면
--       unlimited = true · admin = true · limit = null · left = null 로 돌려준다. (used 는 그대로 계산)
--   · score_reserve(...)  : 관리자는 월 한도(no_quota)·하루 접수 수(too_many) 검사를 건너뛰고
--       charged = false 로 기록한다(관리자 작업은 월 사용 횟수에 세지 않는다).
--
-- 일반 회원(member)은 이전과 똑같다 — 월 5곡(score_plans.monthly_limit) · 하루 접수 12곡 · 동시 1곡 ·
-- 30분 초과 정리 · 같은 곡 3번까지 무차감 재생성 · 실패 시 차감 없음 모두 그대로다.
-- 관리자에게도 동시 1곡(already_running) · 30분 초과 정리 · 권리 동의(need_consent)는 그대로 적용한다.

create or replace function public.score_quota(p_user uuid, p_now timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.score_plans; s timestamptz; e timestamptz; used int; lim int; u record; adm boolean;
begin
  select id, role, email into u from public.users where id = p_user;
  adm := coalesce(u.role = 'admin' or lower(u.email) = 'saver308@gmail.com', false);
  select * into p from public.score_plans where plan = 'free';
  if not found then lim := 0; else lim := p.monthly_limit; end if;
  s := (date_trunc('month', p_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
  e := ((date_trunc('month', p_now at time zone 'Asia/Seoul') + interval '1 month') at time zone 'Asia/Seoul');
  select count(*) into used from public.score_jobs j
   where j.user_id = p_user and j.charged
     and (j.status = 'done' or (j.status = 'queued' and j.created_at >= p_now - interval '30 minutes'))
     and j.created_at >= s and j.created_at < e;
  return jsonb_build_object(
    'plan', 'free',
    'label', coalesce(p.label, '무료'),
    'admin', adm,
    'unlimited', adm,
    'limit', case when adm then null else lim end,
    'used', used,
    'left', case when adm then null else greatest(0, lim - used) end,
    'resets_at', e
  );
end $$;

-- 20261226_02 와 같고, 관리자(role='admin') 예외만 더했다.
create or replace function public.score_reserve(p_user uuid, p_track text, p_title text, p_lyrics text, p_options jsonb, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare q jsonb; paid public.score_jobs; free_used int; v_charge boolean := true; j uuid; lim int; n int; adm boolean;
begin
  if p_consent is not true then return jsonb_build_object('ok', false, 'code', 'need_consent'); end if;
  perform pg_advisory_xact_lock(hashtextextended('score:' || p_user::text, 0));
  perform public.score_sweep(p_user);
  -- 한 회원이 동시에 한 곡만 (관리자 포함)
  if exists (select 1 from public.score_jobs where user_id = p_user and status='queued') then
    return jsonb_build_object('ok', false, 'code', 'already_running'); end if;
  q := public.score_quota(p_user);
  adm := coalesce((q->>'unlimited')::boolean, false);
  -- 하루 접수 수 제한(폭주 방지) — 일반 회원만. 관리자는 통과.
  if not adm then
    select daily_jobs into lim from public.score_plans where plan = 'free';
    select count(*) into n from public.score_jobs where user_id = p_user and created_at > now() - interval '24 hours';
    if n >= coalesce(lim, 0) then return jsonb_build_object('ok', false, 'code', 'too_many'); end if;
  end if;
  -- 같은 곡은 처음 만든 뒤 3번까지 다시 만들어도 차감하지 않는다 (성공한 작업만 센다)
  select * into paid from public.score_jobs where user_id = p_user and track_key = p_track and charged and status='done' order by created_at desc limit 1;
  if paid.id is not null then
    select count(*) into free_used from public.score_jobs where user_id = p_user and track_key = p_track and not charged and status='done' and created_at > paid.created_at;
    if free_used < 3 then v_charge := false; end if;
  end if;
  -- 월 한도 — 일반 회원만 막는다. 관리자는 no_quota 로 막지 않고 charged=false 로 기록한다.
  if not adm and v_charge and coalesce((q->>'left')::int, 0) <= 0 then
    return jsonb_build_object('ok', false, 'code', 'no_quota', 'quota', q);
  end if;
  v_charge := (not adm) and v_charge;
  insert into public.score_jobs(user_id, track_key, title, lyrics, options, charged, consent_at)
  values (p_user, p_track, left(p_title, 80), left(coalesce(p_lyrics,''), 8000), coalesce(p_options,'{}'), v_charge, now()) returning id into j;
  return jsonb_build_object('ok', true, 'job_id', j, 'charged', v_charge, 'quota', public.score_quota(p_user));
end $$;

-- 화면(브라우저)에서는 직접 부를 수 없고 서버 키(service_role)로만 부른다 (기존 권한 그대로)
revoke all on function public.score_quota(uuid, timestamptz), public.score_reserve(uuid,text,text,text,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.score_quota(uuid, timestamptz), public.score_reserve(uuid,text,text,text,jsonb,boolean) to service_role;

notify pgrst, 'reload schema';
