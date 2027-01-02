# K-AI MUSIC · 실제 웹 서비스 + AI 음향 GPU 워커

`k-aimusic.com` / `koreaaimusic.com` 을 실제로 운영하기 위한 초기 코드베이스입니다.
프로토타입(`mini-apps/kaim-prototype`)의 화면·기능 구조를 Next.js + Supabase + Cloudflare R2 + GPU 워커 3계층으로 옮겼습니다.

- 홈 · 공정차트(일반 50·30 / 전문가 30·20 / 300위 확장) · AI 스튜디오(일반용 원클릭 · 빠른 전문가 2스템 · 최고의 마스터링 6스템) · 블라인드 심사(90초·4항목) · 내 방(5단계 심사) · 매장 BGM · 전문가 콘솔(곡 길이 80% 청취 인증) · 관리자 결산
- 모바일 하단 탭 + PC 사이드바 반응형 (프로토타입의 `max-width 780px` 한계를 넘어 전 기기 대응)
- 실제 WAV 검증(16/24-bit · 44.1/48kHz · 150MB · 곡 길이), R2 presigned 업로드, GPU 작업 큐·콜백 서명, 5단계 상태 전이, 3.3% 원천징수 정산 스키마, RLS

---

## 1. 구성

| 계층 | 기술 | 역할 |
|---|---|---|
| ① 웹·API·DB | Next.js 15 App Router + Supabase(Postgres) | 화면, 인증, 심사 상태 전이, 정산 원장, RLS |
| ② 음원 저장·송출 | Cloudflare R2 (S3 호환) | 원본/마스터 WAV, presigned PUT·GET, 매장 스트리밍 |
| ③ AI 음향 GPU | FastAPI + Demucs/PyTorch (RunPod·Modal·자체 GPU) | 6스템 분리, EQ·LUFS·트루피크 마스터링, 1차 AI 청음 |

```
projects/k-aimusic-web
├── README.md                  ← 이 문서
├── .env.example               ← 환경변수 전체 목록
├── frontend/                  ← Next.js 앱 (Vercel 배포 단위)
│   ├── src/app/
│   │   ├── layout.tsx / page.tsx(홈)
│   │   ├── chart · studio · blind · room · bgm · expert · admin  (7개 화면)
│   │   └── api/
│   │       ├── me/route.ts                     세션·플랜·쿼터
│   │       ├── chart/route.ts                  공정차트(public/expert)
│   │       ├── studio/upload/route.ts          스튜디오 입력 WAV presigned PUT
│   │       ├── studio/process/route.ts         작업 생성 + GPU 큐 전송 + 상태 조회
│   │       ├── studio/process/callback/route.ts  워커 콜백(HMAC 검증)
│   │       ├── songs/route.ts                  내 곡 목록 + 5단계 진행
│   │       ├── songs/upload/route.ts           업로드 개시/완료 + WAV 헤더 검증 + 1차 AI
│   │       ├── songs/[id]/advance/route.ts     5단계 심사 상태 전이
│   │       ├── blind/reviews/route.ts          블라인드 배정·제출(+100P)
│   │       ├── expert/reviews/route.ts         3차 전문가 심사
│   │       ├── bgm/tracks/route.ts             매장 플레이리스트
│   │       ├── admin/summary/route.ts          일·주·월 결산
│   │       └── demo-login/route.ts             체험 로그인(운영에서 403)
│   ├── src/components/        ← 화면 컴포넌트 (StudioView, RoomView, …)
│   └── src/lib/               ← 도메인 로직 (plans, scoring, review-pipeline, wav, r2, …)
├── supabase/
│   └── schema.sql             ← 테이블·뷰·함수·트리거·RLS 전체 (재실행 안전)
└── audio-engine/              ← GPU 워커 (Docker / RunPod / Modal)
    ├── main.py                ← FastAPI /process · /analyze · /health
    ├── pipeline.py            ← 3모드 믹싱·마스터링 체인
    ├── dsp.py                 ← 6밴드 EQ·컴프·LUFS·트루피크 리미터·폭·리버브·정밀 피치시프트
    ├── reference_match.py     ← 레퍼런스 기준곡 32밴드 톤·RMS 매칭
    ├── separator.py           ← Demucs 6스템 / 밴드 스플릿 대체
    ├── instruments.py         ← AI 세션 악기 추가(절차적 신스)
    ├── analysis.py            ← 1차 AI 청음 점수화
    ├── tests/                 ← pytest 검증(레퍼런스 매칭·피치 엔진·/process 계약)
    ├── Dockerfile             ← CUDA 12.4 + Demucs 가중치 + rubberband-cli 포함
    └── modal_app.py           ← Modal 서버리스 GPU 배포
```

