import type { Metadata } from "next";
import { VideoHubView } from "@/components/VideoHubView";

export const metadata: Metadata = {
  title: "🎬 숏폼에서 롱폼까지 — 영상 만들기 · 길이 한도 | K-AI MUSIC",
  description:
    "15초 세로 숏폼부터 3~6분 완곡 가로 가사 영상(16:9 1080p MP4)까지 — 만드는 법 3단계와 실제 코드 기준 길이·용량 한도.",
};

export default function VideoPage() {
  return <VideoHubView />;
}
