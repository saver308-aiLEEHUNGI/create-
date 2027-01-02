-- ============================================================================
--  K-AI MUSIC · Supabase schema
--  대상: Supabase(PostgreSQL 15+) / 로컬 PostgreSQL 15+
--
--  설계 요약
--   · users            : 회원(무료·일반·실버·골드) / 전문가 / 매장 / 관리자 + 포인트 잔액
--   · rights_declarations : 가입·업로드 시 문답형 권리 확인 이력(2027-01-02 v2: 음저협·함저협 신탁계약(회원) 여부·AI 활용. 비회원일 때만 행 생성)
--   · songs            : WAV R2 경로 · 유튜브 링크 · 5단계 심사 상태 · 점수 · 최종 등급
--   · studio_jobs      : 믹싱·마스터링 작업(simple/quick_pro/master_pro) + 파라미터 JSONB
--   · blind_reviews    : 2차 회원 블라인드(90초 청취 · 4항목)
--   · expert_reviews   : 3차 전문가 심사(3인 교차 · 4항목 가중 · 곡 길이 80% 최소 청취 인증)
--   · point_ledger     : 큐레이터 포인트(7일 검증 후 확정)
--   · settlement_ledger: 매장 BGM·라이선스 정산(개인 3.3% 원천징수)
--
--  실행: Supabase SQL Editor 에서 파일 전체를 1회 실행. 재실행해도 안전하도록 작성.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums ----
do $$ begin
  create type public.plan_tier as enum ('free', 'general', 'silver', 'gold', 'store_basic', 'store_pro');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.user_role as enum ('member', 'expert', 'store_owner', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.song_status as enum ('draft', 'uploaded', 'ai_processing', 'in_review', 'completed', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.song_grade as enum ('PENDING', 'NEEDS_REWORK', 'OPEN', 'SELECTED', 'PREMIUM', 'BGM');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.studio_mode as enum ('simple', 'quick_pro', 'master_pro');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.job_status as enum ('queued', 'dispatched', 'running', 'succeeded', 'failed', 'canceled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.review_status as enum ('assigned', 'in_progress', 'submitted', 'skipped', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.expert_recommendation as enum ('PREMIUM', 'SELECTED', 'REWORK');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.point_reason as enum (
    'blind_review', 'expert_entry', 'premium_bonus', 'upload_slot', 'remaster',
    'stem2_mix', 'stem_multi', 'boost_24h', 'shorts_video', 'membership_discount',
    'settlement_reversal', 'admin_adjust'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.point_status as enum ('pending', 'available', 'reversed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.settlement_source as enum ('bgm', 'license', 'buyout', 'cm_song', 'youtube', 'mastering', 'other');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.settlement_status as enum ('pending', 'carried_over', 'paid', 'held');
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------- utilities ----
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------- users ----
create table if not exists public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  display_name text,
  phone text,
  plan public.plan_tier not null default 'free',
  role public.user_role not null default 'member',
  points integer not null default 0 check (points >= 0),
  pending_points integer not null default 0 check (pending_points >= 0),
  /** 최신 권리 확인(신탁계약 여부 서약) 시점 — 가입/업로드 시 rights_declarations 와 함께 갱신 */
  trust_declared_at timestamptz,
  store_name text,
  store_industry text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists users_touch_updated_at on public.users;
create trigger users_touch_updated_at before update on public.users
  for each row execute function public.touch_updated_at();

create or replace function public.is_admin(p_user_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users u where u.id = p_user_id and u.role = 'admin');
$$;


-- ------------------------------------------------------ rights declarations ----
create table if not exists public.rights_declarations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  policy_version text not null default '2026-12-14',
  paid_ai_plan boolean not null default false,
  contribution_scope text not null check (contribution_scope in ('full_lyrics_melody', 'partial_edit', 'prompt_only')),
  released_elsewhere boolean not null default false,
  content_id_registered boolean not null default false,
  no_infringement boolean not null default true,
  no_trust_contract boolean not null default true,
  penalty_agreed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint rights_must_be_true check (no_infringement and no_trust_contract)
);

create index if not exists rights_declarations_user_idx on public.rights_declarations (user_id, created_at desc);

-- ---------------------------------------------------------------- songs ----
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  artist_name text not null check (char_length(artist_name) between 1 and 60),
  genre text not null,
  duration_sec numeric(7, 2) check (duration_sec is null or duration_sec between 20 and 600),
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes between 1 and 157286400),
  sample_rate integer check (sample_rate is null or sample_rate in (44100, 48000)),
  bit_depth integer check (bit_depth is null or bit_depth in (16, 24)),

  /** Cloudflare R2 오브젝트 키 — 공개 URL 이 아니라 서명 URL 로만 접근 */
  wav_key text not null,
  youtube_url text check (
    youtube_url is null or youtube_url ~* '^https?://(www\.)?(youtube\.com|youtu\.be)/'
  ),

  status public.song_status not null default 'draft',
  /** 1차 AI 청음(1) → 2차 블라인드(2) → 상위 % 판정(3) → 3차 전문가(4) → 등급 확정(5) */
  stage smallint not null default 1 check (stage between 1 and 5),

  ai_score numeric(5, 2) check (ai_score is null or ai_score between 0 and 100),
  ai_detail jsonb,
  ai_stage_label text,

  blind_score numeric(5, 2) check (blind_score is null or blind_score between 0 and 100),
  -- 2026-12-22: 21번째 평가부터 점수 계산이 멈추던 상한(20)을 제거 (0 이상만)
  blind_count smallint not null default 0 check (blind_count >= 0),

  top_pct numeric(5, 2) check (top_pct is null or top_pct between 0 and 100),

  expert_score numeric(5, 2) check (expert_score is null or expert_score between 0 and 100),
  -- 2026-12-22: 11번째 전문가 평가부터 계산이 멈추던 상한(10)을 제거 (0 이상만)
  expert_count smallint not null default 0 check (expert_count >= 0),

  final_grade public.song_grade default 'PENDING',
  chart_score numeric(6, 2) not null default 0 check (chart_score >= 0),
  play_count integer not null default 0 check (play_count >= 0),
  complete_rate numeric(5, 2) check (complete_rate is null or complete_rate between 0 and 100),
  store_eligible boolean not null default false,

  rights_declaration_id uuid references public.rights_declarations (id) on delete set null,
  studio_job_id uuid,
  points_awarded integer not null default 0,
  rejection_reason text,
  published_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists songs_user_created_idx on public.songs (user_id, created_at desc);
create index if not exists songs_stage_idx on public.songs (stage, status);
create index if not exists songs_chart_idx on public.songs (chart_score desc, play_count desc) where status = 'completed';
create index if not exists songs_genre_idx on public.songs (genre);

drop trigger if exists songs_touch_updated_at on public.songs;
create trigger songs_touch_updated_at before update on public.songs
  for each row execute function public.touch_updated_at();

-- 클라이언트(authenticated)는 심사 필드를 직접 쓸 수 없다 — 메타데이터만 수정 허용
create or replace function public.sanitize_song_write()
returns trigger language plpgsql as $$
begin
  -- service_role(서버) 이외의 경로로 들어온 INSERT/UPDATE 는 심사 관련 값을 강제로 초기화
  if auth.role() = 'authenticated' then
    if tg_op = 'INSERT' then
      new.stage := 1;
      new.status := 'draft';
      new.ai_score := null;
      new.ai_detail := null;
      new.ai_stage_label := null;
      new.blind_score := null;
      new.blind_count := 0;
      new.top_pct := null;
      new.expert_score := null;
      new.expert_count := 0;
      new.final_grade := 'PENDING';
      new.chart_score := 0;
      new.points_awarded := 0;
      new.published_at := null;
      new.store_eligible := false;
    else
      new.stage := old.stage;
      new.status := old.status;
      new.ai_score := old.ai_score;
      new.ai_detail := old.ai_detail;
      new.ai_stage_label := old.ai_stage_label;
      new.blind_score := old.blind_score;
      new.blind_count := old.blind_count;
      new.top_pct := old.top_pct;
      new.expert_score := old.expert_score;
      new.expert_count := old.expert_count;
      new.final_grade := old.final_grade;
      new.chart_score := old.chart_score;
      new.points_awarded := old.points_awarded;
      new.published_at := old.published_at;
      new.store_eligible := old.store_eligible;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists songs_sanitize_write on public.songs;
create trigger songs_sanitize_write before insert or update on public.songs
  for each row execute function public.sanitize_song_write();

-- ----------------------------------------------------------- studio_jobs ----
create table if not exists public.studio_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  song_id uuid references public.songs (id) on delete set null,
  mode public.studio_mode not null,
  status public.job_status not null default 'queued',
  progress smallint not null default 0 check (progress between 0 and 100),

  /** EQ 밴드·멀티밴드·스템·악기 추가·키 조절 등 render 파라미터 전체 */
  params jsonb not null default '{}'::jsonb,
  input_keys jsonb not null default '{}'::jsonb,
  target_lufs numeric(5, 2) not null check (target_lufs between -30 and -5),
  true_peak_dbtp numeric(5, 2) not null check (true_peak_dbtp between -6 and 0),

  engine text,
  worker_job_id text,
  result_key text,
  result_bytes bigint,
  report jsonb,
  error text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);

create index if not exists studio_jobs_user_idx on public.studio_jobs (user_id, created_at desc);
create index if not exists studio_jobs_song_idx on public.studio_jobs (song_id);
create index if not exists studio_jobs_status_idx on public.studio_jobs (status);

drop trigger if exists studio_jobs_touch_updated_at on public.studio_jobs;
create trigger studio_jobs_touch_updated_at before update on public.studio_jobs
  for each row execute function public.touch_updated_at();

alter table public.songs
  drop constraint if exists songs_studio_job_id_fkey;
alter table public.songs
  add constraint songs_studio_job_id_fkey foreign key (studio_job_id) references public.studio_jobs (id) on delete set null;

-- --------------------------------------------------------- review_events ----
create table if not exists public.review_events (
  id bigint generated always as identity primary key,
  song_id uuid not null references public.songs (id) on delete cascade,
  stage smallint not null check (stage between 1 and 5),
  event text not null,
  payload jsonb,
  created_at timestamptz not null default now()
);

create index if not exists review_events_song_idx on public.review_events (song_id, created_at desc);

-- ---------------------------------------------------------- blind_reviews ----
create table if not exists public.blind_reviews (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs (id) on delete cascade,
  reviewer_id uuid not null references public.users (id) on delete cascade,
  status public.review_status not null default 'assigned',
  listened_seconds integer not null default 0 check (listened_seconds between 0 and 3600),
  impression smallint check (impression is null or impression between 1 and 10),
  melody smallint check (melody is null or melody between 1 and 10),
  replay smallint check (replay is null or replay between 1 and 10),
  store_fit smallint check (store_fit is null or store_fit between 1 and 10),
  good_note text,
  fix_note text,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  unique (song_id, reviewer_id),
  constraint blind_review_needs_90s check (
    status <> 'submitted'
    or (
      listened_seconds >= 90
      and impression is not null and melody is not null and replay is not null and store_fit is not null
    )
  )
);

create index if not exists blind_reviews_song_idx on public.blind_reviews (song_id, status);
create index if not exists blind_reviews_reviewer_idx on public.blind_reviews (reviewer_id, created_at desc);

-- 본인 곡 평가 금지
create or replace function public.prevent_self_blind_review()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner_id uuid;
begin
  select user_id into owner_id from public.songs where id = new.song_id;
  if owner_id = new.reviewer_id then
    raise exception '본인 곡은 블라인드 평가할 수 없습니다.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists blind_reviews_no_self on public.blind_reviews;
create trigger blind_reviews_no_self before insert or update on public.blind_reviews
  for each row execute function public.prevent_self_blind_review();

-- --------------------------------------------------------- expert_reviews ----
create table if not exists public.expert_reviews (
  id uuid primary key default gen_random_uuid(),
  song_id uuid not null references public.songs (id) on delete cascade,
  expert_id uuid not null references public.users (id) on delete cascade,
  mix_score smallint not null check (mix_score between 1 and 10),
  musicality_score smallint not null check (musicality_score between 1 and 10),
  originality_score smallint not null check (originality_score between 1 and 10),
  market_score smallint not null check (market_score between 1 and 10),
  /** 믹스 30% · 음악성 30% · 독창성 20% · 시장성 20% → 0~100 */
  weighted_score numeric(5, 2) generated always as (
    ((mix_score * 0.30 + musicality_score * 0.30 + originality_score * 0.20 + market_score * 0.20) * 10)::numeric(5, 2)
  ) stored,
  recommendation public.expert_recommendation not null default 'SELECTED',
  comment text,
  status public.review_status not null default 'submitted',
  /** 2026-12-16 최소 청취 인증: 실제 재생 누적 초 · 곡 길이 · 적용된 최소 기준(80%/100%/50%·3분) */
  listened_seconds integer check (listened_seconds is null or listened_seconds between 0 and 3600),
  duration_seconds numeric(7, 2),
  min_listen_seconds integer,
  listen_completed_at timestamptz,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  unique (song_id, expert_id),
  /** 제출된 심사는 최소 청취 기준을 채워야 한다 (기준 미상이면 API가 먼저 막는다) */
  constraint expert_review_needs_min_listen check (
    status <> 'submitted'
    or listened_seconds is null
    or min_listen_seconds is null
    or listened_seconds >= min_listen_seconds
  )
);

create index if not exists expert_reviews_song_idx on public.expert_reviews (song_id, status);
create index if not exists expert_reviews_expert_idx on public.expert_reviews (expert_id, created_at desc);

-- 2026-12-16 추가: 이미 만들어진 DB에도 최소 청취 컬럼·제약을 붙인다 (재실행 안전).
alter table public.expert_reviews
  add column if not exists listened_seconds integer
    check (listened_seconds is null or listened_seconds between 0 and 3600),
  add column if not exists duration_seconds numeric(7, 2),
  add column if not exists min_listen_seconds integer,
  add column if not exists listen_completed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.expert_reviews'::regclass
      and conname = 'expert_review_needs_min_listen'
  ) then
    alter table public.expert_reviews
      add constraint expert_review_needs_min_listen check (
        status <> 'submitted'
        or listened_seconds is null
        or min_listen_seconds is null
        or listened_seconds >= min_listen_seconds
      );
  end if;