---

## 2. 빠른 시작 (체험 모드)

Node 20+ / npm 필요.

```bash
cd frontend
npm install
cp ../.env.example .env.local     # 값을 채우지 않아도 체험 모드로 실행됩니다
npm run dev                        # http://localhost:3000
```

`KAIM_DEMO_MODE` 가 켜져 있고 Supabase 가 설정되지 않으면:

- 홈·차트·매장 BGM은 샘플 데이터로 바로 보입니다.
- **로그인 → 체험 모드로 둘러보기** 를 누르면 스튜디오·내 방·블라인드·전문가·관리자 화면이 열립니다.
- 스튜디오는 GPU 없이 대기열→처리→완료 상태를 시뮬레이션하고, 내 방의 [다음 심사 단계 진행]은 5단계를 차례로 밟습니다(쿠키에 진행 저장).
- 실제 파일 업로드·렌더·정산은 일어나지 않습니다.

운영 배포에서는 `KAIM_DEMO_MODE=0` 으로 두세요. 샘플 데이터가 어떤 경로로도 나가지 않습니다.

---

## 3. Supabase 설정

1. Supabase 프로젝트 생성(서울 리전 권장) → `supabase/schema.sql` 전체를 SQL Editor 에서 실행.
   - 재실행해도 안전합니다(모든 객체 `if not exists` / `drop … if exists`).
   - `auth.users` 가입 시 `public.users` 프로필이 자동 생성되는 트리거가 포함됩니다.
2. Authentication → Providers → Email 활성화. (필요 시 Confirm email 해제)
3. 가입 후 관리자 지정:
   ```sql
   update public.users set role = 'admin', plan = 'gold' where email = 'saver308@gmail.com';
   ```
4. `.env.local` 에 URL·anon key·service role key 입력.

### 스키마 요약

| 테이블 | 핵심 |
|---|---|
| `users` | `plan`(free/general/silver/gold/store_basic/store_pro), `role`(member/expert/store_owner/admin), `points`, `pending_points`, `trust_declared_at` |
| `rights_declarations` | 문답형 권리·AI 활용 확인 **이력** (v2 2027-01-02~) — 음저협·함저협 신탁계약(회원) 여부, 가사·작곡·편곡별 기여, AI 도구·요금제·공식 다운로드, 기발매/Content ID, 허위 기재 책임 동의. 회원·가입 예정·모름은 `no_trust_contract` 를 거짓으로 저장할 수 없어(DB CHECK 그대로) 이 행을 만들지 않고 `songs.contrib_detail.rightsDeclaration`(JSONB)에만 남긴다 |
| `songs` | `wav_key`(R2), `youtube_url`, `stage` 1~5, `ai_score`, `blind_score`, `top_pct`, `expert_score`, `final_grade`, `chart_score` |
| `studio_jobs` | `mode`(simple/quick_pro/master_pro), `params` JSONB(EQ·LUFS·스템·악기·키·위상), `result_key`, `report` |
| `blind_reviews` | 5인 · 90초(제약조건으로 강제) · 4항목 1~10점, 본인 곡 차단 트리거 |
| `expert_reviews` | 3인 교차, 4항목 가중(믹스 30·음악성 30·독창성 20·시장성 20) → `weighted_score` 자동 계산. **곡 길이 80% 최소 청취**(`listened_seconds` · `min_listen_seconds` · `listen_completed_at`) |
| `point_ledger` | 블라인드 +100P(7일 검증 후 확정) · 3차 진출 +500P · PREMIUM +1,000P. `apply_point_ledger` 트리거가 잔액 반영 |
| `settlement_ledger` | 매장 BGM·라이선스·Buyout·CM송·유튜브·마스터링. **3.3% 원천징수·순액 자동 컬럼** |
| `store_subscriptions` / `store_play_logs` | 매장 요금제·재생 로그 |
| 뷰 | `v_chart_public`(50·30) · `v_chart_expert`(30·20) · `v_monthly_uploads` · `v_admin_settlement_summary` |

