-- K-AI MUSIC · 심사 배정 보강 (20261227_04 다음에 실행 · 여러 번 실행해도 안전)
--
-- ① 블라인드 배정 트리거 : 평가자 상한(3곡) + 곡 정원(5명) + 신청·휴식 상태 + 2단계 여부를 DB 가 최종 확인
-- ② 전문가 배정 트리거   : 곡 정원(3명) + 전문가 1인 동시 상한(10곡) + 본인 곡, 만료→재배정 갱신에도 적용
-- ③ expire_overdue_blind_reviews : 만료 처리와 연속 만료 집계를 한 트랜잭션으로 (같은 기한 묶음은 1회로 센다)
-- ④ submit_expert_review : 배정 확인·심사 저장·배정 완료를 한 트랜잭션으로

begin;

-- ---------------------------------------------------------------- ① 블라인드 ----
create or replace function public.enforce_blind_max_active()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r public.blind_reviewers%rowtype;
  v_count integer;
begin
  -- 새로 "진행 중"이 되는 경우만 검사한다 (assigned → in_progress 같은 갱신은 통과)
  if new.status not in ('assigned', 'in_progress') then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('assigned', 'in_progress') then return new; end if;

  -- 잠금 순서는 항상 평가자 → 곡 (교착 방지)
  perform pg_advisory_xact_lock(hashtextextended('blind_reviewer:' || new.reviewer_id::text, 0));
  select * into r from public.blind_reviewers where user_id = new.reviewer_id for share;
  if not found or not r.opted_in or r.is_paused then
    raise exception 'blind_reviewer_not_available' using errcode = 'check_violation';
  end if;
  select count(*) into v_count from public.blind_reviews
   where reviewer_id = new.reviewer_id and id <> new.id and status in ('assigned', 'in_progress');
  if v_count >= r.max_active then
    raise exception 'blind_reviewer_max_active' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('blind_song:' || new.song_id::text, 0));
  if not exists (select 1 from public.songs where id = new.song_id and stage = 2 and status = 'in_review') then
    raise exception 'blind_song_closed' using errcode = 'check_violation';
  end if;
  select count(*) into v_count from public.blind_reviews
   where song_id = new.song_id and id <> new.id and status in ('assigned', 'in_progress', 'submitted');
  if v_count >= 5 then
    raise exception 'blind_song_quorum_full' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists blind_reviews_max_active on public.blind_reviews;
create trigger blind_reviews_max_active before insert or update of status on public.blind_reviews
  for each row execute function public.enforce_blind_max_active();

-- ---------------------------------------------------------------- ② 전문가 ----
create or replace function public.enforce_expert_quorum()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if new.status = 'expired' then return new; end if;
  -- 이미 정원에 포함된 행의 갱신(assigned → submitted)은 통과
  if tg_op = 'UPDATE' and old.status in ('assigned', 'submitted') then return new; end if;
  -- 같은 (곡, 전문가) 행이 있으면 ON CONFLICT 갱신(또는 23505) — 정원은 UPDATE 트리거가 검사한다
  if tg_op = 'INSERT' and exists (
    select 1 from public.expert_assignments where song_id = new.song_id and expert_id = new.expert_id
  ) then return new; end if;

  if exists (select 1 from public.songs where id = new.song_id and user_id = new.expert_id) then
    raise exception 'expert_own_song' using errcode = 'check_violation';
  end if;
  if new.status = 'assigned' then
    perform pg_advisory_xact_lock(hashtextextended('expert_user:' || new.expert_id::text, 0));
    select count(*) into v_count from public.expert_assignments
     where expert_id = new.expert_id and id <> new.id and status = 'assigned';
    if v_count >= 10 then
      raise exception 'expert_max_active' using errcode = 'check_violation';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('expert_song:' || new.song_id::text, 0));
  select count(*) into v_count from public.expert_assignments
   where song_id = new.song_id and id <> new.id and status in ('assigned', 'submitted');
  if v_count >= 3 then
    raise exception 'expert_quorum_full' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists expert_assignments_quorum on public.expert_assignments;
create trigger expert_assignments_quorum before insert or update of status on public.expert_assignments
  for each row execute function public.enforce_expert_quorum();

-- ---------------------------------------------------------------- ③ 만료 + 연속 만료 ----
-- · 이미 2단계를 벗어난 곡의 배정은 벌점 없이 닫는다.
-- · 같은 기한(due_at)으로 함께 배정된 여러 곡을 한꺼번에 놓친 것은 "1회"로 센다.
-- · 휴식 중이면 세지 않는다. 연속 2회면 auto_expired_2 로 자동 휴식.
create or replace function public.expire_overdue_blind_reviews(p_now timestamptz, p_review_id uuid default null)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_expired integer := 0;
  v_paused integer := 0;
