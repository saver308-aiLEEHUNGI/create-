# K-AI MUSIC 회귀 방지 하드닝 패치 (2027-01-02)

목적: 시간이 지나며 요금제·문구·엔진 동작이 다시 틀어지거나 옛 버그(EQ 2배 적용, 2스템 MR 모노 상쇄, 음질 검증 거짓 성공)가
재발하는 것을 **구조적으로** 막는다. 기능 동작은 바꾸지 않는다(순수 가드·고정·진단·CI).

## 1. 하드닝 4대 축

### ① GitHub Actions CI — `.github/workflows/ci.yml`

`main` push·PR 마다 자동 실행. 하나라도 실패하면 즉시 빨간불로 막는다.

| job | 실행 내용 |
|---|---|
| `frontend` (Node 20) | `npm ci` → `npx tsc --noEmit` → `npm test` → `npm run build` |
| `audio-engine` (Python 3.11) | `requirements.txt` 핀 설치(torch·torchaudio·demucs 제외 — 테스트는 가짜 모듈로 대체) → `pytest tests/test_hardening_invariants.py` → `pytest tests` 전체 |

- `frontend/scripts/ts-loader.mjs` + `ts-register.mjs`: Node 20 에서는 `.ts` 파일을 직접 import 할 수 없어
  `npm test` 가 실패하던 문제를 `typescript`(devDependency) 즉석 transpile 로 해결. `package.json` 의 `test` 스크립트가
  `node --import ./scripts/ts-register.mjs --test tests/` 로 바뀐다(Node 20·22·26 모두 동작).
- 엔진 불변식(`audio-engine/tests/test_hardening_invariants.py`):
  1. `apply_eq("linear")` 전 밴드 실측 오차 **≤ 0.1 dB** · 2배 적용(`-3 dB → -6 dB`) 금지 · 다중 밴드 단일 적용
  2. 2스템 MR(빠른 전문가 믹싱) — `center_cancel` 없이 반주 스템 출력, 모노(킥·베이스) 보존 **RMS > 0.1**
  3. 음질 검증 실패 계약 — `AUDIO_VERIFY_FAILED` 코드·한국어 메시지·자동 재처리 최대 1회·`report.quota_refund.refunded = true`

### ② 요금제·문구 드리프트 가드 — `frontend/tests/copy-drift-guard.test.mjs`

`frontend/src/lib/plans.ts`(FREE_BETA·PLANS)를 단일 출처로 삼아 `frontend/src` 전체(화면·설문·번역·안내)의 주석을 지운
코드에서 아래가 어긋나면 `npm test` 가 즉시 실패한다.

1. **"무제한" 가드** — 관리자 한정 라벨(`무제한 · 관리자` 등)이나 `unlimited` 플래그 분기가 아닌 "무제한" 문구가 새로 들어오면 실패.
   정당한 표기는 `ALLOWED_UNLIMITED` 허용 목록에 파일+줄로 명시한다. `plans.ts` 요금제 note 에 "무제한" 금지, note 의 월 N곡·재처리 N회가
   실제 한도 필드와 같은지도 확인.
2. **베타 종료일 가드** — 무료 오픈 베타 기간(`2026-12-16 ~ 2027-02-28`) 창(2026-12-01~2027-06-30)의 다른 날짜(구 종료일 `2027-01-14` 등)가
   들어오면 실패. `/pricing` 의 `BETA_END` 상수와 `FREE_BETA.endIso` 일치, 베타 안내문의 "월 N곡" = `FREE_BETA.monthlyUploads`(5) 확인.
3. **요금·한도 가드** — 옛 요금(10,000/15,000/20,000원)·옛 한도(월 20곡·월 50곡)가 `plans.ts` 밖에 하드코딩되면 실패.
   `/pricing` 카드 ↔ `plans.ts` ↔ `survey.ts` 설문 문항 ↔ `cs.ts`/`cs-ai.ts` 안내의 가격·한도 숫자(Free 2곡·Starter 30곡/6,900원·Pro 80곡/12,900원)가
   서로 같은지 교차 확인.

### ③ 엔진 의존성 핀 · `/health` 진단

- `audio-engine/requirements.txt`·`modal_app.py`·`Dockerfile` 의 패키지 핀을 삼중 대조한다(`test_hardening_contract.py`).
  모두 정확히 `==` 고정 · `modal_app.py` 와 `requirements.txt` 의 핀 집합이 일치(빠져 있던 `python-multipart==0.0.20` 추가) ·
  Dockerfile 의 torch/torchaudio 핀 일치 · 느슨한 표기(`>=`·`~=`·미고정) 금지.