end $$;

-- ---------------------------------------------------------- point_ledger ----
create table if not exists public.point_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason public.point_reason not null,
  status public.point_status not null default 'available',
  /** 블라인드 평가 보상은 7일 검증 후 확정 */
  matures_at timestamptz,
  ref_type text,
  ref_id uuid,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists point_ledger_user_idx on public.point_ledger (user_id, created_at desc);
create index if not exists point_ledger_pending_idx on public.point_ledger (status, matures_at) where status = 'pending';
-- 2026-12-22: 블라인드 평가 보상은 같은 곡에 한 번만, 3차 진출·PREMIUM 보상도 같은 곡에 한 번만
create unique index if not exists point_ledger_blind_once
  on public.point_ledger (user_id, ref_id) where reason = 'blind_review';
create unique index if not exists point_ledger_reward_once
  on public.point_ledger (user_id, ref_id) where reason in ('expert_entry', 'premium_bonus');

create or replace function public.apply_point_ledger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      update public.users set pending_points = pending_points + new.delta where id = new.user_id;
    elsif new.status = 'available' then
      update public.users set points = greatest(0, points + new.delta) where id = new.user_id;
    end if;
    return new;
  end if;

  -- pending → available/reversed 전환
  if old.status = 'pending' and new.status = 'available' then
    update public.users
       set pending_points = greatest(0, pending_points - old.delta),
           points = greatest(0, points + old.delta)
     where id = new.user_id;
  elsif old.status = 'pending' and new.status = 'reversed' then
    update public.users
       set pending_points = greatest(0, pending_points - old.delta)
     where id = new.user_id;
  elsif old.status = 'available' and new.status = 'reversed' then
    update public.users
       set points = greatest(0, points - old.delta)
     where id = new.user_id;
  end if;
  return new;