### RLS·보안 포인트

- 곡은 **공개된 완료곡**(`status='completed'` + `published_at` + SELECTED/PREMIUM/BGM) 또는 본인 곡만 조회됩니다.
- `songs`·`users` 는 컬럼 단위 UPDATE 권한만 부여 — 클라이언트가 `stage`·`ai_score`·`final_grade`·`points` 를 조작할 수 없습니다. (`sanitize_song_write` 트리거가 2차 방어)
- 블라인드 평가는 **평가자 본인 것만** 조회 가능. 곡 창작자는 `my_song_blind_summary()` 로 인원·평균만 확인합니다(개별 점수 비공개).
- 정산·포인트 원장은 읽기만 가능하며 기록은 서버(service_role) 전용입니다.

---

## 4. Cloudflare R2 설정

1. R2 → 버킷 생성: `kaim-audio`
2. API Token(Object Read & Write) 생성 → `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_ACCOUNT_ID`
3. **CORS** — 브라우저가 presigned PUT/GET 을 직접 호출하므로 필수:

```json
[
  {
    "AllowedOrigins": ["https://k-aimusic.com", "https://koreaaimusic.com", "http://localhost:3000"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type", "range"],
    "ExposeHeaders": ["etag", "content-length"],
    "MaxAgeSeconds": 3600
  }
]
```

4. (선택) `R2_PUBLIC_BASE_URL` 에 커스텀 도메인을 붙이면 매장 BGM 재생이 서명 URL 없이 가능합니다.
5. 오브젝트 키 규칙: `uploads/{uuid}.wav`(업로드 임시 키) → 검사·복사 후 `songs/{uuid}.wav`(최종 심사 키, 사용자 ID·파일명 없음), `studio/{userId}/{mode}/{uuid}-{name}.wav`(스튜디오 입력), `masters/{userId}/{jobId}-24bit-48k.wav`(스튜디오 결과)

---

## 5. GPU 음향 워커

### 5-1. Docker (자체 GPU 서버)

```bash
cd audio-engine
docker build -t kaim-audio-engine:0.1.0 .
docker run --gpus all -p 8000:8000 \
  -e ENGINE_API_KEY=... \
  -e WORKER_CALLBACK_SECRET=... \
  -e STEM_SEPARATOR=auto \
  kaim-audio-engine:0.1.0
```

이미지에 `htdemucs_6s` 가중치가 포함되어 콜드 스타트가 짧습니다(CUDA 12.4 + cuDNN).

### 5-2. RunPod Serverless

1. Template: 위 Docker 이미지, Container Disk 40GB 이상, GPU A10G/L4(16GB) 권장
2. Endpoint 생성 → Max Workers 2, Idle Timeout 5s, **Execution Timeout 900s**, Container Concurrency 1
3. 환경변수: `ENGINE_API_KEY`, `WORKER_CALLBACK_SECRET`, `STEM_SEPARATOR=auto`
4. `.env.local`:
   ```
   AUDIO_ENGINE_PROVIDER=runpod
   AUDIO_ENGINE_URL=https://api.runpod.ai/v2/${RUNPOD_ENDPOINT_ID}
   RUNPOD_ENDPOINT_ID=...
   AUDIO_ENGINE_API_KEY=...
   ```
   Next.js 는 `/run` 으로 `{input:{...}}` 를 보내고 `id` 를 작업 키로 저장합니다.

### 5-3. Modal

```bash
pip install modal
modal secret create kaim-audio ENGINE_API_KEY=... WORKER_CALLBACK_SECRET=...
modal deploy audio-engine/modal_app.py
```

→ `AUDIO_ENGINE_PROVIDER=modal`, `AUDIO_ENGINE_URL=https://<workspace>--kaim-audio-engine.modal.run`

### 5-4. 호출 계약

```
POST {AUDIO_ENGINE_URL}/process
{
  "job_id": "...", "mode": "simple|quick_pro|master_pro",
  "inputs": [{"url":"<R2 presigned GET>","kind":"master|vocal|instrumental"}],
  "params": { "genre","key_shift","output_mode","target_lufs","true_peak_dbtp",
              "eq_bands":[{type,freq,gain_db,q}], "multiband":{low,mid,high},
              "stems":[{name,gain_db,muted,pan}], "quick_pro":{...},
              "add_instruments":["strings"], "phase_mode":"linear|analog",
              "reference_url":"<R2 presigned GET, 선택>", "match_strength":0.0~1.0 },
  "output": {"sample_rate":48000,"bit_depth":24,"result_key":"masters/…","upload_url":"<presigned PUT>"},
  "callback_url": "https://k-aimusic.com/api/studio/process/callback"
}
```

