# 가사·싱크 자동 추출 API (lyricsync) — 숏폼 MV 메이커용

`kaimusic-video` Modal 앱의 공개 엔드포인트. 음원 파일을 보내면 **가사 줄 + 타임코드(LRC·JSON)**
를 돌려준다. 엔진은 `/video` 완곡 영상과 같은 `lyric_align.py`(UVR 보컬 분리 + SenseVoice)를 쓴다.

- **URL**: `https://saver308-aileehungi--lyricsync.us-east.modal.run`
  (프로덕션 `/video` 렌더와 같은 앱 `kaimusic-video`, 같은 이미지 계열 — `lyric_sync_api.py` 한 겹만 추가)
- 상태: `GET .../health` → `{"ok":true,"service":"kaimusic-video-lyricsync","version":"1.0.0", ...}`
- 인증: 없음(공개 API). 남용은 CORS·15MB 상한·IP 레이트 리밋으로 막는다.

## 요청

### 1) multipart/form-data (권장)

```
POST <URL>/            (또는 <URL>/sync — 동일)
Content-Type: multipart/form-data

file     : 음원 파일 (필수) — MP3 · WAV · M4A/MP4 · OGG · WebM · FLAC
start    : 분석 시작 위치(초, 선택, 0 이상)          예) 14
duration : 분석할 길이(초, 선택, 1~360)               예) 30 → 30초 구간만 분석(빠르고 저렴)
lang     : ko(기본) | en | ja | zh | yue | auto       예) ko
lyrics   : 가사 텍스트(선택, 줄바꿈으로 줄 구분) — 넣으면 ASR 대신 그 가사를 노래에 정렬(method="align")
```

### 2) 원본 바이너리 본문

```
POST <URL>/?start=14&duration=30&lang=ko
Content-Type: audio/mpeg       (audio/* 또는 application/octet-stream)
<음원 바이트>
```

`start`·`duration` 을 주면 업로드한 파일의 그 구간만 잘라서 분석한다.
**응답의 타임코드는 분석 구간의 시작을 0초로 본 상대 시각**이다.

## 응답 (200)

```json
{
  "ok": true,
  "lines": [{"start": 0.7, "end": 5.86, "text": "어둠 이 깊 어 앞이 보이지"}],
  "lrc": "[00:00.70]어둠 이 깊 어 앞이 보이지\n[00:05.86]않 고 거친 파 도가 아 앞 밀려와도",
  "text": "어둠 이 깊 어 앞이 보이지\n않 고 거친 파 도가 아 앞 밀려와도",
  "duration": 30.0,
  "method": "asr",
  "language": "ko",
  "line_count": 6,
  "segment_start": 0.0,
  "source_duration": 30.02,
  "elapsed_sec": 31.59
}
```

| 필드 | 뜻 |
|---|---|
| `ok` | 성공 여부 |
| `lines[]` | `{start, end, text}` — 초 단위, 분석 구간 기준 |
| `lrc` | LRC 문자열 (`[mm:ss.xx]가사` 줄 단위) |
| `text` | 가사 전체(줄바꿈) |
| `duration` | 분석한 길이(초) |
| `method` | `"asr"` = 보컬 분리 + SenseVoice 받아쓰기 · `"align"` = `lyrics` 를 노래에 정렬 |
| `language` | 요청한 `lang` |
| `line_count` | 줄 수 |
| `segment_start` | 잘라낸 시작 위치(초) |
| `source_duration` | 업로드 원본 길이(초) |
| `elapsed_sec` | 서버 처리 시간 |

### 응답 헤더
- `Access-Control-Allow-Origin`: 허용된 Origin만
- `X-RateLimit-Limit-Hour` / `X-RateLimit-Remaining-Hour` (10)
- `X-RateLimit-Limit-Day` / `X-RateLimit-Remaining-Day` (30)
- 429일 때 `Retry-After`(초)

## 실패 응답 `{ "ok": false, "code": "...", "error": "한국어 안내" }`

| HTTP | code | 언제 |
|---|---|---|
| 400 | `no_file` / `bad_request` / `bad_start` / `bad_duration` / `bad_lang` / `bad_lyrics` | 요청이 비었거나 파라미터 형식 오류 |
| 403 | `origin_not_allowed` | Origin 이 허용 목록 밖 |
| 413 | `too_large` / `lyrics_too_long` | 파일 15MB 초과 / 가사 8,000자 초과 |
| 415 | `unsupported_type` / `no_audio_stream` | 지원 밖 형식·손상 / 오디오 트랙 없음 |
| 422 | `no_lyrics` / `bad_audio` / `align_failed` / `align_low_confidence` | 보컬 없음(반주만) · 음원을 못 읽음 · 가사와 노래가 안 맞음 |
| 429 | `rate_limited` | 시간당 10회 / 하루 30회 / 전체 하루 300회 초과 |
| 500 | `server` / `no_model` | 서버 오류 |

## 제한·보안
- **CORS 허용 Origin**: `https://shortform-mv-maker.vercel.app` + `http://localhost:*` · `http://127.0.0.1:*` 만.
  OPTIONS 프리플라이트 200 + `Access-Control-Allow-Origin`, 그 외 Origin 은 프리플라이트 400 · POST 403.
  (browser fetch 하려면 숏폼 MV 메이커 `vercel.json` 의 CSP `connect-src` 에 이 API 주소를 추가해야 한다 — 현재 `connect-src 'self'`)
- **파일 상한 15MB** (초과 413). 오디오 시그니처(ID3/프레임 동기·RIFF-WAVE·ftyp·OggS·EBML·fLaC)로 실제 오디오만 통과.
- **레이트 리밋**(IP별, Modal Dict `kaimusic-video-lyricsync-limits`): 시간당 10회 · 하루 30회(한국 시간 자정 초기화) + 전체 하루 300회.
  거절된 요청(403·413·415·400)은 횟수에 세지 않는다. 비밀키 없음 — 프론트에 노출되는 시크릿 없음.
- 1회 분석 상한 360초. 30초 클립 실측 처리 시간 **약 22~34초**(4 vCPU·8GB, 보컬 분리 포함).

## 호출 예

```js
// 숏폼 MV 메이커 (15/30/60초 구간)
const fd = new FormData();
fd.append('file', clipBlob, 'clip.mp3');
fd.append('duration', '30');
fd.append('lang', 'ko');
const res = await fetch('https://saver308-aileehungi--lyricsync.us-east.modal.run/', { method: 'POST', body: fd });
const data = await res.json();
if (!data.ok) alert(data.error);
else console.log(data.lines, data.lrc);
```

```bash
curl -X POST https://saver308-aileehungi--lyricsync.us-east.modal.run/ \
  -H "Origin: https://shortform-mv-maker.vercel.app" \
  -F "file=@clip.mp3;type=audio/mpeg" -F "duration=30" -F "lang=ko"
```

## 배포·운영
- 소스: `kaimusic-video/engine/lyric_sync_api.py`(FastAPI 앱·검사·레이트 리밋), `modal_app.py`의 `lyricsync` 함수(`@modal.asgi_app(label="lyricsync")`), `lyric_align.py`(선택 인자 `lang` 추가 — 기존 `/video` 호출은 기본 `ko` 그대로).
- 배포: `cd projects/k-aimusic-web && modal deploy kaimusic-video/engine/modal_app.py`
- 레이트 리밋 초기화(운영자): `python3 -c "import modal; modal.Dict.from_name('kaimusic-video-lyricsync-limits').clear()"`