end $$;

drop trigger if exists point_ledger_apply on public.point_ledger;
create trigger point_ledger_apply after insert or update of status on public.point_ledger
  for each row execute function public.apply_point_ledger();

/** 크론(매일 09:00)에서 호출: 검증 기간이 지난 포인트를 확정 */
create or replace function public.release_matured_points()
returns integer language plpgsql security definer set search_path = public as $$
declare moved integer;
begin
  with matured as (
    update public.point_ledger
       set status = 'available'
     where status = 'pending'
       and matures_at is not null
       and matures_at <= now()
    returning 1
  )
  select count(*) into moved from matured;
  return moved;
end $$;

/**
 * AI 작사 월 한도 원자 차감 (2026-12-22)
 * advisory lock 안에서 이번 달 charged 행 수를 세고, 한도 미만이면 charged 행을 선점(insert)한다.
 * 반환: 선점 행 id / 한도 초과면 null. 호출자는 AI 실패 시 이 행을 지우고, 성공 시 model 을 갱신한다.
 */
create or replace function public.kaim_claim_lyrics_quota(
  p_user_id uuid, p_month text, p_limit integer, p_genre text, p_mood text, p_lang text, p_theme text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_used integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('kaim_lyrics:' || p_user_id::text || ':' || p_month));
  select count(*) into v_used from public.aimm_lyrics_runs
   where user_id = p_user_id and month = p_month and charged = true;
  if p_limit is not null and p_limit >= 0 and v_used >= p_limit then
    return null;
  end if;
  insert into public.aimm_lyrics_runs (user_id, month, genre, mood, lang, theme, model, charged)
  values (p_user_id, p_month, nullif(p_genre, ''), nullif(p_mood, ''), p_lang, left(coalesce(p_theme, ''), 200), 'pending', true)
  returning id into v_id;
  return v_id;