워커는 진행률·완료를 콜백으로 POST 하고, 본문 원문에 `WORKER_CALLBACK_SECRET` 로 **HMAC-SHA256**(`x-kaim-signature`) 서명을 붙입니다. Next.js 가 서명을 검증한 뒤 `studio_jobs` 를 갱신합니다.

### 5-5. 처리 내용

| 모드 | 체인 |
|---|---|
| `simple` | 장르 프리셋 EQ(저역·존재감·디에서·에어) → 출력모드 틸트 → 컴프 → 키 조절 → LUFS 정규화 → 트루피크 리미팅 |
| `quick_pro` | 보컬(디에서·게이트·볼륨) + 반주(3kHz 카브·폭·저역/에어) → 보컬 제거(MR) 옵션(중앙 상쇄) → 컴프 → 리버브 |
| `master_pro` | Demucs 6스템(`demucs.pretrained.get_model` + `demucs.apply.apply_model`, 분리 실패 시 작업 실패) → 스템 볼륨·패닝·제거 → AI 악기 레이어 → 6밴드 EQ → 3밴드 컴프 → 키 조절 → 위상 모드 → LUFS → 트루피크 리미터 → 24/48 또는 32f/96 |

공통 후처리 순서: 모드 체인 → 키 조절 → **레퍼런스 매칭(선택)** → 위상 모드 → 리샘플 → LUFS 정규화 → 트루피크 리미팅 → 페이드.

리포트에는 입력/출력의 LUFS·트루피크·크레스트, 적용된 파라미터, 분리 방식(`demucs` — 실패 시 작업 실패, 테스트 전용 `band-split`), `pitch_engine`(`rubberband` / `fallback`), `reference_match` 상세(밴드별 게인·톤 차이 before/after·RMS·크레스트), 검증 결과가 남습니다.

### 5-6. 레퍼런스 곡 매칭 · 정밀 피치시프트

**레퍼런스 매칭 (`reference_match.py`, 엔진 `kaim-refmatch-32band-v1`)**

1. 기준곡 WAV 를 FFT 평균 스펙트럼(Welch PSD)으로 분석 → 32밴드(30Hz~16kHz 로그 간격) 커브 + LUFS·RMS·크레스트
2. 같은 방법으로 현재 믹스와 비교 → 밴드별 차이를 `match_strength`(0~1) 만큼만 반영(밴드당 ±6dB 제한, 이웃 밴드 5점 스무딩, 평균 0dB)
3. 선형 위상 FIR(`firwin2` + `fftconvolve`)로 적용 → 6밴드 EQ 뒤에 붙는 제로 위상 보정
4. RMS 타깃 매칭(±6dB) + 기준곡이 더 밀도 높을 때만 가벼운 컴프레션으로 크레스트 팩터 보정
5. 최종 음압은 사용자가 고른 `target_lufs` 가 결정(레퍼런스는 톤·밀도·구동 레벨만 맞춤)

프런트: 스튜디오 화면의 **🎯 레퍼런스 곡 매칭** 카드에서 기준곡 WAV 선택 + 매칭 강도(0~100%) 슬라이더 → `POST /api/studio/process` 의 `reference.key` / `matchStrength` → R2 presigned GET URL 로 워커에 전달.

**정밀 피치시프트 (`dsp.pitch_shift`, 키 조절 -3.0~+3.0 반키)**

- 1순위 `rubberband` — `pyrubberband` + `rubberband-cli`(Dockerfile/Modal 이미지에 포함). 템포를 유지하며 피치만 옴기고, CLI 가 지원하면 `--formant`(포먼트 보존)·`--fine`(R3 엔진)까지 자동으로 붙인다.
  · 옴션은 `rubberband -h` 출력을 보고 고른다: Ubuntu 22.04 기본 패키지는 2.0.0 이라 `--formant` 가 없어 `--precise` 만 넘긴다(포먼트 보존은 3.x 부터). 이미지에서 3.x 를 쓰고 싶으면 `rubberband-cli` 를 상위 배포판/직접 빌드로 교체하면 코드 수정 없이 자동 적용된다.
