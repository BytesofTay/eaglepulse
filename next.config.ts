import type { NextConfig } from "next";

/** Where the FastAPI backend runs, as seen from this Next.js server. */
const BACKEND_URL = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // Same-origin proxy: /api/* on this site is forwarded to the backend, so one public
  // tunnel (or one deployment URL) serves both the dashboard and the API, and Vapi's
  // webhook can reach $PUBLIC_BASE_URL/api/webhook/vapi through it. The browser uses
  // it when NEXT_PUBLIC_API_URL=/ (see .env.example).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
  experimental: {
    // Gemini synthesis can take longer than the proxy's 30s default.
    proxyTimeout: 120_000,
  },
};

export default nextConfig;
