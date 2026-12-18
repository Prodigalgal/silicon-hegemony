/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@silicon-hegemony/core'],
  basePath: '/silicon-hegemony',
  // 允许把构建产物写到独立目录，便于在 dev server 运行期间并行跑生产 smoke，
  // 避免 `next build` 覆盖运行中 dev server 使用的 `.next`。
  distDir: process.env.NEXT_DIST_DIR || '.next',
  eslint: {
    ignoreDuringBuilds: true,
  },
  async redirects() {
    return [
      {
        source: '/',
        destination: '/silicon-hegemony',
        permanent: false,
        basePath: false,
      },
    ]
  },
  env: {
    NEXT_PUBLIC_BASE_PATH: '/silicon-hegemony',
  },
}

export default nextConfig
