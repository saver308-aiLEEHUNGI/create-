/**
 * CS · 정책의견 · 방향제시 접수/답변 — 공용 타입과 라벨.
 * DB: public.cs_tickets (AI MIXMASTER · K-AI MUSIC 공용, app_name = 'k-aimusic')
 */

import { SETTLEMENT_POLICY } from "./plans";

export type CsAppName = "ai-mixmaster" | "k-aimusic";
export type CsCategory = "qa" | "policy" | "bug";
export type CsStatus = "open" | "answered" | "closed";

export interface CsTicket {
  id: string;
  app_name: CsAppName | string;
  user_id: string | null;
  user_email: string;
  category: CsCategory | string;
  title: string;
  content: string;
  status: CsStatus | string;
  admin_reply: string | null;
  replied_at: string | null;
  reported_to_owner: boolean;
  created_at: string;
}

export interface CsCounts {
  total: number;
  open: number;
  answered: number;
  closed: number;
  policy: number;
  qa: number;
  bug: number;
  "ai-mixmaster": number;
  "k-aimusic": number;
}

export const CS_CATEGORY_LABEL: Record<string, string> = {
  qa: "이용 문의(Q&A)",
  policy: "정책 의견 · 방향 제시",
  bug: "오류 · 결제 문의",
};

export const CS_CATEGORY_ICON: Record<string, string> = {
  qa: "❓",
  policy: "💡",
  bug: "🛠️",
};

export const CS_STATUS_LABEL: Record<string, string> = {
  open: "미답변",
  answered: "답변완료",
  closed: "종료",
};

export const CS_APP_LABEL: Record<string, string> = {
  "ai-mixmaster": "AI MIXMASTER",
  "k-aimusic": "K-AI MUSIC",
};

export const CS_CATEGORIES: CsCategory[] = ["qa", "policy", "bug"];
export const CS_STATUSES: CsStatus[] = ["open", "answered", "closed"];

/** AI 자동응답이 저장하는 admin_reply 접두어 (서버·화면 공용) */
export const CS_AI_PREFIX_ANSWER = "🤖 AI 자동응답";
export const CS_AI_PREFIX_ACK = "🤖 AI 1차 접수 안내";

export type CsReplyAuthor = "ai_answer" | "ai_ack" | "admin";

export function csReplyAuthor(reply: string | null | undefined): CsReplyAuthor {
  const text = reply ?? "";
  if (text.startsWith(CS_AI_PREFIX_ANSWER)) return "ai_answer";
  if (text.startsWith(CS_AI_PREFIX_ACK)) return "ai_ack";
  return "admin";
}

/** 답변 상자 머리글 — AI 자동응답 · AI 1차 접수 안내 · 관리자 답변 구분 */
export function csReplyHeading(reply: string | null | undefined, repliedAt: string | null | undefined): string {
  const author = csReplyAuthor(reply);
  const date = csFmtDate(repliedAt);
  if (author === "ai_answer") return `${CS_AI_PREFIX_ANSWER} · ${date}`;
  if (author === "ai_ack") return `${CS_AI_PREFIX_ACK} · ${date}`;
  return `💬 관리자 답변 · ${date}`;
}

/** 화면에는 접두어를 머리글로 따로 보여 주므로 본문에서 AI 접두어 줄을 벗겨낸다. (DB의 admin_reply 값은 그대로) */
export function csReplyBody(reply: string | null | undefined): string {
  const text = reply ?? "";
  for (const p of [CS_AI_PREFIX_ANSWER, CS_AI_PREFIX_ACK]) {
    if (text.startsWith(p)) return text.slice(p.length).replace(/^\s+/, "");
  }
  return text;
}

export const CS_FAQ: { q: string; a: string }[] = [
  {
    q: "무료 오픈 베타 기간과 곡 수 한도는 얼마나 되나요?",
    a: "무료 오픈 베타는 2026-12-16 ~ 2027-02-28 기간 동안 무료 회원(Free)에게 월 5곡과 간편·전문가 스튜디오 전 기능을 개방합니다. 베타가 끝나면 Free는 월 2곡으로 돌아갑니다. 베타 종료 후 예정된 요금제는 개인 창작자 Free(0원·믹싱·마스터링 월 2곡·AI 작사 월 5회·악보 생성 월 5곡) · Starter(월 6,900원·믹싱·마스터링 월 30곡) · Pro(월 12,900원·믹싱·마스터링 월 80곡)와 매장 BGM(일반 월 5,900원·대형/다지점 월 9,900원)이며, 유료 결제·구독 기능은 아직 없어 베타 종료 후에도 결제 기능이 도입되기 전까지는 요금이 청구되지 않습니다.",
  },
  {
    q: "브라우저 스튜디오와 GPU 서버 처리는 어떻게 다른가요?",
    a: "브라우저 스튜디오는 업로드한 WAV를 이 기기 안에서만 처리해 한도 없이 가볍게 쓸 수 있습니다. GPU 서버·전문가 스튜디오는 Cloudflare R2에 올린 음원을 Modal GPU가 다시 처리해 더 무거운 밸런스·마스터링을 적용하며, 월 한도(베타 기준 5곡)에 포함됩니다.",
  },
  {
    q: "다시 조정하기나 재처리는 한도에 차감되나요?",
    a: "이미 완성된 곡을 '다시 조정하기'로 1단계에서 새로 실행하면 1곡이 추가로 차감됩니다. 같은 곡의 단순 재생·확인은 차감되지 않습니다. 곡당 재처리 횟수는 무료 오픈 베타 기간 1회이며, 베타 뒤에는 요금제(무료 0회 · 일반 1회 · 실버 2회 · 골드 3회)를 따릅니다.",
  },
  {
    q: "결제·환불·구독 해지는 어떻게 하나요?",
    a: "현재는 유료 결제·구독 기능이 아직 없어 청구되는 요금이나 해지할 구독이 없습니다. 유료 요금제는 준비 중이며, 도입 시 결제 전에 환불·해지 기준과 자동결제 여부를 안내합니다. 결제 관련 문의는 '오류 · 결제 문의'로 접수해 주시면 접수 내역에 답변드립니다.",
  },
  {
    q: "매장 BGM 수익은 언제부터 어떻게 정산되나요?",
    a: `${SETTLEMENT_POLICY.accrualText} ${SETTLEMENT_POLICY.shareText}로 배분합니다. ${SETTLEMENT_POLICY.netSalesText} ${SETTLEMENT_POLICY.cashText} ${SETTLEMENT_POLICY.pointText} ${SETTLEMENT_POLICY.carryOverText} ${SETTLEMENT_POLICY.statusText}`,
  },
  {
    q: "정책 의견 · 방향 제시는 무엇을 적으면 되나요?",
    a: "요금제·심사 기준·정산·수익 배분·새 기능처럼 서비스가 나아가길 바라는 방향이나 정책 제안을 자유롭게 적어 주세요. 접수된 의견은 운영자가 검토해 답변을 남기며, 필요하면 대표에게 보고됩니다.",
  },
];

export function csFmtDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${k.getUTCFullYear()}-${p(k.getUTCMonth() + 1)}-${p(k.getUTCDate())} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`;
}
