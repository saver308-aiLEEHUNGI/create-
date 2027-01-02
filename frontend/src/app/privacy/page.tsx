export const metadata = {
  title: "개인정보처리방침 | K-AI MUSIC",
  description: "K-AI MUSIC 개인정보처리방침 (이지코리아 주식회사)",
};

/** 본문 안의 https:// 주소를 누를 수 있는 링크로 바꾼다 (YouTube API 정책: Google 개인정보처리방침·YouTube 약관 링크) */
function withLinks(text: string) {
  return text.split(/(https:\/\/[^\s,)]+)/).map((p, i) =>
    p.startsWith("https://") && !p.includes("/auth/") ? (
      <a key={i} href={p} target="_blank" rel="noreferrer" className="break-all underline">
        {p}
      </a>
    ) : (
      p
    ),
  );
}

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "1. 수집하는 개인정보 항목 및 수집 방법",
    body: [
      "① 회원가입·로그인: 이메일 주소, 비밀번호(인증 서비스에 암호화 저장), 이름(이메일 앞부분 자동 생성, 변경 가능).",
      "② 선택 입력: 표시 이름, 전화번호.",
      "③ 서비스 이용 과정: 업로드·접수한 음원 파일 및 그 메타데이터(제목·장르·길이), 권리·AI 활용 확인 응답(음저협·함저협 신탁계약 여부와 공동 창작자, 가사·작곡·편곡별 사람 기여, 사용한 AI 도구·요금제·활용 방식·공식 다운로드 여부, 유료 요금제·정식 다운로드 상업적 이용 권리 확인 응답, 타 사이트(유튜브·음원유통사) 기등록 여부, 타 플랫폼 기발매·유튜브 Content ID 등록 여부, 타사 독점계약 여부, 직접 창작 메모, 창작 과정 기록 보유 여부, 타 사이트 기등록 유의사항 확인·제한 가능성 확인·책임 원칙 동의 기록, 비회원 확인에 따른 보류 해제 기록), 스튜디오 작업 설정·결과물, 심사·평가·포인트·작품 이력, 문의 내용.",
      "④ 자동 수집: 서비스 접속 기록(IP·브라우저 정보·접속 시각), 로그인 세션 토큰(브라우저 저장소).",
      "수집 방법: 회원가입·로그인 화면, 업로드·스튜디오·문의 화면을 통한 이용자 입력, 서비스 이용 중 자동 생성.",
    ],
  },
  {
    title: "2. 개인정보의 수집·이용 목적",
    body: [
      "① 회원 식별·로그인 및 계정 관리",
      "② AI 믹싱·마스터링, 5단계 심사(블라인드·전문가 평가), 공정차트, 매장 BGM 등 서비스 제공",
      "③ 업로드 한도·재처리 한도·포인트 등 이용 내역 관리와 부정 이용 방지",
      "④ 고객 문의 접수·답변 및 서비스 개선",
    ],
  },
  {
    title: "3. 개인정보의 보유 및 이용 기간",
    body: [
      "① 회원 탈퇴 시까지 보유·이용합니다. 회원이 탈퇴를 요청하면 계정과 연결된 개인정보를 지체 없이 파기합니다. 다만 관계 법령에 따라 보존해야 하는 기록은 해당 기간 동안 분리 보관합니다.",
      "② 음원 파일은 회원의 삭제 요청 또는 탈퇴 시까지 저장되며, 차트·매장 BGM에 공개된 곡의 메타데이터는 서비스 운영을 위해 일정 기간 보관될 수 있습니다.",
    ],
  },
  {
    title: "4. 개인정보의 제3자 제공 및 처리 위탁(국외 이전)",
    body: [
      "회사는 서비스 제공을 위해 아래 외부 서비스에 필요한 정보를 처리 위탁하거나 국외로 이전합니다.",
      "· Supabase (데이터베이스·회원 인증) — 계정 정보, 음원 메타데이터, 심사·포인트 기록",
      "· Vercel (웹 서비스 호스팅) — 접속 기록, 요청 처리 정보",
      "· Cloudflare R2 (음원 파일 저장소) — 업로드·마스터링 음원 파일",
      "· Modal (음향 처리·악보 만들기·완곡 가사 영상 제작·유튜브 업로드) — 처리 대상 음원 파일, 곡 제목, 입력한 가사(한·영), 고친 악보 내용, 완성본·배경 영상 파일 및 설정 (처리 후 임시 파일은 삭제, 완성 영상은 R2에 최대 30일 보관)",
      "· YouTube API Services (Google) — 회원이 본인 유튜브 채널 자동 업로드를 연결한 경우에만: OAuth 권한(youtube.upload), refresh_token(암호화 저장), 업로드한 영상 파일·제목·설명·태그·공개 범위, 업로드 후 돌려받은 video_id·업로드 상태 (30일 후 폐기)",
      "· OpenAI · Anthropic (AI 맞춤 작사·영어 가사 번역·고객 문의 자동응답) — AI 작사·영어 가사 번역 요청 시 입력한 가사·주제·줄거리·장르 등 텍스트, 문의 내용. 업로드한 음원 파일은 전송하지 않습니다.",
      "그 밖에 법령에 근거한 수사기관 등의 요청이 있는 경우를 제외하고는 이용자의 동의 없이 제3자에게 개인정보를 제공하지 않습니다.",
    ],
  },
  {
    title: "4-2. YouTube API Services 이용 안내 (본인 유튜브 채널 자동 업로드)",
    body: [
      "① K-AI MUSIC은 회원이 선택한 ‘본인 유튜브 채널 자동 업로드’ 기능에 한해 Google의 YouTube API Services를 사용합니다. 회원이 연결을 시작하면 Google OAuth 2.0 동의 화면에서 https://www.googleapis.com/auth/youtube.upload 범위(영상 업로드 권한)만 요청하며, 댓글·시청 기록 읽기·삭제 등 다른 권한은 요청하지 않습니다.",
      "② Google 개인정보처리방침은 https://www.google.com/policies/privacy 에서 확인할 수 있고, YouTube 서비스 약관은 https://www.youtube.com/t/terms 입니다. 회원은 YouTube 서비스 약관(커뮤니티 가이드 포함)을 준수하는 콘텐츠만 업로드해야 합니다.",
      "③ 접근·저장·이용·공유 범위: (a) Google 권한으로 발급된 refresh_token은 AES-256-GCM 암호문으로만 저장하고 화면·로그에 노출하지 않습니다. (b) 영상 업로드 때만 단명 access_token(약 1시간)을 발급해 사용합니다. (c) YouTube Data API가 돌려준 video_id·업로드 상태·공개 범위는 업로드 이력 표시 목적으로만 이용하며 30일이 지나면 자동 폐기합니다. (d) 해당 정보는 제3자에게 판매·제공하지 않으며, 회원 동의 없이 공개 범위·제목·설명을 바꾸지 않습니다. 업로드 시 AI 생성 음악 고지(containsSyntheticMedia=true)를 함께 전송합니다. (e) 하루 업로드 횟수 제한을 위해 업로드 시각과 내부 작업번호만 따로 2일간 보관합니다(연결을 해제해도 2일 뒤 삭제).",
      "④ 권한 철회·삭제: 내 방의 ‘유튜브 연결 해제’를 누르면 Google revoke API를 즉시 호출하고 저장된 연결 정보·업로드 기록을 삭제합니다. Google 계정 설정(https://security.google.com/settings/security/permissions)에서도 언제든 액세스를 철회할 수 있습니다.",
      "⑤ 문의처: help@k-aimusic.com 또는 서비스 내 💬 문의 · 의견 접수.",
      "⑥ K-AI MUSIC은 Google API Services를 통해 받은 정보를 사용·전송할 때 제한적 사용(Limited Use) 요건을 포함한 Google API Services 사용자 데이터 정책(https://developers.google.com/terms/api-services-user-data-policy)을 준수합니다.",
    ],
  },
  {
    title: "5. 정보주체의 권리·의무 및 행사 방법",
    body: [
      "이용자는 언제든지 자신의 개인정보에 대한 열람·정정(표시 이름·전화번호 변경 등)·삭제·처리 정지를 요청할 수 있습니다. 요청은 문의 접수(/cs) 또는 help@k-aimusic.com 으로 보내실 수 있으며, 회사는 지체 없이 조치합니다.",
    ],
  },
  {
    title: "6. 개인정보의 파기 절차 및 방법",
    body: [
      "파기 사유가 발생한 데이터는 해당 목적이 달성된 날부터 지체 없이 파기합니다. 전자적 파일은 복구할 수 없는 방법으로 삭제하고, 저장매체는 안전하게 폐기합니다.",
    ],
  },
  {
    title: "7. 개인정보의 안전성 확보 조치",
    body: [
      "① 음원·마스터 결과물 파일은 서명된 일시적 URL 로만 접근하며, 다른 회원의 원본 파일 경로나 음원을 함부로 조회하거나 내려받을 수 없습니다.",
      "② 데이터베이스에는 행 수준 보안(RLS)과 서버 전용 쓰기 권한을 적용하여, 로그인한 회원이 다른 회원의 심사 점수·포인트·정산 기록을 변경할 수 없도록 합니다.",
      "③ 비밀키(데이터베이스·저장소·GPU·AI 서비스 키)는 서버에서만 사용하고 화면이나 응답에 노출하지 않습니다.",
    ],
  },
  {
    title: "8. 쿠키·로그인 정보의 사용",
    body: [
      "서비스는 로그인 상태 유지를 위해 브라우저 저장소(localStorage)에 인증 토큰을 저장합니다. 체험 모드에서만 사용되는 쿠키(진행 상태 저장)는 실제 서비스 이용 기록이 아닙니다.",
    ],
  },
  {
    title: "9. 개인정보 보호책임자 및 문의",
    body: [
      "· 개인정보 보호책임자: 이지코리아 주식회사 대표 이홍기",
      "· 문의: help@k-aimusic.com 또는 서비스 내 💬 문의 · 의견 접수",
      "· 주소: 경기도 평택시 세교산단로 37, 10층 1044호",
    ],
  },
  {
    title: "10. 개인정보처리방침의 변경",
    body: [
      "이 방침의 내용이 추가·삭제·수정되는 경우 시행 전에 서비스 화면에 공지합니다.",
    ],
  },
];

