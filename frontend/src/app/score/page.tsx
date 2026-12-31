import type { Metadata } from "next";
import { ScoreStudioView } from "@/components/ScoreStudioView";

export const metadata: Metadata = {
  title: "🎼 악보 만들기 — 1·2·4부 악보 | K-AI MUSIC",
  description: "음원을 올리고 1부 멜로디·2부(S+A)·4부(혼성 SATB) 악보를 PDF·MusicXML·MIDI·검산 음원으로 받아 보세요.",
};

export default function ScorePage() {
  return <ScoreStudioView />;
}
