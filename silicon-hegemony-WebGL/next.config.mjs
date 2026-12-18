/** @type {import('next').NextConfig} */
const isStaticExport = process.env.STATIC_EXPORT === '1';
const backendTarget = process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:8080';

const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@silicon-hegemony/core'],
  basePath: '/silicon-hegemony',
  distDir: process.env.NEXT_DIST_DIR || '.next',
  ...(isStaticExport
    ? {
        output: 'export',
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {
        async redirects() {
          return [
            {
              source: '/',
              destination: '/silicon-hegemony',
              permanent: false,
              basePath: false,
            },
          ];
        },
        async rewrites() {
          return [
            {
              source: '/api/mp/:path*',
              destination: `${backendTarget}/silicon-hegemony/api/mp/:path*`,
            },
            {
              source: '/api/llm/:path*',
              destination: `${backendTarget}/silicon-hegemony/api/llm/:path*`,
            },
            {
              source: '/api/mcp/:path*',
              destination: `${backendTarget}/silicon-hegemony/api/mcp/:path*`,
            },
          ];
        },
      }),
  eslint: {
    ignoreDuringBuilds: true,
  },
  webpack(config) {
    // The browser target already requires WebAssembly and native async support.
    // Allow webpack's async module wrapper for shared Rapier initialization.
    config.output.environment = { ...config.output.environment, asyncFunction: true };
    return config;
  },
  env: {
    NEXT_PUBLIC_BASE_PATH: '/silicon-hegemony',
  },
};

export default nextConfig;
