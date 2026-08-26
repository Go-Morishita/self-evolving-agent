import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 生成コードのビルドエラーは「握りつぶさない」。
  // 壊れた変更はビルドで落ち、Vercel は直前のデプロイを保ったままになる = 安全側に倒れる。
  typescript: { ignoreBuildErrors: false },

  // evolving/ の原文をサーバ関数のバンドルに含める。
  // GITHUB_TOKEN が無い構成でも、エージェントが自分の現在のコードを「読む」ことはできる。
  outputFileTracingIncludes: {
    "/api/**": ["./evolving/**/*"],
  },
};

export default nextConfig;