end $$; -- (aimm_lyrics_runs 테이블은 migrations/2026-12-20_aimm_lyrics_runs.sql 에서 생성)

-- ----------------------------------------------------- settlement_ledger ----
create table if not exists public.settlement_ledger (
  id uuid primary key default gen_random_uuid(),
  payee_user_id uuid references public.users (id) on delete set null,
  source public.settlement_source not null,
  /** 정산 월 (해당 월 1일) */
  period date not null default date_trunc('month', now())::date,
  gross_amount integer not null check (gross_amount >= 0),
  withholding_rate numeric(5, 4) not null default 0.0330 check (withholding_rate between 0 and 0.2),
  withholding_amount integer generated always as (floor(gross_amount * withholding_rate)::integer) stored,
  net_amount integer generated always as (gross_amount - floor(gross_amount * withholding_rate)::integer) stored,
  status public.settlement_status not null default 'pending',
  /** 최소 정산액(1~3만원) 미달 시 익월 이월 */
  carried_from date,
  paid_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  unique (payee_user_id, source, period)
);

create index if not exists settlement_user_idx on public.settlement_ledger (payee_user_id, period desc);
create index if not exists settlement_period_idx on public.settlement_ledger (period, status);

-- --------------------------------------------------- 매장 BGM 구독/재생 ----
create table if not exists public.store_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users (id) on delete cascade,
  store_name text not null,
  industry text not null check (industry in ('cafe', 'restaurant', 'salon', 'gym', 'etc')),
  plan public.plan_tier not null default 'store_basic' check (plan in ('store_basic', 'store_pro')),
  monthly_fee integer not null check (monthly_fee >= 0),
  time_slots text[] not null default '{open,peak,close}',
  status text not null default 'active' check (status in ('active', 'paused', 'canceled')),
  started_at date not null default current_date,
  canceled_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists store_subscriptions_touch_updated_at on public.store_subscriptions;