- 2순위 `pedalboard` 폴백 — CLI 가 없는 환경(로컬 개발 등)
- 리포트 `applied.pitch_engine` = `rubberband` | `fallback`(실제 엔진은 `pitch_engine_detail`), 키 조절이 없으면 `none`
- `/health` 의 `pitch_engine` 으로 배포된 이미지가 어느 엔진을 쓰는지 즉시 확인 가능

```bash
cd audio-engine
python -m pytest tests -q        # 레퍼런스 매칭 품질·피치 엔진 분기·/process 계약 검증
```


> **한계(의도적으로 표시함)**
> - `demucs` 는 torch 가 필요합니다. 운영(`STEM_SEPARATOR=auto`)에서는 Demucs 6스템 분리가 실패하면 조용히 다른 방식으로 대체하지 않고 작업을 실패 처리합니다(리포트 `separation`=`demucs`). 로컬 테스트에서만 `STEM_SEPARATOR=bandsplit` 으로 밴드 스플릿을 명시해 씁니다.
> - 4단계 엔진 v2.8의 CLAP/MERT 레퍼런스 유사도·전문가 역학습 모델은 아직 미포함입니다. `/analyze` 는 음향 지표 기반 점수(0~100)와 5단계 라벨을 반환하며, 같은 계약으로 모델을 추가할 수 있게 분리했습니다.
> - 레퍼런스 매칭은 Matchering 패키지 대신 자체 32밴드 엔진을 씁니다. Matchering 은 자체 리미터·정규화로 우리 LUFS 체인과 충돌해, 기준곡은 톤·밀도·구동 레벨만 가져오고 최종 음압은 `target_lufs` 가 지키도록 했습니다.
> - `rubberband-cli` 가 없는 환경(로컬 pip 설치 등)에서는 자동으로 `pedalboard` 로 폴백하며 리포트에 표시됩니다.
> - AI 세션 악기는 절차적 신스(보강용, -22~-14dBFS)입니다. 샘플 기반 모델로 교체 가능.

---

## 6. 배포 순서 (Vercel)

1. GitHub 저장소 push (`frontend` 를 Root Directory 로)
2. Vercel 프로젝트 생성 → Framework: Next.js, Root: `frontend`
3. 환경변수 등록 (`.env.example` 전체), `KAIM_DEMO_MODE=0`
4. `NEXT_PUBLIC_SITE_URL=https://k-aimusic.com` — 워커 콜백 URL 의 기준이 됩니다.
5. 도메인 연결: `k-aimusic.com`, `koreaaimusic.com` (Vercel DNS 또는 기존 DNS A/CNAME)
6. Supabase Auth → URL Configuration 에 두 도메인 등록
7. GPU 워커 기동 후 `.env.local` 의 `AUDIO_ENGINE_*` 채우고 재배포
8. 실제 곡 1개로 E2E 확인: 업로드 → 1차 AI 점수 → 스튜디오 렌더 → 결과 WAV 다운로드 → 블라인드 5인 → (전문가 3인) → PREMIUM/SELECTED → 차트 노출

`/api/studio/process` 는 `maxDuration = 60` 초입니다(작업 생성만 하고 렌더는 워커가 수행).

---

