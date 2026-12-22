import type { NextConfig } from "next";

// The FastAPI backend. Server-side only: never exposed to the browser bundle.
const API_ORIGIN = process.env.LEDGER_API_ORIGIN ?? "http://127.0.0.1:8600";

const nextConfig: NextConfig = {
  // Local-only app. Gzip would buffer the /api/ask event stream through the proxy.
  compress: false,
  poweredByHeader: false,
  reactStrictMode: true,
  // A first bank sync reads two years of transactions, longer than the proxy's 30-second default.
  experimental: { proxyTimeout: 180_000 },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/api/:path*` }];
  },
};

export default nextConfig;
