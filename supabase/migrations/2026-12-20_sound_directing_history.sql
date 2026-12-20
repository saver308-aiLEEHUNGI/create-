-- ============================================================================
-- 2026-12-20 · 믹싱·마스터링 인간 기여(사운드 디렉팅) 이력 (K-AI MUSIC · 공용)
--
-- 대상: Supabase 프로젝트 yakvluktnfudwmzmpiss
--   1) public.aimm_runs — AI MIXMASTER 와 공용 실행 기록에 사운드 디렉팅 요약 컬럼 추가
--   2) public.songs     — K-AI MUSIC 심사 업로드 곡의 마스터링 설정·기여 요약 컬럼 추가
-- 실행: Supabase SQL Editor 또는 Management API(database/query)에서 1회.
--       재실행해도 안전(idempotent).
--
--   · track_title      : 곡 제목
--   · contrib_summary  : 한 줄 요약 (예: "직접 사운드 디렉팅 4항목 (보컬 게인 +3.0dB · …)")
--   · contrib_detail   : 상세 조절 내역 JSON (스템·EQ·컴프·타깃 LUFS·레퍼런스 매칭 등)
--   · manual_count     : 사용자가 직접 조절한 항목 수 (0 = 원클릭 자동 / 원본 유지)
-- ============================================================================

alter table public.aimm_runs
  add column if not exists track_title text,
  add column if not exists contrib_summary text,
  add column if not exists contrib_detail jsonb,
  add column if not exists manual_count integer not null default 0,
  add column if not exists proof_hash text;

alter table public.songs
  add column if not exists contrib_summary text,
  add column if not exists contrib_detail jsonb,
  add column if not exists manual_count integer not null default 0;

alter table public.lyrics_notes
  add column if not exists proof_hash text;

comment on column public.aimm_runs.track_title is '사운드 디렉팅 이력 — 곡 제목';
comment on column public.aimm_runs.contrib_summary is '사운드 디렉팅 이력 — 한 줄 요약';
comment on column public.aimm_runs.contrib_detail is '사운드 디렉팅 이력 — 상세 조절 내역(JSON: 스템·EQ·컴프·타깃 LUFS·레퍼런스 매칭)';
comment on column public.aimm_runs.manual_count is '사용자가 직접 조절한 항목 수 (0 = 원클릭 자동 / 원본 유지)';
comment on column public.aimm_runs.proof_hash is '공인용 위변조 방지 증빙 해시 (SHA-256, 기록 내용 canonical hash)';
comment on column public.lyrics_notes.proof_hash is '공인용 위변조 방지 증빙 해시 (SHA-256, 보관함 내용 canonical hash)';

comment on column public.songs.contrib_summary is '사운드 디렉팅 이력 — 심사 업로드 곡의 마스터링 설정 요약';
comment on column public.songs.contrib_detail is '사운드 디렉팅 이력 — 심사 업로드 곡의 상세 마스터링 설정(JSON)';
comment on column public.songs.manual_count is '심사 업로드 곡에서 사용자가 직접 조절한 항목 수 (0 = 원클릭 자동 / 원본 유지)';

create index if not exists songs_user_contrib_idx
  on public.songs (user_id, created_at desc)
  where contrib_summary is not null or studio_job_id is not null;

grant select, insert, update, delete on public.aimm_runs to service_role;
grant select, insert, update, delete on public.songs to service_role;