create trigger store_subscriptions_touch_updated_at before update on public.store_subscriptions
  for each row execute function public.touch_updated_at();

create table if not exists public.store_play_logs (
  id bigint generated always as identity primary key,
  subscription_id uuid not null references public.store_subscriptions (id) on delete cascade,
  song_id uuid not null references public.songs (id) on delete cascade,
  played_seconds integer not null default 0 check (played_seconds >= 0),
  completed boolean not null default false,
  played_at timestamptz not null default now()
);

create index if not exists store_play_logs_song_idx on public.store_play_logs (song_id, played_at desc);

-- ------------------------------------------- 유료 전환 의향 설문(2026-12-18) ----
-- 2회 사용 후 3번째 업로드·실행 시 1회 노출, 회원 1인 1응답.
create table if not exists public.beta_surveys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users (id) on delete cascade,
  /** true = 유료 전환 후에도 계속 이용할 의향 있음 / false = 무료일 때만 이용 */
  willing boolean not null,
  /** 찬성 응답자의 선호 요금제 — starter / pro, 반대 응답자는 null (2026-12-18 추가) */
  plan_choice text,
  /** 이유 코드 — 찬성: quality·distribution·price_value / 반대: no_difference·free_alternative·rare_use_cost */
  reasons text[] not null default '{}'::text[],
  comment text check (comment is null or char_length(comment) <= 300),
  usage_count integer not null default 0 check (usage_count >= 0),
  created_at timestamptz not null default now(),
  constraint beta_survey_plan_valid check (plan_choice is null or plan_choice in ('starter', 'pro')),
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

-- ------------------------------------------------------------- functions ----
/**
 * 곡의 2차·3차 점수와 상위 %를 다시 계산한다.
 * - blind_score  : 4항목(1~10) 평균 × 10
 * - expert_score : 가중 점수(0~100) 평균
 * - top_pct      : 블라인드 점수 기준 상위 %
 * - chart_score  : 20% AI + 35% 블라인드 + 15% 상위% + 30% 전문가 (+ 재생 로그 보너스 최대 5)
 */
create or replace function public.recompute_song_scores(p_song_id uuid)
returns public.songs language plpgsql security definer set search_path = public as $$
declare
  v_blind_count smallint;
  v_blind_score numeric(5, 2);
  v_expert_count smallint;
  v_expert_score numeric(5, 2);
  v_top_pct numeric(5, 2);
  v_total integer;
  v_better integer;
  v_ai numeric(5, 2);
  v_play integer;
  v_chart numeric(6, 2);
  result public.songs;
begin
  select count(*), round(avg((impression + melody + replay + store_fit) / 4.0) * 10, 2)
    into v_blind_count, v_blind_score
    from public.blind_reviews
   where song_id = p_song_id and status = 'submitted';

  select count(*), round(avg(weighted_score), 2)
    into v_expert_count, v_expert_score
    from public.expert_reviews
   where song_id = p_song_id and status = 'submitted';

  if v_blind_score is not null then
    -- 이 곡을 포함한 모집단(블라인드 점수가 있는 곡)에서의 상위 %
    select count(*) into v_total
      from public.songs
     where blind_score is not null or id = p_song_id;
    select count(*) into v_better
      from public.songs
     where id <> p_song_id and blind_score is not null and blind_score > v_blind_score;
    v_top_pct := round((v_better + 1)::numeric / greatest(v_total, 1) * 100, 2);
  end if;

  select ai_score, play_count into v_ai, v_play from public.songs where id = p_song_id;

  v_chart := round(
    least(100, greatest(0,
      0.20 * coalesce(v_ai, 0)
      + 0.35 * coalesce(v_blind_score, 0)
      + 0.15 * (case
                  when v_top_pct is null then 50
                  when v_top_pct <= 1 then 97
                  when v_top_pct >= 50 then 0
                  else 100 - v_top_pct * 3
                end)
      + 0.30 * coalesce(v_expert_score, 0)
      + least(5, log(10, coalesce(v_play, 0) + 1) * 1.6)
    )),
    2);

  update public.songs
     set blind_count = coalesce(v_blind_count, 0),
         blind_score = v_blind_score,
         expert_count = coalesce(v_expert_count, 0),
         expert_score = v_expert_score,
         top_pct = v_top_pct,
         chart_score = v_chart,
         updated_at = now()
   where id = p_song_id
  returning * into result;

  return result;
end $$;

/**
 * 창작자가 자기 곡의 블라인드 집계(참여 인원·평균)만 볼 수 있게 하는 함수.
 * 개별 평가자·점수는 노출하지 않는다(블라인드 원칙).
 */
create or replace function public.my_song_blind_summary(p_song_id uuid)
returns table (submitted_count integer, average_score numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.songs s where s.id = p_song_id and (s.user_id = auth.uid() or public.is_admin())) then
    raise exception '권한이 없습니다.';
  end if;
  return query
    select count(*)::integer, round(avg((impression + melody + replay + store_fit) / 4.0) * 10, 2)
      from public.blind_reviews
     where song_id = p_song_id and status = 'submitted';
