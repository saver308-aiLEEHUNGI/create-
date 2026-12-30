/**
 * AI 받아쓰기(ASR) 가사 문맥 교정 — 전체 가사 가져오기 결과를 프론트 서버에서 Claude/OpenAI 로 교정한다.
 * · 받아쓰기 원문의 잘못 들린 글자·단어를 문맥에 맞는 한국어로 고치고, 음절 사이 어색한 띄어쓰기를 바로잡는다.
 * · 지어내지 않는다: 줄 수를 그대로 유지하고, 줄마다 글자 수가 크게 달라지거나 숫자·영문이 사라지면 그 응답은 버린다.
 * · 키가 없거나 응답이 검증을 통과하지 못하면 교정하지 않고 원본 받아쓰기를 그대로 쓴다(교정 미적용임을 화면에 표시).
 */
const MODEL_CLAUDE = "claude-haiku-4-5-20251001";
const MODEL_OPENAI = "gpt-4o-mini";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_VERSION = "2023-06-01";

export const ASR_PROOF_SYSTEM = [
  "당신은 한국어 노래 가사의 AI 받아쓰기(ASR) 결과를 교정하는 편집자입니다.",
  "규칙:",
  "(1) 발음이 비슷해 잘못 받아쓴 글자·단어를 노래 문맥에 맞는 올바른 한국어 단어로 고치세요. 예) '어둠이 아을 가리고' → '어둠이 앞을 가리고', '찬바람 불러울때' → '찬바람 불어올 때'.",
  "(2) 음절 사이에 어색하게 찍힌 띄어쓰기('깊 어', '않 고', '보이 지')는 단어 단위로 붙이고, 한국어 맞춤법·띄어쓰기에 맞게 정리하세요.",
  "(3) 줄 수는 입력과 똑같이 유지하세요. 한 입력 줄은 한 출력 줄로만 만들고 줄을 합치거나 나누지 마세요.",
  "(4) 원문에 없는 내용을 지어내거나 추가하지 말고, 확실하지 않은 부분은 원문 글자를 최대한 그대로 두세요.",
  "(5) [Verse]·[Chorus] 같은 태그와 영어·숫자는 그대로 두세요.",
  '(6) 설명·따옴표·코드블록 없이 JSON 객체 하나만 출력하세요: {"lines":["교정한 첫째 줄","교정한 둘째 줄", ...]}',
].join("\n");

export type ProofProvider = "claude" | "openai";

export type ProofLlm = (system: string, user: string, provider: ProofProvider) => Promise<string | null>;

/** 교정된 줄 하나가 원문 줄을 바탕으로 한 것인지 검사한다(지어내기·줄 바꿈·내용 삭제 방지). */
export function isAcceptableProofreadLine(oldLine: string, newLine: string): boolean {
  const o = String(oldLine ?? "").replace(/\s+/g, " ").trim();
  const n = String(newLine ?? "").replace(/\s+/g, " ").trim();
  if (!n) return false;
  if (/[\u0000-\u001f]/.test(n)) return false;
  const on = o.replace(/\s+/g, "");
  const nn = n.replace(/\s+/g, "");
  if (!nn) return false;
  if (!on.length) return true;
  // 받아쓰기 교정은 일부 글자·단어를 고치는 것 — 글자 수가 크게 달라지면 다른 내용으로 바꾼 것으로 보고 거절한다
  if (nn.length < Math.max(1, Math.floor(on.length * 0.55) - 1)) return false;
  if (nn.length > Math.ceil(on.length * 1.5) + 3) return false;
  // 숫자·영문 토큰은 지워지지 않아야 한다
  for (const tok of o.match(/[0-9A-Za-z]+/g) ?? []) {
    if (!n.toLowerCase().includes(tok.toLowerCase())) return false;
  }
  // 구간 태그([...])는 그대로 남아 있어야 한다
  for (const tag of o.match(/\[[^\]]*\]/g) ?? []) {
    if (!n.includes(tag)) return false;
  }
  return true;
}