## 7. API 요약

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/me` | 세션·플랜·포인트·이번 달 업로드 |
| GET | `/api/chart?scope=public\|expert&genre=&period=&limit=` | 차트(랭킹은 DB 뷰) |
| POST | `/api/studio/upload` | 입력 WAV presigned PUT 발급 |
| POST | `/api/studio/process` | 렌더 작업 생성(권한·재처리 한도·무료 맛보기 확인) |
| GET | `/api/studio/process?jobId=` | 큐 상태·진행률·결과 URL |
| POST | `/api/studio/process/callback` | 워커 콜백(HMAC 서명 검증) |
| GET | `/api/songs` | 내 곡 + 5단계 상태 |
| GET | `/api/songs/upload` | 업로드 정책·쿼터 |
| POST | `/api/songs/upload` | 업로드 개시(권리 서약 저장, draft 곡 생성) |
| PUT | `/api/songs/upload` | 업로드 완료 → WAV 헤더 검증 → 1차 AI 청음 |
| POST | `/api/songs/[id]/advance` | 5단계 상태 전이(요건 미충족 시 409 + 필요 인원) |
| GET/POST | `/api/blind/reviews` | 배정 곡 조회 / 90초·4항목 제출(+100P) |
| GET/POST | `/api/expert/reviews` | 3차 배정 목록 / 심사 제출(**곡 길이 80% 최소 청취 검증**) |
| GET | `/api/bgm/tracks` | 매장 플레이리스트(업종·시간대·장르) |
| GET | `/api/admin/summary` | 결산·정산·심사 적체 |

모든 응답 오류는 `{ error: { code, message, details? } }` 형식입니다.

---

## 8. 심사·정산 규칙 (코드와 DB가 동일)

- **1단계** 1차 AI 청음: 70점 미만이면 `NEEDS_REWORK` 로 종결(재생성 권장), 70점 이상이면 2단계.
- **2단계** 블라인드 5인 × 90초 × 4항목 → `blind_score = 평균(1~10) × 10`.
- **3단계** 블라인드 점수가 집계된 곡이 30곡 미만이면 블라인드 75점 이상, 30곡 이상이면 상위 10% 이내만 4단계, 아니면 `OPEN` 확정(OPEN 은 차트·매장 BGM에 노출되지 않음).
- **4단계** 전문가 3인 가중 점수(0~100) → 5단계. 제출 전 **최소 청취** 검증: 기본 곡 길이 80%, 2분 미만 100% 완곡, 5분 이상은 50% 또는 최소 180초 중 큰 값(음소거·구간 점프·탭 이탈 제외). 계산은 `src/lib/expert-listen.ts` `calcExpertMinListenSeconds()` 한 곳에서 API와 콘솔이 함께 씁니다.
- **5단계** 최종 = `0.2×AI + 0.3×블라인드 + 0.5×전문가` → 88점 이상 & 상위 3% 이내 = `PREMIUM`, 75점 이상 = `SELECTED`.
- **차트 점수** = `0.20×AI + 0.35×블라인드 + 0.15×상위% + 0.30×전문가 + 재생 보너스(최대 5점)` (`supabase/schema.sql`·`src/lib/scoring.ts` 동일 가중치).
- **포인트** 블라인드 +100P(7일 검증), 3차 진출 +500P, PREMIUM +1,000P.
- **정산** 개인 3.3% 원천징수, 최소 정산액 미달 시 이월, 익월 10일 지급.

---

## 9. 실제 검증 결과

이 코드는 아래 항목을 실제로 실행해 확인했습니다.

**프론트엔드 (Node 26 / Next 15.5)**
- `npx tsc --noEmit` 통과
- `npm run build` 성공 — 8개 화면 + 13개 API 라우트
- 런타임 스모크: 8개 페이지 200 OK, 체험 로그인 → `/api/me`, 차트, 스튜디오 작업 생성·상태 조회(대기→처리→완료), 내 방 5단계 진행(2→3→4→5→PREMIUM), 블라인드 제출, 업로드 개시/완료, 매장 BGM, 관리자·전문가 API 응답 확인

**SQL (PostgreSQL 19 기준 실행)**
- `schema.sql` 전체 실행 성공, **재실행(멱등성) 성공**
- 가입 트리거 → 프로필 9건 생성
- 블라인드 5인 평균 **80.00점**, 전문가 3인 가중 **86.00점**, 상위 **50%**, 차트 **70.60점** 계산 확인
- 90초 미만 제출 차단, 본인 곡 평가 차단, 20-bit 업로드 차단
- 전문가 심사: 곡 길이 80% 최소 청취 미달 제출 차단(245초 곡 → 196초), `expert_reviews` 제약조건 동일
- 3.3% 원천징수: 100,000원 → **3,300 / 96,700원**
- 포인트: pending +100 → 잔액 0/대기 100 → 확정 후 100/0
- 클라이언트가 `stage=5 / PREMIUM` 으로 INSERT → **stage 1 / draft / PENDING** 으로 강제
- RLS: 타인 미공개 곡 조회 차단, 공개곡만 노출, 차트 뷰 랭킹 확인

**GPU 워커 (CPU 환경에서 실제 렌더)**
- `simple`: 48kHz/24-bit 출력, **-14.74 LUFS / -1.0 dBTP** (목표 -14 / -1)
- `quick_pro`: 보컬·반주 2스템, **키 +0.5 적용**, **-16.0 LUFS**
- `master_pro`: **96kHz/32-bit float**, **-9.66 LUFS / -0.8 dBTP**, 스템 처리·악기 추가·아날로그 모드 리포트 기록
- `/analyze`: 점수·라벨·세부 지표 반환
- FastAPI 테스트 8건: `/health`, 인증 401, `/analyze`, `/process` 접수, 콜백 `running→succeeded`, **콜백 HMAC 서명 검증**, 리포트 포함, 스템 누락 422

---

## 10. 남은 일 (다음 단계)

1. **실제 곡으로 튜닝** — 사용자의 Suno 곡 2~3개를 GPU 워커에 통과시켜 LUFS·EQ 프리셋을 귀에 맞게 조정 (지금 값은 장르 표준 기반)
2. **결제 연동** — 토스페이먼츠/포트원 + 이지코리아 법인 계좌, 회비·매장 요금 정기결제, 원클릭 해지
3. **법무 문서 게시** — 이용약관·개인정보처리방침 초안 게시됨(/terms, /privacy). 전문가 업무위탁계약서·통신판매업 신고·법률 최종 검토는 남음
4. **4단계 엔진 v2.8 완성** — CLAP/MERT 레퍼런스 유사도, 구조 분석, 전문가 역학습 점수 결합
5. **전문가·매장 콘솔 권한 흐름** — 전문가 3단계 채용 테스트, 주간 3진 아웃, 매장 확인서 발급(PDF)
6. **도메인·DNS 연결** — 현재 두 도메인 모두 서버 미연결 상태
7. **운영 모니터링** — RunPod 큐 적체, R2 비용, Vercel 함수 로그, 관리자 Cap 경보(15~20%)

---

## 11. 완곡 가사 영상 · 본인 유튜브 채널 자동 업로드 (2026-12-27 · Phase 1+2)

3~6분(180~360초) 완곡 가사 영상(16:9 1920×1080 30fps MP4 · 한영 2줄 병행 자막) + 회원 본인 YouTube 채널 자동 업로드.
- 2026-12-27 상향: ①자동 생성·②내 배경영상의 길이 상한을 300초(5분) → **360초(6분)** 로 늘림(`frontend/src/lib/video/video-limits.ts` · `/api/video`). ③완성본 MP4는 길이 제한 없음(500MB 이하 · 5초 미만만 제외).
- `/video` — 「숏폼에서 롱폼까지」 허브(`VideoHubView.tsx`): 1단계 길이·용도 선택(세로 9:16 숏폼 15초~곡 전체 / 가로 16:9 롱폼 완곡 3~6분) → 2단계 제작 방법 3가지 → 3단계 저장·업로드 → 길이·파일·가사 한도표. 홈 맨 위 바로가기 3번 칸이 `/video` 로 이동.

| 계층 | 구성 |
|---|---|
| Modal 앱 | `kaimusic-video/engine/modal_app.py` (Secret `kaimusic-video` = `VIDEO_SECRET`) — `submit`/`render_video`(CPU 4·8GiB·timeout 1200(인코딩 840)·max_containers 4, FFmpeg + ASS(libass) + Pretendard·나눔명조 임베딩), `probesubmit`/`probe_job`(경로 ③ 완성본 ffprobe 검증, 렌더 0원), `ytsubmit`/`upload_youtube`(CPU 1·1GiB, videos.insert resumable) |
| DB | `supabase/migrations/20261227_01_kaimusic_video.sql` — `video_plans`(무료 1·일반 5·실버 10·골드 15 / 일 3 / 동시 1), `video_jobs`(expires_at 30일), `youtube_connections`(refresh_token AES-256-GCM 암호문), `youtube_uploads`, `youtube_oauth_states` + RPC `video_quota`·`video_reserve`·`video_finish`·`video_sweep`·`video_sweep_all`·`youtube_upload_claim`·`youtube_upload_mark`·`youtube_upload_finish` |
| 웹 API | `POST/GET /api/video`, `POST /api/video/upload-url`(R2 presigned PUT, 영상 500MB·커버 15MB), `GET /api/video/[jobId]`, `POST /api/video/callback`(HMAC), `POST /api/video/translate`(GPT-4o-mini / Claude Haiku), `GET /api/youtube/connect`(state+PKCE S256), `GET /api/youtube/callback`, `GET /api/youtube/status`, `POST /api/youtube/upload`, `POST /api/youtube/upload-callback`, `DELETE /api/youtube/disconnect`(Google revoke + 행 삭제) |
| 화면 | `/room` 각 곡 카드 `🎬 완곡 영상 / 유튜브` (`VideoPanel.tsx`), 딥링크 `/room?video=1&songId=…` · `#video`. 경로 ①자동 생성 ②내 배경영상+음원·가사 ③완성본 MP4 그대로 → 가사 LRC/줄별 시간/균등 배분 + AI 영어 가사 번역 → MP4 다운로드(attachment) → 유튜브 연결(기본 비공개 · AI 고지 `containsSyntheticMedia=true` · 약관 고지/동의) |
| 크론 | `/api/cron/daily` — `video_sweep_all`, R2 `videos/` 30일 만료 파일 삭제, `youtube_uploads` 30일 폐기 |
| 환경변수 | `VIDEO_SECRET`·`VIDEO_ENGINE_URL`·`VIDEO_PROBE_URL`·`VIDEO_UPLOAD_URL`·`VIDEO_SITE_URL`·`YOUTUBE_CLIENT_ID`·`YOUTUBE_CLIENT_SECRET`·`YOUTUBE_REDIRECT_URI`·`YOUTUBE_TOKEN_ENC_KEY` (`.env.example`) |

