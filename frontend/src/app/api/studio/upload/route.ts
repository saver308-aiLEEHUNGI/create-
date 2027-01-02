import { z } from "zod";
import { resolveSession } from "@/lib/auth";
import { fail, json, readJson, serverFail } from "@/lib/http";
import { isDemoMode, isR2Configured } from "@/lib/env";
import { buildStudioInputKey, presignPut } from "@/lib/r2";
import { WAV_POLICY } from "@/lib/wav";
import { STEM6_DISABLED_MESSAGE } from "@/lib/studio-params";
import { enforceSurveyGate } from "@/lib/survey-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  filename: z.string().min(5).max(200),
  fileSizeBytes: z.number().int().positive().max(WAV_POLICY.maxBytes),
  mode: z.enum(["simple", "quick_pro", "master_pro"]),
});

/**
 * POST /api/studio/upload — 스튜디오 입력 WAV 업로드용 presigned PUT 발급.
 * 브라우저는 받은 URL로 파일을 R2에 직접 올리고, process API 에는 key 만 넘긴다.
 */
export async function POST(req: Request) {
  const session = await resolveSession(req);
  if (!session) return fail(401, "unauthorized", "로그인이 필요합니다.");

  const parsed = await readJson(req, schema);
  if (!parsed.ok) return parsed.response;

  // 2027-01-02 법무 차단선 — 6스템(master_pro) 업로드부터 막아 신규 요청 자체를 받지 않는다
  if (parsed.data.mode === "master_pro") {
    return fail(400, "stem6_disabled", STEM6_DISABLED_MESSAGE);
  }

  // 2회 사용 후 첫 업로드 전 설문 응답이 필요하다.
  const gate = await enforceSurveyGate(session, req);
  if (gate) return gate;

  if (session.demo || isDemoMode() || !isR2Configured()) {
    return json(
      {
        key: `demo/studio/${session.user.id}/${Date.now()}.wav`,
        uploadUrl: null,
        expiresIn: 0,
        demo: true,
        note: "체험 모드: 파일은 브라우저에서만 재생되고 서버로 전송되지 않습니다.",
      },
      { status: 201 },
    );
  }

  try {
    const key = buildStudioInputKey(session.user.id, parsed.data.mode, parsed.data.filename);
    const uploadUrl = await presignPut(key, "audio/wav", 900);
    return json({ key, uploadUrl, expiresIn: 900, demo: false }, { status: 201 });
  } catch (err) {
    return serverFail("studio_upload_failed", (err as Error));
  }
}