begin
  -- 할 일이 없으면 잠금 없이 끝낸다 (화면을 열 때마다 호출되므로)
  if not exists (
    select 1 from public.blind_reviews
     where status in ('assigned', 'in_progress') and due_at <= p_now and (p_review_id is null or id = p_review_id)
  ) then
    return jsonb_build_object('expired', 0, 'auto_paused', 0);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('blind_expire', 0));

  with done as (
    update public.blind_reviews b set status = 'expired', expired_at = p_now
     where b.status in ('assigned', 'in_progress') and b.due_at <= p_now
       and (p_review_id is null or b.id = p_review_id)
    returning b.id, b.song_id, b.reviewer_id, b.due_at
  ), misses as (
    select d.reviewer_id, count(distinct d.due_at)::integer as n
      from done d
      join public.songs s on s.id = d.song_id and s.stage = 2 and s.status = 'in_review'
     where not exists ( -- 같은 묶음의 다른 곡이 이미 만료로 집계됐으면 다시 세지 않는다
       select 1 from public.blind_reviews o
        where o.reviewer_id = d.reviewer_id and o.due_at = d.due_at and o.status = 'expired'
     )
     group by d.reviewer_id
  ), upd as (
    update public.blind_reviewers r
       set consecutive_expiries = least(r.consecutive_expiries + m.n, 32767)::smallint,
           is_paused = r.consecutive_expiries + m.n >= 2,
           pause_reason = case when r.consecutive_expiries + m.n >= 2 then 'auto_expired_2' else r.pause_reason end
      from misses m
     where r.user_id = m.reviewer_id and not r.is_paused
    returning r.is_paused
  )
  select (select count(*) from done), (select count(*) from upd where is_paused) into v_expired, v_paused;
  return jsonb_build_object('expired', v_expired, 'auto_paused', v_paused);
end $$;

-- ---------------------------------------------------------------- ④ 전문가 제출 ----
-- 반환: ok | song_not_found | own_song | not_in_expert_stage | not_assigned | already_submitted | assignment_expired
create or replace function public.submit_expert_review(
  p_song_id uuid, p_expert_id uuid,
  p_mix smallint, p_musicality smallint, p_originality smallint, p_market smallint,
  p_recommendation public.expert_recommendation, p_comment text,
  p_listened integer, p_duration numeric, p_min_listen integer
) returns text language plpgsql set search_path = public as $$
declare
  v_song record;
  a public.expert_assignments%rowtype;
begin
  select user_id, stage into v_song from public.songs where id = p_song_id for share;
  if not found then return 'song_not_found'; end if;
  if v_song.user_id = p_expert_id then return 'own_song'; end if;
  if v_song.stage <> 4 then return 'not_in_expert_stage'; end if;

  select * into a from public.expert_assignments
   where song_id = p_song_id and expert_id = p_expert_id for update;
  if not found then return 'not_assigned'; end if;
  if a.status = 'submitted' then return 'already_submitted'; end if;
  if a.status = 'expired' then return 'assignment_expired'; end if;
  if a.due_at <= now() then
    update public.expert_assignments set status = 'expired', expired_at = now() where id = a.id;
    return 'assignment_expired';
  end if;

  insert into public.expert_reviews (
    song_id, expert_id, mix_score, musicality_score, originality_score, market_score,
    recommendation, comment, status, listened_seconds, duration_seconds, min_listen_seconds,
    listen_completed_at, submitted_at
  ) values (
    p_song_id, p_expert_id, p_mix, p_musicality, p_originality, p_market,
    p_recommendation, p_comment, 'submitted', p_listened, p_duration, p_min_listen, now(), now()
  )
  on conflict (song_id, expert_id) do update set
    mix_score = excluded.mix_score, musicality_score = excluded.musicality_score,
    originality_score = excluded.originality_score, market_score = excluded.market_score,
    recommendation = excluded.recommendation, comment = excluded.comment, status = 'submitted',
    listened_seconds = excluded.listened_seconds, duration_seconds = excluded.duration_seconds,
    min_listen_seconds = excluded.min_listen_seconds,
    listen_completed_at = excluded.listen_completed_at, submitted_at = excluded.submitted_at;
  update public.expert_assignments set status = 'submitted' where id = a.id;
  return 'ok';
end $$;

revoke all on function public.expire_overdue_blind_reviews(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.expire_overdue_blind_reviews(timestamptz, uuid) to service_role;
revoke all on function public.submit_expert_review(uuid, uuid, smallint, smallint, smallint, smallint, public.expert_recommendation, text, integer, numeric, integer) from public, anon, authenticated;
grant execute on function public.submit_expert_review(uuid, uuid, smallint, smallint, smallint, smallint, public.expert_recommendation, text, integer, numeric, integer) to service_role;

-- 리마인드 기록에서 평가자 식별값 제거 (review_events 는 곡 소유자 조회 정책이 걸린 표)
update public.review_events
   set payload = payload - 'reviewer_id' - 'review_id' - 'expert_id' - 'assignment_id'
 where event in ('blind_due_reminder', 'expert_due_reminder');

commit;
notify pgrst, 'reload schema';