- 유튜브 OAuth 최소 스코프: `https://www.googleapis.com/auth/youtube.upload` (읽기·삭제·댓글 권한 없음).
- Google OAuth 환경변수가 없으면 연결 버튼 대신 **‘설정 필요(미연결)’** 안내와 필요한 값·승인된 리디렉션 URI 를 보여 준다(가짜 토큰·거짓 성공 없음).
- 한도: 무료 월 1곡(워터마크 · 유튜브 업로드 불가) / 일반 5 · 실버 10 · 골드 15(워터마크 없음 · 유튜브 가능) · 관리자 무제한 · 오픈 베타에서도 관리자 외 일 3곡·동시 1곡 · 실패/30분 초과 시 횟수 반환 · 같은 사양 24시간 캐시(차감 없음) · 유튜브 전역 소프트 캡 일 80곡(회원당 일 3곡·1분 1회).
- **2026-12-27 임시 정책**: 유튜브 업로드 오픈 전까지 경로 ③ 완성본 MP4 등록은 **월 제작 횟수에서 제외**(`video_reserve` 의 `v_complete_exempt` · `VIDEO_COMPLETE_MONTHLY_EXEMPT`, `supabase/migrations/20261227_03_kaimusic_video_complete_free.sql`). 하루 3곡·동시 1건·500MB 상한·MP4/해상도/오디오 검증은 그대로.
- 검증: `kaimusic-video/engine/test_video_engine.py`(ffmpeg 실렌더 포함), `frontend/tests/video-lyrics.test.mjs`·`frontend/tests/video-limits.test.mjs` (`node --test`), `tsc --noEmit`, `npm run build`.