end $$;

-- ------------------------------------------------ 신규 가입 프로필 자동생성 ----
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, email, display_name)
  values (new.id, new.email, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------- views ----
/** 일반 대중 차트 (전체 TOP 50 · 장르별 TOP 30 · 51~300위 확장) */
create or replace view public.v_chart_public as
select
  s.id as song_id,
  row_number() over (order by s.chart_score desc, s.play_count desc, s.created_at asc, s.id) as rank,
  s.title, s.artist_name, s.genre, s.final_grade,
  s.ai_score, s.blind_score, s.expert_score, s.chart_score,
  s.play_count, s.complete_rate, s.youtube_url, s.duration_sec,
  s.updated_at
from public.songs s
where s.status = 'completed'
  and s.published_at is not null
  and s.final_grade in ('SELECTED', 'PREMIUM', 'BGM');

/** 전문가 차트 (통합 TOP 30 · 장르별 TOP 20) — 3차 전문가 심사 통과곡 */
create or replace view public.v_chart_expert as
select
  s.id as song_id,
  row_number() over (order by s.chart_score desc, s.expert_score desc, s.id) as rank,
  s.title, s.artist_name, s.genre, s.final_grade,
  s.ai_score, s.blind_score, s.expert_score, s.chart_score,
  s.play_count, s.complete_rate, s.youtube_url, s.duration_sec,
  s.updated_at
from public.songs s
where s.status = 'completed'
  and s.published_at is not null
  and s.final_grade in ('SELECTED', 'PREMIUM')
  and s.expert_score is not null;

/** 이번 달 회원별 업로드 수 (한도 계산용) */
create or replace view public.v_monthly_uploads as
select
  user_id,
  date_trunc('month', created_at)::date as month,
  count(*)::integer as upload_count
from public.songs
-- 2026-12-22: 거절(rejected)된 업로드는 월 한도에서 제외 (서버 auth.ts 와 같은 기준)
where status not in ('draft', 'rejected')
group by user_id, date_trunc('month', created_at);

/** 관리자 정산 요약 */
create or replace view public.v_admin_settlement_summary as
select
  period,
  source,
  status,
  count(*)::integer as row_count,
  sum(gross_amount)::bigint as gross_total,
  sum(withholding_amount)::bigint as withholding_total,
  sum(net_amount)::bigint as net_total
from public.settlement_ledger
group by period, source, status;

/** 유료 전환 의향 설문 자동 집계 — 총 응답·찬성/반대 수·이유별 건수·선호 요금제 건수 */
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

-- ------------------------------------------------------------------ RLS ----
alter table public.users enable row level security;
alter table public.rights_declarations enable row level security;
alter table public.songs enable row level security;
alter table public.studio_jobs enable row level security;
alter table public.review_events enable row level security;
alter table public.blind_reviews enable row level security;
alter table public.expert_reviews enable row level security;
alter table public.point_ledger enable row level security;
alter table public.settlement_ledger enable row level security;
alter table public.store_subscriptions enable row level security;
alter table public.store_play_logs enable row level security;
alter table public.beta_surveys enable row level security;

-- users
drop policy if exists users_select_self on public.users;
create policy users_select_self on public.users for select
  using (auth.uid() = id or public.is_admin());

drop policy if exists users_update_self on public.users;
create policy users_update_self on public.users for update
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists users_admin_all on public.users;
create policy users_admin_all on public.users for all
  using (public.is_admin()) with check (public.is_admin());

-- rights_declarations : 본인 이력만 조회, 본인 명의로만 작성
drop policy if exists rights_select_own on public.rights_declarations;
create policy rights_select_own on public.rights_declarations for select
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists rights_insert_own on public.rights_declarations;
create policy rights_insert_own on public.rights_declarations for insert
  with check (auth.uid() = user_id);

-- songs : 공개된 완료곡 + 본인 곡 + 관리자
drop policy if exists songs_select_public on public.songs;
create policy songs_select_public on public.songs for select
  using (
    (status = 'completed' and published_at is not null and final_grade in ('SELECTED', 'PREMIUM', 'BGM'))
    or auth.uid() = user_id
    or public.is_admin()
  );

drop policy if exists songs_insert_own on public.songs;
create policy songs_insert_own on public.songs for insert
  with check (auth.uid() = user_id);

drop policy if exists songs_update_own on public.songs;
create policy songs_update_own on public.songs for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists songs_admin_all on public.songs;
create policy songs_admin_all on public.songs for all
  using (public.is_admin()) with check (public.is_admin());

-- studio_jobs : 본인 작업만. 상태 변경은 서버(service_role)만.
drop policy if exists studio_jobs_select_own on public.studio_jobs;
create policy studio_jobs_select_own on public.studio_jobs for select
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists studio_jobs_insert_own on public.studio_jobs;
create policy studio_jobs_insert_own on public.studio_jobs for insert
  with check (auth.uid() = user_id and status = 'queued');

-- review_events : 곡 소유자·관리자 조회만
drop policy if exists review_events_select_own on public.review_events;
create policy review_events_select_own on public.review_events for select
  using (
    exists (select 1 from public.songs s where s.id = song_id and (s.user_id = auth.uid() or public.is_admin()))
  );

-- blind_reviews : 내가 쓴 평가만. 곡 창작자는 개별 평가를 볼 수 없다(집계 함수 사용).
drop policy if exists blind_select_own on public.blind_reviews;
create policy blind_select_own on public.blind_reviews for select
  using (auth.uid() = reviewer_id or public.is_admin());

drop policy if exists blind_insert_own on public.blind_reviews;
create policy blind_insert_own on public.blind_reviews for insert
  with check (auth.uid() = reviewer_id);

drop policy if exists blind_update_own on public.blind_reviews;
create policy blind_update_own on public.blind_reviews for update
  using (auth.uid() = reviewer_id and status in ('assigned', 'in_progress'))
  with check (auth.uid() = reviewer_id);

-- expert_reviews : 전문가 본인 + 관리자
drop policy if exists expert_select_own on public.expert_reviews;
create policy expert_select_own on public.expert_reviews for select
  using (auth.uid() = expert_id or public.is_admin());

drop policy if exists expert_insert_own on public.expert_reviews;
create policy expert_insert_own on public.expert_reviews for insert
  with check (
    auth.uid() = expert_id
    and exists (select 1 from public.users u where u.id = auth.uid() and u.role in ('expert', 'admin'))
  );

-- point_ledger : 본인 내역만 조회 (기록은 서버 전용)
drop policy if exists points_select_own on public.point_ledger;
create policy points_select_own on public.point_ledger for select
  using (auth.uid() = user_id or public.is_admin());

-- settlement_ledger : 본인 정산만
drop policy if exists settlement_select_own on public.settlement_ledger;
create policy settlement_select_own on public.settlement_ledger for select
  using (auth.uid() = payee_user_id or public.is_admin());

-- 매장 구독 : 점주 본인
drop policy if exists store_sub_select_own on public.store_subscriptions;
create policy store_sub_select_own on public.store_subscriptions for select
  using (auth.uid() = owner_id or public.is_admin());

drop policy if exists store_sub_write_own on public.store_subscriptions;
create policy store_sub_write_own on public.store_subscriptions for all
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

drop policy if exists store_plays_select_own on public.store_play_logs;
create policy store_plays_select_own on public.store_play_logs for select
  using (
    exists (
      select 1 from public.store_subscriptions ss
      where ss.id = subscription_id and (ss.owner_id = auth.uid() or public.is_admin())
    )
  );

-- 유료 전환 의향 설문 : 본인 응답만 조회, 본인 명의로만 작성
drop policy if exists beta_surveys_select_own on public.beta_surveys;
create policy beta_surveys_select_own on public.beta_surveys for select
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists beta_surveys_insert_own on public.beta_surveys;
create policy beta_surveys_insert_own on public.beta_surveys for insert
  with check (auth.uid() = user_id);

-- -------------------------------------------------------------- grants ----
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- 서버(service_role)는 RLS 를 우회해 읽고 쓴다. 권한을 따로 주지 않으면
-- 'permission denied for table ...' 로 API 가 실패한다 (2026-12-18 복구).
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;

-- 민감 컬럼은 컬럼 단위로 차단 (심사·정산·권한 값은 서버만 기록)
revoke update on public.users from authenticated;
grant update (display_name, phone, store_name, store_industry) on public.users to authenticated;

revoke update on public.songs from authenticated;
grant update (title, artist_name, genre, youtube_url) on public.songs to authenticated;

revoke update on public.studio_jobs from authenticated;

-- 뷰는 읽기 전용으로 노출 (공개 차트만 anon·authenticated, 관리자용 집계 뷰는 service_role 전용)
grant select on public.v_chart_public, public.v_chart_expert to anon, authenticated;
grant select on public.v_monthly_uploads, public.v_admin_settlement_summary to service_role;
grant select on public.v_beta_survey_summary to service_role;

-- ============================================================================
-- 2026-12-22 보안 핫픽스 (migrations/2026-12-22_security_hotfix_and_fixes.sql 과 동일)
--   ⚠ 위의 "grant ... on all tables/functions ... to authenticated" 가 브라우저 권한을
--     다시 열지 않도록 아래에서 반드시 회수한다. 순서를 바꾸지 말 것.
-- ============================================================================
-- 1) 브라우저(anon·로그인 회원)의 직접 쓰기 차단 — 쓰기는 서버 API(service_role)만
revoke insert, update, delete, truncate on
  public.songs, public.studio_jobs, public.blind_reviews, public.expert_reviews,
  public.rights_declarations, public.review_events, public.point_ledger,
  public.settlement_ledger, public.store_subscriptions, public.store_play_logs,
  public.beta_surveys, public.chart_play_logs