const PREV_SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "1. 수집하는 개인정보 항목 및 수집 방법",
    body: [
      "① 회원가입·로그인: 이메일 주소, 비밀번호(인증 서비스에 암호화 저장), 이름(이메일 앞부분 자동 생성, 변경 가능).",
      "② 선택 입력: 표시 이름, 전화번호.",
      "③ 서비스 이용 과정: 업로드·접수한 음원 파일 및 그 메타데이터(제목·장르·길이), 권리 서약 응답, 스튜디오 작업 설정·결과물, 심사·평가·포인트·작품 이력, 문의 내용.",
      "④ 자동 수집: 서비스 접속 기록(IP·브라우저 정보·접속 시각), 로그인 세션 토큰(브라우저 저장소).",
      "수집 방법: 회원가입·로그인 화면, 업로드·스튜디오·문의 화면을 통한 이용자 입력, 서비스 이용 중 자동 생성.",
    ],
  },
  {
    title: "2. 개인정보의 수집·이용 목적",
    body: [
      "① 회원 식별·로그인 및 계정 관리",
      "② AI 믹싱·마스터링, 5단계 심사(블라인드·전문가 평가), 공정차트, 매장 BGM 등 서비스 제공",
      "③ 업로드 한도·재처리 한도·포인트 등 이용 내역 관리와 부정 이용 방지",
      "④ 고객 문의 접수·답변 및 서비스 개선",
    ],
  },
  {
    title: "3. 개인정보의 보유 및 이용 기간",
    body: [
      "① 회원 탈퇴 시까지 보유·이용합니다. 회원이 탈퇴를 요청하면 계정과 연결된 개인정보를 지체 없이 파기합니다. 다만 관계 법령에 따라 보존해야 하는 기록은 해당 기간 동안 분리 보관합니다.",
      "② 음원 파일은 회원의 삭제 요청 또는 탈퇴 시까지 저장되며, 차트·매장 BGM에 공개된 곡의 메타데이터는 서비스 운영을 위해 일정 기간 보관될 수 있습니다.",
    ],
  },
  {
    title: "4. 개인정보의 제3자 제공 및 처리 위탁(국외 이전)",
    body: [
      "회사는 서비스 제공을 위해 아래 외부 서비스에 필요한 정보를 처리 위탁하거나 국외로 이전합니다.",
      "· Supabase (데이터베이스·회원 인증) — 계정 정보, 음원 메타데이터, 심사·포인트 기록",
      "· Vercel (웹 서비스 호스팅) — 접속 기록, 요청 처리 정보",
      "· Cloudflare R2 (음원 파일 저장소) — 업로드·마스터링 음원 파일",
      "· Modal (음향 처리·악보 만들기·완곡 가사 영상 제작·유튜브 업로드) — 처리 대상 음원 파일, 곡 제목, 입력한 가사(한·영), 고친 악보 내용, 완성본·배경 영상 파일 및 설정 (처리 후 임시 파일은 삭제, 완성 영상은 R2에 최대 30일 보관)",
      "· YouTube API Services (Google) — 회원이 본인 유튜브 채널 자동 업로드를 연결한 경우에만: OAuth 권한(youtube.upload), refresh_token(암호화 저장), 업로드한 영상 파일·제목·설명·태그·공개 범위, 업로드 후 돌려받은 video_id·업로드 상태 (30일 후 폐기)",
      "· OpenAI · Anthropic (AI 맞춤 작사·영어 가사 번역·고객 문의 자동응답) — AI 작사·영어 가사 번역 요청 시 입력한 가사·주제·줄거리·장르 등 텍스트, 문의 내용. 업로드한 음원 파일은 전송하지 않습니다.",
      "그 밖에 법령에 근거한 수사기관 등의 요청이 있는 경우를 제외하고는 이용자의 동의 없이 제3자에게 개인정보를 제공하지 않습니다.",
    ],
  },
  {
    title: "4-2. YouTube API Services 이용 안내 (본인 유튜브 채널 자동 업로드)",
    body: [
      "① K-AI MUSIC은 회원이 선택한 ‘본인 유튜브 채널 자동 업로드’ 기능에 한해 Google의 YouTube API Services를 사용합니다. 회원이 연결을 시작하면 Google OAuth 2.0 동의 화면에서 https://www.googleapis.com/auth/youtube.upload 범위(영상 업로드 권한)만 요청하며, 댓글·시청 기록 읽기·삭제 등 다른 권한은 요청하지 않습니다.",
      "② Google 개인정보처리방침은 https://www.google.com/policies/privacy 에서 확인할 수 있고, YouTube 서비스 약관은 https://www.youtube.com/t/terms 입니다. 회원은 YouTube 서비스 약관(커뮤니티 가이드 포함)을 준수하는 콘텐츠만 업로드해야 합니다.",
      "③ 접근·저장·이용·공유 범위: (a) Google 권한으로 발급된 refresh_token은 AES-256-GCM 암호문으로만 저장하고 화면·로그에 노출하지 않습니다. (b) 영상 업로드 때만 단명 access_token(약 1시간)을 발급해 사용합니다. (c) YouTube Data API가 돌려준 video_id·업로드 상태·공개 범위는 업로드 이력 표시 목적으로만 이용하며 30일이 지나면 자동 폐기합니다. (d) 해당 정보는 제3자에게 판매·제공하지 않으며, 회원 동의 없이 공개 범위·제목·설명을 바꾸지 않습니다. 업로드 시 AI 생성 음악 고지(containsSyntheticMedia=true)를 함께 전송합니다. (e) 하루 업로드 횟수 제한을 위해 업로드 시각과 내부 작업번호만 따로 2일간 보관합니다(연결을 해제해도 2일 뒤 삭제).",
      "④ 권한 철회·삭제: 내 방의 ‘유튜브 연결 해제’를 누르면 Google revoke API를 즉시 호출하고 저장된 연결 정보·업로드 기록을 삭제합니다. Google 계정 설정(https://security.google.com/settings/security/permissions)에서도 언제든 액세스를 철회할 수 있습니다.",
      "⑤ 문의처: help@k-aimusic.com 또는 서비스 내 💬 문의 · 의견 접수.",
      "⑥ K-AI MUSIC은 Google API Services를 통해 받은 정보를 사용·전송할 때 제한적 사용(Limited Use) 요건을 포함한 Google API Services 사용자 데이터 정책(https://developers.google.com/terms/api-services-user-data-policy)을 준수합니다.",
    ],
  },
  {
    title: "5. 정보주체의 권리·의무 및 행사 방법",
    body: [
      "이용자는 언제든지 자신의 개인정보에 대한 열람·정정(표시 이름·전화번호 변경 등)·삭제·처리 정지를 요청할 수 있습니다. 요청은 문의 접수(/cs) 또는 help@k-aimusic.com 으로 보내실 수 있으며, 회사는 지체 없이 조치합니다.",
    ],
  },
  {
    title: "6. 개인정보의 파기 절차 및 방법",
    body: [
      "파기 사유가 발생한 데이터는 해당 목적이 달성된 날부터 지체 없이 파기합니다. 전자적 파일은 복구할 수 없는 방법으로 삭제하고, 저장매체는 안전하게 폐기합니다.",
    ],
  },
  {
    title: "7. 개인정보의 안전성 확보 조치",
    body: [
      "① 음원·마스터 결과물 파일은 서명된 일시적 URL 로만 접근하며, 다른 회원의 원본 파일 경로나 음원을 함부로 조회하거나 내려받을 수 없습니다.",
      "② 데이터베이스에는 행 수준 보안(RLS)과 서버 전용 쓰기 권한을 적용하여, 로그인한 회원이 다른 회원의 심사 점수·포인트·정산 기록을 변경할 수 없도록 합니다.",
      "③ 비밀키(데이터베이스·저장소·GPU·AI 서비스 키)는 서버에서만 사용하고 화면이나 응답에 노출하지 않습니다.",
    ],
  },
  {
    title: "8. 쿠키·로그인 정보의 사용",
    body: [
      "서비스는 로그인 상태 유지를 위해 브라우저 저장소(localStorage)에 인증 토큰을 저장합니다. 체험 모드에서만 사용되는 쿠키(진행 상태 저장)는 실제 서비스 이용 기록이 아닙니다.",
    ],
  },
  {
    title: "9. 개인정보 보호책임자 및 문의",
    body: [
      "· 개인정보 보호책임자: 이지코리아 주식회사 대표 이홍기",
      "· 문의: help@k-aimusic.com 또는 서비스 내 💬 문의 · 의견 접수",
      "· 주소: 경기도 평택시 세교산단로 37, 10층 1044호",
    ],
  },
  {
    title: "10. 개인정보처리방침의 변경",
    body: [
      "이 방침의 내용이 추가·삭제·수정되는 경우 시행 전에 서비스 화면에 공지합니다.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 py-4">
      <header className="rounded-2xl border border-line bg-surface px-4 py-4">
        <span className="text-[0.68rem] font-extrabold uppercase tracking-[0.14em] text-primary">K-AI MUSIC</span>
        <h1 className="mt-1 text-[1.35rem] font-black tracking-tight">개인정보처리방침</h1>
        <p className="mt-1 text-[0.78rem] leading-relaxed text-muted">
          시행일: 2027년 1월 2일 (이전 시행일 2026년 12월 27일) · 운영: 이지코리아 주식회사 (대표 이홍기 · 사업자등록번호 163-88-03418)
        </p>
        <p className="mt-1.5 text-[0.72rem] leading-relaxed text-muted">
          변경 사유: 업로드 때 받는 권리·AI 활용 확인 응답(협회 신탁계약 여부·공동 창작자, 가사·작곡·편곡별 사람 기여, AI 도구·요금제·활용 방식·공식 다운로드 여부,
          유료 요금제·정식 다운로드 상업적 이용 권리 확인 응답, 타 사이트(유튜브·음원유통사) 기등록 여부, 타 플랫폼 기발매·유튜브 Content ID 등록 여부, 타사 독점계약 여부,
          직접 창작 메모, 창작 과정 기록 보유 여부, 타 사이트 기등록 유의사항 확인·제한 가능성 확인·책임 원칙 동의 기록, 비회원 확인에 따른 보류 해제 기록)을 수집 항목에
          실제로 받는 날(2027년 1월 2일)에 맞춰 반영했습니다. 본 방침은 서비스 공개 준비를 위한 초안으로, 관련 법령 및 최종 법률 검토 후 확정될 수 있습니다.
        </p>
      </header>

      <article className="flex flex-col gap-3">
        {SECTIONS.map((sec) => (
          <section key={sec.title} className="rounded-2xl border border-line bg-surface px-4 py-3.5">
            <h2 className="text-[0.9rem] font-extrabold">{sec.title}</h2>
            <div className="mt-1.5 flex flex-col gap-1.5">
              {sec.body.map((p, i) => (
                <p key={i} className="text-[0.8rem] leading-relaxed text-muted">
                  {withLinks(p)}
                </p>
              ))}
            </div>
          </section>
        ))}
      </article>

      <details className="rounded-2xl border border-line bg-surface px-4 py-3.5" data-privacy-prev>
        <summary className="cursor-pointer text-[0.95rem] font-extrabold">이전 처리방침 보기 — 2026년 12월 27일 시행 (2027년 1월 1일까지 적용)</summary>
        <p className="mt-1.5 text-[0.72rem] leading-relaxed text-muted">
          2027년 1월 1일까지 수집·이용한 정보에는 이전 처리방침이 적용됩니다. 위 본문은 2027년 1월 2일부터 적용되는 처리방침입니다.
        </p>
        <div className="mt-2 flex flex-col gap-3">
          {PREV_SECTIONS.map((sec) => (
            <section key={sec.title} className="rounded-2xl border border-line px-4 py-3.5">
              <h2 className="text-[0.9rem] font-extrabold">{sec.title}</h2>
              <div className="mt-1.5 flex flex-col gap-1.5">
                {sec.body.map((p, i) => (
                  <p key={i} className="text-[0.8rem] leading-relaxed text-muted">
                    {withLinks(p)}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </details>

      <p className="text-center text-[0.72rem] text-muted">문의: help@k-aimusic.com</p>
    </div>
  );
}