/** LLM 응답(JSON {"lines":[...]})을 읽어 입력 줄 수·검증을 통과하면 교정 줄 배열을 돌려준다. 실패면 null */
export function parseProofreadOutput(raw: string, expected: string[]): string[] | null {
  let t = String(raw ?? "").trim();
  t = t.replace(/^```[a-zA-Z]*\s*/, "").replace(/\s*```$/, "").trim();
  let obj: unknown = null;
  try {
    obj = JSON.parse(t);
  } catch {
    const arr = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (arr.length === expected.length) obj = { lines: arr };
    else return null;
  }
  const lines = Array.isArray(obj) ? obj : obj && typeof obj === "object" ? (obj as { lines?: unknown }).lines : null;
  if (!Array.isArray(lines) || lines.length !== expected.length) return null;
  const out: string[] = [];
  for (let i = 0; i < expected.length; i += 1) {
    const l = typeof lines[i] === "string" ? (lines[i] as string) : "";
    if (!isAcceptableProofreadLine(expected[i], l)) return null;
    out.push(l.replace(/\s+/g, " ").trim());
  }
  return out;
}

/** 기본 LLM 호출기 — 프론트 서버 환경변수의 Anthropic/OpenAI 키(/api/lyrics 와 같은 키)를 쓴다. */
export const defaultProofLlm: ProofLlm = async (system, user, provider) => {
  try {
    if (provider === "claude") {
      const key = (process.env.ANTHROPIC_API_KEY ?? "").trim();
      if (!key) return null;
      const res = await fetch(ANTHROPIC_URL, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION },
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify({ model: MODEL_CLAUDE, max_tokens: 3000, temperature: 0.2, system, messages: [{ role: "user", content: user }] }),
      });
      if (!res.ok) return null;
      const j = (await res.json()) as { content?: { type?: string; text?: string }[] };
      const text = (j.content ?? []).filter((b) => b?.type === "text").map((b) => b.text ?? "").join("").trim();
      return text || null;
    }
    const oaiKey = (process.env.OPENAI_API_KEY ?? "").trim();
    if (!oaiKey) return null;
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${oaiKey}` },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model: MODEL_OPENAI,
        temperature: 0.2,
        max_tokens: 3000,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return (j.choices?.[0]?.message?.content ?? "").trim() || null;
  } catch {
    return null;
  }
};

export interface ProofreadOutcome {
  ok: boolean;
  lines: string[];
  provider: ProofProvider | null;
  label: string;
  changed: boolean;
  error?: string;
}

/** 받아쓰기 줄 배열을 문맥 교정한다. Claude(haiku) → OpenAI(gpt-4o-mini) 순서로 시도하고, 둘 다 검증 탈락이면 미교정. */
export async function proofreadAsrLines(lines: string[], callLlm: ProofLlm = defaultProofLlm): Promise<ProofreadOutcome> {
  const input = lines.map((l) => String(l ?? "").replace(/\s+/g, " ").trim()).filter((l) => l.length > 0);
  if (!input.length) return { ok: false, lines: [], provider: null, label: "빈 가사", changed: false, error: "empty" };
  const user = JSON.stringify({ lines: input });
  for (const provider of ["claude", "openai"] as const) {
    let raw: string | null = null;
    try {
      raw = await callLlm(ASR_PROOF_SYSTEM, user, provider);
    } catch {
      raw = null;
    }
    if (!raw) continue;
    const parsed = parseProofreadOutput(raw, input);
    if (parsed) {
      const changed = parsed.some((l, i) => l !== input[i]);
      return {
        ok: true,
        lines: parsed,
        provider,
        label: provider === "claude" ? "AI 문맥 교정(Claude Haiku)" : "AI 문맥 교정(GPT-4o-mini)",
        changed,
      };
    }
  }
  return { ok: false, lines: input, provider: null, label: "자동 교정 미적용 — 원본 받아쓰기 그대로", changed: false, error: "llm_failed" };
}
