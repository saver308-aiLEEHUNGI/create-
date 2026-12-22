-- K-AI MUSIC 공개 조건 보강 (2026-12-22, 기준 커밋 e52dc92)
-- Supabase SQL Editor 에서 실행. 여러 번 실행해도 됩니다.
-- 주의: SQL 만으로는 끝나지 않습니다. 함께 드린 수정 지시서의 코드 변경이 필요합니다.

-- 1) 스튜디오: 회원당 진행 중 작업 1건을 DB 가 보장
--    먼저 45분 넘게 멈춘 작업과 중복 진행 작업을 실패 처리합니다.
update public.studio_jobs set status = 'failed', error = '처리 시간 초과', finished_at = now()
 where status in ('queued','dispatched','running') and updated_at < now() - interval '45 minutes';

update public.studio_jobs j set status = 'failed', error = '중복 작업 정리', finished_at = now()
 where status in ('queued','dispatched','running')
   and exists (select 1 from public.studio_jobs k
                where k.user_id = j.user_id and k.status in ('queued','dispatched','running')
                  and (k.created_at, k.id) > (j.created_at, j.id));

create unique index if not exists studio_jobs_one_active
  on public.studio_jobs (user_id) where status in ('queued','dispatched','running');

-- 2) 업로드: 월 한도를 '업로드 완료' 시점에 원자적으로 확인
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
