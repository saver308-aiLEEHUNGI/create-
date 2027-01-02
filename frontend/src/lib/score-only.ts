/**
 * 악보 전용 업로드 표시 — /score 에서 올린 새 음원은 악보만 만들고 심사에는 접수하지 않는다.
 *  · 예전(v1) 업로드: rights_declarations.policy_version 에 SCORE_ONLY_POLICY 를 남겨 "심사 문항에 답하지 않은 기록" 임을 구분한다.
 *  · 2027-01-02 개편(v2) 업로드: 권리·AI 활용 확인 답을 songs.contrib_detail.rightsDeclaration 에 보존하며,
 *    회원·가입 예정·모름은 rights_declarations 행을 만들지 않으므로(rights_declaration_id = null)
 *    contrib_detail.rightsDeclaration.purpose === "score" 로도 악보 전용 여부를 판별한다. (DB 스키마 변경 없음)
 */
export const SCORE_ONLY_POLICY = "score-only-2026-12-31";

interface DeclarationReader {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: { policy_version?: unknown } | null; error: { message: string } | null }>;
      };
    };
  };
}

/** songs.contrib_detail(JSONB) 안의 rightsDeclaration.purpose 가 "score" 인가 (v2 업로드) */
export function isScoreOnlyDetail(contribDetail: unknown): boolean {
  if (!contribDetail || typeof contribDetail !== "object") return false;
  const rd = (contribDetail as { rightsDeclaration?: unknown }).rightsDeclaration;
  if (!rd || typeof rd !== "object") return false;
  return (rd as { purpose?: unknown }).purpose === "score";
}

/** 이 곡이 악보 전용으로 올린 곡인지. 조회에 실패하면 오류를 던져 심사로 잘못 넘어가지 않게 한다. */
export async function isScoreOnlySong(db: unknown, rightsDeclarationId: unknown, contribDetail?: unknown): Promise<boolean> {
  if (isScoreOnlyDetail(contribDetail)) return true;
  if (!rightsDeclarationId) return false;
  const { data, error } = await (db as DeclarationReader)
    .from("rights_declarations")
    .select("policy_version")
    .eq("id", String(rightsDeclarationId))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.policy_version === SCORE_ONLY_POLICY;
}
