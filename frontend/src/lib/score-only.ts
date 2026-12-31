/**
 * 악보 전용 업로드 표시 — /score 에서 올린 새 음원은 악보만 만들고 심사에는 접수하지 않는다.
 * 권리 서약 4문항(유료 플랜·기여 범위·기발매·Content ID)을 묻지 않았으므로 rights_declarations.policy_version 에
 * 이 값을 남겨 "답변하지 않은 기록" 임을 구분하고, 심사 진행(advance)도 막는다. (DB 스키마 변경 없음)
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

/** 이 곡이 악보 전용으로 올린 곡인지. 조회에 실패하면 오류를 던져 심사로 잘못 넘어가지 않게 한다. */
export async function isScoreOnlySong(db: unknown, rightsDeclarationId: unknown): Promise<boolean> {
  if (!rightsDeclarationId) return false;
  const { data, error } = await (db as DeclarationReader)
    .from("rights_declarations")
    .select("policy_version")
    .eq("id", String(rightsDeclarationId))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.policy_version === SCORE_ONLY_POLICY;
}
