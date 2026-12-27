-- K-AI MUSIC 완곡 가사 영상 — 경로 ③(완성본 MP4 그대로 등록)을 월 제작 횟수에서 임시 제외 (2026-12-27 사용자 승인)
-- 20261227_01·02 다음에 실행. 여러 번 실행해도 안전(멱등).
--
-- 임시 정책(유튜브 자동 업로드가 열리기 전까지):
--   · 경로 ③(path = 'complete') 완성본 MP4 등록은 월 제작 횟수에서 차감하지 않는다(charged = false).
--     → video_quota 의 used(이번 달 사용)에 세지 않으므로 월 한도가 소진돼도 ③은 no_quota 로 막지 않는다.
--   · 보호 장치는 그대로 둔다 — 하루 한도(daily_limit → too_many) · 동시 1건(already_running) ·
--     파일 500MB 상한 · 24시간 업로드 20개/합계 5GB(video_upload_issue) · Modal ffprobe(진짜 MP4·해상도·오디오 트랙) 검사.
--   · ①②(auto·bg_video)는 지금과 똑같이 월 1회 차감하고 월 한도에서 막는다.
--
-- 되돌리기(유튜브 업로드 오픈 — YOUTUBE_CLIENT_ID·YOUTUBE_CLIENT_SECRET 설정 시):
--   아래 함수의 [임시 정책 스위치] v_complete_exempt 를 false 로 바꿔 다시 실행한다.
--   웹의 frontend/src/lib/video/video-limits.ts · VIDEO_COMPLETE_MONTHLY_EXEMPT 도 함께 false 로 바꾼다.

create or replace function public.video_reserve(
  p_user uuid, p_song uuid, p_title text, p_artist text, p_lyrics text, p_lyrics_en text,
  p_sync jsonb, p_options jsonb, p_path text, p_source_key text, p_spec_hash text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  q jsonb; adm boolean; reused public.video_jobs; v_charge boolean := true; j uuid;
  v_path text := coalesce(p_path, 'auto');
  -- [임시 정책 스위치] true = 경로 ③ 완성본 등록을 월 제작 횟수에서 제외(차감·월 한도 차단 안 함).
  --   유튜브 업로드 오픈 시 false 로 바꿔 다시 실행한다.
  v_complete_exempt boolean := true;
  v_complete_free boolean;
begin
  if p_consent is not true then return jsonb_build_object('ok', false, 'code', 'need_consent'); end if;
  if v_path not in ('auto', 'bg_video', 'complete') then return jsonb_build_object('ok', false, 'code', 'bad_request'); end if;
  v_complete_free := v_complete_exempt and v_path = 'complete';
  perform pg_advisory_xact_lock(hashtextextended('video:' || p_user::text, 0));
  perform public.video_sweep(p_user);
  -- 한 회원이 동시에 한 건만 (③도 그대로)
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
    -- ③ 완성본(임시 제외)은 월 한도(left·hard_cap) 검사를 건너뛴다. ①②는 그대로 막는다.
    if not v_complete_free then
      if (q->>'left')::int <= 0 or (q->>'used')::int >= (q->>'hard_cap')::int then
        return jsonb_build_object('ok', false, 'code', 'no_quota', 'quota', q);
      end if;
    end if;
    -- 하루 한도(폭주 방지)는 ③ 포함 그대로 적용한다
    if (q->>'daily_left')::int <= 0 then
      return jsonb_build_object('ok', false, 'code', 'too_many', 'quota', q);
    end if;
  end if;
  -- ③ 완성본(임시 제외)은 charged=false → video_quota 의 used(이번 달 사용)에 세지 않는다
  v_charge := (not adm) and (not v_complete_free);
  insert into public.video_jobs(user_id, song_id, title, artist, lyrics, lyrics_en, sync, options, path, source_key, spec_hash, charged, consent_at)
  values (p_user, p_song, left(coalesce(p_title, ''), 120), left(coalesce(p_artist, ''), 120), left(coalesce(p_lyrics, ''), 12000),
          left(coalesce(p_lyrics_en, ''), 12000), coalesce(p_sync, '{}'::jsonb), coalesce(p_options, '{}'::jsonb),
          v_path, nullif(p_source_key, ''), nullif(p_spec_hash, ''), v_charge, now())
  returning id into j;
  return jsonb_build_object('ok', true, 'job_id', j, 'charged', v_charge, 'reuse', false, 'quota', public.video_quota(p_user));
end $$;

revoke all on function public.video_reserve(uuid,uuid,text,text,text,text,jsonb,jsonb,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.video_reserve(uuid,uuid,text,text,text,text,jsonb,jsonb,text,text,text,boolean) to service_role;

notify pgrst, 'reload schema';
