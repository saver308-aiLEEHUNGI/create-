import { Suspense } from "react";
import { StudioView } from "@/components/studio/StudioView";

export default function StudioPage() {
  /* StudioView 가 주소의 ?sph=1(가사·프롬프트 도우미 전용 화면)을 읽으므로 Suspense 로 감싼다 */
  return (
    <Suspense fallback={null}>
      <StudioView />
    </Suspense>
  );
}
