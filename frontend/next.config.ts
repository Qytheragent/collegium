import type { NextConfig } from "next";

// The vault API (backend/api) is proxied so the browser calls same-origin /api/vault/* and /api/careers.
const vault = process.env.VAULT_URL ?? "http://127.0.0.1:8787";

const nextConfig: NextConfig = {
  // A self-contained server bundle, so the VPS runs the build without installing or building anything.
  output: "standalone",
  cacheComponents: true,
  experimental: {
    // The vault proxy: answers from big or CPU models can take over the 30s default, and uploads go up to 16 MB (default cap 10 MB).
    proxyTimeout: 180_000,
    proxyClientMaxBodySize: "20mb",
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  rewrites: async () => [
    { source: "/api/vault/:path*", destination: `${vault}/api/vault/:path*` },
    { source: "/api/careers", destination: `${vault}/api/careers` },
  ],
};

export default nextConfig;