from anon, authenticated;
revoke update (title, artist_name, genre, youtube_url) on public.songs from anon, authenticated;
-- 2) 곡 원본 경로(wav_key)·회원 ID 직접 조회 차단 (차트는 서버 API 가 내려줌)
revoke select on public.songs from anon, authenticated;
-- 3) 관리자용 뷰 차단 (뷰는 RLS 를 우회함)
revoke all on public.v_monthly_uploads, public.v_admin_settlement_summary,
  public.v_beta_survey_summary from anon, authenticated;
-- 4) 서버 전용 함수 execute 회수 (정의된 함수만 — migrations 로 추가된 함수도 포함)
do $$
declare fn text;
begin
  foreach fn in array array[
    'public.record_chart_play(uuid, uuid, integer)',
    'public.recompute_song_scores(uuid)',
    'public.release_matured_points()',
    'public.kaim_claim_lyrics_quota(uuid, text, integer, text, text, text, text)',
    -- 완곡 영상·유튜브 RPC — 이 파일을 다시 실행해도 브라우저에 열리지 않게
    'public.video_quota(uuid, timestamptz)', 'public.video_sweep(uuid)', 'public.video_sweep_all()',
    'public.video_reserve(uuid, uuid, text, text, text, text, jsonb, jsonb, text, text, text, boolean)',
    'public.video_finish(uuid, boolean, jsonb, text)', 'public.video_upload_issue(uuid, text, text, bigint)',
    'public.video_expire_jobs()', 'public.video_translate_claim(uuid)',
    'public.youtube_upload_claim(uuid, uuid, text, text)', 'public.youtube_upload_mark(uuid, text)',
    'public.youtube_upload_finish(uuid, boolean, text, text, text)',
    'public.expire_overdue_blind_reviews(timestamptz, uuid)',
    'public.submit_expert_review(uuid, uuid, smallint, smallint, smallint, smallint, public.expert_recommendation, text, integer, numeric, integer)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('revoke execute on function %s from public, anon, authenticated', fn);
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;

-- 5) 심사 배정 표(migrations/20261227_04 에서 생성)도 브라우저 쓰기 차단
do $$
declare t text;
begin
  foreach t in array array['public.blind_reviewers', 'public.expert_assignments'] loop
    if to_regclass(t) is not null then
      execute format('revoke insert, update, delete, truncate on %s from anon, authenticated', t);
    end if;
  end loop;
