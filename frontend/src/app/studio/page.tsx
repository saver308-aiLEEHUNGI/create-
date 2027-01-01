import { Suspense } from "react";
import { StudioView } from "@/components/studio/StudioView";

export default function StudioPage() {
  /* StudioView 가 주소의 ?sph=1(가사·프롬프트 도우미 전용 화면)을 읽으므로 Suspense 로 감싼다 */
  return (
    <Suspense
      fallback={
        <div className="py-10 text-center text-[0.8rem] font-semibold text-muted" data-studio-loading>
          화면을 불러오는 중…
        </div>
      }
    >
      <StudioView />
    </Suspense>
  );
}