- 버전 단일 출처: `audio-engine/version.py`(`ENGINE_NAME`, `ENGINE_VERSION = "0.3.1"`).
  `main.py` 의 `APP_VERSION` 과 `pipeline.py` 리포트의 `engine` 문자열이 같은 값을 읽는다.
- `/health` 응답에 추가(기존 필드는 그대로 유지, **비밀값은 노출하지 않음**):
  - `engine`: `{ name, version, commit }` — `commit` 은 `modal_app.py` 가 배포 시점의 git short SHA 를 `KAIM_ENGINE_COMMIT` 으로 이미지에 굳힌다.
  - `safety`: `api_key_required`·`callback_signing`·`file_urls_allowed`·`run_sync`·`render_spawner_configured`·`download_hosts_locked`·
    `callback_hosts_locked`·`strict_quality_default`·`quality_retries_max`·`max_limiting_db`·`verify_error_code` (모두 bool/숫자/짧은 코드 문자열).
  - 테스트가 `ENGINE_API_KEY`·`WORKER_CALLBACK_SECRET` 에 표식 문자열을 넣고 응답 JSON 에 그 값이 없는지 확인한다.

### ④ 패밀리 앱(AI MIX MASTERING) 호환 확인 + 롤백

- `projects/ai-mixmaster-web` 는 같은 Modal 앱(`kaim-audio-engine`)의 `/process` 를 `callback_url: null` 로 호출한다.
  엔진의 `run_job` 은 `strict = bool(req.callback_url)` → `strict_quality=False` 로 처리해 음질 검증 실패로 결과를 못 받는 일이 없고
  업로드(presigned PUT)를 항상 마친다. 이번 패치는 이 계약을 바꾸지 않았다.
- `audio-engine/tests/fixtures/aimm_worker_payloads.json`: `ai-mixmaster-web/src/lib/gpu-params.ts` `buildWorkerRequest()` 가 실제로 만드는
  페이로드 3종(preset·settings·standard)을 그대로 받아 `main.RenderParams`·`main.ProcessRequest` 가 통과하고,
  callback 없는 호출이 `strict_quality=False` + 업로드 1회로 끝나는지 시험한다.

## 2. 롤백 방법

### 엔진(Modal)만 되돌리기
```bash
cd projects/k-aimusic-web
git log --oneline -5 -- audio-engine           # 되돌릴 직전 커밋 확인 (하드닝 직전: f4e6d23)
git revert <하드닝 커밋>
cd audio-engine && modal deploy modal_app.py    # 재배포 (모달 프로필 saver308-aileehungi)
curl -s https://saver308-aileehungi--kaim-audio-engine-engine.us-east.modal.run/health   # version 0.3.0 확인
```
- `/health` 의 `engine.version`·`engine.commit` 으로 배포된 이미지가 어느 커밋인지 즉시 확인한다.
- 버전만 되돌리고 싶으면 `audio-engine/version.py` 의 `ENGINE_VERSION` 만 `0.3.0` 으로 바꿔 재배포해도 된다(동작 동일).
- 구버전 엔진(0.3.0)도 `callback_url: null` · `strict_quality=False` 계약이 같아 AI MIX MASTERING 은 영향 없다.

### 프론트(Vercel) / CI 만 되돌리기
```bash
git revert <하드닝 커밋>        # main 푸시 → Vercel 프로덕션 자동 재배포, GitHub Actions CI 재실행
```
- CI 워크플로만 끄려면 Actions 탭에서 workflow 비활성화 또는 `.github/workflows/ci.yml` 제거 커밋.
- `frontend/package.json` `test` 스크립트를 되돌리면 Node 22.6+ 에서만 TS import 시험이 돈다(Node 20 에서는 실패).

### 패밀리 앱(AI MIX MASTERING)
- 이번 패치로 `ai-mixmaster-web` 코드 변경은 없다. 엔진을 되돌려도 그대로 동작한다(같은 `/process` 스키마·`/health` 추가 필드는 하위 호환).
- 만약 엔진 카나리 배포 후 문제가 보이면 `ai-mixmaster-web` 은 Vercel 대시보드에서 직전 배포로 Promote 하면 되고, 엔진은 위 절차로 되돌린다.
