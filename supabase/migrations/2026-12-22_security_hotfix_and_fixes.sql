-- ============================================================================
-- 2026-12-22 · K-AI MUSIC 출시 차단 핫픽스 + 후속 보강
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss (k-aimusic)
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회 실행.
--       여러 번 실행해도 안전(idempotent).
--
-- 포함 내용
--   1) 브라우저(anon·authenticated) 직접 쓰기/조회 차단 — 쓰기는 서버(service_role)만
--   2) 관리자용 집계 뷰 권한 회수 + service_role 명시 부여
--   3) 서버 전용 함수 execute 회수 (재생수·점수 재계산·포인트 확정·작사 한도 원자 차감)
--   4) 블라인드 21건(전문가 11건) 초과 시 점수 계산이 멈추던 CHECK 제약 완화
--   5) 블라인드 포인트 중복 지급 방지 유니크 인덱스 (point_ledger_blind_once)
--      + 3차 진출·PREMIUM 보상 중복 지급 방지 유니크 인덱스 (point_ledger_reward_once)
--   6) v_monthly_uploads 가 거절(rejected) 곡을 한도에서 제외하도록 수정
--   7) AI 작사 월 한도를 동시 요청에도 넘지 않게 막는 원자적 슬롯 함수 kaim_claim_lyrics_quota
--
-- 주의
--   · AI MIXMASTER(ai-mixmaster-web) 는 K-AI 테이블을 브라우저에서 직접 읽고 쓰지 않는다
--     (서버의 service_role 클라이언트만 사용, 2026-12-22 소스 확인). 그래서 이 잠금이 안전하다.
--   · schema.sql 을 다시 실행하면 일부 권한이 되살아날 수 있다. schema.sql 에도 같은
--     권한 회수 구문을 넣어 두었지만, 수동으로 다시 실행했다면 이 파일도 재실행하라.
-- ============================================================================

begin;

-- 1) 브라우저(anon·로그인 회원)의 직접 쓰기 차단. 쓰기는 서버 API(service_role)만.
revoke insert, update, delete, truncate on
  public.songs, public.studio_jobs, public.blind_reviews, public.expert_reviews,
  public.rights_declarations, public.review_events, public.point_ledger,
  public.settlement_ledger, public.store_subscriptions, public.store_play_logs,
  public.beta_surveys, public.chart_play_logs
from anon, authenticated;
-- 컬럼 단위로 따로 준 update 권한도 회수
revoke update (title, artist_name, genre, youtube_url) on public.songs from anon, authenticated;

-- 2) 곡 원본 경로(wav_key)·회원 ID 직접 조회 차단 (차트·BGM 은 서버 API 가 내려줌)
revoke select on public.songs from anon, authenticated;

-- 3) 관리자용 뷰 차단 (뷰는 RLS 를 우회함) + 서버 조회 권한 명시
revoke all on public.v_monthly_uploads, public.v_admin_settlement_summary,
  public.v_beta_survey_summary from anon, authenticated;
grant select on public.v_monthly_uploads, public.v_admin_settlement_summary,
  public.v_beta_survey_summary to service_role;

-- 4) 서버 전용 함수 잠금
revoke execute on function public.record_chart_play(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.recompute_song_scores(uuid)            from public, anon, authenticated;
revoke execute on function public.release_matured_points()               from public, anon, authenticated;
grant execute on function public.record_chart_play(uuid, uuid, integer) to service_role;
grant execute on function public.recompute_song_scores(uuid)            to service_role;
grant execute on function public.release_matured_points()               to service_role;

-- 5) 평가가 21건(전문가 11건)을 넘으면 점수 계산이 멈추는 제약 해제
alter table public.songs drop constraint if exists songs_blind_count_check;
alter table public.songs add constraint songs_blind_count_check check (blind_count >= 0);
alter table public.songs drop constraint if exists songs_expert_count_check;
alter table public.songs add constraint songs_expert_count_check check (expert_count >= 0);

commit;

-- 6) 거절된 업로드는 월 한도에서 제외 (서버 auth.ts 집계와 같은 기준)
create or replace view public.v_monthly_uploads as
select
  user_id,
  date_trunc('month', created_at)::date as month,
  count(*)::integer as upload_count
from public.songs
where status not in ('draft', 'rejected')
group by user_id, date_trunc('month', created_at);

revoke all on public.v_monthly_uploads from anon, authenticated;
grant select on public.v_monthly_uploads to service_role;

-- 7) 블라인드 포인트 중복 지급 방지 (이미 중복 행이 있으면 정리 후 생성)
create unique index if not exists point_ledger_blind_once
  on public.point_ledger (user_id, ref_id) where reason = 'blind_review';

-- 3차 진출(+500P)·PREMIUM 보상(+1,000P)도 같은 곡에 한 번만 지급
create unique index if not exists point_ledger_reward_once
  on public.point_ledger (user_id, ref_id) where reason in ('expert_entry', 'premium_bonus');

-- 8) AI 작사 월 한도 원자 차감 — 동시 요청으로 한도를 넘지 않게 잠금 안에서 집계·선점(insert)한다.
--    성공 시 aimm_lyrics_runs.id 를 돌려주고, 한도 초과면 null.
--    호출자는 AI 생성이 실패하면 이 행을 지우고, 성공하면 model 을 실제 모델명으로 갱신한다.
create or replace function public.kaim_claim_lyrics_quota(
  p_user_id uuid,
  p_month text,
  p_limit integer,          -- null 이면 무제한(관리자)
  p_genre text,
  p_mood text,
  p_lang text,
  p_theme text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_used integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('kaim_lyrics:' || p_user_id::text || ':' || p_month));
  select count(*) into v_used
    from public.aimm_lyrics_runs
   where user_id = p_user_id and month = p_month and charged = true;
  if p_limit is not null and p_limit >= 0 and v_used >= p_limit then
    return null;
  end if;
  insert into public.aimm_lyrics_runs (user_id, month, genre, mood, lang, theme, model, charged)
  values (p_user_id, p_month, nullif(p_genre, ''), nullif(p_mood, ''), p_lang, left(coalesce(p_theme, ''), 200), 'pending', true)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.kaim_claim_lyrics_quota(uuid, text, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.kaim_claim_lyrics_quota(uuid, text, integer, text, text, text, text) to service_role;

comment on function public.kaim_claim_lyrics_quota(uuid, text, integer, text, text, text, text) is
  'AI 작사 월 한도 원자적 슬롯 선점 — advisory lock 안에서 집계 후 charged 행 insert. 한도 초과 시 null.';
