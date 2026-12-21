-- ============================================================================
-- 2026-12-21 · 공정차트 무료 재생기 — 회원 유효 재생 기록(chart_play_logs) + record_chart_play()
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회.
--       재실행해도 안전(idempotent).
--
-- 배경
--   · 차트(/chart)에 비회원 무료 '바로 듣기' 재생기를 붙인다. 비회원은 60초 미리듣기만 가능하고,
--     비회원 재생은 차트 순위(play_count / chart_score)에 절대 반영하지 않는다.
--   · 로그인 회원이 공개 차트 곡을 30초 이상 실제로 청취한 경우에만 '유효 재생'으로 1일 1회 반영한다.
--     (같은 회원이 같은 곡을 반복 재생해 순위를 올리는 어뷰징 방지)
--
-- 쓰기는 서버 API(/api/chart/play, Service Role)만 수행한다. RLS 는 켜 두고
-- anon/authenticated 정책을 만들지 않아 브라우저에서 직접 접근할 수 없게 한다.
-- ============================================================================

create table if not exists public.chart_play_logs (
  id bigint generated always as identity primary key,
  song_id uuid not null references public.songs (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  listened_seconds integer not null default 0 check (listened_seconds between 0 and 3600),
  /** true = 차트 유효 재생으로 반영된 행 (counted_on 필수) / false = 미반영 감사 로그 */
  counted boolean not null default false,
  /** 유효 재생 반영 날짜(KST 기준). 하루 1회 제한의 기준 */
  counted_on date,
  created_at timestamptz not null default now(),
  constraint chart_play_logs_counted_needs_day check (not counted or counted_on is not null)
);

create index if not exists chart_play_logs_song_idx on public.chart_play_logs (song_id, created_at desc);
create index if not exists chart_play_logs_user_idx on public.chart_play_logs (user_id, created_at desc);

-- 같은 회원 · 같은 곡 · 같은 날(KST)에는 유효 재생 1회만
create unique index if not exists chart_play_logs_once_per_day_idx
  on public.chart_play_logs (song_id, user_id, counted_on)
  where counted;

alter table public.chart_play_logs enable row level security;

-- 공개 차트(v_chart_public)에 오르는 곡인지 — 뷰 정의와 같은 조건
create or replace function public.is_chart_visible_song(p_song_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.songs s
     where s.id = p_song_id
       and s.status = 'completed'
       and s.published_at is not null
       and s.final_grade in ('SELECTED', 'PREMIUM', 'BGM')
  );
$$;

/**
 * 회원 유효 재생 기록 — 원자적으로 집계한다.
 *  1) 30초 미만이면 too_short
 *  2) 공개 차트 곡이 아니면 not_chart_song
 *  3) 오늘(KST) 이미 반영된 (합)/곡이면 already_counted_today (감사 로그만 남김)
 *  4) 처음이면 counted 행 기록 → songs.play_count +1 → recompute_song_scores() 로 chart_score 재계산
 */
create or replace function public.record_chart_play(
  p_song_id uuid,
  p_user_id uuid,
  p_listened_seconds integer
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_listened integer := least(greatest(coalesce(p_listened_seconds, 0), 0), 3600);
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_inserted boolean;
  v_reason text;
  v_play integer;
begin
  if v_listened < 30 then
    return jsonb_build_object('counted', false, 'reason', 'too_short', 'play_count', null);
  end if;

  if not public.is_chart_visible_song(p_song_id) then
    return jsonb_build_object('counted', false, 'reason', 'not_chart_song', 'play_count', null);
  end if;

  if not exists (select 1 from public.users u where u.id = p_user_id) then
    return jsonb_build_object('counted', false, 'reason', 'no_member', 'play_count', null);
  end if;

  insert into public.chart_play_logs (song_id, user_id, listened_seconds, counted, counted_on)
  values (p_song_id, p_user_id, v_listened, true, v_day)
  on conflict (song_id, user_id, counted_on) where counted do nothing
  returning true into v_inserted;

  if coalesce(v_inserted, false) then
    update public.songs
       set play_count = play_count + 1
     where id = p_song_id;
    perform public.recompute_song_scores(p_song_id);
    v_reason := 'counted';
  else
    -- 오늘 이미 반영된 재생 — 집계하지 않고 감사 로그만 남긴다.
    insert into public.chart_play_logs (song_id, user_id, listened_seconds, counted, counted_on)
    values (p_song_id, p_user_id, v_listened, false, null);
    v_reason := 'already_counted_today';
  end if;

  select play_count into v_play from public.songs where id = p_song_id;

  return jsonb_build_object(
    'counted', coalesce(v_inserted, false),
    'reason', v_reason,
    'play_count', v_play
  );
end $$;

revoke all on function public.record_chart_play(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.record_chart_play(uuid, uuid, integer) to service_role;
