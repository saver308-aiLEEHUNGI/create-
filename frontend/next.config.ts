import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  // 업로드·처리 API는 Node 런타임 전용이다 (AWS SDK / Supabase service role / crypto).
  serverExternalPackages: ["@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  experimental: {
    // 곡 업로드 메타데이터와 스튜디오 요청은 수 MB를 넘지 않는다. 음원 본체는 R2로 직접 PUT 한다.
    serverActions: { bodySizeLimit: "2mb" },
  },
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
