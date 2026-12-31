import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
// Next.js 16 Turbopack + React 19 dev mode uses eval() for stack reconstruction; production keeps strict CSP without 'unsafe-eval'.
const scriptSrc = isDev ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self' 'unsafe-inline'";

// script-src keeps 'unsafe-inline' because Next's inline scripts would otherwise need a nonce, which prevents static rendering. It still blocks scripts from other sites, and connect-src blocks sending data to them.
const securityHeaders = [
  { key: "Content-Security-Policy", value: `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; img-src 'self' data: https:; script-src ${scriptSrc}; connect-src 'self'` },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
