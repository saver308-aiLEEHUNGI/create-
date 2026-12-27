-- K-AI MUSIC · 2차 블라인드·3차 전문가 심사 — 72시간(3일) 기한 · 자동 배정 · 휴식 모드 (2026-12-27)
-- 20261227_01~03 다음에 실행. 여러 번 실행해도 안전(멱등).
--
-- ① blind_reviewers    — 평가단 신청/휴식/연속 만료 횟수/동시 배정 상한
-- ② blind_reviews      — due_at(72시간) · reminded_at(D-1 리마인드) · expired_at 추가
-- ③ expert_assignments — 4단계 전문가 배정(72시간 기한·리마인드·만료/제출 상태)
-- ④ RLS/권한           — 본인 row 읽기만(authenticated) · anon 차단 · 쓰기는 service_role 만
--
-- 기존 표(songs·users·blind_reviews 의 기존 열·expert_reviews)는 바꾸지 않는다.
--   · blind_reviews 는 열 3개만 추가하고 기존 assigned 행의 due_at 을 created_at + 72시간으로 백필한다.
--   · expert_reviews(제출 기록)는 그대로 두고, 배정·기한은 expert_assignments 가 맡는다.

-- ---------------------------------------------------------------- ① blind_reviewers ----
create table if not exists public.blind_reviewers (
  user_id uuid primary key references public.users (id) on delete cascade,
  opted_in boolean not null default false,                    -- 평가단 신청 여부
  is_paused boolean not null default false,                   -- 휴식 모드(수동 또는 자동)
  pause_reason text,                                          -- 'manual' | 'auto_expired_2' | null
  consecutive_expiries smallint not null default 0,           -- 연속 기한 초과 횟수
  max_active smallint not null default 3,                     -- 동시 배정 상한(기본 3곡)
  last_assigned_at timestamptz,                               -- 공정 순환용 마지막 배정 시각
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.blind_reviewers
  add column if not exists opted_in boolean not null default false,
  add column if not exists is_paused boolean not null default false,
  add column if not exists pause_reason text,
  add column if not exists consecutive_expiries smallint not null default 0,
  add column if not exists max_active smallint not null default 3,
  add column if not exists last_assigned_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.blind_reviewers'::regclass and conname = 'blind_reviewers_pause_reason_chk') then
    alter table public.blind_reviewers add constraint blind_reviewers_pause_reason_chk
      check (pause_reason is null or pause_reason in ('manual', 'auto_expired_2'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.blind_reviewers'::regclass and conname = 'blind_reviewers_consecutive_chk') then
    alter table public.blind_reviewers add constraint blind_reviewers_consecutive_chk
      check (consecutive_expiries >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.blind_reviewers'::regclass and conname = 'blind_reviewers_max_active_chk') then
    alter table public.blind_reviewers add constraint blind_reviewers_max_active_chk
      check (max_active between 1 and 20);
  end if;
end $$;

drop trigger if exists blind_reviewers_touch_updated_at on public.blind_reviewers;
create trigger blind_reviewers_touch_updated_at before update on public.blind_reviewers
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- ② blind_reviews 열 ----
alter table public.blind_reviews
  add column if not exists due_at timestamptz,
  add column if not exists reminded_at timestamptz,
  add column if not exists expired_at timestamptz;

-- 기존 배정 행 백필: 배정 시각 + 72시간. (여러 번 실행해도 due_at 이 있는 행은 건드리지 않는다)
update public.blind_reviews
   set due_at = created_at + interval '72 hours'
 where due_at is null;

alter table public.blind_reviews
  alter column due_at set default (now() + interval '72 hours');

alter table public.blind_reviews
  alter column due_at set not null;

create index if not exists blind_reviews_due_idx on public.blind_reviews (status, due_at);

-- ---------------------------------------------------------------- ③ expert_assignments ----
create table if not exists public.expert_assignments (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs (id) on delete cascade,
  expert_id uuid not null references public.users (id) on delete cascade,
  status text not null default 'assigned' check (status in ('assigned', 'submitted', 'expired')),
  due_at timestamptz not null default (now() + interval '72 hours'),
  reminded_at timestamptz,
  expired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (song_id, expert_id)
);

alter table public.expert_assignments
  add column if not exists status text not null default 'assigned',
  add column if not exists due_at timestamptz not null default (now() + interval '72 hours'),
  add column if not exists reminded_at timestamptz,
  add column if not exists expired_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.expert_assignments'::regclass and conname = 'expert_assignments_status_check') then
    alter table public.expert_assignments add constraint expert_assignments_status_check
      check (status in ('assigned', 'submitted', 'expired'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.expert_assignments'::regclass and conname = 'expert_assignments_song_id_expert_id_key') then
    alter table public.expert_assignments add constraint expert_assignments_song_id_expert_id_key
      unique (song_id, expert_id);
  end if;
end $$;

create index if not exists expert_assignments_expert_idx on public.expert_assignments (expert_id, status);
create index if not exists expert_assignments_song_idx on public.expert_assignments (song_id, status);
create index if not exists expert_assignments_due_idx on public.expert_assignments (status, due_at);

drop trigger if exists expert_assignments_touch_updated_at on public.expert_assignments;
create trigger expert_assignments_touch_updated_at before update on public.expert_assignments
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- ④ 동시성 안전장치(트리거) ----
-- 동시 요청이 같은 순간에 배정해도 상한을 넘지 않게 INSERT 시점에 한 번 더 막는다.
--   · 블라인드: 평가자별 진행 중(assigned/in_progress) 배정 수 < blind_reviewers.max_active (기본 3)
--   · 전문가  : 곡별 배정+제출(assigned/submitted) 수 < 3(EXPERT_QUORUM)
create or replace function public.enforce_blind_max_active()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_max smallint;
  v_active integer;
begin
  if new.status not in ('assigned', 'in_progress') then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('blind_reviewer:' || new.reviewer_id::text, 0));
  select max_active into v_max from public.blind_reviewers where user_id = new.reviewer_id;
  v_max := coalesce(v_max, 3);
  select count(*) into v_active
    from public.blind_reviews
   where reviewer_id = new.reviewer_id
     and status in ('assigned', 'in_progress');
  if v_active >= v_max then
    raise exception 'blind_reviewer_max_active' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists blind_reviews_max_active on public.blind_reviews;
create trigger blind_reviews_max_active before insert on public.blind_reviews
  for each row execute function public.enforce_blind_max_active();

create or replace function public.enforce_expert_quorum()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if new.status = 'expired' then
    return new;
  end if;
  -- 이미 같은 (곡, 전문가) 행이 있으면 INSERT ... ON CONFLICT DO UPDATE 의 갱신이므로 그대로 통과
  -- (제출로 상태를 바꿀 때 정원 검사에 걸리지 않게 한다)
  if exists (select 1 from public.expert_assignments where song_id = new.song_id and expert_id = new.expert_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('expert_song:' || new.song_id::text, 0));
  select count(*) into v_count
    from public.expert_assignments
   where song_id = new.song_id
     and status in ('assigned', 'submitted');
  if v_count >= 3 then
    raise exception 'expert_quorum_full' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists expert_assignments_quorum on public.expert_assignments;
create trigger expert_assignments_quorum before insert on public.expert_assignments
  for each row execute function public.enforce_expert_quorum();

-- ---------------------------------------------------------------- ⑤ RLS/권한 ----
alter table public.blind_reviewers enable row level security;
alter table public.expert_assignments enable row level security;

drop policy if exists blind_reviewers_select_own on public.blind_reviewers;
create policy blind_reviewers_select_own on public.blind_reviewers for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists expert_assignments_select_own on public.expert_assignments;
create policy expert_assignments_select_own on public.expert_assignments for select to authenticated
  using (auth.uid() = expert_id);

revoke all on table public.blind_reviewers from public, anon, authenticated;
revoke all on table public.expert_assignments from public, anon, authenticated;

grant select on table public.blind_reviewers to authenticated;
grant select on table public.expert_assignments to authenticated;

grant select, insert, update, delete on table public.blind_reviewers to service_role;
grant select, insert, update, delete on table public.expert_assignments to service_role;

notify pgrst, 'reload schema';
