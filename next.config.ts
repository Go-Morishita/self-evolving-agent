import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 生成コードのビルドエラーは「握りつぶさない」。
  // 壊れた変更はビルドで落ち、Vercel は直前のデプロイを保ったままになる = 安全側に倒れる。
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
