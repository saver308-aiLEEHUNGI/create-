import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SessionProvider } from "@/components/SessionProvider";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "K-AI MUSIC · AI 음악 평가·믹싱·매장 BGM",
  description:
    "AI 음악을 5단계로 심사하고, 6스템 마스터링으로 다듬어 공정 차트와 매장 BGM 수익까지 연결하는 한국AI음악협회 공식 플랫폼.",
  applicationName: "K-AI MUSIC",
  openGraph: {
    title: "K-AI MUSIC",
    description: "AI 음악, 평가받고 다듬어 매장 수익으로.",
    type: "website",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6fb" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0f19" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <SessionProvider>
          <AppShell>{children}</AppShell>
        </SessionProvider>
      </body>
    </html>
  );
}