end $$;

comment on table public.songs is 'K-AI MUSIC 심사 곡. stage 1~5 / final_grade PREMIUM·SELECTED·OPEN·BGM';
comment on table public.studio_jobs is 'GPU 음향 워커 작업. params 에 EQ·LUFS·스템·악기 추가 설정 전체를 JSONB 로 보관';
comment on table public.settlement_ledger is '수익 정산 원장. 개인 3.3% 원천징수(Generated Column) · 최소 정산액 미달 시 이월';

-- ============================================================================
-- 2026-12-22 공개 조건 보강 (migrations/2026-12-22_conditions.sql 과 동일)
--   · studio_jobs_one_active : 회원당 진행 중(queued/dispatched/running) 작업 1건을 DB 가 보장
--   · kaim_claim_upload_slot : 업로드 완료 시점에 월 한도를 원자적으로 확인(advisory lock)
--   ⚠ 위의 "grant ... on all functions ... to authenticated" 가 함수 execute 를 다시 열지 않도록
--     kaim_claim_upload_slot 은 정의 직후 public·anon·authenticated 에서 회수하고 service_role 만 허용한다.
-- ============================================================================
update public.studio_jobs set status = 'failed', error = '처리 시간 초과', finished_at = now()
 where status in ('queued','dispatched','running') and updated_at < now() - interval '45 minutes';

update public.studio_jobs j set status = 'failed', error = '중복 작업 정리', finished_at = now()
 where status in ('queued','dispatched','running')
   and exists (select 1 from public.studio_jobs k
                where k.user_id = j.user_id and k.status in ('queued','dispatched','running')
                  and (k.created_at, k.id) > (j.created_at, j.id));

create unique index if not exists studio_jobs_one_active
  on public.studio_jobs (user_id) where status in ('queued','dispatched','running');

create or replace function public.kaim_claim_upload_slot(p_user_id uuid, p_song_id uuid, p_limit integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_used integer;
begin
  perform pg_advisory_xact_lock(hashtext('kaim_upload:' || p_user_id::text));
  select count(*) into v_used from public.songs
   where user_id = p_user_id and status not in ('draft','rejected')
     and created_at >= (date_trunc('month', now() at time zone 'utc') at time zone 'utc');
  if p_limit is not null and v_used >= p_limit then return false; end if;
  update public.songs set status = 'uploaded'
   where id = p_song_id and user_id = p_user_id and status = 'draft';
  return found;
end $$;

revoke all on function public.kaim_claim_upload_slot(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.kaim_claim_upload_slot(uuid, uuid, integer) to service_role;