## 12. 회귀 방지 하드닝 · GitHub Actions CI (2027-01-02)

- `.github/workflows/ci.yml` — `main` push·PR 마다 **frontend(Node 20: `npm ci` → `tsc --noEmit` → `npm test` → `next build`)** 와
  **audio-engine(Python 3.11: `pytest`)** 가 자동 실행된다.
- `frontend/tests/copy-drift-guard.test.mjs` — `plans.ts` 단일 출처와 모순되는 "무제한"·구 베타 종료일·옛 요금 문구를 커밋 전에 차단.
- `audio-engine/tests/test_hardening_invariants.py`·`test_hardening_contract.py` — EQ 제로위상 2배 적용 금지(±0.1 dB)·2스템 MR 모노 보존(RMS>0.1)·
  `AUDIO_VERIFY_FAILED`/이용 횟수 복구 계약·의존성 정확 핀(`==`)·`/health` 진단(비밀값 비노출)·AI MIX MASTERING 호환.
- 엔진 버전은 `audio-engine/version.py` 한 곳(`0.3.1`), `/health` 에 `engine{name,version,commit}`·`safety{...}` 를 노출한다.
- 상세·롤백 절차: [`docs/HARDENING_20270102.md`](docs/HARDENING_20270102.md)

---

문의: 이지코리아 주식회사 · K-AI MUSIC / 한국AI음악협회
