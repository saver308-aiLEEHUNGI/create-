import type { Metadata, Viewport } from "next";
import "./globals.css";
import { SessionProvider } from "@/components/SessionProvider";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  title: "K-AI MUSIC · AI 믹싱·마스터링 · 공정 심사 · 매장 BGM",
  description:
    "AI 음악을 무료로 믹싱·마스터링하고, 5단계 공정 심사로 차트와 매장 BGM 수익까지 연결하는 한국AI음악협회 공식 플랫폼.",
  applicationName: "K-AI MUSIC",
  // 홈 화면 앱(PWA) 설치 — 아이콘 경로·manifest id·이름은 업데이트해도 바꾸지 않는 고정 설계
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: "/icons/icon-192.png",
  },
  appleWebApp: { capable: true, title: "K-AI MUSIC", statusBarStyle: "default" },
  openGraph: {
    title: "K-AI MUSIC",
    description: "AI 음악을, 무대에 올릴 사운드로 — 무료 AI 믹싱·마스터링과 공정 심사.",
    type: "website",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f4fb" },
    { media: "(prefers-color-scheme: dark)", color: "#06070f" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body>
        <SessionProvider>
          <AppShell>{children}</AppShell>
        </SessionProvider>
      </body>
    </html>
  );
}
